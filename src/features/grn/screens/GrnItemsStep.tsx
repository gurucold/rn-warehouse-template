import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Vibration,
  Platform,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useFocusEffect } from 'expo-router';
import { useThemedStyles } from '@/hooks/useTheme';
import type { ThemeTokens } from '@/theme/tokens';
import { useAppSelector, useAppDispatch } from '@/store/hooks';
import {
  GRNItemData,
  GRNImageData,
  addItem,
  updateItem,
  reconcileItems,
  removeItem,
  addItemImage,
  completeItemImageUpload,
  failItemImageUpload,
  removeItemImage,
  restoreItemImages,
  setCurrentStep,
  setValidationErrors,
  selectGRNFormItems,
  selectGRNFormHeader,
  selectGRNFormId,
  selectGRNTempId,
  selectGRNInvoice,
  type GRNLineLocks,
  selectGRNFormChanged,
} from '@/store/slices/grnFormSlice';
import { useGRNForm } from '@/hooks';
import * as ImagePicker from 'expo-image-picker';
import { withNativeHandoff } from '@/config/nativeHandoff';
import { GRNStepIndicator } from '@/components/GRNStepIndicator';
import { GrnNumberDateDialogs, useGrnNumberDate } from '@/features/grn/hooks/useGrnNumberDate';
import WizardBottomBar from '@/components/WizardBottomBar';
import { useKeyboardShown } from '@/hooks/useKeyboardShown';
import { KeyboardStripSlot, type KeyboardStripSlotHandle } from '@/components/KeyboardStrip';
import { GRN_STEP_COUNT, STEP_NUMBERS, getCompletedSteps } from '@/constants/grnSteps';
import { belowDispatchedMessage, stockFollowingQuantity } from '@/features/grn/offline-edit/belowDispatched';
import { grnSteps } from '@/features/grn/utils/grnStepLabels';
import { lineLock, type LineLock } from '@/features/grn/utils/lineLock';
import { generateTempGRNId, uploadGRNItemImage, validateImageFile } from '@/features/grn/services/imageUploadService';
import { isTemporaryGRNImageId } from '@/features/grn/services/imageId';
import { LOCAL_PHOTO_OWNERS, registerLocalPhoto, releaseLocalPhotos } from '@/utils/localPhotoFiles';
import ItemsSummaryBottomSheet from '@/features/grn/components/ItemsSummaryBottomSheet';
import {
  HorizontalItemForm,
  ItemFormData,
  HorizontalItemFormRef,
  ItemFormFieldName,
} from '@/features/grn/components/HorizontalItemForm';
import {
  validateStep2,
  isValidReceiptQuantity,
  parseReceiptQuantity,
  parseReceiptWeight,
} from '@/features/grn/schemas/grnValidation';

import { showAlert } from '@/utils/alert';
import { t as tr, formatIdentifier } from '@/i18n';
import { invoicedNoNewLotText, lotInvoicedText } from '@/features/grn/utils/lockTexts';
import { serverText } from '@/utils/serverText';
import { createLogger, loggableError } from '@/utils/logger';

