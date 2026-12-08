/**
 * WH-537: "Choose goods" reaches other customers' GRNs with a second read of `goodsreceived`: the same number pattern as the
 * customer's own search, only GRNs with stock that are not deleted, never the dispatch customer's, newest number first, at
 * most 20, each with the owner's id and name. Only the facility's query builder is a stand-in.
 */
import * as grnDetailService from '../grnDetailService';

type OtherGrn = { id: string; gr_no: string; date: string; customer_id: string; customer_name: string };
type SearchOther = (query: string, customerId: string, options?: { startsWith?: string }) => Promise<OtherGrn[]>;
// Looked up by name so that this file type-checks before the function exists.
const searchOtherCustomersGRNs = (grnDetailService as unknown as { searchOtherCustomersGRNs: SearchOther }).searchOtherCustomersGRNs;

const calls: Array<[string, ...unknown[]]> = [];
let mockRows: unknown[] = [];
let mockError: { message: string } | null = null;
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: async () => {
    // A PostgREST query builder: every call returns the builder, awaiting it gives the rows.
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'ilike', 'order', 'limit', 'eq', 'neq', 'not', 'is']) {
      builder[method] = (...args: unknown[]) => {
        calls.push([method, ...args]);
        return builder;
      };
    }
    builder.then = (resolve: (value: unknown) => void) =>
      resolve(mockError ? { data: null, error: mockError } : { data: mockRows, error: null });
    return {
      from: (table: string) => {
        calls.push(['from', table]);
        return builder;
      },
    };
  },
}));

const DISPATCH_CUSTOMER = '33333333-2222-4333-8444-555555555555';
const OWNER = '88888888-2222-4333-8444-555555555555';

/** The query leaves out the dispatch customer's own GRNs, whether written as `neq` or as `not(..., 'eq', ...)`. */
const excludesDispatchCustomer = () =>
  calls.some(
    (call) =>
      (call[0] === 'neq' && call[1] === 'customer_id' && call[2] === DISPATCH_CUSTOMER) ||
      (call[0] === 'not' && call[1] === 'customer_id' && call[2] === 'eq' && call[3] === DISPATCH_CUSTOMER)
  );

describe('searchOtherCustomersGRNs', () => {
  beforeEach(() => {
    calls.length = 0;
    mockError = null;
    mockRows = [{ id: 'grn-9', gr_no: 'A0244', date: '2026-11-10', customer_id: OWNER, customer_name: 'Fictional Stores', extra: 'x' }];
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it("reads goodsreceived for GRNs with stock that are not deleted and are not the dispatch customer's", async () => {
    const results = await searchOtherCustomersGRNs('244', DISPATCH_CUSTOMER);

    expect(calls).toContainEqual(['from', 'goodsreceived']);
    expect(calls).toContainEqual(['ilike', 'gr_no', '%244%']);
    expect(calls).toContainEqual(['eq', 'out_of_stock', false]);
    expect(calls).toContainEqual(['is', 'deleted_at', null]);
    expect(excludesDispatchCustomer()).toBe(true);
    // Never narrowed to one customer: the dispatch customer is excluded, not asked for.
    expect(calls.filter((call) => call[0] === 'eq' && call[1] === 'customer_id')).toEqual([]);
    expect(results).toEqual([{ id: 'grn-9', gr_no: 'A0244', date: '2026-11-10', customer_id: OWNER, customer_name: 'Fictional Stores' }]);
  });

  it('asks for the GRN id, number, date and the owner (id and name), newest number first, at most 20', async () => {
    await searchOtherCustomersGRNs('244', DISPATCH_CUSTOMER);

    const select = calls.find((call) => call[0] === 'select');
    const columns = String(select?.[1]).split(',').map((column) => column.trim());
    expect(columns).toEqual(expect.arrayContaining(['id', 'gr_no', 'date', 'customer_id', 'customer_name']));
    expect(calls).toContainEqual(['order', 'gr_no', { ascending: false }]);
    expect(calls).toContainEqual(['limit', 20]);
  });

  it.each([
    ['D0102', 'D', 'D%0102%'],
    ['DV0102', 'D', 'D%V0102%'],
  ])('with a prefix button tapped, %s after %s is searched as %s, as the own search does', async (typed, prefix, pattern) => {
    await searchOtherCustomersGRNs(typed, DISPATCH_CUSTOMER, { startsWith: prefix });

    expect(calls).toContainEqual(['ilike', 'gr_no', pattern]);
  });

  it('searches letters then digits the way the own search does', async () => {
    await searchOtherCustomersGRNs('D0102', DISPATCH_CUSTOMER);

    expect(calls).toContainEqual(['ilike', 'gr_no', '%D%0102%']);
  });

  it('keeps two GRNs that hold the same number apart by their ids', async () => {
    mockRows = [
      { id: 'grn-1', gr_no: 'A0244', date: '2026-11-10', customer_id: OWNER, customer_name: 'Fictional Stores' },
      { id: 'grn-2', gr_no: 'A0244', date: '2026-11-12', customer_id: 'ffffffff-2222-4333-8444-555555555555', customer_name: 'Sample Merchants' },
    ];

    const results = await searchOtherCustomersGRNs('244', DISPATCH_CUSTOMER);

    expect(results.map((grn) => [grn.id, grn.gr_no, grn.customer_name])).toEqual([
      ['grn-1', 'A0244', 'Fictional Stores'],
      ['grn-2', 'A0244', 'Sample Merchants'],
    ]);
  });

  it('throws when the read fails, so the sheet can show its search error', async () => {
    mockError = { message: 'Network request failed' };

    await expect(searchOtherCustomersGRNs('244', DISPATCH_CUSTOMER)).rejects.toThrow();
  });
});
