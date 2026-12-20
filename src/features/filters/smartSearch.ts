/**
 * The GRN list's smart search on the phone's side (WH-652, design product/design/smart-search-grn-list.md): what a name
 * the server offered puts in a filter, and what it takes out of the search. The phone never compares names itself.
 */
import { t } from '@/i18n';
import type { GrnSearchName } from '@/services/search-service';
import { itemWithPackaging } from '@/utils/packagingWord';
import { SEARCH_KEY, SEARCH_LITERAL_KEY, type FilterValues, type PickedOption } from './types';

/** The filter a name goes into: the GRN list's Customer or Item picker. */
export const nameFilterKey = (name: GrnSearchName): 'customers' | 'items' => (name.kind === 'customer' ? 'customers' : 'items');

/** The name as the filter shows it: a customer with its city, an item with its packing word ("Egg · Trey"). */
export function pickedName(name: GrnSearchName): PickedOption {
  return name.kind === 'customer'
    ? { id: name.id, label: name.name, ...(name.detail ? { detail: name.detail } : null) }
    : { id: name.id, label: itemWithPackaging(name.name, name.detail) };
}

/** The name's first line: an item with its packing word, as the Item filter shows it. */
export const nameTitle = (name: GrnSearchName): string => pickedName(name).label;

/** The second line: "Customer · Deesa", "Customer" with no city, "Item". */
export function nameKindLine(name: GrnSearchName): string {
  if (name.kind === 'item') return t('filters.search.smart.item');
  return name.detail ? t('filters.search.smart.customerIn', { city: name.detail }) : t('filters.search.smart.customer');
}

/** What a screen reader says for a row: "Hari Traders, Customer, Deesa" / "Haryali Potato, Item". */
export function nameSpoken(name: GrnSearchName): string {
  const kind = name.kind === 'customer' ? t('filters.search.smart.customer') : t('filters.search.smart.item');
  return [nameTitle(name), kind, name.kind === 'customer' ? name.detail : null].filter(Boolean).join(', ');
}

/**
 * The search with the typed words a name answered taken out, each once, as typed (case aside); the other words stay in
 * their order.
 */
export function withoutTypedWords(search: string, replaces: readonly string[]): string {
  const left = replaces.map(word => word.toLowerCase());
  const kept: string[] = [];
  for (const word of search.trim().split(/\s+/).filter(Boolean)) {
    const at = left.indexOf(word.toLowerCase());
    if (at === -1) kept.push(word);
    else left.splice(at, 1);
  }
  return kept.join(' ');
}

/**
 * The list's filters after a tap on a name: the name added at the end of its filter, never twice (WH-663), and the
 * words it answered out of the search. Other filters stay; the sort is not part of the values.
 */
export function valuesWithName(values: FilterValues, search: string, name: GrnSearchName): FilterValues {
  const key = nameFilterKey(name);
  const held = values[key];
  const chosen = Array.isArray(held) ? held : [];
  return {
    ...values,
    [key]: chosen.some(option => option.id === name.id) ? chosen : [...chosen, pickedName(name)],
    [SEARCH_KEY]: withoutTypedWords(search, name.replaces),
    [SEARCH_LITERAL_KEY]: undefined,
  };
}
