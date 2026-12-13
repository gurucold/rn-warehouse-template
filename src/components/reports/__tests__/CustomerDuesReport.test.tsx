import React from 'react';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { configureStore } from '@reduxjs/toolkit';
import { getCustomerDues, type CustomerDues } from '@/services/reporting/statement-service';
import listFilterReducer from '@/store/slices/listFilterSlice';
import reportPrefsReducer from '@/store/slices/reportPrefsSlice';
import { forgetQueries, makeQueryUpdatesImmediate } from '@/tests/helpers/reportQueries';
import CustomerDuesScreen from '../../../../app/reports/customer-dues';

const mockPush = jest.fn();
const mockScrollToIndex = jest.fn();
let mockReduceMotion = false;
let mockStore: ReturnType<typeof makeStore>;

jest.mock('@/store/hooks', () => {
  const { useRef, useSyncExternalStore } = jest.requireActual('react');
  return {
    useAppDispatch: () => mockStore.dispatch,
    useAppSelector: (selector: (state: unknown) => unknown) => {
      const last = useRef(null);
      const read = () => {
        const state = mockStore.getState();
        if (!last.current || last.current.state !== state || last.current.selector !== selector) {
          last.current = { state, selector, value: selector(state) };
        }
        return last.current.value;
      };
      return useSyncExternalStore(mockStore.subscribe, read);
    },
  };
});
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  router: { push: mockPush, back: jest.fn() },
}));
jest.mock('@shopify/flash-list', () => {
  const React = require('react');
  const mock = require('@/tests/helpers/flashListMock');
  const FlashList = React.forwardRef((props: object, ref: unknown) => {
    React.useImperativeHandle(ref, () => ({ scrollToIndex: (...args: unknown[]) => mockScrollToIndex(...args) }));
    return mock.FlashList(props);
  });
  return { ...mock, FlashList };
});
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  ...jest.requireActual('react-native-reanimated'),
  useReducedMotion: () => mockReduceMotion,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/hooks/useHaptics', () => ({ triggerLightTap: jest.fn(), triggerSelection: jest.fn(), triggerMediumTap: jest.fn() }));
jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => ({ origin: 'https://warehouse.example.test', instanceId: 'instance-a', displayName: 'Riverside', companyName: 'Riverside Cold Storage' }),
  onOperatorServerChange: () => () => {},
}));
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn(), getSupabaseClient: jest.fn() }));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/slices/authSlice', () => ({ forceLogoutOnInvalidToken: jest.fn(), logout: { fulfilled: { type: 'auth/logout/fulfilled' } } }));
jest.mock('@/features/phone-copy/money/moneyGate', () => ({ useMoneyOn: () => false }));
jest.mock('@/services/reporting/statement-service', () => ({
  ...jest.requireActual('@/services/reporting/statement-service'),
  getCustomerDues: jest.fn(),
}));

const makeStore = () =>
  configureStore({
    reducer: {
      auth: (state: unknown = { userProfile: { id: 'user-a', name: 'Asha Example', role: 'admin' } }) => state,
      theme: (state = { preference: 'light', brand: 'orange' }) => state,
      listFilters: listFilterReducer,
      reportPrefs: reportPrefsReducer,
    },
  });

const DATA: CustomerDues = {
  as_of: '2026-10-12T10:00:00Z',
  today: '2026-10-12',
  record_payments: true,
  invoices_basis: 'due',
  totals: { invoices_amount: 5000, not_invoiced_left: 1200, not_invoiced_in_store: 800 },
  lots_without_rate: 2,
  customers: [
    {
      customer_id: 'c1',
      name: 'Alpha Cold',
      active: true,
      invoices_amount: 4000,
      not_invoiced_left: 200,
      not_invoiced_in_store: 100,
      lots_without_rate: 0,
      unlinked_paid_amount: null,
      taken_off_amount: null,
      advance_paid_amount: null,
      subtracted: false,
    },
    {
      customer_id: 'c2',
      name: 'Beta Growers',
      active: true,
      invoices_amount: 1000,
      not_invoiced_left: 1000,
      not_invoiced_in_store: 700,
      lots_without_rate: 2,
      unlinked_paid_amount: null,
      taken_off_amount: null,
      advance_paid_amount: null,
      subtracted: false,
    },
  ],
};

