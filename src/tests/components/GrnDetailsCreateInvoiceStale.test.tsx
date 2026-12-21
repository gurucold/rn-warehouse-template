/**
 * WH-205 rework 2: GRN details' "Create invoice" while its `can_make_bills` answer is still waiting. When the answer comes
 * as "allowed" and another invoice form has been opened meanwhile (and typed into), or this page was left, nothing is reset,
 * nothing opens, no alert shows, and the button is free again. The real GRN details screen, the real gate, the real
 * `prepareInvoiceFromGrn` and the real invoice-form slice run; only the facility's `rpc` answers (can_make_bills held).
 * Fictional data only.
 */
import React from 'react';
import { act, render, userEvent, within, type RenderResult } from '@testing-library/react-native';
import { router } from 'expo-router';
import GRNDetailScreen from '../../../app/grn-details/[id]';
import InvoicesTab from '../../../app/(tabs)/invoices';
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { showAlert } from '@/utils/alert';
import { setLanguage } from '@/i18n';
import { registerInvoiceForm } from '@/features/invoice/utils/openInvoiceForms';
import { updateHeader } from '@/store/slices/invoiceFormSlice';
import { newFlowStore, flowStore } from '@/tests/helpers/invoiceFlowStore';
import { fillNewInvoice, IDS, invoiceLine } from '@/tests/helpers/invoiceFixtures';
import { makeFlowServer, type FlowServer } from '@/tests/helpers/invoiceFlowServer';
import { resetScreenFocus, setScreenFocused } from './focusHarness';
import { withGestures } from '@/tests/helpers/gestureRoot';

const mockGetGRNDetails = jest.fn();

jest.mock('@/store/hooks', () => require('@/tests/helpers/invoiceFlowStore').flowStoreHooks());
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'grn-1' }),
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  Stack: { Screen: () => null },
  useFocusEffect: require('./focusHarness').useFocusEffect,
}));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true })),
}));
jest.mock('@/config/nativeHandoff', () => ({ withNativeHandoff: (fn: () => unknown) => fn() }));
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn() }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-paper', () => ({
  Portal: ({ children }: any) => children,
  Snackbar: () => null,
  // Drawn by the real Invoices list (WH-674).
  ActivityIndicator: 'ActivityIndicator',
  IconButton: 'IconButton',
  Surface: 'Surface',
  Badge: 'Badge',
}));
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canCreate: true, canUpdate: true, canDelete: true, isCustomer: false }) }));
// One object, as the real hook gives (memoised): the Invoices list loads again when `assignedCustomerIds` changes.
jest.mock('@/hooks/useRoleBasedAccess', () => {
  const access = { role: 'admin', canManageOrders: true, assignedCustomerIds: [] };
  return { useRoleBasedAccess: () => access };
});
jest.mock('@/hooks/useBackHandler', () => ({ useBackHandler: jest.fn() }));
jest.mock('@/components/skeletons', () => ({ DetailSkeleton: () => null, ListSkeleton: () => null }));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/features/grn/components/LostAnswerNotice', () => ({ LostAnswerNotice: () => null }));
jest.mock('@/services/pdf-service', () => ({ generateGRNPDF: jest.fn() }));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn(), printInvoiceRange: jest.fn(), serverNowMs: () => null }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('@/services/invoice-service', () => ({ getGrnInvoiceRows: jest.fn(async () => ({ success: true, invoices: [] })) }));
jest.mock('@/components/common/invoiceTable', () => ({ invoiceTableFrom: jest.fn(() => []) }));
jest.mock('@/services/orderEffects', () => ({
  parseOrderEffects: jest.fn(() => []),
  previewDeleteGrn: jest.fn(),
  withOrderEffects: (text: string) => text,
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
// The real Invoices list: "Create invoice" is the button beside its search field (WH-674).
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/flashListMock'));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true }) }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/list/ListErrorBoundary', () => ({ ListErrorBoundary: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/services/grn-detail-service', () => ({
  getGRNDetails: (...args: unknown[]) => mockGetGRNDetails(...args),
  getGRNItemDispatches: jest.fn(async () => ({ success: true, data: { dispatches: [] } })),
  deleteGRN: jest.fn(),
  settleLostDelete: jest.fn(),
  photoPathsOf: jest.fn(() => []),
  removeGRNPhotoFiles: jest.fn(),
}));
jest.mock('@/features/grn/services/imageUploadService', () => ({ uploadGRNImage: jest.fn(), deleteGRNImage: jest.fn() }));
jest.mock('@/components/grn-details', () => ({
  GRNHeroHeader: () => null,
  // Draws the tab buttons the page's tab bar draws, and calls the page's own onTabChange.
  GRNTabNavigator: (props: { onTabChange: (tab: string) => void }) => {
    const { Pressable, Text } = require('react-native');
    return ['overview', 'invoices', 'images'].map((tab) => (
      <Pressable key={tab} accessibilityRole="button" accessibilityLabel={`${tab} tab`} onPress={() => props.onTabChange(tab)}>
        <Text>{tab}</Text>
      </Pressable>
    ));
  },
  GRNOverviewTab: () => null,
  GRNItemsTab: () => null,
  GRNDispatchesTab: () => null,
  // Draws the Create invoice button of the Invoices tab; it is busy while the page's creatingInvoice is true.
  GRNInvoicesTab: (props: { onCreateInvoice: () => void; creatingInvoice: boolean }) => {
    const { Pressable, Text } = require('react-native');
    return (
      <Pressable testID="grn-create-invoice" accessibilityRole="button" accessibilityLabel="Create invoice" accessibilityState={{ busy: props.creatingInvoice }} onPress={() => props.onCreateInvoice()}>
        <Text>Create invoice</Text>
      </Pressable>
    );
  },
  GRNImagesTab: () => null,
}));

const grn = {
  success: true,
  data: {
    grn: {
      id: IDS.grn, gr_no: 'A0010', date: '2026-10-01', items: [], statistics: {},
      processed_header_images: [],
      invoices_summary: { can_create_invoice: true, invoice_state: 'NOT_INVOICED' },
    },
  },
};

/** Each can_make_bills call waits until released with its answer; every other call goes to the flow server. */
let server: FlowServer;
let held: Array<(allowed: boolean) => void> = [];
const rpc = (name: string, args?: any) => {
  if (name !== 'can_make_bills') return server.rpc(name, args);
  return new Promise((resolve) => {
    held.push((allowed) => resolve({ data: { success: true, data: { allowed } }, error: null }));
  });
};

let grnView: RenderResult;
let invoicesView: RenderResult;
let unregister: (() => void) | undefined;
const resets = () => jest.mocked(flowStore().dispatch).mock.calls.filter(([action]) => (action as { type: string }).type === 'invoiceForm/resetForm').length;
const user = userEvent.setup({ delay: 0 });
const grnCreate = () => within(grnView.container).getByTestId('grn-create-invoice');
// The tap is not awaited past the press: the page's handler waits for the held answer.
const tapGrn = () => user.press(grnCreate());
const release = (index: number, allowed = true) => act(async () => { held[index](allowed); });
const settle = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });

