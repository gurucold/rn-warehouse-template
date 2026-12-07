/**
 * WH-519: screen reader "Refresh" action on the remaining pull-to-refresh pages and shared pieces:
 * RefreshableText, ReportHeader, ReportScaffold (pullable vs non-pullable), OrderManagement + orders/[customerId],
 * CustomerPricingTab / ItemPricingTab (PricingTabHandle wired from customer/[id] and item/[id]),
 * charging, gst-details, document-numbering, sensor-detail/[id], and item-rates/[itemId]/customer/[customerId].
 * Fictional data only.
 */
import React from 'react';
import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { RefreshableText } from '@/components/lists/RefreshableText';
import { ReportHeader } from '@/components/reports/ReportHeader';
import { ReportScaffold } from '@/components/reports/ReportScaffold';
import OrderManagement from '@/components/OrderManagement';
import { countable } from '@/features/filters/configs';
import { REPORT_DATE_PRESETS } from '@/features/filters/datePresets';
import { countActiveFilters, currentSort, hasAnyFilter, visibleFields } from '@/features/filters/filterModel';
import type { FilterContext, FilterListConfig, FilterValues } from '@/features/filters/types';
import type { useListFilters } from '@/features/filters/useListFilters';
import type { ReportQuery } from '@/features/reports/useReportQuery';
import { getChargingRule } from '@/services/chargingRuleService';
import { getDocumentNumbering } from '@/services/documentNumberingService';
import { getDevice } from '@/services/sensor-service';
import { getSensorHistory } from '@/services/sensor-history-service';
import { customerService } from '@/services/customer-service';
import { itemService } from '@/services/item-service';
import { getOrderScreenCustomer, OrderService } from '@/services/order-service';
import { useItemRates, useItemRatesFor, type UseItemRatesForResult, type UseItemRatesResult } from '@/features/item-pricing/useItemRates';
import { forgetQueries, makeQueryUpdatesImmediate } from '@/tests/helpers/reportQueries';
import { F1, ITEMS } from '@/tests/helpers/ratesFixtures';
import { DEFAULT_CHARGING_RULE } from '@/features/charging/chargingRule';
import type { NumberingRule } from '@/services/documentNumberingService';
import type { Order } from '@/types/order.types';
import type { SensorDeviceDetail } from '@/types/sensor.types';
import ChargingScreen from '../../../app/charging';
import GstDetailsScreen from '../../../app/gst-details';
import DocumentNumberingScreen from '../../../app/document-numbering';
import SensorDetailScreen from '../../../app/sensor-detail/[id]';
import CustomerRatePage from '../../../app/item-rates/[itemId]/customer/[customerId]';
import CustomerOrderScreen from '../../../app/orders/[customerId]';
import CustomerPage from '../../../app/customer/[id]';
import ItemPage from '../../../app/item/[id]';

let mockParams: Record<string, string> = { id: 'c1' };
let mockOffline = false;
let mockState = {
  theme: { preference: 'light', brand: 'orange' },
  auth: {
    userProfile: { id: 'u1', role: 'admin', name: 'Asha Fictional' },
    user: { id: 'u1' },
    session: { access_token: 'fictional-token' },
  },
};
const mockRpc = jest.fn();
const mockFrom = jest.fn();

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() },
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => mockParams,
  useIsFocused: () => true,
  Stack: { Screen: (props: object) => { const { StackScreenMock } = require('@/tests/helpers/stackScreenMock'); return <StackScreenMock {...props} />; } },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/flashListMock'));
