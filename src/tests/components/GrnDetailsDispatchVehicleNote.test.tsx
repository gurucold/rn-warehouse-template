/**
 * WH-544: on GRN details, the Dispatches tab shows the vehicle and the note of a dispatch made for another customer under
 * "Dispatched for <customer>", each only when present, and the row's spoken label adds ", vehicle <number>, note: <note>".
 * For a customer account that row is not a button (no role, no hint, nothing happens on a tap; the number is primary text);
 * staff keep the link and the button. The real page, tab and service run; only the facility's answers are faked.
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

describe.each([
  ['staff', false],
  ["the GRN customer's own account", true],
])('for %s', (_who, isCustomer) => {
  beforeEach(() => {
    mockCustomerAccount = isCustomer;
  });

  it('shows the vehicle and the note under the customer line, and speaks them after it', async () => {
    await open([dispatch('6885', OTHER)]);

    await row('6885');
    await unfold('6885');
    expect(await screen.findByText('Dispatched for Sample Merchants')).toBeOnTheScreen();
    expect(screen.getByText('Vehicle GJ01AB1234')).toBeOnTheScreen();
    expect(screen.getByText('Note: Handle with care')).toBeOnTheScreen();
    expect(await label('6885')).toMatch(/^[^,]+, dispatch I6885, [^,]+, dispatched for Sample Merchants, vehicle GJ01AB1234, note: Handle with care$/);
  });

  it('leaves out the vehicle line and the spoken vehicle when there is no vehicle', async () => {
    await open([dispatch('6885', { ...OTHER, registration: null })]);

    await row('6885');
    await unfold('6885');
    expect(await screen.findByText('Note: Handle with care')).toBeOnTheScreen();
    expect(screen.queryByText(/^Vehicle /)).not.toBeOnTheScreen();
    expect(await label('6885')).toMatch(/dispatched for Sample Merchants, note: Handle with care$/);
    expect(await label('6885')).not.toMatch(/vehicle/);
  });

  it('leaves out the note line and the spoken note when there is no note, or only spaces', async () => {
    await open([dispatch('6885', { ...OTHER, note: '   ' })]);

    await row('6885');
    await unfold('6885');
    expect(await screen.findByText('Vehicle GJ01AB1234')).toBeOnTheScreen();
    expect(await label('6885')).toMatch(/dispatched for Sample Merchants, vehicle GJ01AB1234$/);
    expect(await label('6885')).not.toMatch(/note/);
  });

  it('shows only the customer line when the dispatch has neither', async () => {
    await open([dispatch('6885', { dispatch_customer_name: 'Sample Merchants', registration: '', note: null })]);

    await row('6885');
    await unfold('6885');
    expect(await screen.findByText('Dispatched for Sample Merchants')).toBeOnTheScreen();
    expect(screen.queryByText(/^Vehicle /)).not.toBeOnTheScreen();
    expect(await label('6885')).toMatch(/, dispatched for Sample Merchants$/);
  });

  it("shows no vehicle or note on a dispatch made for the GRN's own customer", async () => {
    await open([dispatch('6839', { registration: 'GJ05ZZ9999', note: 'Own note' })]);

    await row('6839');
    expect(screen.queryByText(/^Vehicle /)).not.toBeOnTheScreen();
    expect(screen.queryByText('Own note')).not.toBeOnTheScreen();
    expect(await label('6839')).not.toMatch(/vehicle|note/);
  });

  it('is in Gujarati: the vehicle as "વાહન <number>", the note as typed, and the spoken label', async () => {
    setLanguage('gu');
    await open([dispatch('6885', OTHER)]);

    await row('6885');
    await unfold('6885');
    expect(await screen.findByText('વાહન GJ01AB1234')).toBeOnTheScreen();
    expect(screen.getByText('નોંધ: Handle with care')).toBeOnTheScreen();
    expect(await label('6885')).toMatch(/^[^,]+, જાવક I6885, [^,]+, Sample Merchantsના નામે જાવક, વાહન GJ01AB1234, નોંધ: Handle with care$/);
  });
});

describe("opening another customer's dispatch from the row", () => {
  it('is a button with the hint for staff, and a tap opens the dispatch', async () => {
    await open([dispatch('6885', OTHER)]);

    const found = await row('6885');
    expect(found.props.accessibilityRole).toBe('button');
    expect(found.props.accessibilityHint).toBe('Opens the dispatch');
    await userEvent.setup({ delay: 0 }).press(found);
    expect(router.push).toHaveBeenCalledWith(expect.stringContaining('dispatch-6885'));
  });

  it("is not a button for the GRN customer's own account: no role, no hint, and a tap does nothing", async () => {
    mockCustomerAccount = true;
    await open([dispatch('6885', OTHER)]);

    const found = await row('6885');
    expect(found.props.accessibilityRole).toBeUndefined();
    expect(found.props.accessibilityHint).toBeUndefined();
    expect(screen.queryByRole('button', { name: /^[^,]+, dispatch I6885,/ })).not.toBeOnTheScreen();
    await userEvent.setup({ delay: 0 }).press(found);
    expect(router.push).not.toHaveBeenCalled();
    // The same words, read as text.
    expect(await label('6885')).toMatch(/^[^,]+, dispatch I6885, [^,]+, dispatched for Sample Merchants, vehicle GJ01AB1234, note: Handle with care$/);
  });

  it("stays a button for the GRN customer's own account on a dispatch made for the GRN's own customer", async () => {
    mockCustomerAccount = true;
    await open([dispatch('6839', {})]);

    const found = await row('6839');
    expect(found.props.accessibilityRole).toBe('button');
    expect(found.props.accessibilityHint).toBe('Opens the dispatch');
  });
});
