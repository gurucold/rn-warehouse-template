/// <reference types="jest" />
/**
 * WH-578 (product/tech/wh-578-dues-subtract-unmatched-payments.md): the server's answers of get_customer_statement and
 * get_customer_dues once unmatched payments are taken off what is due, in the exact shape of the backend's migration
 * "dues subtract unmatched payments" (the keys its SQL suite's case B4 lists), and the same answers as an older server or
 * a copy kept before the update sends them (no new key). All names and amounts are made up; the amounts are the
 * contract's cases B1, B2, B4, B5, B6, B8 and B9.
 *
 * The contract's customers, on moneyDataset's ids where the copy has them:
 *   K = c2 Bhavin Foods    5000.00 unpaid; 1000.00 unmatched (B1), then 6000.00 (B2)
 *   N = c3 Chirag Stores   3000.00 unpaid, no unmatched payment (B4)
 *   L = c1 asha Traders    2500.00 unpaid (B5)
 *   M = c4 Dhruv Fictional as K in B2, with goods in store (B8)
 *   P, Q, R                the order case (B6): P 5000.00 unpaid with 4500.00 unmatched, Q 3000.00, R 1000.00
 */
import { MORNING, TODAY } from './moneyDataset';

export const K = 'c2';
export const N = 'c3';
export const L = 'c1';
export const M = 'c4';
export const P = 'c-pi';
export const Q = 'c-rho';
export const R = 'c-sigma';
export const UNMATCHED_NAMES: Record<string, string> = {
  [K]: 'Bhavin Foods', [N]: 'Chirag Stores', [L]: 'asha Traders', [M]: 'Dhruv Fictional',
  [P]: 'Pallav Fictional', [Q]: 'Rhea Fictional', [R]: 'Sagar Fictional',
};

/** The three keys the migration adds, as a new server sends them with Record payments on. */
export interface NewAmounts {
  invoices_unpaid_amount: number | null;
  unlinked_taken_off_amount: number | null;
  advance_paid_amount: number | null;
}
/** An answer's amounts: `due` is invoices_amount, `unmatched` is unlinked_paid_amount; `added` is absent on an old answer. */
export interface Amounts {
  due: number;
  unmatched: number | null;
  added?: NewAmounts;
  basis?: 'due' | 'invoiced';
}

/** B1: 5000.00 / 1000.00 / 1000.00 / 4000.00 / 0.00 */
export const B1: Amounts = { due: 4000, unmatched: 1000, added: { invoices_unpaid_amount: 5000, unlinked_taken_off_amount: 1000, advance_paid_amount: 0 } };
/** B2: 5000.00 / 6000.00 / 5000.00 / 0.00 / 1000.00 */
export const B2: Amounts = { due: 0, unmatched: 6000, added: { invoices_unpaid_amount: 5000, unlinked_taken_off_amount: 5000, advance_paid_amount: 1000 } };
/** B4: 3000.00 / 0.00 / 0.00 / 3000.00 / 0.00 */
export const B4: Amounts = { due: 3000, unmatched: 0, added: { invoices_unpaid_amount: 3000, unlinked_taken_off_amount: 0, advance_paid_amount: 0 } };
/** B4's customer as the server answered before the migration: the same figures, none of the new keys. */
export const B4_BEFORE: Amounts = { due: 3000, unmatched: 0 };
/** L of B5: 2500.00 unpaid, nothing unmatched. */
export const B5_L: Amounts = { due: 2500, unmatched: 0, added: { invoices_unpaid_amount: 2500, unlinked_taken_off_amount: 0, advance_paid_amount: 0 } };
/** B6's P: 5000.00 / 4500.00 / 4500.00 / 500.00 / 0.00 */
export const B6_P: Amounts = { due: 500, unmatched: 4500, added: { invoices_unpaid_amount: 5000, unlinked_taken_off_amount: 4500, advance_paid_amount: 0 } };
export const B6_Q: Amounts = { due: 3000, unmatched: 0, added: { invoices_unpaid_amount: 3000, unlinked_taken_off_amount: 0, advance_paid_amount: 0 } };
export const B6_R: Amounts = { due: 1000, unmatched: 0, added: { invoices_unpaid_amount: 1000, unlinked_taken_off_amount: 0, advance_paid_amount: 0 } };
/** B9, Record payments off: the invoiced total, the three new keys and unlinked_paid_amount sent as null. */
export const B9: Amounts = { due: 5000, unmatched: null, basis: 'invoiced', added: { invoices_unpaid_amount: null, unlinked_taken_off_amount: null, advance_paid_amount: null } };
/** An old answer (an older server, or kept before the update): the due not lowered, all unmatched money, no new key. */
export const OLD: Amounts = { due: 5000, unmatched: 1000 };

