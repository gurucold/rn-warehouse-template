/**
 * Dispatch Items Step (step 2 of 2) - Unified Create/Edit Component
 * "Add item" opens one full-screen "Choose goods" sheet; a pick opens the quantity (number pad, "All", the four step
 * buttons) above the list of lines; the keyboard's "Next" key saves the line into the list. "Create dispatch" (or "Save
 * changes" in an edit) saves the dispatch with today's confirmation and checks: there is no Review step (WH-444).
 * Uses mode prop to differentiate between create and edit flows
 *
 * Uses useDispatchForm for form state and useDispatchSave for the save.
 */

import { NO_SUGGESTIONS } from '@/constants/noSuggestions';
import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import type { RefObject } from 'react';
import { View, Text, StyleSheet, TextInput, Pressable, Platform, Vibration, Keyboard, AccessibilityInfo } from 'react-native';
import { LotFacts } from '@/features/dispatch/components/LotFacts';
import { StockReadError, useDispatchLinesTable } from '@/features/dispatch/components/DispatchLinesTable';
import { KeyboardStrip, KeyboardStripSlot, type KeyboardStripSlotHandle } from '@/components/KeyboardStrip';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { FIELD_BLOCK_ID, useRevealScrollRef } from '@/hooks/useRevealFocusedField';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { DispatchStepIndicator, dispatchSteps } from '@/components/DispatchStepIndicator';
import SwipeableFormStep from '@/components/SwipeableFormStep';
import WizardBottomBar from '@/components/WizardBottomBar';
import { useKeyboardShown } from '@/hooks/useKeyboardShown';
import { InlineValidation } from '@/components/fiori/InlineValidation';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, iconSize, layout, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { useDispatchForm } from '@/hooks/useDispatchForm';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { clearInitialChooseGoodsGrn, selectInitialChooseGoodsGrnId } from '@/store/slices/dispatchFormSlice';
import { ChooseGoodsSheet } from '@/features/dispatch/components/ChooseGoodsSheet';
import { DispatchSaveDialogs } from '@/features/dispatch/components/DispatchSaveDialogs';
import { LostAnswerStrip } from '@/features/dispatch/components/LostAnswerStrip';
import { useDispatchSave } from '@/features/dispatch/hooks/useDispatchSave';
import { DispatchNumberDateDialogs, useDispatchNumberDate } from '@/features/dispatch/hooks/useDispatchNumberDate';
import { getGRNDetailById } from '@/features/dispatch/services/grnDetailService';
import { validateSingleItem, checkDuplicateLots } from '@/features/dispatch/schemas/dispatchValidation';
import type { GRNDetailHeader, GRNDetailItem, DispatchItemData, ItemFormData, OrderLotAsk } from '@/types/dispatch.types';
import { EMPTY_DISPATCH_ITEM } from '@/types/dispatch.types';
import { DISPATCH_STEP_COUNT, DISPATCH_STEP_NUMBERS, getDispatchCompletedSteps } from '@/constants/dispatchSteps';
import { isOtherCustomersStock } from '@/features/dispatch/utils/lotOwnership';
import { readDispatchQuantityInput } from '@/features/dispatch/utils/dispatchQuantityInput';
import { showAlert } from '@/utils/alert';
import { invoicedLineText } from '@/features/dispatch/components/ItemsSummaryBottomSheet';
import { formatNumber, formatWeightEach, formatWeightPlain, shownWeight } from '@/utils/formatters';
import { formatPackages, packNoun, packNounCapital } from '@/utils/packagingWord';
import { localizeDigits, t as tr, formatIdentifier } from '@/i18n';
import type { TextInputRef } from '@/types/nativeRefs';

/** The bags a saved dispatch held per lot, for a form that holds none (a new dispatch). */
const NO_HELD_BAGS: Record<string, number> = {};
/** What an order asks of each lot, for a form that is not made from an order. */
const NO_ORDER_LOTS: Record<string, OrderLotAsk> = {};

interface DispatchItemsStepProps {
    mode: 'create' | 'edit';
    /**
     * The phone's Back key. The route owns the key (`useBackHandler`); while this
     * step is mounted it puts its own way back here, the one the footer's Back
     * button takes, so the key asks "Go back to details?" as the button does.
     */
    backGuard?: RefObject<(() => void) | null>;
}

/** The form holds a change to a saved line: the lot or the bags, the two things a save sends for a line. */
const savedLineChanged = (form: { grnItems_id?: unknown; disp_quantity?: number | null }, saved: { grnItems_id?: unknown; disp_quantity?: number | null }): boolean =>
    form.grnItems_id !== saved.grnItems_id || form.disp_quantity !== saved.disp_quantity;

/** The errors without the quantity's: it was changed, so what it said is out of date. */
const withoutQuantityError = (errors: Record<string, string>): Record<string, string> => {
    const next = { ...errors };
    delete next.disp_quantity;
    return next;
};

const newItemId = () => `item_${Date.now()}_${Math.random()}`;
const emptyItem = (): ItemFormData => ({ ...EMPTY_DISPATCH_ITEM, unique_id: newItemId() });
const nonBlankName = (name?: string | null): string => {
    const trimmed = (name ?? '').trim();
    return trimmed.length > 0 ? trimmed : tr('common.unknown');
};

