import React, { useState, useRef, useMemo } from 'react';
import * as Crypto from 'expo-crypto';
import {
  View,
  Text,
  ScrollView,
} from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { triggerSuccess, triggerError, triggerWarning } from '@/hooks/useHaptics';
import { useBackHandler } from '@/hooks/useBackHandler';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useAppSelector, useAppDispatch } from '@/store/hooks';
import {
  GRNImageData,
  type GRNItemData,
  setCurrentStep,
  setValidationErrors,
  addHeaderImage,
  removeHeaderImage,
  updateHeaderImageProgress,
  completeHeaderImageUpload,
  failHeaderImageUpload,
  setIsSaving,
  selectGRNRemovedImages,
  selectGRNInvoiced,
  selectGRNImported,
  selectGRNLoadedUpdatedAt,
  loadGRNData as loadGRNFormData,
  setFirstDispatchDate,
  selectGRNFormChanged,
  selectGRNLoadedBaseline,
  selectGRNLoadedFrom,
  selectGRNRatesNeedServer,
} from '@/store/slices/grnFormSlice';
import { useGRNForm } from '@/hooks';
import { ImageUploadButton } from '@/features/grn/components/ImageUploadButton';
import {
  updateGRN,
  buildUpdateGRNRequest,
  loadGRNData as loadGRNDataService,
} from '@/features/grn/services/grnFormService';
import { useOrderEffectsPreview } from '@/hooks/useOrderEffectsPreview';
import { orderEffectLines, orderEffectsNotice, previewUpdateGrn, withOrderEffects } from '@/services/orderEffects';
import { importedReadOnlyText } from '@/utils/importedRefusal';
import { REFUSAL, refusalNumber, refusalOf, refusalString, refusalStrings, type ServerRefusal } from '@/utils/serverRefusal';
import { invoicedNoNewLotText, lotInvoicedText } from '@/features/grn/utils/lockTexts';
import { askStaleRecord } from '@/utils/staleRecordDialog';
import { showToast } from '@/utils/toast';
import { currentGrnFormSession } from '@/features/grn/utils/grnFormSession';
import { LostAnswerNotice } from '@/features/grn/components/LostAnswerNotice';
import { isTemporaryGRNImageId } from '@/features/grn/services/imageId';
import { releaseLocalPhotos } from '@/utils/localPhotoFiles';
import { checkGrnForm } from '@/features/grn/utils/checkGrnForm';
import { ImagePreviewGrid } from '@/features/grn/components/ImagePreviewGrid';
import { ImageOverlay } from '@/components/ImageOverlay';
import { GRNStepIndicator } from '@/components/GRNStepIndicator';
import { GrnNumberDateDialogs, useGrnNumberDate } from '@/features/grn/hooks/useGrnNumberDate';
import { useGrnFormRates } from '@/features/grn/hooks/useGrnFormRates';
import { useGrnSave } from '@/features/grn/hooks/useGrnSave';
import { GrnSaveDialogs } from '@/features/grn/components/GrnSaveDialogs';
import { connectionHint, formatReviewDate, refusalText, saveFailedTitle } from '@/features/grn/utils/grnSaveTexts';
import { GRN_STEP_COUNT, STEP_NUMBERS, getCompletedSteps } from '@/constants/grnSteps';
import { grnSteps } from '@/features/grn/utils/grnStepLabels';
import { InlineValidation } from '@/components/fiori/InlineValidation';

import { askAlert, showAlert } from '@/utils/alert';
import WizardBottomBar from '@/components/WizardBottomBar';
import { ReviewCard, ReviewKeyValue, ReviewKeyValues, ReviewSection, useReviewSections } from '@/components/review/ReviewSections';
import { formatCount, formatDate, formatQuantity, formatSpokenDate, formatNumber, formatWeightEach, shownWeight } from '@/utils/formatters';
import { ONE_LINE, makeTableStyles, numberColumnWidth, useTableLayout } from '@/components/common/DetailTable';
import { createAppColumnHelper, useAppTable } from '@/components/table/appTable';
import { DataTable } from '@/components/table/DataTable';
import { GrnRatesSection } from '@/features/grn/rates/GrnRatesSection';
import { GrnRateSheet } from '@/features/grn/rates/GrnRateSheet';
import {
  missingCount,
  removedFor,
} from '@/features/grn/rates/grnRateModel';
import { markItemRatesStale } from '@/features/item-pricing/useItemRates';
import { StatusTag } from '@/components/ui';
import { t as tr, formatIdentifier } from '@/i18n';
import { getLanguage } from '@/i18n/language';
import { serverText } from '@/utils/serverText';
import { lineLock, LOCK_A11Y, LOCK_TAG, type LineLock } from '@/features/grn/utils/lineLock';
import { createLogger, loggableError } from '@/utils/logger';
import type { ScrollViewRef } from '@/types/nativeRefs';
import { displayPackaging } from '@/utils/packagingWord';
import { backendHasFeature } from '@/config/backendFeatures';
import { hasCapability } from '@/config/facilityCapabilities';
import { NeedsConnectionLine } from '@/features/phone-copy/components/NeedsConnectionLine';
import { isCopyOffline } from '@/features/phone-copy/syncEngine';
import { offlineEditOf } from '@/features/grn/offline-edit/grnEditSave';
import { saveGrnEditAndWait, saveGrnEditOffline } from '@/features/grn/offline-edit/grnEditKind';
import { acceptWithChanges, heldIdOfRoute, heldReturnRoute } from '@/features/holding/heldForm';
import { correctedGrnBody, loadHeldGrnOf } from '@/features/holding/heldGrn';
import { correctedGrnEditBody } from '@/features/holding/heldGrnEdit';
import { getHeldItem, type HeldItemDetail } from '@/features/holding/holdingApi';
import { diffGrnEdit, isGrnEditBody } from '@/features/grn/offline-edit/grnEditChanges';
import { saveEditedUnsentGrn, useUnsentGrnEditState } from '@/features/unsent/editUnsentGrn';
import { getFormNumberMode } from '@/features/unsent/formNumberMode';
import { NotAppliedStrip } from '@/features/unsent/NotAppliedStrip';
import { RatesCheckedWhenSent } from '@/features/unsent/UnsentMarkers';
import { flushFormDraft } from '@/features/unsent/useFormDraft';

const log = createLogger('grn');

/** The same date in words for a screen reader: "9 Oct 2026". */
function formatSpokenReviewDate(value: string | undefined): string {
  return formatSpokenDate(value || new Date());
}

// Alert texts as functions, so they follow the app's language (docs/I18N.md rule 2).
const stockProtectedTitle = () => tr('grn.header.dispatchedWarningTitle');
const stockProtectedMessage = () => tr('grn.review.stockProtectedMessage');

type GrnReviewStepProps = {
  mode: 'create' | 'edit';
};

/** The folding sections of the step, top to bottom. */
type ReviewSectionId = 'details' | 'photos' | 'items' | 'rates';

