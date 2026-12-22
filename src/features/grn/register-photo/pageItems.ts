/**
 * The items a reading names, from the facility's list (WH-706): the reading gives an item's id and name, and a line of the form
 * also needs its packing and whether it is weighed. One read by id; nothing of it is logged.
 */
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import type { PageItem, PageReading } from './types';

/** Every item the reading fills or offers. */
function itemIdsOf(reading: PageReading): string[] {
  const named = [...reading.lines.map(line => line.item), ...(reading.headingItem ? [reading.headingItem] : [])];
  return [...new Set(named.flatMap(({ value, choices }) => [...(value === null ? [] : [value]), ...choices.map(choice => choice.id)]))];
}

/** By id. An item that is no longer in the list is not in the answer. Rejects with the server's error. */
export async function pageItemsOf(reading: PageReading, signal: AbortSignal): Promise<Map<string, PageItem>> {
  const ids = itemIdsOf(reading);
  if (ids.length === 0) return new Map();
  const client = await getAuthenticatedClient();
  const { data, error } = await client.from('items').select('id, name, packaging, track_weight').in('id', ids).abortSignal(signal);
  if (error) throw error;
  const rows = data as { id: string; name: string; packaging: string | null; track_weight: boolean | null }[];
  return new Map(
    rows.map(row => [row.id, { id: row.id, name: row.name, packaging: row.packaging ?? '', trackWeight: row.track_weight !== false }])
  );
}
