/**
 * WH-444 ChooseGoodsSheet tests (design section 8 & section 9 point 9):
 * - GRNs start closed; tapping a multi-lot GRN opens its lots; lot first line shows item · received with unit and
 *   LotFacts mark ("Apple · 227 boxes" + "G/4 self"), spoken with "227 boxes received", second line "F2/C7 · 226 left".
 * - One-lot GRN is chosen by tapping its header directly.
 * - Already-added lots are marked "Already added" and disabled.
 * - Pad digits narrow by GRN number (sole match opens itself), and "abc" / "Number pad" toggles with the text search.
 */
import React from 'react';
import { Keyboard } from 'react-native';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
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

beforeEach(() => {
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
  expect(screen.queryByText('Apple · 227 boxes')).not.toBeOnTheScreen();

  // Multi-lot GRN opens on tap
  await user.press(grnHeader);
  expect(screen.getByText('Apple · 227 boxes')).toBeOnTheScreen();
  expect(screen.getByText('G/4 self')).toBeOnTheScreen();
  expect(screen.getByText('F2/C7 · 226 boxes left')).toBeOnTheScreen();

  const lot1Btn = screen.getByRole('button', { name: /Apple, 227 boxes received, G\/4 self, Rack F2\/C7, 226 boxes left/ });
  expect(lot1Btn).toBeEnabled();

  // Already added lot is marked and disabled
  const lot2Btn = screen.getByRole('button', { name: /Pear, 50 boxes received.*Already added/ });
  expect(lot2Btn).toBeDisabled();

  await user.press(lot1Btn);
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1', gr_no: 'A0298' }), LOT_1);
});

it('chooses a one-lot GRN directly from its header', async () => {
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

  // Wait until lots of A0299 are loaded (holds text appears)
  const singleHeader = await screen.findByRole('button', { name: /GRN A0299.*Mango/ });
  await user.press(singleHeader);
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
  expect(await screen.findByText('Apple · 227 boxes')).toBeOnTheScreen();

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
  expect(screen.getByText('Apple · 227 boxes')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /GRN A0299/ })).not.toBeOnTheScreen();

  // Tapping dialpad clears text and brings back number pad + A0299
  await user.press(screen.getByRole('button', { name: 'Number pad' }));
  expect(screen.getByRole('button', { name: 'Enter GRN digit 2' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /GRN A0299/ })).toBeOnTheScreen();

  // Re-open abc -> input is empty; filter again, then emit keyboardDidHide -> pad returns + A0299 reappears
  await user.press(screen.getByRole('button', { name: 'Type an item or a mark' }));
  const searchInput = screen.getByPlaceholderText('GRN no., item or mark');
  expect(searchInput).toHaveDisplayValue('');
  await user.type(searchInput, 'apple');
  expect(screen.queryByRole('button', { name: /GRN A0299/ })).not.toBeOnTheScreen();

  await act(async () => {
    listen.mock.calls.filter(([name]) => name === 'keyboardDidHide').forEach(([, handler]) => (handler as () => void)());
  });
  expect(screen.getByRole('button', { name: 'Enter GRN digit 2' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /GRN A0299/ })).toBeOnTheScreen();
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
  expect(await screen.findByText('Mango · 40 crates')).toBeOnTheScreen();
});
