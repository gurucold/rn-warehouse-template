/**
 * Dispatch Header Step (step 1 of 2) - Unified Create/Edit Component
 * Collects customer, vehicle registration, supervisor, photos (new dispatch) and an optional note. The number and the
 * date are buttons in the wizard's header (WH-444, product/design/dispatch-entry.md): the number can be changed in a new
 * dispatch only, the date in both unless the dispatch is on an invoice.
 * Uses mode prop to differentiate between create and edit flows
 *
 * Refactored to use useDispatchForm hook for consolidated form logic.
 */

import { normalizeVehicle } from '@/utils/vehicleNumber';
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, Pressable } from 'react-native';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { FIELD_BLOCK_ID, useRevealScrollRef } from '@/hooks/useRevealFocusedField';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, iconSize, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { useDispatchForm } from '@/hooks/useDispatchForm';
import { CustomerSearchBottomSheet, type CustomerSearchBottomSheetRef } from '@/components/CustomerSearchBottomSheet';
import { SheetScreen } from '@/components/common/sheetBehind';
import { SupervisorBottomSheet } from '@/features/grn/components/SupervisorBottomSheet';
import { DispatchStepIndicator, dispatchSteps } from '@/components/DispatchStepIndicator';
import SwipeableFormStep from '@/components/SwipeableFormStep';
import WizardBottomBar from '@/components/WizardBottomBar';
import { KeyboardStrip, KeyboardStripSlot, type KeyboardStripSlotHandle } from '@/components/KeyboardStrip';
import { DISPATCH_STEP_COUNT, DISPATCH_STEP_NUMBERS, getDispatchCompletedSteps } from '@/constants/dispatchSteps';
import { useAppSelector } from '@/store/hooks';
import { getRecentVehicles, isVehicleChip } from '@/features/dispatch/services/recentVehiclesService';
import { DispatchPhotosSection } from '@/features/dispatch/components/DispatchPhotosSection';
import { DispatchNumberDateDialogs, useDispatchNumberDate } from '@/features/dispatch/hooks/useDispatchNumberDate';
import { formatIdentifier, localizeDigits, normalizeDigits, t as tr } from '@/i18n';
import { numberBoxNote } from '@/features/numbering/numberingModel';
import type { TextInputRef } from '@/types/nativeRefs';

interface DispatchHeaderStepProps {
    mode: 'create' | 'edit';
}

/** The wait before the customer sheet opens when the step's transition fires no end event. */
const SHEET_FALLBACK_MS = 1000;

/** The vehicles read for one customer; another customer's list is never shown. */
interface VehiclesRead {
    customerId: string;
    list: string[];
}

