import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { getSessionGeneration } from '@/config/sessionLifecycle';
import { forCustomerAccounts, readVia } from '@/features/phone-copy/readRoute';
import { readItemSearch } from '@/features/phone-copy/reads/pickers';

export interface ItemSearchResult {
  id: string;
  name: string;
  packaging?: string;
  track_weight?: boolean;
}

// Shared by both GRN item-entry layouts. A search that could not be answered throws, so the caller can say so; an
// empty list means nothing matched (or the session changed while it ran).
export async function searchItems(query: string): Promise<ItemSearchResult[]> {
  const generation = getSessionGeneration();
  const copy = await readVia('stage1', forCustomerAccounts(q => readItemSearch(q, query, true)));
  let data: { items?: ItemSearchResult[] } | null;
  if (copy) {
    if (generation !== getSessionGeneration()) return [];
    data = copy.value as unknown as { items?: ItemSearchResult[] };
  } else {
    const client = await getAuthenticatedClient();
    if (generation !== getSessionGeneration()) return [];
    const answer = await client.rpc('search_items_autocomplete', {
      p_search_query: query,
      p_active_only: true,
      p_limit: 20,
    });
    if (generation !== getSessionGeneration()) return [];
    if (answer.error) throw new Error('Item search failed');
    data = answer.data as { items?: ItemSearchResult[] } | null;
  }
  return (data?.items ?? []).map((item: ItemSearchResult) => ({
    id: item.id,
    name: item.name,
    packaging: item.packaging ?? '',
    track_weight: item.track_weight !== false,
  }));
}
