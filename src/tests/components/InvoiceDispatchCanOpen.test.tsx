/**
 * WH-545: on the invoice page, a dispatch number is a link exactly when the server says this account may open that dispatch
 * (`can_open`), in the two places that draw it: the Line items table and Breakdown -> Related documents -> Dispatches.
 * True: a link or button as before, and a tap opens the dispatch. False: the same words as plain text (no link or button
 * role, no hint, no chevron, a tap does nothing). Absent (an older server): as before. When `get_invoice_data` sends no
 * lines, the lines come from `get_invoice_items_detailed`, whose `dispatch.can_open` counts the same. The real page, tabs and
 * invoice service run; only the facility's answers are faked.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import InvoiceDetailScreen from '../../../app/invoice-details/[id]';

const mockRpc = jest.fn();
let mockIsCustomer = false;
// Stable objects: a selector that returned a new one on every call would re-render the page again and again.
const mockStaffAuth = { userProfile: { role: 'admin' } };
const mockCustomerAuth = { userProfile: { role: 'customer' } };
const mockTheme = { preference: 'light', brand: 'orange' };

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'invoice-1' }),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  Stack: { Screen: (props: object) => { const { StackScreenMock } = require('@/tests/helpers/stackScreenMock'); return <StackScreenMock {...props} />; } },
  useFocusEffect: (callback: () => void) => {
    const React = require('react');
    React.useEffect(() => { callback(); }, [callback]);
  },
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ auth: mockIsCustomer ? mockCustomerAuth : mockStaffAuth, theme: mockTheme }),
}));
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ isCustomer: mockIsCustomer, canUpdate: !mockIsCustomer, canDelete: !mockIsCustomer }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0 }),
  SafeAreaView: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-paper', () => ({ Portal: 'Portal', Snackbar: 'Snackbar' }));
jest.mock('@/components/skeletons', () => ({ DetailSkeleton: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/services/pdf-service', () => ({ generateInvoicePDF: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printInvoiceRange: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('@/utils/alert', () => ({ ...jest.requireActual('@/utils/alert'), showAlert: jest.fn() }));
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: async () => ({ rpc: (...args: unknown[]) => mockRpc(...args) }),
  getSupabaseClient: jest.fn(),
  getSessionIdentity: jest.fn(async () => null),
  getCurrentConfig: () => ({ url: 'https://facility.invalid', anonKey: 'anon' }),
}));
jest.mock('react-native-gesture-handler', () => ({ ...jest.requireActual('react-native-gesture-handler'), GestureDetector: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/slices/authSlice', () => ({ forceLogoutOnInvalidToken: jest.fn() }));
jest.mock('@/components/invoice-details', () => ({
  InvoiceHeroHeader: () => null,
  // A stand-in for the tab row: one button for the Breakdown tab, calling the page's real on_tab_change.
  InvoiceTabNavigator: (props: { on_tab_change: (tab: string) => void }) => {
    const { Pressable, Text } = require('react-native');
    return (
      <Pressable accessibilityRole="button" accessibilityLabel="breakdown tab" onPress={() => props.on_tab_change('breakdown')}>
        <Text>breakdown</Text>
      </Pressable>
    );
  },
  InvoiceOverviewTab: () => null,
  InvoiceLineItemsTab: jest.requireActual('@/components/invoice-details/InvoiceLineItemsTab').InvoiceLineItemsTab,
  InvoiceBreakdownTab: jest.requireActual('@/components/invoice-details/InvoiceBreakdownTab').InvoiceBreakdownTab,
}));

const DISPATCH = 'dddddddd-2222-4333-8444-555555555555';
const header = { invoice_number: 10002, invoice_date: '2026-10-01', gr_no: 'A0244', total: 525, tax_amount: 25, labour: 0, discount: 0 };

/** A line of `get_invoice_data`; `access` is the dispatch's `can_open` (omitted when the server sends none). */
const invoiceLine = (access: Record<string, unknown>) => ({
  item_id: 'line-1',
  catalog: { id: 'catalog-1', name: 'Example Potatoes', packaging: 'Bag' },
  grn_item: { id: 'grn-item-1', name: 'Example Potatoes', original_quantity: 100, package_mark: 'M1', rack: 'R1', weight: 50, packaging: 'Bag' },
  duration: 1,
  no_of_days: 31,
  charge: 5,
  tax: 5,
  labour_rate: 0,
  dispatch: { disp_id: DISPATCH, disp_no: 'I6885', disp_date: '2026-10-05', quantity: 100, ...access },
});
/** A line of `get_invoice_items_detailed`. */
const detailedLine = (access: Record<string, unknown>) => ({
  id: 'line-1',
  item_id: 'catalog-1',
  duration: 1,
  no_of_days: 31,
  charge: 5,
  tax: 5,
  tax_amount: 25,
  total_amount: 525,
  dispatch_qty: 100,
  grn_quantity: 100,
  item_name: 'Example Potatoes',
  gr_no: 'A0244',
  dispatch_id: DISPATCH,
  dispatch_no: 'I6885',
  dispatch_date: '2026-10-05T00:00:00Z',
  package_mark: 'M1',
  rack: 'R1',
  weight: 50,
  packaging: 'Bag',
  catalog: { id: 'catalog-1', name: 'Example Potatoes', packaging: 'Bag' },
  grn_item: { id: 'grn-item-1', name: 'Example Potatoes', original_quantity: 100, package_mark: 'M1', rack: 'R1', weight: 50, packaging: 'Bag' },
  dispatch: { id: 'disp-line-1', disp_id: DISPATCH, dispatch_no: 'I6885', dispatch_date: '2026-10-05T00:00:00Z', quantity: 100, ...access },
});