// SAP Fiori form cell styles (guide 13.2)
const makeStyles = (t: ThemeTokens) => ({
    container: {
        flex: 1,
        backgroundColor: t.background.base,
    },
    scrollView: {
        flex: 1,
    },
    scrollContent: {
        padding: space.lg,
        paddingBottom: space.huge,
    },
    formSection: {
        backgroundColor: t.surface.card,
        borderRadius: radius.card,
        padding: space.lg,
        marginBottom: space.lg,
        ...t.shadow[2],
    },
    formGroup: {
        marginBottom: space.lg,
    },
    formGroupLast: {
        marginBottom: 0,
    },
    label: {
        ...typography.footnote,
        color: t.text.secondary,
        marginBottom: space.xs,
    },
    required: {
        color: t.text.required,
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
    inputContainerPressed: {
        backgroundColor: t.surface.cardPressed,
    },
    inputContainerError: {
        borderColor: t.status.negative.border,
        borderWidth: 2,
    },
    lockHint: {
        ...typography.footnote,
        color: t.text.secondary,
        marginBottom: space.lg,
    },
    inputIcon: {
        marginRight: space.sm,
    },
    input: {
        ...typography.body,
        flex: 1,
        color: t.text.primary,
        padding: 0,
    },
    textArea: {
        minHeight: 88,
        textAlignVertical: 'top' as const,
        paddingVertical: space.sm,
    },
    valueText: {
        ...typography.body,
        flex: 1,
        color: t.text.primary,
    },
    placeholderText: {
        color: t.text.placeholder,
    },
    errorRow: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        gap: space.xs,
        marginTop: space.xs,
    },
    errorRowTop: {
        marginTop: 0,
        marginBottom: space.lg,
    },
    errorText: {
        ...typography.footnote,
        flex: 1,
        color: t.status.negative.text,
    },
    charCount: {
        ...typography.caption1,
        marginTop: space.xs,
        textAlign: 'right' as const,
        color: t.text.secondary,
    },
    noteLink: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        alignSelf: 'flex-start' as const,
        gap: space.xs,
        minHeight: touchTarget,
    },
    noteLinkPressed: {
        opacity: 0.7,
    },
    noteLinkText: {
        ...typography.callout,
        fontWeight: fontWeight.medium,
        color: t.brand.tint,
    },
    // The keyboard strip's chips (the same as the GRN form's item suggestions)
    chip: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        minHeight: touchTarget,
        minWidth: 44,
        paddingHorizontal: space.md,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: t.border.button,
        backgroundColor: t.surface.card,
    },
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
    stripNextPressed: {
        backgroundColor: t.brand.fillPressed,
    },
    stripNextText: {
        ...typography.callout,
        fontWeight: fontWeight.semibold,
        color: t.brand.onFill,
    },
    chipPressed: {
        backgroundColor: t.surface.cardPressed,
    },
    chipText: {
        ...typography.caption1,
        fontWeight: fontWeight.medium,
        color: t.text.primary,
    },
});

type Styles = ReturnType<typeof makeStyles>;

/** Field error per guide 13.2: footnote, status.negative.text, alert-circle icon. */
function FieldError({ message, styles, color, top }: { message?: string; styles: Styles; color: string; top?: boolean }) {
    if (!message) return null;
    return (
        <View style={[styles.errorRow, top && styles.errorRowTop]} accessibilityLiveRegion="polite">
            <Icon name="alert-circle" size={iconSize.sm} color={color} />
            <Text style={styles.errorText}>{message}</Text>
        </View>
    );
}

