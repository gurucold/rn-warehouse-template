/**
 * WH-109: Print on the Dispatch list. The real list, card, Print swipe, print dialog and print service run; only the
 * network reply (an answer the backend really gives) and the screen plumbing are faked.
 *
 *  - Print is offered to admin, supervisor and staff (when the facility has printing on), not to a customer.
 *  - Pressing it opens the print dialog for that dispatch and Print there sends that number with a request_id.
 *  - A failure stays in the dialog with its own text; an unconfirmed job closes the dialog and shows an alert.
 */
import React from 'react';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import DispatchFlashList from '@/components/lists/DispatchFlashList';
import { getDispatchListWithItems } from '@/services/dispatch-service';
import { resetFlashListWindow } from '@/tests/helpers/windowedFlashListMock';
import { showAlert } from '@/utils/alert';
import { showToast } from '@/utils/toast';

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useFocusEffect: require('./focusHarness').useFocusEffect,
}));
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/windowedFlashListMock'));
jest.mock('react-native-reanimated', () => ({ __esModule: true, ...jest.requireActual('react-native-reanimated'), useReducedMotion: () => true }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
// The REAL ReanimatedSwipeable, which also records each mounted row's props. A drag cannot be made under Jest, so a row is
// opened by calling the open callback the library fires after one (a closed row's Print action is hidden from a screen reader, WH-513).
const mockSwipeables: { onSwipeableWillOpen: () => void }[] = [];
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => {
  const mockReact = require('react');
  const Actual = jest.requireActual('react-native-gesture-handler/ReanimatedSwipeable').default;
  return {
    __esModule: true,
    default: mockReact.forwardRef((props: Record<string, unknown>, ref: unknown) => {
      const slot = mockReact.useRef(mockSwipeables.length);
      mockSwipeables[slot.current] = props as unknown as { onSwipeableWillOpen: () => void };
      return mockReact.createElement(Actual, { ...props, ref });
    }),
  };
});
let mockPrinting = true;
jest.mock('@/hooks/useCapability', () => ({ useCapability: () => mockPrinting }));
const mockFetch = jest.fn();
jest.mock('@/config/supabaseConfig', () => ({
  createAuthenticatedFetch: () => mockFetch,
  getCurrentConfig: () => ({ url: 'https://example.invalid', anonKey: 'fictional-anon-key' }),
}));
jest.mock('@/utils/authTokenUtils', () => ({ getAuthTokenString: async () => 'token' }));
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID() }));
jest.mock('@/features/filters/configs', () => ({ DISPATCH_FILTERS: { listKey: 'dispatch-list' } }));
jest.mock('@/features/filters/filterModel', () => ({ readSearch: () => ({ text: '' }) }));
jest.mock('@/features/filters/components/FilteredListHeader', () => ({
  // Draws the title the way the real header does (a heading with the Refresh action when the screen passes onRefresh).
  // With the list's toggle, which these tests tap on to the cards: Print is on the cards only (design section 18).
  FilteredListHeader: ({ title, onRefresh, expand }: { title: string; onRefresh?: () => void; expand: { onToggle: () => void } }) => {
    const { Pressable, Text } = require('react-native');
    const { createElement, Fragment } = require('react');
    const { listRefreshAccessibility } = require('@/components/lists/listRefreshAccessibility');
    return createElement(
      Fragment,
      null,
      createElement(Text, { accessibilityRole: 'header', ...(onRefresh ? listRefreshAccessibility(onRefresh) : null) }, title),
      createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Next view', onPress: expand.onToggle }, createElement(Text, null, 'Next view'))
    );
  },
  filteredEmptyProps: () => ({ activeFilterCount: 0 }),
}));
const mockFilters = {
  request: { p_sort_field: 'disp_no', p_sort_direction: 'desc' } as Record<string, unknown>,
  sort: { field: 'disp_no', order: 'desc' },
  values: {},
  search: '',
};
jest.mock('@/features/filters/useListFilters', () => ({ useListFilters: () => mockFilters }));
jest.mock('@/services/dispatch-service', () => ({
  CUSTOMER_DISPATCH_MAX: 500,
  getDispatchListWithItems: jest.fn(),
  getAssignedCustomerDispatchList: jest.fn(),
}));
const mockAccess = { canManageOrders: true, assignedCustomerIds: ['customer-fictional-1'] };
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => mockAccess }));
let mockRole = 'staff';
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canCreate: true, canUpdate: true, role: mockRole }) }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
const mockState = {
  theme: { preference: 'light', brand: 'orange' },
  auth: { userProfile: { id: 'profile-fictional', role: 'staff', assignedCustomers: [{ id: 'customer-fictional-1', name: 'Fictional Farms' }] } },
};
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));

