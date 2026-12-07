/**
 * Customer dues report (WH-155, WH-502): search by customer name, sort by due
 * amounts or name, and optionally filter to customers with lots without a rate.
 */
import { t } from '@/i18n';
import type { CustomerDuesRow, InvoicesBasis } from '@/services/reporting/statement-service';
import { matchesSearch } from '@/features/filters/searchMatch';
import type { FilterFieldDef, FilterListConfig } from '@/features/filters/types';
import { reportView, sortRows, type ReportRequest, type ReportView } from './shared';

export type CustomerDuesView = ReportView & { lotsWithoutRate: boolean };
export type CustomerDuesRequest = ReportRequest<{ lotsWithoutRate: boolean }>;

const LOTS_WITHOUT_RATE_KEY = 'lotsWithoutRate';

const LOTS_WITHOUT_RATE_FIELD: FilterFieldDef = {
  kind: 'toggle',
  key: LOTS_WITHOUT_RATE_KEY,
  get label() { return t('reports.dues.lotsWithoutRate'); },
  icon: 'alert-outline',
};

/**
 * Filter configuration for Customer dues. `basis` chooses the invoices figure's
 * own label ("Due on invoices" or "Invoiced"); `hasLotsWithoutRate` shows the
 * "Lots with no rate" fast filter only when the facility has unrated lots.
 */
export function customerDuesConfig(basis: InvoicesBasis, hasLotsWithoutRate: boolean): FilterListConfig<CustomerDuesRequest> {
  const config: FilterListConfig<CustomerDuesRequest> = {
    listKey: 'report-customer-dues',
    get title() { return t('reports.titles.customerDues'); },
    noun: ['customer', 'customers'],
    search: { get placeholder() { return t('reports.components.searchCustomers'); }, dates: false, range: null },
    sort: {
      options: [
        { field: 'mostDue', get label() { return t('reports.dues.sortMostDue'); }, kind: 'amount' },
        {
          field: 'invoices',
          get label() { return basis === 'due' ? t('reports.statement.dueOnInvoices') : t('reports.grnActivity.invoiced'); },
          kind: 'amount',
        },
        { field: 'notInvoicedLeft', get label() { return t('reports.statement.notInvoicedLeft'); }, kind: 'amount' },
        { field: 'notInvoicedInStore', get label() { return t('reports.statement.notInvoicedInStore'); }, kind: 'amount' },
        { field: 'name', get label() { return t('common.customer'); }, kind: 'text' },
      ],
      default: { field: 'mostDue', order: 'desc' },
    },
    fields: hasLotsWithoutRate ? [LOTS_WITHOUT_RATE_FIELD] : [],
    fastFilters: hasLotsWithoutRate ? [LOTS_WITHOUT_RATE_KEY] : [],
    toRequest: (values, sort) => ({
      view: {
        ...reportView(config, values, sort),
        lotsWithoutRate: hasLotsWithoutRate && values[LOTS_WITHOUT_RATE_KEY] === true,
      },
    }),
  };
  return config;
}

/** The customers left after search and the "Lots with no rate" toggle, in the chosen order. */
export function customerDuesView(rows: readonly CustomerDuesRow[], view: CustomerDuesView): CustomerDuesRow[] {
  const filtered = rows.filter(row => {
    if (view.lotsWithoutRate && row.lots_without_rate <= 0) return false;
    return matchesSearch(view.words, [row.name]);
  });
  if (!view.sort || view.sort.field === 'mostDue') {
    // "Most due" keeps the server's order (due on invoices + goods that have left, then goods in store, then name).
    return view.sort?.order === 'asc' ? [...filtered].reverse() : filtered;
  }
  return sortRows(
    filtered,
    view.sort,
    {
      invoices: row => row.invoices_amount,
      notInvoicedLeft: row => row.not_invoiced_left,
      notInvoicedInStore: row => row.not_invoiced_in_store,
      name: row => row.name,
    },
    row => row.name
  );
}
