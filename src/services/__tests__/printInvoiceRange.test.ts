/**
 * printInvoiceRange sends the invoice's financial year when given, and a 502 that names a
 * recorded job comes back as `unconfirmed` (the printer did not confirm it).
 */
import { printDispatchRange, printFailureMessage, printGRNRange, printInvoiceRange } from '../print-service';
import { setLanguage } from '@/i18n';

const mockFetch = jest.fn();
jest.mock('../../config/supabaseConfig', () => ({
  createAuthenticatedFetch: () => mockFetch,
  getCurrentConfig: () => ({ url: 'https://example.invalid' }),
}));
jest.mock('@/utils/authTokenUtils', () => ({ getAuthTokenString: async () => 'token' }));
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID() }));

const answer = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => 'application/json' },
  json: async () => body,
});

beforeEach(() => mockFetch.mockReset());

it('sends the financial year it was given', async () => {
  mockFetch.mockResolvedValue(answer(200, { success: true }));
  await printInvoiceRange('412', '412', 2025);
  expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({ start_inv_no_str: '412', end_inv_no_str: '412', inv_fin_year: 2025, request_id: expect.any(String) });
});

it('marks a 502 with a recorded job as unconfirmed, and a plain failure as not', async () => {
  mockFetch.mockResolvedValueOnce(answer(502, { success: false, error: 'The printer did not confirm the job', print_job_id: 'j1' }));
  expect(await printInvoiceRange('412', '412', 2025)).toMatchObject({ success: false, unconfirmed: true });

  mockFetch.mockResolvedValueOnce(answer(500, { success: false, error: 'boom' }));
  expect(await printInvoiceRange('412', '412', 2025)).not.toHaveProperty('unconfirmed');
});

it('marks an answer that says unconfirmed: true as unconfirmed, even without a job id', async () => {
  mockFetch.mockResolvedValueOnce(answer(502, { success: false, error: 'The printer did not confirm the job', print_job_id: null, unconfirmed: true }));
  expect(await printInvoiceRange('412', '412', 2025)).toMatchObject({ success: false, unconfirmed: true });
});

describe('WH-732: TOO_MANY_DOCUMENTS', () => {
  afterEach(() => setLanguage('en'));

  it.each([
    ['grn', () => printGRNRange('1', '200'), 'Nothing was printed. At most 100 GRNs can be printed at a time. Choose a smaller range.'],
    ['dispatch', () => printDispatchRange('1', '200'), 'Nothing was printed. At most 100 dispatches can be printed at a time. Choose a smaller range.'],
    ['invoice', () => printInvoiceRange('1', '200', 2026), 'Nothing was printed. At most 100 invoices can be printed at a time. Choose a smaller range.'],
  ] as const)('%s: classifies TOO_MANY_DOCUMENTS with max 100 and formats English text', async (document, run, expectedText) => {
    mockFetch.mockResolvedValueOnce(answer(400, { success: false, code: 'TOO_MANY_DOCUMENTS', max: 100, error: 'Too many documents' }));
    const res = await run();
    expect(res).toMatchObject({ success: false, status: 400, code: 'TOO_MANY_DOCUMENTS', kind: 'tooMany', max: 100, document });
    expect(printFailureMessage(res)).toBe(expectedText);
  });

  it('uses custom max from server and defaults to 100 when absent', async () => {
    mockFetch.mockResolvedValueOnce(answer(400, { success: false, code: 'TOO_MANY_DOCUMENTS', max: 50 }));
    const custom = await printInvoiceRange('1', '80', 2026);
    expect(custom).toMatchObject({ kind: 'tooMany', max: 50, document: 'invoice' });
    expect(printFailureMessage(custom)).toContain('50');

    mockFetch.mockResolvedValueOnce(answer(400, { success: false, code: 'TOO_MANY_DOCUMENTS' }));
    const fallback = await printGRNRange('1', '120');
    expect(fallback).toMatchObject({ kind: 'tooMany', max: 100, document: 'grn' });
    expect(printFailureMessage(fallback)).toContain('100');
  });

  it('formats Gujarati message with Gujarati digits', async () => {
    setLanguage('gu');
    mockFetch.mockResolvedValueOnce(answer(400, { success: false, code: 'TOO_MANY_DOCUMENTS', max: 100 }));
    const res = await printInvoiceRange('1', '150', 2026);
    const msg = printFailureMessage(res);
    expect(msg).toContain('કંઈ પ્રિન્ટ થયું નથી');
    expect(msg).toContain('૧૦૦');
  });

  it('older server response without code falls back cleanly and does not use tooMany', async () => {
    mockFetch.mockResolvedValueOnce(answer(400, { success: false, error: 'Too many papers requested' }));
    const res = await printInvoiceRange('1', '150', 2026);
    expect(res.kind).not.toBe('tooMany');
    expect(res.code).toBeUndefined();
  });
});
