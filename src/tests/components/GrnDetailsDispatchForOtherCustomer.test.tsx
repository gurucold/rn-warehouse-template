/**
 * WH-541: on GRN details, the Dispatches tab shows "Dispatched for <customer>" under the number of a dispatch made for a
 * customer other than the GRN's, and the row's spoken label ends with it. The line shows to staff and to the GRN
 * customer's own account alike; with no name, an empty name or only spaces there is no line and the label is as before.
 * The real page, tab and service run; only the facility's answers to `get_grn_details` and `get_grn_item_dispatches` are
 * faked. The tab's loading, empty and failed states are as they were.
 */
import React from 'react';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import GRNDetailScreen from '../../../app/grn-details/[id]';
import { setLanguage, t } from '@/i18n';
import { withGestures } from '../helpers/gestureRoot';

let mockCustomerAccount = false;
const mockRpc = jest.fn();

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'grn-1' }),
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  Stack: { Screen: () => null },
  useFocusEffect: jest.fn(),
}));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true })),
}));
jest.mock('@/config/nativeHandoff', () => ({ withNativeHandoff: (fn: () => unknown) => fn() }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-paper', () => ({ Portal: ({ children }: { children?: React.ReactNode }) => children, Snackbar: () => null }));
jest.mock('@/store/hooks', () => {
  const STAFF_STATE = {
    auth: { user: { id: 'u' }, session: {}, userProfile: { role: 'admin' } },
    theme: { preference: 'light', brand: 'orange' },
  };
  const CUSTOMER_STATE = {
    auth: { user: { id: 'u' }, session: {}, userProfile: { role: 'customer' } },
    theme: { preference: 'light', brand: 'orange' },
  };
  const stateOf = () => (mockCustomerAccount ? CUSTOMER_STATE : STAFF_STATE);
  return {
    useAppDispatch: () => jest.fn(),
    useAppSelector: (selector: (s: unknown) => unknown) => selector(stateOf()),
    useAppStore: () => ({ getState: stateOf, dispatch: jest.fn() }),
  };
});
jest.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ canUpdate: !mockCustomerAccount, canDelete: !mockCustomerAccount, isCustomer: mockCustomerAccount }),
}));
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => ({ canManageOrders: !mockCustomerAccount, assignedCustomerIds: [], isCustomerAccount: mockCustomerAccount }) }));
jest.mock('@/hooks/useBackHandler', () => ({ useBackHandler: jest.fn() }));
jest.mock('@/features/grn/rates/GrnItemRates', () => ({ GrnItemRates: () => null }));
jest.mock('@/components/skeletons', () => ({ DetailSkeleton: () => null }));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/features/grn/components/LostAnswerNotice', () => ({ LostAnswerNotice: () => null }));
jest.mock('@/services/pdf-service', () => ({ generateGRNPDF: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('@/services/invoice-service', () => ({ getGrnInvoiceRows: jest.fn(async () => []) }));
jest.mock('@/services/orderEffects', () => ({
  parseOrderEffects: jest.fn(() => []),
  previewDeleteGrn: jest.fn(),
  withOrderEffects: (text: string) => text,
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/features/grn/services/imageUploadService', () => ({ uploadGRNImage: jest.fn(), deleteGRNImage: jest.fn() }));
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: async () => ({ rpc: (...args: unknown[]) => mockRpc(...args) }),
  getCurrentConfig: () => ({ url: 'https://facility.invalid', anonKey: 'anon' }),
}));

const ITEM = { id: 'lot-a', item_name: 'Potatoes', qty: 100, stock: 80, packaging: 'Bag' };
const grnAnswer = {
  data: { success: true, data: { grn: { id: 'grn-1', gr_no: 'A0244', date: '2026-10-01', items: [ITEM], statistics: {}, processed_header_images: [] } } },
  error: null,
};
const dispatch = (id: string, extra: Record<string, unknown>) => ({
  id,
  dispatch_id: `dispatch-${id}`,
  disp_no: `I${id}`,
  disp_quantity: 5,
  disp_date: '2026-10-05',
  customer_name: 'Fictional Stores',
  registration: null,
  supervisor_name: 'Fictional Supervisor',
  ...extra,
});
const dispatchesAnswer = (dispatches: unknown[]) => ({
  data: {
    success: true,
    data: {
      items: [
        {
          grn_item_id: ITEM.id,
          dispatches,
          summary: { total_dispatches: dispatches.length, total_dispatched_qty: 5 * dispatches.length, remaining_stock: 80 },
        },
      ],
    },
  },
  error: null,
});

/** The page opened on the Dispatches tab, with the item's dispatches opened. */
const open = async (dispatches: unknown[] | 'fail') => {
  mockRpc.mockImplementation(async (name: string) => {
    if (name === 'get_grn_details') return grnAnswer;
    if (name === 'get_grn_dispatches') {
      return dispatches === 'fail' ? { data: null, error: { message: 'Network request failed' } } : dispatchesAnswer(dispatches);
    }
    return { data: null, error: null };
  });
  await render(<GRNDetailScreen />, withGestures);
  await userEvent.setup({ delay: 0 }).press(await screen.findByLabelText(new RegExp(`^${t('grn.tabs.dispatches')}$`)));
};
/** The row's one element that carries the spoken label; the date leads the label (WH-619 rework 2). */
const line = (id: string) => within(screen.getByTestId(`grn-dispatch-line-${id}`)).getByLabelText(new RegExp(`^[^,]+, (dispatch|જાવક) I${id},`));
/** Opens the fold under the row (closed by default, WH-619). */
const unfold = async (id: string) => userEvent.setup({ delay: 0 }).press(await screen.findByTestId(`grn-dispatch-fold-${id}`));
const forLine = () => screen.queryByText(/^Dispatched for /);

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockCustomerAccount = false;
  setLanguage('en');
});
afterEach(() => {
  setLanguage('en');
  jest.restoreAllMocks();
});

describe.each([
  ['staff', false],
  ["the GRN customer's own account", true],
])('for %s', (_who, isCustomer) => {
  beforeEach(() => {
    mockCustomerAccount = isCustomer;
  });

  it('shows "Dispatched for <customer>" under the number of a dispatch made for another customer, and ends its spoken label with it', async () => {
    await open([dispatch('6885', { dispatch_customer_name: 'Sample Merchants' }), dispatch('6839', {})]);

    await screen.findByTestId('grn-dispatch-line-6885');
    expect(screen.queryByText('Dispatched for Sample Merchants')).not.toBeOnTheScreen();
    await unfold('6885');
    expect(await screen.findByText('Dispatched for Sample Merchants')).toBeOnTheScreen();
    expect(screen.getAllByText(/^Dispatched for /)).toHaveLength(1);
    const label = String(line('6885').props.accessibilityLabel);
    expect(label).toMatch(/^[^,]+, dispatch I6885, [^,]+, dispatched for Sample Merchants$/);
    expect(String(line('6839').props.accessibilityLabel)).not.toMatch(/dispatched for/i);
  });

  it.each([
    ['absent (an older server)', {}],
    ['null', { dispatch_customer_name: null }],
    ['empty', { dispatch_customer_name: '' }],
    ['only spaces', { dispatch_customer_name: '   ' }],
  ])('shows no line and keeps the old label when the name is %s', async (_name, extra) => {
    await open([dispatch('6885', extra)]);

    await screen.findByTestId('grn-dispatch-line-6885');
    expect(forLine()).not.toBeOnTheScreen();
    expect(String(line('6885').props.accessibilityLabel)).toMatch(/^[^,]+, dispatch I6885, [^,]+$/);
    expect(String(line('6885').props.accessibilityLabel)).not.toMatch(/dispatched for/i);
  });
});

it('is in Gujarati, in the line and at the end of the spoken label', async () => {
  setLanguage('gu');
  await open([dispatch('6885', { dispatch_customer_name: 'Sample Merchants' })]);

  await screen.findByTestId('grn-dispatch-line-6885');
  await unfold('6885');
  expect(await screen.findByText('Sample Merchantsના નામે જાવક')).toBeOnTheScreen();
  expect(String(line('6885').props.accessibilityLabel)).toMatch(/^[^,]+, જાવક I6885, [^,]+, Sample Merchantsના નામે જાવક$/);
});

describe('the tab\'s other states are as they were', () => {
  it('a load that failed shows the retryable error and no line', async () => {
    await open('fail');

    expect(await screen.findByText("Couldn't load dispatches")).toBeOnTheScreen();
    expect(forLine()).not.toBeOnTheScreen();
  });

  it('an item with no dispatches shows no line', async () => {
    await open([]);

    expect(await screen.findByText('No dispatches yet')).toBeOnTheScreen();
    expect(forLine()).not.toBeOnTheScreen();
    expect(screen.queryByTestId(/^grn-dispatch-line-/)).not.toBeOnTheScreen();
  });
});
