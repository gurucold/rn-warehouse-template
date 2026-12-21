import React, { useState, useRef, useCallback, useEffect } from 'react';
import { normalizeVehicle } from '@/utils/vehicleNumber';
import {
  View,
  Text,
  TextInput,
  Pressable,
  Switch,
  LayoutAnimation,
  Keyboard,
  AccessibilityInfo,
} from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { FIELD_BLOCK_ID, useRevealScrollRef } from '@/hooks/useRevealFocusedField';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { offerCustomerAdd, type CustomerAddRequest } from '@/features/customer/addCustomerHandoff';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, iconSize, radius, space, touchTarget, typography, trackedText } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { useAppSelector } from '@/store/hooks';
import {
  selectGRNFormItems,
  selectGRNFormChanged,
  selectGRNGrNoTyped,
  selectGRNDateChosen,
} from '@/store/slices/grnFormSlice';
import { useGRNForm } from '@/hooks';
import { CustomerSearchBottomSheet, type CustomerSearchBottomSheetRef } from '@/components/CustomerSearchBottomSheet';
import { SheetScreen } from '@/components/common/sheetBehind';
import { SupervisorBottomSheet } from '@/features/grn/components/SupervisorBottomSheet';
import { GRNStepIndicator } from '@/components/GRNStepIndicator';
import { GrnNumberDateDialogs, useGrnNumberDate } from '@/features/grn/hooks/useGrnNumberDate';
import WizardBottomBar from '@/components/WizardBottomBar';
import { formatDate, formatNumber, formatSpokenDate } from '@/utils/formatters';
import { GRN_STEP_COUNT, STEP_NUMBERS, getCompletedSteps } from '@/constants/grnSteps';
import { grnSteps } from '@/features/grn/utils/grnStepLabels';
import { KeyboardStrip, KeyboardStripSlot, type KeyboardStripSlotHandle } from '@/components/KeyboardStrip';
import { getVehicleSuggestions } from '@/services/vehicle-suggestion-service';
import { isVehicleChip } from '@/features/dispatch/services/recentVehiclesService';
import type { TextInputRef } from '@/types/nativeRefs';

import { StatusTag } from '@/components/ui';
import { InlineValidation } from '@/components/fiori/InlineValidation';
import { formatIdentifier, normalizeDigits, t as tr } from '@/i18n';
import { Button } from '@/components/ui/Button';
import { useContinueNumberNotice, type ContinueNumberNotice } from '@/features/unsent/formNumberMode';
import { useDraftLock } from '@/features/unsent/useSyncActivity';
import { lockedStripText } from '@/features/unsent/draftLockText';
import { NotAppliedStrip } from '@/features/unsent/NotAppliedStrip';
import { copyRoute } from '@/features/phone-copy/readRoute';
import { isCopyOffline } from '@/features/phone-copy/syncEngine';
import type { GRNClashDraftLink } from '@/store/slices/grnFormSlice';
// Some component tests mock expo-router without useFocusEffect; fall back to a stable no-op at module load.
const useScreenFocusEffect: typeof useFocusEffect =
  typeof useFocusEffect === 'function' ? useFocusEffect : () => undefined;

interface GrnHeaderStepProps {
  mode: 'create' | 'edit';
}

/** The words of the strip about a continued form's number (WH-693, product/design/grn-number-offline-clash-draft.md 9). */
function continueNoticeText(notice: ContinueNumberNotice): string {
  switch (notice.kind) {
    case 'changed':
      return tr('offline.offlineNew.continueNumberChanged', { number: formatIdentifier(notice.number), next: formatIdentifier(notice.next) });
    case 'used':
      return tr('offline.offlineNew.continueNumberUsed', { number: formatIdentifier(notice.number) });
  }
}

/**
 * The words of the strip of a form opened from a clash draft (WH-693, Design 2.5 and 8 Q10): which GRN has the number, its
 * customer and date; the short sentence, whole, when any of them is not known.
 */
function clashDraftText(draft: GRNClashDraftLink): string {
  const { grNo, customerName, date } = draft.holder;
  if (grNo !== null && customerName !== null && date !== null) {
    return tr('offline.drafts.openStrip', { number: formatIdentifier(grNo), customer: customerName, date: formatDate(date) });
  }
  return tr('offline.drafts.openStripShort', { number: formatIdentifier(draft.number) });
}

