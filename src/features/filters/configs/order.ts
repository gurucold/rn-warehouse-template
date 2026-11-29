/**
 * Search of the Orders list. It has no filter chip: the list always asks for orders with items (WH-439).
 *
 * The backend has one fixed order for orders, so this list has no sort and no "Sort and filter" page: the search
 * field is all there is. Orders show no date or number, so nothing typed is read as a date or range.
 */
import { normalizeDigits, t } from '@/i18n';
import type { OrderFilters } from '@/types/order.types';
import type { FilterListConfig } from '../types';

export type OrderListRequest = Pick<OrderFilters, 'has_items' | 'search'>;

const toRequest: FilterListConfig<OrderListRequest>['toRequest'] = values => {
  const request: OrderListRequest = { has_items: true };
  if (typeof values.search === 'string' && values.search.trim()) request.search = normalizeDigits(values.search).trim().split(/\s+/).join(' ');
  return request;
};

// This list has no page for results, so no result count is ever asked for.
const noCount = async () => {
  throw new Error('The order list has no result count');
};

export const ORDER_FILTERS: FilterListConfig<OrderListRequest> = {
  listKey: 'order-list',
  // Labels are getters so they follow the app's language (see FieldBase in ../types).
  get title() { return t('filters.list.order.title'); },
  noun: ['order', 'orders'],
  search: { get placeholder() { return t('filters.list.order.search'); }, dates: false, range: null },
  fields: [],
  fastFilters: [],
  toRequest,
  fetchCount: noCount,
};