export function GrnReviewStep({ mode }: GrnReviewStepProps) {
  const styles = useThemedStyles(makeStyles);
  const table = useThemedStyles(makeTableStyles);
  const screen = useTableLayout();
  const t = useTokens();

  // Extract ID from URL params for edit mode
  const { id, focus } = useLocalSearchParams<{ id: string; focus?: string }>();
  // Opened on this step from GRN → Overview → Rates, on a rate typed on this GRN (owner, 2026-10-17;
  // features/grn/rates/paths.ts grnRatesStepPath): steps 1 and 2 are not under it, so going back puts
  // them there first, and the step scrolls to its Rates block once the GRN has loaded.
  const openedOnRates = mode === 'edit' && focus === 'rates';

  const form = useGRNForm({ mode, grnIdParam: id });
  const {
    header,
    items,
    grnId,
    tempGrnId,
    isSaving,
    isCreateMode,
    resetFormState,
  } = form;
  // The number and the date are the header's two buttons (WH-447).
  const numberDate = useGrnNumberDate({ form, id: typeof id === 'string' ? id : undefined });

  const dispatch = useAppDispatch();
  // Saved photos removed in this edit; they are deleted when the GRN is saved.
  const removedImages = useAppSelector(selectGRNRemovedImages) ?? [];
  const editChanged = useAppSelector(selectGRNFormChanged);
  // An invoiced GRN being edited: its rates are shown, sent back as they are, and cannot be set here.
  const grnInvoiced = useAppSelector(selectGRNInvoiced) && !isCreateMode;
  // WH-180: an imported GRN opens here only to set its rates; the details, photos and items steps stay closed.
  const grnImported = useAppSelector(selectGRNImported) && !isCreateMode;
  // The clash draft this new GRN form was opened from (WH-693), for its changes not applied (Design 14).
  const openedClashDraft = useAppSelector((state) => state.grnForm.clashDraft ?? null);
  const openedDraftId = isCreateMode ? openedClashDraft?.id ?? null : null;
  // WH-161 (§8): editing a new GRN still waiting on this phone replaces the waiting item in place with no server call.
  const editTargetId = typeof id === 'string' ? id : Array.isArray(id) ? (id[0] ?? '') : grnId ?? '';
  const unsentEditState = useUnsentGrnEditState(editTargetId);
  // WH-304: a held GRN being corrected; its Save is the decision on the held item.
  const heldId = heldIdOfRoute(editTargetId);
  const editingUnsent = !isCreateMode && (unsentEditState !== 'not-new' || heldId !== null);
  // The GRN's version token as the edit form read it (get_grn_edit_state, backend migration 121); null on an older
  // server. Save sends it back, and the server refuses the save when someone else changed the GRN since (STALE_RECORD).
  const loadedUpdatedAt = useAppSelector(selectGRNLoadedUpdatedAt);
  // WH-303: where the form was loaded from and what it was loaded with; an edit saved as field changes is the difference.
  const loadedFrom = useAppSelector(selectGRNLoadedFrom);
  const loadedBaseline = useAppSelector(selectGRNLoadedBaseline);
  // The rates are not on the phone: the section keeps its heading and says so (Design DQ8), and Save does not wait for them.
  const ratesNeedServer = useAppSelector(selectGRNRatesNeedServer);
  /** This edit is saved as field changes (WH-303): the form came from the phone copy, or the phone has no connection. */
  // Never for a new GRN still on this phone: its waiting item is replaced in place (WH-161).
  const savesAsFieldChanges = () =>
    !editingUnsent && hasCapability('sync') && backendHasFeature('grnFieldChanges') && !grnImported && !!loadedBaseline && (loadedFrom === 'copy' || isCopyOffline());
  // WH-304: this save sends no rates: field changes, or a corrected held GRN edit (a GrnEditBody never carries rates;
  // the server decides, a missing rate comes back as its refusal). A held new GRN sends its rates and is checked here.
  const savesNoRates = () => savesAsFieldChanges() || (heldId !== null && loadedFrom === 'heldEdit');
  // One decision key for this visit to a held GRN's form: a double tap is one decision (Design 7.7).
  const heldDecisionKey = useRef(Crypto.randomUUID());

  // An edit that was saved stays locked until the screen is left: its success dialog and the bounded wait for the sync
  // (WH-299) must not leave Save live, or a second tap would send update_grn again (WH-394).
  const [editSaved, setEditSaved] = useState(false);
  const [localValidationErrors, setLocalValidationErrors] = useState<Record<string, string>>({});
  const [showImageOverlay, setShowImageOverlay] = useState(false);
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);

  // ---- Rates section ----
  const scrollRef = useRef<ScrollViewRef>(null);
  const ratesY = useRef(0);
  // The sections are rows of one table card: RATES' place in the scroll is the card's plus its own in the card.
  const cardY = useRef(0);
  // Scroll to Rates each time the block moves while the GRN loads, until the person scrolls or opens a section.
  const ratesFocusPending = useRef(openedOnRates);
  // The sections fold, one open at a time (owner, 2026-10-17): ITEMS when the step opens, RATES when it was
  // opened from the GRN's Rates, and on a new GRN with no GRN photo yet, the GRN PHOTOS (a photo is required).
  // A closed section shows a one-line summary under its heading. Read once, when the step mounts.
  const startSection: ReviewSectionId = openedOnRates ? 'rates' : isCreateMode && !header.gr_images?.length ? 'photos' : 'items';
  const { open: openSection, toggle, show } = useReviewSections<ReviewSectionId>(startSection);
  const toggleSection = (section: string) => {
    ratesFocusPending.current = false;
    toggle(section as ReviewSectionId);
  };
  const scrollRatesIntoView = () => scrollRef.current?.scrollTo({ y: Math.max(0, cardY.current + ratesY.current - space.lg), animated: true });
  /** Opens RATES and scrolls to it: at once when it is open, else once it has moved into place. */
  const scrollToRates = () => {
    if (openSection === 'rates') {
      scrollRatesIntoView();
      return;
    }
    ratesFocusPending.current = true;
    show('rates');
  };
  const rates = useGrnFormRates({ header, items, isCreateMode, grnId, editingUnsent, invoiced: grnInvoiced, showRates: scrollToRates });
  const { canSetRates, grnRates, rateCtx, stored, ratesOffline, noRateNames, pricedRows, removedRates, ratesChanged, ratesToSave, showRateRefusal } = rates;

  const validateFormData = async (): Promise<boolean> => {
    // Same check as step Next (the stored number): an old GRN that passed Next must also save.
    const validation = await checkGrnForm(3, { header, items }, { isCreateMode, numberPending: getFormNumberMode('grn') === 'pending' });

    if (!validation.isValid) {
      setLocalValidationErrors(validation.errors);
      dispatch(setValidationErrors(validation.errors));

      const errorMessages: string[] = [];
      Object.entries(validation.errors).forEach(([field, message]) => {
        if (field.startsWith('header.')) {
          errorMessages.push(tr('grn.review.errorInDetails', { message }));
        } else if (field.startsWith('items')) {
          const match = field.match(/items\[(\d+)\]\.(.+)/);
          if (match) {
            const itemIndex = parseInt(match[1], 10) + 1;
            errorMessages.push(tr('grn.review.errorInItem', { message, number: itemIndex }));
          } else {
            errorMessages.push(tr('grn.review.errorInItems', { message }));
          }
        } else {
          errorMessages.push(`• ${message}`);
        }
      });

      showAlert(tr('grn.form.checkDetailsTitle'), errorMessages.join('\n') || tr('grn.review.fixHighlighted'));
      return false;
    }

    return true;
  };

  /** Back to step 1, where the number is (the create form's stack is step 1, 2, 3). */
  const leaveToNumberStep = () => {
    dispatch(setCurrentStep(1));
    router.back();
    requestAnimationFrame(() => {
      router.back();
    });
  };

  const save = useGrnSave({
    form,
    rates,
    validate: validateFormData,
    // The date, the number, the sender and the supervisor are on step 1.
    showFieldRefusal: (_field, message) => showAlert(saveFailedTitle(), message, [{ text: tr('common.ok'), onPress: leaveToNumberStep }]),
  });
  const { isRetryingPhotos, lostChecking, sendUntilAnswered, reportSavedAfterLeaving, finishSave } = save;
  // A create, an edit save or a photo retry is running: the form is locked. No field, photo or rate changes, and the
  // header's X, the step pills, Previous, the Back key and every other way off this step do nothing until it ends
  // (leaving would reset the form under the save).
  const isSubmittingState = (isCreateMode ? save.isSubmitting : isSaving || editSaved) || isRetryingPhotos;

  // The X in the step header asks before it calls this, so there is no second question here.
  const handleCancel = () => {
    // During a save nothing leaves; while its lost answer is being checked the X does, after its warning.
    if (isSubmittingState && !lostChecking) return;
    save.abortLostCheck();
    resetFormState();
    // Always navigate to GRN list directly, not back one step
    router.replace('/grn');
  };

  const calculateTotals = () => ({
    totalItems: items.length,
    totalQty: items.reduce((sum, item) => sum + item.qty, 0),
  });

  const { totalItems, totalQty } = calculateTotals();

  const editStep = (step: 1 | 2) => ({ pathname: step === 1 ? ('/grn-edit/[id]/step1' as const) : ('/grn-edit/[id]/step2' as const), params: { id } });

  /** Back to the Items step. The callers that may run while a save is being settled check the lock themselves. */
  const goToItemsStep = () => {
    if (grnImported) {
      router.back();
      return;
    }
    dispatch(setCurrentStep(2));
    if (openedOnRates) {
      router.replace(editStep(1));
      router.push(editStep(2));
      return;
    }
    router.back();
  };

  /** Back to the details step. */
  const goToDetailsStep = () => {
    if (grnImported) {
      router.back();
      return;
    }
    dispatch(setCurrentStep(1));
    if (openedOnRates) {
      router.replace(editStep(1));
      return;
    }
    router.back();
    requestAnimationFrame(() => {
      router.back();
    });
  };

  const handlePrevious = () => {
    if (isSubmittingState) return;
    goToItemsStep();
  };

  const handleNavigateToHeader = () => {
    if (isSubmittingState) return;
    goToDetailsStep();
  };

  // The Back key goes to step 2 as Previous does; on the normal way in, the stack already does that. While a save
  // runs it does nothing (the create route's own handler ignores it too: app/grn-form/step3.tsx).
  useBackHandler({
    enabled: openedOnRates || isSubmittingState,
    onBackPress: () => {
      if (isSubmittingState) return true;
      handlePrevious();
      return true;
    },
  });

  const handleStepIndicatorPress = (stepNumber: number) => {
    if (isSubmittingState || stepNumber === STEP_NUMBERS.REVIEW) return;
    if (stepNumber === STEP_NUMBERS.ITEMS) {
      handlePrevious();
    } else if (stepNumber === STEP_NUMBERS.HEADER) {
      handleNavigateToHeader();
    }
  };

  const handleSubmit = async () => {
    if ((isCreateMode && save.isSubmitting) || (!isCreateMode && (isSaving || editSaved))) return;
    if (isCreateMode && save.showCreatedAgain()) return;
    const ready = await save.checkBeforeSave({ form: grnImported, rates: savesNoRates, photoRequired: heldId !== null });
    if (!ready) return;

    // An edit asks the server again which orders it changes, so the question names what is true now.
    // WH-456: a form opened from the phone copy asks without naming orders, as offline; the server checks at send.
    if (!isCreateMode && !grnImported && loadedFrom !== 'copy') await refreshOrderEffects();

    // "Accept with changes" is the decision itself: no "Save GRN" question first.
    if (heldId !== null) {
      void handleConfirmSubmit();
      return;
    }
    // Show custom confirm dialog (dark mode compliant)
    save.setShowConfirmDialog(true);
  };

  const handleConfirmSubmit = async () => {
    if (isCreateMode) {
      await save.confirmCreate();
      return;
    }
    if (editSaved) {
      save.setShowConfirmDialog(false);
      return;
    }
    await save.saveOnce(performUpdate);
  };

  /**
   * The edit form is replaced by what the server holds now (the person chose "Open it again" after a stale save): the
   * GRN is read again, forced, the form's photo files and everything typed in it go, and the details step opens.
   * A read that fails changes nothing and says so.
   */
  const reopenFromServer = async (editedGrnId: string, formLeft: () => boolean) => {
    const reloaded = await loadGRNDataService(editedGrnId);
    if (formLeft()) return;
    if (!reloaded.success || !reloaded.data) {
      showAlert(tr('errors.grn.form.loadFailedTitle'), serverText(reloaded.error, tr('common.checkConnection')));
      return;
    }
    resetFormState();
    dispatch(loadGRNFormData({ ...reloaded.data, grnId: editedGrnId }));
    goToDetailsStep();
  };

  /**
   * update_grn refused the save by one of the rules of backend migration 121. The text is the app's own, written from
   * the reason and its fields (never the server's English), and the person is sent where it can be put right: the
   * details step for the number and the date, the items step for a line, Rates for a rate that would go. Nothing was saved.
   */
  const handleUpdateRefusal = async (refusal: ServerRefusal, editedGrnId: string, formLeft: () => boolean) => {
    const lineId = refusalString(refusal, 'line_id') ?? refusalString(refusal, 'lot_id');
    const lineIndex = lineId ? items.findIndex((item) => item.grn_trl_id === lineId) : -1;
    const itemName = refusalString(refusal, 'item_name') ?? (lineIndex >= 0 ? items[lineIndex].item_name : '');
    const grNo = refusalString(refusal, 'gr_no') ?? header.gr_no;
    const invoiceNo = refusalString(refusal, 'invoice_label') ?? refusalString(refusal, 'invoice_no');
    const lineTitle = lineIndex >= 0 ? tr('grn.refusal.lineTitle', { position: lineIndex + 1 }) : saveFailedTitle();
    const ok = (onPress?: () => void) => [{ text: tr('common.ok'), onPress }];

    // What "Open it again" does after a line refusal: the form is replaced by the GRN as the server holds it now. The
    // refusal may come from a locked line the form did not know (changed by someone else since it was opened), and
    // nothing in the form could put it right.
    const reopen = () => {
      if (!formLeft()) void reopenFromServer(editedGrnId, formLeft);
    };
    const reopenButton = { text: tr('errors.refusal.stale.reload'), style: 'destructive' as const, onPress: reopen };
    // Close leaves the dialog; `then` is where a line refusal sends the person (the items step), when it does.
    const closeButton = (then?: () => void) => ({ text: tr('common.close'), style: 'cancel' as const, onPress: then });

    switch (refusal.reason) {
      case REFUSAL.STALE_RECORD: {
        // 'keep' leaves the form as it is; 'reload' replaces it with the GRN as it is now.
        const choice = await askStaleRecord('grn');
        if (choice === 'reload' && !formLeft()) await reopenFromServer(editedGrnId, formLeft);
        return;
      }
      case REFUSAL.LOT_INVOICED:
        showAlert(lineTitle, lotInvoicedText(itemName, invoiceNo), [closeButton(goToItemsStep), reopenButton]);
        return;
      case REFUSAL.LOT_DISPATCHED:
        showAlert(lineTitle, tr('grn.refusal.lotDispatched', { item: itemName }), [closeButton(goToItemsStep), reopenButton]);
        return;
      case REFUSAL.QTY_BELOW_DISPATCHED: {
        // The phone checks first (Design DQ7); this is the server's check, for a dispatch that arrived after the form loaded.
        const requested = refusalNumber(refusal, 'requested');
        const dispatched = refusalNumber(refusal, 'dispatched_qty');
        const word = displayPackaging(lineIndex >= 0 ? items[lineIndex].packaging : '');
        showAlert(
          lineTitle,
          requested !== undefined && dispatched !== undefined
            ? tr('offline.belowDispatched', { quantity: formatQuantity(requested, word), dispatched: formatQuantity(dispatched, word) })
            : serverText(refusal.text, connectionHint(), { write: true, form: true }),
          [closeButton(goToItemsStep), reopenButton]
        );
        return;
      }
      case REFUSAL.GRN_INVOICED:
        showAlert(saveFailedTitle(), invoicedNoNewLotText(formatIdentifier(grNo), invoiceNo), ok(goToItemsStep));
        return;
      case REFUSAL.GRN_DATE_AFTER_DISPATCH: {
        // The first dispatch is on this day: the details step's picker and check follow it.
        const firstDispatch = refusalString(refusal, 'first_dispatch_date')?.slice(0, 10);
        if (firstDispatch) dispatch(setFirstDispatchDate(firstDispatch));
        showAlert(
          saveFailedTitle(),
          tr('grn.validation.dateAfterDispatch', { grn: formatIdentifier(grNo), date: firstDispatch ? formatDate(firstDispatch) : '' }),
          ok(goToDetailsStep)
        );
        return;
      }
      case REFUSAL.GRN_DATE_LOCKED:
        showAlert(saveFailedTitle(), tr('grn.refusal.dateInvoiced'), ok(goToDetailsStep));
        return;
      case REFUSAL.GRN_DATE_FUTURE:
      case REFUSAL.GRN_NUMBER_SPACES:
      case REFUSAL.SENDER_REQUIRED:
      case REFUSAL.SUPERVISOR_REQUIRED:
        showAlert(saveFailedTitle(), refusalText(refusal) ?? serverText(refusal.text, connectionHint(), { write: true, form: true }), ok(goToDetailsStep));
        return;
      case REFUSAL.GRN_PHOTO_REQUIRED:
        // An edit may not leave a GRN with no photo: the photos section is where one is added.
        showAlert(saveFailedTitle(), tr('grn.refusal.lastPhoto'), ok(() => show('photos')));
        return;
      case REFUSAL.IMPORTED_READ_ONLY:
        showAlert(saveFailedTitle(), importedReadOnlyText({ success: false, refusal }) ?? tr('common.importedReadOnly', { document: tr('common.importedDocument.grn') }), ok(() => router.back()));
        return;
      case REFUSAL.GRN_NUMBER_LOCKED:
        showAlert(saveFailedTitle(), tr('grn.refusal.numberLocked'), ok(goToDetailsStep));
        return;
      case REFUSAL.RATES_NEED_MANAGER: {
        // A staff edit that would remove a rate set for this GRN: stays here, the form is kept.
        const names = refusalStrings(refusal, 'items') ?? [];
        showAlert(
          saveFailedTitle(),
          names.length > 0 ? tr('grn.refusal.ratesNeedManagerItems', { items: names.join(', ') }) : tr('grn.refusal.ratesNeedManager')
        );
        return;
      }
      case REFUSAL.RATES_WOULD_DROP: {
        // A weight or pricing-mode edit would drop a rate set for this GRN: Rates is where a new one is set.
        const names = refusalStrings(refusal, 'items') ?? [];
        void stored.refresh();
        showAlert(
          tr('grn.review.ratesRefusedTitle'),
          names.length > 0 ? tr('grn.refusal.ratesWouldDropItems', { items: names.join(', ') }) : tr('grn.refusal.ratesWouldDrop')
        );
        scrollToRates();
        return;
      }
      case REFUSAL.LINE_ON_ORDER:
        showAlert(
          tr('grn.refusal.removeTitle'),
          tr('grn.refusal.lineOnOrder', { item: itemName, customer: refusalString(refusal, 'customer_name') ?? header.customer_name }),
          [closeButton(), reopenButton]
        );
        return;
      case REFUSAL.LINE_DISPATCHED_BEFORE:
        showAlert(tr('grn.refusal.removeTitle'), tr('grn.refusal.lineDispatchedBefore', { item: itemName }), [closeButton(), reopenButton]);
        return;
      default:
        // A rule this app does not know yet: the server's own sentence, as before.
        showAlert(saveFailedTitle(), serverText(refusal.text, connectionHint(), { write: true, form: true }));
    }
  };

  /** The update_grn request as the form holds it now (built once per save; a resend is identical). */
  const buildUpdateRequest = () => ({
    header: {
      registration: header.registration,
      date: header.date,
      sender_id: header.sender_id,
      sender_name: header.sender_name,
      customer_id: header.customer_id,
      customer_name: header.customer_name,
      supervisor_id: header.supervisor_id,
      supervisor_name: header.supervisor_name,
      note: header.note,
      leon: header.leon,
      pricing_mode: header.pricing_mode,
      gr_images: header.gr_images,
    },
    items: items.map((item) => ({
      grn_trl_id: item.grn_trl_id,
      item_table_id: item.item_table_id,
      item_name: item.item_name,
      packaging: item.packaging,
      qty: item.qty,
      stock: item.stock,
      weight: item.weight,
      rack: item.rack,
      package_mark: item.package_mark,
      trl_images: item.trl_images || [],
    })),
    rates: ratesToSave(),
    // The version the form was read at: part of the request, so a resend after a lost answer is byte for byte the same.
    expectedUpdatedAt: loadedUpdatedAt,
  });

  // What saving this edit does to customers' orders (migration 128), read when the step opens and again when Save is
  // tapped. An older server has no preview: null, and the question is asked as it always was.
  const effectsGrnId = Array.isArray(id) ? id[0] : id || grnId;
  const { effects: orderEffects, refresh: refreshOrderEffects } = useOrderEffectsPreview(
    !isCreateMode && !grnImported && !editingUnsent && loadedFrom !== 'copy' && !!effectsGrnId && items.length > 0,
    JSON.stringify([header.customer_id, header.date, items.map((item) => [item.grn_trl_id, item.item_table_id, item.qty, item.stock])]),
    () => previewUpdateGrn(buildUpdateGRNRequest(effectsGrnId as string, buildUpdateRequest(), removedImages).rpcRequest)
  );

  /**
   * WH-303: an Edit GRN saved as the field changes the person made (never as a whole GRN). A form loaded from the phone copy
   * never calls `update_grn`: its photo and line lists may be older than the server's, and `update_grn` deletes what it is
   * not sent. With the server reachable the save waits a few seconds for the answer (Design DQ2); a refusal in that time
   * is told here, with the form as typed and nothing kept (Product PQ9).
   */
  const performFieldChanges = async (formSession: number, editedGrnId: string) => {
    const formLeft = () => currentGrnFormSession() !== formSession;
    if (!loadedBaseline) return;
    dispatch(setIsSaving(true));
    try {
      const edit = offlineEditOf({
        grnId: editedGrnId,
        baseline: loadedBaseline,
        header,
        items,
        removedImages,
        loadedAt: loadedUpdatedAt,
        recordedAt: new Date().toISOString(),
      });
      const toDetails = () => {
        resetFormState();
        router.replace(`/grn-details/${editedGrnId}` as Href);
      };
      if (!edit) {
        // Nothing the server would take changed: the form closes onto the GRN.
        toDetails();
        return;
      }
      const reachable = !isCopyOffline();
      if (loadedFrom === 'copy' && reachable) {
        // The unfinished form holds this change until the answer: an app closed meanwhile loses nothing of it (WH-714).
        await flushFormDraft();
        const saved = await saveGrnEditAndWait(editedGrnId, edit.body, edit.photos, edit.meta);
        if (formLeft()) return;
        if (saved.outcome === 'refused') {
          void triggerError();
          const refusal = refusalOf(saved.answer);
          if (refusal) await handleUpdateRefusal(refusal, editedGrnId, formLeft);
          else showAlert(saveFailedTitle(), serverText(saved.reason ?? undefined, connectionHint(), { write: true, form: true }));
          return;
        }
        void triggerSuccess();
        showToast(tr(saved.outcome === 'sent' ? 'offline.quickChange.saved' : 'offline.quickChange.savedOnPhone'));
      } else {
        await saveGrnEditOffline(editedGrnId, edit.body, edit.photos, edit.meta);
        if (formLeft()) return;
        void triggerSuccess();
        showToast(tr('offline.quickChange.savedOnPhone'));
      }
      toDetails();
    } catch (error) {
      if (formLeft()) return;
      void triggerError();
      log.error('Edit could not be saved on the phone', loggableError(error));
      showAlert(saveFailedTitle(), tr('errors.general.unexpectedRetry'));
    } finally {
      if (!formLeft()) dispatch(setIsSaving(false));
    }
  };

  const performUpdate = async (formSession: number) => {
    const formLeft = () => currentGrnFormSession() !== formSession;
    if (savesAsFieldChanges()) {
      const target: unknown = Array.isArray(id) ? id[0] : id;
      if (typeof target === 'string' && grnId && target === grnId) {
        await performFieldChanges(formSession, target);
        return;
      }
    }
    // The GRN being edited is the route's; the form's id is only what was loaded last. If they differ the form
    // holds another GRN (the edit layout loads the route's GRN before this step is shown, so this is a guard).
    const routeGrnId = Array.isArray(id) ? id[0] : id;
    if (!grnId || (routeGrnId && routeGrnId !== grnId)) {
      showAlert(saveFailedTitle(), tr('grn.form.reopenMessage'));
      return;
    }
    const editedGrnId = routeGrnId || grnId;

    dispatch(setIsSaving(true));
    try {
      // WH-304: a held GRN's corrected form is the supervisor's decision on it, with nothing saved or queued here.
      if (heldId !== null) {
        const heldItem = await getHeldItem(heldId);
        if (formLeft()) return;
        let target: HeldItemDetail;
        let body: unknown;
        if (heldItem.kind === 'grnEdit') {
          // A held edit: the form against what the server held when it opened, as field changes. Never update_grn, never the queue.
          if (heldItem.state !== 'held' || !isGrnEditBody(heldItem.body) || !loadedBaseline) {
            void triggerError();
            showAlert(saveFailedTitle(), tr('common.couldNotLoad'));
            return;
          }
          target = heldItem;
          // A form equal to the server's values sends nothing: the button is off then (Design 7.11d), this is only a guard.
          const corrected = correctedGrnEditBody(heldItem.body, loadedBaseline, { header, items }, loadedUpdatedAt);
          if (corrected === null) return;
          body = corrected;
        } else {
          const held = await loadHeldGrnOf(heldItem);
          if (formLeft()) return;
          if (held.kind !== 'loaded') {
            void triggerError();
            showAlert(saveFailedTitle(), tr('common.couldNotLoad'));
            return;
          }
          target = held.item;
          body = correctedGrnBody(
            held.held,
            {
              header,
              items: items.map((item) => ({
                item_table_id: item.item_table_id,
                item_name: item.item_name,
                packaging: item.packaging,
                qty: item.qty,
                weight: item.weight,
                rack: item.rack,
                package_mark: item.package_mark,
                trl_images: item.trl_images ?? [],
              })),
              rates: ratesToSave(),
            },
            items.map((item) => item.grn_trl_id)
          );
        }
        const decided = await acceptWithChanges(target, body, heldDecisionKey.current);
        if (formLeft()) return;
        if (decided.kind === 'accepted' || decided.kind === 'alreadyDecided') {
          void triggerSuccess();
          if (decided.kind === 'accepted' && decided.durationMs !== undefined) showToast(decided.toast, { durationMs: decided.durationMs });
          else showToast(decided.toast);
          resetFormState();
          router.dismissTo(heldReturnRoute());
        } else {
          void triggerError();
          showAlert(saveFailedTitle(), decided.kind === 'refused' ? decided.message : connectionHint());
        }
        return;
      }

      // WH-161 (§8): an unsent new GRN is updated in place in the phone's queue, with no server call.
      if (editingUnsent) {
        const localId = String(editedGrnId);
        const outcome = await saveEditedUnsentGrn(
          localId,
          {
            header,
            items: items.map((item) => ({
              item_table_id: item.item_table_id,
              item_name: item.item_name,
              track_weight: item.track_weight,
              packaging: item.packaging,
              qty: item.qty,
              weight: item.weight,
              rack: item.rack,
              package_mark: item.package_mark,
              trl_images: item.trl_images ?? [],
            })),
            rates: ratesToSave(),
          },
          // A rate changed before the connection went is the person's: only a form that left the rates alone keeps the saved ones.
          { ratesNotOnPhone: ratesOffline && !ratesChanged, lineIds: items.map((item) => item.grn_trl_id) }
        );
        if (formLeft()) return;
        if (outcome === 'replaced') {
          void triggerSuccess();
          showToast(header.gr_no ? tr('grn.review.savedWithNumber', { number: formatIdentifier(header.gr_no) }) : tr('grn.review.saved'));
          resetFormState();
          router.replace(`/grn-details/${localId}`);
          return;
        }
        if (outcome === 'being-sent') {
          void triggerError();
          showAlert(saveFailedTitle(), tr('offline.offlineNew.beingSent'));
          return;
        }
      }

      // Built once: a send after a lost answer is the identical request. Its request code is the edit session's key
      // for this body, kept until a save is answered (grnUpdateIdempotencyKey).
      const request = buildUpdateRequest();

      const result = await sendUntilAnswered(
        (resend, storedAnswer) =>
          updateGRN(editedGrnId, request, {
            removedImages,
            ...(storedAnswer === undefined ? {} : { storedAnswer }),
            ...(resend ? { resend } : {}),
          }),
        formLeft
      );
      // The form was left while the answer was being checked: nothing more to do here.
      if (!result) return;

      if (formLeft()) {
        if (result.success) reportSavedAfterLeaving(header.gr_no, result.data?.photos);
        return;
      }

      if (result.success) {
        setEditSaved(true);
        markItemRatesStale();
        // The server lists every dispatched line on every save; only a quantity that differs from the kept one was really refused.
        const skippedItems = result.data?.stats?.items_skipped_stock?.filter((entry) => {
          const sent = items.find((item) => item.grn_trl_id === entry.grn_trl_item_id);
          if (!sent || typeof entry.current_qty !== 'number') return true;
          return Number(sent.qty) !== Number(entry.current_qty);
        });

        let skippedMessage: string | null = null;
        if (skippedItems && skippedItems.length > 0) {
          triggerWarning();
          const skippedText = skippedItems
            .map((item) => `• ${typeof item.dispatched_qty === 'number'
              ? tr('grn.review.skippedLine', { item: item.item_name, qty: formatNumber(item.dispatched_qty) })
              : item.item_name}`)
            .join('\n');
          skippedMessage = tr('grn.review.savedWithSkipped', { items: skippedText });
        } else {
          triggerSuccess();
          showToast(header.gr_no ? tr('grn.review.savedWithNumber', { number: formatIdentifier(header.gr_no) }) : tr('grn.review.saved'));
        }

        const grNo = header.gr_no || '';
        save.setDocumentNumber(grNo);
        save.setSuccessDialogData({
          documentNo: grNo,
          customerName: header.customer_name || tr('common.unknown'),
          date: formatReviewDate(header.date),
          itemCount: items.length,
          totalQuantity: totalQty,
          orderNotes: orderEffectLines(result.data?.orderEffects),
        });
        const savedPhotos = result.data?.photos;
        if (skippedMessage) {
          // Its own dialog first, so the warning is not hidden behind the success dialog. Not awaited:
          // the Save button must not stay busy while the dialog is open. askAlert settles on OK or dismissal.
          void askAlert(tr('grn.review.skippedTitle'), skippedMessage, [{ text: tr('common.ok'), value: true }], false)
            .then(() => finishSave(editedGrnId, savedPhotos));
        } else {
          finishSave(editedGrnId, savedPhotos);
        }
      } else {
        triggerError();
        const errorMessage = serverText(result.error, connectionHint(), { write: true, form: true });
        if (result.refusal) {
          await handleUpdateRefusal(result.refusal, editedGrnId, formLeft);
        } else if (result.rateError) {
          showRateRefusal(result.rateError, result.error);
        } else if (errorMessage.includes('Stock Protection') || errorMessage.includes('STOCK_PROTECTED') || errorMessage.includes('dispatches exist')) {
          showAlert(stockProtectedTitle(), stockProtectedMessage());
        } else {
          showAlert(saveFailedTitle(), errorMessage);
        }
      }
    } catch (error) {
      if (formLeft()) return;
      triggerError();
      log.error('Update error', loggableError(error));
      const errorMessage = error instanceof Error ? error.message : '';
      if (errorMessage.includes('Stock Protection') || errorMessage.includes('STOCK_PROTECTED') || errorMessage.includes('dispatches exist')) {
        showAlert(stockProtectedTitle(), stockProtectedMessage());
      } else {
        showAlert(saveFailedTitle(), connectionHint());
      }
    } finally {
      // A form that was left already has its own saving flag: this save must not clear the next form's.
      if (!formLeft()) dispatch(setIsSaving(false));
    }
  };

  // Photos are never uploaded when they are picked, in create or in edit mode: they stay on
  // the device under a temporary id and go up when the GRN is saved, so "Discard changes"
  // leaves the saved GRN's photos as they were.
  const imageUploadGrnId = tempGrnId ?? undefined;
  // A held edit whose corrected form equals what the server holds now: nothing would change (Design 7.11d), so it cannot be accepted.
  const heldSameAsServer =
    heldId !== null && loadedFrom === 'heldEdit' && !!loadedBaseline && diffGrnEdit({ header: loadedBaseline.header, items: loadedBaseline.items }, { header, items }, { grnId: '', loadedAt: null, recordedAt: '' }) === null;
  const ctaLabel = heldId !== null ?tr('offline.holding.acceptCorrected') : isCreateMode ? tr('grn.review.createGrn') : tr('grn.review.saveGrn');

  // The Qty column is as wide as its widest number, the total included.
  const qtyWidth = numberColumnWidth(screen, 40, items.map((item) => formatNumber(item.qty || 0)), [formatNumber(totalQty)]);
  // What a line says about itself, worked out once per line (and per language): its weight as text and its screen-reader
  // label. A dialog or a photo upload on this step, or one line changing, does not work out the other lines again.
  const language = getLanguage();
  const lineFacts = useMemo(() => itemFactsCache(), [language]);
  // The Items table (Item | Qty). Its columns are built again only when the mode, the theme or the Qty width change:
  // a dialog or a photo upload on this step does not redraw every line.
  const itemColumns = useMemo(
    () =>
      itemColumnHelper.columns([
        itemColumnHelper.display({
          id: 'item',
          header: tr('grn.rates.colItem'),
          meta: { width: 'grow' },
          cell: ({ row }) => (
            <GrnReviewItemCell item={row.original} weightText={lineFacts.weightText(row.original)} lock={lineLock(row.original, isCreateMode)} styles={styles} table={table} />
          ),
        }),
        itemColumnHelper.display({
          id: 'qty',
          header: tr('grn.item.qtyShort'),
          meta: { width: qtyWidth, numeric: true },
          cell: ({ row }) => <Text style={table.number} {...ONE_LINE}>{formatNumber(row.original.qty || 0)}</Text>,
        }),
      ]),
    [isCreateMode, styles, table, qtyWidth, lineFacts]
  );
  const itemsTable = useAppTable({
    columns: itemColumns,
    data: items,
    getRowId: (item, index) => item.grn_trl_id || `item-${index}`,
  });

  const grImages = header.gr_images ?? [];
  const ratesMissing = !grnInvoiced && stored.status === 'ready' ? missingCount(pricedRows) : 0;
  const ratesClosedLine =
    stored.status === 'loading'
      ? tr('grn.rates.loading')
      : stored.status === 'error'
        ? tr('grn.rates.loadErrorTitle')
        : grnInvoiced
          ? tr('grn.review.closedRatesInvoiced')
          : ratesMissing > 0
            ? null
            : tr('grn.review.closedRatesAll');

  return (
    <View style={styles.container}>
      <GRNStepIndicator
        steps={grnSteps()}
        currentStep={STEP_NUMBERS.REVIEW}
        completedSteps={getCompletedSteps(STEP_NUMBERS.REVIEW)}
        onCancel={handleCancel}
        cancelMessage={tr(isCreateMode ? 'grn.review.discardCreateMessage' : 'grn.review.discardEditMessage', { count: items.length })}
        // An edited GRN asks before the X only when something was changed since it opened; the Back key here keeps its own
        // job (the step before), so it is not given to the header.
        backOnFirstStep={isCreateMode ? undefined : { hasData: editChanged, enabled: false, exitRoute: '/(tabs)/grn' }}
        onStepPress={handleStepIndicatorPress}
        idLine={numberDate.idLine}
        isEditMode={!isCreateMode}
        disabled={isSubmittingState}
        leaveWarning={lostChecking ? tr('errors.lostAnswer.leaveWarning') : undefined}
      />
      <GrnNumberDateDialogs control={numberDate} />

      {/* The save got no answer: the form is locked while the server is asked whether it was saved. */}
      {lostChecking ? <LostAnswerNotice message={tr('errors.lostAnswer.checking')} /> : null}

      <View style={styles.contentWrapper}>
        <ScrollView
          ref={scrollRef}
          onScrollBeginDrag={() => { ratesFocusPending.current = false; }}
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* The quick changes that could not be put into the opened draft (Design 14): seen before anyone saves. */}
          <NotAppliedStrip draftId={openedDraftId} style={styles.notAppliedStrip} testID="grn-review-not-applied" />
          <ReviewCard onLayout={(e) => { cardY.current = e.nativeEvent.layout.y; }} testID="grn-review-table">
          {/* GRN details */}
          <ReviewSection
            id="details"
            testIDPrefix="grn-review"
            title={tr('grn.steps.details')}
            onEdit={grnImported ? undefined : handleNavigateToHeader}
            editLabel={tr('grn.review.editDetails')}
            closedLine={[header.gr_no, header.date ? formatReviewDate(header.date) : null, header.customer_name].filter(Boolean).join(' · ')}
            spokenClosedLine={[header.gr_no, header.date ? formatSpokenReviewDate(header.date) : null, header.customer_name].filter(Boolean).join(' · ')}
            open={openSection === 'details'}
            onToggle={toggleSection}
            first
          >
            <ReviewKeyValues>
              <ReviewKeyValue label={tr('common.grnNumber')} value={header.gr_no || tr('common.notSet')} emphasized first />
              {header.registration ? <ReviewKeyValue label={tr('grn.header.vehicleRegistration')} value={header.registration} /> : null}
              <ReviewKeyValue label={tr('common.date')} value={formatReviewDate(header.date)} spokenValue={formatSpokenReviewDate(header.date)} />
              <ReviewKeyValue label={tr('common.customer')} value={header.customer_name || tr('grn.review.notSelected')} />
              <ReviewKeyValue label={tr('grn.header.sender')} value={header.sender_name || tr('grn.review.notSelected')} />
              <ReviewKeyValue label={tr('grn.header.supervisor')} value={header.supervisor_name || tr('grn.review.notSelected')} />
              <ReviewKeyValue label={tr('grn.header.pricingMode')} value={header.pricing_mode === 'ONE_TIME' ? tr('grn.header.oneTime') : tr('grn.header.monthly')} />
              {header.leon
                ? <ReviewKeyValue label={tr('grn.header.leon')} value={<StatusTag wrap status="positive" label={tr('common.on')} />} />
                : null}

              {header.note ? (
                <View style={[styles.notesSection, table.nestedDivider]}>
                  <Text style={styles.notesLabel}>{tr('common.notes')}</Text>
                  <Text style={styles.notesValue}>{header.note}</Text>
                </View>
              ) : null}

              {/* The totals, here since the Summary section went (owner, 2026-10-17) */}
              <View style={styles.totalsSection}>
                <ReviewKeyValue label={tr('grn.review.totalItems')} value={formatNumber(totalItems)} emphasized first />
                <ReviewKeyValue label={tr('grn.review.totalQuantity')} value={formatNumber(totalQty)} emphasized />
              </View>
            </ReviewKeyValues>
          </ReviewSection>

          {/* GRN photos (none on an imported GRN: its photos cannot change) */}
          {!grnImported && (
          <ReviewSection
            id="photos"
            testIDPrefix="grn-review"
            title={tr('grn.review.photosTitle')}
            count={grImages.length > 0 ? grImages.length : undefined}
            closedLine={grImages.length > 0 ? formatCount(grImages.length, 'photo') : tr('grn.review.closedNoPhotos')}
            open={openSection === 'photos'}
            onToggle={toggleSection}
          >
            <View style={[table.nested, styles.photosBody]}>
              <Text style={styles.imagesSectionSubtitle}>
                {tr('grn.review.photosHint')}
              </Text>

              <ImageUploadButton
                documentScan
                onImageUploadStart={(tempImageData: GRNImageData) => {
                  dispatch(addHeaderImage(tempImageData));
                }}
                onImageUploadProgress={(imageId: string, progress) => {
                  dispatch(updateHeaderImageProgress({ imageId, progress: progress.percentage }));
                }}
                onImageUploadComplete={(imageData: GRNImageData) => {
                  dispatch(completeHeaderImageUpload({
                    imageId: imageData.id,
                    imageUrl: imageData.imageUrl,
                    storagePath: imageData.storagePath,
                    fileSize: imageData.fileSize,
                    mimeType: imageData.mimeType
                  }));
                }}
                onImageUploadError={(imageId: string, error: string) => {
                  dispatch(failHeaderImageUpload({ imageId, error }));
                }}
                grnId={imageUploadGrnId}
                imageType="header"
                disabled={isSubmittingState}
                maxImages={10}
                onImagesSelected={() => { }}
                currentImages={header.gr_images?.map((img) => img.imageUrl) || []}
              />

              {header.gr_images && header.gr_images.length > 0 && (
                <ImagePreviewGrid
                  imageData={header.gr_images}
                  removeFromServer={false}
                  editable={!isSubmittingState}
                  onRemoveImage={(imageId: string) => {
                    if (isSubmittingState) return;
                    const removed = header.gr_images?.find((img) => img.id === imageId);
                    dispatch(removeHeaderImage(imageId));
                    // A photo that never reached the server: its file on the phone is not needed.
                    if (removed && isTemporaryGRNImageId(imageId)) void releaseLocalPhotos([removed.imageUrl]);
                  }}
                  onImagePress={(imageData) => {
                    const index = header.gr_images?.findIndex(img => img.id === imageData.id) ?? 0;
                    setSelectedImageIndex(index >= 0 ? index : 0);
                    setShowImageOverlay(true);
                  }}
                  showMetadata={false}
                  showProgress={true}
                  maxImages={10}
                  columns={3}
                />
              )}
            </View>
          </ReviewSection>
          )}

          {/* Items */}
          <ReviewSection
            id="items"
            testIDPrefix="grn-review"
            title={tr('common.items')}
            count={items.length}
            onEdit={grnImported ? undefined : handlePrevious}
            editLabel={tr('grn.review.editItems')}
            closedLine={tr('grn.review.closedItems', { quantity: formatNumber(totalQty) })}
            open={openSection === 'items'}
            onToggle={toggleSection}
          >
            {items.length === 0 ? (
              <View style={[table.nested, styles.emptyState]}>
                <Icon name="package-variant-closed" size={iconSize.hero} color={t.icon.secondary} />
                <Text style={styles.emptyStateTitle}>{tr('grn.review.emptyTitle')}</Text>
                <Text style={styles.emptyStateSubtitle}>{tr('grn.review.emptySubtitle')}</Text>
              </View>
            ) : (
              <DataTable
                table={itemsTable}
                variant="nested"
                testID="grn-review-items-table"
                rowLabel={row => lineFacts.label(row.original, row.index, lineLock(row.original, isCreateMode))}
                footer={
                  <View style={styles.itemsTotal} accessible accessibilityLabel={`${tr('grn.review.totalQuantity')}, ${formatNumber(totalQty)}`}>
                    <Text style={[table.primaryStrong, table.grow]}>{tr('common.total')}</Text>
                    <Text style={[table.numberStrong, { width: qtyWidth }]} {...ONE_LINE}>{formatNumber(totalQty)}</Text>
                  </View>
                }
              />
            )}
          </ReviewSection>

          {/* Rates: administrators and supervisors only */}
          {canSetRates ? (
            <ReviewSection
              id="rates"
              testIDPrefix="grn-review"
              title={tr('grn.rates.title')}
              tag={ratesMissing > 0 ? tr('grn.rates.withoutRate', { count: ratesMissing }) : undefined}
              closedLine={ratesClosedLine}
              open={openSection === 'rates'}
              onToggle={toggleSection}
              blockTestID="grn-rates-section"
              onLayout={(e) => {
                ratesY.current = e.nativeEvent.layout.y;
                if (ratesFocusPending.current && items.length > 0) scrollRatesIntoView();
              }}
            >
                {ratesNeedServer ? (
                  grnRates.length === 0 ? (
                    <NeedsConnectionLine testID="grn-edit-rates-needs-connection" text={tr('components.offlineRead.screenNeedsConnection')} icon />
                  ) : (
                    // The copy's rates, with every control off (Design DQ10): one "Needs a connection" line under the heading.
                    <>
                      <NeedsConnectionLine testID="grn-edit-rates-needs-connection" text={tr('components.offlineRead.needsConnection')} />
                      <GrnRatesSection
                        rows={pricedRows.filter(row => row.rate !== null)}
                        status="ready"
                        offline
                        oneTime={rateCtx.priceType === 'one_time'}
                        day={rateCtx.day}
                        invoiced
                        onChange={() => undefined}
                        onAdd={() => undefined}
                        onUndo={() => undefined}
                        onRetry={() => undefined}
                      />
                    </>
                  )
                ) : ratesOffline ? <RatesCheckedWhenSent /> : (
                <GrnRatesSection
                  rows={pricedRows}
                  status={stored.status}
                  offline={stored.offline}
                  oneTime={rateCtx.priceType === 'one_time'}
                  day={rateCtx.day}
                  invoiced={grnInvoiced}
                  onChange={(row) => { if (!isSubmittingState) rates.setSheetRow(row); }}
                  onAdd={(row) => { if (!isSubmittingState) rates.setSheetRow(row); }}
                  onUndo={(row) => { if (!isSubmittingState) rates.undoRateEntry(row); }}
                  canRestore={row => removedFor(removedRates, row).length > 0}
                  onRestore={(row) => { if (!isSubmittingState) rates.restoreRateEntry(row); }}
                  onRetry={() => { void stored.refresh(); }}
                />
                )}
            </ReviewSection>
          ) : null}
          </ReviewCard>
          {!canSetRates && noRateNames && noRateNames.length > 0 ? (
            <View testID="grn-review-no-rate" style={{ margin: space.sm }}>
              <InlineValidation variant="warning" message={tr('grn.review.noRateYet', { items: noRateNames.join(', ') })} />
            </View>
          ) : null}
          {!isCreateMode && orderEffectsNotice(orderEffects) ? (
            <View testID="grn-review-order-effects" style={{ margin: space.sm }}>
              <InlineValidation variant="warning" message={orderEffectsNotice(orderEffects)} />
            </View>
          ) : null}

        </ScrollView>

        {heldSameAsServer ? (
          <Text testID="held-same-as-server" style={styles.heldSameAsServer}>
            {tr('offline.holding.sameAsServer')}
          </Text>
        ) : null}

        {/* Bottom action bar */}
        <WizardBottomBar
          currentStep={STEP_NUMBERS.REVIEW}
          totalSteps={GRN_STEP_COUNT}
          onPrevious={handlePrevious}
          onNext={handleSubmit}
          nextLabel={ctaLabel}
          nextDisabled={heldSameAsServer}
          {...(heldSameAsServer ? { nextAccessibilityLabel: `${ctaLabel}, ${tr('offline.holding.sameAsServer')}` } : {})}
          isLoading={isSubmittingState}
          loadingLabel={
            isRetryingPhotos
              ? tr('grn.review.uploadingPhotos')
              : isCreateMode ? tr('grn.review.creating') : tr('grn.review.saving')
          }
        />
      </View>

      {canSetRates ? (
        <GrnRateSheet
          visible={rates.sheetRow !== null}
          onClose={() => rates.setSheetRow(null)}
          row={rates.sheetRow}
          input={rates.preloadInput}
          customerName={header.customer_name || tr('common.unknown')}
          priceTypeText={rateCtx.priceType === 'one_time' ? tr('grn.header.oneTime') : tr('grn.header.monthly')}
          grnNumber={header.gr_no || undefined}
          onSave={(entry) => { if (!isSubmittingState) rates.saveRateEntry(entry); }}
        />
      ) : null}

      <GrnSaveDialogs
        save={save}
        form={form}
        confirmText={ctaLabel}
        editMessage={isCreateMode ? undefined : withOrderEffects(tr('grn.review.confirmSaveMessage', { count: totalItems }), orderEffects)}
        onConfirm={() => void handleConfirmSubmit()}
      />

      {/* Full-screen image preview */}
      {header.gr_images && header.gr_images.length > 0 && (
        <ImageOverlay
          visible={showImageOverlay}
          images={header.gr_images.map(img => ({
            id: img.id,
            imageUrl: img.imageUrl,
            fileName: img.fileName || 'image.jpg',
            fileSize: img.fileSize || 0,
            mimeType: img.mimeType || 'image/jpeg',
            uploadTimestamp: img.uploadTimestamp || new Date().toISOString(),
            uploadStatus: img.uploadStatus,
          }))}
          initialIndex={selectedImageIndex}
          onClose={() => setShowImageOverlay(false)}
        />
      )}
    </View>
  );
}

