/**
 * useGrnFormRates (`08fc6a18f`, WH-706): staff "no rate yet" lookup reacts to editingUnsent and item_name
 * changes, clears stale answers on cleanup, drops late answers, and skips duplicate fetches for equal item arrays.
 */
import { act, renderHook } from '@testing-library/react-native';
import { getItemsWithoutRate } from '@/services/item-pricing-service';
import type { GRNHeaderData, GRNItemData } from '@/store/slices/grnFormSlice';
import { useGrnFormRates, type GrnFormRates, type GrnFormRatesOptions } from '../useGrnFormRates';

jest.mock('@/services/item-pricing-service', () => ({ getItemsWithoutRate: jest.fn() }));
jest.mock('@/features/grn/rates/useGrnRates', () => ({
  useGrnRates: () => ({ status: 'ready', rates: [], refresh: jest.fn() }),
}));
jest.mock('@/features/item-pricing/useStandardRate', () => ({
  useStandardRate: () => ({ status: 'ready', rate: null }),
}));
jest.mock('@/store/hooks', () => {
  const dispatch = jest.fn();
  const state = {
    auth: { userProfile: { role: 'staff' } },
    grnForm: { grnRates: [], rateChanges: [], removedRates: [], ratesChanged: false },
  };
  return {
    useAppDispatch: () => dispatch,
    useAppSelector: <T,>(selector: (s: typeof state) => T): T => selector(state),
  };
});

const mockGetItemsWithoutRate = getItemsWithoutRate as jest.MockedFunction<typeof getItemsWithoutRate>;

const makeHeader = (overrides: Partial<GRNHeaderData> = {}): GRNHeaderData => ({
  gr_no: 'A0101',
  registration: 'GJ01AB1234',
  date: '2026-12-22',
  sender_id: 'sender-1',
  sender_name: 'Sender',
  customer_id: 'cust-1',
  customer_name: 'Customer',
  supervisor_id: 'sup-1',
  supervisor_name: 'Supervisor',
  note: '',
  leon: false,
  pricing_mode: 'MONTHLY',
  gr_images: [],
  ...overrides,
});

const makeItem = (overrides: Partial<GRNItemData> = {}): GRNItemData => ({
  grn_trl_id: 'line-1',
  item_table_id: 'item-1',
  item_name: 'Turmeric',
  packaging: 'Bag',
  qty: 10,
  stock: 10,
  weight: 50,
  rack: 'A1',
  package_mark: 'M1',
  trl_images: [],
  ...overrides,
});

const makeProps = (overrides: Partial<GrnFormRatesOptions> = {}): GrnFormRatesOptions => ({
  header: makeHeader(),
  items: [makeItem()],
  isCreateMode: true,
  grnId: null,
  editingUnsent: false,
  invoiced: false,
  showRates: jest.fn(),
  ...overrides,
});

let latest: GrnFormRates;
const mount = (initialProps: GrnFormRatesOptions) =>
  renderHook((props: GrnFormRatesOptions) => {
    latest = useGrnFormRates(props);
    return latest;
  }, { initialProps });

beforeEach(() => {
  jest.clearAllMocks();
  mockGetItemsWithoutRate.mockResolvedValue(['item-1']);
});

it('clears noRateNames when editingUnsent turns true, and asks when editingUnsent turns false', async () => {
  const { rerender } = await mount(makeProps({ editingUnsent: false }));
  expect(mockGetItemsWithoutRate).toHaveBeenCalledTimes(1);
  expect(latest.noRateNames).toEqual(['Turmeric']);

  await rerender(makeProps({ editingUnsent: true }));
  expect(mockGetItemsWithoutRate).toHaveBeenCalledTimes(1);
  expect(latest.noRateNames).toBeNull();

  await rerender(makeProps({ editingUnsent: false }));
  expect(mockGetItemsWithoutRate).toHaveBeenCalledTimes(2);
  expect(latest.noRateNames).toEqual(['Turmeric']);
});

it('asks again and updates noRateNames when an item name changes for the same item_id and weight', async () => {
  const { rerender } = await mount(makeProps({ items: [makeItem({ item_name: 'Turmeric' })] }));
  expect(mockGetItemsWithoutRate).toHaveBeenCalledTimes(1);
  expect(latest.noRateNames).toEqual(['Turmeric']);

  await rerender(makeProps({ items: [makeItem({ item_name: 'Haldi Bold' })] }));
  expect(mockGetItemsWithoutRate).toHaveBeenCalledTimes(2);
  expect(latest.noRateNames).toEqual(['Haldi Bold']);
});

it('drops a late answer from an earlier request so it neither overwrites newer results nor repopulates after editingUnsent turns true', async () => {
  let resolveFirst: ((value: string[] | null) => void) | undefined;
  let resolveSecond: ((value: string[] | null) => void) | undefined;
  mockGetItemsWithoutRate
    .mockReturnValueOnce(new Promise<string[] | null>(resolve => { resolveFirst = resolve; }))
    .mockReturnValueOnce(new Promise<string[] | null>(resolve => { resolveSecond = resolve; }));

  const { rerender } = await mount(makeProps({ items: [makeItem({ item_table_id: 'item-1', item_name: 'Old Item' })] }));
  expect(mockGetItemsWithoutRate).toHaveBeenCalledTimes(1);

  await rerender(makeProps({ items: [makeItem({ item_table_id: 'item-2', item_name: 'New Item' })] }));
  expect(mockGetItemsWithoutRate).toHaveBeenCalledTimes(2);
  expect(latest.noRateNames).toBeNull();

  // Second request finishes first with empty missing list.
  await act(async () => { resolveSecond?.([]); });
  expect(latest.noRateNames).toEqual([]);

  // First request arrives late; it must not overwrite the newer answer.
  await act(async () => { resolveFirst?.(['item-1']); });
  expect(latest.noRateNames).toEqual([]);

  // Switching to editingUnsent while a request is in flight also ignores the late reply.
  let resolveThird: ((value: string[] | null) => void) | undefined;
  mockGetItemsWithoutRate.mockReturnValueOnce(new Promise<string[] | null>(resolve => { resolveThird = resolve; }));
  await rerender(makeProps({ items: [makeItem({ item_table_id: 'item-3', item_name: 'Third Item' })] }));
  await rerender(makeProps({ editingUnsent: true, items: [makeItem({ item_table_id: 'item-3', item_name: 'Third Item' })] }));
  expect(latest.noRateNames).toBeNull();
  await act(async () => { resolveThird?.(['item-3']); });
  expect(latest.noRateNames).toBeNull();
});

it('does not ask the server again when rerendered with a new array containing the same items', async () => {
  const { rerender } = await mount(makeProps({ items: [makeItem({ item_table_id: 'item-1', weight: 50, item_name: 'Turmeric' })] }));
  expect(mockGetItemsWithoutRate).toHaveBeenCalledTimes(1);
  expect(latest.noRateNames).toEqual(['Turmeric']);

  await rerender(makeProps({ items: [makeItem({ item_table_id: 'item-1', weight: 50, item_name: 'Turmeric' })] }));
  expect(mockGetItemsWithoutRate).toHaveBeenCalledTimes(1);
  expect(latest.noRateNames).toEqual(['Turmeric']);
});