const dispatchOf = (n: number) => ({
  id: `d${n}`,
  dispatch_id: `d${n}`,
  disp_no: `DD${String(n).padStart(4, '0')}`,
  disp_date: '2026-10-01',
  customer_id: 'customer-fictional-1',
  customer_name: 'Fictional Farms',
  total_qty: 5,
  total_items: 1,
  items: [{ grn_item_id: `d${n}-line`, item_name: `Fictional item ${n}`, disp_qty: 5, grn_qty: 10, gr_no: 'RV1', weight: 50, rack: null, package_mark: null }],
});
const answer = (answered: ReturnType<typeof dispatchOf>[]) => ({
  success: true, message: '', data: { dispatches: answered, pagination: { has_more: false, history_limit_reached: false } },
});
const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => 'application/json' }, json: async () => body });

const SENT = { success: true, message: 'Dispatch range print job submitted', range: { start: 'DD0002', end: 'DD0002', count: 1 }, print_job: { print_job_id: 'j1', cups_job_id: 7, job_uri: 'x', printer: 'P', content_size: 1 } };
const UNCONFIRMED = { success: false, error: 'The printer did not confirm the job', code: 'PRINT_UNCONFIRMED', unconfirmed: true, print_job_id: 'j1' };

async function renderList() {
  jest.mocked(getDispatchListWithItems).mockResolvedValue(answer([dispatchOf(1), dispatchOf(2)]) as never);
  await render(<GestureHandlerRootView><DispatchFlashList /></GestureHandlerRootView>);
  // Lines, then lines with their details, then the cards.
  const nextView = async () => { await user.press(screen.getByRole('button', { name: 'Next view' })); };
  await nextView();
  await nextView();
  expect(screen.queryAllByTestId(/^dispatch-card-d\d$/)).toHaveLength(2);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSwipeables.length = 0;
  mockFetch.mockReset();
  mockRole = 'staff';
  mockPrinting = true;
  resetFlashListWindow();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

const user = userEvent.setup({ delay: 0 });
// The action is drawn behind a closed row but hidden from a screen reader (WH-513): a check that it is offered or not must also see the hidden one.
const printAction = (n: number, hidden = true) => screen.queryAllByLabelText(`Print Dispatch DD000${n}`, { includeHiddenElements: hidden });
// The print dialog is open while its own Print button is on the screen.
const dialogPrint = () => screen.queryByRole('button', { name: 'Print' });
const openPrint = async (n: number) => {
  // The row is swiped open first, as a person does (the library's open callback), which brings its Print action into a screen reader's reach.
  // A pointer press does not reach the action in Jest, so a tap on it is the host's click.
  await act(async () => { mockSwipeables[n - 1].onSwipeableWillOpen(); });
  const action = await screen.findByLabelText(`Print Dispatch DD000${n}`);
  await act(async () => { action.props.onClick({}); });
  await screen.findByRole('button', { name: 'Print' });
};
const pressDialogPrint = () => user.press(screen.getByRole('button', { name: 'Print' }));
const sentBody = () => JSON.parse(mockFetch.mock.calls[0][1].body);
/** How many elements carry a screen-reader "print" action; no role or text query lists them. */
const printActionCount = () => {
  const count = (node: unknown): number => {
    if (!node || typeof node !== 'object') return 0;
    if (Array.isArray(node)) return node.reduce((n: number, child) => n + count(child), 0);
    const { props, children } = node as { props?: { accessibilityActions?: { name: string }[] }; children?: unknown };
    return (props?.accessibilityActions?.some((action) => action.name === 'print') ? 1 : 0) + count(children);
  };
  return count(screen.toJSON());
};

describe('who sees Print', () => {
  it.each(['admin', 'supervisor', 'staff'])('%s: the card offers Print as a swipe action and a screen-reader action', async (role) => {
    mockRole = role;
    await renderList();
    expect(printAction(1).length).toBeGreaterThan(0);
    const pressable = screen.getAllByHintText('Opens the dispatch. Print is in the actions menu.')[0];
    expect(pressable.props.accessibilityActions).toEqual([{ name: 'print', label: 'Print Dispatch DD0001' }]);
    expect(pressable).toHaveProp('accessibilityHint', 'Opens the dispatch. Print is in the actions menu.');
  });

  it('a customer gets no Print', async () => {
    mockRole = 'customer';
    await renderList();
    expect(printAction(1)).toHaveLength(0);
    // The list itself still offers its screen-reader Refresh (WH-220); a customer gets no Print action anywhere.
    expect(printActionCount()).toBe(0);
    expect(screen.queryByText('Print')).not.toBeOnTheScreen();
  });

  it('nobody gets Print where the facility has printing off', async () => {
    mockPrinting = false;
    await renderList();
    expect(printAction(1)).toHaveLength(0);
  });
});

describe('pressing Print', () => {
  it('opens the print dialog for that row and sends that dispatch number with a request_id', async () => {
    mockFetch.mockResolvedValue(reply(200, SENT));
    await renderList();
    expect(dialogPrint()).not.toBeOnTheScreen();

    await openPrint(2);
    expect(dialogPrint()).toBeOnTheScreen();
    await pressDialogPrint();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toBe('https://example.invalid/functions/v1/print-dispatch-preprinted');
    expect(sentBody()).toEqual({ start_disp_no: 'DD0002', end_disp_no: 'DD0002', request_id: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(showToast).toHaveBeenCalledWith('Print job 7 sent to the printer.');
    expect(dialogPrint()).not.toBeOnTheScreen();
  });

  // Each text from the server answer that really produces it (backend: main/index.ts, auth-helpers.ts, print-transport.ts)
  it.each([
    ['printing not set up (503 PRINTING_OFF)', 503, { success: false, code: 'PRINTING_OFF', error: 'Printing is not set up for this facility' }, 'Printing is not set up for this facility. Ask an admin to set it up.'],
    ['not allowed (403 PRINT_FORBIDDEN)', 403, { success: false, error: 'Admin, supervisor or staff access required to print', code: 'PRINT_FORBIDDEN' }, "You aren't allowed to print. Ask an admin."],
    ['printer failed (502 PRINTER_FAILED)', 502, { success: false, error: 'connect ECONNREFUSED', code: 'PRINTER_FAILED' }, "The printer couldn't print the job. Check the printer and try again."],
  ])('%s stays in the dialog with its own text', async (_name, status, body, text) => {
    mockFetch.mockResolvedValue(reply(status, body));
    await renderList();
    await openPrint(1);
    await pressDialogPrint();

    expect(screen.getByText(text)).toBeOnTheScreen();
    expect(dialogPrint()).toBeOnTheScreen();
    expect(showAlert).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('a lost connection stays in the dialog and says to check the connection', async () => {
    mockFetch.mockRejectedValue(new Error('Network request failed'));
    await renderList();
    await openPrint(1);
    await pressDialogPrint();

    expect(screen.getByText("Couldn't reach the print server. Check your connection and try again.")).toBeOnTheScreen();
    expect(dialogPrint()).toBeOnTheScreen();
  });

  it('an unconfirmed job closes the dialog and shows the "Print not confirmed" alert (Product, 2026-11-07)', async () => {
    mockFetch.mockResolvedValue(reply(502, UNCONFIRMED));
    await renderList();
    await openPrint(1);
    await pressDialogPrint();

    expect(showAlert).toHaveBeenCalledWith('Print not confirmed', 'The printer did not confirm the job. Check the printer before printing again.');
    expect(dialogPrint()).not.toBeOnTheScreen();
    expect(showToast).not.toHaveBeenCalled();
  });
});

describe('screen-reader Refresh (WH-220)', () => {
  // The Refresh action sits on the list's title ("Dispatches"), which every sort shows: by date (with date headings) and by number (without).
  it.each([['date', 'dispatch_date'], ['number', 'disp_no']])('the title offers a Refresh action that reads the dispatches again, sorted by %s', async (_name, field) => {
    mockFilters.sort = { field, order: 'desc' };
    await renderList();
    const title = screen.getAllByRole('header').filter((node) => Array.isArray(node.props.accessibilityActions)
      && node.props.accessibilityActions.some((a: { name: string }) => a.name === 'refresh'));
    expect(title).toHaveLength(1);
    expect(title[0]).toHaveTextContent('Dispatches');
    expect(title[0].props.accessibilityActions).toContainEqual({ name: 'refresh', label: 'Refresh' });
    const before = jest.mocked(getDispatchListWithItems).mock.calls.length;
    await fireEvent(title[0], 'accessibilityAction', { nativeEvent: { actionName: 'refresh' } });
    expect(jest.mocked(getDispatchListWithItems).mock.calls.length).toBe(before + 1);
    mockFilters.sort = { field: 'disp_no', order: 'desc' };
  });
});

describe('screen readers (WH-513)', () => {
  it('a closed card hides its Print action from a screen reader, and swiping the card open brings it back', async () => {
    await renderList();
    expect(printAction(1, false)).toHaveLength(0);
    expect(printAction(1).length).toBeGreaterThan(0);

    await act(async () => { mockSwipeables[0].onSwipeableWillOpen(); });
    expect(printAction(1, false).length).toBeGreaterThan(0);
    // Only the card that was swiped.
    expect(printAction(2, false)).toHaveLength(0);
  });
});
