/**
 * The state and the save flow of one rate form: opening a draft from the item's rows, the edits, whether
 * anything changed, and the save with every answer of replace_item_rates mapped to what the person sees.
 * Used by the rate boxes of the item page and the customer's rate pages.
 *
 * The hook does not load the rows: the caller reads them (listItemRates / the session cache) and passes them
 * in, `null` while they load. A new `rows` array opens a new draft, except while figures are being typed: the typing is kept
 * and `rowsChanged` says so (see below); the context follows the new rows. `refreshRows` is called when the server says
 * the rates changed meanwhile (STALE_RATES): the caller reads them again and passes the new array.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { t } from '@/i18n';
import { replaceItemRates } from '@/services/item-pricing-service';
import { getRateStartFloor, rememberRateStartFloor } from '@/services/rateStartFloor';
import type { ItemStoragePrice, PriceType, ReplaceRatesResult } from '@/types/item-pricing.types';
import { pickedItemName } from '@/utils/packagingWord';
import { showToast } from '@/utils/toast';
import { useRateSaveKey } from './useRateSaveKey';
import { notifyRatesChanged, type EditorMode, type EditorParams } from './contract';
import {
  addBandRefusal,
  bandBlockedByPlanned,
  copyTiersFrom,
  correcting,
  fieldOrder,
  hasChanges,
  heavierBagsAsk,
  initialDraft,
  resyncToday,
  savedStop,
  setStartsOn as withStartsOn,
  rentErrors,
  scopeRowsKey,
  switchNewRateType,
  toReplaceInput,
  validate,
  withoutRents,
  type Draft,
  type EditorContext,
  type StartsOnChoice,
} from './editModel';
import { plannedOnDay } from './laterRates';
import { dateText } from './rateText';

/** What the save flow asks of the screen's scroll view (useEditorFields gives both). */
export interface EditorView {
  scrollToTop: () => void;
  scrollToError: (key: string) => void;
}

export interface UseRateEditorArgs {
  item: { id: string; name?: string; track_weight?: boolean };
  /** The customer whose rate this is; null for the item's default rate. */
  customer: { id: string; name?: string } | null;
  /** Absent: the editor picks it (the rate in force; Monthly when the item has none). */
  priceType?: PriceType;
  mode: EditorMode;
  /**
   * The other editor params it needs: `starts_on` for
   * 'correct' and 'upcoming'. `item_id`, `item_name`,
   * `customer_id`, `customer_name`, `price_type` and `mode` come from the other args.
   */
  params?: Partial<EditorParams>;
  /** Every row of the item (ended ones too); null while they load. A new array opens a new draft. */
  rows: ItemStoragePrice[] | null;
  /** Read the rows again (STALE_RATES); the caller passes the new array as `rows`. */
  refreshRows: () => void;
  role: string | null | undefined;
  /** Today's calendar day, YYYY-MM-DD, or a function that gives it (read again at every save: a form left open past midnight). */
  today: string | (() => string);
  /** The rates were saved and the toast shown: leave, or show the saved state. */
  onSaved: () => void;
  /** The screen's scroll view. A ref, so the hook can be called before the view's hook that needs its `order`. */
  view?: React.RefObject<EditorView | null>;
}

type LaterRates = NonNullable<ReplaceRatesResult['later']>;

