import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { getSessionGeneration } from '@/config/sessionLifecycle';
import { isMissingFunction, noteRpcSupport, rpcSupport } from '@/config/facilityRpcSupport';
import { forCustomerAccounts, readVia } from '@/features/phone-copy/readRoute';
import { readItemSearch } from '@/features/phone-copy/reads/pickers';

export interface ItemSearchResult {
  id: string;
  name: string;
  packaging?: string;
  track_weight?: boolean;
}

/** What an item search found: the best hits, and the number of all; larger than `items` when the rest was not sent. */
export interface FoundItems {
  items: ItemSearchResult[];
  total: number;
}

/** `search_items_autocomplete` as the server and the phone's copy answer it. */
interface ItemSearchData {
  items?: ItemSearchResult[] | null;
  total_count?: number | null;
}

/** At most this many hits of a typed text are sent, the best first. */
const ITEM_SEARCH_LIMIT = 20;

/**
 * Asks for the items of a typed text, the phone's copy or else the server: at most 20 of them and the number of all (backend
 * migration 321, WH-765). A server older than that is asked without `p_keep_limit` and sends every hit. Without a typed text
 * nothing is cut either, because the lists say that there are more only while something is searched.
 * `data` is null when the session changed while it ran.
 */
export async function askItemSearch(query: string): Promise<{ data: ItemSearchData | null; error: unknown }> {
  const generation = getSessionGeneration();
  const sessionChanged = () => generation !== getSessionGeneration();
  const nothing = { data: null, error: null };
  const limit = query.trim() === '' ? null : ITEM_SEARCH_LIMIT;

  const copy = await readVia('stage1', forCustomerAccounts(q => readItemSearch(q, query, true, limit)));
  if (sessionChanged()) return nothing;
  if (copy) return { data: copy.value as unknown as ItemSearchData, error: null };

  const client = await getAuthenticatedClient();
  if (sessionChanged()) return nothing;
  const search = { p_search_query: query, p_active_only: true, p_limit: ITEM_SEARCH_LIMIT };
  if (limit !== null && rpcSupport('itemSearchLimit') !== false) {
    const answer = await client.rpc('search_items_autocomplete', { ...search, p_keep_limit: true });
    // An answer that came after a change of facility says nothing about the new one.
    if (sessionChanged()) return nothing;
    if (!isMissingFunction(answer.error)) return { data: answer.data as ItemSearchData | null, error: answer.error };
    noteRpcSupport('itemSearchLimit', false);
  }
  const answer = await client.rpc('search_items_autocomplete', search);
  return sessionChanged() ? nothing : { data: answer.data as ItemSearchData | null, error: answer.error };
}

// Shared by both GRN item-entry layouts. A search that could not be answered throws, so the caller can say so; an
// empty list means nothing matched (or the session changed while it ran).
export async function searchItems(query: string): Promise<FoundItems> {
  const { data, error } = await askItemSearch(query);
  if (error) throw new Error('Item search failed');
  const items = (data?.items ?? []).map(item => ({
    id: item.id,
    name: item.name,
    packaging: item.packaging ?? '',
    track_weight: item.track_weight !== false,
  }));
  return { items, total: data?.total_count ?? items.length };
}
