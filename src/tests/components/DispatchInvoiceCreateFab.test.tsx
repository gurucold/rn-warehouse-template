/**
 * The create button of the four list reports (WH-674, product/design/add-button-beside-search.md): a filled button at
 * the right of the search field on Orders, GRN, Dispatches and Invoices, for who may create, and the floating button
 * (56 px, shadow[3]) only where a Dispatches or Invoices list cannot be drawn and so has no search field. The real tabs,
 * lists, header, search field, permission and role hooks: the server's replies, the store and the connection are
 * stand-ins. Fictional data only.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { act, render, screen, userEvent, within } from '@testing-library/react-native';
import { BRANDS, getTokens, radius, touchTarget, type Mode } from '@/theme/tokens';
import { registerDispatchForm } from '@/features/dispatch/utils/openDispatchForms';
import { releaseNewBill } from '@/features/invoice/utils/startNewBill';
import listFilterReducer from '@/store/slices/listFilterSlice';
import { showAlert } from '@/utils/alert';
import GRNListFiori from '@/components/GRNListFiori';
import OrderFlashList from '@/components/lists/OrderFlashList';
import { withGestures } from '@/tests/helpers/gestureRoot';
import DispatchTab from '../../../app/(tabs)/dispatch';
import InvoicesTab from '../../../app/(tabs)/invoices';
import { resetScreenFocus } from './focusHarness';

type Role = 'admin' | 'supervisor' | 'staff' | 'customer';
const profile = (role: Role, linked: string[] = role === 'customer' ? ['customer-fictional-1'] : []) => ({
  id: 'profile-fictional',
  name: 'Fictional Person',
  role,
  assignedCustomerIds: linked,
  assignedCustomers: linked.map(id => ({ id, name: 'Fictional Farms' })),
});
let mockState: { theme: { preference: string; brand: string }; auth: { userProfile: ReturnType<typeof profile> }; listFilters: unknown };
const mockDispatch = jest.fn();
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppStore: () => ({ getState: () => mockState, dispatch: mockDispatch }),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockPush(...args), back: jest.fn() },
  useFocusEffect: require('./focusHarness').useFocusEffect,
}));
jest.mock('@shopify/flash-list', () => ({ FlashList: 'FlashList' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
const mockSearchSheet = { open: jest.fn(), close: jest.fn() };
jest.mock('@/components/CustomerSearchBottomSheet', () => {
  const { forwardRef, useImperativeHandle } = require('react');
  return {
    CustomerSearchBottomSheet: forwardRef((_props: unknown, ref: React.Ref<unknown>) => {
      useImperativeHandle(ref, () => mockSearchSheet);
      return null;
    }),
  };
});
jest.mock('@/hooks/useOrderLiveUpdates', () => ({ useOrderLiveUpdates: () => {} }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true, type: 'wifi' }) }));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: jest.fn(async () => ({ isConnected: true, isInternetReachable: true, type: 'wifi' })), addEventListener: jest.fn(() => jest.fn()), configure: jest.fn() },
}));
// Whether the phone reads its copy (the engine's answer).
let mockOffline = false;
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
  useNeedsConnection: () => mockOffline,
  useNeedsConnectionV3: () => mockOffline,
}));
// The real header, or one that cannot be drawn, to reach a list's fallback state.
let mockListBreaks = false;
jest.mock('@/features/filters/components/FilteredListHeader', () => {
  const real = jest.requireActual('@/features/filters/components/FilteredListHeader');
  return {
    ...real,
    FilteredListHeader: (props: Record<string, unknown>) => {
      if (mockListBreaks) throw new Error('Fictional draw failure');
      const { createElement } = require('react');
      return createElement(real.FilteredListHeader, props);
    },
  };
});
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
// The server: the lists are never answered (their first load stays on screen, with the header), and a bill may start.
const mockRpc = jest.fn((name: string) =>
  name === 'can_make_bills' ? Promise.resolve({ data: { success: true, data: { allowed: true } }, error: null }) : new Promise(() => {})
);
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(async () => ({ rpc: mockRpc })),
  getSupabaseClient: jest.fn(),
}));

const MODES: Mode[] = ['light', 'dark'];
const WAREHOUSE: Role[] = ['admin', 'supervisor', 'staff'];

const CASES = [
  { name: 'Dispatches', Screen: DispatchTab, label: 'Create dispatch', route: '/dispatch-form/step1' },
  { name: 'Invoices', Screen: InvoicesTab, label: 'Create invoice', route: '/invoice-form/step1' },
] as const;

const LISTS = [
  ...CASES,
  { name: 'GRN', Screen: GRNListFiori as React.ComponentType, label: 'Create GRN', route: '/grn-form/step1' },
  { name: 'Orders', Screen: OrderFlashList as React.ComponentType, label: 'Create order', route: null },
] as const;

async function mount(Screen: React.ComponentType, { brand = 'orange', mode = 'light' as Mode, role = 'admin' as Role, linked }: { brand?: string; mode?: Mode; role?: Role; linked?: string[] } = {}) {
  mockState = {
    theme: { preference: mode, brand },
    auth: { userProfile: profile(role, linked) },
    listFilters: listFilterReducer(undefined, { type: 'fictional/init' }),
  };
  await render(<Screen />, withGestures);
}

const findFab = (label: string) => screen.queryByRole('button', { name: label });

beforeEach(() => {
  jest.clearAllMocks();
  mockOffline = false;
  mockListBreaks = false;
  resetScreenFocus();
  releaseNewBill();
  for (const method of ['log', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe.each(LISTS)('$name list: the create button beside the search field', ({ Screen, label, route }) => {
  it.each(BRANDS.flatMap(brand => MODES.map(mode => [brand, mode] as const)))(
    'is a touch-target brand.fill button after the field, in its row, in %s %s',
    async (brand, mode) => {
      const t = getTokens(brand, mode);
      await mount(Screen, { brand, mode });
      const button = screen.getByRole('button', { name: label });
      expect(button).toHaveStyle({ width: touchTarget, minHeight: touchTarget, borderRadius: radius.button, backgroundColor: t.brand.fill });
      expect(StyleSheet.flatten(button.props.style).position).toBeUndefined();
      // One row holds the field and then the button.
      const row = button.parent!;
      expect(StyleSheet.flatten(row.props.style).flexDirection).toBe('row');
      const inRow = row.queryAll(node => (node.type as unknown) === 'TextInput' || node.props.accessibilityLabel === label);
      expect(inRow.map(node => (node.type as unknown) === 'TextInput')).toEqual([true, false]);
      expect(within(button).queryByText(/./)).not.toBeOnTheScreen();
    }
  );

  it.each(WAREHOUSE)('is offered to %s and there is only one', async role => {
    await mount(Screen, { role });
    expect(screen.getAllByRole('button', { name: label })).toHaveLength(1);
  });

  it('opens its form, or the customer search on Orders', async () => {
    await mount(Screen, { role: 'staff' });
    await userEvent.press(screen.getByRole('button', { name: label }));
    if (route) {
      expect(mockPush).toHaveBeenCalledTimes(1);
      expect(mockPush).toHaveBeenCalledWith(route);
    } else {
      expect(mockSearchSheet.open).toHaveBeenCalledTimes(1);
      expect(mockPush).not.toHaveBeenCalled();
    }
  });
});

describe('a customer account', () => {
  it.each(LISTS.filter(list => list.name !== 'Orders'))('has no create button on $name', async ({ Screen, label }) => {
    await mount(Screen, { role: 'customer' });
    // The search field is there, and takes the row alone.
    expect(screen.queryAllByRole('button', { name: label })).toHaveLength(0);
  });

  it('has it on Orders, and it opens the order of its one business', async () => {
    await mount(OrderFlashList as React.ComponentType, { role: 'customer' });
    await userEvent.press(screen.getByRole('button', { name: 'Create order' }));
    expect(mockPush).toHaveBeenCalledWith('/orders/customer-fictional-1');
  });

  it('has none on Orders when no business is linked', async () => {
    await mount(OrderFlashList as React.ComponentType, { role: 'customer', linked: [] });
    expect(screen.queryByRole('button', { name: 'Create order' })).not.toBeOnTheScreen();
  });
});

describe('offline', () => {
  it.each(LISTS.filter(list => list.name !== 'GRN'))('$name offers no create button', async ({ Screen, label }) => {
    mockOffline = true;
    await mount(Screen);
    expect(screen.queryByRole('button', { name: label })).not.toBeOnTheScreen();
  });

  it('GRN keeps it: a GRN can be written down without a connection', async () => {
    mockOffline = true;
    await mount(GRNListFiori as React.ComponentType);
    await userEvent.press(screen.getByRole('button', { name: 'Create GRN' }));
    expect(mockPush).toHaveBeenCalledWith('/grn-form/step1');
  });
});

describe.each(CASES)('$name tab create action', ({ Screen, label, route }) => {
  beforeEach(() => {
    mockListBreaks = true;
  });

  it.each(BRANDS.flatMap(brand => MODES.map(mode => [brand, mode] as const)))(
    'is a 56 px brand.fill floating button in %s %s',
    async (brand, mode) => {
      const t = getTokens(brand, mode);
      await mount(Screen, { brand, mode });
      const fab = screen.getByRole('button', { name: label });
      expect(fab).toBeOnTheScreen();
      expect(fab).toHaveStyle({ position: 'absolute', width: 56, height: 56, backgroundColor: t.brand.fill });
      // The Invoices tab asks the server whether a bill may start (WH-205) before it opens the form, so the press is awaited.
      await userEvent.press(fab);
      expect(mockPush).toHaveBeenCalledWith(route);
    }
  );

  it('is hidden for roles that cannot create', async () => {
    await mount(Screen, { role: 'customer' });
    expect(findFab(label)).not.toBeOnTheScreen();
  });

  it('is hidden offline', async () => {
    mockOffline = true;
    await mount(Screen);
    expect(findFab(label)).not.toBeOnTheScreen();
  });
});

describe('Dispatches tab: Create dispatch', () => {
  it('empties the form before step 1 opens, so a new dispatch carries nothing an earlier form left', async () => {
    await mount(DispatchTab);

    await userEvent.press(screen.getByRole('button', { name: 'Create dispatch' }));

    expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'dispatchForm/resetForm' }));
    expect(mockPush).toHaveBeenCalledWith('/dispatch-form/step1');
    expect(mockDispatch.mock.invocationCallOrder[0]).toBeLessThan(mockPush.mock.invocationCallOrder[0]);
  });

  it('a second tap before the tab is back in front opens nothing more', async () => {
    await mount(DispatchTab);
    const fab = screen.getByRole('button', { name: 'Create dispatch' });

    // Two taps in one go, before the screen draws again: the host's click handler is what a tap calls.
    await act(async () => { fab.props.onClick(); fab.props.onClick(); });

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledTimes(1);
  });

  // Review 2026-10-20, finding 3: the form that is open (maybe hidden under other screens) is asked about BEFORE the
  // store is emptied; emptying it first would leave the open form without its data.
  it('while another dispatch form is open: says which, and resets and opens nothing', async () => {
    const release = registerDispatchForm({ kind: 'edit', id: 'd-7', number: 'DD0007' });
    try {
      await mount(DispatchTab);

      await userEvent.press(screen.getByRole('button', { name: 'Create dispatch' }));

      expect(showAlert).toHaveBeenCalledWith('Another dispatch is open', 'Finish or cancel the edit of dispatch DD0007 first.', expect.any(Array));
      expect(mockDispatch).not.toHaveBeenCalled();
      expect(mockPush).not.toHaveBeenCalled();

      // A later tap, once that form is closed, opens as usual.
      release();
      await userEvent.press(screen.getByRole('button', { name: 'Create dispatch' }));
      expect(mockPush).toHaveBeenCalledWith('/dispatch-form/step1');
    } finally {
      release();
    }
  });
});
