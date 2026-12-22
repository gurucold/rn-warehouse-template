/**
 * "Check the GRN" (WH-706, design 2.4 to 2.8): what was read from a photographed register page, beside its photo, on one screen.
 * Nothing is saved until "Create GRN", which saves as the Review step does. Every refusal is shown here, at the row it is about.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ScrollView, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ConfirmInputDialog } from '@/components/ConfirmInputDialog';
import { CustomerSearchBottomSheet, type CustomerSearchBottomSheetRef } from '@/components/CustomerSearchBottomSheet';
import { SheetScreen } from '@/components/common/sheetBehind';
import { InlineValidation } from '@/components/fiori/InlineValidation';
import { ReviewCard, useReviewSections } from '@/components/review/ReviewSections';
import { FormSaveBar } from '@/components/ui/FormSaveBar';
import { offerCustomerAdd, type CustomerAddRequest } from '@/features/customer/addCustomerHandoff';
import { GrnSaveDialogs } from '@/features/grn/components/GrnSaveDialogs';
import { LostAnswerNotice } from '@/features/grn/components/LostAnswerNotice';
import { SupervisorBottomSheet } from '@/features/grn/components/SupervisorBottomSheet';
import { useGrnFormRates } from '@/features/grn/hooks/useGrnFormRates';
import { GrnNumberDateDialogs, useGrnNumberDate } from '@/features/grn/hooks/useGrnNumberDate';
import { useGrnSave } from '@/features/grn/hooks/useGrnSave';
import { missingCount } from '@/features/grn/rates/grnRateModel';
import { GrnRateSheet } from '@/features/grn/rates/GrnRateSheet';
import type { RefusedGrnField } from '@/features/grn/utils/grnSaveTexts';
import { useBackHandler } from '@/hooks/useBackHandler';
import { useGRNForm } from '@/hooks/useGRNForm';
import { useThemedStyles } from '@/hooks/useTheme';
import { normalizeDigits, t as tr } from '@/i18n';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import {
  removeItem,
  saveScannedLine,
  selectGRNFormChanged,
  selectGRNTakenNumberError,
  setScannedHeadingItem,
  type GRNHeaderData,
  type GRNItemData,
} from '@/store/slices/grnFormSlice';
import { space, typography, type ThemeTokens } from '@/theme/tokens';
import { askAlert } from '@/utils/alert';
import { normalizeVehicle } from '@/utils/vehicleNumber';
import { checkScannedHeader, checkScannedLine, hasErrors, type HeaderErrors, type LineErrors } from './checkScannedGrn';
import { PageStrip } from './components/PageStrip';
import { ScanDetails } from './components/ScanDetails';
import { ScanFormHeader } from './components/ScanFormHeader';
import { ScanItemForm } from './components/ScanItemForm';
import { ScanItemPicker } from './components/ScanItemPicker';
import { ScanItems } from './components/ScanItems';
import { ScanPhotos } from './components/ScanPhotos';
import { ScanRates } from './components/ScanRates';
import { useRowPlaces } from './components/useRowPlaces';
import { emptyScannedLine, partsOf } from './lineDraft';
import { itemFields, type GRNScan, type ScanChoice, type ScanHeaderKey } from './scanState';

export interface CheckGrnScreenProps {
  /** Null once the GRN was saved: the save empties the form while its dialogs still stand over this screen. */
  scan: GRNScan | null;
  /** The page as it was photographed: it stays beside the values until the screen is left. */
  photoUri: string;
  /** Opens the camera for a new photo of this page. */
  onRetake: () => void;
  /** The GRN is given up: the form and the photo go. */
  onLeave: () => void;
  /** The GRN was saved: the camera for the next page. */
  onScanNext: () => void;
}

const HEADER_KEYS: readonly ScanHeaderKey[] = ['number', 'date', 'customer', 'sender', 'registration', 'supervisor', 'note'];
const REFUSED_VALUE: Record<RefusedGrnField, keyof GRNHeaderData> = { number: 'gr_no', date: 'date', sender: 'sender_id', supervisor: 'supervisor_id' };
const TEXT_MAX = { registration: 20, note: 280 } as const;
type TextKey = keyof typeof TEXT_MAX;

