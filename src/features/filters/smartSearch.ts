/**
 * A list's smart search on the phone's side (WH-652 on the GRN list, WH-671 on Dispatches and Invoices; design
 * product/design/smart-search-grn-list.md, smart-search-dispatches-invoices.md): what a name the server offered puts in a
 * filter, what it takes out of the search, and the texts that name the list. The phone never compares names itself.
 */
import { t, type TranslationKey, type TranslationParams } from '@/i18n';
import type { GrnSearchName } from '@/services/search-service';
import { itemWithPackaging } from '@/utils/packagingWord';
import { SEARCH_KEY, SEARCH_LITERAL_KEY, type FilterValues, type PickedOption } from './types';

/** The lists with the smart search. Each has a Customer filter `customers`; all but Invoices an Item filter `items`. */
export type SmartSearchList = 'grn' | 'dispatch' | 'invoice';

/** The texts that name the list (design smart-search-dispatches-invoices.md, section 4); all others are shared. */
const LIST_TEXTS: Record<SmartSearchList, Record<'similarAnnounced' | 'nameHint' | 'pressSearch' | 'noMatch', TranslationKey>> = {
  grn: {
    similarAnnounced: 'filters.search.smart.similarAnnounced',
    nameHint: 'filters.search.smart.nameHint',
    pressSearch: 'filters.search.smart.pressSearch',
    noMatch: 'filters.empty.noMatchSearch.grn',
  },
  dispatch: {
    similarAnnounced: 'filters.search.smart.dispatch.similarAnnounced',
    nameHint: 'filters.search.smart.dispatch.nameHint',
    pressSearch: 'filters.search.smart.dispatch.pressSearch',
    noMatch: 'filters.empty.noMatchSearch.dispatch',
  },
  invoice: {
    similarAnnounced: 'filters.search.smart.invoice.similarAnnounced',
    nameHint: 'filters.search.smart.invoice.nameHint',
    pressSearch: 'filters.search.smart.invoice.pressSearch',
    noMatch: 'filters.empty.noMatchSearch.invoice',
  },
};

/** The list's own text: spoken with several close names, the hint of a name, the cleared area's hint, "no match". */
export const smartSearchText = (list: SmartSearchList, text: keyof (typeof LIST_TEXTS)['grn'], params?: TranslationParams): string =>
  t(LIST_TEXTS[list][text], params);

/** The filter a name goes into: the list's Customer or Item picker. */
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
