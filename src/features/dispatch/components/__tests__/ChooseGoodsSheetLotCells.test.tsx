/**
 * WH-470, WH-459 (WH-476): the cells of a lot row in Choose goods (weight, mark, rack, received, left) with their values
 * in English and in Gujarati digits, and the 300 ms tap guard run on fake timers. The real sheet runs; only the
 * network service is faked.
 */
import React from 'react';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { ChooseGoodsSheet } from '@/features/dispatch/components/ChooseGoodsSheet';
import { getCustomerGRNsWithStock, getGRNDetailById, getGRNPrefixesWithStock } from '@/features/dispatch/services/grnDetailService';
import { setLanguage } from '@/i18n';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/hooks/useBelowCopyBar', () => ({
  useWindowInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({
  getCustomerGRNsWithStock: jest.fn(),
  getGRNDetailById: jest.fn(),
  getGRNPrefixesWithStock: jest.fn(),
  searchGRNNumbers: jest.fn(),
}));

// The test environment's own window (large text) unless a case sets one.
let mockWindow: { width: number; height: number; scale: number; fontScale: number } | null = null;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindow ?? require('react-native').Dimensions.get('window'),
}));

const GRN = { grnId: 'g1', grNo: 'A0298', grnDate: '2026-11-16', customerName: 'Fictional Traders' };
const FULL = {
  id: 'l1', item_id: 'i1', item_name: 'Apple', quantity: 12500, stock: 11250,
  package_mark: 'G/4 self', packaging: 'boxes', rack: 'F2/C7', weight: 14,
};
const BARE = {
  id: 'l2', item_id: 'i2', item_name: 'Pear', quantity: 50, stock: 10,
  package_mark: null, packaging: 'boxes', rack: null, weight: null,
};

const open = async (lots: unknown[]) => {
  jest.mocked(getCustomerGRNsWithStock).mockResolvedValue([GRN] as never);
  jest.mocked(getGRNPrefixesWithStock).mockResolvedValue([{ prefix: 'A', count: 1 }] as never);
  jest.mocked(getGRNDetailById).mockResolvedValue({
    success: true,
    data: { grn: { id: 'g1', gr_no: 'A0298', date: '2026-11-16', customer_id: 'c1', customer_name: 'Fictional Traders' }, items: lots },
  } as never);
  const onSelect = jest.fn();
  const user = userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
  await render(
    <ChooseGoodsSheet isVisible onClose={jest.fn()} onSelect={onSelect} customerId="c1" addedLotIds={[]} keepLotIds={[]} />
  );
  await user.press(await screen.findByRole('button', { name: /^(GRN|આવક પાવતી) A0298,/ }));
  return { onSelect, user };
};

const layout = async (node: ReturnType<typeof screen.getByTestId>) => {
  let host = node;
  while (!host.props.onLayout) host = host.parent!;
  await fireEvent(host, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 60 } } });
};

const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
});
afterEach(async () => {
  setLanguage('en');
  mockWindow = null;
  jest.useRealTimers();
});

describe('the cells of a lot row', () => {
  it('shows the weight, mark, rack, received and left of a lot', async () => {
    await open([FULL]);
    const row = within(screen.getByRole('button', { name: /^Apple, / }));
    expect(row.getByText('Apple')).toBeOnTheScreen();
    expect(row.getByText('14 kg')).toBeOnTheScreen();
    expect(row.getByText('G/4 self')).toBeOnTheScreen();
    // The rack may break after the "/" (a zero-width space is put after it).
    expect(row.getByText('F2/​C7')).toBeOnTheScreen();
    expect(row.getByText('12,500')).toBeOnTheScreen();
    expect(row.getByText('11,250')).toBeOnTheScreen();
  });

  it('shows only the item, received and left for a lot with no weight, mark or rack', async () => {
    await open([BARE]);
    const row = within(screen.getByRole('button', { name: /^Pear, / }));
    expect(row.queryByText(/kg/)).not.toBeOnTheScreen();
    expect(row.queryByText('null')).not.toBeOnTheScreen();
    expect(row.queryByText('undefined')).not.toBeOnTheScreen();
    expect(row.getByText('50')).toBeOnTheScreen();
    expect(row.getByText('10')).toBeOnTheScreen();
  });

  it('shows the counts and the weight in Gujarati digits in Gujarati, and the mark and rack as written', async () => {
    setLanguage('gu');
    await open([FULL]);
    const row = within(screen.getByRole('button', { name: /^Apple, / }));
    expect(row.getByText('૧૪ કિલો')).toBeOnTheScreen();
    expect(row.getByText('૧૨,૫૦૦')).toBeOnTheScreen();
    expect(row.getByText('૧૧,૨૫૦')).toBeOnTheScreen();
    // Marks and racks are identifiers: kept as written.
    expect(row.getByText('G/4 self')).toBeOnTheScreen();
    expect(row.getByText('F2/​C7')).toBeOnTheScreen();
    expect(row.queryByText('12,500')).not.toBeOnTheScreen();
  });
});

// WH-625: the lots of an open GRN are headed by icons; the heading row is still not a stop for a screen reader.
describe('the headings of the lots table', () => {
  const headings = () => screen.queryAllByTestId(/^table-heading-/, { includeHiddenElements: true });

  it('draws an icon over each column, two for Mark · Rack, with the words as spoken names and no words', async () => {
    // A phone at the ordinary text size, where Mark · Rack has its own column.
    mockWindow = { width: 392, height: 780, scale: 3, fontScale: 1 };
    await open([FULL]);

    expect(headings().map(h => h.props.accessibilityLabel)).toEqual(['Item', 'Mark · Rack', 'Recd', 'Left']);
    expect(headings().map(h => h.queryAll(n => typeof n.props.name === 'string').map(n => n.props.name))).toEqual([
      ['package-variant-closed'],
      ['tag-text-outline', 'view-grid-outline'],
      ['package-down'],
      ['warehouse'],
    ]);
    for (const word of ['Item', 'Mark · Rack', 'Recd', 'Left']) {
      expect(screen.queryByText(word, { includeHiddenElements: true })).not.toBeOnTheScreen();
    }
    // Hidden from a screen reader, as before: every lot row says its own facts.
    expect(screen.queryByLabelText('Mark · Rack')).not.toBeOnTheScreen();
  });
});

describe('the 300 ms tap guard', () => {
  it('ignores a tap that goes down 299 ms after the lot was drawn', async () => {
    const { onSelect, user } = await open([FULL]);
    const lot = screen.getByRole('button', { name: /^Apple, / });
    await layout(lot);
    await wait(299);
    await user.press(lot);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('accepts a tap that goes down 300 ms after the lot was drawn', async () => {
    const { onSelect, user } = await open([FULL]);
    const lot = screen.getByRole('button', { name: /^Apple, / });
    await layout(lot);
    await wait(300);
    await user.press(lot);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ gr_no: 'A0298' }), FULL);
  });

  it('accepts a second tap once the time has passed, after an early one was ignored', async () => {
    const { onSelect, user } = await open([FULL]);
    const lot = screen.getByRole('button', { name: /^Apple, / });
    await layout(lot);
    await wait(100);
    await user.press(lot);
    expect(onSelect).not.toHaveBeenCalled();
    await wait(300);
    await user.press(lot);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