const log = createLogger('grn');
const EMPTY_GRN_ITEM = (): ItemFormData => ({
  grn_trl_id: `item-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
  item_table_id: '',
  item_name: '',
  packaging: '',
  qty: '',
  weight: '',
  rack: '',
  package_mark: '',
  trl_images: [],
  errors: {},
});

/**
 * A new, empty item for the form. It starts with the rack of the line saved most
 * recently in this form (`recentId`; a corrected line counts as saved). Without
 * one still on the list, the last line of the list stands in for it: that is the
 * case when "Edit GRN" has just opened, and after the recent line was deleted.
 * The rack of that line is taken as it is: empty if it has none.
 */
const freshItem = (lines: readonly ItemFormData[], recentId: string | null): ItemFormData => {
  const item = EMPTY_GRN_ITEM();
  const recent = lines.find((line) => line.grn_trl_id === recentId) ?? lines[lines.length - 1];
  if (recent?.rack) item.rack = recent.rack;
  return item;
};

/** The fields the row draws after Item, in its order. Their names are also their error keys. */
const FIELDS_AFTER_ITEM = ['qty', 'weight', 'rack', 'package_mark'] as const satisfies readonly ItemFormFieldName[];

const photosOf = (item: ItemFormData): GRNImageData[] => item.trl_images || [];
const photoIds = (item: ItemFormData) => photosOf(item).map((img) => img.id).join('|');

/**
 * Whether the item in the form is open: it differs from the item that was put
 * into the form (`baseline`) in its item, quantity, weight, mark, rack (spaces
 * at the ends do not count) or photos. A new form that holds only the rack it
 * was given, and a saved item that was opened and not changed, are not open.
 */
const isItemDirty = (item: ItemFormData, baseline: ItemFormData): boolean =>
  item.item_table_id !== baseline.item_table_id ||
  item.qty !== baseline.qty ||
  item.weight !== baseline.weight ||
  item.package_mark !== baseline.package_mark ||
  (item.rack || '').trim() !== (baseline.rack || '').trim() ||
  photoIds(item) !== photoIds(baseline);

/** WH-566: the line's quantity is a held one on the Correct form (an invoiced lot keeps the server's quantity and stock). */
const followsHeldQty = (locks: GRNLineLocks | undefined): boolean => locks?.heldQty === true && !locks.invoiced;

/** The field errors of one item, or null when it can be saved. */
const validateItem = async (item: ItemFormData, keepWeight: boolean): Promise<Record<string, string> | null> => {
  const validation = await validateStep2({
    items: [{
      item_table_id: item.item_table_id,
      item_name: item.item_name,
      packaging: item.packaging,
      // The typed text goes to the schema unchanged: its whole-number
      // transform reports empty, fractional, signed or garbled input instead
      // of coercing it to a number first.
      qty: item.qty,
      stock: item.qty,
      weight: item.weight,
      rack: item.rack,
      package_mark: item.package_mark,
      trl_images: photosOf(item),
    }],
  }, { keepWeight });
  if (validation.isValid) return null;

  const itemErrors: Record<string, string> = {};
  Object.keys(validation.errors).forEach((errorKey) => {
    if (errorKey.startsWith('items[0]')) {
      itemErrors[errorKey.replace('items[0].', '')] = validation.errors[errorKey];
    }
  });
  return itemErrors;
};

/** Where the worker is going when the item in the form is left. */
type Exit =
  | { to: 'review' }
  /** `leave` is what going back does; without it, one step back in the stack. */
  | { to: 'details'; leave?: () => void }
  | { to: 'row'; row: ItemFormData };

/**
 * What the route asks of the step when the phone's Back key is pressed: the
 * step calls `leave` once the item in the form may be left.
 */
export type GrnItemsBackGuard = (leave: () => void) => void;

type GrnItemsStepProps = {
  mode: 'create' | 'edit';
  /** The step puts its guard here while it is shown (see the two step-2 routes). */
  backGuard?: React.RefObject<GrnItemsBackGuard | null>;
};

export function GrnItemsStep({ mode, backGuard }: GrnItemsStepProps) {
  const styles = useThemedStyles(makeStyles);

  // Extract ID from URL params for edit mode
  const { id } = useLocalSearchParams<{ id: string }>();

  // Use consolidated form hook for shared logic
  const form = useGRNForm({ mode, grnIdParam: id });
  const {
    header,
    items,
    grnId,
    tempGrnId,
    isCreateMode,
    resetFormState,
  } = form;
  // The number and the date are the header's two buttons (WH-447).
  const numberDate = useGrnNumberDate({ form, id: typeof id === 'string' ? id : undefined });

  const dispatch = useAppDispatch();
  // Edit only (get_grn_edit_state, backend migration 121): the GRN's live invoice, and per saved line what locks it
  // (`items[].locks`). Both are absent on a server that does not have the function: the older rules then apply.
  const editInvoice = useAppSelector(selectGRNInvoice);
  const editChanged = useAppSelector(selectGRNFormChanged);

  const [showItemsSummarySheet, setShowItemsSummarySheet] = useState(false);
  const [isNavigating, setIsNavigating] = useState(false);
  const [currentItem, setCurrentItem] = useState<ItemFormData>(EMPTY_GRN_ITEM);
  const [savedItems, setSavedItems] = useState<ItemFormData[]>([]);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  // Map of grn_trl_id -> original stock value for items with dispatches
  const [itemsWithDispatchesOnLoad, setItemsWithDispatchesOnLoad] = useState<Map<string, number>>(new Map());

  // The line saved most recently in this form (a corrected line counts); its rack starts the next new line.
  const recentLineId = useRef<string | null>(null);
  const hasSyncedFromRedux = useRef(false);
  const formRef = useRef<HorizontalItemFormRef>(null);
  // Where the form's keyboard strip is drawn: on the keyboard's top edge (WH-442).
  const stripSlotRef = useRef<KeyboardStripSlotHandle>(null);
  const keyboardShown = useKeyboardShown();

  // The item as it was put into the form; `isItemDirty` compares the form with it.
  const baseline = useRef<ItemFormData>(currentItem);
  // The "Save this item?" question is on screen, or its answer is still being carried out.
  const promptOpen = useRef(false);
  // The item in the form is being stored (a second tap on the checkmark does nothing).
  const committing = useRef(false);
  // Photos that were picked for an item and left with it when it was discarded, by their
  // temporary id. One of them may still be in preparation (processPickedImage). Not read from
  // `latest`: that is only as new as the last draw, which a quick preparation can beat.
  const discardedPhotoIds = useRef(new Set<string>());

  // What the step holds, as it was last drawn. Every way out of the step reads
  // it when it is used, so none of them works on the values of an older draw
  // (the pattern of src/hooks/useBackHandler.ts). It is written while drawing:
  // right after a `set…` call it still holds the values from before. That is
  // why `discardOpenItem` and `commitOpenItem` return the lines they leave and
  // `continueTo` is given them, instead of reading them from here.
  // In edit mode the GRN is the route's (`id`), not whatever id the form last held.
  const grnIdForEdit = (Array.isArray(id) ? id[0] : id) || grnId;
  const latest = useRef({ currentItem, editingItemId, savedItems, items, isNavigating, isCreateMode, grnId: grnIdForEdit, itemsWithDispatchesOnLoad });
  latest.current = { currentItem, editingItemId, savedItems, items, isNavigating, isCreateMode, grnId: grnIdForEdit, itemsWithDispatchesOnLoad };

  /** Puts an item into the form: a new one (`editingId` null) or a saved one to correct. */
  const loadForm = useCallback((item: ItemFormData, editingId: string | null) => {
    baseline.current = item;
    setCurrentItem(item);
    setEditingItemId(editingId);
  }, []);

  const isCurrentItemValid = useMemo(() => {
    return !!(
      currentItem.item_table_id &&
      currentItem.item_name &&
      currentItem.qty &&
      isValidReceiptQuantity(currentItem.qty)
    );
  }, [currentItem.item_table_id, currentItem.item_name, currentItem.qty]);

  const editingItemNumber = useMemo(() => {
    if (!editingItemId) return 0;
    const index = savedItems.findIndex((item) => item.grn_trl_id === editingItemId);
    return index >= 0 ? index + 1 : 0;
  }, [editingItemId, savedItems]);

  // What the server says locks the line in the form (a saved line only; undefined for a new one or an older server).
  const currentLocks: GRNLineLocks | undefined = useMemo(
    () => (!isCreateMode && editingItemId ? items.find((item) => item.grn_trl_id === editingItemId)?.locks : undefined),
    [isCreateMode, editingItemId, items]
  );

  const currentItemHasDispatches = useMemo(() => {
    if (!editingItemId || isCreateMode) return false;
    // The server's word when it gave one (owner decision D2); the quantity-differs-from-stock rule is the older server's.
    // WH-566: on the Correct form of a held edit, the quantity the held change set stays open, down to what has left
    // (belowDispatchedMessage in commitOpenItem); an invoiced lot's quantity stays locked.
    if (currentLocks) return currentLocks.dispatched && !(currentLocks.heldQty === true && !currentLocks.invoiced);
    return itemsWithDispatchesOnLoad.has(editingItemId);
  }, [editingItemId, itemsWithDispatchesOnLoad, isCreateMode, currentLocks]);

  // A new line on an invoiced GRN is refused (D9): the form is replaced by a notice. The item of a dispatched line and
  // the item and weight of an invoiced one are locked (D2): the form shows them read-only and a tap says why.
  const newLineNotice =
    !isCreateMode && !editingItemId && editInvoice !== null
      ? invoicedNoNewLotText(formatIdentifier(header.gr_no), editInvoice.invNo)
      : undefined;
  const itemLocked = currentLocks !== undefined && (currentLocks.dispatched || currentLocks.invoiced);
  const weightLocked = currentLocks?.invoiced === true;

  const handleQtyLockedPress = useCallback(() => {
    showAlert(
      tr('grn.itemsStep.qtyLockedTitle'),
      tr('grn.itemsStep.qtyLockedMessage')
    );
  }, []);

  // Why the item (and packing) of the line in the form can't be changed, in the app's words; the weight is locked only
  // on an invoiced line, so its reason is the invoiced one.
  const lockReason: string | undefined = currentLocks?.invoiced
    ? lotInvoicedText(currentItem.item_name, currentLocks.invoiceNo ?? editInvoice?.invNo)
    : currentLocks?.dispatched
      ? tr('grn.refusal.lotDispatched', { item: currentItem.item_name })
      : undefined;
  const handleLockedPress = () => {
    if (lockReason) showAlert(tr('grn.refusal.lockedTitle'), lockReason);
  };

  const hasUnsavedData = () => savedItems.length > 0 || items.length > 0;

  // The X in the step header asks before it calls this, so there is no second question here.
  const handleCancel = () => {
    resetFormState();
    // Always navigate to GRN list directly, not back one step
    router.replace('/grn');
  };

  // Back on this step (from Review, or a failed opening of it): Next works again.
  useFocusEffect(
    useCallback(() => {
      setIsNavigating(false);
    }, [])
  );

  useFocusEffect(
    useCallback(() => {
      if (items.length > 0) {
        // Update dispatched items map, preserving existing entries (original stock values)
        if (!isCreateMode) {
          setItemsWithDispatchesOnLoad((prevMap) => {
            const newMap = new Map(prevMap);
            items.forEach((item) => {
              // Only add new items with dispatches, preserve existing entries
              if (item.qty !== item.stock && !newMap.has(item.grn_trl_id)) {
                newMap.set(item.grn_trl_id, item.stock);
              }
            });
            return newMap;
          });
        }

        const syncedItems: ItemFormData[] = items.map((item) => ({
          grn_trl_id: item.grn_trl_id,
          item_table_id: item.item_table_id,
          item_name: item.item_name,
          packaging: item.packaging,
          qty: item.qty.toString(),
          weight: item.weight.toString(),
          rack: item.rack,
          package_mark: item.package_mark,
          trl_images: item.trl_images || [],
          errors: {},
          ...(item.track_weight !== undefined ? { track_weight: item.track_weight !== false } : {}),
        }));
        setSavedItems(syncedItems);
        hasSyncedFromRedux.current = true;

        // A form nobody typed into is made new again (it takes the first item's
        // rack). A saved item being corrected, or a new item with something
        // typed, stays: the stored lines also change when another item is
        // deleted or a photo is added.
        const now = latest.current;
        if (!now.editingItemId && !isItemDirty(now.currentItem, baseline.current)) {
          loadForm(freshItem(syncedItems, recentLineId.current), null);
        }
      } else if (!isCreateMode) {
        setItemsWithDispatchesOnLoad(new Map());
      }

      return () => { };
    }, [items, isCreateMode, loadForm])
  );

  const zeroItemsHandledRef = useRef(false);

  useEffect(() => {
    if (items.length === 0) {
      if (zeroItemsHandledRef.current) {
        return;
      }
      zeroItemsHandledRef.current = true;

      const emptied = freshItem(savedItems, recentLineId.current);
      setSavedItems([]);
      // As above: what was typed for a new item outlives the deletion of the last saved one.
      const now = latest.current;
      if (!now.editingItemId && !isItemDirty(now.currentItem, baseline.current)) {
        loadForm(emptied, null);
      }
    } else {
      zeroItemsHandledRef.current = false;
    }
  }, [items.length, savedItems, loadForm]);

  const updateFormField = (field: keyof ItemFormData, value: string) => {
    setCurrentItem((prev) => {
      const updated = { ...prev, [field]: value };
      if (updated.errors[field]) {
        const errors = { ...updated.errors };
        delete errors[field];
        updated.errors = errors;
      }
      return updated;
    });
  };

  const handleSelectItem = useCallback(
    (picked: { id: string; name: string; packaging: string; track_weight: boolean } | null) => {
      setCurrentItem((prev) => {
        const errors = { ...prev.errors };
        delete errors.item_table_id;
        if (!picked) {
          return {
            ...prev,
            item_table_id: '',
            item_name: '',
            packaging: '',
            track_weight: true,
            weight: prev.track_weight === false && prev.weight === '0' ? '' : prev.weight,
            errors,
          };
        }
        if (!picked.track_weight) {
          delete errors.weight;
          return {
            ...prev,
            item_table_id: picked.id,
            item_name: picked.name,
            packaging: picked.packaging,
            track_weight: false,
            weight: '0',
            errors,
          };
        }
        return {
          ...prev,
          item_table_id: picked.id,
          item_name: picked.name,
          packaging: picked.packaging,
          track_weight: true,
          weight: prev.track_weight === false && prev.weight === '0' ? '' : prev.weight,
          errors,
        };
      });
    },
    []
  );

  /**
   * Brings the first field with an error into view (the form is one sideways
   * row: Weight, Rack and Mark are out of view while Item and Quantity are
   * shown) and gives it the cursor with the keyboard open, so the worker can
   * type at once. Called from the OK of the alert that names the error.
   */
  const showFirstError = (errors: Record<string, string>) => {
    if (errors.item_table_id || errors.item_name) {
      formRef.current?.resetScroll();
      formRef.current?.focusField('item');
      return;
    }
    const field = FIELDS_AFTER_ITEM.find((name) => errors[name]);
    if (field) {
      formRef.current?.revealField(field);
      formRef.current?.focusField(field);
    }
  };

  /**
   * Stores the item in the form: the checkmark, and "Save" in the question
   * asked before the item is left. Returns the step's lines with the item in
   * them, or null when it cannot be saved: then it stays in the form as typed,
   * with its errors shown.
   */
  const commitOpenItem = async (): Promise<ItemFormData[] | null> => {
    if (committing.current) return null;
    committing.current = true;
    try {
      const { currentItem: item, editingItemId: editingId } = latest.current;

      // The GRN is invoiced: it takes no new line (owner decision D9; the server refuses it too).
      if (!isCreateMode && editingId === null && editInvoice !== null) {
        showAlert(tr('grn.refusal.lockedTitle'), invoicedNoNewLotText(formatIdentifier(header.gr_no), editInvoice.invNo));
        return null;
      }

      // A saved line with a weight above the limit stays as it is: only a changed weight must come within it.
      // The schema's errors, and what a line must hold besides (a Mark, a Floor and a Chamber, a weight above 0).
      const schemaErrors = await validateItem(item, editingId !== null && item.weight === baseline.current.weight);
      const requiredErrors = formRef.current?.requiredErrors() ?? {};
      const errors = schemaErrors || Object.keys(requiredErrors).length > 0 ? { ...schemaErrors, ...requiredErrors } : null;
      if (errors) {
        // Only the errors are written: the typed values, the item being corrected and the baseline stay.
        setCurrentItem((prev) => ({ ...prev, errors }));
        showAlert(tr('grn.itemsStep.checkItemTitle'), tr('grn.itemsStep.fixHighlightedSave'), [
          { text: tr('common.ok'), onPress: () => showFirstError(errors) },
        ]);
        return null;
      }

      const { savedItems: lines, isCreateMode: creating, itemsWithDispatchesOnLoad: dispatched } = latest.current;
      const hasDispatches = !creating && item.grn_trl_id && dispatched.has(item.grn_trl_id);
      const parsedQty = parseReceiptQuantity(item.qty);
      if (parsedQty === null) {
        showAlert(tr('grn.itemsStep.checkItemTitle'), tr('grn.itemsStep.quantityWhole'));
        return null;
      }
      // WH-303: a saved line's quantity may not go below what has left the lot, counting dispatches this phone has not sent.
      const stored = !creating && editingId !== null ? latest.current.items.find(line => line.grn_trl_id === editingId) : undefined;
      const below = stored ? belowDispatchedMessage(stored.grn_trl_id, parsedQty, item.packaging, stored.locks) : null;
      if (below) {
        const errors = { qty: below };
        setCurrentItem((prev) => ({ ...prev, errors: { ...prev.errors, ...errors } }));
        showAlert(tr('grn.itemsStep.checkItemTitle'), tr('grn.itemsStep.fixHighlightedSave'), [
          { text: tr('common.ok'), onPress: () => showFirstError(errors) },
        ]);
        return null;
      }
      // Use the original stock value from the Map (preserved from initial load)
      const originalStock = dispatched.get(item.grn_trl_id);
      // WH-566: a held quantity being corrected moves the stock with it (what has left stays gone).
      const preservedStock = followsHeldQty(stored?.locks)
        ? stockFollowingQuantity(item.grn_trl_id, parsedQty, stored?.locks)
        : hasDispatches && originalStock !== undefined ? originalStock : parsedQty;

      // The rack is free text; only the spaces typed at its ends are dropped.
      const savedItem: ItemFormData = { ...item, rack: (item.rack || '').trim(), errors: {} };
      const storeItem: GRNItemData = {
        grn_trl_id: savedItem.grn_trl_id,
        item_table_id: savedItem.item_table_id,
        item_name: savedItem.item_name,
        packaging: savedItem.packaging,
        qty: parsedQty,
        stock: preservedStock,
        weight: parseReceiptWeight(savedItem.weight) ?? 0,
        rack: savedItem.rack,
        package_mark: savedItem.package_mark,
        trl_images: photosOf(savedItem),
        ...(savedItem.track_weight === false
          ? { track_weight: false }
          : stored?.track_weight !== undefined
            ? { track_weight: true }
            : {}),
      };

      let next: ItemFormData[];
      if (editingId !== null) {
        dispatch(updateItem({ grn_trl_id: editingId, item: storeItem }));
        next = lines.map((line) => (line.grn_trl_id === editingId ? savedItem : line));
        // Photos the saved item had and this correction took off: only now are
        // their files on the phone not needed any more (see handleImageRemove).
        const kept = new Set(photosOf(savedItem).map((img) => img.id));
        const takenOff = photosOf(baseline.current).filter((img) => !kept.has(img.id) && isTemporaryGRNImageId(img.id));
        if (takenOff.length > 0) void releaseLocalPhotos(takenOff.map((img) => img.imageUrl));
      } else {
        dispatch(addItem(storeItem));
        next = [...lines, savedItem];
      }
      setSavedItems(next);
      recentLineId.current = savedItem.grn_trl_id;
      loadForm(freshItem(next, recentLineId.current), null);
      Vibration.vibrate(10);

      // Reset scroll to Item field for next entry
      formRef.current?.resetScroll();
      return next;
    } finally {
      committing.current = false;
    }
  };

  /**
   * The check mark, Done on Mark and Add item: saves the line and, when it was saved, puts the cursor in Item for the
   * next line with the keyboard still up (WH-442). A refused save leaves the cursor where the alert sends it.
   */
  const saveAndContinue = async (): Promise<void> => {
    const saved = await commitOpenItem();
    if (saved) formRef.current?.startNextLine();
  };

  /** The strip's "Review" while Mark holds a value: saves the line, then opens step 3. A refused save stays on the step. */
  const saveAndReview = async (): Promise<void> => {
    const now = latest.current;
    if (now.isNavigating) return;
    // A line nothing was entered in is not checked: Review opens with the saved lines (none: its own message).
    if (!isItemDirty(now.currentItem, baseline.current)) {
      continueTo({ to: 'review' }, now.savedItems);
      return;
    }
    const lines = await commitOpenItem();
    if (lines) continueTo({ to: 'review' }, lines);
  };

  /**
   * Drops what was typed and not checkmarked. A new item leaves the form; a
   * saved item keeps its stored values. Returns the step's lines as they are
   * without that input.
   */
  const discardOpenItem = (): ItemFormData[] => {
    const { currentItem: item, editingItemId: editingId, savedItems: lines } = latest.current;
    const before = baseline.current;
    let next = lines;

    if (photoIds(item) !== photoIds(before)) {
      // A photo that was picked for this item and never reached the server: its file is not needed.
      const kept = new Set(photosOf(before).map((img) => img.id));
      const picked = photosOf(item).filter((img) => !kept.has(img.id) && isTemporaryGRNImageId(img.id));
      if (picked.length > 0) void releaseLocalPhotos(picked.map((img) => img.imageUrl));
      picked.forEach((img) => discardedPhotoIds.current.add(img.id));

      // Photos are the one part of a correction that reaches the store before
      // the checkmark (handleImageUploadStart, handleImageRemove), and a saved
      // photo that was removed waits to be deleted when the GRN is saved. Both
      // are taken back, here and in the lines that go on to Review.
      if (editingId !== null) {
        dispatch(restoreItemImages({ itemId: editingId, images: photosOf(before) }));
        next = lines.map((line) => (line.grn_trl_id === editingId ? { ...line, trl_images: photosOf(before) } : line));
        setSavedItems(next);
      }
    }

    loadForm(freshItem(next, recentLineId.current), null);
    return next;
  };

  /** Stores the step's lines and opens Review. It is given the lines and never looks at the form. */
  const proceedToReview = (lines: ItemFormData[]) => {
    const { items: storedItems, isCreateMode: creating, grnId: editedGrnId, itemsWithDispatchesOnLoad: dispatched } = latest.current;

    if (lines.length === 0) {
      showAlert(tr('grn.itemsStep.addItemTitle'), tr('grn.itemsStep.addItemMessage'));
      return;
    }

    // Every saved item passed the schema when it was added; a quantity that no
    // longer parses must stop the step rather than be stored as 0.
    const parsedItems = lines.map((itemToSave) => ({
      itemToSave,
      parsedQty: parseReceiptQuantity(itemToSave.qty),
    }));
    const unparsable = parsedItems.find(({ parsedQty }) => parsedQty === null);
    if (unparsable) {
      showAlert(
        tr('grn.itemsStep.checkItemTitle'),
        unparsable.itemToSave.item_name
          ? tr('grn.itemsStep.quantityWholeForItem', { item: unparsable.itemToSave.item_name })
          : tr('grn.itemsStep.quantityWholeEachItem')
      );
      return;
    }

    // WH-566: a saved line below what has left its lot (a held quantity on the Correct form, never touched) opens with the
    // error under Quantity instead of going to Review.
    if (!creating) {
      for (const { itemToSave, parsedQty } of parsedItems) {
        const stored = storedItems.find((line) => line.grn_trl_id === itemToSave.grn_trl_id);
        // Only a line whose held quantity is open: a locked line is the server's to decide, as before.
        const below = stored?.locks?.heldQty === true && parsedQty !== null ? belowDispatchedMessage(stored.grn_trl_id, parsedQty, itemToSave.packaging, stored.locks) : null;
        if (below) {
          const errors = { qty: below };
          loadForm({ ...itemToSave, errors }, itemToSave.grn_trl_id);
          showAlert(tr('grn.itemsStep.checkItemTitle'), tr('grn.itemsStep.fixHighlightedSave'), [
            { text: tr('common.ok'), onPress: () => showFirstError(errors) },
          ]);
          return;
        }
      }
    }

    dispatch(setValidationErrors({}));

    // One lookup of the stored lines, and one action for all of them: a line
    // that did not change keeps its stored object.
    const storedById = new Map<string, GRNItemData>();
    storedItems.forEach((item) => {
      if (!storedById.has(item.grn_trl_id)) storedById.set(item.grn_trl_id, item);
    });
    const storeItems: GRNItemData[] = [];
    parsedItems.forEach(({ itemToSave, parsedQty }) => {
      if (parsedQty === null) return;
      const existingInStore = storedById.get(itemToSave.grn_trl_id);
      const hasDispatches = !creating && dispatched.has(itemToSave.grn_trl_id);
      // A line with dispatches keeps its stored stock; any other line's stock is its quantity. WH-566: a held quantity being
      // corrected moves the stock with it, opened or not.
      const stockValue = followsHeldQty(existingInStore?.locks)
        ? stockFollowingQuantity(itemToSave.grn_trl_id, parsedQty, existingInStore?.locks)
        : hasDispatches
          ? existingInStore?.stock ?? parsedQty
          : parsedQty;

      storeItems.push({
        grn_trl_id: itemToSave.grn_trl_id,
        item_table_id: itemToSave.item_table_id,
        item_name: itemToSave.item_name,
        packaging: itemToSave.packaging,
        qty: parsedQty,
        stock: stockValue,
        weight: parseReceiptWeight(itemToSave.weight) ?? 0,
        rack: itemToSave.rack,
        package_mark: itemToSave.package_mark,
        trl_images: itemToSave.trl_images || [],
        ...(itemToSave.track_weight === false
          ? { track_weight: false }
          : existingInStore?.track_weight !== undefined
            ? { track_weight: true }
            : {}),
      });
    });
    dispatch(reconcileItems(storeItems));

    dispatch(setCurrentStep(3));
    setIsNavigating(true);

    // On the next frame, so the button shows "Opening review…" first.
    const open = (go: () => void) => {
      requestAnimationFrame(() => {
        try {
          go();
        } catch (error) {
          log.error('Navigation error', loggableError(error));
          setIsNavigating(false);
        }
      });
    };

    if (creating) {
      open(() => router.push('/grn-form/step3'));
    } else {
      if (!editedGrnId) {
        showAlert(tr('grn.itemsStep.reviewFailedTitle'), tr('grn.form.reopenMessage'));
        setIsNavigating(false);
        return;
      }
      open(() => router.push(`/grn-edit/${editedGrnId}/step3`));
    }
  };

  /** Goes where the worker was going. `lines` are the step's lines as they now stand. */
  const continueTo = (exit: Exit, lines: ItemFormData[]) => {
    if (exit.to === 'row') {
      const row = lines.find((line) => line.grn_trl_id === exit.row.grn_trl_id) ?? exit.row;
      loadForm({ ...row }, row.grn_trl_id);
      Vibration.vibrate(10);
      return;
    }

    // The form is closed before the step is left: coming back never shows an item that was left open.
    loadForm(freshItem(lines, recentLineId.current), null);
    if (exit.to === 'review') {
      proceedToReview(lines);
      return;
    }
    dispatch(setCurrentStep(1));
    if (exit.leave) {
      exit.leave();
    } else {
      router.back();
    }
  };

  /**
   * Every way out of the item in the form comes through here: footer Next and
   * Back, both step circles, the phone's Back key and opening another saved
   * item. An item that was not checkmarked is asked about first.
   */
  const requestExit = (exit: Exit) => {
    const now = latest.current;
    if (promptOpen.current || now.isNavigating) return;
    // A tap on the saved item that is already in the form.
    if (exit.to === 'row' && exit.row.grn_trl_id === now.editingItemId) return;
    if (!isItemDirty(now.currentItem, baseline.current)) {
      continueTo(exit, now.savedItems);
      return;
    }

    const correcting = now.editingItemId !== null;
    const position = now.savedItems.findIndex((line) => line.grn_trl_id === now.editingItemId) + 1;
    const name = now.currentItem.item_name || baseline.current.item_name;
    // Every button and closing the dialog without one (AlertHost then also runs "Keep editing") ends here.
    const closed = () => {
      promptOpen.current = false;
    };
    promptOpen.current = true;
    showAlert(
      correcting ? tr('grn.itemsStep.saveChangesTitle') : tr('grn.itemsStep.saveItemTitle'),
      correcting ? tr('grn.itemsStep.saveChangesMessage', { position, name }) : tr('grn.itemsStep.saveItemMessage'),
      [
        { text: tr('common.keepEditing'), style: 'cancel', onPress: closed },
        {
          text: correcting ? tr('grn.itemsStep.discardChanges') : tr('grn.itemsStep.discardItem'),
          style: 'destructive',
          onPress: () => {
            closed();
            continueTo(exit, discardOpenItem());
          },
        },
        {
          text: correcting ? tr('grn.itemsStep.saveChanges') : tr('grn.itemsStep.saveItem'),
          onPress: async () => {
            try {
              const lines = await commitOpenItem();
              if (lines) continueTo(exit, lines);
            } finally {
              closed();
            }
          },
        },
      ],
      { cancelable: true, onDismiss: closed }
    );
  };

  // The phone's Back key: the route owns the key and asks here (app/grn-form/step2.tsx, app/grn-edit/[id]/step2.tsx).
  const requestExitRef = useRef(requestExit);
  requestExitRef.current = requestExit;

  // A saved item that was tapped in the sheet while the form holds an unsaved
  // item. The question about the form is drawn in a Modal, and iOS cannot
  // present one over the sheet's Modal while that is still being dismissed
  // (nothing appears and the question stays "open"). So the question waits
  // until the sheet is gone: the sheet's `onDismissed` on iOS, which is the
  // only platform that has one, and the sheet becoming hidden on Android.
  const rowAfterSheet = useRef<ItemFormData | null>(null);
  const openRowAfterSheet = () => {
    const row = rowAfterSheet.current;
    rowAfterSheet.current = null;
    if (row) requestExitRef.current({ to: 'row', row });
  };
  const openRowAfterSheetRef = useRef(openRowAfterSheet);
  openRowAfterSheetRef.current = openRowAfterSheet;
  useEffect(() => {
    if (!showItemsSummarySheet && Platform.OS !== 'ios') openRowAfterSheetRef.current();
  }, [showItemsSummarySheet]);
  const handleSheetEditItem = (row: ItemFormData) => {
    const now = latest.current;
    // With nothing typed the row opens at once, as before; no question is drawn.
    if (isItemDirty(now.currentItem, baseline.current) && row.grn_trl_id !== now.editingItemId) {
      rowAfterSheet.current = row;
      return;
    }
    requestExit({ to: 'row', row });
  };
  useEffect(() => {
    if (!backGuard) return undefined;
    const guard: GrnItemsBackGuard = (leave) => requestExitRef.current({ to: 'details', leave });
    backGuard.current = guard;
    return () => {
      if (backGuard.current === guard) backGuard.current = null;
    };
  }, [backGuard]);

  const handleRemoveItem = useCallback((itemId: string) => {
    const now = latest.current;
    // A line that was dispatched before, or is on an order, can't be removed (owner decision D11; the server refuses it
    // too). The sheet already locks a dispatched line; a line that is only on an order gets here and is told why.
    const locks = now.items.find((item) => item.grn_trl_id === itemId)?.locks;
    if (!now.isCreateMode && locks && (locks.hasHistory || locks.onOrder)) {
      const name = now.savedItems.find((item) => item.grn_trl_id === itemId)?.item_name ?? '';
      showAlert(
        tr('grn.refusal.removeTitle'),
        locks.hasHistory
          ? tr('grn.refusal.lineDispatchedBefore', { item: name })
          : tr('grn.refusal.lineOnOrder', { item: name, customer: locks.customerName || header.customer_name })
      );
      return;
    }
    const updatedItems = now.savedItems.filter((item) => item.grn_trl_id !== itemId);
    setSavedItems(updatedItems);
    dispatch(removeItem(itemId));

    // The item being corrected was deleted: the form has nothing left to correct.
    if (now.editingItemId === itemId) {
      loadForm(freshItem(updatedItems, recentLineId.current), null);
    }
  }, [dispatch, loadForm, header.customer_name]);

  // What locks each stored line, for the sheet's lock tag (the same words as the review step): the server's locks when it
  // gave them, else the lines dispatched before (an older server), tagged "Quantity locked" as before.
  const lineLocks = useMemo(() => {
    if (isCreateMode) return undefined;
    const locks = new Map<string, LineLock>();
    itemsWithDispatchesOnLoad.forEach((_count, id) => locks.set(id, 'quantity'));
    items.forEach((item) => {
      if (!item.locks) return;
      const lock = lineLock(item, false);
      if (lock) locks.set(item.grn_trl_id, lock);
      else locks.delete(item.grn_trl_id);
    });
    return locks;
  }, [isCreateMode, itemsWithDispatchesOnLoad, items]);

  // The lines the sheet won't remove, each with the reason (owner decision D11): dispatched or moved before, or on the
  // customer's order. The server's locks say so; a line without locks (an older server) is kept while its stock differs
  // from its quantity, with the standard sentence, as before.
  const removeBlockedReasons = useMemo(() => {
    if (isCreateMode) return undefined;
    const reasons = new Map<string, string>();
    items.forEach((item) => {
      const locks = item.locks;
      // The name the sheet shows for the line.
      const name = savedItems.find((saved) => saved.grn_trl_id === item.grn_trl_id)?.item_name ?? item.item_name;
      if (!locks) {
        if (itemsWithDispatchesOnLoad.has(item.grn_trl_id)) reasons.set(item.grn_trl_id, tr('items.summary.protectedMessage', { name }));
        return;
      }
      if (locks.hasHistory) {
        reasons.set(item.grn_trl_id, tr('grn.refusal.lineDispatchedBefore', { item: name }));
      } else if (locks.onOrder) {
        reasons.set(item.grn_trl_id, tr('grn.refusal.lineOnOrder', { item: name, customer: locks.customerName || header.customer_name }));
      }
    });
    return reasons;
  }, [isCreateMode, items, savedItems, itemsWithDispatchesOnLoad, header.customer_name]);

  // `itemId` is the item that was in the form when the photo came back from the picker. The
  // render that opened the picker is older: its item may since have been checkmarked and the
  // form re-created under a new id, and a photo recorded under the old id is never completed.
  const handleImageUploadStart = (tempImageData: GRNImageData, itemId: string) => {
    dispatch(addItemImage({ itemId, imageData: tempImageData }));
    setCurrentItem((prev) => ({
      ...prev,
      trl_images: [...(prev.trl_images || []), tempImageData],
    }));
  };

  /**
   * Makes a change to the photos of the item as it was put into the form. A
   * saved item can be opened again while one of its photos is still being
   * prepared, and "Discard changes" restores the photos from `baseline`: so
   * what the preparation does to that photo afterwards is done there too, or
   * the photo would be restored as it was before it. The form gets the same
   * change, so this alone never makes the item count as changed.
   */
  const changeBaselinePhotos = (change: (photos: GRNImageData[]) => GRNImageData[]) => {
    baseline.current = { ...baseline.current, trl_images: change(photosOf(baseline.current)) };
  };

  const handleImageUploadComplete = (imageData: GRNImageData, tempImageId: string, itemId: string) => {
    dispatch(completeItemImageUpload({
      itemId,
      imageId: tempImageId,
      persistedImageId: imageData.id,
      imageUrl: imageData.imageUrl,
      storagePath: imageData.storagePath,
      fileSize: imageData.fileSize,
      mimeType: imageData.mimeType
    }));
    const prepared = (photos: GRNImageData[]) => photos.map((img) => (img.id === tempImageId ? { ...img, ...imageData } : img));
    changeBaselinePhotos(prepared);
    setCurrentItem((prev) => ({ ...prev, trl_images: prepared(photosOf(prev)) }));
  };

  const handleImageUploadError = (error: string) => {
    dispatch(failItemImageUpload({ itemId: currentItem.grn_trl_id, imageId: '', error }));
  };

  // Nothing is deleted on the server here. The photo leaves the form; a saved photo is
  // remembered by the store and deleted when the GRN is saved, so "Discard changes" keeps it.
  const handleImageRemove = async (imageId: string, target?: { itemId: string; imageUrl: string }) => {
    const removed = currentItem.trl_images?.find((img) => img.id === imageId) ?? (target ? { imageUrl: target.imageUrl } : undefined);
    dispatch(removeItemImage({ itemId: target?.itemId ?? currentItem.grn_trl_id, imageId }));
    // A photo that never reached the server: its file on the phone is not needed.
    // A photo the saved item already had when it was opened is the exception:
    // "Discard changes" puts it back, so its file stays until the correction is
    // checkmarked (commitOpenItem).
    const canComeBack = photosOf(baseline.current).some((img) => img.id === imageId);
    if (removed && isTemporaryGRNImageId(imageId) && !canComeBack) void releaseLocalPhotos([removed.imageUrl]);
    setCurrentItem((prev) => ({
      ...prev,
      trl_images: (prev.trl_images || []).filter((img) => img.id !== imageId),
    }));
  };

  /**
   * A photo that could not be prepared leaves the item for good. Unlike a
   * photo the worker took off, "Discard changes" must not put it back.
   */
  const dropUnpreparedPhoto = (imageId: string, target: { itemId: string; imageUrl: string }) => {
    changeBaselinePhotos((photos) => photos.filter((img) => img.id !== imageId));
    handleImageRemove(imageId, target);
  };

  const processPickedImage = async (result: ImagePicker.ImagePickerResult) => {
    if (!result.canceled && result.assets && result.assets.length > 0) {
      const asset = result.assets[0];
      // The picker wrote this file into the app's cache (a camera shot; a library pick on
      // Android). Registered, it goes once the prepared copy has taken its place, when the photo
      // is refused or removed, or with the form. A file outside the app's folders is refused here.
      void registerLocalPhoto(asset.uri, LOCAL_PHOTO_OWNERS.grnForm, 'capture');
      const itemId = latest.current.currentItem.grn_trl_id;

      const validation = validateImageFile(asset);
      if (!validation.valid) {
        void releaseLocalPhotos([asset.uri]);
        showAlert(tr('grn.itemsStep.addPhotoFailedTitle'), serverText(validation.error, tr('grn.itemsStep.chooseJpegPng')));
        return;
      }

      const tempImageData: GRNImageData = {
        id: `temp_${Date.now()}`,
        imageUrl: asset.uri,
        fileName: asset.fileName || 'item-image.jpg',
        fileSize: asset.fileSize || 0,
        mimeType: asset.mimeType || 'image/jpeg',
        uploadStatus: 'uploading',
        uploadTimestamp: new Date().toISOString(),
      };

      handleImageUploadStart(tempImageData, itemId);

      // A temporary id only prepares the photo on the device. It is uploaded when the GRN
      // is saved, in create and in edit mode: an edit that is discarded must not have added
      // photos, and a line added in this edit has no server id to attach a photo to yet.
      const deferredUploadId = tempGrnId || generateTempGRNId();
      try {
        const uploadResult = await uploadGRNItemImage(asset, deferredUploadId, itemId);
        // The item may have been discarded while the photo was being prepared: then the photo
        // is nobody's (discardOpenItem). No message about it, and its prepared copy is given up like the original.
        if (discardedPhotoIds.current.has(tempImageData.id)) {
          if (uploadResult.success && uploadResult.imageUrl) void releaseLocalPhotos([uploadResult.imageUrl]);
          return;
        }
        if (!uploadResult.success) {
          // The photo could not be prepared (too large, unreadable): say so and take it out again.
          dropUnpreparedPhoto(tempImageData.id, { itemId, imageUrl: asset.uri });
          showAlert(
            tr('grn.photos.captureFailedTitle'),
            serverText(uploadResult.error, tr('grn.photos.captureFailedMessage'), { write: true, photo: true })
          );
          return;
        }
        const uploadedImageData: GRNImageData = {
          id: uploadResult.imageId || tempImageData.id,
          fileName: uploadResult.metadata?.fileName || 'item-image.jpg',
          imageUrl: uploadResult.imageUrl || '',
          storagePath: uploadResult.metadata?.storagePath,
          uploadStatus: 'completed',
          fileSize: uploadResult.metadata?.fileSize,
          mimeType: uploadResult.metadata?.mimeType,
          uploadTimestamp: uploadResult.metadata?.uploadTimestamp,
        };
        handleImageUploadComplete(uploadedImageData, tempImageData.id, itemId);
        // The prepared copy has taken the picked file's place in the form.
        if (uploadedImageData.imageUrl !== asset.uri) void releaseLocalPhotos([asset.uri]);
      } catch (error) {
        log.error('Upload failed', loggableError(error));
        if (discardedPhotoIds.current.has(tempImageData.id)) return;
        // The entry still points at the original file: it is taken out, like a refused photo.
        dropUnpreparedPhoto(tempImageData.id, { itemId, imageUrl: asset.uri });
        showAlert(tr('grn.photos.captureFailedTitle'), tr('grn.photos.captureFailedMessage'));
      }
    }
  };

  const handleCameraIconPress = () => {
    if ((currentItem.trl_images?.length || 0) >= 2) {
      showAlert(tr('grn.photos.limitTitle'), tr('grn.photos.limitEachItem', { count: 2 }));
      return;
    }

    showAlert(tr('grn.photos.addPhotoTitle'), undefined, [
      {
        text: tr('grn.photos.takePhoto'),
        onPress: async () => {
          const { status } = await withNativeHandoff(() => ImagePicker.requestCameraPermissionsAsync());
          if (status !== 'granted') {
            showAlert(tr('grn.photos.cameraAccessTitle'), tr('grn.photos.cameraAccessMessage'));
            return;
          }
          try {
            const result = await withNativeHandoff(() =>
              ImagePicker.launchCameraAsync({
                mediaTypes: 'images' as const,
                allowsEditing: false,
                quality: 0.8,
              })
            );
            await processPickedImage(result);
          } catch (error) {
            log.error('Camera error', loggableError(error));
          }
        },
      },
      {
        text: tr('grn.photos.chooseFromGallery'),
        onPress: async () => {
          // Note: No permissions needed - Android 13+ Photo Picker handles access
          try {
            const result = await withNativeHandoff(() =>
              ImagePicker.launchImageLibraryAsync({
                mediaTypes: 'images' as const,
                allowsEditing: false,
                quality: 0.8,
                allowsMultipleSelection: false,
              })
            );
            await processPickedImage(result);
          } catch (error) {
            log.error('Gallery error', loggableError(error));
          }
        },
      },
      { text: tr('common.cancel'), style: 'cancel' },
    ]);
  };

  const handleStepIndicatorPress = (stepNumber: number) => {
    if (stepNumber === STEP_NUMBERS.HEADER) {
      requestExit({ to: 'details' });
    } else if (stepNumber === STEP_NUMBERS.REVIEW) {
      requestExit({ to: 'review' });
    }
  };

  return (
    <View style={styles.container}>
      <GRNStepIndicator
        steps={grnSteps()}
        currentStep={STEP_NUMBERS.ITEMS}
        completedSteps={getCompletedSteps(STEP_NUMBERS.ITEMS)}
        onCancel={handleCancel}
        cancelMessage={
          hasUnsavedData()
            ? tr('grn.itemsStep.itemsWillBeLost', { count: savedItems.length || items.length })
            : undefined
        }
        // An edited GRN asks before the X only when something was changed since it opened; the Back key here keeps its own
        // job (the step before), so it is not given to the header.
        backOnFirstStep={isCreateMode ? undefined : { hasData: editChanged || isItemDirty(currentItem, baseline.current), enabled: false, exitRoute: '/(tabs)/grn' }}
        onStepPress={handleStepIndicatorPress}
        idLine={numberDate.idLine}
        isEditMode={!isCreateMode}
      />
      <GrnNumberDateDialogs control={numberDate} />

      <View style={styles.formContent}>
        <HorizontalItemForm
          ref={formRef}
          autoFocusItem={!newLineNotice && !itemLocked}
          currentItem={currentItem}
          onFieldChange={updateFormField}
          onSelectItem={handleSelectItem}
          onImagePick={handleCameraIconPress}
          onImageRemove={handleImageRemove}
          stripSlot={stripSlotRef}
          // After a save the cursor is in Item for the next line and the keyboard stays up (WH-442).
          onSaveItem={() => { void saveAndContinue(); }}
          onReviewItem={() => { void saveAndReview(); }}
          isQtyLocked={!isCreateMode && currentItemHasDispatches}
          onQtyLockedPress={handleQtyLockedPress}
          isItemLocked={itemLocked}
          onItemLockedPress={handleLockedPress}
          isWeightLocked={weightLocked}
          onWeightLockedPress={handleLockedPress}
          weightLockedReason={weightLocked ? lockReason : undefined}
          blockedNotice={newLineNotice}
          isValid={isCurrentItemValid}
          isEditing={!!editingItemId}
          editingItemNumber={editingItemNumber}
          savedItemsCount={savedItems.length}
          // The keyboard stays up on this step: nothing here closes it (Design 2.6).
          onViewAll={() => setShowItemsSummarySheet(true)}
        />
      </View>

      {/* Back and Next ask about an item that was not checkmarked, as the step circles do */}
      {/* Not shown while the keyboard is up, whichever field has the cursor (Design, WH-442): the strip never covers it
          and it does not come and go between fields. The banner's check mark saves. */}
      {!keyboardShown && (
      <WizardBottomBar
        currentStep={STEP_NUMBERS.ITEMS}
        totalSteps={GRN_STEP_COUNT}
        onPrevious={() => requestExit({ to: 'details' })}
        previousAccessibilityLabel={tr('grn.itemsStep.backToDetails')}
        onNext={() => requestExit({ to: 'review' })}
        // Add item runs the check mark's check; while a saved item is corrected the same button is Save changes. It
        // stays pressable when the line is incomplete: the tap shows what is missing (owner decision D7).
        onAdd={newLineNotice ? undefined : () => { void saveAndContinue(); }}
        addLabel={editingItemId ? tr('components.wizard.saveChanges') : undefined}
        addDisabled={isNavigating}
        addTestID="grn-items-add"
        isLoading={isNavigating}
        loadingLabel={tr('grn.itemsStep.openingReview')}
      />
      )}

      <ItemsSummaryBottomSheet
        isVisible={showItemsSummarySheet}
        onClose={() => setShowItemsSummarySheet(false)}
        items={savedItems}
        onRemoveItem={handleRemoveItem}
        onEditItem={handleSheetEditItem}
        onDismissed={() => openRowAfterSheetRef.current()}
        editingItemId={editingItemId ?? undefined}
        lineLocks={lineLocks}
        removeBlockedReasons={removeBlockedReasons}
      />

      {/* Drawn last, so it is over the bottom bar: the keyboard strip on the keyboard's top edge (STYLE_GUIDE 5.2) */}
      <KeyboardStripSlot ref={stripSlotRef} />
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  container: {
    flex: 1,
    backgroundColor: t.background.base,
  },
  formContent: {
    flex: 1,
  },
});

export default GrnItemsStep;