jest.setTimeout(30_000);
let restoreQueries: () => void;
beforeAll(() => {
  restoreQueries = makeQueryUpdatesImmediate();
});
afterAll(() => restoreQueries());

beforeEach(() => {
  jest.clearAllMocks();
  forgetQueries();
  mockReduceMotion = false;
  mockStore = makeStore();
  jest.mocked(getCustomerDues).mockResolvedValue({ success: true, message: '', data: DATA } as never);
});

describe('Customer dues search, sorts, and no-rate filter (WH-502)', () => {
  it('supports search with "Showing X of Y", Most due default, and tapping top DuesFigures no-rate line filters and scrolls', async () => {
    const user = userEvent.setup({ delay: 0 });
    await render(<CustomerDuesScreen />);

    expect(await screen.findByText('Alpha Cold')).toBeOnTheScreen();
    expect(screen.getByText('Beta Growers')).toBeOnTheScreen();
    expect(screen.queryByText(/Showing \d+ of \d+/)).toBeNull();
    expect(screen.getByRole('button', { name: /Sorted by Most due/ })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /Lots with no rate/ })).toBeOnTheScreen();

    // Search narrows rows and updates "Showing X of Y"
    await user.type(screen.getByPlaceholderText('Search customers'), 'Alpha');
    expect(await screen.findByText(/Showing 1 of 2/)).toBeOnTheScreen();
    expect(screen.queryByText('Beta Growers')).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Clear all filters and the search' }));
    expect(await screen.findByText('Beta Growers')).toBeOnTheScreen();
    expect(screen.queryByText(/Showing \d+ of \d+/)).toBeNull();

    // Tap top DuesFigures no-rate button: enables Lots with no rate filter and scrolls to row 0 (animated when Reduce Motion is off)
    const topNoRateBtn = screen.getByRole('button', { name: '2 lots have no rate and are not counted.' });
    expect(topNoRateBtn.props.accessibilityHint).toBe('Shows the customers with these lots');
    await user.press(topNoRateBtn);
    await waitFor(() => expect(screen.queryByText('Alpha Cold')).toBeNull());
    expect(screen.getByText('Beta Growers')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Lots with no rate, on. Turn off' })).toBeOnTheScreen();
    expect(mockScrollToIndex).toHaveBeenCalledWith({ index: 0, animated: true });
  });

  it('respects Reduce Motion on no-rate scroll', async () => {
    mockReduceMotion = true;
    const user = userEvent.setup({ delay: 0 });
    await render(<CustomerDuesScreen />);
    await screen.findByText('Alpha Cold');

    await user.press(screen.getByRole('button', { name: '2 lots have no rate and are not counted.' }));
    await waitFor(() => expect(mockScrollToIndex).toHaveBeenCalledWith({ index: 0, animated: false }));
  });

  it('omits Lots with no rate toggle and top no-rate line when lots_without_rate is 0', async () => {
    jest.mocked(getCustomerDues).mockResolvedValue({
      success: true,
      message: '',
      data: { ...DATA, lots_without_rate: 0, customers: [{ ...DATA.customers[0], lots_without_rate: 0 }] },
    } as never);
    await render(<CustomerDuesScreen />);
    await screen.findByText('Alpha Cold');
    expect(screen.queryByRole('button', { name: /Lots with no rate/ })).toBeNull();
    expect(screen.queryByText(/have no rate/)).toBeNull();
  });

  it('hides search and filter bar when no customers owe dues', async () => {
    jest.mocked(getCustomerDues).mockResolvedValue({
      success: true,
      message: '',
      data: {
        ...DATA,
        totals: { invoices_amount: 0, not_invoiced_left: 0, not_invoiced_in_store: 0 },
        lots_without_rate: 0,
        customers: [],
      },
    } as never);
    await render(<CustomerDuesScreen />);
    expect(await screen.findByText('No customer owes anything.')).toBeOnTheScreen();
    expect(screen.queryByPlaceholderText('Search customers')).toBeNull();
    expect(screen.queryByRole('button', { name: /Sorted by/ })).toBeNull();
  });
});
