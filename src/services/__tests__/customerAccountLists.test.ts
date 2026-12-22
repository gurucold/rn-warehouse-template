import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { getAssignedCustomerDispatchList } from '../dispatch-service';
import { getAssignedCustomerInvoices } from '../invoice-service';
import { getGRNDispatches } from '../grn-detail-service';
import { clearCustomerHistoryCache, CUSTOMER_HISTORY_TTL_MS } from '../customerHistoryCache';
import { CUSTOMER_DISPATCH_MAX, CUSTOMER_DISPATCH_PARALLEL } from '../dispatch-service';
import { advanceSessionGeneration } from '@/config/sessionLifecycle';
import { resetRpcSupport } from '@/config/facilityRpcSupport';
import { saveOperatorServer } from '@/config/operatorServer';
import { setLanguage, t } from '@/i18n';

jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(),
  getSupabaseClient: jest.fn(),
  getSessionIdentity: jest.fn(async () => null),
}));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/slices/authSlice', () => ({ forceLogoutOnInvalidToken: jest.fn() }));

const CUSTOMER_A = 'customer-a';
const CUSTOMER_B = 'customer-b';

const dispatchRow = (id: string, dispNo: string, date: string, customerId: string, itemId: string) => ({
  id,
  disp_no: dispNo,
  disp_date: date,
  customer_id: customerId,
  customer_name: `Fictional ${customerId}`,
  items: [{ item_id: itemId, item_name: 'Fictional item', disp_qty: 10, weight: 50, gr_no: 'DV0001' }],
});

function mockClient(rpc: jest.Mock, customers: { id: string; name: string }[] = []) {
  const inFilter = jest.fn(async () => ({ data: customers, error: null }));
  (getAuthenticatedClient as jest.Mock).mockResolvedValue({
    rpc,
    from: jest.fn(() => ({ select: jest.fn(() => ({ in: inFilter })) })),
  });
}

const PGRST202 = {
  data: null,
  error: { code: 'PGRST202', message: 'Could not find the function in the schema cache' },
};

beforeEach(() => {
  jest.clearAllMocks();
  clearCustomerHistoryCache();
  resetRpcSupport();
});

afterEach(() => {
  setLanguage('en');
});

