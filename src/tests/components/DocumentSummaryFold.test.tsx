/**
 * WH-478: on GRN, dispatch and invoice details, scrolling past 48 dp (`touchTarget`) folds the summary to
 * `document-fold-band` (keeping non-normal status tags in the band and accessible), hides folded summary figures
 * from screen readers, and opens back at scroll 0 or on tab change. Real screens, real `DocumentCardTop`,
 * `DocumentContent`, `documentFold`, and `DataTable`; only the network client (rpc), NetInfo, and unrelated native
 * parts are mocked. Fictional data only.
 */
import React from 'react';
import { fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import GRNDetailScreen from '../../../app/grn-details/[id]';
import DispatchDetailScreen from '../../../app/dispatch-details/[id]';
import InvoiceDetailScreen from '../../../app/invoice-details/[id]';
import { touchTarget } from '@/theme/tokens';
import { withGestures } from '@/tests/helpers/gestureRoot';

const mockRpc = jest.fn();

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
    fetch: jest.fn(async () => ({ isConnected: true, isInternetReachable: true, type: 'wifi' })),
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

type Reply = { data: unknown; error: { message: string } | null };
const ok = (data: unknown): Reply => ({ data, error: null });

const grnReply = ok({
  success: true,
  data: {
    grn: {
      id: 'doc-1',
      gr_no: 'A0301',
      date: '2026-10-01',
      customer_details: { id: 'c1', name: 'Fictional Traders' },
      items: [{ id: 'l1', item_name: 'Fictional Potatoes', qty: 10, stock: 4, packaging: 'Bag' }],
      statistics: { total_qty: 10, total_stock: 4, total_dispatched: 6 },
      processed_header_images: [],
    },
  },
});

const pendingDispatchReply = ok({
  success: true,
  data: {
    dispatch: {
      id: 'doc-1',
      disp_no: 'I6812',
      disp_date: '2026-10-02',
      customer_details: { id: 'c1', name: 'Fictional Traders' },
      items: [{ id: 'di-1', grn_item_id: 'l1', item_name: 'Fictional Potatoes', qty: 0, packaging: 'Bag' }],
      statistics: { total_items: 1, total_dispatched_qty: 0, unique_grns: 1, total_invoiced_items: 0, total_invoice_amount: 0 },
      processed_images: [],
    },
  },
});

const cancelledInvoiceReply = ok({
  success: true,
  data: {
    header: {
      invoice_number: 2620,
      invoice_date: '2026-10-01',
      gr_no: 'A0301',
      total: 1180,
      tax_amount: 80,
      labour: 0,
      discount: 0,
      cancelled_at: '2026-10-02T00:00:00Z',
      customer: { id: 'c1', name: 'Fictional Traders' },
    },
    items: [
      {
        item_id: 'il-1',
        charge: 1100,
        tax: 80,
        duration: 1,
        no_of_days: 30,
        labour_rate: 0,
        catalog: { id: 'cat-1', name: 'Fictional Potatoes', packaging: 'Bag', description: '', active: true },
        grn_item: { id: 'l1', name: 'Fictional Potatoes', rack: 'R1', weight: 50, packaging: 'Bag', package_mark: 'M1', pricing_mode: 'MONTHLY', current_stock: 0, original_quantity: 10 },
        dispatch: { id: 'dl-1', quantity: 10, gr_id: 'doc-1', disp_id: 'd-1', gr_trl_id: 'l1', disp_no: 'I6812', disp_date: '2026-10-01' },
      },
    ],
  },
});

const user = () => userEvent.setup({ delay: 0 });
let replies: Record<string, Reply> = {};

const measureSummaryFrom = async (nodeInsideSummary: ReturnType<typeof screen.getByText>, height = 140) => {
  let node: ReturnType<typeof screen.getByText> | null = nodeInsideSummary;
  while (node && !node.props.onLayout) node = node.parent as typeof node | null;
  if (!node) throw new Error('summary layout wrapper not found');
  await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height } } });
};

const scrollable = () => {
  const nodes = screen.container.queryAll(
    node => (node.props as { refreshControl?: unknown; onScroll?: unknown }).refreshControl != null && typeof (node.props as { onScroll?: unknown }).onScroll === 'function'
  );
  if (nodes.length === 0) throw new Error('no scrollable tab content found');
  return nodes[0];
};

