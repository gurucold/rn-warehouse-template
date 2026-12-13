/**
 * WH-578, contract product/tech/wh-578-dues-subtract-unmatched-payments.md section 4 and case T1 (with the mapping half of
 * T8b): the statement service reads the server's taken-off and advance amounts and tells a new answer from an old one by
 * the answer itself (the key `unlinked_taken_off_amount` is present, whatever its value). Mapping only: no amount is ever
 * worked out from two others.
 *
 * Real: the service and its mappers. Faked at the edge: the server's reply to the RPC.
 * Written before the build from the contract's names (section 6); since the build it reads the service's own types.
 */
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { getCustomerDues, getCustomerStatement, mapKeptDues, mapKeptStatement, type CustomerDuesRow } from '../statement-service';
import { B1, B2, B9, K, N, OLD, B4, unmatchedDues, unmatchedRow, unmatchedStatement } from '@/tests/phoneCopy/duesUnmatchedDataset';

jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn() }));
jest.mock('@/utils/logger', () => {
  const log = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  return { createLogger: () => log };
});

const rpc = jest.fn();
const serverAnswers = (body: unknown) => rpc.mockResolvedValue({ data: body, error: null });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getAuthenticatedClient).mockResolvedValue({ rpc } as never);
});

/** The data of a service answer, or a failure that says which answer had none. */
function need<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} is missing from the service's answer`);
  return value;
}

/** The amounts of this card on a mapped dues row, or on a mapped statement with its due figure beside them: the service's own fields. */
type Mapped = Pick<CustomerDuesRow, 'invoices_amount' | 'unlinked_paid_amount' | 'taken_off_amount' | 'advance_paid_amount' | 'subtracted'>;
/** Each amount read from its own field. */
const read = (mapped: Mapped) => ({
  invoices_amount: mapped.invoices_amount,
  unlinked_paid_amount: mapped.unlinked_paid_amount,
  taken_off_amount: mapped.taken_off_amount,
  advance_paid_amount: mapped.advance_paid_amount,
  subtracted: mapped.subtracted,
});

describe('T1: the Statement from a new server', () => {
  it("T1 B1's answer: due 4000, taken off 1000, advance 0, subtracted", async () => {
    serverAnswers(unmatchedStatement(K, B1));
    const result = await getCustomerStatement(K);
    expect(rpc).toHaveBeenCalledWith('get_customer_statement', { p_customer_id: K });
    expect(result.success).toBe(true);
    const data = need(result.data, 'the statement');
    expect(read({ ...data, invoices_amount: data.figures.invoices_amount })).toEqual({
      invoices_amount: 4000, unlinked_paid_amount: 1000, taken_off_amount: 1000, advance_paid_amount: 0, subtracted: true,
    });
  });

  it("T1 B2's answer: due 0, taken off 5000, advance 1000, subtracted", async () => {
    serverAnswers(unmatchedStatement(K, B2));
    const data = need((await getCustomerStatement(K)).data, 'the statement');
    expect(read({ ...data, invoices_amount: data.figures.invoices_amount })).toEqual({
      invoices_amount: 0, unlinked_paid_amount: 6000, taken_off_amount: 5000, advance_paid_amount: 1000, subtracted: true,
    });
  });

  it('T1 the invoice row keeps its own due (5000) beside the lowered figure', async () => {
    serverAnswers(unmatchedStatement(K, B1));
    const data = need((await getCustomerStatement(K)).data, 'the statement');
    expect(data.invoices).toHaveLength(1);
    expect(data.invoices[0]).toMatchObject({ total: 5000, due_amount: 5000, payment_status: 'due' });
  });

  it('T1 no value is worked out from two others: amounts that do not add up are mapped as sent', async () => {
    // Never a real answer (due + taken off is not unpaid here): it shows each field is read from its own key.
    const body = { ...unmatchedStatement(K, B1), figures: { invoices_amount: 4000, not_invoiced_left: 0, not_invoiced_in_store: 0 },
      unlinked_paid_amount: 1000, invoices_unpaid_amount: 5000, unlinked_taken_off_amount: 123.45, advance_paid_amount: 67.89 };
    serverAnswers(body);
    const data = need((await getCustomerStatement(K)).data, 'the statement');
    expect(read({ ...data, invoices_amount: data.figures.invoices_amount })).toEqual({
      invoices_amount: 4000, unlinked_paid_amount: 1000, taken_off_amount: 123.45, advance_paid_amount: 67.89, subtracted: true,
    });
  });
});