type GrnReviewStyles = ReturnType<typeof makeStyles>;
type TableStyles = ReturnType<typeof makeTableStyles>;

const itemColumnHelper = createAppColumnHelper<GRNItemData>();

/** What a screen reader says for one line of the review's Items table. */
function itemA11y(item: GRNItemData, index: number, lock: LineLock, weightText: string | null): string {
  const qty = item.qty || 0;
  const rack = item.rack?.trim();
  const packageMark = item.package_mark?.trim();
  const imageCount = item.trl_images?.length || 0;
  return [
    tr('grn.item.itemNumber', { number: index + 1 }),
    item.item_name,
    item.packaging,
    tr('grn.item.a11yQuantity', { quantity: formatNumber(qty) }),
    weightText,
    rack ? tr('grn.item.a11yRack', { rack }) : undefined,
    packageMark ? tr('grn.item.a11yMark', { mark: packageMark }) : undefined,
    imageCount > 0 ? formatCount(imageCount, 'photo') : undefined,
    lock ? LOCK_A11Y[lock]() : undefined,
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * The facts of the review's lines, kept per line object: its weight as text ("40 kg each"; null when it has none) and
 * its screen-reader label. A line that did not change is not worked out again.
 */
function itemFactsCache() {
  const cache = new WeakMap<GRNItemData, { weightText: string | null; labels: Map<string, string> }>();
  const entry = (item: GRNItemData) => {
    let found = cache.get(item);
    if (!found) {
      found = { weightText: formatWeightEach(shownWeight(item.weight, item.track_weight)), labels: new Map() };
      cache.set(item, found);
    }
    return found;
  };
  return {
    weightText: (item: GRNItemData) => entry(item).weightText,
    label: (item: GRNItemData, index: number, lock: LineLock) => {
      const found = entry(item);
      const key = `${index}|${lock}`;
      let label = found.labels.get(key);
      if (label === undefined) {
        label = itemA11y(item, index, lock, found.weightText);
        found.labels.set(key, label);
      }
      return label;
    },
  };
}

interface GrnReviewItemCellProps {
  item: GRNItemData;
  /** The weight of one package ("50 kg each"); null when the line has none, and then nothing is shown. */
  weightText: string | null;
  /** What locks this stored line (see LineLock); null when nothing does. */
  lock: LineLock;
  styles: GrnReviewStyles;
  table: TableStyles;
}

/** The Item cell of one line of the review's Items table: name, packaging and the tags. */
const GrnReviewItemCell = React.memo(function GrnReviewItemCell({ item, weightText, lock, styles, table }: GrnReviewItemCellProps) {
  const rack = item.rack?.trim();
  const packageMark = item.package_mark?.trim();
  const imageCount = item.trl_images?.length || 0;

  return (
    <>
      <Text style={table.primaryStrong}>{item.item_name}</Text>
      {item.packaging ? <Text style={table.secondary} numberOfLines={1}>{item.packaging}</Text> : null}
      <View style={styles.itemTags} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {weightText !== null && <StatusTag wrap status="neutral" label={weightText} icon="weight-kilogram" />}
        {rack ? <StatusTag wrap status="neutral" label={rack} accessibilityLabel={tr('grn.item.rackWithValue', { rack })} icon="view-grid-outline" /> : null}
        {packageMark ? <StatusTag wrap status="neutral" label={packageMark} accessibilityLabel={tr('grn.item.markWithValue', { mark: packageMark })} icon="label-outline" /> : null}
        {imageCount > 0 && <StatusTag wrap status="neutral" label={formatNumber(imageCount)} accessibilityLabel={formatCount(imageCount, 'photo')} icon="camera-outline" />}
        {lock !== null && <StatusTag wrap status="critical" label={LOCK_TAG[lock]()} icon="lock-outline" />}
      </View>
    </>
  );
});

// ============================================================================
// STYLES
// ============================================================================
const makeStyles = (t: ThemeTokens) => ({
  container: { flex: 1, backgroundColor: t.background.base },
  contentWrapper: { flex: 1 },
  scrollView: { flex: 1 },
  scrollContent: { padding: space.lg, paddingBottom: space.xxl },
  notAppliedStrip: { marginBottom: space.md },

  photosBody: { padding: space.sm },

  heldSameAsServer: { ...typography.footnote, color: t.text.secondary, paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: t.surface.card },

  notesSection: { paddingVertical: space.sm, paddingHorizontal: space.sm },
  notesLabel: { ...typography.subhead, color: t.text.secondary, marginBottom: space.xs },
  notesValue: { ...typography.body, color: t.text.primary },
  totalsSection: { borderTopWidth: 1, borderTopColor: t.table.separator },

  imagesSectionSubtitle: { ...typography.subhead, color: t.text.secondary, marginBottom: space.md },

  itemTags: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: space.s6, marginTop: space.xs },
  itemsTotal: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    minHeight: touchTarget,
    paddingHorizontal: space.sm,
    borderTopWidth: 1,
    borderTopColor: t.table.separator,
  },
  emptyState: {
    alignItems: 'center' as const,
    paddingVertical: space.xxxl,
    paddingHorizontal: space.xxl,
    gap: space.sm,
  },
  emptyStateTitle: { ...typography.title3, color: t.text.primary, textAlign: 'center' as const },
  emptyStateSubtitle: { ...typography.subhead, color: t.text.secondary, textAlign: 'center' as const },
});

export default GrnReviewStep;
