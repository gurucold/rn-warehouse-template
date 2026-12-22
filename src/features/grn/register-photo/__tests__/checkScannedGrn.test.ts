/**
 * Validation rules for a scanned GRN (WH-706, criteria 14, 14a, 14b).
 */
import type { GRNHeaderData, GRNItemData } from '@/store/slices/grnFormSlice';
import { checkScannedHeader, checkScannedLine, hasErrors } from '../checkScannedGrn';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';

const validHeader = (overrides: Partial<GRNHeaderData> = {}): GRNHeaderData => ({
  gr_no: 'Z0301',
  date: '2026-12-22',
  registration: 'GJ01AB1234',
  customer_id: UUID_1,
  customer_name: 'Kaveri Traders',
  sender_id: UUID_1,
  sender_name: 'Kaveri Traders',
  supervisor_id: UUID_2,
  supervisor_name: 'Meera Patel',
  note: '',
  pricing_mode: 'ONE_TIME',
  leon: false,
  gr_images: [],
  ...overrides,
});

const validLine = (overrides: Partial<GRNItemData> = {}): GRNItemData => ({
  grn_trl_id: 'line-1',
  item_table_id: UUID_3,
  item_name: 'Potato',
  packaging: '50 kg bag',
  qty: 10,
  stock: 10,
  weight: 50,
  rack: '',
  package_mark: '',
  trl_images: [],
  track_weight: true,
  ...overrides,
});

describe('checkScannedHeader (criterion 14a)', () => {
  it('passes when GRN number and required fields are filled', () => {
    const errors = checkScannedHeader(validHeader());
    expect(errors).toEqual({});
    expect(hasErrors(errors)).toBe(false);
  });

  it('stops Create GRN when GRN number is empty (unread)', () => {
    const errors = checkScannedHeader(validHeader({ gr_no: '' }));
    expect(errors.number).toMatch(/required/i);
    expect(hasErrors(errors)).toBe(true);
  });

  it('reports missing date, customer, sender, and supervisor', () => {
    const errors = checkScannedHeader(
      validHeader({ date: '', customer_id: '', customer_name: '', sender_id: '', sender_name: '', supervisor_id: '', supervisor_name: '' })
    );
    expect(errors.date).toBeDefined();
    expect(errors.customer).toBeDefined();
    expect(errors.sender).toBeDefined();
    expect(errors.supervisor).toBeDefined();
  });
});

describe('checkScannedLine (criterion 14b)', () => {
  it('stops a weighed item with weight 0 or negative', () => {
    const zero = checkScannedLine(validLine({ track_weight: true, weight: 0 }));
    expect(zero.weight).toMatch(/required/i);
    expect(hasErrors(zero)).toBe(true);
  });

  it('accepts a weighed item with positive weight and blank rack, floor, chamber, and mark', () => {
    const errors = checkScannedLine(validLine({ track_weight: true, weight: 50, rack: '', package_mark: '' }));
    expect(errors).toEqual({});
    expect(hasErrors(errors)).toBe(false);
  });

  it('accepts a non-weighed item with weight 0 and blank rack/mark', () => {
    const errors = checkScannedLine(validLine({ track_weight: false, weight: 0, rack: '', package_mark: '' }));
    expect(errors).toEqual({});
  });

  it('requires item selection and quantity >= 1', () => {
    const errors = checkScannedLine(validLine({ item_table_id: '', item_name: '', qty: 0, stock: 0 }));
    expect(errors.item).toBeDefined();
    expect(errors.qty).toBeDefined();
  });
});
