/**
 * WH-539: a customer account's list answer leaves `grn_qty` out for a line from another customer's GRN. `mapBackendDispatch`
 * keeps an absent (or null) quantity unset, never 0; a sent quantity, 0 included, maps as before. The real card then shows
 * the GRN number alone for such a line, never "/0". Only the list answer (the input of the mapping) is made up.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { MemoizedDispatchItem } from '@/components/list-items/MemoizedDispatchItem';
import { mapBackendDispatch } from '@/services/dispatch-service';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 392, height: 780, scale: 3, fontScale: 1 }),
}));

const dispatchWith = (item: Record<string, unknown>) =>
  mapBackendDispatch({
    id: 'd1',
    disp_no: 'DD0001',
    customer_id: 'c1',
    customer_name: 'Example Customer',
    items: [{ item_id: 'i1', item_name: 'Potatoes', disp_qty: 5, gr_no: 'A0244', grn_item_id: 'lot-1', ...item }],
  } as never);
const grnQty = (item: Record<string, unknown>) => dispatchWith(item).items?.[0].grn_qty;

describe('mapBackendDispatch: the received quantity of a line (WH-539)', () => {
  it('leaves it unset when the server sends none', () => {
    expect(grnQty({})).toBeUndefined();
  });

  it('leaves it unset when the server sends null', () => {
    expect(grnQty({ grn_qty: null })).toBeUndefined();
  });

  it('keeps 0 as 0', () => {
    expect(grnQty({ grn_qty: 0 })).toBe(0);
  });

  it('keeps a sent number', () => {
    expect(grnQty({ grn_qty: 200 })).toBe(200);
  });
});

describe('the open list card for a line without a received quantity (WH-539)', () => {
  it('reads the GRN number alone, never "/0"', async () => {
    await render(<MemoizedDispatchItem expanded onPress={jest.fn()} dispatch={dispatchWith({})} />);

    expect(screen.getByText('Potatoes')).toBeOnTheScreen();
    expect(screen.getAllByText(/A0244/, { includeHiddenElements: true }).length).toBeGreaterThan(0);
    // A received quantity is drawn as "GRN - received": neither the dash nor a 0 may stand for an unsent one.
    expect(screen.queryByText('-', { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(screen.queryByText('0', { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(screen.queryByText(/\/\s*0|-\s*0/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  });

  it('reads the GRN number, a dash and the received number when the quantity is sent', async () => {
    await render(<MemoizedDispatchItem expanded onPress={jest.fn()} dispatch={dispatchWith({ grn_qty: 200 })} />);

    expect(screen.getByText('A0244', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByText('-', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByText('200', { includeHiddenElements: true })).toBeOnTheScreen();
  });
});