export function DispatchItemsStep({ mode, backGuard: backGuardRef }: DispatchItemsStepProps) {
    const styles = useThemedStyles(makeStyles);
    const t = useTokens();

    const { id } = useLocalSearchParams<{ id: string }>();

    // Use the consolidated dispatch form hook
    const form = useDispatchForm({
        mode,
        dispatchIdParam: id,
    });
    const {
        header,
        items: savedItems,
        heldBags = NO_HELD_BAGS,
        orderLots = NO_ORDER_LOTS,
        isCreateMode,
        returnToCaller = false,
        isChanged: editChanged,
        isCheckingAnswer,
        isReloading,
        addFormItems,
        updateFormItem,
        removeFormItem,
        navigateToStep,
        resetFormState,
    } = form;

    // The save moved here from the Review step, and the header's number and date buttons are on this step too.
    const save = useDispatchSave(form, id);
    // While the keyboard is up the bottom bar and its note are not shown: the strip's "Add" saves the line (design section 9).
    const keyboardShown = useKeyboardShown();
    const numberDate = useDispatchNumberDate(form);

    // Refs
    const scrollViewRef = useRevealScrollRef<KeyboardAwareScrollView>();
    const quantityInputRef = useRef<TextInputRef>(null);
    const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const savingLine = useRef(false);
    const editRequestRef = useRef(0);
    const stripSlotRef = useRef<KeyboardStripSlotHandle>(null);
    const [quantityFocused, setQuantityFocused] = useState(false);
    useEffect(
        () => () => {
            if (focusTimer.current) clearTimeout(focusTimer.current);
        },
        []
    );
    /** The cursor goes into the quantity with the number pad, once the sheet has closed. */
    const focusQuantitySoon = useCallback(() => {
        if (focusTimer.current) clearTimeout(focusTimer.current);
        focusTimer.current = setTimeout(() => quantityInputRef.current?.focus(), 450);
    }, []);

    // The line being added or changed (the open panel), when there is one
    const [currentItem, setCurrentItem] = useState<ItemFormData>(emptyItem);
    const [panelOpen, setPanelOpen] = useState(false);
    // Tracks live-stock load cycles (`lotStock`) vs per-edit `getGRNDetailById` / `handleGoodsPick` reads, so
    // an older cached `stockOf` never overwrites fresher stock while a later `stockOf` refresh updates the panel.
    const [stockEpoch, setStockEpoch] = useState(0);
    // The latest epoch for an edit read that resolves later (its closure holds the epoch of its own render).
    const stockEpochRef = useRef(stockEpoch);
    useEffect(() => {
        stockEpochRef.current = stockEpoch;
    });
    const [detailStockSync, setDetailStockSync] = useState<{ uniqueId: string; lotId: string; epoch: number } | null>(null);

    // Quantity text that is not a whole number ("12.5", "-5"): shown as typed until it is corrected.
    const [rejectedQuantityText, setRejectedQuantityText] = useState<string | null>(null);

    // Editing state - tracks which item is being edited (null = adding new item)
    const [editingItemId, setEditingItemId] = useState<string | null>(null);

    const reduxDispatch = useAppDispatch();
    const initialChooseGoodsGrnId = useAppSelector(selectInitialChooseGoodsGrnId);

    // WH-481: auto-open Choose goods with the source GRN expanded once on step 2 (cleared from Redux right after mount).
    const [showGoodsSheet, setShowGoodsSheet] = useState(
        () => mode === 'create' && Boolean(initialChooseGoodsGrnId)
    );
    const [initialOpenGrnId, setInitialOpenGrnId] = useState<string | null>(
        () => (mode === 'create' ? initialChooseGoodsGrnId : null)
    );
    useEffect(() => {
        if (mode === 'create' && initialChooseGoodsGrnId) {
            reduxDispatch(clearInitialChooseGoodsGrn());
        }
    }, [mode, initialChooseGoodsGrnId, reduxDispatch]);

    // Validation state
    const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});

    // Loading state for the save of a line
    const [isAddingItem, setIsAddingItem] = useState(false);

    // Dialog states for dark mode compliant confirmations
    const [showClearItemDialog, setShowClearItemDialog] = useState(false);
    const [showUnsavedBackDialog, setShowUnsavedBackDialog] = useState(false);
    const [showUnsavedEditDialog, setShowUnsavedEditDialog] = useState(false);

    // The X in the step header asks before it calls this, so there is no second question here.
    const handleCancel = () => {
        resetFormState();
        if (isCreateMode) {
            if (returnToCaller) {
                if (router.canGoBack()) {
                    void router.back();
                } else {
                    void router.replace('/(tabs)/dispatch');
                }
            } else {
                void router.replace('/dispatch');
            }
        } else {
            // The steps of an edit replace each other, so the dispatch's page is one step back. (Two backs left it too.)
            void router.back();
        }
    };

    const resetEditState = () => {
        editRequestRef.current++;
        setEditingItemId(null);
        setPanelOpen(false);
        setCurrentItem(emptyItem());
        setDetailStockSync(null);
        setValidationErrors({});
        // With the item, so the new form is never drawn with the text of the one it replaces.
        setRejectedQuantityText(null);
    };

    // "Add item": the goods are chosen first, then the quantity.
    const openAddItem = () => {
        resetEditState();
        Keyboard.dismiss();
        setShowGoodsSheet(true);
    };

    // A lot was chosen in "Choose goods": GRN, item and lot come together, and the quantity opens.
    const handleGoodsPick = (grn: GRNDetailHeader, lot: GRNDetailItem) => {
        // The bags the saved dispatch held on this lot count towards its stock limit (the server gives them back on a
        // save). They are the ones the dispatch held when it was read, per lot, and they do not move with a line.
        const heldBagsOfLot = heldBags[lot.id] ?? 0;
        editRequestRef.current++;
        setDetailStockSync({ uniqueId: currentItem.unique_id, lotId: lot.id, epoch: stockEpoch });
        setCurrentItem((prev) => ({
            ...prev,
            grns_id: grn.id,
            grns_gr_no: grn.gr_no,
            grns_date: grn.date,
            grns_customer_name: grn.customer_name,
            grns_customer_id: grn.customer_id,
            grnItems_id: lot.id,
            grnItems_item_id: lot.item_id,
            grnItems_item_name: lot.item_name,
            grnItems_quantity: lot.quantity,
            grnItems_stock: lot.stock,
            grnItems_package_mark: lot.package_mark,
            grnItems_packaging: lot.packaging,
            grnItems_rack: lot.rack,
            grnItems_weight: lot.weight,
            ...(lot.track_weight === undefined ? {} : { grnItems_track_weight: lot.track_weight }),
            // The same lot keeps its bags; another lot starts again.
            disp_quantity: prev.grnItems_id === lot.id ? prev.disp_quantity : 0,
            original_disp_quantity: heldBagsOfLot,
        }));
        setRejectedQuantityText(null);
        setValidationErrors({});
        setPanelOpen(true);
        setShowGoodsSheet(false);
        focusQuantitySoon();
    };

    // Handle quantity change
    const handleQuantityChange = (text: string) => {
        const { quantity, isWholeNumber } = readDispatchQuantityInput(text);
        setCurrentItem((prev) => ({
            ...prev,
            disp_quantity: quantity,
        }));
        // Text that is not a whole number stays in the field as typed, with the reason under it.
        setRejectedQuantityText(isWholeNumber ? null : text);

        setValidationErrors((prev) => {
            const rest = withoutQuantityError(prev);
            return isWholeNumber ? rest : { ...rest, disp_quantity: tr('dispatch.validation.quantityWhole') };
        });
    };

    // Handle quick quantity adjustment (+/- buttons)
    const handleQuickQuantityChange = (delta: number) => {
        if (!currentItem.grnItems_id) return;

        setRejectedQuantityText(null);
        setCurrentItem((prev) => ({
            ...prev,
            disp_quantity: Math.max(0, (prev.disp_quantity ?? 0) + delta),
        }));
        setValidationErrors(withoutQuantityError);
    };

    // Max allowed quantity: the lot's stock plus the bags the saved dispatch held on it (none in a new dispatch)
    const maxAllowedQty = (currentItem.grnItems_stock ?? 0) + (currentItem.original_disp_quantity ?? 0);

    // "All": every bag the lot can give this dispatch.
    const handleAll = () => {
        setRejectedQuantityText(null);
        setCurrentItem((prev) => ({ ...prev, disp_quantity: maxAllowedQty }));
        setValidationErrors(withoutQuantityError);
    };

    // Lots already on the dispatch (the line being changed excluded): "Already added" in "Choose goods".
    const addedLotIds = useMemo(
        () => savedItems.filter((item) => item.unique_id !== editingItemId).map((item) => item.grnItems_id).filter(Boolean),
        [savedItems, editingItemId]
    );
    // An edit holds bags on lots whose stock may now be 0: they stay listed.
    const keepLotIds = useMemo(() => Object.keys(heldBags), [heldBags]);

    // After a tap on an incomplete line: the quantity takes the cursor.
    const focusFirstMissingField = (errors: Record<string, string>) => {
        if (errors.disp_quantity) quantityInputRef.current?.focus();
    };

    // The keyboard's "Next" key (and the check of the line): saves the line into the list.
    const handleAddItem = async () => {
        // One save at a time: a second tap or key press before the first has answered would add the line twice.
        if (savingLine.current) return;
        savingLine.current = true;
        // Immediately show loading state for instant feedback
        setIsAddingItem(true);

        try {
            const isEditing = editingItemId !== null;

            const validation = await validateSingleItem(currentItem);
            const hasRejectedQuantity = rejectedQuantityText !== null;
            const errors = hasRejectedQuantity
                ? { ...validation.errors, disp_quantity: tr('dispatch.validation.quantityWhole') }
                : validation.errors;

            if (!validation.isValid || hasRejectedQuantity) {
                setValidationErrors(errors);
                focusFirstMissingField(errors);
                return;
            }

            // Check for duplicate lots
            const otherItems = isEditing
                ? savedItems.filter((item) => item.unique_id !== editingItemId)
                : savedItems;
            const allItems = [...otherItems, currentItem as DispatchItemData];
            const duplicateCheck = checkDuplicateLots(allItems);

            if (duplicateCheck.hasDuplicates) {
                showAlert(
                    tr('dispatch.items.lotAlreadyAddedTitle'),
                    tr('dispatch.items.lotAlreadyAddedMessage')
                );
                return;
            }

            if (isEditing) {
                updateFormItem(editingItemId, currentItem);
            } else {
                addFormItems([currentItem as DispatchItemData]);
            }

            // Haptic feedback on item add/update
            Vibration.vibrate(5);
            Keyboard.dismiss();
            AccessibilityInfo.announceForAccessibility(
                tr(isEditing ? 'dispatch.items.lineChanged' : 'dispatch.items.lineAdded', {
                    item: currentItem.grnItems_item_name,
                    quantity: formatPackages(currentItem.disp_quantity, currentItem.grnItems_packaging),
                })
            );
            resetEditState();
        } finally {
            savingLine.current = false;
            setIsAddingItem(false);
        }
    };

    // A line on a live invoice is read only: its bags cannot change here (the server would refuse the save).
    const refuseInvoicedLine = (item: DispatchItemData): boolean => {
        const onInvoice = invoicedLineText(item);
        if (!onInvoice) return false;
        showAlert(tr('dispatch.refusal.lineInvoicedTitle'), onInvoice);
        return true;
    };

    // Handle delete item
    const handleDeleteItem = (item: DispatchItemData) => {
        if (refuseInvoicedLine(item)) return;
        if (editingItemId === item.unique_id) resetEditState();
        removeFormItem(item.unique_id);
        // Haptic feedback on item delete
        Vibration.vibrate(5);
        AccessibilityInfo.announceForAccessibility(tr('dispatch.items.lineRemoved', { item: item.grnItems_item_name }));
    };

    // A tap on a line opens its quantity to change it.
    const handleEditItem = async (item: DispatchItemData) => {
        if (refuseInvoicedLine(item)) return;
        const requestId = ++editRequestRef.current;
        const liveStock = !isCreateMode ? lotStock.stockOf(item.grnItems_id) : undefined;
        setEditingItemId(item.unique_id);
        setPanelOpen(true);
        setDetailStockSync(null);
        setRejectedQuantityText(null);
        setValidationErrors({});
        setCurrentItem({
            unique_id: item.unique_id,
            grns_id: item.grns_id,
            grns_gr_no: item.grns_gr_no,
            grns_date: item.grns_date,
            grns_customer_name: item.grns_customer_name,
            grns_customer_id: item.grns_customer_id,
            grnItems_id: item.grnItems_id,
            grnItems_item_id: item.grnItems_item_id,
            grnItems_item_name: item.grnItems_item_name,
            grnItems_quantity: item.grnItems_quantity,
            grnItems_stock: liveStock ?? item.grnItems_stock,
            grnItems_package_mark: item.grnItems_package_mark,
            grnItems_packaging: item.grnItems_packaging,
            grnItems_rack: item.grnItems_rack,
            grnItems_weight: item.grnItems_weight,
            ...(item.grnItems_track_weight === undefined ? {} : { grnItems_track_weight: item.grnItems_track_weight }),
            disp_quantity: item.disp_quantity,
            // What the dispatch held on this line's lot when it was read, not what the line itself says: the line
            // may have been moved to another lot since.
            original_disp_quantity: heldBags[item.grnItems_id] ?? 0,
        });
        Vibration.vibrate(5);
        scrollViewRef.current?.scrollToPosition(0, 0, true);
        focusQuantitySoon();

        const startedEpoch = stockEpochRef.current;
        try {
            // The GRN is read by its id (two can hold one number): its customer, for the notice, and the lot's stock now.
            const result = await getGRNDetailById(item.grns_id, true);
            if (requestId !== editRequestRef.current) return;
            if (result.success && result.data) {
                const { customer_id: customerId, customer_name: customerName } = result.data.grn;
                const found = result.data.items.find((entry) => entry.id === item.grnItems_id);
                // A live stock read started since this one began: its figure is newer than this answer and stays.
                const lot = stockEpochRef.current > startedEpoch ? undefined : found;
                if (lot !== undefined) {
                    setDetailStockSync({ uniqueId: item.unique_id, lotId: item.grnItems_id, epoch: stockEpochRef.current });
                }
                setCurrentItem((prev) =>
                    prev.unique_id === item.unique_id
                        ? {
                              ...prev,
                              grns_customer_id: customerId,
                              grns_customer_name: customerName || prev.grns_customer_name,
                              ...(prev.grnItems_id === item.grnItems_id && lot !== undefined ? { grnItems_stock: lot.stock } : {}),
                          }
                        : prev
                );
            }
        } catch {
            // The panel keeps what the line says; the save checks the stock on the server in any case.
        }
    };

    // The panel's X on a saved line: the correction is given up (after a question when the bags were changed)
    // and the saved line stays as it was saved.
    const handleCancelEdit = () => {
        const originalItem = savedItems.find((item) => item.unique_id === editingItemId);
        if (!originalItem || !savedLineChanged(currentItem, originalItem)) {
            resetEditState();
            return;
        }
        setShowUnsavedEditDialog(true);
    };

    // Check if user has entered significant data (lot + quantity)
    const hasSignificantData = !!currentItem.grnItems_id && (currentItem.disp_quantity ?? 0) > 0;

    // The panel's X on a new line: gives it up (after a question when the lot and bags were entered).
    const handleClearCurrentItem = () => {
        if (hasSignificantData) setShowClearItemDialog(true);
        else resetEditState();
    };

    // The line on screen holds something that is not in the saved form yet.
    const itemFormIsDirty = () => {
        if (!panelOpen) return false;
        if (editingItemId === null) return true;
        const original = savedItems.find((item) => item.unique_id === editingItemId);
        return original ? savedLineChanged(currentItem, original) : false;
    };

    const isCurrentItemValid =
        !!currentItem.grns_gr_no &&
        !!currentItem.grnItems_item_id &&
        !!currentItem.grnItems_id &&
        rejectedQuantityText === null &&
        (currentItem.disp_quantity ?? 0) > 0 &&
        (currentItem.disp_quantity ?? 0) <= maxAllowedQty;

    // Handle back navigation
    const handleBack = () => {
        if (savedItems.length > 0 || isCurrentItemValid) {
            setShowUnsavedBackDialog(true);
        } else {
            void navigateToStep(DISPATCH_STEP_NUMBERS.INFO);
        }
    };

    const handleUnsavedBackConfirm = () => {
        setShowUnsavedBackDialog(false);
        void navigateToStep(DISPATCH_STEP_NUMBERS.INFO);
    };

    // The Back key takes the same way back. Set again after every drawing, so the
    // key always asks about the items and the form as they are now.
    useEffect(() => {
        if (backGuardRef) backGuardRef.current = handleBack;
    });
    useEffect(() => {
        if (!backGuardRef) return undefined;
        return () => {
            backGuardRef.current = null;
        };
    }, [backGuardRef]);

    // Handle step indicator press for navigation
    const handleStepIndicatorPress = (stepNumber: number) => {
        if (stepNumber === DISPATCH_STEP_NUMBERS.INFO) {
            // As the footer's Back: asks first when items would be left behind.
            handleBack();
        }
    };

    const stepsLocked = isCheckingAnswer || isReloading;
    const exceedsMax = rejectedQuantityText === null && (currentItem.disp_quantity ?? 0) > maxAllowedQty;
    const quantityHasError = !!validationErrors.disp_quantity || exceedsMax;
    // The weight of one bag of the lot ("50 kg each"); null when the lot has none.
    const lotWeightEach = formatWeightEach(shownWeight(currentItem.grnItems_weight, currentItem.grnItems_track_weight));
    const packaging = currentItem.grnItems_packaging;

    // The lines as a table, newest first (Item | GRN/Received | Qty), with sticky Total at the card's bottom (hidden while the keyboard is up)
    const { dataTable: linesTable, stock: lotStock } = useDispatchLinesTable({
        items: savedItems,
        isCreateMode,
        orderLots,
        onEdit: (item) => void handleEditItem(item),
        onRemove: handleDeleteItem,
        disabled: stepsLocked,
        hideTotal: keyboardShown,
        customerId: header.customer_id,
    });
    const [prevStockStatus, setPrevStockStatus] = useState(lotStock.status);
    const [prevStockOf, setPrevStockOf] = useState(() => lotStock.stockOf);
    let currentStockEpoch = stockEpoch;
    if (lotStock.status !== prevStockStatus) {
        setPrevStockStatus(lotStock.status);
        if (lotStock.status === 'loading') {
            currentStockEpoch = stockEpoch + 1;
            setStockEpoch(currentStockEpoch);
        }
    }
    if (lotStock.stockOf !== prevStockOf) {
        setPrevStockOf(() => lotStock.stockOf);
        if (!isCreateMode && panelOpen && currentItem.grnItems_id) {
            const live = lotStock.stockOf(currentItem.grnItems_id);
            const syncedForCurrent =
                detailStockSync !== null &&
                detailStockSync.uniqueId === currentItem.unique_id &&
                detailStockSync.lotId === currentItem.grnItems_id;
            if (live !== undefined && (!syncedForCurrent || currentStockEpoch > detailStockSync.epoch)) {
                setCurrentItem((prev) =>
                    prev.unique_id === currentItem.unique_id &&
                    prev.grnItems_id === currentItem.grnItems_id &&
                    prev.grnItems_stock !== live
                        ? { ...prev, grnItems_stock: live }
                        : prev
                );
            }
        }
    }
    const lines = savedItems;
    // Back from a GRN opened over the form (the GRN number link on a line): in an edit the stock is read again, since the
    // GRN may have been changed. The form itself stays as it was; this screen stays mounted under the GRN.
    const retryStockRef = useRef(lotStock.retry);
    useEffect(() => {
        retryStockRef.current = lotStock.retry;
    });
    const focusedBefore = useRef(false);
    // Back from a GRN opened by "View GRN" in "Choose goods": the sheet opens again as it was left (WH-469).
    const reopenGoodsSheet = useRef(false);
    useFocusEffect(
        useCallback(() => {
            if (focusedBefore.current && !isCreateMode) retryStockRef.current();
            focusedBefore.current = true;
            if (reopenGoodsSheet.current) {
                reopenGoodsSheet.current = false;
                setShowGoodsSheet(true);
            }
        }, [isCreateMode])
    );

    const renderError = (message?: string) =>
        message ? (
            <View style={styles.errorRow} accessibilityRole="alert">
                <Icon name="alert-circle" size={iconSize.sm} color={t.status.negative.text} />
                <Text style={styles.errorText}>{message}</Text>
            </View>
        ) : null;

    const quickButton = (delta: number) => (
        <Pressable
            key={delta}
            style={({ pressed }) => [
                styles.quickButton,
                pressed && !!currentItem.grnItems_id && styles.quickButtonPressed,
                !currentItem.grnItems_id && styles.disabled,
            ]}
            onPress={() => handleQuickQuantityChange(delta)}
            disabled={!currentItem.grnItems_id}
            accessibilityRole="button"
            accessibilityLabel={delta > 0 ? tr('dispatch.items.addPacks', { packs: formatPackages(delta, packaging) }) : tr('dispatch.items.removePacks', { packs: formatPackages(-delta, packaging) })}
            accessibilityState={{ disabled: !currentItem.grnItems_id }}
        >
            <Text style={styles.quickButtonText}>{localizeDigits(delta > 0 ? `+${delta}` : `−${-delta}`)}</Text>
        </Pressable>
    );

    // The panel of the line being added or changed
    const quantityLabel = tr('dispatch.items.packsToDispatch', { things: packNounCapital(packaging) });
    const panel = panelOpen ? (
        <View style={styles.panel} testID="dispatch-items-panel">
            <View style={styles.goodsRow}>
                <Pressable
                    style={({ pressed }) => [styles.goodsButton, pressed && styles.rowPressed]}
                    onPress={() => {
                        Keyboard.dismiss();
                        setShowGoodsSheet(true);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={tr('dispatch.items.chooseGoods')}
                    accessibilityValue={{ text: `${currentItem.grnItems_item_name}, ${tr('dispatch.grnSheet.grnNumbered', { number: formatIdentifier(currentItem.grns_gr_no) })}` }}
                >
                    <Text style={styles.goodsText} numberOfLines={1}>
                        {`${currentItem.grnItems_item_name} · ${tr('dispatch.grnSheet.grnNumbered', { number: formatIdentifier(currentItem.grns_gr_no) })}`}
                    </Text>
                    <Icon name="chevron-right" size={iconSize.md} color={t.icon.secondary} />
                </Pressable>
                <Pressable
                    style={({ pressed }) => [styles.iconButton, pressed && styles.rowPressed]}
                    onPress={editingItemId === null ? handleClearCurrentItem : handleCancelEdit}
                    accessibilityRole="button"
                    accessibilityLabel={editingItemId === null ? tr('dispatch.items.clearItem') : tr('dispatch.items.stopEditing')}
                >
                    <Icon name="close" size={iconSize.lg} color={t.icon.primary} />
                </Pressable>
            </View>

            {/* Another customer's goods: said, not refused (WH-537). */}
            {isOtherCustomersStock(header.customer_id, currentItem.grns_customer_id) ? (
                <View style={styles.otherCustomerNotice}>
                    <InlineValidation
                        variant="info"
                        announce
                        testID="dispatch-items-other-customer-notice"
                        message={tr('dispatch.items.otherCustomerNotice', {
                            owner: nonBlankName(currentItem.grns_customer_name),
                            grn: formatIdentifier(currentItem.grns_gr_no),
                            customer: nonBlankName(header.customer_name),
                        })}
                    />
                </View>
            ) : null}

            {/* The lot's mark, rack and weight, each with its icon, above the quantity; a part the lot does not have is left out */}
            <LotFacts
                mark={currentItem.grnItems_package_mark}
                rack={currentItem.grnItems_rack}
                weight={formatWeightPlain(shownWeight(currentItem.grnItems_weight, currentItem.grnItems_track_weight))}
                spokenWeight={lotWeightEach}
                textStyle={styles.lotLineText}
                testID="dispatch-items-lot-details"
            />

            {/* The label, the stock said once, and "All". The group ends at the error under the row: the block the wizard bar keeps above itself. */}
            <View nativeID={FIELD_BLOCK_ID}>
                <View style={styles.labelRow}>
                    <Text style={[styles.label, quantityHasError && styles.labelError]}>
                        {quantityLabel}
                        <Text style={styles.required}> *</Text>
                    </Text>
                    <View style={styles.stockAndAll}>
                        {lotStock.failed ? (
                            <StockReadError onRetry={lotStock.retry} />
                        ) : (
                            <Text style={styles.stockText}>{tr('dispatch.items.inStock', { count: formatNumber(maxAllowedQty) })}</Text>
                        )}
                        <Pressable
                            style={({ pressed }) => [styles.allButton, pressed && styles.rowPressed, maxAllowedQty <= 0 && styles.disabled]}
                            onPress={handleAll}
                            disabled={maxAllowedQty <= 0}
                            accessibilityRole="button"
                            accessibilityLabel={tr('dispatch.items.allSpoken', { count: formatNumber(maxAllowedQty) })}
                            accessibilityState={{ disabled: maxAllowedQty <= 0 }}
                        >
                            <Text style={styles.allText}>{tr('dispatch.items.all', { count: formatNumber(maxAllowedQty) })}</Text>
                        </Pressable>
                    </View>
                </View>

                <View style={styles.quantityRow}>
                    <View style={[styles.inputContainer, styles.quantityInputContainer, quantityHasError && styles.inputError]}>
                        <Icon name="counter" size={iconSize.md} color={t.icon.secondary} style={styles.inputIcon} />
                        <TextInput
                            ref={quantityInputRef}
                            accessibilityLabel={quantityLabel}
                            style={styles.input}
                            value={
                                rejectedQuantityText ??
                                ((currentItem.disp_quantity ?? 0) > 0 ? localizeDigits((currentItem.disp_quantity ?? 0).toString()) : '')
                            }
                            onChangeText={handleQuantityChange}
                            placeholder={packNounCapital(packaging)}
                            placeholderTextColor={t.text.placeholder}
                            keyboardType="number-pad"
                            {...NO_SUGGESTIONS}
                            // The keyboard's "Next" key saves the line.
                            returnKeyType="next"
                            submitBehavior="submit"
                            onSubmitEditing={() => void handleAddItem()}
                            onFocus={() => setQuantityFocused(true)}
                            onBlur={() => setQuantityFocused(false)}
                            editable={!!currentItem.grnItems_id}
                        />
                    </View>
                    <View style={styles.quickButtons}>{[-10, -5, 5, 10].map(quickButton)}</View>
                </View>
                {exceedsMax &&
                    renderError(
                        // The limit includes the bags the saved dispatch held on this lot; in a new
                        // dispatch, and on a lot it did not hold, it is the available stock alone.
                        tr((currentItem.original_disp_quantity ?? 0) > 0 ? 'dispatch.items.maxPacksOriginal' : 'dispatch.items.maxPacksAvailable', {
                            packs: formatPackages(maxAllowedQty, packaging),
                        })
                    )}
                {/* Above the limit the line above already gives the reason, with the number. */}
                {!exceedsMax && renderError(validationErrors.disp_quantity)}
                {/* A new dispatch from an order: what the order asks of this lot, so the quantity can be checked against it. */}
                {currentItem.grnItems_id && orderLots[currentItem.grnItems_id] ? (
                    <View style={styles.orderAsksRow} testID="dispatch-items-order-asks">
                        <Icon name="clipboard-text-outline" size={iconSize.sm} color={t.status.informative.text} />
                        <Text style={styles.orderAsksText}>
                            {tr('dispatch.items.orderAsks', { bags: formatPackages(orderLots[currentItem.grnItems_id].requested, packaging) })}
                        </Text>
                    </View>
                ) : null}
            </View>
        </View>
    ) : null;

    // The keyboard strip while the quantity has the cursor: one primary button at its right end does what the keyboard's
    // "Next" does (an iPhone's number pad has no such key). Disabled while the quantity is empty.
    const quantityEmpty = (currentItem.disp_quantity ?? 0) <= 0 && rejectedQuantityText === null;
    // The open item's action, one source for the strip's button and the bottom bar's button (WH-460): the same label,
    // handler and disabled state, so the two cannot differ.
    const itemActionLabel = editingItemId === null ? tr('dispatch.items.addLine') : tr('common.save');
    const itemActionDisabled = quantityEmpty || isAddingItem;
    const runItemAction = () => void handleAddItem();
    // Exactly one of the two shows while a panel is open: the strip while the on-screen keyboard is up with the cursor in
    // the quantity, the bottom bar's button whenever the keyboard is down (a hardware keyboard included).
    const stripShown = panelOpen && quantityFocused && keyboardShown;
    const barItemAction = panelOpen && !keyboardShown;
    const stripContent = stripShown ? (
            <KeyboardStrip
                testID="dispatch-quantity-strip"
                trailing={
                    <Pressable
                        style={({ pressed }) => [styles.stripAdd, pressed && styles.stripAddPressed, itemActionDisabled && styles.disabled]}
                        onPress={runItemAction}
                        disabled={itemActionDisabled}
                        accessibilityRole="button"
                        accessibilityLabel={itemActionLabel}
                        accessibilityState={{ disabled: itemActionDisabled }}
                        testID="dispatch-quantity-strip-add"
                    >
                        <Text style={styles.stripAddText}>{itemActionLabel}</Text>
                    </Pressable>
                }
            />
        ) : null;
    useEffect(() => {
        stripSlotRef.current?.show(stripContent);
    });
    useEffect(() => () => {
        stripSlotRef.current?.show(null);
    }, []);

    const createLabel = isCreateMode ? tr('dispatch.review.createDispatch') : tr('dispatch.review.saveChanges');
    const createBusyLabel = isReloading ? tr('dispatch.form.loading') : isCreateMode ? tr('dispatch.review.creating') : tr('dispatch.review.savingChanges');

    return (
        <View style={styles.container}>
            <DispatchStepIndicator
                steps={dispatchSteps()}
                currentStep={DISPATCH_STEP_NUMBERS.ITEMS}
                completedSteps={getDispatchCompletedSteps(DISPATCH_STEP_NUMBERS.ITEMS)}
                onCancel={handleCancel}
                // While the server is asked what became of the request, the X is the only way out, and it warns
                // ("Keep waiting" / "Leave anyway")
                disabled={isCheckingAnswer}
                leaveWarning={isCheckingAnswer ? tr('errors.lostAnswer.leaveWarning') : undefined}
                cancelMessage={
                    isCreateMode
                        ? savedItems.length > 0
                            ? tr('dispatch.wizard.discardItemsMessage', { count: savedItems.length })
                            : tr('dispatch.wizard.discardDetailsMessage')
                        : tr('dispatch.wizard.discardChangesMessage')
                }
                // An edited dispatch asks before the X only when something was changed since it opened; Back here goes to the step before.
                backOnFirstStep={isCreateMode ? undefined : { hasData: editChanged || itemFormIsDirty(), enabled: false, exitRoute: '/(tabs)/dispatch' }}
                {...numberDate.indicator}
                // No step circles while locked
                onStepPress={stepsLocked ? undefined : handleStepIndicatorPress}
                isEditMode={!isCreateMode}
            />

            {isCheckingAnswer ? <LostAnswerStrip kind="save" testID="dispatch-review-checking" /> : null}

            {save.orderEmpty ? (
                <View style={styles.orderEmptyStrip} testID="dispatch-review-order-empty">
                    <InlineValidation variant="warning" message={tr('dispatch.refusal.orderEmpty')} />
                </View>
            ) : null}

            <SwipeableFormStep
                onSwipeLeft={() => undefined}
                onSwipeRight={handleBack}
                canSwipeLeft={false}
                canSwipeRight={!stepsLocked}
            >
                <View style={styles.stepColumn}>
                <KeyboardAwareScrollView
                    // eslint-disable-next-line react-hooks/refs -- useRevealScrollRef exposes revealHandlers on the ref object; .current is never read during render
                    ref={scrollViewRef}
                    // eslint-disable-next-line react-hooks/refs -- revealHandlers are event callbacks on the useRevealScrollRef object
                    {...scrollViewRef.revealHandlers}
                    style={styles.upperScroll}
                    contentContainerStyle={styles.upperContent}
                    keyboardShouldPersistTaps="handled"
                    keyboardDismissMode="none"
                    showsVerticalScrollIndicator={false}
                    enableOnAndroid={true}
                    // While the keyboard is up and WizardBottomBar is hidden, KeyboardStripSlot (`docked`, `scrollRef`)
                    // shrinks the scroll area above the strip + keyboard and keeps the focused quantity block
                    // (`FIELD_BLOCK_ID`) above the strip (useRevealFocusedField): no automatic scroll, no keyboard room.
                    enableAutomaticScroll={false}
                >
                    {panelOpen ? null : (
                    <Pressable
                        style={({ pressed }) => [styles.addItemButton, pressed && styles.addItemPressed, stepsLocked && styles.disabled]}
                        onPress={openAddItem}
                        disabled={stepsLocked || isAddingItem}
                        accessibilityRole="button"
                        accessibilityLabel={tr('components.wizard.addItem')}
                        accessibilityState={{ disabled: stepsLocked }}
                        testID="dispatch-items-add"
                    >
                        <Icon name="plus" size={iconSize.md} color={t.brand.tint} />
                        <Text style={styles.addItemText}>{tr('components.wizard.addItem')}</Text>
                    </Pressable>
                    )}

                    {panel}
                    {lines.length === 0 && !panelOpen ? <Text style={styles.emptyText}>{tr('dispatch.items.empty')}</Text> : null}
                </KeyboardAwareScrollView>

                {/* The lines: a card that takes the height left under the panel; its rows scroll inside it and the total stays at its bottom edge */}
                {lines.length > 0 ? <View style={styles.tableArea}>{linesTable}</View> : null}
                </View>
            </SwipeableFormStep>

            {/* Bottom bar (guide §13.8): Back secondary, "Create dispatch" primary. While a line is open and the keyboard is down it holds that line's "Add" / "Save" alone (design section 9, point 25); with the keyboard up the strip has the button and the bar is hidden. */}
            {barItemAction ? (
            <WizardBottomBar
                currentStep={DISPATCH_STEP_NUMBERS.ITEMS}
                totalSteps={DISPATCH_STEP_COUNT}
                // eslint-disable-next-line react-hooks/refs -- WizardBottomBar reads scrollRef only inside effects and callbacks
                scrollRef={scrollViewRef}
                showPrevious={false}
                onNext={runItemAction}
                nextTestID="dispatch-items-bar-add"
                nextLabel={itemActionLabel}
                nextDisabled={itemActionDisabled}
            />
            ) : keyboardShown ? null : (
            <WizardBottomBar
                currentStep={DISPATCH_STEP_NUMBERS.ITEMS}
                totalSteps={DISPATCH_STEP_COUNT}
                // eslint-disable-next-line react-hooks/refs -- WizardBottomBar reads scrollRef only inside effects and callbacks
                scrollRef={scrollViewRef}
                onPrevious={handleBack}
                previousAccessibilityLabel={tr('dispatch.items.backToDetails')}
                previousTestID="dispatch-review-back"
                onNext={save.handleSubmit}
                nextTestID="dispatch-review-submit"
                nextLabel={createLabel}
                loadingLabel={createBusyLabel}
                nextDisabled={savedItems.length === 0 || panelOpen || save.orderEmpty}
                nextAccessibilityLabel={panelOpen ? `${createLabel}. ${tr('dispatch.items.finishOpenItem')}` : undefined}
                isLoading={save.isBusy}
                needsConnectionTestID={save.needsConnection ? 'dispatch-form-bottom-bar-needs-connection' : undefined}
            />
            )}

            <ChooseGoodsSheet
                isVisible={showGoodsSheet}
                onClose={() => {
                    setShowGoodsSheet(false);
                    setInitialOpenGrnId(null);
                }}
                onSelect={handleGoodsPick}
                customerId={header.customer_id}
                currentLotId={currentItem.grnItems_id === '' ? undefined : currentItem.grnItems_id}
                addedLotIds={addedLotIds}
                keepLotIds={keepLotIds}
                initialOpenGrnId={initialOpenGrnId}
                onLeftForGrn={() => {
                    reopenGoodsSheet.current = true;
                }}
            />

            {/* The header's number dialog and date picker, and the dialogs of the save */}
            <DispatchNumberDateDialogs control={numberDate} />
            <DispatchSaveDialogs save={save} />

            {/* Confirmation dialogs */}
            <ConfirmDialog
                visible={showClearItemDialog}
                title={tr('dispatch.items.clearItemTitle')}
                message={tr('dispatch.items.clearItemMessage', { things: packNoun(packaging) })}
                confirmText={tr('dispatch.items.clearItemConfirm')}
                cancelText={tr('dispatch.items.keepItem')}
                onConfirm={() => {
                    setShowClearItemDialog(false);
                    resetEditState();
                }}
                onCancel={() => setShowClearItemDialog(false)}
                variant="warning"
                icon="close-circle-outline"
            />

            <ConfirmDialog
                visible={showUnsavedBackDialog}
                title={tr('dispatch.items.backTitle')}
                message={tr('dispatch.items.backMessage')}
                confirmText={tr('common.goBack')}
                cancelText={tr('dispatch.items.stay')}
                onConfirm={handleUnsavedBackConfirm}
                onCancel={() => setShowUnsavedBackDialog(false)}
                variant="warning"
                icon="arrow-left-circle-outline"
            />

            <ConfirmDialog
                visible={showUnsavedEditDialog}
                title={tr('dispatch.items.discardItemChangesTitle')}
                message={tr('dispatch.items.discardItemChangesMessage')}
                confirmText={tr('dispatch.items.discardChanges')}
                cancelText={tr('common.keepEditing')}
                onConfirm={() => {
                    setShowUnsavedEditDialog(false);
                    resetEditState();
                }}
                onCancel={() => setShowUnsavedEditDialog(false)}
                variant="warning"
                icon="alert-circle-outline"
            />

            {/* Drawn over the bottom bar: the keyboard strip on the keyboard's top edge (STYLE_GUIDE 5.2).
                Keep it LAST (WH-464: a zIndex sibling before a Modal re-creates the dialog). */}
            <KeyboardStripSlot
                ref={stripSlotRef}
                docked
                // eslint-disable-next-line react-hooks/refs -- KeyboardStripSlot reads scrollRef only inside effects and callbacks
                scrollRef={scrollViewRef}
            />
        </View>
    );
}

const makeStyles = (t: ThemeTokens) => ({
    container: {
        flex: 1,
        backgroundColor: t.background.base,
    },
    // The step is a column: the upper part (Add item, the open panel) keeps its size, the table card takes what is left
    stepColumn: {
        flex: 1,
    },
    upperScroll: {
        flexGrow: 0,
        flexShrink: 1,
    },
    upperContent: {
        padding: layout.marginCompact,
        paddingBottom: space.sm,
        gap: space.lg,
    },
    // Fills remaining height down to space.sm above the bottom bar; shrinks first (before the panel) down to 0
    tableArea: {
        flexGrow: 1,
        flexShrink: 1000,
        minHeight: 0,
        overflow: 'hidden' as const,
        paddingHorizontal: layout.marginCompact,
        paddingBottom: space.sm,
    },
    orderEmptyStrip: {
        marginHorizontal: space.lg,
        marginTop: space.sm,
    },
    addItemButton: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        gap: space.sm,
        minHeight: 48,
        borderRadius: radius.button,
        borderWidth: 1,
        borderColor: t.border.button,
        backgroundColor: 'transparent',
    },
    addItemPressed: {
        backgroundColor: t.brand.subtle,
    },
    addItemText: {
        ...typography.callout,
        fontWeight: fontWeight.semibold,
        color: t.brand.tint,
    },
    emptyText: {
        ...typography.subhead,
        color: t.text.secondary,
        textAlign: 'center' as const,
    },
    panel: {
        backgroundColor: t.surface.card,
        borderRadius: radius.card,
        padding: space.md,
        gap: space.sm,
        ...t.shadow[2],
    },
    // The strip brings space.xs of its own above it; the panel's gap is the space.sm asked for above and below.
    otherCustomerNotice: {
        marginTop: -space.xs,
    },
    goodsRow: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        gap: space.xs,
    },
    goodsButton: {
        flex: 1,
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        minHeight: touchTarget,
        gap: space.sm,
        borderRadius: radius.field,
    },
    goodsText: {
        ...typography.headline,
        flex: 1,
        color: t.text.primary,
    },
    rowPressed: {
        backgroundColor: t.surface.cardPressed,
    },
    iconButton: {
        width: touchTarget,
        height: touchTarget,
        borderRadius: radius.pill,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
    },
    labelRow: {
        flexDirection: 'row' as const,
        flexWrap: 'wrap' as const,
        alignItems: 'center' as const,
        justifyContent: 'space-between' as const,
        columnGap: space.sm,
        marginBottom: space.xs,
    },
    label: {
        ...typography.footnote,
        color: t.text.secondary,
        flexShrink: 1,
    },
    labelError: {
        color: t.status.negative.text,
    },
    required: {
        color: t.text.required,
    },
    stockAndAll: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        columnGap: space.sm,
    },
    stockText: {
        ...typography.footnote,
        color: t.text.secondary,
        fontVariant: ['tabular-nums' as const],
    },
    allButton: {
        minHeight: touchTarget,
        paddingHorizontal: space.sm,
        justifyContent: 'center' as const,
        borderRadius: radius.button,
    },
    allText: {
        ...typography.subhead,
        fontWeight: fontWeight.semibold,
        color: t.brand.tint,
        fontVariant: ['tabular-nums' as const],
    },
    inputContainer: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        borderWidth: 1,
        borderColor: t.border.field,
        backgroundColor: t.surface.field,
        borderRadius: radius.field,
        minHeight: touchTarget,
        paddingHorizontal: space.md,
    },
    inputError: {
        borderWidth: 2,
        borderColor: t.status.negative.border,
        paddingHorizontal: space.md - 1,
    },
    inputIcon: {
        marginRight: space.sm,
    },
    input: {
        ...typography.body,
        flex: 1,
        color: t.text.primary,
        padding: 0,
        fontVariant: ['tabular-nums' as const],
        ...Platform.select({
            android: {
                textAlignVertical: 'center' as const,
                includeFontPadding: false,
            },
        }),
    },
    disabled: {
        opacity: t.interaction.disabledOpacity,
    },
    errorRow: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        gap: space.xs,
        marginTop: space.xs,
    },
    errorText: {
        ...typography.footnote,
        flex: 1,
        color: t.status.negative.text,
    },
    quantityRow: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        flexWrap: 'wrap' as const,
        gap: space.sm,
    },
    quantityInputContainer: {
        flex: 1,
        minWidth: 96,
    },
    quickButtons: {
        flexDirection: 'row' as const,
        gap: space.xs,
    },
    quickButton: {
        paddingHorizontal: space.sm,
        minHeight: touchTarget,
        minWidth: touchTarget,
        borderRadius: radius.button,
        borderWidth: 1,
        borderColor: t.border.button,
        backgroundColor: t.surface.card,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
    },
    quickButtonPressed: {
        backgroundColor: t.brand.subtle,
    },
    quickButtonText: {
        ...typography.subhead,
        fontWeight: fontWeight.semibold,
        color: t.brand.tint,
        fontVariant: ['tabular-nums' as const],
    },
    orderAsksRow: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        gap: space.sm,
        marginTop: space.sm,
    },
    orderAsksText: {
        ...typography.subhead,
        color: t.status.informative.text,
    },
    // The lot's mark, rack and weight under the goods (wraps rather than being cut)
    lotLineText: {
        ...typography.footnote,
        color: t.text.secondary,
        fontVariant: ['tabular-nums' as const],
    },
    linesCard: {
        backgroundColor: t.surface.card,
        borderRadius: radius.card,
        overflow: 'hidden' as const,
        ...t.shadow[2],
    },
    lineRow: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        paddingLeft: space.lg,
        paddingRight: space.xs,
    },
    lineDivider: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: t.border.divider,
    },
    lineEditing: {
        backgroundColor: t.surface.selected,
    },
    lineBody: {
        flex: 1,
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        gap: space.sm,
        minHeight: touchTarget + space.md,
        paddingVertical: space.sm,
    },
    lineText: {
        flex: 1,
        gap: space.xxs,
    },
    linePrimary: {
        ...typography.body,
        fontWeight: fontWeight.semibold,
        color: t.text.primary,
    },
    lineSecondary: {
        ...typography.footnote,
        color: t.text.secondary,
        fontVariant: ['tabular-nums' as const],
    },
    lineQuantity: {
        ...typography.body,
        color: t.text.primary,
        fontVariant: ['tabular-nums' as const],
    },
    finishNote: {
        ...typography.footnote,
        color: t.text.secondary,
        paddingHorizontal: layout.marginCompact,
        paddingTop: space.sm,
        backgroundColor: t.surface.card,
    },
    stripAdd: {
        minHeight: touchTarget,
        minWidth: touchTarget,
        paddingHorizontal: space.lg,
        borderRadius: radius.button,
        backgroundColor: t.brand.fill,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
    },
    stripAddPressed: {
        backgroundColor: t.brand.fillPressed,
    },
    stripAddText: {
        ...typography.callout,
        fontWeight: fontWeight.semibold,
        color: t.brand.onFill,
    },
    totalText: {
        ...typography.footnote,
        color: t.text.secondary,
    },
});

export default DispatchItemsStep;