describe('dispatch list for a customer account (older server fallback)', () => {
  const rpc = jest.fn(async (name: string, args: { p_customer_id: string }) => {
    if (name === 'get_own_dispatch_list') return PGRST202;
    return {
      data: {
        success: true,
        data: {
          dispatches:
            args.p_customer_id === CUSTOMER_A
              ? // Dates deliberately do not follow the numbers, so a date sort and a
                // number sort give different orders.
                [dispatchRow('d1', 'DD0001', '2026-08-10', CUSTOMER_A, 'item-1'), dispatchRow('d3', 'DD0003', '2026-07-01', CUSTOMER_A, 'item-2')]
              : [dispatchRow('d2', 'DD0002', '2026-09-01', CUSTOMER_B, 'item-1')],
          pagination: { has_more: false },
        },
      },
      error: null,
    };
  });

  it('reads each assigned customer through the customer RPC and merges newest first', async () => {
    mockClient(rpc);
    const result = await getAssignedCustomerDispatchList([CUSTOMER_A, CUSTOMER_B]);
    expect(result.success).toBe(true);
    expect(rpc.mock.calls.map(call => call[0])).toEqual(['get_own_dispatch_list', 'get_customer_dispatch_list', 'get_customer_dispatch_list']);
    expect(result.data.dispatches.map(d => d.disp_no)).toEqual(['DD0002', 'DD0001', 'DD0003']);
    expect(result.data.pagination).toMatchObject({ total_count: 3, has_more: false });
  });

  it('sorts by number, filters by item and number range, and pages in the app', async () => {
    mockClient(rpc);
    const byNumber = await getAssignedCustomerDispatchList([CUSTOMER_A, CUSTOMER_B], {
      p_sort_by: 'disp_no',
      p_sort_order: 'asc',
      p_limit: 2,
    });
    expect(byNumber.data.dispatches.map(d => d.disp_no)).toEqual(['DD0001', 'DD0002']);
    expect(byNumber.data.pagination.has_more).toBe(true);
    const byNumberDescending = await getAssignedCustomerDispatchList([CUSTOMER_A, CUSTOMER_B], {
      p_sort_by: 'disp_no',
      p_sort_order: 'desc',
    });
    expect(byNumberDescending.data.dispatches.map(d => d.disp_no)).toEqual(['DD0003', 'DD0002', 'DD0001']);
    const byDateAscending = await getAssignedCustomerDispatchList([CUSTOMER_A, CUSTOMER_B], {
      p_sort_by: 'dispatch_date',
      p_sort_order: 'asc',
    });
    expect(byDateAscending.data.dispatches.map(d => d.disp_no)).toEqual(['DD0003', 'DD0001', 'DD0002']);

    const filtered = await getAssignedCustomerDispatchList([CUSTOMER_A, CUSTOMER_B], {
      p_filters: { item_ids: ['item-1'], disp_no_from: 'DD0002' },
    });
    expect(filtered.data.dispatches.map(d => d.disp_no)).toEqual(['DD0002']);
  });

  it('orders unusual dispatch numbers the way the backend does', async () => {
    const numbers = ['XYZ', 'I10', 'DD0003', 'I9', '77', 'Z0001', 'I2', 'I0001', 'D/2'];
    const mixed = jest.fn(async (name: string) => {
      if (name === 'get_own_dispatch_list') return PGRST202;
      return {
        data: {
          success: true,
          data: {
            dispatches: numbers.map((no, index) => dispatchRow(`m${index}`, no, '2026-08-01', CUSTOMER_A, 'item-1')),
            pagination: { has_more: false },
          },
        },
        error: null,
      };
    });
    mockClient(mixed);
    const ascending = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_sort_by: 'disp_no', p_sort_order: 'asc' });
    // One-letter prefixes first (Z before I), numbers as numbers, then every other form.
    expect(ascending.data.dispatches.map(d => d.disp_no)).toEqual(['Z0001', 'I0001', 'I2', 'I9', 'I10', '77', 'D/2', 'DD0003', 'XYZ']);
    // All on one day: the date sort falls back to the number, in the requested direction.
    const sameDayNewestFirst = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_sort_by: 'dispatch_date', p_sort_order: 'desc' });
    expect(sameDayNewestFirst.data.dispatches.map(d => d.disp_no)).toEqual(['XYZ', 'DD0003', 'D/2', '77', 'I10', 'I9', 'I2', 'I0001', 'Z0001']);
  });

  it('refuses a customer the account is not assigned to, without calling the server', async () => {
    mockClient(rpc);
    const result = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: { customer_ids: ['someone-else'] } });
    expect(result.success).toBe(false);
    expect(result.message).toBe('Customer access denied');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('reports an account with no assigned customer', async () => {
    mockClient(rpc);
    const result = await getAssignedCustomerDispatchList([]);
    expect(result.success).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('invoice list for a customer account', () => {
  const rpc = jest.fn(async (name: string, args: { p_customer_uuid: string }) => ({
    data: {
      success: true,
      data: {
        invoices:
          args.p_customer_uuid === CUSTOMER_A
            ? [
                { invoice_id: 'i1', invoice_number: '2026-0001', invoice_date: '2026-08-10', financial_year: '2026-2027', grn_ref: 'DV0001', grn_id: 'g1', total: 1906, labour: 360, discount: 0, tax_amount: 91, notes: null },
              ]
            : [
                { invoice_id: 'i2', invoice_number: '2026-0007', invoice_date: '2026-09-02', financial_year: '2026-2027', grn_ref: 'DV0005', grn_id: 'g5', total: 500, labour: 0, discount: 20, tax_amount: 25, notes: null },
              ],
      },
    },
    error: null,
  }));
  const customers = [
    { id: CUSTOMER_A, name: 'Fictional Agro' },
    { id: CUSTOMER_B, name: 'Fictional Traders' },
  ];

  it('reads the customer summary RPC with an explicit date range and fills the list row', async () => {
    mockClient(rpc, customers);
    const result = await getAssignedCustomerInvoices([CUSTOMER_A, CUSTOMER_B]);
    expect(result.success).toBe(true);
    expect(rpc).toHaveBeenCalledWith(
      'get_customer_invoice_summary',
      expect.objectContaining({ p_customer_uuid: CUSTOMER_A, p_from_date: '2000-01-01', p_to_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    );
    expect(result.data.invoices.map(invoice => invoice.invoice_id)).toEqual(['i2', 'i1']);
    expect(result.data.invoices[1]).toMatchObject({
      invoice_number: 1,
      inv_fin_year: 2026,
      financial_year: '2026-2027',
      total: 1906,
      customer: { id: CUSTOMER_A, name: 'Fictional Agro' },
      grn: { id: 'g1', gr_no: 'DV0001' },
    });
  });

  it('keeps cancelled_at of a cancelled invoice and leaves a live one without it', async () => {
    const cancelledRpc = jest.fn(async () => ({
      data: {
        success: true,
        data: {
          invoices: [
            { invoice_id: 'i1', invoice_number: '2026-0001', invoice_date: '2026-08-10', financial_year: '2026-2027', grn_ref: 'DV0001', grn_id: 'g1', total: 1906, labour: 360, discount: 0, tax_amount: 91, notes: null, cancelled_at: '2026-08-12T10:00:00Z' },
            { invoice_id: 'i2', invoice_number: '2026-0002', invoice_date: '2026-08-11', financial_year: '2026-2027', grn_ref: 'DV0002', grn_id: 'g2', total: 500, labour: 0, discount: 0, tax_amount: 25, notes: null },
          ],
        },
      },
      error: null,
    }));
    mockClient(cancelledRpc, customers);
    const result = await getAssignedCustomerInvoices([CUSTOMER_A]);
    const byId = Object.fromEntries(result.data.invoices.map(invoice => [invoice.invoice_id, invoice]));
    expect(byId.i1.cancelled_at).toBe('2026-08-12T10:00:00Z');
    expect(byId.i2.cancelled_at).toBeNull();
  });

  it('filters by invoice number and GRN number in the app', async () => {
    mockClient(rpc, customers);
    const byNumber = await getAssignedCustomerInvoices([CUSTOMER_A, CUSTOMER_B], { p_inv_no_from: 5 });
    expect(byNumber.data.invoices.map(invoice => invoice.invoice_id)).toEqual(['i2']);
    const byGrn = await getAssignedCustomerInvoices([CUSTOMER_A, CUSTOMER_B], { p_search_grn_no: 'dv0001' });
    expect(byGrn.data.invoices.map(invoice => invoice.invoice_id)).toEqual(['i1']);
  });

  it('refuses a customer the account is not assigned to, without calling the server', async () => {
    mockClient(rpc, customers);
    const result = await getAssignedCustomerInvoices([CUSTOMER_A], { p_customer_id: 'someone-else' });
    expect(result.success).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns the failure when the server refuses', async () => {
    mockClient(jest.fn(async () => ({ data: { success: false, error: 'Access denied' }, error: null })), customers);
    const result = await getAssignedCustomerInvoices([CUSTOMER_A]);
    expect(result.success).toBe(false);
    expect(result.message).toBe('Access denied');
    expect(result.data.invoices).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Review 2026-10-10, M2-4 / M4-2 / M2-10: what a customer account downloads
// ---------------------------------------------------------------------------
describe('how much of a customer history is downloaded', () => {
  /** A customer with `total` dispatches, DD0001 the oldest, served newest first, at most 100 a page. */
  const dispatchServer = (total: number) =>
    jest.fn(async (name: string, args: { p_customer_id: string; p_limit: number; p_offset: number }) => {
      if (name === 'get_own_dispatch_list') return PGRST202;
      const rows = [];
      for (let index = args.p_offset; index < Math.min(args.p_offset + args.p_limit, total); index++) {
        const number = total - index;
        const day = new Date(Date.UTC(2020, 0, number)).toISOString().slice(0, 10);
        rows.push(dispatchRow(`d${number}`, `DD${String(number).padStart(4, '0')}`, day, args.p_customer_id, 'item-1'));
      }
      return {
        data: { success: true, data: { dispatches: rows, pagination: { total_count: total, limit: args.p_limit, offset: args.p_offset, has_more: args.p_offset + rows.length < total } } },
        error: null,
      };
    });

  it('one customer, newest first, no filter: the server pages and counts', async () => {
    const rpc = dispatchServer(1200);
    mockClient(rpc);
    const third = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_limit: 20, offset: 40, p_filters: { search: '', item_ids: [] } });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('get_customer_dispatch_list', { p_customer_id: CUSTOMER_A, p_limit: 20, p_offset: 40, p_include_items: true });
    expect(third.data.dispatches).toHaveLength(20);
    expect(third.data.dispatches[0].disp_no).toBe('DD1160');
    expect(third.data.pagination).toMatchObject({ total_count: 1200, offset: 40, has_more: true });
  });

  it('a search reaches a dispatch older than the newest 1000 and says nothing is cut', async () => {
    const rpc = dispatchServer(1200);
    mockClient(rpc);
    const found = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: { search: 'DD0042' } });
    expect(found.data.dispatches.map(d => d.disp_no)).toEqual(['DD0042']);
    expect(found.data.pagination.total_count).toBe(1);
    expect(found.data.pagination.history_limit_reached).toBeUndefined();
    expect(rpc.mock.calls.filter(call => call[0] === 'get_customer_dispatch_list')).toHaveLength(12);
  });

  it('the next page, a sort, another search and the count use the history already collected', async () => {
    const rpc = dispatchServer(250);
    mockClient(rpc);
    const filters = { search: 'DD' };
    await getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: filters, p_limit: 20, offset: 0 });
    expect(rpc.mock.calls.filter(call => call[0] === 'get_customer_dispatch_list')).toHaveLength(3);
    const second = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: filters, p_limit: 20, offset: 20 });
    const sorted = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: filters, p_sort_by: 'disp_no', p_sort_order: 'asc' });
    const other = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: { search: 'DD0007' } });
    const count = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: filters, p_limit: 1, offset: 0 });
    expect(rpc.mock.calls.filter(call => call[0] === 'get_customer_dispatch_list')).toHaveLength(3);
    expect(second.data.dispatches[0].disp_no).toBe('DD0230');
    expect(sorted.data.dispatches[0].disp_no).toBe('DD0001');
    expect(other.data.dispatches.map(d => d.disp_no)).toEqual(['DD0007']);
    expect(count.data.pagination.total_count).toBe(250);
  });

  it('the list and its count asked at the same moment share one download', async () => {
    const rpc = dispatchServer(150);
    mockClient(rpc);
    const filters = { search: 'DD' };
    await Promise.all([
      getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: filters }),
      getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: filters, p_limit: 1 }),
    ]);
    expect(rpc.mock.calls.filter(call => call[0] === 'get_customer_dispatch_list')).toHaveLength(2);
  });

  it('pull to refresh, a new session and an old history read the server again', async () => {
    const rpc = dispatchServer(50);
    mockClient(rpc);
    const request = { p_filters: { search: 'DD' } };
    await getAssignedCustomerDispatchList([CUSTOMER_A], request);
    await getAssignedCustomerDispatchList([CUSTOMER_A], { ...request, p_fresh: true });
    expect(rpc.mock.calls.filter(call => call[0] === 'get_customer_dispatch_list')).toHaveLength(2);
    advanceSessionGeneration();
    await getAssignedCustomerDispatchList([CUSTOMER_A], request);
    expect(rpc.mock.calls.filter(call => call[0] === 'get_customer_dispatch_list')).toHaveLength(3);
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + CUSTOMER_HISTORY_TTL_MS + 1);
    await getAssignedCustomerDispatchList([CUSTOMER_A], request);
    clock.mockRestore();
    expect(rpc.mock.calls.filter(call => call[0] === 'get_customer_dispatch_list')).toHaveLength(4);
  });

  it('a failed collection is not kept', async () => {
    const refused = jest.fn(async (name: string) =>
      name === 'get_own_dispatch_list' ? PGRST202 : { data: { success: false, message: 'Customer access denied' }, error: null }
    );
    mockClient(refused);
    const request = { p_filters: { search: 'DD' } };
    expect((await getAssignedCustomerDispatchList([CUSTOMER_A], request)).success).toBe(false);
    const rpc = dispatchServer(5);
    mockClient(rpc);
    const result = await getAssignedCustomerDispatchList([CUSTOMER_A], request);
    expect(result.success).toBe(true);
    expect(result.data.pagination.total_count).toBe(5);
  });

  it('says so when the collection stops at its upper bound', async () => {
    const rpc = dispatchServer(CUSTOMER_DISPATCH_MAX + 500);
    mockClient(rpc);
    const result = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: { search: 'DD' } });
    expect(rpc.mock.calls.filter(call => call[0] === 'get_customer_dispatch_list')).toHaveLength(CUSTOMER_DISPATCH_MAX / 100);
    expect(result.data.pagination.history_limit_reached).toBe(true);
  });

  // RM-5: with the bound at 10,000 the pages must not be fetched one after another.
  it('collects a long history a few pages at a time, complete and in order', async () => {
    const server = dispatchServer(6000);
    let inFlight = 0;
    let most = 0;
    let rounds = 0;
    const rpc = jest.fn(async (name: string, args: { p_customer_id: string; p_limit: number; p_offset: number }) => {
      if (name === 'get_own_dispatch_list') return PGRST202;
      if (inFlight === 0) rounds += 1;
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise(resolve => setTimeout(resolve, 1));
      inFlight -= 1;
      return server(name, args);
    });
    mockClient(rpc);
    const result = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_limit: 20, offset: 5980, p_filters: { search: 'DD' } });
    expect(rpc.mock.calls.filter(call => call[0] === 'get_customer_dispatch_list')).toHaveLength(60);
    expect(most).toBe(CUSTOMER_DISPATCH_PARALLEL);
    // One request to learn the size, then 59 pages five at a time.
    expect(rounds).toBe(13);
    expect(result.data.pagination.total_count).toBe(6000);
    expect(result.data.pagination.history_limit_reached).toBeFalsy();
    // The oldest twenty close the list: nothing was lost or doubled on the way.
    expect(result.data.dispatches.map(dispatch => dispatch.disp_no)).toEqual(
      Array.from({ length: 20 }, (_, index) => `DD${String(20 - index).padStart(4, '0')}`)
    );
  });

  it('a page that fails while collecting fails the list, and a row that came twice is kept once', async () => {
    const server = dispatchServer(250);
    const failing = jest.fn(async (name: string, args: { p_customer_id: string; p_limit: number; p_offset: number }) =>
      name === 'get_own_dispatch_list'
        ? PGRST202
        : args.p_offset === 200
          ? { data: null, error: { message: 'TypeError: Network request failed' } }
          : server(name, args));
    mockClient(failing as never);
    expect((await getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: { search: 'DD' } })).success).toBe(false);

    // A dispatch created between two pages moves every later row by one.
    const shifted = jest.fn(async (name: string, args: { p_customer_id: string; p_limit: number; p_offset: number }) =>
      name === 'get_own_dispatch_list'
        ? PGRST202
        : server(name, { ...args, p_offset: args.p_offset === 0 ? 0 : args.p_offset - 1 }));
    mockClient(shifted as never);
    const result = await getAssignedCustomerDispatchList([CUSTOMER_B], { p_limit: 100, p_filters: { search: 'DD' } });
    // 251 rows arrive (DD0151 twice); 250 different dispatches are listed.
    expect(shifted.mock.calls.filter(call => call[0] === 'get_customer_dispatch_list')).toHaveLength(3);
    expect(result.data.pagination.total_count).toBe(250);
    expect(new Set(result.data.dispatches.map(dispatch => dispatch.id)).size).toBe(result.data.dispatches.length);
  });

  const invoiceServer = () =>
    jest.fn(async (_name: string, args: { p_customer_uuid: string }) => ({
      data: {
        success: true,
        data: {
          invoices: Array.from({ length: 45 }, (_, index) => ({
            invoice_id: `${args.p_customer_uuid}-i${index + 1}`, invoice_number: `2026-${String(index + 1).padStart(4, '0')}`,
            invoice_date: `2026-08-${String((index % 28) + 1).padStart(2, '0')}`, financial_year: '2026-2027',
            grn_ref: `DV${String(index + 1).padStart(4, '0')}`, grn_id: `g${index + 1}`, total: 100 + index, labour: 0, discount: 0, tax_amount: 0, notes: null,
          })),
        },
      },
      error: null,
    }));
  const names = { [CUSTOMER_A]: 'Fictional Agro', [CUSTOMER_B]: 'Fictional Traders' };

  it('invoices: pages, a sort, a search and the count come from one download per customer', async () => {
    const rpc = invoiceServer();
    mockClient(rpc);
    const first = await getAssignedCustomerInvoices([CUSTOMER_A, CUSTOMER_B], { customerNames: names, p_limit: 20, p_offset: 0 });
    expect(rpc).toHaveBeenCalledTimes(2);
    const [second, sorted, searched, count] = await Promise.all([
      getAssignedCustomerInvoices([CUSTOMER_A, CUSTOMER_B], { customerNames: names, p_limit: 20, p_offset: 20 }),
      getAssignedCustomerInvoices([CUSTOMER_A, CUSTOMER_B], { customerNames: names, p_sort_field: 'total', p_sort_direction: 'asc' }),
      getAssignedCustomerInvoices([CUSTOMER_A, CUSTOMER_B], { customerNames: names, p_search: 'DV0045' }),
      getAssignedCustomerInvoices([CUSTOMER_A, CUSTOMER_B], { customerNames: names, p_limit: 1, p_offset: 0 }),
    ]);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(first.data.pagination).toMatchObject({ total_count: 90, has_more: true });
    expect(second.data.invoices).toHaveLength(20);
    expect(sorted.data.invoices[0].total).toBe(100);
    expect(searched.data.invoices.map(invoice => invoice.grn.gr_no)).toEqual(['DV0045', 'DV0045']);
    expect(count.data.pagination.total_count).toBe(90);
    expect(first.data.invoices[0].customer.name).toMatch(/^Fictional/);
    await getAssignedCustomerInvoices([CUSTOMER_A, CUSTOMER_B], { customerNames: names, p_fresh: true });
    expect(rpc).toHaveBeenCalledTimes(4);
  });

  it('invoices: the upper date bound does not depend on the device date (M2-10)', async () => {
    const rpc = invoiceServer();
    mockClient(rpc);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2020, 0, 1));
    await getAssignedCustomerInvoices([CUSTOMER_A], { customerNames: names });
    clock.mockRestore();
    expect(rpc).toHaveBeenCalledWith('get_customer_invoice_summary', {
      p_customer_uuid: CUSTOMER_A, p_from_date: '2000-01-01', p_to_date: '2999-12-31', p_with_lines: false,
    });
  });

  it('invoices: a refused read is not kept', async () => {
    mockClient(jest.fn(async () => ({ data: { success: false, error: 'Access denied' }, error: null })));
    expect((await getAssignedCustomerInvoices([CUSTOMER_A], { customerNames: names })).success).toBe(false);
    const rpc = invoiceServer();
    mockClient(rpc);
    expect((await getAssignedCustomerInvoices([CUSTOMER_A], { customerNames: names })).data.pagination.total_count).toBe(45);
  });
});

