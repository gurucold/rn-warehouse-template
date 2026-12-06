/**
 * WH-481 (test-first, written from product/specs/grn-details-start-dispatch-or-order.md and
 * product/design/grn-details-start-dispatch-or-order.md; these fail until the feature is built).
 *
 * GRN details, Overview tab: warehouse roles get "Create dispatch", customer accounts get "Add to order", only while the
 * GRN has stock, has been sent, the phone is online and the server has answered for this GRN (spec criteria 1 to 3, 8).
 * A tap goes to the dispatch form or to the business's order page, once (double tap), and chooses nothing (criteria 4 and 7,
 * the part that happens on this screen). The real GRN details page and the real GRNOverviewTab run; the header, the tab bar,
 * the other tabs and the network services are stand-ins. Fictional data only.
 */
import React from 'react';
import { configureStore } from '@reduxjs/toolkit';
import { render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import GRNDetailScreen from '../../../app/grn-details/[id]';
import dispatchFormReducer from '@/store/slices/dispatchFormSlice';
import { getGRNServerSummaries } from '@/services/grn-server-summaries';
import { registerDispatchForm } from '@/features/dispatch/utils/openDispatchForms';
import { showAlert } from '@/utils/alert';

const mockGetGRNDetails = jest.fn();
let mockOffline = false;
let mockUnsent = false;
let mockRole = 'admin';
const CUSTOMER = 'cust-0001';
const OTHER_BUSINESS = 'cust-0002';
let mockStore: { dispatch: (a: unknown) => unknown; getState: () => any; subscribe: (l: () => void) => () => void };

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
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-paper', () => ({ Portal: ({ children }: any) => children, Snackbar: () => null }));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => (action: unknown) => mockStore.dispatch(action),
  useAppStore: () => mockStore,
  useAppSelector: (selector: (s: unknown) => unknown) => selector(mockStore.getState()),
}));
jest.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => {
    const customer = mockRole === 'customer';
    return { canCreate: !customer, canUpdate: !customer, canDelete: !customer, isCustomer: customer };
  },
}));
jest.mock('@/hooks/useRoleBasedAccess', () => ({
  useRoleBasedAccess: () => ({
    role: mockRole,
    canManageOrders: mockRole !== 'customer',
    isCustomerAccount: mockRole === 'customer',
    assignedCustomerIds: mockRole === 'customer' ? [OTHER_BUSINESS, CUSTOMER] : [],
  }),
}));
jest.mock('@/hooks/useBackHandler', () => ({ useBackHandler: jest.fn() }));
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
  useNeedsConnection: () => mockOffline,
  useNeedsConnectionV3: () => mockOffline,
}));
jest.mock('@/features/unsent/UnsentMarkers', () => ({
  ...jest.requireActual('@/features/unsent/UnsentMarkers'),
  useNewDocumentActions: () => ({ isNew: mockUnsent, note: mockUnsent ? 'Available once this is sent' : undefined }),
}));
jest.mock('@/components/skeletons', () => ({ DetailSkeleton: () => null }));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/features/grn/components/LostAnswerNotice', () => ({ LostAnswerNotice: () => null }));
jest.mock('@/services/pdf-service', () => ({ generateGRNPDF: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('@/services/invoice-service', () => ({ getGrnInvoiceRows: jest.fn(async () => ({ success: true, invoices: [] })) }));
jest.mock('@/components/common/invoiceTable', () => ({ invoiceTableFrom: jest.fn(() => []) }));
jest.mock('@/services/orderEffects', () => ({
  parseOrderEffects: jest.fn(() => []),
  previewDeleteGrn: jest.fn(),
  withOrderEffects: (text: string) => text,
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/services/grn-detail-service', () => ({
  getGRNDetails: (...args: unknown[]) => mockGetGRNDetails(...args),
  getGRNItemDispatches: jest.fn(async () => ({ success: true, data: { dispatches: [] } })),
  deleteGRN: jest.fn(),
  settleLostDelete: jest.fn(),
  photoPathsOf: jest.fn(() => []),
  removeGRNPhotoFiles: jest.fn(),
}));
// The server's own summaries, asked when the details came from the phone copy: the answer of the test.
jest.mock('@/services/grn-server-summaries', () => ({
  ...jest.requireActual('@/services/grn-server-summaries'),
  getGRNServerSummaries: jest.fn(),
}));
jest.mock('@/features/grn/services/imageUploadService', () => ({ uploadGRNImage: jest.fn(), deleteGRNImage: jest.fn() }));
// Real: GRNOverviewTab (where the button is drawn). Stand-ins: the hero, the tab bar (the page's own onTabChange) and the other tabs.
jest.mock('@/components/grn-details', () => ({
  ...jest.requireActual('@/components/grn-details'),
  GRNHeroHeader: () => null,
  GRNTabNavigator: (props: { onTabChange: (tab: string) => void }) => {
    const { Pressable, Text } = require('react-native');
    return ['overview', 'images'].map((tab) => (
      <Pressable key={tab} accessibilityRole="button" accessibilityLabel={`${tab} tab`} onPress={() => props.onTabChange(tab)}>
        <Text>{tab}</Text>
      </Pressable>
    ));
  },
  GRNItemsTab: () => null,
  GRNDispatchesTab: () => null,
  GRNInvoicesTab: () => null,
  GRNImagesTab: () => null,
}));

const lot = (stock: number) => ({
  id: 'lot-1', item_id: 'item-1', item_name: 'Apple', quantity: 400, stock, original_quantity: 400, packaging: 'boxes', processed_images: [],
});
/** Details as the server answers them (both summaries present), or as the phone copy gives them (no counts). */
const details = ({ stock = 400, fromCopy = false }: { stock?: number; fromCopy?: boolean } = {}) => ({
  success: true,
  data: {
    grn: {
      id: 'grn-1', gr_no: 'A0301', date: '2026-10-01', items: [lot(stock)], processed_header_images: [],
      statistics: { total_stock: stock, total_quantity: 400 },
      customer_details: { id: CUSTOMER, name: 'Fictional Traders' },
      invoices_summary: fromCopy ? { total_invoices: null, total_amount: null, invoice_numbers: [] } : { total_invoices: 0, total_amount: 0, invoice_numbers: [] },
      dispatches_summary: fromCopy ? null : { total_dispatches: 0, dispatch_numbers: [] },
    },
  },
});

const CREATE = /^Create dispatch/;
const ADD = /^Add goods from GRN A0301 to the order$/;
const user = () => userEvent.setup({ delay: 0 });

const open = async (answer: unknown = details()) => {
  mockGetGRNDetails.mockResolvedValue(answer);
  await render(<GRNDetailScreen />);
  await user().press(await screen.findByRole('button', { name: 'overview tab' }));
  // The Overview tab has loaded when its own actions are drawn.
  await screen.findByRole('button', { name: /Share PDF/ });
};
const noButtons = () => {
  expect(screen.queryByRole('button', { name: CREATE })).not.toBeOnTheScreen();
  expect(screen.queryByText('Create dispatch')).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: ADD })).not.toBeOnTheScreen();
  expect(screen.queryByText('Add to order')).not.toBeOnTheScreen();
};

