/**
 * WH-439: One Orders list for every role. Warehouse roles see no Orders | Queue switch;
 * customer accounts keep their plain list; ListErrorBoundary guards the list and recovers on Try again.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';

let mockCanManageOrders = true;
let mockListThrows = false;
jest.mock('@/hooks/useRoleBasedAccess', () => ({
  useRoleBasedAccess: () => ({ canManageOrders: mockCanManageOrders }),
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: null } }),
}));
jest.mock('@/hooks/useHaptics', () => ({ triggerSelection: jest.fn() }));
// The server-alert banner (an administrator of a local-only facility) refreshes on focus; there is no navigator here.
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useFocusEffect: require('../components/focusHarness').useFocusEffect,
}));
jest.mock('@/components/lists', () => {
  const { View } = jest.requireActual('react-native');
  return {
    OrderFlashList: () => {
      if (mockListThrows) throw new Error('Fictional drawing failure');
      return <View testID="orders-list" />;
    },
  };
});

import OrdersTab from '../../../app/(tabs)/index';

// A check that something is NOT drawn must also see a node that is mounted but hidden.
const everything = { includeHiddenElements: true } as const;
const here = (testID: string) => expect(screen.getByTestId(testID)).toBeOnTheScreen();
const gone = (testID: string) => expect(screen.queryAllByTestId(testID, everything)).toHaveLength(0);

describe('Orders tab unified list', () => {
  afterEach(() => {
    mockCanManageOrders = true;
  });

  it('shows warehouse roles one Orders list with no Orders | Queue switch', async () => {
    await render(<OrdersTab />);
    here('orders-list');
    expect(screen.queryAllByLabelText('Queue', everything)).toHaveLength(0);
    expect(screen.queryAllByLabelText('Orders', everything)).toHaveLength(0);
  });

  it('shows customers the orders list with no switch', async () => {
    mockCanManageOrders = false;
    await render(<OrdersTab />);
    here('orders-list');
    expect(screen.queryAllByLabelText('Queue', everything)).toHaveLength(0);
    expect(screen.queryAllByLabelText('Orders', everything)).toHaveLength(0);
  });
});

// The tab's list sits in ListErrorBoundary like GRN and Dispatch (owner, 2026-10-17).
describe('Orders tab crash guard', () => {
  afterEach(() => {
    mockListThrows = false;
    jest.restoreAllMocks();
  });

  it('shows "Couldn\'t show the orders" when the list throws, and Try again draws it again', async () => {
    const user = userEvent.setup({ delay: 0 });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockListThrows = true;
    await render(<OrdersTab />);
    gone('orders-list');
    expect(screen.getAllByText("Couldn't show the orders. Try again.")[0]).toBeOnTheScreen();
    const retry = screen.getAllByLabelText('Try loading the orders again')[0];
    expect(retry).toBeOnTheScreen();

    mockListThrows = false;
    await user.press(retry);
    here('orders-list');
    expect(screen.queryAllByText("Couldn't show the orders. Try again.", everything)).toHaveLength(0);
  });
});