// ---------------------------------------------------------------------------
// WH-766: server-side customer dispatch paging, invoices without lines, and
// all-lots GRN dispatches — plus clean PGRST202 fallback on older servers.
// ---------------------------------------------------------------------------
describe('WH-766: customer lists and GRN dispatches', () => {
  const SERVER = {
    origin: 'https://facility.example.test',
    instanceId: 'wh766-instance',
    displayName: 'Fictional Cold Store',
    companyName: 'Fictional Cold Store',
  };

  beforeEach(async () => {
    await saveOperatorServer(SERVER);
    resetRpcSupport();
    advanceSessionGeneration();
  });

  it('sends single-business and multi-business search, filter, sort and pagination to get_own_dispatch_list', async () => {
    const rpc = jest.fn(async (name: string, args: { p_filters: Record<string, unknown>; p_limit: number; p_offset: number }) => {
      expect(name).toBe('get_own_dispatch_list');
      return {
        data: {
          success: true,
          data: {
            dispatches: [dispatchRow('d10', 'DD0010', '2026-09-10', CUSTOMER_A, 'item-1')],
            pagination: { total_count: 42, limit: args.p_limit, offset: args.p_offset, has_more: true },
          },
        },
        error: null,
      };
    });
    mockClient(rpc);

    const single = await getAssignedCustomerDispatchList([CUSTOMER_A], {
      p_filters: { search: 'DD0010', item_ids: ['item-1'] },
      p_sort_by: 'disp_no',
      p_sort_order: 'asc',
      p_limit: 20,
      offset: 20,
    });
    expect(single.success).toBe(true);
    expect(rpc).toHaveBeenLastCalledWith('get_own_dispatch_list', {
      p_filters: { search: 'DD0010', item_ids: ['item-1'], customer_ids: [CUSTOMER_A] },
      p_sort_by: 'disp_no',
      p_sort_order: 'asc',
      p_limit: 20,
      p_offset: 20,
      p_include_items: true,
    });
    expect(single.data.pagination).toMatchObject({ total_count: 42, limit: 20, offset: 20, has_more: true });
    expect(single.data.user_access.accessible_customers).toBe(1);
    expect(single.data.filters.sort_order).toBe('asc');

    const multi = await getAssignedCustomerDispatchList([CUSTOMER_A, CUSTOMER_B], {
      p_limit: 10,
      offset: 0,
    });
    expect(multi.success).toBe(true);
    expect(rpc).toHaveBeenLastCalledWith('get_own_dispatch_list', {
      p_filters: { customer_ids: [CUSTOMER_A, CUSTOMER_B] },
      p_sort_by: 'dispatch_date',
      p_sort_order: 'desc',
      p_limit: 10,
      p_offset: 0,
      p_include_items: true,
    });
    expect(multi.data.user_access.accessible_customers).toBe(2);
  });

  it('bypasses get_own_dispatch_list when a received-quantity filter (qty_min / qty_max) is active', async () => {
    const rpc = jest.fn(async (name: string) => {
      if (name === 'get_own_dispatch_list') throw new Error('must not call get_own_dispatch_list');
      return {
        data: {
          success: true,
          data: { dispatches: [dispatchRow('d1', 'DD0001', '2026-08-10', CUSTOMER_A, 'item-1')], pagination: { has_more: false } },
        },
        error: null,
      };
    });
    mockClient(rpc);
    const result = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: { qty_min: 5 } });
    expect(result.success).toBe(true);
    expect(rpc.mock.calls.map(call => call[0])).toEqual(['get_customer_dispatch_list']);
  });

  it('handles connection failure mid-search on get_own_dispatch_list cleanly with empty data', async () => {
    const rpc = jest.fn(async () => ({ data: null, error: { message: 'TypeError: Network request failed' } }));
    mockClient(rpc);
    const result = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: { search: 'DD0099' } });
    expect(result.success).toBe(false);
    expect(result.data.dispatches).toEqual([]);
    expect(result.data.pagination.total_count).toBe(0);
  });

  it('preserves can_open_grn and other-customer line isolation from get_own_dispatch_list', async () => {
    const rpc = jest.fn(async () => ({
      data: {
        success: true,
        data: {
          dispatches: [
            {
              id: 'd-cross',
              disp_no: 'DD0501',
              disp_date: '2026-09-12',
              customer_id: CUSTOMER_A,
              customer_name: 'Fictional Agro',
              items: [
                {
                  item_id: 'item-1',
                  item_name: 'Fictional Rice',
                  disp_qty: 12,
                  weight: 50,
                  gr_no: 'DV0999',
                  grn_id: null,
                  grn_qty: undefined,
                  grn_customer_id: CUSTOMER_B,
                  grn_customer_name: 'Other Fictional Firm',
                  can_open_grn: false,
                },
              ],
            },
          ],
          pagination: { total_count: 1, limit: 20, offset: 0, has_more: false },
        },
      },
      error: null,
    }));
    mockClient(rpc);

    const result = await getAssignedCustomerDispatchList([CUSTOMER_A], { p_filters: { search: 'DD0501' } });
    expect(result.success).toBe(true);
    const line = result.data.dispatches[0].items?.[0];
    expect(line).toMatchObject({
      can_open_grn: false,
      grn_customer_id: CUSTOMER_B,
      grn_customer_name: 'Other Fictional Firm',
      grn_id: null,
    });
    expect(line?.grn_qty).toBeUndefined();
  });

  it('falls back on PGRST202 for get_own_dispatch_list and remembers it for the facility', async () => {
    const rpc = jest.fn(async (name: string, args: { p_customer_id?: string }) => {
      if (name === 'get_own_dispatch_list') return PGRST202;
      return {
        data: {
          success: true,
          data: {
            dispatches: [dispatchRow(`d-${args.p_customer_id}`, args.p_customer_id === CUSTOMER_A ? 'DD0001' : 'DD0002', '2026-08-10', String(args.p_customer_id), 'item-1')],
            pagination: { has_more: false },
          },
        },
        error: null,
      };
    });
    mockClient(rpc);

    const first = await getAssignedCustomerDispatchList([CUSTOMER_A, CUSTOMER_B], { p_filters: { search: 'DD' } });
    expect(first.success).toBe(true);
    expect(first.data.dispatches.map(d => d.disp_no)).toEqual(['DD0002', 'DD0001']);
    expect(rpc.mock.calls.filter(call => call[0] === 'get_own_dispatch_list')).toHaveLength(1);

    rpc.mockClear();
    const second = await getAssignedCustomerDispatchList([CUSTOMER_A, CUSTOMER_B], { p_filters: { search: 'DD0001' } });
    expect(second.success).toBe(true);
    expect(second.data.dispatches.map(d => d.disp_no)).toEqual(['DD0001']);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('falls back on PGRST202 for get_customer_invoice_summary p_with_lines and remembers it for the facility', async () => {
    const rpc = jest.fn(async (_name: string, args: { p_customer_uuid: string; p_with_lines?: boolean }) => {
      if ('p_with_lines' in args) return PGRST202;
      return {
        data: {
          success: true,
          data: {
            invoices: [
              {
                invoice_id: `inv-${args.p_customer_uuid}`,
                invoice_number: '2026-0001',
                invoice_date: '2026-08-10',
                financial_year: '2026-2027',
                grn_ref: 'DV0001',
                grn_id: 'g1',
                total: 1000,
                labour: 0,
                discount: 0,
                tax_amount: 0,
                notes: null,
              },
            ],
          },
        },
        error: null,
      };
    });
    mockClient(rpc, [{ id: CUSTOMER_A, name: 'Fictional Agro' }, { id: CUSTOMER_B, name: 'Fictional Traders' }]);

    const first = await getAssignedCustomerInvoices([CUSTOMER_A]);
    expect(first.success).toBe(true);
    expect(first.data.invoices[0].invoice_id).toBe(`inv-${CUSTOMER_A}`);
    expect(rpc.mock.calls.map(call => call[1])).toEqual([
      { p_customer_uuid: CUSTOMER_A, p_from_date: '2000-01-01', p_to_date: '2999-12-31', p_with_lines: false },
      { p_customer_uuid: CUSTOMER_A, p_from_date: '2000-01-01', p_to_date: '2999-12-31' },
    ]);

    rpc.mockClear();
    const second = await getAssignedCustomerInvoices([CUSTOMER_B]);
    expect(second.success).toBe(true);
    expect(second.data.invoices[0].invoice_id).toBe(`inv-${CUSTOMER_B}`);
    expect(rpc.mock.calls.map(call => call[1])).toEqual([
      { p_customer_uuid: CUSTOMER_B, p_from_date: '2000-01-01', p_to_date: '2999-12-31' },
    ]);
  });

  it('falls back on PGRST202 for get_grn_dispatches to per-lot get_grn_item_dispatches and remembers it', async () => {
    const rpc = jest.fn(async (name: string, args: { p_grn_item_id?: string }) => {
      if (name === 'get_grn_dispatches') return PGRST202;
      return {
        data: {
          success: true,
          data: {
            dispatches: [{ id: `disp-${args.p_grn_item_id}`, disp_no: `DD-${args.p_grn_item_id}` }],
            summary: { total_dispatches: 1, total_dispatched_qty: 5, remaining_stock: 10 },
          },
        },
        error: null,
      };
    });
    mockClient(rpc);

    const first = await getGRNDispatches('grn-1', ['lot-1', 'lot-2']);
    expect(first).toHaveLength(2);
    expect(first[0]).toMatchObject({ success: true, data: { dispatches: [{ id: 'disp-lot-1' }] } });
    expect(first[1]).toMatchObject({ success: true, data: { dispatches: [{ id: 'disp-lot-2' }] } });
    expect(rpc.mock.calls.map(call => call[0])).toEqual(['get_grn_dispatches', 'get_grn_item_dispatches', 'get_grn_item_dispatches']);

    rpc.mockClear();
    const second = await getGRNDispatches('grn-1', ['lot-3']);
    expect(second[0]).toMatchObject({ success: true, data: { dispatches: [{ id: 'disp-lot-3' }] } });
    expect(rpc.mock.calls.map(call => call[0])).toEqual(['get_grn_item_dispatches']);
  });

  it('handles a lot missing from get_grn_dispatches gracefully without breaking the other lots', async () => {
    const rpc = jest.fn(async () => ({
      data: {
        success: true,
        data: {
          items: [
            {
              grn_item_id: 'lot-1',
              dispatches: [{ id: 'disp-1', disp_no: 'DD0001' }],
              summary: { total_dispatches: 1, total_dispatched_qty: 10, remaining_stock: 90 },
            },
          ],
        },
      },
      error: null,
    }));
    mockClient(rpc);

    const results = await getGRNDispatches('grn-1', ['lot-1', 'lot-missing']);
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ success: true, data: { dispatches: [{ id: 'disp-1', disp_no: 'DD0001' }] } });
    expect(results[1]).toMatchObject({ success: false, error: 'NOT_FOUND', message: t('errors.parsed.itemNotFound') });
    expect(results[1].message).toBe('The requested item was not found.');

    setLanguage('gu');
    const guResults = await getGRNDispatches('grn-1', ['lot-1', 'lot-missing']);
    expect(guResults[1]).toMatchObject({ success: false, error: 'NOT_FOUND', message: t('errors.parsed.itemNotFound') });
    expect(guResults[1].message).toBe('તમે માગેલી માહિતી મળી નથી.');
  });

  it('WH-766 r1: keeps valid lots when get_grn_dispatches returns a null or malformed entry', async () => {
    const rpc = jest.fn(async () => ({
      data: {
        success: true,
        data: {
          items: [
            {
              grn_item_id: 'lot-1',
              dispatches: [{ id: 'disp-1', disp_no: 'DD0001' }],
              summary: { total_dispatches: 1, total_dispatched_qty: 10, remaining_stock: 90 },
            },
            null,
            {
              grn_item_id: 'lot-malformed',
              dispatches: null,
              summary: { total_dispatches: 0, total_dispatched_qty: 0, remaining_stock: 0 },
            },
            {
              grn_item_id: 'lot-3',
              dispatches: [{ id: 'disp-3', disp_no: 'DD0003' }],
              summary: { total_dispatches: 1, total_dispatched_qty: 4, remaining_stock: 16 },
            },
          ],
        },
      },
      error: null,
    }));
    mockClient(rpc);

    const results = await getGRNDispatches('grn-1', ['lot-1', 'lot-null', 'lot-malformed', 'lot-3']);
    expect(results).toHaveLength(4);
    expect(results[0]).toMatchObject({ success: true, data: { dispatches: [{ id: 'disp-1', disp_no: 'DD0001' }] } });
    expect(results[1]).toMatchObject({ success: false, error: 'NOT_FOUND', message: t('errors.parsed.itemNotFound') });
    expect(results[2]).toMatchObject({ success: false, error: 'NOT_FOUND', message: t('errors.parsed.itemNotFound') });
    expect(results[3]).toMatchObject({ success: true, data: { dispatches: [{ id: 'disp-3', disp_no: 'DD0003' }] } });
  });
});
