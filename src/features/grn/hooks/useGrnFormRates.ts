/**
 * The Rates section of a GRN being saved: which items have a rate, what the person set for this GRN, and `p_rates`. Shared by
 * the Review step and the check screen of a photographed page (WH-706).
 */
import { useEffect, useMemo, useState } from 'react';
import { canOpenScreen } from '@/config/roles';
import {
  buildRates,
  contextKey,
  dropOtherPriceType,
  groupRows,
  priceRows,
  priceTypeOf,
  removeSavedFor,
  restoreRemovedFor,
  withEntry,
  withoutEntryFor,
  type PricedRow,
  type SheetEntry,
} from '@/features/grn/rates/grnRateModel';
import { rateRefusalText } from '@/features/grn/rates/rateErrors';
import { useGrnRates } from '@/features/grn/rates/useGrnRates';
import { useStandardRate } from '@/features/item-pricing/useStandardRate';
import { ratesNotOnPhone } from '@/features/unsent/queuedGrnSave';
import { t as tr } from '@/i18n';
import { getItemsWithoutRate } from '@/services/item-pricing-service';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import {
  selectGRNRateChanges,
  selectGRNRates,
  selectGRNRatesChanged,
  selectGRNRemovedRates,
  setGrnRates,
  setRateChanges,
  setRemovedGrnRates,
  type GRNHeaderData,
  type GRNItemData,
} from '@/store/slices/grnFormSlice';
import { askAlert, showAlert } from '@/utils/alert';
import { toCalendarDay } from '@/utils/formatters';
import { showToast } from '@/utils/toast';

export interface GrnFormRatesOptions {
  header: GRNHeaderData;
  items: GRNItemData[];
  isCreateMode: boolean;
  /** Edit only: the GRN's id, for the check of items without a rate. */
  grnId?: string | null;
  /** A new GRN still waiting on this phone, or a held one, is being changed. */
  editingUnsent?: boolean;
  /** The GRN is on an invoice: its rates are shown, sent back as they are, and cannot be set here. */
  invoiced?: boolean;
  /** Opens the screen's Rates block and brings it into view. */
  showRates: () => void;
}

export type GrnFormRates = ReturnType<typeof useGrnFormRates>;