describe('T1: the Statement from an old answer (no new key)', () => {
  it('T1 an older server: 5000 as sent, the two amounts null, not subtracted', async () => {
    serverAnswers(unmatchedStatement(K, OLD));
    const data = need((await getCustomerStatement(K)).data, 'the statement');
    expect(read({ ...data, invoices_amount: data.figures.invoices_amount })).toEqual({
      invoices_amount: 5000, unlinked_paid_amount: 1000, taken_off_amount: null, advance_paid_amount: null, subtracted: false,
    });
  });

  it('T1 a kept answer stored before the update maps the same, and the app subtracts nothing even when the unmatched money is more than the due', () => {
    expect(read({ ...mapKeptStatement(unmatchedStatement(K, OLD)), invoices_amount: mapKeptStatement(unmatchedStatement(K, OLD)).figures.invoices_amount })).toEqual({
      invoices_amount: 5000, unlinked_paid_amount: 1000, taken_off_amount: null, advance_paid_amount: null, subtracted: false,
    });
    const more = mapKeptStatement(unmatchedStatement(K, { due: 5000, unmatched: 6000 }));
    expect(read({ ...more, invoices_amount: more.figures.invoices_amount })).toEqual({
      invoices_amount: 5000, unlinked_paid_amount: 6000, taken_off_amount: null, advance_paid_amount: null, subtracted: false,
    });
  });

  it('T1 a kept answer stored from a new server maps as the live one', () => {
    const kept = mapKeptStatement(JSON.parse(JSON.stringify(unmatchedStatement(K, B2))));
    expect(read({ ...kept, invoices_amount: kept.figures.invoices_amount })).toEqual({
      invoices_amount: 0, unlinked_paid_amount: 6000, taken_off_amount: 5000, advance_paid_amount: 1000, subtracted: true,
    });
  });
});

describe('T1: "Customer dues" rows', () => {
  it("T1 a new server's rows (B1's K, B4's N): the lowered due and the two amounts, subtracted; the totals as sent", async () => {
    serverAnswers(unmatchedDues([unmatchedRow(K, B1), unmatchedRow(N, B4)], 7000));
    const result = await getCustomerDues();
    expect(rpc).toHaveBeenCalledWith('get_customer_dues', {});
    const data = need(result.data, 'the dues');
    expect(data.customers.map(row => row.customer_id)).toEqual([K, N]);
    expect(read(data.customers[0])).toEqual({ invoices_amount: 4000, unlinked_paid_amount: 1000, taken_off_amount: 1000, advance_paid_amount: 0, subtracted: true });
    expect(read(data.customers[1])).toEqual({ invoices_amount: 3000, unlinked_paid_amount: 0, taken_off_amount: 0, advance_paid_amount: 0, subtracted: true });
    expect(data.totals).toEqual({ invoices_amount: 7000, not_invoiced_left: 0, not_invoiced_in_store: 0 });
  });

  it("T1 B2's row: due 0, taken off 5000, advance 1000", () => {
    expect(read(mapKeptDues(unmatchedDues([unmatchedRow(K, B2)], 0)).customers[0])).toEqual({
      invoices_amount: 0, unlinked_paid_amount: 6000, taken_off_amount: 5000, advance_paid_amount: 1000, subtracted: true,
    });
  });

  it('T1 an old answer, live and kept: 5000 as sent, the two amounts null, not subtracted', async () => {
    const old = unmatchedDues([unmatchedRow(K, OLD)], 5000);
    serverAnswers(old);
    const expected = { invoices_amount: 5000, unlinked_paid_amount: 1000, taken_off_amount: null, advance_paid_amount: null, subtracted: false };
    expect(read(need((await getCustomerDues()).data, 'the dues').customers[0])).toEqual(expected);
    expect(read(mapKeptDues(JSON.parse(JSON.stringify(old))).customers[0])).toEqual(expected);
  });

  it('T1 each row is told apart by its own keys', () => {
    // Never a real answer (one server sends every row alike): it shows `subtracted` is read from the row, not from the list.
    const rows = mapKeptDues(unmatchedDues([unmatchedRow(K, OLD), unmatchedRow(N, B4)], 8000)).customers;
    expect(rows.map(row => read(row).subtracted)).toEqual([false, true]);
  });
});

describe('T8b: the new keys present and null (Record payments off)', () => {
  it('T8b the Statement: subtracted, both amounts null, the invoiced total as sent', async () => {
    serverAnswers(unmatchedStatement(K, B9));
    const data = need((await getCustomerStatement(K)).data, 'the statement');
    expect(data.invoices_basis).toBe('invoiced');
    expect(read({ ...data, invoices_amount: data.figures.invoices_amount })).toEqual({
      invoices_amount: 5000, unlinked_paid_amount: null, taken_off_amount: null, advance_paid_amount: null, subtracted: true,
    });
  });

  it('T8b a dues row: subtracted, both amounts null', () => {
    expect(read(mapKeptDues(unmatchedDues([unmatchedRow(K, B9)], 5000, { basis: 'invoiced' })).customers[0])).toEqual({
      invoices_amount: 5000, unlinked_paid_amount: null, taken_off_amount: null, advance_paid_amount: null, subtracted: true,
    });
  });
});
