import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { customerService } from '../customer-service';

jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(),
  getSupabaseClient: jest.fn(),
  getSessionIdentity: jest.fn(async () => null),
}));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/slices/authSlice', () => ({ forceLogoutOnInvalidToken: jest.fn() }));

/** WH-764: internal/staff audit columns must never be requested by customer-facing reads. */
const FORBIDDEN_INTERNAL_COLUMNS = ['created_by', 'updated_by', 'deleted_by', 'deleted_at', 'uploaded_by', 'upload_token', 'contact_name'];

/**
 * Columns present on public.customers in the oldest allowed server schema
 * (supabase-warehouse-template migrations/00000000000000_baseline.sql, MIN_BACKEND_MIGRATION = 287).
 */
const BASELINE_CUSTOMER_COLUMNS = new Set([
  'id', 'address', 'city', 'firstName', 'lastName', 'mobile', 'name', 'pincode', 'state',
  'telephone1', 'telephone2', 'gst', 'email', 'active', 'created_by', 'updated_by',
  'created_at', 'updated_at', 'auto_invoice_generation', 'contact', 'pan', 'deleted_at',
  'deleted_by', 'contact_person', 'contact_mobile', 'contact_email', 'image_urls', 'document_urls',
]);

/** Columns read by getCustomerById and needed by customer details / edit / Save. */
const REQUIRED_CUSTOMER_COLUMNS = [
  'id', 'name', 'mobile', 'email', 'city', 'state', 'pincode', 'address', 'gst', 'pan',
  'contact_person', 'contact_mobile', 'contact_email', 'document_urls', 'image_urls',
  'active', 'created_at', 'updated_at',
];

const parseColumns = (selectArg: string) => selectArg.split(',').map((c) => c.trim()).filter(Boolean);

/** CR-07: the customers table column is contact_person, not contact_name. */
it('maps the contact_person column to the customer contact_name', async () => {
  const row = {
    id: 'c1', name: 'Test Doc', mobile: '919000000099', contact_person: 'Test Person',
    contact_mobile: '919000000098', document_urls: null, image_urls: null, active: true,
  };
  const single = jest.fn(async () => ({ data: row, error: null }));
  const select = jest.fn(() => ({ eq: () => ({ single }) }));
  const client = { from: () => ({ select }) };
  (getAuthenticatedClient as jest.Mock).mockResolvedValue(client);

  const result = await customerService.getCustomerById('c1');

  expect(result.success).toBe(true);
  expect(result.data?.contact_name).toBe('Test Person');
});

describe('WH-764: explicit column list for customers read', () => {
  const captureSelect = async (row: Record<string, unknown>) => {
    const single = jest.fn(async () => ({ data: row, error: null }));
    const select = jest.fn(() => ({ eq: () => ({ single }) }));
    const client = { from: () => ({ select }) };
    (getAuthenticatedClient as jest.Mock).mockResolvedValue(client);

    const result = await customerService.getCustomerById('c1');
    expect(select).toHaveBeenCalledTimes(1);
    const firstCall = (select.mock.calls as unknown[][])[0];
    return { result, selectArg: String(firstCall[0] ?? '') };
  };

  it('requests explicit columns needed by details/edit without "*" or internal staff columns', async () => {
    const row = {
      id: 'c1', name: 'Fictional Traders', mobile: '919000000099', email: 'test@example.invalid',
      city: 'Ahmedabad', state: 'Gujarat', pincode: '380001', address: '1 Example Road',
      gst: '24AAAAA0000A1Z5', pan: 'AAAAA0000A', contact_person: 'Test Person',
      contact_mobile: '919000000098', contact_email: 'contact@example.invalid',
      document_urls: ['https://example.invalid/doc.pdf'], image_urls: ['https://example.invalid/img.png'],
      active: true, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z',
    };
    const { result, selectArg } = await captureSelect(row);

    expect(selectArg).not.toBe('*');
    expect(selectArg).not.toContain('*');

    const columns = parseColumns(selectArg);
    for (const col of REQUIRED_CUSTOMER_COLUMNS) {
      expect(columns).toContain(col);
    }
    for (const forbidden of FORBIDDEN_INTERNAL_COLUMNS) {
      expect(columns).not.toContain(forbidden);
    }
    for (const col of columns) {
      expect(BASELINE_CUSTOMER_COLUMNS.has(col)).toBe(true);
    }

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      id: 'c1',
      name: 'Fictional Traders',
      address: '1 Example Road',
      gst: '24AAAAA0000A1Z5',
      pan: 'AAAAA0000A',
      contact_name: 'Test Person',
      document_urls: ['https://example.invalid/doc.pdf'],
      image_urls: ['https://example.invalid/img.png'],
    });
  });

  it('does not fall back to removed contact_name field when contact_person is absent', async () => {
    const row = {
      id: 'c1', name: 'Fictional Traders', mobile: '919000000099',
      contact_person: null, contact_name: 'Should Not Be Used',
      document_urls: [], image_urls: [], active: true,
    };
    const { result } = await captureSelect(row);

    expect(result.success).toBe(true);
    expect(result.data?.contact_name).toBeNull();
  });
});