const scrollTo = (y: number, content = 2400, viewport = 600) =>
  fireEvent.scroll(scrollable(), {
    nativeEvent: {
      contentOffset: { x: 0, y },
      contentSize: { width: 360, height: content },
      layoutMeasurement: { width: 360, height: viewport },
    },
  });

const folded = () => screen.queryByTestId('document-fold-band') !== null;
/** The summary line (WH-620: "N in stock (of M received)"), the one text of the header that folds away with it. */
const summaryReceived = (options?: { includeHiddenElements: boolean }) => screen.queryAllByText(/^[\d,]+ in stock \(of /, options);

beforeEach(() => {
  jest.clearAllMocks();
  replies = {};
  mockRpc.mockImplementation(async (name: string) => replies[name] ?? ok({ success: true, data: [] }));
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) jest.spyOn(console, level).mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('document details summary fold (WH-478)', () => {
  it('GRN details: folds past touchTarget, hides summary figures from screen readers, and opens at top or tab switch', async () => {
    replies = { get_grn_details: grnReply };
    await render(<GRNDetailScreen />, withGestures);
    await screen.findByTestId('grn-items-table');
    const [receivedLabel] = summaryReceived();
    await measureSummaryFrom(receivedLabel!);

    expect(folded()).toBe(false);
    await scrollTo(touchTarget);
    expect(folded()).toBe(false);

    await scrollTo(touchTarget + 20);
    expect(folded()).toBe(true);
    expect(summaryReceived({ includeHiddenElements: false })).toHaveLength(0);

    await scrollTo(0);
    expect(folded()).toBe(false);
    expect(summaryReceived({ includeHiddenElements: false })).toHaveLength(1);

    // Fold again, then switch to Overview: summary opens.
    await scrollTo(touchTarget + 20);
    expect(folded()).toBe(true);
    await user().press(screen.getByRole('tab', { name: /^Overview/ }));
    expect(folded()).toBe(false);
  });

  it('Dispatch details: folds past touchTarget, keeps non-complete status tag in the band (read aloud), and opens at top', async () => {
    replies = { get_dispatch_details: pendingDispatchReply };
    await render(<DispatchDetailScreen />, withGestures);
    const tag = await screen.findByTestId('dispatch-status-tag');
    await measureSummaryFrom(tag);
    // WH-622: the header of this screen says no count.
    expect(screen.queryByLabelText('1 item', { includeHiddenElements: true })).not.toBeOnTheScreen();

    expect(folded()).toBe(false);
    await scrollTo(touchTarget + 20);
    expect(folded()).toBe(true);

    const band = screen.getByTestId('document-fold-band');
    expect(within(band).getByTestId('dispatch-status-tag')).toBeOnTheScreen();
    // The folded summary still holds its own tag; only the band's is read aloud.
    expect(screen.getAllByTestId('dispatch-status-tag', { includeHiddenElements: true })).toHaveLength(2);
    expect(screen.getAllByTestId('dispatch-status-tag', { includeHiddenElements: false })).toHaveLength(1);

    await scrollTo(0);
    expect(folded()).toBe(false);
    expect(screen.getAllByTestId('dispatch-status-tag', { includeHiddenElements: false })).toHaveLength(1);
  });

  it('Invoice details: folds past touchTarget, keeps Cancelled tag in the band (read aloud), and opens at top', async () => {
    replies = { get_invoice_data: cancelledInvoiceReply };
    await render(
      <GestureHandlerRootView>
        <InvoiceDetailScreen />
      </GestureHandlerRootView>
    );
    const taxLabel = await screen.findByText('Tax');
    await measureSummaryFrom(taxLabel);

    expect(folded()).toBe(false);
    await scrollTo(touchTarget + 20);
    expect(folded()).toBe(true);

    const band = screen.getByTestId('document-fold-band');
    expect(within(band).getByTestId('invoice-cancelled-tag')).toBeOnTheScreen();
    expect(screen.getByText('Cancelled', { includeHiddenElements: false })).toBeOnTheScreen();
    expect(screen.queryByText('Tax', { includeHiddenElements: false })).not.toBeOnTheScreen();

    await scrollTo(0);
    expect(folded()).toBe(false);
    expect(screen.getByText('Tax', { includeHiddenElements: false })).toBeOnTheScreen();
  });
});
