/**
 * WH-444 ChooseGoodsSheet tests (design section 8 & section 9 point 9):
 * - GRNs start closed; tapping a GRN opens its lots; a lot is a table row (WH-470) showing item, weight, mark, rack,
 *   received and left, spoken as one sentence with "227 boxes received".
 * - A closed one-lot GRN has "Quick add" (WH-459); a tap on a header only opens the GRN.
 * - A tap chooses only when the finger went down 300 ms after the control was drawn (WH-459).
 * - Already-added lots are marked "Already added" and disabled.
 * - Pad digits narrow by GRN number (sole match opens itself), and "abc" / "Number pad" toggles with the text search.
 */
import React from 'react';
import { Keyboard } from 'react-native';
import { act, fireEvent, render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { ChooseGoodsSheet } from '@/features/dispatch/components/ChooseGoodsSheet';
import {
  getCustomerGRNsWithStock,
  getGRNDetailByNumber,
  getGRNPrefixesWithStock,
  searchGRNNumbers,
} from '@/features/dispatch/services/grnDetailService';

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
  getGRNDetailByNumber: jest.fn(),
  getGRNPrefixesWithStock: jest.fn(),
  searchGRNNumbers: jest.fn(),
}));

const GRN_MULTI = { grnId: 'g1', grNo: 'A0298', grnDate: '2026-11-16', customerName: 'Fictional Traders' };
const GRN_SINGLE = { grnId: 'g2', grNo: 'A0299', grnDate: '2026-11-17', customerName: 'Fictional Traders' };

const LOT_1 = {
  id: 'l1', item_id: 'i1', item_name: 'Apple', quantity: 227, stock: 226,
  package_mark: 'G/4 self', packaging: 'boxes', rack: 'F2/C7', weight: 14,
};
const LOT_2 = {
  id: 'l2', item_id: 'i2', item_name: 'Pear', quantity: 50, stock: 10,
  package_mark: 'P/1', packaging: 'boxes', rack: 'F1/C1', weight: 12,
};
const LOT_SINGLE = {
  id: 'l3', item_id: 'i3', item_name: 'Mango', quantity: 40, stock: 40,
  package_mark: 'M/2', packaging: 'crates', rack: 'R3', weight: 20,
};

type Host = ReturnType<typeof screen.getByTestId>;

/** The clock the sheet's 300 ms choose guard reads. */
let now = 1000;

/** Draws a control (the layout event the guard counts from) and lets the guard's 300 ms pass. */
const drawnAndArmed = async (from: Host) => {
  let node = from;
  while (!node.props.onLayout) node = node.parent!;
  await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 60 } } });
  now += 300;
};

const APPLE_ROW = /^Apple, 14 kg each, 227 boxes received, G\/4 self, Rack F2\/C7, 226 boxes left$/;
const MANGO_ROW = /^Mango, .*40 crates received, M\/2, Rack R3, 40 crates left$/;
const appleRow = () => screen.queryByRole('button', { name: APPLE_ROW });

afterEach(() => jest.restoreAllMocks());

beforeEach(() => {
  now = 1000;
  jest.spyOn(performance, 'now').mockImplementation(() => now);
  jest.clearAllMocks();
  jest.mocked(getCustomerGRNsWithStock).mockResolvedValue([GRN_MULTI, GRN_SINGLE] as never);
  jest.mocked(getGRNPrefixesWithStock).mockResolvedValue([{ prefix: 'A', count: 2 }] as never);
  jest.mocked(getGRNDetailByNumber).mockImplementation(async (grNo: string) => {
    if (grNo === 'A0298') {
      return {
        success: true,
        data: { grn: { id: 'g1', gr_no: 'A0298', date: '2026-11-16', customer_id: 'c1', customer_name: 'Fictional Traders' }, items: [LOT_1, LOT_2] },
      } as never;
    }
    return {
      success: true,
      data: { grn: { id: 'g2', gr_no: 'A0299', date: '2026-11-17', customer_id: 'c1', customer_name: 'Fictional Traders' }, items: [LOT_SINGLE] },
    } as never;
  });
});