/** Another form is opened from the Invoices tab and typed into (its layout registers it while it is open). */
const openOtherFormAndType = async () => {
  invoicesView = await render(<InvoicesTab />, withGestures);
  const fab = within(invoicesView.container).getByRole('button', { name: 'Create invoice' });
  await user.press(fab);
  expect(held).toHaveLength(2);
  await release(1);
  expect(router.push).toHaveBeenCalledWith('/invoice-form/step1');
  jest.mocked(router.push).mockClear();
  unregister = registerInvoiceForm({ kind: 'create' });
  typeInOtherForm();
};
const typeInOtherForm = () => {
  fillNewInvoice(flowStore(), [invoiceLine()]);
  flowStore().dispatch(updateHeader({ discount: 12 }));
};
const typedInputKept = () => {
  const { items, header } = flowStore().getState().invoiceForm;
  expect(items).toHaveLength(1);
  expect(header.discount).toBe(12);
  expect(header.customer_name).toBe('Example Traders');
};

beforeEach(async () => {
  jest.clearAllMocks();
  resetScreenFocus();
  setLanguage('en');
  held = [];
  const store = newFlowStore('admin');
  jest.spyOn(store, 'dispatch');
  server = makeFlowServer();
  server.addGrn(IDS.grn, 'A0010', [invoiceLine()]);
  mockGetGRNDetails.mockResolvedValue(grn);
  jest.mocked(getAuthenticatedClient).mockResolvedValue({ rpc } as never);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  grnView = await render(<GRNDetailScreen />);
  await user.press(await within(grnView.container).findByRole('button', { name: 'invoices tab' }));
  expect(grnCreate()).toBeOnTheScreen();
});
afterEach(() => {
  unregister?.();
  unregister = undefined;
  jest.restoreAllMocks();
});

