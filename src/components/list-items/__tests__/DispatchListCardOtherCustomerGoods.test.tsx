/**
 * WH-537, WH-609 (Rework 12): a line of a dispatch card on the Dispatch list whose GRN belongs to a customer other than the
 * dispatch's says "goods of <owner>" in its spoken label only; neither the open card nor the opened line shows "Goods of …".
 * The list answer (`get_dispatch_list_with_items`) carries `grn_customer_id` and `grn_customer_name` per line; ids are
 * compared, never names. The real card and lines table run.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { setLanguage } from '@/i18n';
import { MemoizedDispatchItem } from '@/components/list-items/MemoizedDispatchItem';
import type { Dispatch } from '@/services/dispatch-service';

let mockRole = 'staff';
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { role: mockRole } } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 392, height: 780, scale: 3, fontScale: 1 }),
}));

const DISPATCH_CUSTOMER = '22222222-3333-4444-8555-666666666666';
const OWNER = '99999999-3333-4444-8555-666666666666';

const line = (id: string, extra: Record<string, unknown>) => ({
  grn_item_id: id,
  item_name: `Item ${id}`,
  rack: 'B-14',
  package_mark: 'PM',
  weight: 50,
  gr_no: '311',
  grn_qty: 200,
  disp_qty: 100,
  ...extra,
});
const dispatch = (items: unknown[]) =>
  ({
    dispatch_id: 'd1',
    disp_no: '42',
    disp_date: '2026-10-09',
    customer_id: DISPATCH_CUSTOMER,
    customer_name: 'Example Traders',
    total_qty: 200,
    total_items: items.length,
    registration: 'GJ01AB1234',
    items,
  }) as unknown as Dispatch;

/** Opens a line's details (where "Goods of …" used to show) and checks that they are open. */
const openLine = async (id: string) => {
  await userEvent.press(screen.getByTestId(`dispatch-line-toggle-d1-item-${id}`));
  expect(screen.getByTestId(`dispatch-line-sub-d1-item-${id}`)).toBeOnTheScreen();
};
const noGoodsOfText = (text: RegExp = /Goods of/) =>
  expect(screen.queryByText(text, { includeHiddenElements: true })).not.toBeOnTheScreen();

beforeEach(() => {
  mockRole = 'staff';
  setLanguage('en');
});
afterEach(() => setLanguage('en'));

it("says the owner only for the line whose GRN customer is not the dispatch's, and shows no \"Goods of\" line", async () => {
  await render(
    <MemoizedDispatchItem
      expanded
      onPress={jest.fn()}
      dispatch={dispatch([
        line('a', { grn_customer_id: OWNER, grn_customer_name: 'Fictional Stores' }),
        line('b', { grn_customer_id: DISPATCH_CUSTOMER, grn_customer_name: 'Example Traders' }),
      ])}
    />
  );
  await openLine('a-0');
  await openLine('b-1');

  expect(screen.getAllByLabelText(/goods of/)).toHaveLength(1);
  expect(screen.getByLabelText(/Item a, goods of Fictional Stores/)).toBeOnTheScreen();
  noGoodsOfText();
});

it('compares ids, not names', async () => {
  await render(
    <MemoizedDispatchItem
      expanded
      onPress={jest.fn()}
      dispatch={dispatch([line('a', { grn_customer_id: OWNER, grn_customer_name: 'Example Traders' })])}
    />
  );
  await openLine('a-0');

  expect(screen.getByLabelText(/Item a, goods of Example Traders/)).toBeOnTheScreen();
  noGoodsOfText();
});

it('marks no line when an older server sends no GRN customer', async () => {
  await render(<MemoizedDispatchItem expanded onPress={jest.fn()} dispatch={dispatch([line('a', {})])} />);

  await openLine('a-0');

  expect(screen.getByText('Item a')).toBeOnTheScreen();
  expect(screen.queryByLabelText(/goods of/)).not.toBeOnTheScreen();
  noGoodsOfText();
});

it('is in Gujarati', async () => {
  setLanguage('gu');
  await render(
    <MemoizedDispatchItem
      expanded
      onPress={jest.fn()}
      dispatch={dispatch([line('a', { grn_customer_id: OWNER, grn_customer_name: 'Fictional Stores' })])}
    />
  );
  await openLine('a-0');

  expect(screen.getByLabelText(/Fictional Storesનો માલ/)).toBeOnTheScreen();
  noGoodsOfText(/નો માલ/);
});

it('shows no mark on a closed card', async () => {
  await render(
    <MemoizedDispatchItem
      expanded={false}
      onPress={jest.fn()}
      onToggle={jest.fn()}
      dispatch={dispatch([line('a', { grn_customer_id: OWNER, grn_customer_name: 'Fictional Stores' })])}
    />
  );

  // The card is drawn, and neither what it shows nor what it says names another owner.
  expect(screen.getByText('Example Traders')).toBeOnTheScreen();
  expect(screen.queryByLabelText(/goods of/)).not.toBeOnTheScreen();
  noGoodsOfText(/[Gg]oods of/);
});

it("says the owner on a customer's own account too, with no \"Goods of\" line", async () => {
  mockRole = 'customer';
  await render(
    <MemoizedDispatchItem
      expanded
      onPress={jest.fn()}
      dispatch={dispatch([line('a', { grn_customer_id: OWNER, grn_customer_name: 'Fictional Stores' })])}
    />
  );
  await openLine('a-0');

  expect(screen.getByLabelText(/Item a, goods of Fictional Stores/)).toBeOnTheScreen();
  noGoodsOfText();
});
