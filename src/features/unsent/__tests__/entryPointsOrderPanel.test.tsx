/**
 * WH-576 slice 4 (contract section 2 "Entry points" 8; section 5 cases E12c and E6; risk R5): an order's open card in
 * the Orders list at the record limit. "Create dispatch" shows the limit dialog, does not fill the dispatch form and
 * opens nothing, with NOTHING unsent, which today never refuses (Product P2). With no copy (contract "No copy
 * (R5)"): connected, it opens as today; with the connection gone, the same dialog.
 *
 * Real: `OrderItemsPanel` (harness of src/components/list-items/__tests__/OrderItemsPanel.test.tsx), the order's
 * conversion to a dispatch, `refuseAtLimit`, the gate, the unsent store and its file, the sync snapshot, i18n. Faked at
 * the edge: the order's lines from the facility (`OrderService.getOrderWithItems`), expo-sqlite, files, NetInfo, the
 * dialog, the router and the Redux dispatch (what it was asked to do).
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { OrderItemsPanel } from '@/components/list-items/OrderItemsPanel';
import { OrderService } from '@/services/order-service';
import { loadFromOrder } from '@/store/slices/dispatchFormSlice';
import { setLanguage } from '@/i18n';
import { showAlert } from '@/utils/alert';
import type { Order } from '@/types/order.types';
import { dialogs, justSynced, limitReached, noCopy, noCopyOffline, resetPhone, seedUnsent, startPhone, stopPhone, updatedDialog, WORDS } from '@/tests/unsent/entryPointScreen';

const mockPush = jest.fn();
const mockDispatch = jest.fn();

jest.mock('react-redux', () => ({ useSelector: () => undefined, useDispatch: () => () => undefined }));
jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.sqlite(), { virtual: true });
jest.mock('expo-secure-store', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.secureStore());
jest.mock('expo-file-system', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule());
jest.mock('@react-native-community/netinfo', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.netinfo());
jest.mock('@/config/lanTransport', () => ({ ...require('@/tests/phoneCopy/phoneEnv').mockFactories.lan(), setLanContext: () => undefined }));
jest.mock('@/config/supabaseConfig', () => {
  const base = require('@/tests/phoneCopy/phoneEnv').mockFactories.supabase();
  const client = async () => ({
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      const unsent = require('@/tests/unsent/unsentPhone') as typeof import('@/tests/unsent/unsentPhone');
      unsent.server.calls.push({ name, args });
      return unsent.server.answers[name]?.(args) ?? unsent.NO_NETWORK;
    },
  });
  return { ...base, getAuthenticatedClient: client, getSupabaseClient: client };
});
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn(), askAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));

// The panel's harness (OrderItemsPanel.test.tsx).
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'profile-1', role: 'staff' } } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }), router: { push: mockPush }, useFocusEffect: jest.fn() }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true }) }));
jest.mock('@/services/order-service', () => ({ OrderService: { getOrderWithItems: jest.fn() } }));

const order = {
  id: 'order-1',
  customer_id: 'customer-1',
  customer: { id: 'customer-1', name: 'Asha Fictional Traders', active: true },
  status: 'OPEN',
  item_count: 1,
  quantity_sum: 5,
  updated_at: '2026-12-01T08:00:00Z',
  created_at: '2026-12-01T07:00:00Z',
} as unknown as Order;
const lines = [
  {
    id: 'line-1', order_id: 'order-1', grn_item_id: 'lot-1', requested_quantity: 5, created_at: '2026-12-01T07:00:00Z',
    grn_item: { id: 'lot-1', name: 'Fictional Peas', packaging: 'Bag', package_mark: 'MK-1', current_stock: 20, original_quantity: 50, gr_id: 'grn-1', grn_number: 'A0001', grn_date: '2026-11-20' },
  },
];

/** The open card with its line read, then "Create dispatch". */
const openAndCreate = async (label = 'Create dispatch') => {
  jest.mocked(OrderService.getOrderWithItems).mockResolvedValue({ success: true, data: { ...order, items: lines } } as never);
  await render(<OrderItemsPanel order={order} />);
  await screen.findByText('Fictional Peas');
  const button = screen.getByRole('button', { name: label });
  expect(button).toBeEnabled();
  await userEvent.setup({ delay: 0 }).press(button);
};
const formFilled = () => mockDispatch.mock.calls.filter(([action]) => (action as { type?: string })?.type === loadFromOrder.type);

beforeAll(startPhone);
beforeEach(async () => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  await resetPhone();
});
afterEach(async () => {
  await setLanguage('en');
  jest.restoreAllMocks();
});
afterAll(stopPhone);

describe('E12c: the dispatch form from an order (entry point 8)', () => {
  it('E12c: at the limit with nothing unsent it is refused like a GRN: the dialog, the form is not filled and does not open', async () => {
    limitReached();
    await openAndCreate();
    expect(dialogs()).toEqual([updatedDialog()]);
    expect(formFilled()).toEqual([]);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('E12c: at the limit with 1 item unsent, the dialog names it and offers "Unsent items"', async () => {
    limitReached();
    await seedUnsent(1);
    await openAndCreate();
    expect(dialogs()).toEqual([{ title: WORDS.en.title, message: WORDS.en.messageOne, buttons: [WORDS.en.unsentItems, WORDS.en.close] }]);
    expect(formFilled()).toEqual([]);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('E12c in Gujarati: nothing unsent, the dialog in Gujarati', async () => {
    await setLanguage('gu');
    limitReached();
    await openAndCreate('જાવક બનાવો');
    expect(dialogs()).toEqual([updatedDialog('gu')]);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('E12c control: just synced, the form is filled from the order and opens', async () => {
    justSynced();
    await openAndCreate();
    expect(showAlert).not.toHaveBeenCalled();
    expect(formFilled()).toEqual([[expect.objectContaining({ payload: expect.objectContaining({ source_order_id: 'order-1' }) })]]);
    expect(mockPush).toHaveBeenCalledWith('/dispatch-form/step1');
  });

  it('R5: no copy on the phone and the connection gone: the limit dialog shows, the form is not filled and does not open', async () => {
    noCopy();
    jest.mocked(OrderService.getOrderWithItems).mockResolvedValue({ success: true, data: { ...order, items: lines } } as never);
    await render(<OrderItemsPanel order={order} />);
    await screen.findByText('Fictional Peas');
    await noCopyOffline();
    // With no copy the card does not read "needs a connection" (that is for a copy of format 3), so the button is live.
    const button = screen.getByRole('button', { name: 'Create dispatch' });
    expect(button).toBeEnabled();
    await userEvent.setup({ delay: 0 }).press(button);
    expect(dialogs()).toEqual([updatedDialog()]);
    expect(formFilled()).toEqual([]);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('R5 control: no copy on a connected phone: the form is filled and opens', async () => {
    noCopy();
    await openAndCreate();
    expect(showAlert).not.toHaveBeenCalled();
    expect(formFilled()).toHaveLength(1);
    expect(mockPush).toHaveBeenCalledWith('/dispatch-form/step1');
  });
});
