/**
 * WH-537 & WH-553: a saved dispatch line knows whose goods it is. `get_dispatch_details` sends the GRN's customer id in
 * `grn_details.customer_id`; the loaded line keeps it as `grns_customer_id` (so "Goods of ..." can be shown), and an older
 * server that sends none leaves `grns_customer_id` undefined (never defaulting to `header.customer_id`), so switching the
 * dispatch customer keeps the unmarked line unmarked. Only the facility's `rpc` is a stand-in.
 */
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { isOtherCustomersStock } from '@/features/dispatch/utils/lotOwnership';
import { loadDispatchData } from '../dispatchFormService';

jest.mock('@/config/supabaseConfig', () => ({
  beginOperatorMutation: jest.fn(() => jest.fn()),
  getAuthenticatedClient: jest.fn(),
  getCurrentConfig: () => ({ url: 'https://facility.invalid', anonKey: 'anon' }),
}));

const DISPATCH_CUSTOMER = '33333333-2222-4333-8444-555555555555';
const OWNER = '88888888-2222-4333-8444-555555555555';

const line = (id: string, grnDetails: Record<string, unknown>) => ({
  id,
  grn_item_id: `lot-${id}`,
  disp_qty: 5,
  grn_details: { id: `grn-${id}`, gr_no: 'A0244', date: '2026-11-10', customer_name: 'Fictional Stores', ...grnDetails },
  grn_item_details: { item_name: 'Potatoes', qty: 20, stock: 10 },
  item_details: { id: 'i1' },
});

const load = async (items: unknown[]) => {
  const rpc = jest.fn(async () => ({
    data: {
      success: true,
      data: { dispatch: { disp_no: 'I0001', disp_date: '2026-11-11', customer_id: DISPATCH_CUSTOMER, customer_name: 'Example Traders', items } },
    },
    error: null,
  }));
  jest.mocked(getAuthenticatedClient).mockResolvedValue({ rpc } as never);
  const result = await loadDispatchData('d1');
  return result.data!.items;
};

beforeEach(() => {
  for (const method of ['log', 'warn', 'error', 'info'] as const) jest.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

it("takes a line's customer from the GRN's customer_id, so a line of another customer's GRN is known as such", async () => {
  const items = await load([line('a', { customer_id: OWNER }), line('b', { customer_id: DISPATCH_CUSTOMER })]);

  expect(items.map((item) => [item.unique_id, item.grns_customer_id, item.grns_customer_name])).toEqual([
    ['a', OWNER, 'Fictional Stores'],
    ['b', DISPATCH_CUSTOMER, 'Fictional Stores'],
  ]);
});

it("an older server that sends no customer_id leaves grns_customer_id undefined and unmarked even if dispatch customer changes (WH-553)", async () => {
  const items = await load([line('a', {}), line('b', { customer_id: '' }), line('c', { customer_id: OWNER })]);

  expect(items[0].grns_customer_id).toBeUndefined();
  expect(items[1].grns_customer_id).toBeUndefined();
  expect(items[2].grns_customer_id).toBe(OWNER);

  // Unmarked against initial dispatch customer AND after switching dispatch customer to OWNER:
  expect(isOtherCustomersStock(DISPATCH_CUSTOMER, items[0].grns_customer_id)).toBe(false);
  expect(isOtherCustomersStock(OWNER, items[0].grns_customer_id)).toBe(false);
  expect(isOtherCustomersStock(DISPATCH_CUSTOMER, items[1].grns_customer_id)).toBe(false);
  expect(isOtherCustomersStock(OWNER, items[1].grns_customer_id)).toBe(false);

  // Marked line with present grn_details.customer_id stays marked against DISPATCH_CUSTOMER and clears only when switched to OWNER:
  expect(isOtherCustomersStock(DISPATCH_CUSTOMER, items[2].grns_customer_id)).toBe(true);
  expect(isOtherCustomersStock(OWNER, items[2].grns_customer_id)).toBe(false);
});
