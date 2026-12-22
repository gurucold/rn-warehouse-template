/**
 * Where the Customer and Item pickers get their options.
 *
 * Warehouse roles search every customer. A customer account only ever sees
 * the customers assigned to it, taken from its profile, so it never calls the
 * staff-only customer search.
 */
import { itemWithPackaging } from '@/utils/packagingWord';
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { readAllRows } from '@/utils/pagedRead';
import { searchService } from '@/services/search-service';
import type { FilterContext, PickedOption, PickerSource } from './types';

const INITIAL_OPTIONS = 30;

async function ownCustomers(ctx: FilterContext): Promise<PickedOption[]> {
  const known = ctx.assignedCustomers.filter(customer => customer.label);
  if (known.length === ctx.assignedCustomers.length) return known;
  // The profile carried ids only: read the names (row-level security keeps this to own customers).
  const client = await getAuthenticatedClient();
  const ids = ctx.assignedCustomers.map(customer => customer.id);
  // Paged: a direct read is cut at 2,000 rows.
  const { rows } = await readAllRows<{ id: string; name: string; city: string | null }>((from, to, ordered) => {
    const query = client.from('customers').select('id, name, city').in('id', ids).order('name');
    return (ordered ? query.order('id') : query).range(from, to);
  });
  return rows.map(row => ({ id: row.id, label: row.name, detail: row.city ?? undefined }));
}

export const customerSource: PickerSource = {
  async initial(ctx) {
    if (!ctx.isWarehouseRole) return ownCustomers(ctx);
    const client = await getAuthenticatedClient();
    const { data, error } = await client.from('customers').select('id, name, city').order('name').limit(INITIAL_OPTIONS);
    // A failed load throws: the picker then says it could not load, instead of listing nothing.
    if (error) throw error;
    const rows = (data ?? []) as { id: string; name: string; city: string | null }[];
    return rows.map(row => ({ id: row.id, label: row.name, detail: row.city ?? undefined }));
  },
  async search(query, ctx) {
    if (!ctx.isWarehouseRole) {
      const needle = query.trim().toLowerCase();
      return (await ownCustomers(ctx)).filter(customer => customer.label.toLowerCase().includes(needle));
    }
    const results = await searchService.searchCustomersOrThrow(query);
    return results.map(result => ({ id: result.value, label: result.label, detail: result.city ?? result.detail }));
  },
  // Warehouse roles only: a customer account's own short list is not searched on the server (WH-647).
  async similar(query, ctx) {
    if (!ctx.isWarehouseRole) return [];
    try {
      const results = await searchService.searchSimilarCustomers(query);
      return results.map(result => ({ id: result.value, label: result.label, detail: result.city ?? result.detail }));
    } catch {
      return [];
    }
  },
};

export const itemSource: PickerSource = {
  async initial() {
    const client = await getAuthenticatedClient();
    const { data } = await client.from('items').select('id, name, packaging').order('name').limit(INITIAL_OPTIONS);
    const rows = (data ?? []) as { id: string; name: string; packaging: string | null }[];
    // The item's own word beside its name (two items can share a name): "Egg · Trey".
    return rows.map(row => ({ id: row.id, label: itemWithPackaging(row.name, row.packaging) }));
  },
  async search(query) {
    const { results, total } = await searchService.searchGRNItems(query);
    return { options: results.map(result => ({ id: result.value, label: itemWithPackaging(result.label, result.detail) })), total };
  },
};