describe('GRN details, Create invoice, answered "allowed" after the person went elsewhere', () => {
  it('keeps the input of another form opened meanwhile: no reset, no navigation, no alert, the button is free', async () => {
    await tapGrn();
    expect(held).toHaveLength(1);
    expect(grnCreate().props.accessibilityState).toEqual({ busy: true });

    await openOtherFormAndType();
    const resetsBefore = resets();
    await release(0, true);
    await settle();

    expect(resets()).toBe(resetsBefore);
    typedInputKept();
    expect(router.push).not.toHaveBeenCalled();
    expect(showAlert).not.toHaveBeenCalled();
    expect(grnCreate().props.accessibilityState).toEqual({ busy: false });
    expect(server.callsOf('generate_invoice_data_for_grn_with_pricing')).toHaveLength(0);
  });

  it('keeps the other form when only the open form says no (no newer tap took over)', async () => {
    await tapGrn();
    unregister = registerInvoiceForm({ kind: 'create' });
    typeInOtherForm();
    const resetsBefore = resets();
    await release(0, true);
    await settle();

    expect(resets()).toBe(resetsBefore);
    typedInputKept();
    expect(router.push).not.toHaveBeenCalled();
    expect(showAlert).not.toHaveBeenCalled();
    expect(grnCreate().props.accessibilityState).toEqual({ busy: false });
  });

  it('does nothing when the page lost focus: no reset, no navigation, no alert, the button is free', async () => {
    await tapGrn();
    await act(async () => { setScreenFocused(false); });
    const resetsBefore = resets();
    await release(0, true);
    await settle();

    expect(resets()).toBe(resetsBefore);
    expect(router.push).not.toHaveBeenCalled();
    expect(showAlert).not.toHaveBeenCalled();
    expect(grnCreate().props.accessibilityState).toEqual({ busy: false });
    expect(server.callsOf('generate_invoice_data_for_grn_with_pricing')).toHaveLength(0);
  });

  it('keeps the other form when the page also lost focus', async () => {
    await tapGrn();
    await openOtherFormAndType();
    await act(async () => { setScreenFocused(false); });
    const resetsBefore = resets();
    await release(0, true);
    await settle();

    expect(resets()).toBe(resetsBefore);
    typedInputKept();
    expect(router.push).not.toHaveBeenCalled();
    expect(showAlert).not.toHaveBeenCalled();
    expect(grnCreate().props.accessibilityState).toEqual({ busy: false });
  });

  it('still opens the form when nothing changed (control)', async () => {
    await tapGrn();
    await release(0, true);
    await settle();
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(String(jest.mocked(router.push).mock.calls[0][0])).toMatch(/^\/invoice-form\/step/);
  });
});

// WH-213: the bill number is still being read when the page is left. The GRN's preview is already in the form by then.
describe('GRN details, Create invoice, left while the bill number is still loading', () => {
  const previewInForm = () => flowStore().getState().invoiceForm.items.length;
  /** Taps Create invoice and lets the preview reach the form with the number requests held; returns their release. */
  const tapAndHoldNumber = async () => {
    const suggest = server.hold('suggest_document_number');
    const legacy = server.hold('get_next_invoice_number');
    await tapGrn();
    await release(0, true);
    await settle();
    expect(previewInForm()).toBe(1);
    expect(flowStore().getState().invoiceForm.header.gr_id).toBe(IDS.grn);
    return () => { suggest.release(); legacy.release(); };
  };

  it('empties the form when this page was left and no other form is open', async () => {
    const releaseNumber = await tapAndHoldNumber();
    await act(async () => { setScreenFocused(false); });
    releaseNumber();
    await settle();

    const { items, header } = flowStore().getState().invoiceForm;
    expect(items).toHaveLength(0);
    expect(header.gr_id).not.toBe(IDS.grn);
    expect(router.push).not.toHaveBeenCalled();
    expect(showAlert).not.toHaveBeenCalled();
    expect(grnCreate().props.accessibilityState).toEqual({ busy: false });
  });

  it('leaves another open invoice form alone', async () => {
    const releaseNumber = await tapAndHoldNumber();
    unregister = registerInvoiceForm({ kind: 'create' });
    typeInOtherForm();
    await act(async () => { setScreenFocused(false); });
    const resetsBefore = resets();
    releaseNumber();
    await settle();

    expect(resets()).toBe(resetsBefore);
    typedInputKept();
    expect(router.push).not.toHaveBeenCalled();
    expect(grnCreate().props.accessibilityState).toEqual({ busy: false });
  });
});