export function DispatchHeaderStep({ mode }: DispatchHeaderStepProps) {
    const styles = useThemedStyles(makeStyles);
    const t = useTokens();

    const { id } = useLocalSearchParams<{ id: string }>();

    // Use the consolidated dispatch form hook - the dispatch number check lives in the hook
    const {
        header,
        items,
        images,
        validationErrors,
        isGeneratingNumber,
        dispNoTyped,
        dateChosenByUser,
        numberReason,
        numberHint,
        isCreateMode,
        prefilledCustomerId = null,
        returnToCaller = false,
        isChanged: editChanged,
        invoicedNumber,
        updateHeaderField,
        updateHeaderFields,
        handleDispNoChange,
        clearFieldValidationError,
        addImageToForm,
        updateImageUploadProgress,
        updateImageUploadStatus,
        removeImageFromForm,
        navigateToStep,
        resetFormState,
    } = useDispatchForm({
        mode,
        dispatchIdParam: id,
    });

    // The header's number and date buttons: the number's dialog and the date picker
    const numberDate = useDispatchNumberDate({
        header,
        validationErrors,
        isCreateMode,
        isGeneratingNumber,
        invoicedNumber,
        numberHint,
        numberReason,
        updateHeaderField,
        handleDispNoChange,
    });

    // Local UI state
    const [showSupervisorBottomSheet, setShowSupervisorBottomSheet] = useState(false);
    // A dispatch that has a note shows the field from the start; "Add a note" shows it with the cursor in it.
    const [showNote, setShowNote] = useState(!isCreateMode || !!header.note);
    const [noteOpenedByTap, setNoteOpenedByTap] = useState(false);
    // The number dialog: open from the start when a refused number sent the person back here (it shows the error).
    // The customer's recent vehicles for the keyboard strip; a failed read shows no strip (typing still works).
    const [vehiclesRead, setVehiclesRead] = useState<VehiclesRead | null>(null);
    const [vehicleFocused, setVehicleFocused] = useState(false);

    const customerBottomSheetRef = useRef<CustomerSearchBottomSheetRef>(null);
    const vehicleInputRef = useRef<TextInputRef>(null);
    const stripSlotRef = useRef<KeyboardStripSlotHandle>(null);
    const scrollRef = useRevealScrollRef<KeyboardAwareScrollView>();
    const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    // The first thing to choose opens by itself in a new dispatch (not one made from an order, which has its customer).
    // It opens when the step has arrived (the stack's 'transitionEnd'), once; a single fallback covers a screen that
    // fires no such event (the step was already in place). The sheet's search field takes the cursor only once the sheet
    // is open, so the keyboard never comes up over an empty step.
    const navigation = useNavigation<{ addListener: (type: 'transitionEnd', listener: (event: { data?: { closing?: boolean } }) => void) => () => void }>();
    // Decided once, when the step first renders; a customer chosen later does not close or reopen the sheet.
    const [opensCustomerSheet] = useState(() => isCreateMode && !header.customer_id);
    const customerSheetOpened = useRef(false);
    useEffect(() => {
        if (!opensCustomerSheet) return;
        const openOnce = () => {
            if (customerSheetOpened.current) return;
            customerSheetOpened.current = true;
            customerBottomSheetRef.current?.open();
        };
        const unsubscribe = navigation.addListener('transitionEnd', (event) => {
            if (!event.data?.closing) openOnce();
        });
        const fallback = setTimeout(openOnce, SHEET_FALLBACK_MS);
        return () => {
            unsubscribe();
            clearTimeout(fallback);
        };
    }, [opensCustomerSheet, navigation]);
    useEffect(
        () => () => {
            if (focusTimer.current) clearTimeout(focusTimer.current);
        },
        []
    );

    // The recent vehicles of the customer (a backend without the list gives the one suggestion of today).
    const customerId = header.customer_id;
    useEffect(() => {
        if (!customerId) return undefined;
        let current = true;
        getRecentVehicles(customerId)
            .then((list) => {
                if (current) setVehiclesRead({ customerId, list });
            })
            .catch(() => {
                if (current) setVehiclesRead({ customerId, list: [] });
            });
        return () => {
            current = false;
        };
    }, [customerId]);
    const vehicles = vehiclesRead?.customerId === customerId ? vehiclesRead.list.filter(isVehicleChip) : [];

    // What the person has typed or chosen on a new dispatch, in any field. The number counts once the person typed in
    // the box (an offered number left alone does not), the date once the person picked one (today, put there by the
    // form, does not), the supervisor once it is not the signed-in user the form filled in. Lines or photos count too.
    const { userProfile } = useAppSelector((state) => state.auth);
    const supervisorChanged = !!header.supervisor_id && header.supervisor_id !== userProfile?.id;
    const customerEntered = !!header.customer_id && header.customer_id !== prefilledCustomerId;
    const hasEnteredData = !!(
        dispNoTyped || dateChosenByUser || customerEntered || header.registration || header.note || supervisorChanged || (items?.length ?? 0) > 0 || (images?.length ?? 0) > 0
    );

    // The X in the step header asks before it calls this, so there is no second question here.
    const handleCancel = () => {
        resetFormState();
        if (isCreateMode) {
            if (returnToCaller) {
                if (router.canGoBack()) {
                    router.back();
                } else {
                    router.replace('/(tabs)/dispatch');
                }
            } else {
                router.replace('/dispatch');
            }
        } else {
            router.back();
        }
    };

    // Why the date and number are locked (a dispatch on an invoice), shown at the top of the card.
    const lockedReason = numberDate.dateAndNumberLocked ? tr('dispatch.refusal.invoiced', { invoice: formatIdentifier(invoicedNumber ?? '—') }) : undefined;
    // Why the number is empty, when the facility's numbering offered no number (typed by hand, or the series is used up).
    const numberNote = isCreateMode && !isGeneratingNumber && !header.disp_no && !validationErrors.disp_no ? numberBoxNote('dispatch', numberReason) : null;

    const handleRegistrationChange = (text: string) => {
        // A vehicle number is an identifier: ૦-૯ typed on a Gujarati keypad become 0-9.
        const upperText = normalizeDigits(text).toUpperCase();
        updateHeaderField('registration', upperText);
    };

    const goNext = () => {
        void navigateToStep(DISPATCH_STEP_NUMBERS.ITEMS);
    };

    const handleCustomerSelect = (customer: { id: string; name: string; address?: string; city?: string; mobile?: string }) => {
        updateHeaderFields({
            customer_id: customer.id,
            customer_name: customer.name,
            customer_address: customer.address ?? '',
            customer_city: customer.city ?? '',
            customer_mobile: customer.mobile ?? '',
        });
        clearFieldValidationError('customer_id');
        // After a choice the cursor is in the vehicle field with the keyboard up, once the sheet has closed.
        if (focusTimer.current) clearTimeout(focusTimer.current);
        focusTimer.current = setTimeout(() => vehicleInputRef.current?.focus(), 400);
    };

    const handleSupervisorSelect = (supervisor: { id: string; name: string }) => {
        updateHeaderFields({
            supervisor_id: supervisor.id,
            supervisor_name: supervisor.name,
        });
        clearFieldValidationError('supervisor_id');
        setShowSupervisorBottomSheet(false);
    };

    const handleNoteChange = (text: string) => {
        updateHeaderField('note', text);
    };

    // A tap on a recent vehicle only fills the field; "Next" on the strip goes on.
    const chooseVehicle = (registration: string) => {
        updateHeaderField('registration', normalizeVehicle(registration));
    };

    // The keyboard strip while the vehicle field has the cursor: this customer's recent vehicles scroll to the left of a
    // primary "Next" fixed at its right end, shown when the vehicle holds a value and the other required fields are
    // filled; it does what the bottom bar's Next does. No recent vehicles: the strip is just "Next", or none.
    const showStripNext = header.registration.trim() !== '' && !!header.customer_id && !!header.supervisor_id;
    const stripHidesBar = vehicleFocused && showStripNext;
    const stripContent =
        vehicleFocused && (vehicles.length > 0 || showStripNext) ? (
            <KeyboardStrip
                caption={vehicles.length > 0 ? tr('dispatch.form.recentVehicles') : undefined}
                testID="dispatch-vehicle-strip"
                trailing={
                    showStripNext ? (
                        <Pressable
                            style={({ pressed }) => [styles.stripNext, pressed && styles.stripNextPressed]}
                            onPress={goNext}
                            accessibilityRole="button"
                            accessibilityLabel={tr('common.next')}
                            testID="dispatch-vehicle-strip-next"
                        >
                            <Text style={styles.stripNextText}>{tr('common.next')}</Text>
                            <Icon name="chevron-right" size={iconSize.md} color={t.brand.onFill} />
                        </Pressable>
                    ) : undefined
                }
            >
                {vehicles.map((registration) => (
                    <Pressable
                        key={registration}
                        style={({ pressed }) => [styles.chip, pressed && styles.chipPressed]}
                        onPress={() => chooseVehicle(registration)}
                        accessibilityRole="button"
                        accessibilityLabel={registration}
                    >
                        <Text style={styles.chipText} maxFontSizeMultiplier={1.6}>{registration}</Text>
                    </Pressable>
                ))}
            </KeyboardStrip>
        ) : null;
    useEffect(() => {
        stripSlotRef.current?.show(stripContent);
    });
    useEffect(() => () => {
        stripSlotRef.current?.show(null);
    }, []);

    // Handle step indicator press for navigation
    const handleStepIndicatorPress = async (stepNumber: number) => {
        if (stepNumber === DISPATCH_STEP_NUMBERS.INFO) return; // Already on this step
        await navigateToStep(stepNumber);
    };

    const showNumberError = !numberDate.numberDialogOpen && isCreateMode ? validationErrors.disp_no : undefined;

    return (
        <SheetScreen
            style={styles.container}
            overlays={
                <>
                    {/* Bottom Sheets */}
                    <CustomerSearchBottomSheet
                        ref={customerBottomSheetRef}
                        onSelect={handleCustomerSelect}
                        title={tr('dispatch.form.chooseCustomer')}
                        includeInactive
                    />

                    <SupervisorBottomSheet
                        isVisible={showSupervisorBottomSheet}
                        onClose={() => setShowSupervisorBottomSheet(false)}
                        onSelect={handleSupervisorSelect}
                        currentValue={
                            header.supervisor_id
                                ? { id: header.supervisor_id, name: header.supervisor_name }
                                : undefined
                        }
                    />

                    {/* The number's dialog and the date picker, opened by the header's two buttons */}
                    <DispatchNumberDateDialogs control={numberDate} />

                    {/* Drawn last, so it is over the bottom bar: the keyboard strip on the keyboard's top edge (STYLE_GUIDE 5.2).
                        When it hides WizardBottomBar (`stripHidesBar`), dock it in-flow and hand it `scrollRef` so the scroll view
                        shrinks above the strip + keyboard and keeps the focused Vehicle block revealed (WH-558). */}
                    <KeyboardStripSlot
                        ref={stripSlotRef}
                        docked={stripHidesBar}
                        scrollRef={stripHidesBar ? scrollRef : undefined}
                    />
                </>
            }
        >
            {/* Step Indicator with Cancel Pill; the number and the date are buttons under the title */}
            <DispatchStepIndicator
                steps={dispatchSteps()}
                currentStep={DISPATCH_STEP_NUMBERS.INFO}
                completedSteps={getDispatchCompletedSteps(DISPATCH_STEP_NUMBERS.INFO)}
                onCancel={handleCancel}
                cancelMessage={
                    isCreateMode
                        ? tr('dispatch.wizard.discardDetailsMessage')
                        : tr('dispatch.wizard.discardChangesMessage')
                }
                // New dispatch: the Android Back key asks the same question as the X once something was entered. An edited
                // one asks (X and Back) only when something was changed since it opened; with nothing changed Back goes back as before.
                backOnFirstStep={
                    isCreateMode
                        ? { hasData: hasEnteredData, exitRoute: '/(tabs)/dispatch', ...(returnToCaller ? { onExit: handleCancel } : {}) }
                        : { hasData: editChanged, enabled: editChanged, exitRoute: '/(tabs)/dispatch' }
                }
                {...numberDate.indicator}
                onStepPress={(stepNumber) => {
                    void handleStepIndicatorPress(stepNumber);
                }}
                isEditMode={!isCreateMode}
            />

            {/* Form Content */}
            <SwipeableFormStep
                onSwipeLeft={goNext}
                canSwipeLeft={true}
                canSwipeRight={false}
            >
                <KeyboardAwareScrollView
                    // eslint-disable-next-line react-hooks/refs -- useRevealScrollRef exposes revealHandlers on the ref object; .current is never read during render
                    ref={scrollRef}
                    // eslint-disable-next-line react-hooks/refs -- revealHandlers are event callbacks on the useRevealScrollRef object
                    {...scrollRef.revealHandlers}
                    style={styles.scrollView}
                    contentContainerStyle={styles.scrollContent}
                    keyboardShouldPersistTaps="handled"
                    keyboardDismissMode="none"
                    showsVerticalScrollIndicator={false}
                    enableOnAndroid={true}
                    // WizardBottomBar (or KeyboardStripSlot while `stripHidesBar` hides WizardBottomBar) keeps the
                    // focused field above itself (useRevealFocusedField): no automatic scroll, no keyboard room.
                    enableAutomaticScroll={false}
                >
                    {/* Form Section Card */}
                    <View style={styles.formSection}>
                        {/* What the header's number and date cannot say themselves: a locked dispatch, a refused date or number, an empty number's reason */}
                        {lockedReason ? (
                            <Text style={styles.lockHint} accessibilityLiveRegion="polite" testID="dispatch-header-invoiced-hint">
                                {lockedReason}
                            </Text>
                        ) : null}
                        <FieldError message={validationErrors.disp_date} styles={styles} color={t.status.negative.text} top />
                        <FieldError message={showNumberError} styles={styles} color={t.status.negative.text} top />
                        {numberNote ? (
                            <Text style={styles.lockHint} accessibilityLiveRegion="polite" testID="dispatch-header-number-note">
                                {numberNote}
                            </Text>
                        ) : null}

                        {/* Customer - before Registration so we can use customer-specific suggestions */}
                        <View style={styles.formGroup}>
                            <Text style={styles.label}>
                                {tr('common.customer')}<Text style={styles.required}> *</Text>
                            </Text>
                            <Pressable
                                style={({ pressed }) => [
                                    styles.inputContainer,
                                    pressed && styles.inputContainerPressed,
                                    validationErrors.customer_id && styles.inputContainerError,
                                ]}
                                onPress={() => customerBottomSheetRef.current?.open()}
                                accessibilityRole="button"
                                accessibilityLabel={header.customer_name ? tr('dispatch.form.customerLabel', { name: header.customer_name }) : tr('dispatch.form.chooseCustomer')}
                            >
                                <Text
                                    style={[styles.valueText, !header.customer_name && styles.placeholderText]}
                                    numberOfLines={1}
                                >
                                    {header.customer_name || tr('dispatch.form.chooseCustomer')}
                                </Text>
                                <Icon name="magnify" size={iconSize.md} color={t.icon.secondary} />
                            </Pressable>
                            <FieldError message={validationErrors.customer_id} styles={styles} color={t.status.negative.text} />
                        </View>

                        {/* Vehicle Registration. The group ends at its error: the block the wizard bar keeps above itself. */}
                        <View style={styles.formGroup} nativeID={FIELD_BLOCK_ID}>
                            <Text style={styles.label}>
                                {tr('dispatch.form.vehicleRegistration')}<Text style={styles.required}> *</Text>
                            </Text>
                            <View style={[styles.inputContainer, validationErrors.registration && styles.inputContainerError]}>
                                <Icon name="car" size={iconSize.md} color={t.icon.secondary} style={styles.inputIcon} />
                                <TextInput
                                    ref={vehicleInputRef}
                                    style={styles.input}
                                    accessibilityLabel={tr('dispatch.form.vehicleRegistration')}
                                    value={header.registration}
                                    onChangeText={handleRegistrationChange}
                                    placeholder={tr('dispatch.form.vehicleExample', { example: 'GJ01AB1234' })}
                                    placeholderTextColor={t.text.placeholder}
                                    autoCapitalize="characters"
                                    autoCorrect={false}
                                    maxLength={20}
                                    // The keyboard's key goes on to step 2 when the step is complete (otherwise it shows the errors as Next does).
                                    returnKeyType="next"
                                    submitBehavior="submit"
                                    onSubmitEditing={goNext}
                                    onFocus={() => setVehicleFocused(true)}
                                    onBlur={() => {
                                        setVehicleFocused(false);
                                        const clean = normalizeVehicle(header.registration);
                                        if (clean !== header.registration) updateHeaderField('registration', clean);
                                    }}
                                />
                            </View>
                            <FieldError message={validationErrors.registration} styles={styles} color={t.status.negative.text} />
                        </View>

                        {/* Supervisor */}
                        <View style={styles.formGroup}>
                            <Text style={styles.label}>
                                {tr('dispatch.form.supervisor')}<Text style={styles.required}> *</Text>
                            </Text>
                            <Pressable
                                style={({ pressed }) => [
                                    styles.inputContainer,
                                    pressed && styles.inputContainerPressed,
                                    validationErrors.supervisor_id && styles.inputContainerError,
                                ]}
                                onPress={() => setShowSupervisorBottomSheet(true)}
                                accessibilityRole="button"
                                accessibilityLabel={header.supervisor_name ? tr('dispatch.form.supervisorLabel', { name: header.supervisor_name }) : tr('dispatch.form.chooseSupervisor')}
                            >
                                <Text
                                    style={[styles.valueText, !header.supervisor_name && styles.placeholderText]}
                                    numberOfLines={1}
                                >
                                    {header.supervisor_name || tr('dispatch.form.chooseSupervisor')}
                                </Text>
                                <Icon name="magnify" size={iconSize.md} color={t.icon.secondary} />
                            </Pressable>
                            <FieldError message={validationErrors.supervisor_id} styles={styles} color={t.status.negative.text} />
                        </View>

                        {/* Photos (new dispatch): moved here from the Review step */}
                        {isCreateMode ? (
                            <View style={styles.formGroup}>
                                <DispatchPhotosSection
                                    images={images}
                                    addImageToForm={addImageToForm}
                                    updateImageUploadProgress={updateImageUploadProgress}
                                    updateImageUploadStatus={updateImageUploadStatus}
                                    removeImageFromForm={removeImageFromForm}
                                />
                            </View>
                        ) : null}

                        {/* "Add a note" shows the Notes field with the cursor in it. The group ends at its count: the block the wizard bar keeps above itself. */}
                        {showNote ? (
                            <View style={[styles.formGroup, styles.formGroupLast]} nativeID={FIELD_BLOCK_ID}>
                                <Text style={styles.label}>{tr('common.notes')}</Text>
                                <View style={styles.inputContainer}>
                                    <Icon name="note-text-outline" size={iconSize.md} color={t.icon.secondary} style={styles.inputIcon} />
                                    <TextInput
                                        style={[styles.input, styles.textArea]}
                                        accessibilityLabel={tr('common.notes')}
                                        value={header.note}
                                        onChangeText={handleNoteChange}
                                        placeholder={tr('dispatch.form.notesPlaceholder')}
                                        placeholderTextColor={t.text.placeholder}
                                        multiline
                                        maxLength={250}
                                        autoFocus={noteOpenedByTap}
                                    />
                                </View>
                                {header.note.length > 0 && (
                                    <Text style={styles.charCount}>{localizeDigits(`${header.note.length}/250`)}</Text>
                                )}
                            </View>
                        ) : (
                            <Pressable
                                style={({ pressed }) => [styles.noteLink, pressed && styles.noteLinkPressed]}
                                onPress={() => {
                                    setNoteOpenedByTap(true);
                                    setShowNote(true);
                                }}
                                accessibilityRole="button"
                                accessibilityLabel={tr('dispatch.form.addNote')}
                            >
                                <Icon name="plus" size={iconSize.md} color={t.brand.tint} />
                                <Text style={styles.noteLinkText}>{tr('dispatch.form.addNote')}</Text>
                            </Pressable>
                        )}
                    </View>
                </KeyboardAwareScrollView>
            </SwipeableFormStep>

            {/* Same bottom bar as every wizard step (guide §14.3); Next validates like the swipe. Hidden while the strip shows its own "Next": one Next at a time for a screen reader. */}
            {stripHidesBar ? null : (
                <WizardBottomBar
                    currentStep={1}
                    totalSteps={DISPATCH_STEP_COUNT}
                    // eslint-disable-next-line react-hooks/refs -- WizardBottomBar reads scrollRef only inside effects and callbacks
                    scrollRef={scrollRef}
                    onNext={goNext}
                />
            )}
        </SheetScreen>
    );
}

export default DispatchHeaderStep;
