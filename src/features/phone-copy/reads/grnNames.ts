/**
 * The names under the GRN list's search field, from the phone copy (WH-659, design smart-search-grn-list.md 2.4): the
 * first tier of `search_grn_names` in `suggest` mode (backend topic "smart_search"), the names that hold every typed
 * word, with its access, order and share of each kind (`kind` 'customer': customer names only). Nothing is compared for closeness here (owner, WH-647): a text no
 * name holds answers [], and the server is asked.
 */
import type { GrnSearchName } from '@/services/search-service';
import { enCompare, similarNameForm } from '../pgCompat';
import type { CopyReader } from '../readRoute';

export interface GrnNamesExclude {
  customerIds: readonly string[];
  itemIds: readonly string[];
}

/** The server's limits on a searched text (`utils.similar_name_over_limit`). */
const MAX_CHARS = 120;
const MAX_WORDS = 8;

interface NameRecord {
  id: string;
  name: string | null;
  detail: string | null;
}

interface Match {
  kind: GrnSearchName['kind'];
  record: NameRecord;
  name: string;
  starts: boolean;
}

const wordsOf = (text: string): string[] => text.split(/\s+/).filter(word => word !== '');

export async function readGrnNames(q: CopyReader, search: string, exclude: GrnNamesExclude, limit: number, kind?: 'customer'): Promise<GrnSearchName[]> {
  const typed = wordsOf(search).map(raw => ({ raw, form: similarNameForm(raw) })).filter(word => word.form !== '');
  const text = typed.map(word => word.form).join(' ');
  // As the server: nothing for a text over the limits, with a digit, or under two letters.
  if (search.length > MAX_CHARS || wordsOf(search).length > MAX_WORDS || wordsOf(similarNameForm(search)).length > MAX_WORDS) return [];
  if (/[0-9]/.test(text) || text.replace(/ /g, '').length < 2) return [];

  // A customer account: its own customers, offered only when it has several, and the items of its own GRNs.
  const own = q.role === 'customer';
  const customers = await q.all<NameRecord>(
    "SELECT id, name, json_extract(row, '$.city') AS detail FROM customers WHERE active = 1 AND deleted_at IS NULL"
  );
  // Customers only (the Invoices search, WH-671): no item is read.
  const items = kind === 'customer' ? [] : await q.all<NameRecord>(
    `SELECT id, name, json_extract(row, '$.packaging') AS detail FROM items
      WHERE active = 1 AND json_extract(row, '$.deleted_at') IS NULL${
        own
          ? ` AND id IN (SELECT t.item_id FROM goodsreceived g JOIN goodsreceived_trl t ON t.gr_id = g.id
                          WHERE g.deleted_at IS NULL
                            AND g.customer_id IN (SELECT id FROM customers WHERE active = 1 AND deleted_at IS NULL))`
          : ''
      }`
  );

  const matches: Match[] = [];
  const collect = (kind: Match['kind'], records: NameRecord[], excluded: readonly string[]) => {
    const skip = new Set(excluded);
    for (const record of records) {
      if (typeof record.name !== 'string' || skip.has(record.id)) continue;
      const form = similarNameForm(record.name);
      if (!typed.every(word => form.includes(word.form))) continue;
      matches.push({ kind, record, name: record.name, starts: form.startsWith(text) });
    }
  };
  if (!own || customers.length > 1) collect('customer', customers, exclude.customerIds);
  collect('item', items, exclude.itemIds);

  // Names that begin with the text first, then by name and id.
  matches.sort((a, b) =>
    Number(b.starts) - Number(a.starts) || enCompare(a.name, b.name) || (a.record.id < b.record.id ? -1 : a.record.id > b.record.id ? 1 : 0));
  // When both kinds have names, at least two of each (or all there are); the order stays the one above.
  const reserve = new Set(matches.map(match => match.kind)).size === 2 ? Math.min(2, Math.floor(limit / 2)) : 0;
  const seen = { customer: 0, item: 0 };
  const ranked = matches.map((match, place) => ({ match, place, reserved: ++seen[match.kind] <= reserve }));
  ranked.sort((a, b) => Number(b.reserved) - Number(a.reserved) || a.place - b.place);
  const replaces = typed.map(word => word.raw);
  return ranked
    .slice(0, limit)
    .sort((a, b) => a.place - b.place)
    .map(({ match }) => ({
      kind: match.kind,
      id: match.record.id,
      name: match.name,
      detail: typeof match.record.detail === 'string' && match.record.detail.trim() !== '' ? match.record.detail : null,
      replaces,
      tier: 'all_words' as const,
    }));
}