export function CheckGrnScreen({ scan, photoUri, onRetake, onLeave, onScanNext }: CheckGrnScreenProps) {
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const dispatch = useAppDispatch();
  const form = useGRNForm({ mode: 'create' });
  const { header, items, tempGrnId, updateHeaderField, updateHeaderFields } = form;

  const { scrollRef, contentRef, setRow, focusRow, scrollToRow } = useRowPlaces<string>();
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(tr('grn.pagePhoto.checkTitle'));
    AccessibilityInfo.announceForAccessibilityWithOptions(tr('grn.pagePhoto.compare'), { queue: true });
    focusRow('number');
  }, [focusRow]);

  // ---- What is missing or refused: known from "Create GRN" on, and gone once the value is another one ----
  const [checked, setChecked] = useState(false);
  const [refused, setRefused] = useState<{ field: RefusedGrnField; message: string; value: unknown } | null>(null);
  const takenNumberError = useAppSelector(selectGRNTakenNumberError);
  const headerErrors = useMemo<HeaderErrors>(() => {
    const errors = checked ? checkScannedHeader(header) : {};
    if (refused) {
      const { field, message, value } = refused;
      if (header[REFUSED_VALUE[field]] === value) errors[field] = message;
    }
    if (takenNumberError) errors.number = takenNumberError;
    return errors;
  }, [checked, header, refused, takenNumberError]);
  const lineErrors = useMemo<Record<string, LineErrors>>(
    () => (checked ? Object.fromEntries(items.map(item => [item.grn_trl_id, checkScannedLine(item)])) : {}),
    [checked, items]
  );
  const noItems = tr('grn.validation.itemsMin');

  // ---- Rates and photos: today's sections, one open at a time ----
  const { open: openSection, toggle, show } = useReviewSections<'photos' | 'rates'>(null);
  const ratesPending = useRef(false);
  const showRates = () => {
    if (openSection === 'rates') {
      scrollToRow('rates');
      return;
    }
    ratesPending.current = true;
    show('rates');
  };
  // A line whose item is not known yet has no rate to look for.
  const pricedItems = useMemo(() => items.filter(item => item.item_table_id !== ''), [items]);
  const rates = useGrnFormRates({ header, items: pricedItems, isCreateMode: true, showRates });
  const { canSetRates, stored, noRateNames, pricedRows, rateCtx } = rates;
  const ratesOpened = useRef(false);
  const ratesKnown = canSetRates && stored.status === 'ready';
  const rateMissing = ratesKnown && missingCount(pricedRows) > 0;
  useEffect(() => {
    // Once, as soon as the rates are known; opened or closed after that by the person. The screen does not scroll to it.
    if (!ratesKnown || ratesOpened.current) return;
    ratesOpened.current = true;
    if (rateMissing) show('rates');
  }, [ratesKnown, rateMissing, show]);

  // ---- The save ----
  const numberDate = useGrnNumberDate({ form: { ...form, validationErrors: headerErrors.number ? { gr_no: headerErrors.number } : {} }, id: undefined });
  const goTo = (row: string, message: string) => {
    scrollToRow(row);
    focusRow(row);
    AccessibilityInfo.announceForAccessibility(message);
  };
  const save = useGrnSave({
    form,
    rates,
    validate: () => {
      setChecked(true);
      const found = checkScannedHeader(header);
      const detail = HEADER_KEYS.find(key => found[key] !== undefined);
      const line = items.find(item => hasErrors(checkScannedLine(item)));
      if (detail !== undefined) goTo(detail, found[detail] ?? '');
      else if (items.length === 0) goTo('items', noItems);
      else if (line !== undefined) goTo(line.grn_trl_id, Object.values(checkScannedLine(line))[0] ?? '');
      else return Promise.resolve(true);
      return Promise.resolve(false);
    },
    showFieldRefusal: (field, message) => {
      setRefused({ field, message, value: header[REFUSED_VALUE[field]] });
      const askNumber = field === 'number' ? numberDate.idLine.onNumberPress : undefined;
      if (!askNumber) {
        goTo(field, message);
        return;
      }
      // The one time the number's dialog opens by itself here: the server did not take the number.
      scrollToRow(field);
      askNumber();
    },
  });
  const locked = save.isSubmitting || save.isRetryingPhotos;
  const create = async () => {
    if (locked || save.showCreatedAgain()) return;
    if (await save.checkBeforeSave()) save.setShowConfirmDialog(true);
  };

  // ---- Leaving, and a new photo of this page ----
  const changed = useAppSelector(selectGRNFormChanged);
  const askDiscard = () =>
    askAlert(
      tr('grn.form.discardTitle'),
      tr('grn.review.discardCreateMessage', { count: items.length }),
      [
        { text: tr('common.keepEditing'), style: 'cancel', value: false },
        { text: tr('grn.form.discardGrn'), style: 'destructive', value: true },
      ],
      false
    );
  const askLeaveUnanswered = () =>
    askAlert(
      tr('grn.form.discardTitle'),
      tr('errors.lostAnswer.leaveWarning'),
      [
        { text: tr('orders.catalog.keepWaiting'), style: 'cancel', value: false },
        { text: tr('orders.catalog.leaveAnyway'), style: 'destructive', value: true },
      ],
      false
    );
  const leave = async () => {
    // Saved already: there is nothing to discard.
    if (scan === null && !locked) {
      onLeave();
      return;
    }
    // During a save nothing leaves; while its lost answer is being looked for the person may, after a warning.
    if (locked && !save.lostChecking) return;
    if (!(await (save.lostChecking ? askLeaveUnanswered() : askDiscard()))) return;
    save.abortLostCheck();
    onLeave();
  };
  const retake = async () => {
    if (locked || (changed && !(await askDiscard()))) return;
    onRetake();
  };
  useBackHandler({
    onBackPress: () => {
      void leave();
      return true;
    },
  });

  // ---- Changing a detail ----
  const customerSheet = useRef<CustomerSearchBottomSheetRef>(null);
  const senderSheet = useRef<CustomerSearchBottomSheetRef>(null);
  const [choosingSupervisor, setChoosingSupervisor] = useState(false);
  const [text, setText] = useState<{ key: TextKey; value: string } | null>(null);
  const setName = (key: 'customer' | 'sender' | 'supervisor', { id, name }: { id: string; name: string }) => {
    updateHeaderFields({ [`${key}_id`]: id, [`${key}_name`]: name });
    focusRow(key);
  };
  const openDetail = (key: ScanHeaderKey) => {
    switch (key) {
      case 'number':
        numberDate.idLine.onNumberPress?.();
        return;
      case 'date':
        numberDate.openDatePicker();
        return;
      case 'customer':
        customerSheet.current?.open();
        return;
      case 'sender':
        senderSheet.current?.open();
        return;
      case 'supervisor':
        setChoosingSupervisor(true);
        return;
      case 'registration':
      case 'note':
        setText({ key, value: header[key] });
        return;
    }
  };
  const chooseName = (key: ScanHeaderKey, choice: ScanChoice) => {
    if (key === 'customer' || key === 'sender' || key === 'supervisor') setName(key, choice);
  };
  const closeText = () => {
    if (text) focusRow(text.key);
    setText(null);
  };
  const saveText = () => {
    if (text) updateHeaderField(text.key, text.key === 'registration' ? normalizeVehicle(text.value) : text.value);
    closeText();
  };

  // The number's and the date's dialogs are today's own: the focus comes back when one of them has closed.
  const openDialog: ScanHeaderKey | null = numberDate.numberDialogOpen ? 'number' : numberDate.dialogs.showDatePicker ? 'date' : null;
  const lastDialog = useRef<ScanHeaderKey | null>(null);
  useEffect(() => {
    if (openDialog === null && lastDialog.current !== null) focusRow(lastDialog.current);
    lastDialog.current = openDialog;
  }, [openDialog, focusRow]);

  // "Add new customer" opens its form over this screen; back here the new customer is taken, as on step 1.
  const adding = useRef<{ request: CustomerAddRequest; from: 'customer' | 'sender' } | null>(null);
  const addCustomer = (from: 'customer' | 'sender', search: string) => {
    adding.current = { request: offerCustomerAdd(search), from };
    router.push('/customer-form');
  };
  useFocusEffect(
    useCallback(() => {
      const waiting = adding.current;
      if (!waiting) return;
      adding.current = null;
      const sheet = waiting.from === 'sender' ? senderSheet.current : customerSheet.current;
      if (waiting.request.added) sheet?.pick(waiting.request.added);
      else sheet?.open(waiting.request.search);
    }, [])
  );

  // ---- Changing a line ----
  const [editing, setEditing] = useState<{ line: GRNItemData; position: number; added: boolean } | null>(null);
  const [choosingHeading, setChoosingHeading] = useState(false);
  const openLine = (lineId: string) => {
    const index = items.findIndex(item => item.grn_trl_id === lineId);
    if (index !== -1) setEditing({ line: items[index], position: index + 1, added: false });
  };
  const closeLine = () => {
    if (editing) focusRow(editing.line.grn_trl_id);
    setEditing(null);
  };
  const changeHeading = (choice: ScanChoice['item']) => {
    if (choice) dispatch(setScannedHeadingItem(choice));
    setChoosingHeading(false);
  };

  return (
    <SheetScreen
      style={styles.screen}
      testID="check-grn"
      overlays={
        <>
          <CustomerSearchBottomSheet
            ref={customerSheet}
            title={tr('grn.pickers.customerTitle')}
            onSelect={customer => setName('customer', customer)}
            onAddNew={search => addCustomer('customer', search)}
          />
          <CustomerSearchBottomSheet
            ref={senderSheet}
            title={tr('grn.pickers.senderTitle')}
            onSelect={customer => setName('sender', customer)}
            onAddNew={search => addCustomer('sender', search)}
          />
          <SupervisorBottomSheet
            isVisible={choosingSupervisor}
            onClose={() => setChoosingSupervisor(false)}
            onSelect={supervisor => {
              setName('supervisor', supervisor);
              setChoosingSupervisor(false);
            }}
            currentValue={header.supervisor_id && header.supervisor_name ? { id: header.supervisor_id, name: header.supervisor_name } : undefined}
          />
        </>
      }
    >
      <ScanFormHeader title={tr('grn.pagePhoto.checkTitle')} onClose={() => void leave()} closeDisabled={locked && !save.lostChecking} topInset={insets.top} testID="check-grn-close" />
      {save.lostChecking ? <LostAnswerNotice message={tr('errors.lostAnswer.checking')} /> : null}
      <CheckedPage photoUri={photoUri} onRetake={() => void retake()} locked={locked || scan === null} />

      {scan === null ? <View style={styles.scroll} /> : (
        <ScrollView ref={scrollRef} style={styles.scroll} showsVerticalScrollIndicator={false}>
          <View ref={contentRef} style={styles.content} collapsable={false}>
            <Text style={styles.compare}>{tr('grn.pagePhoto.compare')}</Text>
            <ScanDetails
              header={header}
              notes={scan.notes}
              errors={headerErrors}
              locked={locked}
              onOpen={openDetail}
              onChoose={chooseName}
              onPricingMode={mode => updateHeaderField('pricing_mode', mode)}
              onLien={on => updateHeaderField('leon', on)}
              setRow={setRow}
            />
            <ScanItems
              items={items}
              scan={scan}
              errors={lineErrors}
              emptyError={checked ? noItems : undefined}
              locked={locked}
              onOpen={openLine}
              onAdd={() => setEditing({ line: emptyScannedLine(), position: items.length + 1, added: true })}
              onChooseItem={(line, choice) => {
                if (choice.item) dispatch(saveScannedLine({ line: { ...line, ...itemFields(choice.item) }, parts: partsOf(scan.lines[line.grn_trl_id]) }));
                focusRow(line.grn_trl_id);
              }}
              onOpenHeading={() => setChoosingHeading(true)}
              onChooseHeading={choice => changeHeading(choice.item)}
              setRow={setRow}
            />
            <ReviewCard testID="scan-more">
              <ScanPhotos photos={header.gr_images} tempGrnId={tempGrnId} open={openSection === 'photos'} onToggle={() => toggle('photos')} locked={locked} />
              {canSetRates ? (
                <View
                  ref={node => setRow('rates', node)}
                  collapsable={false}
                  onLayout={() => {
                    if (!ratesPending.current) return;
                    ratesPending.current = false;
                    scrollToRow('rates');
                  }}
                >
                  <ScanRates rates={rates} open={openSection === 'rates'} onToggle={() => toggle('rates')} locked={locked} />
                </View>
              ) : null}
            </ReviewCard>
            {!canSetRates && noRateNames && noRateNames.length > 0 ? (
              <InlineValidation variant="warning" message={tr('grn.review.noRateYet', { items: noRateNames.join(', ') })} testID="scan-no-rate" />
            ) : null}
          </View>
        </ScrollView>
      )}

      <FormSaveBar
        label={tr('grn.review.createGrn')}
        onPress={() => void create()}
        loading={locked}
        disabled={locked}
        loadingText={save.isRetryingPhotos ? tr('grn.review.uploadingPhotos') : tr('grn.review.creating')}
        buttonTestID="check-grn-create"
      />

      <GrnNumberDateDialogs control={numberDate} />
      <ConfirmInputDialog
        visible={text !== null}
        title={text?.key === 'note' ? tr('common.notes') : tr('grn.header.vehicleRegistration')}
        message=""
        confirmText={tr('common.done')}
        onConfirm={saveText}
        onCancel={closeText}
        field={
          text
            ? {
                value: text.value,
                onChangeText: value => setText({ key: text.key, value: text.key === 'registration' ? normalizeDigits(value).toUpperCase() : value }),
                accessibilityLabel: text.key === 'note' ? tr('common.notes') : tr('grn.header.vehicleRegistration'),
                multiline: text.key === 'note',
                maxLength: TEXT_MAX[text.key],
                testID: `scan-text-${text.key}`,
              }
            : undefined
        }
      />
      {editing ? (
        <ScanItemForm
          key={editing.line.grn_trl_id}
          line={editing.line}
          scan={editing.added ? undefined : scan?.lines[editing.line.grn_trl_id]}
          position={editing.position}
          photoUri={photoUri}
          tempGrnId={tempGrnId}
          checked={checked && !editing.added}
          onClose={closeLine}
          onDone={(line, parts) => {
            dispatch(saveScannedLine({ line, parts }));
            closeLine();
          }}
          onRemove={
            editing.added
              ? undefined
              : () => {
                  dispatch(removeItem(editing.line.grn_trl_id));
                  setEditing(null);
                }
          }
        />
      ) : null}
      <ScanItemPicker visible={choosingHeading} onClose={() => setChoosingHeading(false)} onPick={changeHeading} />
      {canSetRates ? (
        <GrnRateSheet
          visible={rates.sheetRow !== null}
          onClose={() => rates.setSheetRow(null)}
          row={rates.sheetRow}
          input={rates.preloadInput}
          customerName={header.customer_name || tr('common.unknown')}
          priceTypeText={rateCtx.priceType === 'one_time' ? tr('grn.header.oneTime') : tr('grn.header.monthly')}
          grnNumber={header.gr_no || undefined}
          onSave={entry => {
            if (!locked) rates.saveRateEntry(entry);
          }}
        />
      ) : null}
      <GrnSaveDialogs save={save} form={form} confirmText={tr('grn.review.createGrn')} onConfirm={() => void save.confirmCreate()} onScanNext={onScanNext} />
    </SheetScreen>
  );
}

/** The page above the values. Its folding draws nothing but itself. */
function CheckedPage({ photoUri, onRetake, locked }: { photoUri: string; onRetake: () => void; locked: boolean }) {
  const [folded, setFolded] = useState(false);
  return <PageStrip photoUri={photoUri} folded={folded} onFold={setFolded} onRetake={onRetake} locked={locked} />;
}

const makeStyles = (t: ThemeTokens) => ({
  screen: { flex: 1, backgroundColor: t.background.base },
  scroll: { flex: 1 },
  content: { padding: space.lg, paddingBottom: space.xxl, gap: space.md },
  compare: { ...typography.subhead, color: t.text.secondary },
});
