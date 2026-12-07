/**
 * WH-487: the swipe hint above a lot's line table goes once any lot's table is swiped, and stays gone after leaving and
 * reopening the tab, until the app is closed. The memory is module state, so these cases live in their own file (Jest
 * gives each file a fresh module registry). The real tab, table and memory run; only the pan gesture is driven.
 */
import React from 'react';
import { GestureHandlerRootView, Gesture, State } from 'react-native-gesture-handler';
import { fireGestureHandler } from 'react-native-gesture-handler/jest-utils';
import { AccessibilityInfo } from 'react-native';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { resetScreenReaderKnown } from '@/hooks/useScreenReader';
import { markLineTableSwiped } from '@/features/invoice/components/items/swipeHintMemory';
import { InvoiceLineItemsTab, type InvoiceLineItem } from '../InvoiceLineItemsTab';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppStore: () => ({ getState: () => ({ invoiceForm: { items: [], editedItems: {}, bulkPricing: {}, header: {} } }), subscribe: () => () => undefined, dispatch: jest.fn() }),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 780, scale: 3, fontScale: 1 }),
}));

const line = (over: Partial<InvoiceLineItem> & { id: string }): InvoiceLineItem => ({
  item_name: 'Cumin Seed',
  charge: 9,
  charge_per_unit: 9,
  labour_rate: 3,
  tax: 5,
  grn_id: 'grn-1',
  gr_no: 'BIG001',
  grn_item_id: 'lot-cumin',
  package_mark: 'CS/1',
  weight: 50,
  dispatch_id: `d-${over.id}`,
  dispatch_no: `BDG0${over.id}`,
  dispatch_date: '2026-05-10',
  dispatch_qty: 10,
  no_of_days: 35,
  duration: '1.5',
  server_tax_amount: 8.25,
  server_total_amount: 173.25,
  ...over,
});
const cumin1 = line({ id: '01' });
const cumin2 = line({ id: '02', dispatch_qty: 20, dispatch_date: '2026-06-01', no_of_days: 57, duration: '2', server_tax_amount: 21, server_total_amount: 441 });
const pepper = line({ id: '03', item_name: 'Black Pepper', grn_item_id: 'lot-pepper', package_mark: '', weight: 25, charge: 12, charge_per_unit: 12, labour_rate: 0, tax: 0, dispatch_qty: 5, server_tax_amount: 0, server_total_amount: 90 });
const items = [cumin1, pepper, cumin2];

const hint = 'Swipe the table sideways to see more';
const draw = () => render(<GestureHandlerRootView><InvoiceLineItemsTab items={items} /></GestureHandlerRootView>);
const openCumin = () => userEvent.press(screen.getByTestId('invoice-group-row-lot-cumin', { includeHiddenElements: true }));

beforeEach(() => {
  resetScreenReaderKnown();
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
});
afterEach(() => {
  resetScreenReaderKnown();
  jest.restoreAllMocks();
});

it('shows the swipe hint and takes it away once a lot\'s table is swiped, also after leaving and reopening the tab', async () => {
  // The real pan gesture of the table, taken as it is made, so the test can swipe it.
  const pans: ReturnType<typeof Gesture.Pan>[] = [];
  const makePan = Gesture.Pan.bind(Gesture);
  jest.spyOn(Gesture, 'Pan').mockImplementation(() => {
    const pan = makePan();
    pans.push(pan);
    return pan;
  });
  await draw();
  await openCumin();
  expect(screen.getByText(hint)).toBeOnTheScreen();

  expect(pans.length).toBeGreaterThan(0);
  await act(async () => {
    fireGestureHandler(pans[pans.length - 1], [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationX: -60, velocityX: -200 },
      { state: State.END, translationX: -60, velocityX: -200 },
    ]);
  });
  expect(screen.queryByText(hint)).not.toBeOnTheScreen();

  // Leave the tab and come back: the hint is not drawn again.
  await screen.unmount();
  await draw();
  await openCumin();
  expect(screen.getByText('Dispatch')).toBeOnTheScreen();
  expect(screen.queryByText(hint)).not.toBeOnTheScreen();
});

it('does not draw the hint on any lot once a swipe is remembered', async () => {
  markLineTableSwiped();
  await draw();
  await openCumin();
  expect(screen.getByText('Dispatch')).toBeOnTheScreen();
  expect(screen.queryByText(hint)).not.toBeOnTheScreen();
});