interface When { asOf?: string; today?: string }

/**
 * What get_customer_statement answers. The customer's one invoice keeps its own total, due and status whatever is taken
 * off (contract section 1: invoices themselves do not change), so the invoice row reads `unpaid`, not the lowered due.
 */
export function unmatchedStatement(id: string, amounts: Amounts, opts: When & { unpaid?: number } = {}) {
  const payments = amounts.basis !== 'invoiced';
  const unpaid = opts.unpaid ?? amounts.added?.invoices_unpaid_amount ?? amounts.due;
  return {
    success: true, as_of: opts.asOf ?? MORNING, today: opts.today ?? TODAY,
    customer: { id, name: UNMATCHED_NAMES[id], active: true },
    record_payments: payments, invoices_basis: amounts.basis ?? 'due',
    figures: { invoices_amount: amounts.due, not_invoiced_left: 0, not_invoiced_in_store: 0 },
    lots_without_rate: 0, unlinked_paid_amount: amounts.unmatched,
    ...(amounts.added ?? {}),
    left: [], in_store: [],
    invoices: [{
      id: `inv-${id}`, inv_no: 578001, inv_fin_year: 2026, invoice_label: 'INV-578001', inv_date: '2026-11-07', total: 5000,
      paid_amount: payments ? 5000 - unpaid : null, due_amount: payments ? unpaid : null, payment_status: payments ? (unpaid < 5000 ? 'part_paid' : 'due') : null,
    }],
  };
}

/** One row of get_customer_dues' `customers`. `inStore` is the customer's estimate for goods in store (M of B8). */
export function unmatchedRow(id: string, amounts: Amounts, inStore = 0) {
  return {
    customer_id: id, name: UNMATCHED_NAMES[id], active: true,
    invoices_amount: amounts.due, not_invoiced_left: 0, not_invoiced_in_store: inStore, lots_without_rate: 0,
    unlinked_paid_amount: amounts.unmatched,
    ...(amounts.added ?? {}),
  };
}

/** What get_customer_dues answers: the rows in the server's order, the totals as the server summed them (no new key). */
export function unmatchedDues(rows: ReturnType<typeof unmatchedRow>[], totalDue: number, opts: When & { basis?: 'due' | 'invoiced' } = {}) {
  return {
    success: true, as_of: opts.asOf ?? MORNING, today: opts.today ?? TODAY,
    record_payments: (opts.basis ?? 'due') === 'due', invoices_basis: opts.basis ?? 'due',
    totals: { invoices_amount: totalDue, not_invoiced_left: 0, not_invoiced_in_store: rows.reduce((sum, row) => sum + row.not_invoiced_in_store, 0) },
    lots_without_rate: 0,
    customers: rows,
  };
}

/** M's estimate for its goods in store (B8: "the in-store figure as before"); any amount above 0. */
export const M_IN_STORE = 350;
/** B5 with M of B8 listed too: K 4000.00 + N 3000.00 + L 2500.00 + M 0.00 = 9500.00, in the server's order. */
export const duesB5 = (opts: When = {}) =>
  unmatchedDues([unmatchedRow(K, B1), unmatchedRow(N, B4), unmatchedRow(L, B5_L), unmatchedRow(M, B2, M_IN_STORE)], 9500, opts);
/** B6: the server's order on the lowered figure is Q (3000.00), R (1000.00), P (500.00). */
export const duesB6 = (opts: When = {}) =>
  unmatchedDues([unmatchedRow(Q, B6_Q), unmatchedRow(R, B6_R), unmatchedRow(P, B6_P)], 4500, opts);
/** The list as an older server sends it: K's due not lowered and all its unmatched money, no new key on any row. */
export const duesOld = (opts: When = {}) =>
  unmatchedDues([unmatchedRow(K, OLD), unmatchedRow(N, B4_BEFORE)], 8000, opts);