export interface UseRateEditor {
  /** A draft is open for the current `rows`. */
  ready: boolean;
  draft: Draft | undefined;
  /** The draft as it opened: `dirty` compares with it. */
  initial: Draft | undefined;
  ctx: EditorContext | undefined;
  /** Field errors by key (`startsOn`, `labour`, `tax`, `firstFrom`, `bands`, `band.N.upTo|from|rent|labour|tax`). */
  errors: Record<string, string>;
  /** The message strip above the form (server refusals, a day change); null when none. */
  strip: string | null;
  saving: boolean;
  /** The later rates the save would delete, for the confirm dialog; null when no question is open. */
  later: LaterRates | null;
  /** The heavier-bags question (WH-66) while it is open: the new top, the old top and the start day; null otherwise. */
  heavier: { kg: number; oldKg: number; date: string } | null;
  /** The name of the item whose bands were copied into the draft. */
  copiedFrom: string | null;
  /**
   * The rows changed (another phone, a background read) while the figures were being typed: the typing is kept as it is
   * and the screen says so. Saving then sends the rows now held.
   */
  rowsChanged: boolean;
  /** The oldest day a rate may start (learned from the server when it refused a day). */
  earliest: string | null | undefined;
  /** Something was changed and the form is not manager-only: ask before leaving. */
  dirty: boolean;
  /** The keys of the number fields in the order the Next key walks them. */
  order: string[];
  setDraft: (next: Draft) => void;
  /** A field was left: its own message shows, or goes. */
  validateKey: (key: string) => void;
  /** Starts-on choice from StartsOnField. */
  setStartsOn: (choice: StartsOnChoice, day: string) => void;
  /** Monthly / One-time on a new rate (re-seeds the bands from the default where there is one). */
  switchType: (value: PriceType) => void;
  /** Take the bands of another item into the draft. */
  copyFrom: (item: { id: string; name: string; packaging?: string | null }, rows: ItemStoragePrice[]) => void;
  /** Save. `replaceLater` true is the answer Yes of the later-rates question. */
  submit: (replaceLater?: boolean, leaveHeavier?: boolean) => Promise<void>;
  /** Keep editing, on the heavier-bags question. */
  dismissHeavier: () => void;
  /** The answer No of the later-rates question. */
  dismissLater: () => void;
  /** Clear the strip (the person started typing again). */
  clearStrip: () => void;
}

interface Core {
  rows: ItemStoragePrice[];
  draft: Draft;
  initial: Draft;
  ctx: EditorContext;
}

