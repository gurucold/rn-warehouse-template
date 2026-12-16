/**
 * `get_items` and `get_item` over the phone copy (WH-348, product/tech/app-offline-read-more.md section 0): the server's
 * `data`, key for key, for an administrator, a supervisor or staff (the pickers read items for every role). Their text is
 * the baseline function with migration 114, as installed on temp1.
 */
import { enCompare, likeUnescaped } from '../pgCompat';
import type { CopyReader } from '../readRoute';
import { compareText, parseRow, parseRows, pick, textOf, type Row } from './rows';

export interface ItemListRequest {
  search: string | null;
  /** `p_active_only`: true lists only active items. */
  activeOnly: boolean;
  limit: number;
  offset: number;
}

export interface ItemListData {
  items: Row[];
  total_count: number;
  limit: number;
  offset: number;
}

const itemOf = (row: Row): Row => ({
  id: pick(row, 'id'), name: pick(row, 'name'), packaging: pick(row, 'packaging'), description: pick(row, 'description'),
  active: pick(row, 'active'),
  ...(row.track_weight !== undefined ? { track_weight: row.track_weight } : {}),
});

export async function readItemList(q: CopyReader, request: ItemListRequest): Promise<ItemListData> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (request.activeOnly) where.push('active = 1');
  // The service sends an empty search as no search (`|| null`), so the empty text filters nothing.
  if (request.search) {
    // The server's ILIKE leaves `%` and `_` in the search as wildcards.
    const like = likeUnescaped(`%${request.search}%`);
    where.push(`(name_lc ${like.sql} OR description_lc ${like.sql} OR packaging_lc ${like.sql})`);
    params.push(like.param, like.param, like.param);
  }
  const found = await q.all<{ row: string }>(`SELECT row FROM items${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`, params);
  const rows = found.map(record => parseRow(record.row));
  // ORDER BY name: the database's en_US order, with the id as a fixed end.
  rows.sort((a, b) => enCompare(textOf(a.name), textOf(b.name)) || enCompare(textOf(a.id), textOf(b.id)));
  const offset = Math.max(request.offset, 0);
  return { items: rows.slice(offset, offset + request.limit).map(itemOf), total_count: rows.length, limit: request.limit, offset: request.offset };
}

/**
 * `get_items_without_rate` for the Review step's "No rate yet" strip (contract section 17): the ids of the lines whose item the
 * server says has no rate of the GRN's pricing mode for any customer (`rate_cover` "none"). It looks up no rate: it compares a
 * line's weight with the bound the server gave. null (no strip) when the copy cannot tell: an edit (the GRN's own rates count),
 * an item whose cover is unknown (`null` or absent) or a weight above the covered `up_to`.
 */
export async function readItemsWithoutRate(
  q: CopyReader,
  lines: readonly { itemId: string; weight: number }[],
  pricingMode: 'monthly' | 'one_time',
  grnId?: string | null
): Promise<string[] | null> {
  if (grnId) return null;
  const without = new Map<string, string | null>();
  for (const { itemId, weight } of lines) {
    const found = await q.get<{ row: string }>('SELECT row FROM items WHERE id = ?', [itemId]);
    const cover = found ? parseRow(found.row).rate_cover : undefined;
    const state = typeof cover === 'object' && cover !== null ? (cover as Row)[pricingMode] : undefined;
    if (state === 'none') {
      without.set(itemId, found ? textOf(parseRow(found.row).name) : null);
    } else {
      const upTo = typeof state === 'object' && state !== null ? (state as Row).up_to : undefined;
      if (typeof upTo !== 'number' || weight > upTo) return null;
    }
  }
  return [...without.entries()].sort((a, b) => enCompare(a[1], b[1]) || compareText(a[0], b[0])).map(([id]) => id);
}

/** The active items by name then id, as the items table is read for the rates screens (`id, name, packaging, description`). */
export async function readActiveItems(q: CopyReader): Promise<Row[]> {
  const rows = parseRows(await q.all<{ row: string }>('SELECT row FROM items WHERE active = 1'));
  rows.sort((a, b) => enCompare(textOf(a.name), textOf(b.name)) || compareText(String(a.id), String(b.id)));
  return rows.map(row => ({
    id: row.id, name: pick(row, 'name'), packaging: pick(row, 'packaging'), description: pick(row, 'description'),
    ...(row.track_weight !== undefined ? { track_weight: row.track_weight } : {}),
  }));
}

/** One item as `get_item` answers it; null when there is none (the server answers `success: false`). */
export async function readItem(q: CopyReader, itemId: string): Promise<Row | null> {
  const found = await q.get<{ row: string }>('SELECT row FROM items WHERE id = ?', [itemId]);
  return found ? itemOf(parseRow(found.row)) : null;
}