jest.mock('react-native-keyboard-aware-scroll-view', () => ({ KeyboardAwareScrollView: 'KeyboardAwareScrollView' }));
jest.mock('react-native-gifted-charts', () => ({ LineChart: 'LineChart' }));
jest.mock('@react-native-community/datetimepicker', () => ({ __esModule: true, default: () => null, DateTimePickerAndroid: { open: jest.fn() } }));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: async () => ({ isConnected: !mockOffline, isInternetReachable: !mockOffline }), addEventListener: () => () => undefined },
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/slices/authSlice', () => ({ forceLogoutOnInvalidToken: jest.fn(), logout: { fulfilled: { type: 'auth/logout/fulfilled' } } }));
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(async () => ({ rpc: mockRpc, from: mockFrom })),
  getSupabaseClient: jest.fn(),
  getSessionIdentity: jest.fn(async () => null),
}));
jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => ({ origin: 'https://one.example.test', instanceId: 'instance-0001', displayName: 'Riverside', companyName: 'Riverside Cold Storage' }),
  onOperatorServerChange: () => () => undefined,
}));
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
jest.mock('@/config/sessionLifecycle', () => ({ getSessionGeneration: () => 1, onSessionChange: () => () => undefined }));
jest.mock('@/hooks/useCapability', () => ({ useFacilityCapabilities: () => ({ sensors: true, payments: true }), useCapability: () => true }));
jest.mock('@/hooks/useHaptics', () => ({ triggerLightTap: jest.fn(), triggerSelection: jest.fn(), triggerMediumTap: jest.fn() }));
jest.mock('@/hooks/useLeaveGuard', () => ({ useLeaveGuard: () => ({ leaveWithoutAsking: (go: () => void) => go() }) }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useNetworkStatus: () => ({ isConnected: !mockOffline }), useIsOffline: () => mockOffline }));
jest.mock('@/hooks/useOrderLiveUpdates', () => ({ useOrderLiveUpdates: jest.fn() }));
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
  useNeedsConnection: () => mockOffline,
  useNeedsConnectionV3: () => mockOffline,
}));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/components/common/SearchableBottomSheet', () => ({ SearchableBottomSheet: () => null }));
jest.mock('@/components/ChangeLogBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/RecentDispatchesSection', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/CustomerOrderSummary', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ItemCatalogBrowser', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/OrderItemCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn(), askAlert: jest.fn() }));
jest.mock('@/utils/logger', () => {
  const log = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  return { createLogger: () => log, loggableError: (e: unknown) => e };
});
jest.mock('@/services/chargingRuleService', () => ({
  ChargingUnconfirmedError: class extends Error {},
  PartialInvoicesOpenError: class extends Error { grNos: string[] = []; },
  getChargingRule: jest.fn(),
  setChargingRule: jest.fn(),
}));
jest.mock('@/services/documentNumberingService', () => ({ getDocumentNumbering: jest.fn(), setDocumentNumbering: jest.fn() }));
jest.mock('@/services/sensor-service', () => ({ getSnapshot: jest.fn(), getDevice: jest.fn() }));
jest.mock('@/services/sensor-history-service', () => ({ getSensorHistory: jest.fn() }));
jest.mock('@/services/customer-service', () => ({
  customerService: { getCustomerById: jest.fn(), updateCustomer: jest.fn(), createCustomer: jest.fn(), searchCustomers: jest.fn(), inactivateCustomer: jest.fn(), restoreCustomer: jest.fn() },
}));
jest.mock('@/services/item-service', () => ({
  itemService: { getItemById: jest.fn(), updateItem: jest.fn(), createItem: jest.fn(), deleteItem: jest.fn(), inactivateItem: jest.fn(), restoreItem: jest.fn(), getItems: jest.fn() },
}));
jest.mock('@/services/order-service', () => ({
  getOrderScreenCustomer: jest.fn(),
  OrderService: {
    getOrCreateOrder: jest.fn(),
    getCustomerOrder: jest.fn(),
    getOrderWithItems: jest.fn(),
    updateOrderItemQuantity: jest.fn(),
    removeItemFromOrder: jest.fn(),
    addItemToOrder: jest.fn(),
  },
}));
jest.mock('@/services/change-log-service', () => ({ ChangeLogService: { getCustomerChangeLog: jest.fn() } }));
jest.mock('@/services/search-service', () => ({ searchService: { searchCustomers: jest.fn().mockResolvedValue([]) } }));
jest.mock('@/services/item-pricing-service', () => ({ replaceItemRates: jest.fn(), undoRateChange: jest.fn() }));
jest.mock('@/features/item-pricing/useItemRates', () => ({
  useItemRates: jest.fn(),
  useItemRatesFor: jest.fn(),
  reloadItemRatesCache: jest.fn(),
}));
jest.mock('@/features/item-pricing/contract', () => ({ ...jest.requireActual('@/features/item-pricing/contract'), notifyRatesChanged: jest.fn() }));