export function useGrnFormRates({ header, items, isCreateMode, grnId = null, editingUnsent = false, invoiced = false, showRates }: GrnFormRatesOptions) {
  const dispatch = useAppDispatch();
  // Rates saved with the GRN: the set for this GRN only, and changes of the item's rate (backend migration 86).
  const grnRates = useAppSelector(selectGRNRates);
  const rateChanges = useAppSelector(selectGRNRateChanges);
  const removedRates = useAppSelector(selectGRNRemovedRates);
  const ratesChanged = useAppSelector(selectGRNRatesChanged);
  // Only administrators and supervisors set rates on a GRN (owner, 2026-10-16; the server refuses p_rates from
  // staff from backend migration 90). For anyone else the step has no Rates block, nothing is read for it,
  // no rate is checked and `p_rates` is left out of the save.
  const role = useAppSelector((s) => s.auth?.userProfile?.role);
  const canSetRates = canOpenScreen(role, 'itemPricing');
  const [sheetRow, setSheetRow] = useState<PricedRow | null>(null);
  const rateCtx = useMemo(
    () => ({ customerId: header.customer_id || null, day: toCalendarDay(header.date || new Date()), priceType: priceTypeOf(header.pricing_mode) }),
    [header.customer_id, header.date, header.pricing_mode],
  );
  const ctxKey = contextKey(rateCtx);
  const rateRowList = useMemo(() => groupRows(items), [items]);
  const stored = useGrnRates(canSetRates ? rateRowList.map((r) => r.item_id) : [], ctxKey);
  const standard = useStandardRate(canSetRates);
  // Offline with no rates on the phone: the section says they are checked at send, and Save is not stopped (WH-161, PQ1).
  // A new GRN only (also while it waits on this phone): an offline edit is saved as field changes, which carry no rates (WH-303).
  const ratesOffline = (isCreateMode || editingUnsent) && ratesNotOnPhone(canSetRates, stored.status);
  // Staff cannot read rates, so the server says which items have none for this customer and day (migration 133). Null:
  // not asked, or an older server; the notice after the save then tells them (noteItemsWithoutRate).
  const [noRateNames, setNoRateNames] = useState<string[] | null>(null);
  // An invoiced GRN is not asked: the save's own rate check skips it, so a strip would mislead.
  // The key holds every value the effect below reads, so it asks again when one of them changes and not on every render.
  const noRateItemKey = canSetRates || invoiced || editingUnsent ? '' : JSON.stringify([rateCtx.customerId, rateCtx.day, rateCtx.priceType, rateRowList.map((r) => [r.item_id, r.weight, r.item_name]), isCreateMode ? null : grnId]);
  useEffect(() => {
    const customerId = rateCtx.customerId;
    if (canSetRates || invoiced || editingUnsent || !customerId || rateRowList.length === 0) return;
    let current = true;
    const lines = rateRowList.map((r) => ({ itemId: r.item_id, weight: r.weight }));
    void (async () => {
      let missing: string[] | null = null;
      try {
        missing = await getItemsWithoutRate(customerId, lines, rateCtx.day, rateCtx.priceType, isCreateMode ? null : grnId);
      } catch {
        missing = null;
      }
      if (!current) return;
      setNoRateNames(missing === null ? null : [...new Set(rateRowList.filter((r) => missing.includes(r.item_id)).map((r) => r.item_name))]);
    })();
    return () => {
      current = false;
      // The answer for the earlier items, customer or day no longer stands; a save before the new one arrives falls back to the notice after the save.
      setNoRateNames(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- noRateItemKey holds every value read here; the objects themselves would ask the server again on each new array
  }, [noRateItemKey]);
  const pricedRows = useMemo(
    () => priceRows(rateRowList, { rates: stored.rates, ctx: rateCtx, grnRates, changes: rateChanges }),
    [rateRowList, stored.rates, rateCtx, grnRates, rateChanges],
  );
  const preloadInput = useMemo(
    () => ({ rates: stored.rates, ctx: rateCtx, standard: standard.rate?.tiers ?? null }),
    [stored.rates, rateCtx, standard.rate],
  );
  // The price type changed in the GRN's details: what was set for the other type goes (the server drops the
  // stored ones of the other type on its own), and the person is told once.
  useEffect(() => {
    if (!canSetRates || invoiced) return;
    const next = dropOtherPriceType({ grnRates, changes: rateChanges }, rateCtx.priceType);
    if (!next.removed) return;
    dispatch(setGrnRates(next.grnRates));
    dispatch(setRateChanges(next.changes));
    showToast(tr('grn.review.ratesOtherTypeRemoved'));
  }, [rateCtx.priceType, grnRates, rateChanges, invoiced, canSetRates, dispatch]);
  const saveRateEntry = (entry: SheetEntry) => {
    if (!sheetRow) return;
    // Only the edit of a GRN not on the server yet can send a change when the stored rates cannot be read any more (WH-711).
    const next = withEntry({ grnRates, changes: rateChanges }, sheetRow.item_id, entry, rateCtx, editingUnsent ? stored.rates : undefined);
    dispatch(setGrnRates(next.grnRates));
    dispatch(setRateChanges(next.changes));
    setSheetRow(null);
  };
  const dropRateEntry = (row: PricedRow) => {
    const next = withoutEntryFor({ grnRates, changes: rateChanges }, row);
    dispatch(setGrnRates(next.grnRates));
    dispatch(setRateChanges(next.changes));
  };
  /**
   * Undo change takes back an edit made in this form at once; Remove drops a rate this GRN already has, so it asks
   * first (owner, 2026-10-17: it acted with no question and nothing on screen said it waits for the save).
   */
  const undoRateEntry = (row: PricedRow) => {
    if (!(row.rate?.source === 'grn' && row.rate.entry?.saved === true)) {
      dropRateEntry(row);
      return;
    }
    void askAlert(
      tr('grn.rates.removeTitle'),
      tr('grn.rates.removeMessage', { item: row.item_name }),
      [
        { text: tr('common.cancel'), style: 'cancel', value: false },
        { text: tr('grn.rates.remove'), style: 'destructive', value: true },
      ],
      false
    ).then(remove => {
      if (!remove) return;
      const next = removeSavedFor({ grnRates, changes: rateChanges, removed: removedRates }, row);
      dispatch(setGrnRates(next.grnRates));
      dispatch(setRateChanges(next.changes));
      dispatch(setRemovedGrnRates(next.removed));
    });
  };
  /** Undo remove: the rate this GRN had goes back, before the save (owner, 2026-10-17). */
  const restoreRateEntry = (row: PricedRow) => {
    const next = restoreRemovedFor({ grnRates, removed: removedRates }, row);
    dispatch(setGrnRates(next.grnRates));
    dispatch(setRemovedGrnRates(next.removed));
  };
  /** `p_rates` as the form holds them now. */
  const ratesToSave = () => (canSetRates ? buildRates({ grnRates, changes: rateChanges, ctx: rateCtx, lines: items, invoiced, stored: stored.rates, storedNotRead: ratesOffline }) : undefined);
  /** The server refused the rates: read them again and say why. */
  const showRateRefusal = (rateError: { code: string; data: unknown }, message: string) => {
    void stored.refresh();
    showAlert(tr('grn.review.ratesRefusedTitle'), rateRefusalText(rateError.code, rateError.data, message));
    showRates();
  };

  return {
    canSetRates,
    invoiced,
    grnRates,
    rateCtx,
    stored,
    ratesOffline,
    noRateNames,
    pricedRows,
    preloadInput,
    removedRates,
    ratesChanged,
    sheetRow,
    setSheetRow,
    saveRateEntry,
    undoRateEntry,
    restoreRateEntry,
    ratesToSave,
    showRateRefusal,
    showRates,
  };
}