it('lists GRNs closed, shows original quantity received and mark on expand, and calls onSelect when a lot is tapped', async () => {
  const onSelect = jest.fn();
  const user = userEvent.setup({ delay: 0 });
  await render(
    <ChooseGoodsSheet
      isVisible
      onClose={jest.fn()}
      onSelect={onSelect}
      customerId="c1"
      addedLotIds={['l2']}
      keepLotIds={[]}
    />
  );

  const grnHeader = await screen.findByRole('button', { name: /GRN A0298/ });
  // Initially closed: lots not shown
  expect(appleRow()).not.toBeOnTheScreen();
  expect(screen.queryByText('G/4 self')).not.toBeOnTheScreen();

  // Multi-lot GRN opens on tap
  await user.press(grnHeader);
  const lot1Btn = screen.getByRole('button', { name: APPLE_ROW });
  const shown = within(lot1Btn);
  expect(shown.getByText('Apple')).toBeOnTheScreen();
  expect(shown.getByText('14 kg')).toBeOnTheScreen();
  expect(shown.getByText('G/4 self')).toBeOnTheScreen();
  // The rack may break after the "/" (a zero-width space); received and left are on the row.
  expect(shown.getByText('F2/​C7')).toBeOnTheScreen();
  expect(shown.getByText(/227/)).toBeOnTheScreen();
  expect(shown.getByText('226')).toBeOnTheScreen();
  expect(lot1Btn).toBeEnabled();

  await drawnAndArmed(lot1Btn);
  await user.press(lot1Btn);
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1', gr_no: 'A0298' }), LOT_1);

  // Already added lot is marked and is a disabled button (style guide 13.7, design 9 point 32)
  expect(screen.getByLabelText(/^Pear, .*50 boxes received.*Already added/)).toBeDisabled();
  expect(screen.getByRole('button', { name: /^Pear, .*50 boxes received.*Already added/ })).toBeDisabled();
});

it('chooses a one-lot GRN from its Quick add pill, while a tap on its header only opens it', async () => {
  const onSelect = jest.fn();
  const user = userEvent.setup({ delay: 0 });
  await render(
    <ChooseGoodsSheet
      isVisible
      onClose={jest.fn()}
      onSelect={onSelect}
      customerId="c1"
      addedLotIds={[]}
      keepLotIds={[]}
    />
  );

  // The header says what it holds once the lots of A0299 are loaded
  const singleHeader = await screen.findByRole('button', { name: /GRN A0299.*Mango/ });
  await user.press(singleHeader);
  expect(screen.getByRole('button', { name: MANGO_ROW })).toBeOnTheScreen();
  expect(onSelect).not.toHaveBeenCalled();

  // Closed again, the pill is back
  await user.press(screen.getByRole('button', { name: /GRN A0299.*Mango/ }));
  const pill = screen.getByRole('button', { name: 'Add Mango from GRN A0299' });
  await drawnAndArmed(pill);
  await user.press(pill);
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'g2', gr_no: 'A0299' }), LOT_SINGLE);
});

