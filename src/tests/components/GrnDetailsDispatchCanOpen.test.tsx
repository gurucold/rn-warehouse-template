/**
 * WH-545: a dispatch row on GRN details -> "Dispatches" is a button exactly when the server says this account may open
 * that dispatch (`can_open`): true opens it as before; false is the same words as plain text (no button role, no hint, a tap
 * does nothing), whether or not a customer name is stored; absent (an older server) is as before WH-545. A blank stored name
 * with `can_open` false still shows the vehicle and the note, and no "Dispatched for" line. Real page, tab and service; only
 * the facility's answers are faked.
 */
import React from 'react';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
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
  supervisor_name: 'Fictional Supervisor',
  ...extra,
});
const OTHER = { dispatch_customer_name: 'Sample Merchants', registration: 'GJ01AB1234', note: 'Handle with care' };

const open = async (dispatches: unknown[]) => {
  mockRpc.mockImplementation(async (name: string) => {
    if (name === 'get_grn_details') return grnAnswer;
    if (name === 'get_grn_dispatches') {
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                grn_item_id: ITEM.id,
                dispatches,
                summary: { total_dispatches: dispatches.length, total_dispatched_qty: 5, remaining_stock: 80 },
              },
            ],
          },
        },
        error: null,
      };
    }
    return { data: null, error: null };
  });
  await render(<GRNDetailScreen />, withGestures);
  await userEvent.setup({ delay: 0 }).press(await screen.findByLabelText(new RegExp(`^${t('grn.tabs.dispatches')}$`)));
};
/** The row's one element that carries the spoken label (the button, or the plain text of a row that cannot open); the date leads the label (WH-619 rework 2). */
const row = async (id: string) =>
  within(await screen.findByTestId(`grn-dispatch-line-${id}`)).getByLabelText(new RegExp(`^[^,]+, (dispatch|જાવક) I${id},`));
/** Opens the fold under the row (closed by default, WH-619). */
const unfold = async (id: string) => userEvent.setup({ delay: 0 }).press(await screen.findByTestId(`grn-dispatch-fold-${id}`));
const label = async (id: string) => String((await row(id)).props.accessibilityLabel);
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

const press = async (id: string) => userEvent.setup({ delay: 0 }).press(await row(id));

describe('can_open true: the row is a button and opens the dispatch', () => {
  it.each([
    ['staff', false],
    ['an account that holds both customers', true],
  ])('for %s, even on a dispatch made for another customer', async (_who, isCustomer) => {
    mockCustomerAccount = isCustomer;
    await open([dispatch('6885', { ...OTHER, can_open: true })]);

    const found = await row('6885');
    expect(found.props.accessibilityRole).toBe('button');
    expect(found.props.accessibilityHint).toBe('Opens the dispatch');
    await press('6885');
    expect(router.push).toHaveBeenCalledWith(expect.stringContaining('dispatch-6885'));
  });
});

describe('can_open false: the same words as plain text', () => {
  it.each([
    ['staff', false],
    ["the GRN customer's own account", true],
  ])('for %s, with a name stored: no role, no hint, a tap does nothing, words unchanged', async (_who, isCustomer) => {
    mockCustomerAccount = isCustomer;
    await open([dispatch('6885', { ...OTHER, can_open: false })]);

    const found = await row('6885');
    expect(found.props.accessibilityRole).toBeUndefined();
    expect(found.props.accessibilityHint).toBeUndefined();
    expect(screen.queryByRole('button', { name: /^[^,]+, dispatch I6885,/ })).not.toBeOnTheScreen();
    await press('6885');
    expect(router.push).not.toHaveBeenCalled();
    expect(await label('6885')).toMatch(/^[^,]+, dispatch I6885, [^,]+, dispatched for Sample Merchants, vehicle GJ01AB1234, note: Handle with care$/);
  });

  it('with a blank stored name (no name sent) it is plain text too, shows the vehicle and the note, and has no "Dispatched for" line', async () => {
    mockCustomerAccount = true;
    await open([dispatch('6885', { registration: 'GJ01AB1234', note: 'Handle with care', can_open: false })]);

    const found = await row('6885');
    expect(found.props.accessibilityRole).toBeUndefined();
    expect(found.props.accessibilityHint).toBeUndefined();
    expect(screen.queryByText('Vehicle GJ01AB1234')).not.toBeOnTheScreen();
    await unfold('6885');
    expect(screen.getByText('Vehicle GJ01AB1234')).toBeOnTheScreen();
    expect(screen.getByText('Note: Handle with care')).toBeOnTheScreen();
    expect(screen.queryByText(/^Dispatched for /)).not.toBeOnTheScreen();
    expect(await label('6885')).toMatch(/^[^,]+, dispatch I6885, [^,]+, vehicle GJ01AB1234, note: Handle with care$/);
    await press('6885');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('is in Gujarati with the same rule', async () => {
    setLanguage('gu');
    await open([dispatch('6885', { registration: 'GJ01AB1234', note: 'Handle with care', can_open: false })]);

    const found = await row('6885');
    expect(found.props.accessibilityRole).toBeUndefined();
    await unfold('6885');
    expect(screen.getByText('વાહન GJ01AB1234')).toBeOnTheScreen();
    expect(await label('6885')).toMatch(/^[^,]+, જાવક I6885, [^,]+, વાહન GJ01AB1234, નોંધ: Handle with care$/);
  });
});

describe('can_open absent (an older server): as before WH-545', () => {
  it('staff: every row is a button', async () => {
    await open([dispatch('6885', OTHER), dispatch('6839', {})]);

    expect((await row('6885')).props.accessibilityRole).toBe('button');
    expect((await row('6839')).props.accessibilityRole).toBe('button');
  });

  it("a customer account: another customer's dispatch is plain text, its own dispatch a button", async () => {
    mockCustomerAccount = true;
    await open([dispatch('6885', OTHER), dispatch('6839', {})]);

    expect((await row('6885')).props.accessibilityRole).toBeUndefined();
    expect((await row('6839')).props.accessibilityRole).toBe('button');
  });
});
