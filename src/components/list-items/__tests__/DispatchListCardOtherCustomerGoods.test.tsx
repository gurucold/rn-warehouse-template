/**
 * WH-537: the open lines of a dispatch card on the Dispatch list say "Goods of <owner>" under a line whose GRN belongs to a
 * customer other than the dispatch's. The list answer (`get_dispatch_list_with_items`) carries `grn_customer_id` and
 * `grn_customer_name` per line; ids are compared, never names, and a line from an older server (no id) shows no mark.
 * The real card and lines table run. A closed card shows no mark.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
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

const marks = () => screen.queryAllByTestId(/^dispatch-items-goods-of-/);

beforeEach(() => {
  mockRole = 'staff';
  setLanguage('en');
});
afterEach(() => setLanguage('en'));

it("marks only the line whose GRN customer is not the dispatch's, with the owner's name", async () => {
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

  expect(marks()).toHaveLength(1);
  expect(marks()[0]).toHaveTextContent('Goods of Fictional Stores');
});

it('compares ids, not names', async () => {
  await render(
    <MemoizedDispatchItem
      expanded
      onPress={jest.fn()}
      dispatch={dispatch([line('a', { grn_customer_id: OWNER, grn_customer_name: 'Example Traders' })])}
    />
  );

  expect(marks()).toHaveLength(1);
  expect(marks()[0]).toHaveTextContent('Goods of Example Traders');
});

it('marks no line when an older server sends no GRN customer', async () => {
  await render(<MemoizedDispatchItem expanded onPress={jest.fn()} dispatch={dispatch([line('a', {})])} />);

  expect(screen.getByText('Item a')).toBeOnTheScreen();
  expect(marks()).toEqual([]);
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

  expect(marks()[0]).toHaveTextContent('Fictional Storesનો માલ');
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

  expect(marks()).toEqual([]);
  expect(screen.queryByText(/Goods of/)).not.toBeOnTheScreen();
});

it("shows the mark on a customer's own account too, when the line carries the owner's id and name", async () => {
  mockRole = 'customer';
  await render(
    <MemoizedDispatchItem
      expanded
      onPress={jest.fn()}
      dispatch={dispatch([line('a', { grn_customer_id: OWNER, grn_customer_name: 'Fictional Stores' })])}
    />
  );

  expect(marks()).toHaveLength(1);
  expect(marks()[0]).toHaveTextContent('Goods of Fictional Stores');
});