export function GrnHeaderStep({ mode }: GrnHeaderStepProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();

  // Extract ID from URL params for edit mode
  const { id } = useLocalSearchParams<{ id: string }>();

  // Use consolidated form hook - the GRN number check lives in the hook
  const openDatePickerRef = useRef<() => void>(() => undefined);
  const {
    header,
    isGeneratingNumber,
    numberHint,
    numberReason,
    validationErrors,
    isCreateMode,
    updateHeaderField,
    updateHeaderFields,
    handleGrNoChange,
    takeOfferedNumber,
    offerNextNumber,
    navigateToStep,
    resetFormState,
  } = useGRNForm({
    mode,
    grnIdParam: id,
    // A date error named by the "Next" alert: after "OK" the date picker opens (WH-447).
    onCheckAlertClosed: (errors) => {
      if (errors.date) openDatePickerRef.current();
    },
  });

  // The number and the date are the header's two buttons (WH-447); the dialog opens by itself when a number is asked for.
  const numberDate = useGrnNumberDate({
    form: { header, validationErrors, isCreateMode, isGeneratingNumber, numberHint, numberReason, updateHeaderField, handleGrNoChange },
    id: typeof id === 'string' ? id : undefined,
    autoOpen: true,
  });
  useEffect(() => {
    openDatePickerRef.current = numberDate.openDatePicker;
  });

  // "Continue" found the number used meanwhile (WH-693, Design 9): a strip at the top of the step, read out when it appears.
  const continueNotice = useContinueNumberNotice();
  const shownNotice = isCreateMode && continueNotice?.shown === header.gr_no ? continueNotice : null;
  const continueText = shownNotice ? continueNoticeText(shownNotice) : null;
  const continueNext = shownNotice?.kind === 'used' ? shownNotice.next : null;
  useEffect(() => {
    if (continueText) AccessibilityInfo.announceForAccessibility(continueText);
  }, [continueText]);

  // A form opened from a clash draft (WH-693, Design 2.5, 8 Q10, Q11b): a strip at the top of step 1, read out when it appears,
  // with "View GRN" (the GRN that has the number, when it can be opened) and "Use number" (the next number, until it is taken).
  const clashDraft = useAppSelector((state) => state.grnForm.clashDraft ?? null);
  const openedDraft = isCreateMode ? clashDraft : null;
  // A draft whose resend was already saved (spec step 15a, Design 11): the locked strip in place of the draft's own, with no
  // "View GRN" or "Use number"; Next does not go on.
  const draftLock = useDraftLock(openedDraft?.id ?? null);
  const lockedText = draftLock ? lockedStripText(draftLock) : null;
  const shownDraft = draftLock ? null : openedDraft;
  const draftText = shownDraft ? clashDraftText(shownDraft) : null;
  const [draftNext, setDraftNext] = useState<{ draftId: string; number: string } | null>(null);
  const draftId = shownDraft?.id ?? null;
  const draftNumber = shownDraft?.number ?? null;
  useEffect(() => {
    if (draftId === null || draftNumber === null) return undefined;
    let live = true;
    void offerNextNumber().then((next) => {
      if (live && next !== null && next !== draftNumber) setDraftNext({ draftId, number: next });
    });
    return () => {
      live = false;
    };
  }, [draftId, draftNumber, offerNextNumber]);
  const nextToUse = shownDraft && draftNext?.draftId === shownDraft.id && header.gr_no === shownDraft.number ? draftNext.number : null;
  const otherGrnId = shownDraft?.holder.grnId ?? null;
  const otherGrNo = shownDraft?.holder.grNo ?? null;
  // The other GRN opens from the phone copy or over the connection (Q10).
  const canViewOther = otherGrnId !== null && otherGrNo !== null && (!isCopyOffline() || copyRoute('stage1') === 'copy');
  useEffect(() => {
    if (draftText) AccessibilityInfo.announceForAccessibility(draftText);
  }, [draftText]);
  useEffect(() => {
    if (lockedText) AccessibilityInfo.announceForAccessibility(lockedText);
  }, [lockedText]);

  // Items still needed for dispatched check
  const items = useAppSelector(selectGRNFormItems);
  const { userProfile } = useAppSelector((state) => state.auth);
  // An edited GRN: the form differs from the GRN as it was loaded (always false for a new GRN).
  const editChanged = useAppSelector(selectGRNFormChanged);

  // Local UI state (not form data)
  const [showSupervisorBottomSheet, setShowSupervisorBottomSheet] = useState(false);
  const [showOptionalFields, setShowOptionalFields] = useState(false);
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [vehicleSuggestions, setVehicleSuggestions] = useState<string[]>([]);

  // Bottom sheet refs
  const senderBottomSheetRef = useRef<CustomerSearchBottomSheetRef>(null);
  const customerBottomSheetRef = useRef<CustomerSearchBottomSheetRef>(null);
  const stripSlotRef = useRef<KeyboardStripSlotHandle>(null);
  const scrollRef = useRevealScrollRef<KeyboardAwareScrollView>();

  // Input & suggestion request refs
  const registrationInputRef = useRef<TextInputRef>(null);
  const senderFocusFrameRef = useRef<number | null>(null);
  const suggestionRequestRef = useRef(0);

  useEffect(() => {
    return () => {
      if (senderFocusFrameRef.current !== null) {
        cancelAnimationFrame(senderFocusFrameRef.current);
        senderFocusFrameRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (focusedField !== 'registration') return undefined;
    if (typeof getVehicleSuggestions !== 'function') return undefined;

    let cancelled = false;
    const requestId = ++suggestionRequestRef.current;
    const prefix = (header.registration ?? '').trim();
    const delayMs = prefix === '' ? 0 : 200;

    const runFetch = () => {
      void getVehicleSuggestions({
        prefix,
        limit: 5,
        customerId: header.customer_id || null,
      })
        .then((list) => {
          if (cancelled || requestId !== suggestionRequestRef.current) return;
          const seen = new Set<string>();
          const next: string[] = [];
          for (const item of list) {
            if (typeof item?.registration !== 'string') continue;
            const normalized = normalizeVehicle(item.registration);
            if (!isVehicleChip(normalized) || seen.has(normalized)) continue;
            seen.add(normalized);
            next.push(normalized);
            if (next.length >= 5) break;
          }
          setVehicleSuggestions(next);
        })
        .catch(() => {
          if (cancelled || requestId !== suggestionRequestRef.current) return;
          setVehicleSuggestions([]);
        });
    };

    if (delayMs === 0) {
      runFetch();
      return () => {
        cancelled = true;
      };
    }

    const timer = setTimeout(runFetch, delayMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [focusedField, header.customer_id, header.registration]);

  // What is locked on the lines (get_grn_edit_state): dispatched lines keep quantity, item and packing, and lines on an
  // invoice also their weight. A line without locks (an older server) is dispatched while its stock differs from its quantity.
  const hasDispatchedItems = !isCreateMode && items.some((item) => (item.locks ? item.locks.dispatched : item.qty !== item.stock));
  const hasLockInfo = !isCreateMode && items.some((item) => item.locks !== undefined);
  const hasInvoicedItems = !isCreateMode && items.some((item) => item.locks?.invoiced === true);

  // What the user has put into a new GRN. The number counts once the person typed it (an offered number left alone does not),
  // the date once the person picked it (today's, put there by the form, does not), the supervisor once it is not the
  // signed-in user the form filled in.
  const grNoTyped = useAppSelector(selectGRNGrNoTyped);
  const dateChosen = useAppSelector(selectGRNDateChosen);
  const supervisorChanged = !!header.supervisor_id && header.supervisor_id !== userProfile?.id;
  const hasEnteredData = !!(
    grNoTyped ||
    dateChosen ||
    supervisorChanged ||
    header.customer_id ||
    header.sender_id ||
    header.sender_name ||
    header.registration ||
    header.note ||
    (header.gr_images?.length ?? 0) > 0 ||
    items.length > 0
  );

  const toggleOptionalFields = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setShowOptionalFields((prev) => !prev);
  };

  // The X in the step header asks before it calls this, so there is no second question here.
  const handleCancel = () => {
    resetFormState();
    // Always navigate to GRN list directly, not back one step
    router.replace('/grn');
  };

  // Selection handlers
  const handleCustomerSelect = (customer: { id: string; name: string }) => {
    setVehicleSuggestions([]);
    updateHeaderFields({
      sender_id: customer.id,
      sender_name: customer.name,
      customer_id: customer.id,
      customer_name: customer.name,
    });
  };

  const handleSupervisorSelect = (supervisor: { id: string; name: string }) => {
    updateHeaderFields({
      supervisor_id: supervisor.id,
      supervisor_name: supervisor.name,
    });
    setShowSupervisorBottomSheet(false);
  };

  const handleSenderSelect = (customer: { id: string; name: string }) => {
    setVehicleSuggestions([]);
    // Auto-populate customer with same value as sender
    updateHeaderFields({
      sender_id: customer.id,
      sender_name: customer.name,
      customer_id: customer.id,
      customer_name: customer.name,
    });
    // Hand focus straight to Vehicle registration while the sheet closes with keepKeyboardOnSelect
    registrationInputRef.current?.focus();
    if (senderFocusFrameRef.current !== null) {
      cancelAnimationFrame(senderFocusFrameRef.current);
    }
    senderFocusFrameRef.current = requestAnimationFrame(() => {
      senderFocusFrameRef.current = null;
      registrationInputRef.current?.focus();
    });
  };

  // "Add new customer" from Select sender (WH-642) or Select customer (WH-644): the form opens over this step. Back
  // here, the saved customer is chosen in the sheet it was asked from, as a pick from its list; with none (left without
  // saving, or no id) that sheet opens at the same search.
  const addRequestRef = useRef<{ request: CustomerAddRequest; from: 'sender' | 'customer' } | null>(null);
  const handleAddNew = (from: 'sender' | 'customer', search: string) => {
    addRequestRef.current = { request: offerCustomerAdd(search), from };
    router.push('/customer-form');
  };
  useScreenFocusEffect(
    useCallback(() => {
      const waiting = addRequestRef.current;
      if (!waiting) return;
      addRequestRef.current = null;
      const { request, from } = waiting;
      const sheet = from === 'sender' ? senderBottomSheetRef.current : customerBottomSheetRef.current;
      if (request.added) sheet?.pick(request.added);
      else sheet?.open(request.search);
    }, [])
  );

  // Navigation - simplified with hook
  const handleNext = async () => {
    // No GRN rule on the phone (WH-693, Design 8 Q12): the step does not go on; the strip at its top says why.
    if (numberDate.numberNone) {
      Keyboard.dismiss();
      scrollRef.current?.scrollToPosition(0, 0, true);
      AccessibilityInfo.announceForAccessibility(tr('offline.offlineNew.numberNoSettings'));
      return;
    }
    // A draft already saved again (Design 11): the step does not go on; the strip at its top says why.
    if (lockedText) {
      Keyboard.dismiss();
      scrollRef.current?.scrollToPosition(0, 0, true);
      AccessibilityInfo.announceForAccessibility(lockedText);
      return;
    }
    // Keep the keyboard up while advancing to Step 2 so Item takes focus immediately;
    // only dismiss if Step 1 validation fails and the error alert opens.
    const moved = await navigateToStep(STEP_NUMBERS.ITEMS);
    if (!moved) Keyboard.dismiss();
  };

  const handleStepIndicatorPress = useCallback(async (stepNumber: number) => {
    if (stepNumber === STEP_NUMBERS.HEADER) return;
    await navigateToStep(stepNumber);
  }, [navigateToStep]);

  const renderLabel = (text: string, required = false) => (
    <Text style={styles.label}>
      {text}
      {required ? <Text style={styles.required}> *</Text> : null}
    </Text>
  );

  const renderError = (message?: string) =>
    message ? (
      <View style={styles.errorRow} accessibilityLiveRegion="polite">
        <Icon name="alert-circle" size={iconSize.sm} color={t.status.negative.text} />
        <Text style={styles.errorText}>{message}</Text>
      </View>
    ) : null;

  const renderPickerField = (
    label: string,
    value: string | undefined,
    placeholder: string,
    error: string | undefined,
    onPress: () => void,
    hint: string
  ) => (
    <View style={styles.formField}>
      {renderLabel(label, true)}
      <Pressable
        style={({ pressed }) => [
          styles.input,
          styles.pickerInput,
          pressed && styles.inputPressed,
          error ? styles.inputError : null,
        ]}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${value?.length ? value : tr('grn.header.notSelected')}`}
        accessibilityHint={hint}
      >
        <Text style={value ? styles.valueText : styles.placeholderText} numberOfLines={2}>
          {value?.length ? value : placeholder}
        </Text>
        <Icon name="magnify" size={iconSize.md} color={t.icon.secondary} />
      </Pressable>
      {renderError(error)}
    </View>
  );

  const pricingOptions = [
    { value: 'ONE_TIME' as const, label: tr('grn.header.oneTime') },
    { value: 'MONTHLY' as const, label: tr('grn.header.monthly') },
  ];

  const showVehicleStrip = focusedField === 'registration' && vehicleSuggestions.length > 0;
  const currentNormalizedVehicle = normalizeVehicle(header.registration ?? '');
  const stripContent = showVehicleStrip ? (
    <KeyboardStrip
      caption={tr('dispatch.form.recentVehicles')}
      testID="grn-vehicle-strip"
      trailing={
        <Pressable
          style={({ pressed }) => [styles.stripNext, pressed && styles.stripNextPressed]}
          onPress={() => {
            void handleNext();
          }}
          accessibilityRole="button"
          accessibilityLabel={tr('common.next')}
          testID="grn-vehicle-strip-next"
        >
          <Text style={styles.stripNextText}>{tr('common.next')}</Text>
          <Icon name="chevron-right" size={iconSize.md} color={t.brand.onFill} />
        </Pressable>
      }
    >
      {vehicleSuggestions.map((registration) => {
        const selected = currentNormalizedVehicle !== '' && registration === currentNormalizedVehicle;
        return (
          <Pressable
            key={registration}
            style={({ pressed }) => [
              styles.vehicleChip,
              selected && styles.vehicleChipSelected,
              pressed && !selected && styles.vehicleChipPressed,
            ]}
            onPress={() => updateHeaderField('registration', normalizeVehicle(registration))}
            accessibilityRole="button"
            accessibilityState={selected ? { selected: true } : undefined}
            accessibilityLabel={registration}
          >
            <Text
              style={[styles.vehicleChipText, selected && styles.vehicleChipTextSelected]}
              maxFontSizeMultiplier={1.6}
            >
              {registration}
            </Text>
          </Pressable>
        );
      })}
    </KeyboardStrip>
  ) : null;

  useEffect(() => {
    stripSlotRef.current?.show(stripContent);
  });
  useEffect(() => () => {
    stripSlotRef.current?.show(null);
  }, []);

  return (
    <SheetScreen
      style={styles.container}
      overlays={
        <>
          <CustomerSearchBottomSheet
            ref={senderBottomSheetRef}
            onSelect={handleSenderSelect}
            title={tr('grn.pickers.senderTitle')}
            keepKeyboardOnSelect
            onAddNew={(search) => handleAddNew('sender', search)}
          />

          <CustomerSearchBottomSheet
            ref={customerBottomSheetRef}
            onSelect={handleCustomerSelect}
            title={tr('grn.pickers.customerTitle')}
            onAddNew={(search) => handleAddNew('customer', search)}
          />

          <SupervisorBottomSheet
            isVisible={showSupervisorBottomSheet}
            onClose={() => setShowSupervisorBottomSheet(false)}
            onSelect={handleSupervisorSelect}
            currentValue={
              header.supervisor_id && header.supervisor_name
                ? { id: header.supervisor_id, name: header.supervisor_name }
                : undefined
            }
          />

          <KeyboardStripSlot
            ref={stripSlotRef}
            docked={showVehicleStrip}
            scrollRef={showVehicleStrip ? scrollRef : undefined}
          />
        </>
      }
    >
      <GRNStepIndicator
        steps={grnSteps()}
        currentStep={STEP_NUMBERS.HEADER}
        completedSteps={getCompletedSteps(STEP_NUMBERS.HEADER)}
        onCancel={handleCancel}
        // The Android Back key asks the same question as the X once something was entered (a new GRN) or changed (an
        // edited one: the edit flow's own Back leaves it as it was before, with nothing changed).
        backOnFirstStep={
          isCreateMode
            ? { hasData: hasEnteredData, exitRoute: '/(tabs)/grn' }
            : { hasData: editChanged, enabled: editChanged, exitRoute: '/(tabs)/grn' }
        }
        onStepPress={(stepNumber) => {
          void handleStepIndicatorPress(stepNumber);
        }}
        idLine={numberDate.idLine}
        isEditMode={!isCreateMode}
      />

      <KeyboardAwareScrollView
        // eslint-disable-next-line react-hooks/refs -- useRevealScrollRef exposes revealHandlers on the ref object; .current is never read during render
        ref={scrollRef}
        // eslint-disable-next-line react-hooks/refs -- revealHandlers are event callbacks on the useRevealScrollRef object
        {...scrollRef.revealHandlers}
        style={styles.scrollView}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
        enableOnAndroid
        // WizardBottomBar (or KeyboardStripSlot while `showVehicleStrip` hides it) keeps the focused field above itself (useRevealFocusedField): no automatic scroll, no keyboard room.
        enableAutomaticScroll={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="none"
      >
        {numberDate.numberNone ? (
          <View style={styles.noNumberStrip}>
            <InlineValidation
              variant="warning"
              icon="alert-circle-outline"
              plainLabel
              message={tr('offline.offlineNew.numberNoSettings')}
              testID="grn-number-no-settings"
            />
          </View>
        ) : null}

        {lockedText ? (
          <View style={styles.noNumberStrip}>
            <InlineValidation variant="warning" icon="alert-circle-outline" plainLabel message={lockedText} testID="grn-clash-draft-locked-strip" />
          </View>
        ) : null}

        {draftText ? (
          <View style={styles.noNumberStrip}>
            <InlineValidation variant="warning" icon="alert-circle-outline" plainLabel message={draftText} testID="grn-clash-draft-strip">
              {canViewOther || nextToUse ? (
                <View style={styles.draftActions}>
                  {canViewOther && otherGrnId !== null && otherGrNo !== null ? (
                    <Button type="tertiary" onPress={() => router.push(`/grn-details/${otherGrnId}`)} testID="grn-clash-draft-view-other">
                      {tr('offline.drafts.viewOther', { number: formatIdentifier(otherGrNo) })}
                    </Button>
                  ) : null}
                  {nextToUse ? (
                    <Button type="tertiary" onPress={() => takeOfferedNumber(nextToUse)} testID="grn-clash-draft-use-next">
                      {tr('offline.drafts.useNext', { number: formatIdentifier(nextToUse) })}
                    </Button>
                  ) : null}
                </View>
              ) : undefined}
            </InlineValidation>
          </View>
        ) : null}

        {/* The quick changes that could not be put into the draft (Design 14), under the draft's own strip. */}
        <NotAppliedStrip draftId={openedDraft?.id ?? null} style={styles.noNumberStrip} testID="grn-clash-draft-not-applied" />

        {continueText ? (
          <View style={styles.noNumberStrip}>
            <InlineValidation
              variant="warning"
              icon="alert-circle-outline"
              plainLabel
              message={continueText}
              testID="grn-continue-number-strip"
            >
              {continueNext ? (
                <View style={styles.continueActions}>
                  <Button type="tertiary" onPress={() => takeOfferedNumber(continueNext)} testID="grn-continue-number-use-next">
                    {tr('offline.drafts.useNext', { number: formatIdentifier(continueNext) })}
                  </Button>
                </View>
              ) : undefined}
            </InlineValidation>
          </View>
        ) : null}

        {hasDispatchedItems && (
          <View style={styles.warningBanner} accessible accessibilityRole="alert">
            <Icon name="alert" size={iconSize.md} color={t.status.critical.text} />
            <View style={styles.warningTextContainer}>
              <Text style={styles.warningTitle}>{tr('grn.header.dispatchedWarningTitle')}</Text>
              <Text style={styles.warningText}>
                {tr(hasLockInfo ? 'grn.header.dispatchedLockedText' : 'grn.header.dispatchedWarningText')}
              </Text>
              {hasInvoicedItems ? <Text style={styles.warningText}>{tr('grn.header.invoicedLockedText')}</Text> : null}
            </View>
          </View>
        )}

        <Text style={styles.sectionHeaderText} accessibilityRole="header">
          {tr('grn.header.basicInformation')}
        </Text>
        <View style={styles.formSection}>
          <View style={styles.formField}>
            {renderLabel(tr('common.date'), true)}
            <Pressable
              style={({ pressed }) => [
                styles.input,
                styles.rowInput,
                numberDate.dateLocked && styles.inputReadOnly,
                pressed && !numberDate.dateLocked && styles.inputPressed,
                validationErrors.date ? styles.inputError : null,
              ]}
              onPress={numberDate.openDatePicker}
              disabled={numberDate.dateLocked}
              accessibilityRole="button"
              accessibilityState={{ disabled: numberDate.dateLocked }}
              accessibilityLabel={tr('grn.header.dateLabel', {
                date: formatSpokenDate(header.date || new Date()),
              })}
              accessibilityHint={
                numberDate.dateLocked
                  ? tr('grn.refusal.dateInvoiced')
                  : tr('grn.header.dateHint')
              }
              testID="grn-header-date"
            >
              <Icon
                name={numberDate.dateLocked ? 'lock-outline' : 'calendar-outline'}
                size={iconSize.md}
                color={t.icon.secondary}
              />
              <Text style={[styles.valueText, styles.tabularText]}>
                {formatDate(header.date || new Date())}
              </Text>
            </Pressable>
            {renderError(validationErrors.date)}
            {numberDate.dateLocked ? (
              <Text style={styles.lockHint}>{tr('grn.refusal.dateInvoiced')}</Text>
            ) : null}
          </View>

          {renderPickerField(
            tr('grn.header.sender'),
            header.sender_name,
            tr('grn.pickers.senderTitle'),
            validationErrors.sender_name,
            // eslint-disable-next-line react-hooks/refs -- onPress callback passed to Pressable, never invoked during render
            () => senderBottomSheetRef.current?.open(),
            tr('grn.header.senderHint')
          )}

          {renderPickerField(
            tr('common.customer'),
            header.customer_name,
            tr('grn.pickers.customerTitle'),
            validationErrors.customer_id,
            // eslint-disable-next-line react-hooks/refs -- onPress callback passed to Pressable, never invoked during render
            () => customerBottomSheetRef.current?.open(),
            tr('grn.header.customerHint')
          )}

          {renderPickerField(
            tr('grn.header.supervisor'),
            header.supervisor_name,
            tr('grn.pickers.supervisorTitle'),
            validationErrors.supervisor_id,
            () => setShowSupervisorBottomSheet(true),
            tr('grn.header.supervisorHint')
          )}

          {/* Nothing shows under this field: the group ends at its box, the block the wizard bar keeps above itself. */}
          <View style={[styles.formField, styles.lastField]} nativeID={FIELD_BLOCK_ID}>
            {renderLabel(tr('grn.header.vehicleRegistration'))}
            <View style={[styles.input, styles.rowInput, focusedField === 'registration' && styles.inputFocused]}>
              <Icon name="car" size={iconSize.md} color={t.icon.secondary} />
              <TextInput
                ref={registrationInputRef}
                style={styles.registrationInput}
                accessibilityLabel={tr('grn.header.vehicleRegistration')}
                value={header.registration}
                onChangeText={(text) => updateHeaderField('registration', normalizeDigits(text).toUpperCase())}
                placeholder={tr('grn.form.forExample', { example: 'GJ01AB1234' })}
                placeholderTextColor={t.text.placeholder}
                maxLength={20}
                autoCapitalize="characters"
                autoCorrect={false}
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => {
                  void handleNext();
                }}
                onFocus={() => setFocusedField('registration')}
                onBlur={() => {
                  setFocusedField(null);
                  const current = header.registration ?? '';
                  const clean = normalizeVehicle(current);
                  if (clean !== current) updateHeaderField('registration', clean);
                }}
              />
            </View>
          </View>
        </View>

        <Pressable
          style={({ pressed }) => [styles.optionalToggle, pressed && styles.optionalTogglePressed]}
          onPress={toggleOptionalFields}
          accessibilityRole="button"
          accessibilityState={{ expanded: showOptionalFields }}
          accessibilityLabel={showOptionalFields ? tr('grn.header.hideOptional') : tr('grn.header.showOptional')}
        >
          <View style={styles.optionalToggleLeft}>
            <Icon
              name={showOptionalFields ? 'chevron-up' : 'chevron-down'}
              size={iconSize.md}
              color={t.brand.tint}
            />
            <Text style={styles.optionalToggleText}>
              {showOptionalFields ? tr('grn.header.hideOptional') : tr('grn.header.showOptional')}
            </Text>
          </View>
          {(header.note || header.leon) && !showOptionalFields ? (
            <StatusTag status="neutral" label={tr('grn.header.hasData')} icon={null} />
          ) : null}
        </Pressable>

        {showOptionalFields && (
          <View style={styles.formSection}>
            <View style={styles.formField}>
              {renderLabel(tr('grn.header.pricingMode'))}
              <View style={styles.radioGroup} accessibilityRole="radiogroup">
                {pricingOptions.map((option) => {
                  const selected = header.pricing_mode === option.value;
                  return (
                    <Pressable
                      key={option.value}
                      style={({ pressed }) => [
                        styles.radioChip,
                        selected && styles.radioChipSelected,
                        pressed && !selected && styles.radioChipPressed,
                      ]}
                      onPress={() => updateHeaderField('pricing_mode', option.value)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected, checked: selected }}
                      accessibilityLabel={option.label}
                      hitSlop={{ top: space.sm, bottom: space.sm }}
                    >
                      {selected ? <Icon name="check" size={iconSize.sm} color={t.brand.tint} /> : null}
                      <Text
                        style={[styles.radioChipText, selected && styles.radioChipTextSelected]}
                        maxFontSizeMultiplier={1.6}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.formField}>
              <View style={styles.switchRow}>
                <Text style={styles.switchLabel}>{tr('grn.header.leon')}</Text>
                <Switch
                  value={header.leon}
                  onValueChange={(value) => updateHeaderField('leon', value)}
                  trackColor={{ false: t.control.trackOff, true: t.brand.fill }}
                  thumbColor={t.control.thumb}
                  ios_backgroundColor={t.control.trackOff}
                  accessibilityLabel={tr('grn.header.leon')}
                />
              </View>
            </View>

            {/* The field with its count under it, the block the wizard bar keeps above itself (it ends at the count). */}
            <View style={[styles.formField, styles.lastField]} nativeID={FIELD_BLOCK_ID}>
              {renderLabel(tr('common.notes'))}
              <TextInput
                style={[styles.input, styles.textArea, focusedField === 'notes' && styles.inputFocused]}
                accessibilityLabel={tr('common.notes')}
                value={header.note}
                onChangeText={(text) => updateHeaderField('note', text)}
                placeholder={tr('grn.header.notePlaceholder')}
                placeholderTextColor={t.text.placeholder}
                multiline
                numberOfLines={2}
                maxLength={280}
                onFocus={() => setFocusedField('notes')}
                onBlur={() => setFocusedField(null)}
              />
              {header.note.length > 0 && <Text style={styles.charCount}>{formatNumber(header.note.length)}/{formatNumber(280)}</Text>}
            </View>
          </View>
        )}
      </KeyboardAwareScrollView>

      {showVehicleStrip ? null : (
        <WizardBottomBar
          currentStep={STEP_NUMBERS.HEADER}
          totalSteps={GRN_STEP_COUNT}
          onNext={() => {
            void handleNext();
          }}
          // eslint-disable-next-line react-hooks/refs -- WizardBottomBar reads scrollRef only inside effects and callbacks
          scrollRef={scrollRef}
        />
      )}

      <GrnNumberDateDialogs control={numberDate} />
    </SheetScreen>
  );
}

const makeStyles = (t: ThemeTokens) => ({
  container: { flex: 1, backgroundColor: t.background.base },
  scrollView: { flex: 1 },
  contentContainer: { padding: space.lg, paddingBottom: space.huge },
  sectionHeaderText: {
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    letterSpacing: trackedText(0.5),
    color: t.text.secondary,
    paddingHorizontal: space.xs,
    marginBottom: space.sm,
  },
  formSection: {
    backgroundColor: t.surface.card,
    borderRadius: radius.card,
    padding: space.lg,
    marginBottom: space.xxl,
    ...t.shadow[2],
  },
  formField: { marginBottom: space.lg },
  lastField: { marginBottom: 0 },
  label: { ...typography.footnote, color: t.text.secondary, marginBottom: space.xs },
  required: { color: t.text.required },
  input: {
    ...typography.body,
    color: t.text.primary,
    backgroundColor: t.surface.field,
    borderWidth: 1,
    borderColor: t.border.field,
    borderRadius: radius.field,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    minHeight: touchTarget,
  },
  inputPressed: { backgroundColor: t.surface.cardPressed },
  // A field that can't be changed (the number of a saved GRN, the date of an invoiced one): the read-only look of the guide.
  inputReadOnly: { backgroundColor: t.surface.fieldReadOnly, borderWidth: 0, paddingHorizontal: space.md + 1 },
  lockHint: { ...typography.footnote, color: t.text.secondary, marginTop: space.xs },
  inputFocused: { borderColor: t.border.fieldFocus, borderWidth: 2 },
  inputError: { borderColor: t.status.negative.border, borderWidth: 2 },
  textArea: { minHeight: 88, maxHeight: 176, textAlignVertical: 'top' as const },
  rowInput: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.sm },
  pickerInput: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: space.sm,
  },
  grNoTextInput: { ...typography.body, color: t.text.primary, flex: 1, padding: 0 },
  registrationInput: { ...typography.body, color: t.text.primary, flex: 1, padding: 0 },
  vehicleChip: {
    minHeight: touchTarget,
    minWidth: touchTarget,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: t.border.button,
    backgroundColor: t.surface.card,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  vehicleChipPressed: { backgroundColor: t.surface.cardPressed },
  vehicleChipSelected: { backgroundColor: t.brand.subtle, borderColor: t.brand.tint },
  vehicleChipText: {
    ...typography.caption1,
    fontWeight: fontWeight.medium,
    color: t.text.primary,
    fontVariant: ['tabular-nums' as const],
  },
  vehicleChipTextSelected: { color: t.brand.tint },
  stripNext: {
    flexDirection: 'row' as const,
    minHeight: touchTarget,
    minWidth: touchTarget,
    paddingHorizontal: space.lg,
    borderRadius: radius.button,
    backgroundColor: t.brand.fill,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  stripNextPressed: { backgroundColor: t.brand.fillPressed },
  stripNextText: {
    ...typography.callout,
    fontWeight: fontWeight.semibold,
    color: t.brand.onFill,
  },
  loadingInputContainer: {
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    backgroundColor: t.surface.fieldReadOnly,
    borderWidth: 0,
  },
  valueText: { ...typography.body, color: t.text.primary, flex: 1 },
  tabularText: { fontVariant: ['tabular-nums' as const] },
  placeholderText: { ...typography.body, color: t.text.placeholder, flex: 1 },
  errorRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.xs,
    marginTop: space.xs,
  },
  errorText: { ...typography.footnote, color: t.status.negative.text, flex: 1 },
  charCount: {
    ...typography.caption1,
    color: t.text.secondary,
    textAlign: 'right' as const,
    marginTop: space.xs,
    fontVariant: ['tabular-nums' as const],
  },
  switchRow: {
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'center' as const,
    minHeight: touchTarget,
  },
  switchLabel: { ...typography.body, color: t.text.primary },
  radioGroup: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: space.sm },
  radioChip: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: space.xs,
    minHeight: 32,
    paddingVertical: space.s6,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: t.border.button,
    backgroundColor: t.surface.card,
  },
  radioChipPressed: { backgroundColor: t.surface.cardPressed },
  radioChipSelected: { backgroundColor: t.brand.subtle, borderColor: t.brand.tint },
  radioChipText: { ...typography.footnote, fontWeight: fontWeight.medium, color: t.text.primary },
  radioChipTextSelected: { color: t.brand.tint, fontWeight: fontWeight.semibold },
  compactRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, columnGap: space.md },
  // Room for all 20 characters of the number (style guide, text fields): the date wraps below it on a narrow phone.
  grNumberField: { flexGrow: 1, flexBasis: 260 },
  dateField: { flexGrow: 1, flexBasis: 140 },
  optionalToggle: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    minHeight: touchTarget,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.button,
    marginBottom: space.lg,
    borderWidth: 1,
    borderColor: t.border.button,
    backgroundColor: t.surface.card,
  },
  optionalTogglePressed: { backgroundColor: t.brand.subtle },
  optionalToggleLeft: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.sm },
  optionalToggleText: { ...typography.callout, color: t.brand.tint },
  noNumberStrip: {
    marginBottom: space.lg,
  },
  draftActions: {
    alignItems: 'flex-start' as const,
  },
  continueActions: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'center' as const,
  },
  warningBanner: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.sm,
    backgroundColor: t.status.critical.background,
    borderWidth: 1,
    borderColor: t.status.critical.border,
    borderRadius: radius.button,
    padding: space.md,
    marginBottom: space.lg,
  },
  warningTextContainer: { flex: 1 },
  warningTitle: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    color: t.status.critical.text,
    marginBottom: space.xxs,
  },
  warningText: { ...typography.footnote, color: t.status.critical.text },
});

export default GrnHeaderStep;
