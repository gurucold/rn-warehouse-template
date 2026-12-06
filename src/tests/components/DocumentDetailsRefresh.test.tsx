/**
 * WH-490: pull to refresh on every tab of the GRN, dispatch and invoice details pages, and the strip a failed pull
 * leaves on GRN and dispatch details. The real pages, tabs and services run; only the network replies (the
 * authenticated client's rpc), the phone's connection check (NetInfo) and native or unrelated parts are stand-ins.
 * Fictional data only.
 */
import React from 'react';
import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import GRNDetailScreen from '../../../app/grn-details/[id]';
import DispatchDetailScreen from '../../../app/dispatch-details/[id]';
import InvoiceDetailScreen from '../../../app/invoice-details/[id]';
import { formatLoadedAt } from '@/utils/formatters';

const mockRpc = jest.fn();
const mockNet = { offline: false };

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'doc-1' }),
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  Stack: { Screen: (props: object) => { const { StackScreenMock } = require('@/tests/helpers/stackScreenMock'); return <StackScreenMock {...props} />; } },
  useFocusEffect: jest.fn(),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('react-native-paper', () => ({ Portal: ({ children }: { children?: React.ReactNode }) => children, Snackbar: () => null }));
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/flashListMock'));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    fetch: jest.fn(async () => ({ isConnected: !mockNet.offline, isInternetReachable: !mockNet.offline, type: 'wifi' })),
    addEventListener: jest.fn(() => () => undefined),
  },
}));
jest.mock('@/store/hooks', () => {
  const state = { auth: { user: { id: 'u' }, session: {}, userProfile: { id: 'u', role: 'admin' } }, theme: { preference: 'light', brand: 'orange' } };
  return { useAppDispatch: () => jest.fn(), useAppStore: () => ({ getState: () => state, dispatch: jest.fn() }), useAppSelector: (selector: (s: unknown) => unknown) => selector(state) };
});
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canCreate: true, canUpdate: true, canDelete: true, isCustomer: false }) }));
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => ({ role: 'admin', canManageOrders: true, assignedCustomerIds: [] }) }));
jest.mock('@/hooks/useBackHandler', () => ({ useBackHandler: jest.fn() }));
jest.mock('@/hooks/useCanPrint', () => ({ useCanPrint: () => true }));
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(async () => ({ rpc: (...args: unknown[]) => mockRpc(...args) })),
  createAuthenticatedFetch: jest.fn(),
  getCurrentConfig: () => ({ url: 'https://example.invalid', anonKey: 'k' }),
}));
jest.mock('@/config/nativeHandoff', () => ({ withNativeHandoff: (fn: () => unknown) => fn() }));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true })),
}));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/features/dispatch/components/LostAnswerStrip', () => ({ LostAnswerStrip: () => null }));
jest.mock('@/features/grn/components/LostAnswerNotice', () => ({ LostAnswerNotice: () => null }));
jest.mock('@/services/pdf-service', () => ({ generateGRNPDF: jest.fn(), generateDispatchPDF: jest.fn(), generateInvoicePDF: jest.fn(), pdfRefusalText: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn(), printDispatchRange: jest.fn(), printInvoiceRange: jest.fn(), printFailureMessage: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('@/utils/alert', () => ({ ...jest.requireActual('@/utils/alert'), showAlert: jest.fn() }));
jest.mock('@/features/grn/rates/GrnItemRates', () => ({ GrnItemRates: () => null }));
jest.mock('@/features/payments/usePaymentsVisible', () => ({ usePaymentsVisible: () => true }));

type Page = 'grn' | 'dispatch' | 'invoice';
type Reply = { data: unknown; error: { message: string } | null };

const LOST: Reply = { data: null, error: { message: 'Network request failed' } };
const ok = (data: unknown): Reply => ({ data, error: null });

const documents = {
  grn: ok({ success: true, data: { grn: { id: 'doc-1', gr_no: 'A0301', date: '2026-10-01', items: [{ id: 'l1', item_name: 'Potatoes', qty: 10, stock: 4, packaging: 'Bag' }], statistics: {}, processed_header_images: [] } } }),
  dispatch: ok({ success: true, data: { dispatch: { id: 'doc-1', disp_no: 'I6812', disp_date: '2026-10-02', items: [], processed_images: [] } } }),
  invoice: ok({ success: true, data: { header: { invoice_number: 2620, invoice_date: '2026-10-01', gr_no: 'A0301', total: 100, tax_amount: 5, labour: 0, discount: 0 }, items: [] } }),
};
const askName = { grn: 'get_grn_details', dispatch: 'get_dispatch_details', invoice: 'get_invoice_data' } as const;
const tabNames = {
  grn: ['Overview', 'Items', 'Dispatches', 'Images', 'Invoices'],
  dispatch: ['Overview', 'Items', 'GRNs', 'Images', 'Invoices'],
  invoice: ['Overview', 'Line items', 'Breakdown', 'Payments'],
} as const;
const Screens = { grn: GRNDetailScreen, dispatch: DispatchDetailScreen, invoice: InvoiceDetailScreen } as const;

/** What the fake server answers, per rpc name; anything not named gets an empty good answer. */
let replies: Record<string, Reply> = {};
const asked = (name: string) => mockRpc.mock.calls.filter(call => call[0] === name).length;

const user = () => userEvent.setup({ delay: 0 });
const pullers = () => screen.container.queryAll(node => (node.props as { refreshControl?: unknown }).refreshControl != null);
const control = () => pullers()[0].props.refreshControl.props as { onRefresh: () => void; refreshing: boolean };
const pull = async () => {
  await act(async () => { control().onRefresh(); });
  await waitFor(() => expect(control().refreshing).toBe(false));
};
const tabByName = (name: string) => screen.findByRole('tab', { name: new RegExp(`^${name}`) });
const openTab = async (name: string) => { await user().press(await tabByName(name)); };
const mount = async (page: Page) => {
  replies = { [askName[page]]: documents[page] };
  const Screen = Screens[page];
  await render(<Screen />);
  await tabByName(tabNames[page][0]);
};
const STRIP = { grn: "Couldn't refresh this GRN.", dispatch: "Couldn't refresh this dispatch." } as const;
const RETRY = { grn: 'Try loading the GRN again', dispatch: 'Try loading the dispatch again' } as const;

beforeEach(() => {
  jest.clearAllMocks();
  mockNet.offline = false;
  replies = {};
  mockRpc.mockImplementation(async (name: string) => replies[name] ?? ok({ success: true, data: [] }));
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) jest.spyOn(console, level).mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe.each(['grn', 'dispatch', 'invoice'] as const)('%s details: pull to refresh (WH-490)', page => {
  it.each(tabNames[page].map(name => [name]))('the %s tab offers the pull, and a pull asks the server again', async name => {
    await mount(page);
    await openTab(name);
    expect(pullers().length).toBeGreaterThan(0);
    const before = asked(askName[page]);
    await pull();
    expect(asked(askName[page])).toBe(before + 1);
  });

  it('a pull while the phone is offline asks nothing, ends at once, and leaves the page without a failure strip', async () => {
    await mount(page);
    mockNet.offline = true;
    const before = mockRpc.mock.calls.length;
    await pull();
    expect(mockRpc.mock.calls.length).toBe(before);
    expect(screen.queryByTestId(`${page}-details-stale-strip`)).not.toBeOnTheScreen();
    expect(await tabByName(tabNames[page][0])).toBeOnTheScreen();
  });
});

describe.each(['grn', 'dispatch'] as const)('%s details: a failed pull (WH-490)', page => {
  it('shows the strip under the tabs with Try again, keeps the page, and Try again asks again and clears the strip on a good answer', async () => {
    await mount(page);
    replies[askName[page]] = LOST;
    await pull();
    expect(await screen.findByText(STRIP[page])).toBeOnTheScreen();
    expect(screen.getByText(/^Showing what was loaded at /)).toBeOnTheScreen();
    expect(screen.getByText('Try again')).toBeOnTheScreen();
    expect(await tabByName(tabNames[page][0])).toBeOnTheScreen();

    const before = asked(askName[page]);
    replies[askName[page]] = documents[page];
    await user().press(screen.getByRole('button', { name: RETRY[page] }));
    await waitFor(() => expect(screen.queryByText(STRIP[page])).not.toBeOnTheScreen());
    expect(asked(askName[page])).toBe(before + 1);
  });

  it('Try again that fails again keeps the strip', async () => {
    await mount(page);
    replies[askName[page]] = LOST;
    await pull();
    await screen.findByText(STRIP[page]);
    const before = asked(askName[page]);
    await user().press(screen.getByRole('button', { name: RETRY[page] }));
    await waitFor(() => expect(asked(askName[page])).toBe(before + 1));
    await waitFor(() => expect(control().refreshing).toBe(false));
    expect(screen.getByText(STRIP[page])).toBeOnTheScreen();
  });

  it('a good pull shows no strip', async () => {
    await mount(page);
    await pull();
    expect(screen.queryByText(STRIP[page])).not.toBeOnTheScreen();
  });
});

describe.each([['grn', /A0301/], ['dispatch', /I6812/], ['invoice', /2620/]] as const)('%s details: the screen reader "Refresh" action (WH-515, WH-519)', (page, number) => {
  const heading = () => screen.getByRole('header', { name: number });
  const choose = async (actionName: string) => {
    await fireEvent(heading(), 'accessibilityAction', { nativeEvent: { actionName } });
  };

  it("offers Refresh in the heading's actions menu", async () => {
    await mount(page);
    expect(heading().props.accessibilityActions).toEqual([{ name: 'refresh', label: 'Refresh' }]);
  });

  it('choosing Refresh asks the server again, as a pull does', async () => {
    await mount(page);
    const before = asked(askName[page]);
    await choose('refresh');
    await waitFor(() => expect(asked(askName[page])).toBe(before + 1));
  });

  it('another action asks nothing', async () => {
    await mount(page);
    const before = mockRpc.mock.calls.length;
    await choose('print');
    expect(mockRpc.mock.calls.length).toBe(before);
  });
});

describe.each([['grn', /A0301/], ['dispatch', /I6812/]] as const)('%s details: failed screen reader "Refresh" (WH-515)', (page, number) => {
  const heading = () => screen.getByRole('header', { name: number });
  const choose = async (actionName: string) => {
    await fireEvent(heading(), 'accessibilityAction', { nativeEvent: { actionName } });
  };

  it('a failed Refresh leaves the failed-refresh strip, as a failed pull does', async () => {
    await mount(page);
    replies[askName[page]] = LOST;
    await choose('refresh');
    expect(await screen.findByText(STRIP[page])).toBeOnTheScreen();
  });
});

describe.each(['grn', 'dispatch'] as const)('%s details: what the strip says (WH-490)', page => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('names the time of the last good read, not the time of the failed pull', async () => {
    const realNow = Date.now.bind(Date);
    let offsetMs = 0;
    jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offsetMs);
    const from = realNow();
    await mount(page);
    const to = realNow();
    offsetMs = 3 * 60 * 60 * 1000;
    replies[askName[page]] = LOST;
    await pull();
    await screen.findByText(STRIP[page]);
    const expected = [from, to].map(at => `Showing what was loaded at ${formatLoadedAt(at)}.`);
    expect(expected).toContain(screen.getByText(/^Showing what was loaded at /).props.children);
  });
});