it('narrows by pad digit (auto-opening a sole match) and toggles between abc text search and Number pad', async () => {
  jest.mocked(searchGRNNumbers).mockResolvedValue([
    { id: 'g1', gr_no: 'A0298', date: '2026-11-16', customer_name: 'Fictional Traders' },
  ] as never);
  const user = userEvent.setup({ delay: 0 });
  await render(
    <ChooseGoodsSheet
      isVisible
      onClose={jest.fn()}
      onSelect={jest.fn()}
      customerId="c1"
      addedLotIds={[]}
      keepLotIds={[]}
    />
  );

  await screen.findByRole('button', { name: /GRN A0298/ });
  await user.press(screen.getByRole('button', { name: 'Enter GRN digit 2' }));

  await waitFor(() => expect(searchGRNNumbers).toHaveBeenCalledWith('2', 'c1', undefined));
  // Sole match auto-opens its lots
  expect(await screen.findByRole('button', { name: APPLE_ROW })).toBeOnTheScreen();

  // Switch to "abc" text search and back to "Number pad"
  await user.press(screen.getByRole('button', { name: 'Type an item or a mark' }));
  expect(screen.getByPlaceholderText('GRN no., item or mark')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Number pad' }));
  expect(screen.getByRole('button', { name: 'Enter GRN digit 2' })).toBeOnTheScreen();
});

it('clears text filter on dialpad button and keyboardDidHide so hidden GRNs reappear (WH-444)', async () => {
  const listen = jest.spyOn(Keyboard, 'addListener');
  const user = userEvent.setup({ delay: 0 });
  await render(
    <ChooseGoodsSheet
      isVisible
      onClose={jest.fn()}
      onSelect={jest.fn()}
      customerId="c1"
      addedLotIds={[]}
      keepLotIds={[]}
    />
  );

  await screen.findByRole('button', { name: /GRN A0299.*Mango/ });

  // Filter by "apple" in abc mode -> A0299 (Mango) is hidden
  await user.press(screen.getByRole('button', { name: 'Type an item or a mark' }));
  await user.type(screen.getByPlaceholderText('GRN no., item or mark'), 'apple');
  expect(appleRow()).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /GRN A0299/ })).not.toBeOnTheScreen();

  // Tapping dialpad clears text and brings back number pad + A0299
  await user.press(screen.getByRole('button', { name: 'Number pad' }));
  expect(screen.getByRole('button', { name: 'Enter GRN digit 2' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /^GRN A0299,/ })).toBeOnTheScreen();

  // Re-open abc -> input is empty; filter again, then emit keyboardDidHide -> pad returns + A0299 reappears
  await user.press(screen.getByRole('button', { name: 'Type an item or a mark' }));
  const searchInput = screen.getByPlaceholderText('GRN no., item or mark');
  expect(searchInput).toHaveDisplayValue('');
  await user.type(searchInput, 'apple');
  expect(screen.queryByRole('button', { name: /GRN A0299/ })).not.toBeOnTheScreen();

  // The keyboard comes up, then goes away (a hide counts only after a show, WH-464)
  for (const event of ['keyboardDidShow', 'keyboardDidHide']) {
    await act(async () => {
      listen.mock.calls.filter(([name]) => name === event).forEach(([, handler]) => (handler as () => void)());
    });
  }
  expect(screen.getByRole('button', { name: 'Enter GRN digit 2' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /^GRN A0299,/ })).toBeOnTheScreen();
});

it('clears the pad query when tapping abc so text search covers all loaded GRNs (WH-444)', async () => {
  jest.mocked(searchGRNNumbers).mockResolvedValue([
    { id: 'g1', gr_no: 'A0298', date: '2026-11-16', customer_name: 'Fictional Traders' },
  ] as never);
  const user = userEvent.setup({ delay: 0 });
  await render(
    <ChooseGoodsSheet
      isVisible
      onClose={jest.fn()}
      onSelect={jest.fn()}
      customerId="c1"
      addedLotIds={[]}
      keepLotIds={[]}
    />
  );

  await screen.findByRole('button', { name: /GRN A0299.*Mango/ });
  await user.press(screen.getByRole('button', { name: 'Enter GRN digit 2' }));
  await waitFor(() => expect(searchGRNNumbers).toHaveBeenCalledWith('2', 'c1', undefined));
  expect(screen.queryByRole('button', { name: /GRN A0299/ })).not.toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Type an item or a mark' }));
  await user.type(screen.getByPlaceholderText('GRN no., item or mark'), 'mango');
  expect(await screen.findByRole('button', { name: MANGO_ROW })).toBeOnTheScreen();
});