export function useRateEditor(args: UseRateEditorArgs): UseRateEditor {
  const { item, customer, priceType, mode, params, rows, refreshRows, role, today, onSaved, view } = args;
  const todayNow = typeof today === 'function' ? today : () => today;

  const [core, setCore] = useState<Core | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [strip, setStrip] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [later, setLater] = useState<LaterRates | null>(null);
  const [heavier, setHeavier] = useState<{ kg: number; oldKg: number; date: string } | null>(null);
  // The figures the person already answered "Save anyway" for: a retry of the same figures does not ask again.
  const heavierOk = useRef<string | null>(null);
  // The item whose tiers were copied into the draft (names the note under the start day).
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null);
  const [rowsChanged, setRowsChanged] = useState(false);
  // The rows that come after this phone's own save close the form as saved; they are not "changed on another phone".
  const ownSave = useRef(false);
  // This phone's own save got no answer (timed out): the rows that come back may be that save, not another phone.
  const maybeSaved = useRef(false);
  // The rate this form was adding to ended on another phone: the form was reset, so the warning stays though nothing differs.
  const endedRate = useRef(false);
  const saveKey = useRateSaveKey('replace');
  const checked = useRef(false);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  // ---- open a draft whenever a set of rows arrives (also the same array again after the rows were null) ----
  const openDraft = (fromRows: ItemStoragePrice[]) => {
    endedRate.current = false;
    ownSave.current = false;
    maybeSaved.current = false;
    setRowsChanged(false);
    const openParams = {
      ...params,
      mode,
      item_id: item.id,
      item_name: item.name,
      customer_id: customer?.id,
      customer_name: customer?.name,
      price_type: priceType,
    } as EditorParams;
    const opened = initialDraft({
      mode,
      params: openParams,
      rows: fromRows,
      role,
      today: todayNow(),
      earliest: getRateStartFloor(),
      trackWeight: item.track_weight !== false,
    });
    setCore({ rows: fromRows, draft: opened.draft, initial: opened.draft, ctx: opened.context });
    // The draft is rebuilt from the server: it no longer holds another item's copied bands, nor the errors of the last
    // one. The strip stays: a refused save (STALE_RATES) reads the rows again and the message is for the new draft.
    setCopiedFrom(null);
    setErrors({});
    setLater(null);
    checked.current = false;
  };
  /**
   * The draft for rows held now, with the typing kept: Add rate on a rate in force keeps the new bands typed and takes the
   * rate's own bands from the rows; a rate that ended meanwhile gives a plain Add rate with nothing typed (WH-76). The
   * context is worked out again for the earliest day given, so the lost-rows guard sees the day the server named (WH-92).
   */
  const rebuildCore = (cur: Core, newRows: ItemStoragePrice[], earliest: string | null): Core => {
    const type = cur.draft.priceType;
    const opened = initialDraft({
      mode,
      params: { ...params, mode, item_id: item.id, item_name: item.name, customer_id: customer?.id, customer_name: customer?.name, price_type: type } as EditorParams,
      rows: newRows,
      role,
      today: todayNow(),
      earliest,
      trackWeight: item.track_weight !== false,
    });
    if (mode === 'addBand' && cur.draft.locked !== undefined && opened.draft.locked !== undefined) {
      // Add rate on a rate in force: the rate's own bands are the ones now held; the new bands typed stay.
      const typed = cur.draft.bands.slice(cur.draft.locked);
      const choice = cur.draft.startsOnChoice;
      const merged = {
        ...opened.draft,
        bands: [...opened.draft.bands.slice(0, opened.draft.locked), ...typed],
        ...(choice === 'today' ? { startsOnChoice: choice, startsOn: cur.draft.startsOn } : {}),
      };
      return { rows: newRows, draft: merged, initial: opened.draft, ctx: { ...opened.context, copied: cur.ctx.copied } };
    }
    if (cur.draft.locked !== undefined) {
      // The rate this form was adding to has ended on the server (WH-76): nothing is locked now, and Save must not
      // send the rate's old bands. The form is a plain Add rate with one blank band from 0 kg; nothing typed is
      // carried over (Product, 2026-11-11). The warning stays until the person types.
      endedRate.current = true;
      return { rows: newRows, draft: opened.draft, initial: opened.draft, ctx: { ...opened.context, copied: cur.ctx.copied } };
    }
    return { ...cur, rows: newRows, ctx: { ...opened.context, copied: cur.ctx.copied } };
  };

  if (!rows && core) {
    setCore(null);
  } else if (rows && core && core.rows !== rows) {
    if (JSON.stringify(core.rows) === JSON.stringify(rows)) {
      // The same content read again (a refresh that found nothing new): swap the array and keep the typing, silently.
      setCore({ ...core, rows });
    } else if (!ownSave.current && !maybeSaved.current && !core.ctx.managerOnly && hasChanges(core.draft, core.initial)) {
      // Figures are being typed: new rows (a pull to refresh, a background read) must not replace them.
      const { customerId } = core.ctx;
      const type = core.draft.priceType;
      if (scopeRowsKey(core.rows, customerId, type) === scopeRowsKey(rows, customerId, type)) {
        // Only other rows of the item changed (another customer's rate, the other price type): this rate is as it was.
        setCore({ ...core, rows, ctx: { ...core.ctx, rows } });
      } else {
        // The rows of this rate changed: Save must send the rows now held (p_seen_rows), with the typing kept.
        setCore(rebuildCore(core, rows, core.ctx.earliestStart ?? getRateStartFloor()));
        setRowsChanged(true);
      }
    } else {
      openDraft(rows);
    }
  } else if (rows && !core) {
    openDraft(rows);
  } else if (rows && core && rowsChanged && !endedRate.current && !hasChanges(core.draft, core.initial)) {
    // The typing was undone after the rows changed: rebuild from the rows now held and drop the warning.
    openDraft(core.rows);
  }

  const ready = !!rows && !!core && core.rows === rows;
  const open = ready ? core : null;
  const draft = open?.draft;
  const ctx = open?.ctx;

  const bandCountNow = draft?.bands.length ?? 0;
  const setDraft = useCallback((next: Draft) => {
    endedRate.current = false;
    ownSave.current = false;
    maybeSaved.current = false;
    setCore(current => (current ? { ...current, draft: next } : current));
    setStrip(null);
    if (!ctx) return;
    const found = validate(next, ctx).errors;
    if (checked.current) {
      // After a failed save every field is checked again as it is typed; a band just added is not wrong yet, so it
      // shows nothing until its field is left or Save is pressed.
      if (next.bands.length > bandCountNow) {
        for (let i = bandCountNow; i < next.bands.length; i++) for (const k of Object.keys(found)) if (k.startsWith(`band.${i}.`)) delete found[k];
      }
      setErrors(found);
    } else {
      // Before the first Save, a message shown when a field was left goes once the field is right.
      setErrors(current => Object.fromEntries(Object.entries(current).filter(([k]) => k in found)));
    }
  }, [ctx, bandCountNow]);

  /** A field was left: its own message shows (or goes). Other fields are not touched. */
  const validateKey = (key: string) => {
    if (!draft || !ctx) return;
    const found = validate(draft, ctx).errors;
    setErrors(current => {
      const { [key]: _old, ...rest } = current;
      return found[key] ? { ...rest, [key]: found[key] } : rest;
    });
  };

  const dirty = !!open && !open.ctx.managerOnly && hasChanges(open.draft, open.initial);
  const order = useMemo(() => (draft && ctx ? fieldOrder(draft, ctx) : []), [draft, ctx]);

  const setStartsOn = (choice: StartsOnChoice, day: string) => {
    if (draft) setDraft(withStartsOn(draft, choice, day));
  };

  const switchType = (value: PriceType) => {
    if (!draft || !ctx) return;
    const next = switchNewRateType(draft, ctx, value);
    // Bands copied from another item: its rents are rents of the other price type, so they are cleared
    // when nothing of this type was found to take their place; either way the note no longer applies.
    const nextDraft = copiedFrom && !next.copied && value !== draft.priceType ? withoutRents(next.draft) : next.draft;
    if (value !== draft.priceType) setCopiedFrom(null);
    setCore(cur => (cur ? { ...cur, draft: nextDraft, ctx: { ...cur.ctx, copied: next.copied } } : cur));
    setStrip(null);
    if (checked.current) setErrors(validate(nextDraft, ctx).errors);
  };

  const copyFrom = (from: { id: string; name: string; packaging?: string | null }, fromRows: ItemStoragePrice[]) => {
    if (!draft) return;
    // Named as the list names it, "Amachur · Borry" (WH-71); an item without a packaging field keeps its bare name.
    setCopiedFrom(pickedItemName(from));
    setDraft(copyTiersFrom(draft, fromRows));
  };

  const finish = (data: Draft, context: EditorContext, keptEndDay?: string | null) => {
    ownSave.current = true;
    notifyRatesChanged(context.itemId);
    const message =
      context.mode === 'correct'
        ? t('pricing.edit.savedCorrection')
        : context.mode === 'addBand' && data.startsOnChoice === 'ownStart'
          ? t('pricing.edit.savedBand', { date: dateText(data.startsOn ?? '') })
          : context.mode === 'addCustomer'
          ? t('pricing.edit.savedCustomer')
          : t('pricing.edit.saved', { date: dateText(data.startsOn ?? '') });
    // A scheduled stop is kept by the server: say so (its answer first, else what the draft knew).
    const stop = savedStop(keptEndDay, data, context);
    showToast(stop ? `${message} ${t('pricing.edit.stillStops', { date: dateText(stop) })}` : message);
    onSavedRef.current();
  };

  const fieldForServer = (result: ReplaceRatesResult, data: Draft): string => {
    const i = result.bandIndex ?? 0;
    const perBand = data.bands.some(b => b.labour !== undefined);
    if (result.field === 'unit_price') return `band.${i}.rent`;
    if (result.field === 'labour_rate') return perBand ? `band.${i}.labour` : 'labour';
    if (result.field === 'tax_percent') return perBand ? `band.${i}.tax` : 'tax';
    return `band.${i}.upTo`;
  };

  const submit = async (replaceLater = false, leaveHeavier = false) => {
    if (!open || saving) return;
    const { draft: data, ctx: context } = open;
    // The message of the last save goes when the person saves again.
    setStrip(null);
    // Left open past midnight (India): the day chips move to the new day and the person looks again.
    const moved = resyncToday(data, context, todayNow());
    if (moved) {
      const initial = resyncToday(open.initial, context, todayNow())?.draft ?? open.initial;
      setCore({ rows: open.rows, draft: moved.draft, initial, ctx: moved.ctx });
      setStrip(t('pricing.edit.dayChanged'));
      view?.current?.scrollToTop();
      return;
    }
    checked.current = true;
    const check = validate(data, context);
    setErrors(check.errors);
    if (!check.ok) {
      const keys = Object.keys(check.errors);
      AccessibilityInfo.announceForAccessibility(t('pricing.form.fixFields', { count: keys.length }));
      view?.current?.scrollToError(['startsOn', ...order].find(k => check.errors[k]) ?? keys[0]);
      return;
    }
    // A planned rate that starts on the first day is deleted by the server without a question: ask here.
    // Add rate on a rate in force, default choice: a planned rate is never replaced from here.
    const blocked = bandBlockedByPlanned(data, context);
    if (blocked) {
      setStrip(blocked);
      view?.current?.scrollToTop();
      return;
    }
    // Heavier bags left with no rate where the rate being replaced covered them: ask first, once per set of figures (WH-66).
    const heavierKey = JSON.stringify(toReplaceInput(data, context).bands);
    const ask = heavierBagsAsk(data, context);
    if (leaveHeavier) heavierOk.current = heavierKey;
    if (ask && heavierOk.current !== heavierKey) {
      setHeavier(ask);
      return;
    }
    setHeavier(null);
    const keepsLater = context.mode === 'addBand' && data.startsOnChoice === 'ownStart';
    if (!replaceLater && !correcting(data, context) && !keepsLater && data.startsOn) {
      const hidden = plannedOnDay(context.rows, { customerId: context.customerId, priceType: data.priceType }, data.startsOn, context.today, context.editingIds);
      if (hidden.length > 0) {
        setLater(hidden);
        return;
      }
    }
    setSaving(true);
    try {
      const input = { ...toReplaceInput(data, context), ...(replaceLater ? { replace_later: true } : {}) };
      // One key per unchanged form: a second press after a lost answer is the identical request.
      const result = await replaceItemRates({ ...input, request_key: saveKey.keyFor(JSON.stringify(input)) }, { signal: saveKey.signal() });
      if (!result.outcomeUnknown) saveKey.settle();
      if (result.success) {
        setLater(null);
        finish(data, context, result.keptEnd);
        return;
      }
      if (result.errorCode === 'LATER_RATES_EXIST' && result.later?.length) {
        if (keepsLater) {
          // The default choice never offers to replace a planned rate: say why, at the top.
          setStrip(t('pricing.edit.bandLaterBlocked', { date: dateText(result.later[0].effective_from), earliest: dateText(data.startsOn ?? '') }));
          view?.current?.scrollToTop();
          return;
        }
        setLater(result.later);
        return;
      }
      setLater(null);
      if (result.errorCode === 'STALE_RATES') {
        // Someone changed the rates meanwhile: load them again and say so.
        setStrip(result.message ?? t('pricing.error.generic'));
        // The typed figures stay: the rows the read brings replace the ones sent, and Save sends those.
        refreshRows();
        return;
      }
      if (result.outcomeUnknown) {
        // The change may be saved: the pages behind read the item again, and the rows that come back are not "another phone".
        maybeSaved.current = true;
        notifyRatesChanged(context.itemId);
      }
      // Add rate on a rate in force: its own bands have no fields, so a refusal that no new field carries is said at the
      // top (WH-75). INVALID_DATE has its own handling below.
      const topRefusal = result.errorCode === 'INVALID_DATE' ? null : addBandRefusal(result, data, context);
      if (topRefusal) {
        setStrip(topRefusal);
        view?.current?.scrollToTop();
        return;
      }
      if (result.errorCode === 'BANDS_OVERLAP' || result.errorCode === 'BANDS_GAP') {
        // The bands as a whole are wrong: the message sits under the bands as well as in the strip.
        const message = result.message ?? t('pricing.error.generic');
        setErrors(current => ({ ...current, bands: message }));
        setStrip(message);
        view?.current?.scrollToError('bands');
        return;
      }
      if (result.errorCode === 'INVALID_DATE' && context.mode === 'addBand') {
        // There is no date field to put the message on: it is the strip at the top. A rate that began before the earliest
        // allowed day moves its default choice to that day (typed figures stay); the next save sends a change from it.
        const earliest = result.earliest;
        if (data.startsOnChoice === 'ownStart' && earliest && context.ownStart && context.ownStart < earliest) {
          const moved = { ...data, startsOn: earliest };
          // The day the server named is the floor from now on, and the lost-rows guard runs again for it (WH-92): the
          // context is worked out afresh, so a band that ended on that day makes this a "today" save with the usual
          // warning, never a change from the moved day by itself. The rows are read again; they take the same path.
          rememberRateStartFloor(earliest);
          setCore(cur => (cur ? rebuildCore(cur, cur.rows, earliest) : cur));
          refreshRows();
          // The strip and the form's start day always name the same day (Product, WH-182): when the rebuilt context has no
          // own start (the guard found rows a change from that day would lose), the draft is a "today" save and the form
          // says so itself, so the strip must not say the band moved to the server's day.
          const rebuilt = core ? rebuildCore(core, core.rows, earliest) : null;
          setStrip(rebuilt && !rebuilt.ctx.ownStart
            ? null
            : bandBlockedByPlanned(moved, { ...context, earliestStart: earliest }) ?? t('pricing.edit.bandMoved', { date: dateText(earliest) }));
        } else {
          setStrip(result.message ?? t('pricing.error.generic'));
        }
        view?.current?.scrollToTop();
        return;
      }
      if (result.errorCode === 'INVALID_DATE') {
        // The day is outside what the server accepts: say so at the field, and learn the oldest allowed day from the answer.
        const earliest = result.earliest;
        if (earliest) setCore(cur => (cur ? { ...cur, ctx: { ...cur.ctx, earliestStart: earliest } } : cur));
        setErrors(current => ({ ...current, startsOn: result.message ?? '' }));
        view?.current?.scrollToError('startsOn');
        return;
      }
      if ((result.errorCode === 'INVALID_BAND' || result.errorCode === 'INVALID_AMOUNT') && result.bandIndex !== undefined) {
        const key = fieldForServer(result, data);
        setErrors(current => ({ ...current, [key]: result.message ?? '' }));
        view?.current?.scrollToError(key);
        return;
      }
      setStrip(result.message ?? t('pricing.error.generic'));
      view?.current?.scrollToTop();
    } finally {
      setSaving(false);
    }
  };

  return {
    ready,
    draft,
    initial: open?.initial,
    ctx,
    // The rent message shows as soon as a key is refused or a stored rent is too high, before Save.
    errors: draft ? { ...rentErrors(draft), ...errors } : errors,
    strip,
    saving,
    later,
    heavier,
    copiedFrom,
    earliest: ctx?.earliestStart,
    dirty,
    rowsChanged,
    order,
    setDraft,
    validateKey,
    setStartsOn,
    switchType,
    copyFrom,
    submit,
    dismissLater: () => setLater(null),
    dismissHeavier: () => setHeavier(null),
    clearStrip: () => setStrip(null),
  };
}
