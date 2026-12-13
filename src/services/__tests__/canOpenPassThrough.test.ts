/**
 * WH-551: Service mappers preserve `can_open` / `can_open_grn` booleans as sent (`false`, `true`) and leave
 * omitted/non-boolean values `undefined` (older backend fallback) rather than coercing them.
 */
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { mapBackendDispatch } from '@/services/dispatch-service';
import { getCustomerActivityDetail } from '@/services/reporting/customer-activity-service';
import { getCustomerDispatchActivity } from '@/services/reporting/dispatch-activity-service';
import type { BackendDispatchData } from '@/types/dispatch.types';

jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(),
  getStoredToken: jest.fn(async () => ({ isValid: true, type: 'custom', authToken: 'x' })),
}));

const CUSTOMER = 'cccccccc-1111-4222-8333-444444444444';
const RANGE = { fromDate: '2026-10-01', toDate: '2026-10-11' };
const rpc = jest.fn();

function dataOf<T>(result: { data?: T }): T {
  if (!result.data) throw new Error('the service answered without data');
  return result.data;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getAuthenticatedClient).mockResolvedValue({ rpc } as never);
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('mapBackendDispatch (dispatch-service.ts)', () => {
  it('preserves can_open_grn false, true, and omitted undefined without coercion', () => {
    const mapped = mapBackendDispatch({
      id: 'd1',
      disp_no: 'DD0001',
      customer_id: 'c1',
      customer_name: 'Example Customer',
      items: [
        { item_id: 'i1', item_name: 'Potatoes', disp_qty: 5, gr_no: 'A0010', grn_item_id: 'lot-1', can_open_grn: false },
        { item_id: 'i2', item_name: 'Onions', disp_qty: 3, gr_no: 'A0011', grn_item_id: 'lot-2', can_open_grn: true },
        { item_id: 'i3', item_name: 'Garlic', disp_qty: 2, gr_no: 'A0012', grn_item_id: 'lot-3' },
      ],
    } as BackendDispatchData);

    const items = mapped.items ?? [];
    expect(items[0].can_open_grn).toBe(false);
    expect(items[1].can_open_grn).toBe(true);
    expect(items[2].can_open_grn).toBeUndefined();
    expect('can_open_grn' in items[2]).toBe(false);
  });
});

describe('getCustomerActivityDetail (customer-activity-service.ts)', () => {
  it('preserves recent_dispatches[].can_open false, true, and omitted undefined', async () => {
    rpc.mockResolvedValue({
      error: null,
      data: {
        success: true,
        recent_dispatches: [
          { dispatch_id: 'd1', dispatch_no: 'D1', dispatch_date: '2026-10-07', total_qty: 10, can_open: false },
          { dispatch_id: 'd2', dispatch_no: 'D2', dispatch_date: '2026-10-08', total_qty: 20, can_open: true },
          { dispatch_id: 'd3', dispatch_no: 'D3', dispatch_date: '2026-10-09', total_qty: 30 },
        ],
      },
    });

    const data = dataOf(await getCustomerActivityDetail({ customerId: CUSTOMER, ...RANGE }));
    expect(data.recent_dispatches[0].can_open).toBe(false);
    expect(data.recent_dispatches[1].can_open).toBe(true);
    expect(data.recent_dispatches[2].can_open).toBeUndefined();
    expect('can_open' in data.recent_dispatches[2]).toBe(false);
  });

  it('safely normalizes malformed and partial recent_dispatches entries (WH-559)', async () => {
    rpc.mockResolvedValue({
      error: null,
      data: {
        success: true,
        recent_dispatches: [
          null,
          'bad',
          {
            dispatch_id: 123,
            dispatch_no: null,
            dispatch_date: 42,
            total_qty: '5',
            supervisor_name: 99,
            packaging: 7,
            can_open: 'yes',
          },
        ],
      },
    });

    const result = await getCustomerActivityDetail({ customerId: CUSTOMER, ...RANGE });
    expect(result.success).toBe(true);
    const rows = dataOf(result).recent_dispatches;
    expect(rows).toEqual([
      { dispatch_id: '', dispatch_no: '', dispatch_date: '', total_qty: 0, supervisor_name: '', packaging: undefined },
      { dispatch_id: '', dispatch_no: '', dispatch_date: '', total_qty: 0, supervisor_name: '', packaging: undefined },
      { dispatch_id: '', dispatch_no: '', dispatch_date: '', total_qty: 0, supervisor_name: '', packaging: undefined },
    ]);
    rows.forEach((row) => expect('can_open' in row).toBe(false));
  });
});

describe('getCustomerDispatchActivity (dispatch-activity-service.ts)', () => {
  it('preserves items[].can_open_grn false, true, and omitted undefined', async () => {
    rpc.mockResolvedValue({
      error: null,
      data: {
        success: true,
        summary: { total_dispatches: 1, total_quantity: 6 },
        dispatches: [
          {
            disp_id: 'd1',
            disp_no: 'D1',
            disp_date: '2026-10-05',
            total_qty: 6,
            items: [
              { item_name: 'Potato', qty: 1, source_grn: 'G-1', source_grn_id: 'g1', can_open_grn: false },
              { item_name: 'Onion', qty: 2, source_grn: 'G-2', source_grn_id: 'g2', can_open_grn: true },
              { item_name: 'Garlic', qty: 3, source_grn: 'G-3', source_grn_id: 'g3' },
            ],
          },
        ],
      },
    });

    const data = dataOf(await getCustomerDispatchActivity({ customerId: CUSTOMER, ...RANGE }));
    const items = data.dispatches[0].items;
    expect(items[0].can_open_grn).toBe(false);
    expect(items[1].can_open_grn).toBe(true);
    expect(items[2].can_open_grn).toBeUndefined();
    expect('can_open_grn' in items[2]).toBe(false);
  });

  it('safely normalizes malformed and partial dispatch items entries (WH-560)', async () => {
    rpc.mockResolvedValue({
      error: null,
      data: {
        success: true,
        summary: { total_dispatches: 1, total_quantity: 0 },
        dispatches: [
          {
            disp_id: 'd1',
            disp_no: 'D1',
            disp_date: '2026-10-05',
            total_qty: 0,
            items: [
              null,
              42,
              {
                item_name: 123,
                qty: '4',
                source_grn: null,
                source_grn_id: 99,
                weight: '10',
                orig_qty: '20',
                package_mark: 5,
                rack: false,
                packaging: 8,
                can_open_grn: 'no',
              },
            ],
          },
        ],
      },
    });

    const result = await getCustomerDispatchActivity({ customerId: CUSTOMER, ...RANGE });
    expect(result.success).toBe(true);
    const items = dataOf(result).dispatches[0].items;
    const emptyNormalized = {
      item_name: '',
      qty: 0,
      source_grn: '',
      source_grn_id: undefined,
      weight: undefined,
      orig_qty: undefined,
      package_mark: undefined,
      rack: undefined,
      packaging: undefined,
    };
    expect(items).toEqual([emptyNormalized, emptyNormalized, emptyNormalized]);
    items.forEach((item) => expect('can_open_grn' in item).toBe(false));
  });
});