/** Where the lines come from: `get_invoice_data` (the default) or, with none there, `get_invoice_items_detailed`. */
const open = async (access: Record<string, unknown>, source: 'invoice' | 'detailed' = 'invoice') => {
  mockRpc.mockImplementation(async (name: string) => {
    if (name === 'get_invoice_data') {
      return { data: { success: true, data: { header, items: source === 'invoice' ? [invoiceLine(access)] : [] } }, error: null };
    }
    if (name === 'get_invoice_items_detailed') {
      return { data: { success: true, data: { items: [detailedLine(access)], summary: { total_items: 1, total_quantity: 100, total_amount: 525 } } }, error: null };
    }
    return { data: null, error: null };
  });
  await render(<InvoiceDetailScreen />);
};
const lineLink = async () => (await screen.findAllByTestId(/^invoice-line-link-/))[0];
const openBreakdown = async () => {
  await userEvent.setup({ delay: 0 }).press(await screen.findByRole('button', { name: 'breakdown tab' }));
};
/** The dispatch row under Related documents: a button when it is open, an accessible view when it is not. */
const relatedDispatch = () => screen.findByLabelText(/^Dispatch I6885, /);
const chevrons = () => screen.container.queryAll((node) => node.props.name === 'chevron-right').length;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockIsCustomer = false;
});
afterEach(() => jest.restoreAllMocks());

describe.each([
  ['get_invoice_data', 'invoice' as const],
  ['get_invoice_items_detailed (the fallback)', 'detailed' as const],
])('lines read from %s', (_name, source) => {
  describe('Line items: the dispatch number', () => {
    it('with can_open true is a link with its hint, and a tap opens the dispatch', async () => {
      await open({ can_open: true }, source);

      const link = await lineLink();
      expect(link.props.accessibilityRole).toBe('link');
      expect(link.props.accessibilityHint).toBe('Opens the dispatch');
      await userEvent.setup({ delay: 0 }).press(link);
      expect(router.push).toHaveBeenCalledWith(`/dispatch-details/${DISPATCH}`);
    });

    it('with can_open false is the same number as plain text: no link role, no hint, a tap does nothing', async () => {
      mockIsCustomer = true;
      await open({ can_open: false }, source);

      const link = await lineLink();
      expect(link.props.accessibilityRole).toBeUndefined();
      expect(link.props.accessibilityHint).toBeUndefined();
      expect(screen.getAllByText('I6885').length).toBeGreaterThan(0);
      await userEvent.setup({ delay: 0 }).press(link);
      expect(router.push).not.toHaveBeenCalled();
    });

    it('with can_open absent (an older server) is a link as before', async () => {
      await open({}, source);

      const link = await lineLink();
      expect(link.props.accessibilityRole).toBe('link');
      expect(link.props.accessibilityHint).toBe('Opens the dispatch');
    });
  });

  describe('Breakdown -> Related documents -> Dispatches', () => {
    it('with can_open true is a button with a chevron, and a tap opens the dispatch', async () => {
      await open({ can_open: true }, source);
      await openBreakdown();

      const row = await relatedDispatch();
      expect(row.props.accessibilityRole).toBe('button');
      await userEvent.setup({ delay: 0 }).press(row);
      expect(router.push).toHaveBeenCalledWith(`/dispatch-details/${DISPATCH}`);
    });

    it('with can_open false is plain text: same words, no button role, no chevron, a tap does nothing', async () => {
      await open({ can_open: true }, source);
      await openBreakdown();
      await relatedDispatch();
      const withChevron = chevrons();
      jest.clearAllMocks();
      await screen.unmount();

      mockIsCustomer = true;
      await open({ can_open: false }, source);
      await openBreakdown();

      const row = await relatedDispatch();
      expect(row.props.accessibilityRole).toBeUndefined();
      expect(row.props.accessibilityHint).toBeUndefined();
      expect(screen.getByText(/^Dispatch I6885 · /)).toBeOnTheScreen();
      expect(chevrons()).toBe(withChevron - 1);
      await userEvent.setup({ delay: 0 }).press(row);
      expect(router.push).not.toHaveBeenCalled();
    });

    it('with can_open absent (an older server) is a button as before', async () => {
      await open({}, source);
      await openBreakdown();

      expect((await relatedDispatch()).props.accessibilityRole).toBe('button');
    });
  });
});