const chooseRefresh = async (node: ReturnType<typeof screen.getByRole>, actionName = 'refresh') => {
  await fireEvent(node, 'accessibilityAction', { nativeEvent: { actionName } });
};

beforeEach(() => {
  jest.clearAllMocks();
  forgetQueries();
  mockOffline = false;
  mockParams = { id: 'c1' };
  mockState = {
    theme: { preference: 'light', brand: 'orange' },
    auth: {
      userProfile: { id: 'u1', role: 'admin', name: 'Asha Fictional' },
      user: { id: 'u1' },
      session: { access_token: 'fictional-token' },
    },
  };
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) jest.spyOn(console, level).mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('RefreshableText (WH-519)', () => {
  it('offers Refresh when onRefresh is given, calls it on refresh action, and ignores other actions', async () => {
    const onRefresh = jest.fn();
    await render(<RefreshableText accessibilityRole="header" onRefresh={onRefresh}>Details</RefreshableText>);
    const node = screen.getByRole('header', { name: 'Details' });
    expect(node.props.accessibilityActions).toEqual([{ name: 'refresh', label: 'Refresh' }]);
    await chooseRefresh(node, 'other');
    expect(onRefresh).not.toHaveBeenCalled();
    await chooseRefresh(node);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('omits accessibilityActions when onRefresh is absent', async () => {
    await render(<RefreshableText accessibilityRole="header">Details</RefreshableText>);
    const node = screen.getByRole('header', { name: 'Details' });
    expect(node.props.accessibilityActions).toBeUndefined();
    expect(node.props.onAccessibilityAction).toBeUndefined();
  });
});

describe('ReportHeader and ReportScaffold (WH-519)', () => {
  const staff: FilterContext = { role: 'staff', isWarehouseRole: true, assignedCustomers: [] };
  const REPORT: FilterListConfig<unknown> = {
    listKey: 'wh519-report',
    title: 'GRN activity',
    noun: ['item', 'items'],
    search: { placeholder: 'Search', dates: false, range: null },
    sort: { options: [{ field: 'date', label: 'Date', kind: 'date' }], default: { field: 'date', order: 'desc' } },
    fields: [{ key: 'period', kind: 'dateRange', label: 'Period', icon: 'calendar-range', presets: REPORT_DATE_PRESETS, required: true, applyPresetOnTap: true }],
    fastFilters: [],
    toRequest: v => v,
  };
  const config = countable(REPORT);
  const filters = (() => {
    const values: FilterValues = { period: { preset: 'last120' } };
    return {
      ctx: staff,
      fields: visibleFields(config, staff),
      values,
      sort: currentSort(config, undefined),
      request: {},
      search: '',
      activeCount: countActiveFilters(config, values, staff),
      hasAny: hasAnyFilter(config, values, staff),
      apply: jest.fn(),
      setField: jest.fn(),
      setSearch: jest.fn(),
      searchAsText: jest.fn(),
      setSort: jest.fn(),
      clear: jest.fn(),
    } as unknown as ReturnType<typeof useListFilters>;
  })();

  const makeQuery = (over: Partial<Pick<ReportQuery<unknown>, 'phase' | 'isRefreshing' | 'isFetching' | 'error' | 'refresh' | 'retry' | 'updatedAt'>> = {}) => ({
    phase: 'ready' as const,
    isRefreshing: false,
    isFetching: false,
    error: null,
    refresh: jest.fn(),
    retry: jest.fn(),
    updatedAt: new Date(2026, 9, 12, 10, 0).getTime(),
    ...over,
  });

  it('ReportHeader wires onRefresh onto the title and omits it when absent', async () => {
    const onRefresh = jest.fn();
    await render(<ReportHeader title="Stock summary" onRefresh={onRefresh} />);
    const title = screen.getByRole('header', { name: 'Stock summary' });
    expect(title.props.accessibilityActions).toEqual([{ name: 'refresh', label: 'Refresh' }]);
    await chooseRefresh(title);
    expect(onRefresh).toHaveBeenCalledTimes(1);

    await screen.rerender(<ReportHeader title="Stock summary" />);
    expect(screen.getByRole('header', { name: 'Stock summary' }).props.accessibilityActions).toBeUndefined();
  });

  it('ReportScaffold offers Refresh while ready and calls query.refresh', async () => {
    const query = makeQuery();
    await render(
      <ReportScaffold<string>
        title="GRN activity"
        filters={{ config, state: filters }}
        query={query}
        kpis={[]}
        status={{ range: { from: '2026-09-01', to: '2026-10-12' }, shown: 1, total: 1 }}
        rows={['Row 1']}
        renderRow={r => <RefreshableText>{r}</RefreshableText>}
        keyExtractor={r => r}
        noun="GRNs"
        empty={{ icon: 'package-variant-closed', title: 'Empty' }}
      />
    );
    const title = screen.getByRole('header', { name: 'GRN activity' });
    expect(title.props.accessibilityActions).toEqual([{ name: 'refresh', label: 'Refresh' }]);
    await chooseRefresh(title, 'other');
    expect(query.refresh).not.toHaveBeenCalled();
    await chooseRefresh(title);
    expect(query.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['loading', { phase: 'loading' as const }],
    ['error', { phase: 'error' as const, error: 'fail' }],
  ])('ReportScaffold omits Refresh while %s', async (_label, queryOver) => {
    await render(
      <ReportScaffold<string>
        title="GRN activity"
        filters={{ config, state: filters }}
        query={makeQuery(queryOver)}
        kpis={[]}
        rows={[]}
        renderRow={r => <RefreshableText>{r}</RefreshableText>}
        keyExtractor={r => r}
        noun="GRNs"
        empty={{ icon: 'package-variant-closed', title: 'Empty' }}
      />
    );
    expect(screen.getByRole('header', { name: 'GRN activity' }).props.accessibilityActions).toBeUndefined();
  });

  it('ReportScaffold omits Refresh for notHere and offline serverOnly needsConnectionId states', async () => {
    await render(
      <ReportScaffold<string>
        title="GRN activity"
        filters={{ config, state: filters }}
        query={makeQuery()}
        kpis={[]}
        rows={[]}
        renderRow={r => <RefreshableText>{r}</RefreshableText>}
        keyExtractor={r => r}
        noun="GRNs"
        empty={{ icon: 'package-variant-closed', title: 'Empty' }}
        notHere={{ testID: 'report-not-here', title: 'Not here', text: 'Not in phone copy' }}
      />
    );
    expect(screen.getByRole('header', { name: 'GRN activity' }).props.accessibilityActions).toBeUndefined();

    mockOffline = true;
    await screen.rerender(
      <ReportScaffold<string>
        title="GRN activity"
        filters={{ config, state: filters }}
        query={makeQuery()}
        kpis={[]}
        rows={[]}
        renderRow={r => <RefreshableText>{r}</RefreshableText>}
        keyExtractor={r => r}
        noun="GRNs"
        empty={{ icon: 'package-variant-closed', title: 'Empty' }}
        needsConnectionId="report-offline"
        serverOnly
      />
    );
    expect(screen.getByRole('header', { name: 'GRN activity' }).props.accessibilityActions).toBeUndefined();
  });
});

describe('Settings pages: charging, gst-details, document-numbering (WH-519)', () => {
  it('charging offers Refresh on the intro line and reads getChargingRule again', async () => {
    jest.mocked(getChargingRule).mockResolvedValue({ rule: DEFAULT_CHARGING_RULE, invoiceAsGoodsLeave: false, updatedAt: null, updatedByName: null });
    await render(<ChargingScreen />);
    const intro = await screen.findByText(/^How storage time is counted/);
    expect(intro.props.accessibilityActions).toEqual([{ name: 'refresh', label: 'Refresh' }]);
    const before = jest.mocked(getChargingRule).mock.calls.length;
    await chooseRefresh(intro, 'other');
    expect(getChargingRule).toHaveBeenCalledTimes(before);
    await chooseRefresh(intro);
    await waitFor(() => expect(getChargingRule).toHaveBeenCalledTimes(before + 1));
  });

  it('gst-details offers Refresh on the intro line and calls get_gst_details again', async () => {
    mockRpc.mockImplementation(async (name: string) =>
      name === 'get_gst_details'
        ? { data: { success: true, saved: false, registered: false, gstin: '', address: '', bills_allowed: false }, error: null }
        : { data: { success: true }, error: null }
    );
    await render(<GstDetailsScreen />);
    await screen.findByTestId('gst-details-gstin');
    const intro = screen.getByText(/^These details print on bills from now on/);
    expect(intro.props.accessibilityActions).toEqual([{ name: 'refresh', label: 'Refresh' }]);
    const count = () => mockRpc.mock.calls.filter(([name]) => name === 'get_gst_details').length;
    const before = count();
    await chooseRefresh(intro, 'other');
    expect(count()).toBe(before);
    await chooseRefresh(intro);
    await waitFor(() => expect(count()).toBe(before + 1));
  });

  it('document-numbering offers Refresh on the intro line and calls getDocumentNumbering again', async () => {
    const rule: NumberingRule = {
      document_type: 'grn', scheme: 'letters', prefix: '', width: 4, start: 1, first_letter: 'A', per_letter: 1000,
      check: true, fy_reset: false, hint: 'A####', existing_documents: 12, not_following: 0, updated_at: '2026-10-01T00:00:00Z', updated_by: null,
    };
    jest.mocked(getDocumentNumbering).mockResolvedValue([rule]);
    await render(<DocumentNumberingScreen />);
    const intro = await screen.findByText(/^How numbers are written at this facility/);
    expect(intro.props.accessibilityActions).toEqual([{ name: 'refresh', label: 'Refresh' }]);
    const before = jest.mocked(getDocumentNumbering).mock.calls.length;
    await chooseRefresh(intro, 'other');
    expect(getDocumentNumbering).toHaveBeenCalledTimes(before);
    await chooseRefresh(intro);
    await waitFor(() => expect(getDocumentNumbering).toHaveBeenCalledTimes(before + 1));
  });
});

describe('Sensor detail and Customer rate pages (WH-519)', () => {
  const SENSOR: SensorDeviceDetail = {
    id: 's7', device_name: 'Ripening room probe', mac_address: '', location: 'Chamber 7', active: true, health_status: 'healthy',
    battery_status: 'OK', connectivity_status: 'ONLINE', is_stale: false, last_reading_at: '2026-10-12T04:25:00Z', staleness_threshold_minutes: 30,
    consecutive_failures: 0, latest_temperature: 2, latest_humidity: 90, latest_reading_timestamp: '2026-10-12T04:25:00Z',
    earliest_reading_at: '2026-01-01T00:00:00Z', measured_at: '2026-10-12T04:25:00Z', last_seen_at: '2026-10-12T04:25:00Z',
    hub_online: true, battery_low: false, first_reading_at: '2026-01-01T00:00:00Z',
    hub: { id: 'hub-1', host: '192.0.2.10', firmware: '1.0.0', online: true, last_seen_at: '2026-10-12T04:29:00Z' },
  };

  it('sensor-detail offers Refresh on the header when loaded and refreshes device and history, omitting it while loading', async () => {
    mockParams = { id: 's7' };
    makeQueryUpdatesImmediate();
    let resolveDevice!: (v: unknown) => void;
    jest.mocked(getDevice).mockImplementationOnce(() => new Promise(r => { resolveDevice = r; }) as never);
    jest.mocked(getSensorHistory).mockResolvedValue({ success: true, data: { device_id: 's7', readings: [], summary: { min_temp: null, max_temp: null, avg_temp: null, min_humidity: null, max_humidity: null, avg_humidity: null, count: 0 } } } as never);
    await render(<SensorDetailScreen />);
    expect(screen.getByRole('header', { name: 'Sensor' }).props.accessibilityActions).toBeUndefined();

    jest.mocked(getDevice).mockResolvedValue({ success: true, data: { device: SENSOR } } as never);
    await act(async () => { resolveDevice({ success: true, data: { device: SENSOR } }); });
    const title = await screen.findByRole('header', { name: 'Ripening room probe' });
    expect(title.props.accessibilityActions).toEqual([{ name: 'refresh', label: 'Refresh' }]);

    const beforeDevice = jest.mocked(getDevice).mock.calls.length;
    const beforeHistory = jest.mocked(getSensorHistory).mock.calls.length;
    await chooseRefresh(title);
    await waitFor(() => expect(getDevice).toHaveBeenCalledTimes(beforeDevice + 1));
    await waitFor(() => expect(getSensorHistory).toHaveBeenCalledTimes(beforeHistory + 1));
  });

  it('item-rates/[itemId]/customer/[customerId] offers Refresh when itemRates is loaded and omits it while loading', async () => {
    mockParams = { itemId: 'onion', customerId: 'orchard-b', customer_name: 'Review Orchard B', deactivated: '0' };
    jest.mocked(customerService.getCustomerById).mockResolvedValue({ success: true, message: '', data: { id: 'orchard-b', name: 'Review Orchard B', mobile: '9999900001', active: true } } as never);
    const refresh = jest.fn().mockResolvedValue(undefined);
    const baseRates: UseItemRatesForResult = {
      itemRates: undefined, status: 'loading', notFound: false, refreshing: false, refreshError: false, lastUpdated: null, refresh,
    };
    jest.mocked(useItemRatesFor).mockReturnValue(baseRates);
    await render(<CustomerRatePage />);
    expect(screen.getByRole('header', { name: /Review Orchard B/ }).props.accessibilityActions).toBeUndefined();

    jest.mocked(useItemRatesFor).mockReturnValue({
      ...baseRates,
      status: 'ready',
      itemRates: { item: ITEMS.find(i => i.id === 'onion')!, rows: F1.filter(r => r.item_id === 'onion') },
      lastUpdated: Date.now(),
    });
    await screen.rerender(<CustomerRatePage />);
    const title = screen.getByRole('header', { name: /Review Orchard B/ });
    expect(title.props.accessibilityActions).toEqual([{ name: 'refresh', label: 'Refresh' }]);
    await chooseRefresh(title, 'other');
    expect(refresh).not.toHaveBeenCalled();
    await chooseRefresh(title);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe('OrderManagement and orders/[customerId] (WH-519)', () => {
  const ORDER: Order = {
    id: 'order-1',
    customer_id: 'c1',
    customer: { id: 'c1', name: 'Fictional Farms' } as Order['customer'],
    created_at: '2026-10-01T08:00:00Z',
    order_number: 'ORD-12',
    items: [],
  } as Order;

  it('OrderManagement notifies onPullChange(null) while loading, on openError, and when businessDeleted, and passes refresh when ready', async () => {
    const onPullChange = jest.fn();
    let resolveOrder!: (v: unknown) => void;
    jest.mocked(OrderService.getCustomerOrder).mockImplementationOnce(() => new Promise(r => { resolveOrder = r; }) as never);
    await render(<OrderManagement customerId="c1" onPullChange={onPullChange} />);
    expect(onPullChange).toHaveBeenLastCalledWith(null);

    await act(async () => { resolveOrder({ success: false, message: 'Server error' }); });
    expect(await screen.findByTestId('order-open-error')).toBeOnTheScreen();
    expect(onPullChange).toHaveBeenLastCalledWith(null);

    jest.mocked(OrderService.getCustomerOrder).mockResolvedValue({ success: true, data: { order_id: 'order-1' } } as never);
    jest.mocked(OrderService.getOrderWithItems).mockResolvedValue({ success: true, data: ORDER } as never);
    await userEvent.press(screen.getByTestId('order-open-retry'));
    await waitFor(() => expect(onPullChange.mock.calls.at(-1)?.[0]).toEqual({ refresh: expect.any(Function) }));

    jest.mocked(OrderService.getCustomerOrder).mockResolvedValue({ success: false, message: 'Business is not active' } as never);
    await screen.rerender(<OrderManagement customerId="c2" onPullChange={onPullChange} />);
    await waitFor(() => expect(onPullChange).toHaveBeenLastCalledWith(null));
  });

  it('orders/[customerId] offers Refresh on the header title when pullable and re-reads the order', async () => {
    mockParams = { customerId: 'c1' };
    jest.mocked(getOrderScreenCustomer).mockResolvedValue({ name: 'Fictional Farms', active: true, deleted_at: null });
    jest.mocked(OrderService.getCustomerOrder).mockResolvedValue({ success: true, data: { order_id: 'order-1' } } as never);
    jest.mocked(OrderService.getOrderWithItems).mockResolvedValue({ success: true, data: ORDER } as never);

    await render(<CustomerOrderScreen />);
    const title = await screen.findByRole('header', { name: /Fictional Farms/ });
    await waitFor(() => expect(title.props.accessibilityActions).toEqual([{ name: 'refresh', label: 'Refresh' }]));
    const before = jest.mocked(OrderService.getOrderWithItems).mock.calls.length;
    await chooseRefresh(title, 'other');
    expect(OrderService.getOrderWithItems).toHaveBeenCalledTimes(before);
    await chooseRefresh(title);
    await waitFor(() => expect(OrderService.getOrderWithItems).toHaveBeenCalledTimes(before + 1));
  });
});

describe('CustomerPricingTab / ItemPricingTab wired from customer/[id] and item/[id] (WH-519)', () => {
  const ratesResult = (refresh: jest.Mock): UseItemRatesResult => ({
    items: ITEMS,
    rates: F1,
    status: 'ready',
    refreshing: false,
    lastUpdated: Date.now(),
    refreshError: false,
    error: null,
    refresh,
    refreshIfStale: jest.fn().mockResolvedValue(undefined),
    itemRates: jest.fn(),
  });

  it('customer/[id] offers no Refresh on Overview, and on Pricing calls CustomerPricingTab refresh', async () => {
    mockParams = { id: 'c1' };
    const refresh = jest.fn().mockResolvedValue(undefined);
    jest.mocked(useItemRates).mockReturnValue(ratesResult(refresh));
    jest.mocked(customerService.getCustomerById).mockResolvedValue({
      success: true, message: '', data: { id: 'c1', name: 'Review Orchard B', mobile: '9999900302', city: 'Rajkot', gst: '', active: true, created_at: '2026-01-01' },
    } as never);

    await render(<CustomerPage />);
    const title = await screen.findByRole('header', { name: 'Review Orchard B' });
    expect(title.props.accessibilityActions).toBeUndefined();

    await userEvent.press(screen.getByRole('tab', { name: 'Pricing' }));
    expect(screen.getByRole('header', { name: 'Review Orchard B' }).props.accessibilityActions).toEqual([{ name: 'refresh', label: 'Refresh' }]);
    await chooseRefresh(screen.getByRole('header', { name: 'Review Orchard B' }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('item/[id] offers no Refresh on Overview, and on Pricing calls ItemPricingTab refresh', async () => {
    mockParams = { id: 'onion' };
    const refresh = jest.fn().mockResolvedValue(undefined);
    jest.mocked(useItemRatesFor).mockReturnValue({
      itemRates: { item: ITEMS[0], rows: F1 },
      status: 'ready',
      notFound: false,
      refreshing: false,
      refreshError: false,
      lastUpdated: Date.now(),
      refresh,
    });
    jest.mocked(itemService.getItemById).mockResolvedValue({
      success: true, message: '', data: { id: 'onion', name: 'Review Onion Red', packaging: 'Bag', active: true, created_at: '2026-01-01' },
    } as never);

    await render(<ItemPage />);
    const title = await screen.findByRole('header', { name: 'Review Onion Red' });
    expect(title.props.accessibilityActions).toBeUndefined();

    await userEvent.press(screen.getByRole('tab', { name: 'Pricing' }));
    expect(screen.getByRole('header', { name: 'Review Onion Red' }).props.accessibilityActions).toEqual([{ name: 'refresh', label: 'Refresh' }]);
    await chooseRefresh(screen.getByRole('header', { name: 'Review Onion Red' }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
