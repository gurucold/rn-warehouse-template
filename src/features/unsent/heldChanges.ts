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
import type { TranslationKey } from '@/i18n';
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

/** What is held, by GRN id (every field, the GRN's own and its lots') and by lot id (that lot's fields). */
export interface HeldChanges {
  byGrn: ReadonlyMap<string, readonly HeldField[]>;
  byLot: ReadonlyMap<string, readonly HeldField[]>;
}

const NONE: HeldChanges = { byGrn: new Map(), byLot: new Map() };

const isFields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const toOf = (change: unknown): { found: boolean; value: unknown } => (isFields(change) && 'to' in change ? { found: true, value: change.to } : { found: false, value: null });

// The fields whose value has words today. Leon (yes or no), the pricing mode and lines added or removed have no value words in
// PQ8, so they give no mark until Design says how they read.
const VALUE_FIELDS: ReadonlySet<string> = new Set(['date', 'customer_id', 'sender', 'supervisor', 'registration', 'note', 'item', 'packaging', 'qty', 'weight', 'rack', 'package_mark']);

function add(into: Map<string, HeldField[]>, id: string, entry: HeldField): void {
  if (!VALUE_FIELDS.has(entry.field)) return;
  into.set(id, [...(into.get(id) ?? []), entry]);
}

/** Adds what one held body changes: a `grnEdit` (header and lot fields) or a `lotChange` (rack and mark of one lot). */
function addBody(kind: string, body: unknown, byGrn: Map<string, HeldField[]>, byLot: Map<string, HeldField[]>): void {
  if (!isFields(body) || typeof body.grnId !== 'string') return;
  const grnId = body.grnId;
  if (kind === 'grnEdit') {
    const header = isFields(body.header) ? body.header : {};
    for (const field of HEADER_FIELDS) {
      const to = toOf(header[field]);
      if (to.found) add(byGrn, grnId, { label: HEADER_FIELD_LABELS[field], field, value: to.value });
    }
    const lots = isFields(body.lots) ? body.lots : {};
    for (const [lotId, changes] of Object.entries(lots)) {
      if (!isFields(changes)) continue;
      for (const field of EDIT_LOT_FIELDS) {
        const to = toOf(changes[field]);
        if (!to.found) continue;
        const entry = { label: EDIT_LOT_LABELS[field], field, value: to.value };
        add(byGrn, grnId, entry);
        add(byLot, lotId, entry);
      }
    }
    return;
  }
  if (kind === 'lotChange' && typeof body.lotId === 'string' && isFields(body.changes)) {
    for (const field of QUICK_LOT_FIELDS) {
      const to = toOf(body.changes[field]);
      if (!to.found) continue;
      const entry = { label: QUICK_LOT_LABELS[field], field, value: to.value };
      add(byGrn, grnId, entry);
      add(byLot, body.lotId, entry);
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
  const byGrn = new Map<string, HeldField[]>();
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

/** A held value in the app's words and digits: a count or weight in the language's digits, a date by the formatter, a name. */
export function heldValueText(entry: HeldField, empty: string): string {
  const value = entry.value;
  if (value === null || value === undefined || value === '') return empty;
  if (isFields(value)) return typeof value.name === 'string' && value.name !== '' ? value.name : empty;
  if (entry.field === 'qty' && typeof value === 'number') return formatQuantity(value);
  if (entry.field === 'weight' && typeof value === 'number') return formatWeight(value);
  if (entry.field === 'date' && typeof value === 'string') return formatDate(value);
  if (entry.field === 'packaging' && typeof value === 'string') return displayPackaging(value);
  return typeof value === 'string' || typeof value === 'number' ? String(value) : empty;
}