beforeEach(() => {
  jest.clearAllMocks();
  mockOffline = false;
  mockUnsent = false;
  mockRole = 'admin';
  mockStore = configureStore({
    reducer: {
      dispatchForm: dispatchFormReducer,
      auth: () => ({ user: { id: 'u' }, session: {}, userProfile: { role: mockRole } }),
      theme: () => ({ preference: 'light', brand: 'orange' }),
    },
    middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }),
  }) as unknown as typeof mockStore;
  jest.mocked(getGRNServerSummaries).mockResolvedValue({
    invoices_summary: { total_invoices: 0, total_amount: 0, invoice_numbers: [] },
    dispatches_summary: { total_dispatches: 0, dispatch_numbers: [] },
  } as never);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('criterion 1: warehouse roles, online, GRN with stock', () => {
  it.each(['admin', 'supervisor', 'staff'])('%s is offered "Create dispatch for <customer>" and not "Add to order"', async (role) => {
    mockRole = role;
    await open();
    expect(screen.getByRole('button', { name: 'Create dispatch for Fictional Traders' })).toBeOnTheScreen();
    expect(screen.getByText('Create dispatch')).toBeOnTheScreen();
    expect(screen.queryByText('Add to order')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: ADD })).not.toBeOnTheScreen();
  });

  it('offers the button with the server\'s answer when the details were read from the phone copy and the server then answers', async () => {
    await open(details({ fromCopy: true }));
    expect(await screen.findByRole('button', { name: 'Create dispatch for Fictional Traders' })).toBeOnTheScreen();
  });
});

describe('criterion 2: a customer account, online, on its own GRN with stock', () => {
  it('is offered "Add goods from GRN <number> to the order" and not "Create dispatch"', async () => {
    mockRole = 'customer';
    await open();
    expect(screen.getByRole('button', { name: 'Add goods from GRN A0301 to the order' })).toBeOnTheScreen();
    expect(screen.getByText('Add to order')).toBeOnTheScreen();
    expect(screen.queryByText('Create dispatch')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: CREATE })).not.toBeOnTheScreen();
  });
});

