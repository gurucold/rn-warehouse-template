/**
 * The recorder's own field changes the server holds for a supervisor (WH-567; product/design/offline-capture.md 7.9 PQ8). While a
 * change is held the screen shows the server's values (the overlay drops a held item), and these marks say what was held: the
 * GRN details' strip `heldChangeStrip` and the changed lot row's footnote `heldChangeRow`.
 *
 * Where a mark comes from, and so how long it lasts:
 * - the unsent file's own row in `held` (from the hand-over until the copy holds the item; the file lives across an app kill
 *   and a sign-out, and is read for its own person only);
 * - then the copy's own `held_items` row in `held` (the server sends `body` to the recorder only, and the copy is erased with the
 *   session and filled again at the next sign-in's first sync).
 * The mark goes when the copy's row says `accepted` or `rejected`, at the first sync after the supervisor's decision. Another
 * person on the same phone sees none: the file's rows are read for the current scope only and the copy is theirs.
 */
import { heldCopyRows } from '@/features/holding/heldRows';
import { HEADER_FIELDS, HEADER_FIELD_LABELS, LOT_FIELDS as EDIT_LOT_FIELDS, LOT_FIELD_LABELS as EDIT_LOT_LABELS } from '@/features/grn/offline-edit/grnEditChanges';
import { t, type TranslationKey } from '@/i18n';
import { formatDate, formatQuantity, formatWeight } from '@/utils/formatters';
import { displayPackaging } from '@/utils/packagingWord';
import { createLogger, loggableError } from '@/utils/logger';
import { LOT_FIELDS as QUICK_LOT_FIELDS, LOT_FIELD_LABELS as QUICK_LOT_LABELS } from './lotChangeKind';
import { currentUnsentScope, loadedUnsentRows } from './unsentStore';
import type { ItemRow } from './unsentRows';

const logger = createLogger('[held-changes]');

/** One held field: its label's key, the field's name and the value the person set (as stored in the body). */
export interface HeldField {
  label: TranslationKey;
  field: string;
  value: unknown;
}

/** One field held on a GRN: `lotId` when it belongs to a lot (null for the GRN's own fields). */
export interface HeldGrnField extends HeldField {
  lotId: string | null;
}

/** What is held on one GRN: its fields, and whether lines were added or removed (no field and value to say; Design 7.11h). */
export interface HeldGrn {
  fields: HeldGrnField[];
  lines: boolean;
}

/** What is held, by GRN id and by lot id (that lot's fields). */
export interface HeldChanges {
  byGrn: ReadonlyMap<string, HeldGrn>;
  byLot: ReadonlyMap<string, readonly HeldField[]>;
}

const NONE: HeldChanges = { byGrn: new Map(), byLot: new Map() };

const isFields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const toOf = (change: unknown): { found: boolean; value: unknown } => (isFields(change) && 'to' in change ? { found: true, value: change.to } : { found: false, value: null });

const grnOf = (into: Map<string, HeldGrn>, id: string): HeldGrn => {
  const found = into.get(id);
  if (found) return found;
  const made: HeldGrn = { fields: [], lines: false };
  into.set(id, made);
  return made;
};

function addLot(into: Map<string, HeldField[]>, lotId: string, entry: HeldField): void {
  into.set(lotId, [...(into.get(lotId) ?? []), entry]);
}