describe('criterion 3: neither button, for every role', () => {
  describe.each(['admin', 'supervisor', 'staff', 'customer'])('as %s', (role) => {
    beforeEach(() => {
      mockRole = role;
    });

    it('is not offered on a GRN with no stock left', async () => {
      await open(details({ stock: 0 }));
      noButtons();
    });

    it('is not offered on a GRN that has not been sent (unsent or held)', async () => {
      mockUnsent = true;
      await open();
      noButtons();
    });

    it('is not offered offline', async () => {
      mockOffline = true;
      await open(details({ fromCopy: true }));
      noButtons();
    });

    it('is not offered when the server gives no answer for this GRN', async () => {
      jest.mocked(getGRNServerSummaries).mockResolvedValue(null);
      await open(details({ fromCopy: true }));
      await screen.findByRole('button', { name: /Share PDF/ });
      noButtons();
    });
  });

  it('is not offered while the server\'s answer is still being read, and appears when it comes', async () => {
    let answer: (value: unknown) => void = () => {};
    jest.mocked(getGRNServerSummaries).mockReturnValue(new Promise((resolve) => { answer = resolve; }) as never);
    await open(details({ fromCopy: true }));
    noButtons();
    answer({
      invoices_summary: { total_invoices: 0, total_amount: 0, invoice_numbers: [] },
      dispatches_summary: { total_dispatches: 0, dispatch_numbers: [] },
    });
    expect(await screen.findByRole('button', { name: 'Create dispatch for Fictional Traders' })).toBeOnTheScreen();
  });
});

describe('criterion 4 (the part on this screen): "Create dispatch" opens the form for the GRN\'s customer and chooses nothing', () => {
  it('opens dispatch step 1 once, with the GRN\'s customer chosen and no lines', async () => {
    await open();
    await user().press(screen.getByRole('button', { name: 'Create dispatch for Fictional Traders' }));
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(jest.mocked(router.push).mock.calls[0][0]).toBe('/dispatch-form/step1');
    // The customer is carried in the form's state or in the route; either way, the form starts with it chosen.
    const inRoute = JSON.stringify(jest.mocked(router.push).mock.calls).includes(CUSTOMER);
    expect(inRoute || mockStore.getState().dispatchForm.header.customer_id === CUSTOMER).toBe(true);
    expect(mockStore.getState().dispatchForm.items).toEqual([]);
  });

  it('opens one form for a double tap', async () => {
    await open();
    const button = screen.getByRole('button', { name: 'Create dispatch for Fictional Traders' });
    const tapper = user();
    await tapper.press(button);
    await tapper.press(button);
    expect(router.push).toHaveBeenCalledTimes(1);
  });
});

describe('criteria 7 and 8 (the part on this screen): "Add to order" opens the GRN\'s own business\'s order and adds nothing', () => {
  beforeEach(() => {
    mockRole = 'customer';
  });

  it('opens the order page of the GRN\'s business, with no business chooser, though the account has two businesses', async () => {
    await open();
    await user().press(screen.getByRole('button', { name: 'Add goods from GRN A0301 to the order' }));
    expect(router.push).toHaveBeenCalledTimes(1);
    const target = jest.mocked(router.push).mock.calls[0][0];
    expect(target).toBe(`/orders/${CUSTOMER}?openAddGrnId=grn-1&openAddGrnNo=A0301`);
    expect(JSON.stringify(target)).not.toContain(OTHER_BUSINESS);
    expect(screen.queryByText('Choose a business')).not.toBeOnTheScreen();
  });

  it('opens one order page for a double tap', async () => {
    await open();
    const button = screen.getByRole('button', { name: 'Add goods from GRN A0301 to the order' });
    const tapper = user();
    await tapper.press(button);
    await tapper.press(button);
    expect(router.push).toHaveBeenCalledTimes(1);
  });
});

describe('criterion 10: opened from "View GRN" inside a dispatch form (openDispatchFormBlocking !== null)', () => {
  it('hides "Create dispatch" when a dispatch form is already open on the stack', async () => {
    const unregister = registerDispatchForm({ kind: 'create' });
    try {
      await open();
      expect(screen.queryByRole('button', { name: CREATE })).not.toBeOnTheScreen();
      expect(screen.queryByText('Create dispatch')).not.toBeOnTheScreen();
      expect(screen.queryByTestId('grn-overview-create-dispatch')).not.toBeOnTheScreen();
    } finally {
      unregister();
    }
  });

  it('refuses on tap when a blocking dispatch form is open without resetting or opening a second form', async () => {
    await open();
    const unregister = registerDispatchForm({ kind: 'create' });
    try {
      await user().press(screen.getByRole('button', { name: 'Create dispatch for Fictional Traders' }));
      expect(router.push).not.toHaveBeenCalled();
      expect(showAlert).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(jest.mocked(showAlert).mock.calls[0])).toContain('Open it');
    } finally {
      unregister();
    }
  });
});