/** Adds what one held body changes: a `grnEdit` (header and lot fields) or a `lotChange` (rack and mark of one lot). */
function addBody(kind: string, body: unknown, byGrn: Map<string, HeldGrn>, byLot: Map<string, HeldField[]>): void {
  if (!isFields(body) || typeof body.grnId !== 'string') return;
  const grnId = body.grnId;
  if (kind === 'grnEdit') {
    const header = isFields(body.header) ? body.header : {};
    for (const field of HEADER_FIELDS) {
      const to = toOf(header[field]);
      if (to.found) grnOf(byGrn, grnId).fields.push({ label: HEADER_FIELD_LABELS[field], field, value: to.value, lotId: null });
    }
    const lots = isFields(body.lots) ? body.lots : {};
    for (const [lotId, changes] of Object.entries(lots)) {
      if (!isFields(changes)) continue;
      for (const field of EDIT_LOT_FIELDS) {
        const to = toOf(changes[field]);
        if (!to.found) continue;
        const entry = { label: EDIT_LOT_LABELS[field], field, value: to.value };
        grnOf(byGrn, grnId).fields.push({ ...entry, lotId });
        addLot(byLot, lotId, entry);
      }
    }
    const added = Array.isArray(body.linesAdded) && body.linesAdded.length > 0;
    const removed = Array.isArray(body.linesRemoved) && body.linesRemoved.length > 0;
    if (added || removed) grnOf(byGrn, grnId).lines = true;
    return;
  }
  if (kind === 'lotChange' && typeof body.lotId === 'string' && isFields(body.changes)) {
    for (const field of QUICK_LOT_FIELDS) {
      const to = toOf(body.changes[field]);
      if (!to.found) continue;
      const entry = { label: QUICK_LOT_LABELS[field], field, value: to.value };
      grnOf(byGrn, grnId).fields.push({ ...entry, lotId: body.lotId });
      addLot(byLot, body.lotId, entry);
    }
  }
}

const parseBody = (row: ItemRow): unknown => {
  try {
    return JSON.parse(row.body) as unknown;
  } catch (error) {
    logger.warn('A held item could not be read', loggableError(error));
    return null;
  }
};

const cache = { rows: null as readonly ItemRow[] | null, scope: null as string | null, copy: null as unknown, built: NONE };

/** The person's held changes as of now; rebuilt only when the file's rows, the scope or the copy's rows change. */
export function currentHeldChanges(): HeldChanges {
  const rows = loadedUnsentRows();
  const scope = currentUnsentScope();
  const copy = heldCopyRows();
  if (cache.rows === rows && cache.scope === scope && cache.copy === copy) return cache.built;
  cache.rows = rows;
  cache.scope = scope;
  cache.copy = copy;
  cache.built = build(rows, scope, copy);
  return cache.built;
}

function build(rows: readonly ItemRow[], scope: string | null, copy: ReturnType<typeof heldCopyRows>): HeldChanges {
  if (scope === null) return NONE;
  const byGrn = new Map<string, HeldGrn>();
  const byLot = new Map<string, HeldField[]>();
  // The copy's row is the same item as the file's row with that held id, and it knows the decision: it wins.
  const inCopy = new Set(copy.filter(row => row.own).map(row => row.id));
  for (const row of copy) if (row.own && row.state === 'held') addBody(row.kind, row.raw.body, byGrn, byLot);
  for (const row of rows) {
    if (row.scope !== scope || row.state !== 'held' || inCopy.has(row.held_id ?? row.id)) continue;
    addBody(row.kind, parseBody(row), byGrn, byLot);
  }
  return byGrn.size === 0 ? NONE : { byGrn, byLot };
}

/** A held value as the form writes it (Design 7.11h): a count or weight in the language's digits, a date by the formatter, a name,
 * Lien On or Off, the pricing mode's option; rack and mark as typed; a cleared value is `empty`. */
export function heldValueText(entry: HeldField): string {
  const value = entry.value;
  if (entry.field === 'leon' && typeof value === 'boolean') return t(value ? 'common.on' : 'common.off');
  if (value === null || value === undefined || value === '') return t('offline.replaced.empty');
  if (isFields(value)) return typeof value.name === 'string' && value.name !== '' ? value.name : t('offline.replaced.empty');
  if (entry.field === 'pricing_mode' && typeof value === 'string') return t(value === 'ONE_TIME' ? 'grn.header.oneTime' : 'grn.header.monthly');
  if (entry.field === 'qty' && typeof value === 'number') return formatQuantity(value);
  if (entry.field === 'weight' && typeof value === 'number') return formatWeight(value);
  if (entry.field === 'date' && typeof value === 'string') return formatDate(value);
  if (entry.field === 'packaging' && typeof value === 'string') return displayPackaging(value);
  return typeof value === 'string' || typeof value === 'number' ? String(value) : t('offline.replaced.empty');
}
