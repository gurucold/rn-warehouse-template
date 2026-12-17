/**
 * WH-512: phone-copy after-write sync and optimistic activeChange updates on ItemsScreen and ItemPage.
 * Tests the real useItemRates cache together with app/items.tsx and app/item/[id].tsx; only services,
 * syncEngine boundary, router, and native alerts/toasts are stand-ins. Fictional data only.
 */
import React from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import ItemsScreen from '../../../app/items';
import ItemPage from '../../../app/item/[id]';
import * as useItemRatesModule from '@/features/item-pricing/useItemRates';
import { clearItemRatesCache, itemRatesLoadedAt } from '@/features/item-pricing/useItemRates';
import { forgetCopyChanges } from '@/features/phone-copy/copyChanges';
import { waitForSyncAfterWrite } from '@/features/phone-copy/syncEngine';
import { itemService } from '@/services/item-service';
import { getItemStoragePrices, listActiveItems, listAllRates, listItemRates } from '@/services/item-pricing-service';
import { showAlert } from '@/utils/alert';
import { pressAlertButton } from '@/tests/helpers/alertMock';
import type { ActiveItem, ItemStoragePrice } from '@/types/item-pricing.types';

let mockFocused = true;
let mockParams: Record<string, string> = { id: 'i1' };
const mockState = {
  theme: { preference: 'light', brand: 'orange' },
  auth: { userProfile: { id: 'u1', role: 'admin', name: 'Dev Admin' } },
};

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() },
  Stack: { Screen: () => null },
  useIsFocused: () => mockFocused,
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/config/operatorServer', () => ({ getActiveOperatorServer: () => ({ instanceId: 'test-facility' }) }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  ...jest.requireActual('@/features/phone-copy/useNeedsConnection'),
  useNeedsConnection: () => false,
  useNeedsConnectionV3: () => false,
}));
jest.mock('@/features/phone-copy/syncEngine', () => ({
  waitForSyncAfterWrite: jest.fn(() => Promise.resolve()),
  isCopyOffline: () => false,
  subscribeCopyOffline: () => () => undefined,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/components/lists/RefreshableText', () => {
  const { Text } = require('react-native');
  return { RefreshableText: ({ children }: { children?: React.ReactNode }) => <Text>{children}</Text> };
});
jest.mock('@/features/item-pricing/components/ItemPricingTab', () => ({ ItemPricingTab: () => null }));
jest.mock('@/features/gst/ItemGstTreatment', () => ({ ItemGstTreatment: () => null }));
jest.mock('@/services/item-service', () => ({
  itemService: {
    getItemList: jest.fn(),
    getItemById: jest.fn(),
    createItem: jest.fn(),
    updateItem: jest.fn(),
    deleteItem: jest.fn(),
    toggleItemActive: jest.fn(),
    getItemUsage: jest.fn(),
  },
}));
jest.mock('@/services/item-pricing-service', () => ({
  getItemStoragePrices: jest.fn(),
  listActiveItems: jest.fn(),
  listAllRates: jest.fn(),
  listItemRates: jest.fn(),
}));
jest.mock('@/utils/alert', () => require('@/tests/helpers/alertMock').alertModuleMock(jest.fn()));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));

const hidden = { includeHiddenElements: true } as const;
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
const flush = async () => {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

const CHILLIES = { id: 'i1', name: 'Dry Red Chillies', packaging: 'Bag', description: '', active: true };
const GARLIC = { id: 'i2', name: 'Garlic', packaging: 'Box', description: 'Peeled', active: true };
const TURMERIC = { id: 'i3', name: 'Turmeric', packaging: 'Bag', description: '', active: true };
const CARDAMOM = { id: 'i4', name: 'Cardamom', packaging: 'Bag', description: '', active: false };

const toActive = (item: { id: string; name: string; packaging?: string; description?: string }): ActiveItem => ({
  id: item.id,
  name: item.name,
  packaging: item.packaging ?? null,
  description: item.description ?? null,
});

const rateFor = (id: string, itemId: string, itemName: string): ItemStoragePrice => ({
  id,
  item_id: itemId,
  item_name: itemName,
  customer_id: null,
  customer_name: null,
  price_type: 'monthly',
  weight_min: 0,
  weight_max: 100,
  unit_price: 10,
  labour_rate: 2,
  tax_percent: 5,
  effective_from: '2025-01-01',
  effective_to: null,
  created_at: '2025-01-01T00:00:00Z',
  created_by: 'u1',
});

const listOf = (data: unknown[], total = data.length) => ({
  success: true,
  message: '',
  data,
  pagination: { total_count: total },
});

const rowFor = (name: string) => screen.findByLabelText(new RegExp(`^${name}`));

let reloadSpy: jest.SpiedFunction<typeof useItemRatesModule.reloadItemRatesCache>;
const user = userEvent.setup({ delay: 0 });

beforeEach(() => {
  clearItemRatesCache();
  forgetCopyChanges();
  jest.clearAllMocks();
  mockFocused = true;
  mockParams = { id: 'i1' };
  jest.mocked(waitForSyncAfterWrite).mockReset().mockResolvedValue(undefined);
  jest.mocked(itemService.getItemList).mockReset();
  jest.mocked(itemService.getItemById).mockReset();
  jest.mocked(itemService.toggleItemActive).mockReset();
  jest.mocked(itemService.deleteItem).mockReset();
  jest.mocked(itemService.getItemUsage).mockReset();
  jest.mocked(listActiveItems).mockReset();
  jest.mocked(listAllRates).mockReset();
  jest.mocked(getItemStoragePrices).mockReset().mockResolvedValue({
    success: true,
    data: [],
    pagination: { total_count: 0, limit: 1, offset: 0, has_more: false },
  } as never);
  jest.mocked(listItemRates).mockReset().mockResolvedValue([]);
  reloadSpy = jest.spyOn(useItemRatesModule, 'reloadItemRatesCache');
});

afterEach(() => {
  reloadSpy.mockRestore();
  jest.restoreAllMocks();
});

describe('WH-512 ItemsScreen after-write rates sync', () => {
  it('updates No rate tag and banner immediately on Deactivate -> Activate while waitForSyncAfterWrite is pending, then reconciles', async () => {
    const activeItems = [toActive(CHILLIES), toActive(GARLIC), toActive(TURMERIC)];
    const rates = [rateFor('r-turmeric', 'i3', 'Turmeric')];
    jest.mocked(itemService.getItemList).mockResolvedValue(listOf([CHILLIES, GARLIC, TURMERIC]) as never);
    jest.mocked(listActiveItems).mockResolvedValue(activeItems);
    jest.mocked(listAllRates).mockResolvedValue(rates);

    await render(<GestureHandlerRootView><ItemsScreen /></GestureHandlerRootView>);
    expect(await screen.findByText('2 items have no rate.')).toBeOnTheScreen();
    expect(screen.getByTestId('no-rate-tag-i1', hidden)).toHaveTextContent('No rate');
    expect(screen.getByTestId('no-rate-tag-i2', hidden)).toHaveTextContent('No rate');
    expect(screen.queryByTestId('no-rate-tag-i3', hidden)).toBeNull();
    jest.mocked(listActiveItems).mockClear();

    // 1. Deactivate unrated item while sync is pending.
    const sync1 = deferred<void>();
    jest.mocked(waitForSyncAfterWrite).mockReturnValueOnce(sync1.promise);
    jest.mocked(itemService.toggleItemActive).mockResolvedValueOnce({ success: true, message: '' } as never);

    await fireEvent(await rowFor('Dry Red Chillies'), 'accessibilityAction', { nativeEvent: { actionName: 'toggleActive' } });
    await act(async () => {
      pressAlertButton(jest.mocked(showAlert), 'Deactivate item');
    });

    expect(reloadSpy).toHaveBeenCalledWith({
      afterWrite: true,
      activeChange: { item: toActive(CHILLIES), active: false, rateSource: undefined },
    });
    // Immediately updated before sync resolves, and no background load started yet.
    expect(listActiveItems).not.toHaveBeenCalled();
    expect(screen.getByText('1 item has no rate.')).toBeOnTheScreen();
    expect(screen.queryByTestId('no-rate-tag-i1', hidden)).toBeNull();
    expect(await rowFor('Dry Red Chillies')).toHaveAccessibleName('Dry Red Chillies, Deactivated, Bag');

    // Sync resolves -> reconciles cleanly.
    jest.mocked(listActiveItems).mockResolvedValue([toActive(GARLIC), toActive(TURMERIC)]);
    await act(async () => {
      sync1.resolve();
    });
    await flush();
    expect(listActiveItems).toHaveBeenCalledTimes(1);
    expect(screen.getByText('1 item has no rate.')).toBeOnTheScreen();

    // 2. Activate unrated item while sync is pending -> tag and banner return immediately.
    const sync2 = deferred<void>();
    jest.mocked(waitForSyncAfterWrite).mockReturnValueOnce(sync2.promise);
    jest.mocked(itemService.toggleItemActive).mockResolvedValueOnce({ success: true, message: '' } as never);

    await fireEvent(await rowFor('Dry Red Chillies'), 'accessibilityAction', { nativeEvent: { actionName: 'toggleActive' } });

    expect(reloadSpy).toHaveBeenLastCalledWith({
      afterWrite: true,
      activeChange: { item: toActive(CHILLIES), active: true, rateSource: undefined },
    });
    expect(listActiveItems).toHaveBeenCalledTimes(1);
    expect(screen.getByText('2 items have no rate.')).toBeOnTheScreen();
    expect(screen.getByTestId('no-rate-tag-i1', hidden)).toHaveTextContent('No rate');
    expect(await rowFor('Dry Red Chillies')).toHaveAccessibleName('Dry Red Chillies, No rate, Bag');

    jest.mocked(listActiveItems).mockResolvedValue(activeItems);
    await act(async () => {
      sync2.resolve();
    });
    await flush();
    expect(listActiveItems).toHaveBeenCalledTimes(2);
    expect(screen.getByText('2 items have no rate.')).toBeOnTheScreen();
    expect(screen.getByTestId('no-rate-tag-i1', hidden)).toHaveTextContent('No rate');
  });

  it('rapid Deactivate -> Activate prevents an older pending sync from clobbering the newer active state', async () => {
    const activeItems = [toActive(CHILLIES), toActive(GARLIC)];
    jest.mocked(itemService.getItemList).mockResolvedValue(listOf([CHILLIES, GARLIC]) as never);
    jest.mocked(listActiveItems).mockResolvedValue(activeItems);
    jest.mocked(listAllRates).mockResolvedValue([]);

    await render(<GestureHandlerRootView><ItemsScreen /></GestureHandlerRootView>);
    expect(await screen.findByText('2 items have no rate.')).toBeOnTheScreen();
    jest.mocked(listActiveItems).mockClear();

    const sync1 = deferred<void>();
    const sync2 = deferred<void>();
    jest.mocked(waitForSyncAfterWrite)
      .mockReturnValueOnce(sync1.promise)
      .mockReturnValueOnce(sync2.promise);
    jest.mocked(itemService.toggleItemActive)
      .mockResolvedValueOnce({ success: true, message: '' } as never)
      .mockResolvedValueOnce({ success: true, message: '' } as never);

    // Deactivate (sync1 pending).
    await fireEvent(await rowFor('Dry Red Chillies'), 'accessibilityAction', { nativeEvent: { actionName: 'toggleActive' } });
    await act(async () => {
      pressAlertButton(jest.mocked(showAlert), 'Deactivate item');
    });
    expect(screen.getByText('1 item has no rate.')).toBeOnTheScreen();

    // Immediately activate before sync1 finishes (sync2 pending).
    await fireEvent(await rowFor('Dry Red Chillies'), 'accessibilityAction', { nativeEvent: { actionName: 'toggleActive' } });
    expect(screen.getByText('2 items have no rate.')).toBeOnTheScreen();
    expect(screen.getByTestId('no-rate-tag-i1', hidden)).toHaveTextContent('No rate');

    // Older sync1 resolves with stale deactivated phone-copy data if queried: sequence guard must ignore it.
    jest.mocked(listActiveItems).mockResolvedValue([toActive(GARLIC)]);
    await act(async () => {
      sync1.resolve();
    });
    await flush();
    expect(listActiveItems).not.toHaveBeenCalled();
    expect(screen.getByText('2 items have no rate.')).toBeOnTheScreen();
    expect(screen.getByTestId('no-rate-tag-i1', hidden)).toHaveTextContent('No rate');

    // Newer sync2 resolves with synced active items -> reconciles cleanly.
    jest.mocked(listActiveItems).mockResolvedValue(activeItems);
    await act(async () => {
      sync2.resolve();
    });
    await flush();
    expect(listActiveItems).toHaveBeenCalledTimes(1);
    expect(screen.getByText('2 items have no rate.')).toBeOnTheScreen();
    expect(screen.getByTestId('no-rate-tag-i1', hidden)).toHaveTextContent('No rate');
  });

  it('activating a rated item or an item with rateSource="standard" does NOT flash No rate', async () => {
    const inactiveRated = { ...TURMERIC, active: false };
    const initialRates = [rateFor('r-garlic', 'i2', 'Garlic'), rateFor('r-turmeric', 'i3', 'Turmeric')];
    jest.mocked(itemService.getItemList).mockResolvedValue(listOf([GARLIC, inactiveRated, CARDAMOM]) as never);
    jest.mocked(listActiveItems).mockResolvedValue([toActive(GARLIC)]);
    jest.mocked(listAllRates).mockResolvedValue(initialRates);

    await render(<GestureHandlerRootView><ItemsScreen /></GestureHandlerRootView>);
    await rowFor('Garlic');
    expect(screen.queryByTestId('no-rate-strip', hidden)).toBeNull();

    // 1. Activate already-rated item while sync is pending.
    const ratedSync = deferred<void>();
    jest.mocked(waitForSyncAfterWrite).mockReturnValueOnce(ratedSync.promise);
    jest.mocked(itemService.toggleItemActive).mockResolvedValueOnce({ success: true, message: '' } as never);
    await fireEvent(await rowFor('Turmeric'), 'accessibilityAction', { nativeEvent: { actionName: 'toggleActive' } });

    expect(screen.queryByTestId('no-rate-tag-i3', hidden)).toBeNull();
    expect(screen.queryByTestId('no-rate-strip', hidden)).toBeNull();

    jest.mocked(listActiveItems).mockResolvedValue([toActive(GARLIC), toActive(TURMERIC)]);
    await act(async () => {
      ratedSync.resolve();
    });
    await flush();
    expect(screen.queryByTestId('no-rate-tag-i3', hidden)).toBeNull();
    expect(screen.queryByTestId('no-rate-strip', hidden)).toBeNull();

    // 2. Activate item with rateSource='standard' while sync is pending (no rate row in cache yet).
    const standardSync = deferred<void>();
    jest.mocked(waitForSyncAfterWrite).mockReturnValueOnce(standardSync.promise);
    jest.mocked(itemService.toggleItemActive).mockResolvedValueOnce({ success: true, message: '', rateSource: 'standard' } as never);
    await fireEvent(await rowFor('Cardamom'), 'accessibilityAction', { nativeEvent: { actionName: 'toggleActive' } });

    expect(reloadSpy).toHaveBeenLastCalledWith({
      afterWrite: true,
      activeChange: { item: toActive(CARDAMOM), active: true, rateSource: 'standard' },
    });
    // Must not flash "No rate" while waiting for the standard rate row to sync.
    expect(screen.queryByTestId('no-rate-tag-i4', hidden)).toBeNull();
    expect(screen.queryByTestId('no-rate-strip', hidden)).toBeNull();

    jest.mocked(listActiveItems).mockResolvedValue([toActive(CARDAMOM), toActive(GARLIC), toActive(TURMERIC)]);
    jest.mocked(listAllRates).mockResolvedValue([...initialRates, rateFor('r-cardamom', 'i4', 'Cardamom')]);
    await act(async () => {
      standardSync.resolve();
    });
    await flush();
    expect(screen.queryByTestId('no-rate-tag-i4', hidden)).toBeNull();
    expect(screen.queryByTestId('no-rate-strip', hidden)).toBeNull();
  });

  it('deactivating under the No rate filter drops the row and decrements the banner immediately', async () => {
    jest.mocked(itemService.getItemList).mockResolvedValue(listOf([CHILLIES, GARLIC, TURMERIC]) as never);
    jest.mocked(listActiveItems).mockResolvedValue([toActive(CHILLIES), toActive(GARLIC), toActive(TURMERIC)]);
    jest.mocked(listAllRates).mockResolvedValue([rateFor('r-turmeric', 'i3', 'Turmeric')]);

    await render(<GestureHandlerRootView><ItemsScreen /></GestureHandlerRootView>);
    expect(await screen.findByText('2 items have no rate.')).toBeOnTheScreen();

    await user.press(screen.getByTestId('no-rate-show'));
    expect(screen.getByText('Showing only items with no rate.')).toBeOnTheScreen();
    expect(screen.getByText('2 items')).toBeOnTheScreen();
    expect(await rowFor('Dry Red Chillies')).toBeOnTheScreen();
    expect(await rowFor('Garlic')).toBeOnTheScreen();

    const sync = deferred<void>();
    jest.mocked(waitForSyncAfterWrite).mockReturnValueOnce(sync.promise);
    jest.mocked(itemService.toggleItemActive).mockResolvedValueOnce({ success: true, message: '' } as never);

    await fireEvent(await rowFor('Dry Red Chillies'), 'accessibilityAction', { nativeEvent: { actionName: 'toggleActive' } });
    await act(async () => {
      pressAlertButton(jest.mocked(showAlert), 'Deactivate item');
    });

    // Row disappears and filtered count decrements immediately while sync is pending.
    expect(screen.queryByLabelText(/^Dry Red Chillies/, hidden)).toBeNull();
    expect(await rowFor('Garlic')).toBeOnTheScreen();
    expect(screen.getByText('1 item')).toBeOnTheScreen();

    // Banner count outside the filter is also immediately 1.
    await user.press(screen.getByTestId('no-rate-show-all'));
    expect(screen.getByText('1 item has no rate.')).toBeOnTheScreen();

    jest.mocked(listActiveItems).mockResolvedValue([toActive(GARLIC), toActive(TURMERIC)]);
    await act(async () => {
      sync.resolve();
    });
    await flush();
    expect(screen.getByText('1 item has no rate.')).toBeOnTheScreen();
  });

  it('focus refresh after returning from an opened item passes { afterWrite: true }', async () => {
    let fakeNow = 1_700_000_000_000;
    const nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => fakeNow);
    jest.mocked(itemService.getItemList).mockResolvedValue(listOf([CHILLIES]) as never);
    jest.mocked(listActiveItems).mockResolvedValue([toActive(CHILLIES)]);
    jest.mocked(listAllRates).mockResolvedValue([]);

    const view = await render(<GestureHandlerRootView><ItemsScreen /></GestureHandlerRootView>);
    expect(await screen.findByText('1 item has no rate.')).toBeOnTheScreen();
    await waitFor(() => expect(itemRatesLoadedAt()).toBeGreaterThan(0));

    // Advance time past loadedAt so openedAt.current > itemRatesLoadedAt().
    fakeNow += 5000;
    await user.press(await rowFor('Dry Red Chillies'));
    reloadSpy.mockClear();

    // Navigate away and back after item was deactivated elsewhere.
    mockFocused = false;
    await view.rerender(<GestureHandlerRootView><ItemsScreen /></GestureHandlerRootView>);

    const focusSync = deferred<void>();
    jest.mocked(waitForSyncAfterWrite).mockReturnValueOnce(focusSync.promise);
    jest.mocked(itemService.getItemById).mockResolvedValueOnce({ success: true, message: '', data: { ...CHILLIES, active: false } } as never);
    jest.mocked(listActiveItems).mockResolvedValue([]);

    mockFocused = true;
    await view.rerender(<GestureHandlerRootView><ItemsScreen /></GestureHandlerRootView>);
    await flush();

    expect(reloadSpy).toHaveBeenCalledWith({ afterWrite: true });
    // Still waiting for sync before reloading the rates cache.
    expect(screen.getByText('1 item has no rate.')).toBeOnTheScreen();

    await act(async () => {
      focusSync.resolve();
    });
    await flush();
    expect(screen.queryByTestId('no-rate-strip', hidden)).toBeNull();
    nowSpy.mockRestore();
  });

  it('deleting an item on ItemsScreen passes { afterWrite: true, activeChange: { active: false } }', async () => {
    jest.mocked(itemService.getItemList).mockResolvedValue(listOf([CHILLIES]) as never);
    jest.mocked(listActiveItems).mockResolvedValue([toActive(CHILLIES)]);
    jest.mocked(listAllRates).mockResolvedValue([]);
    jest.mocked(itemService.getItemUsage).mockResolvedValue({
      success: true,
      message: '',
      data: { item_id: 'i1', name: 'Dry Red Chillies', active: true, in_use: false, grn_lines: 0, order_lines: 0, grn_rates: 0, price_rows: 0, rate_count: 0 },
    } as never);
    jest.mocked(itemService.deleteItem).mockResolvedValue({ success: true, message: '' } as never);

    await render(<GestureHandlerRootView><ItemsScreen /></GestureHandlerRootView>);
    expect(await screen.findByText('1 item has no rate.')).toBeOnTheScreen();

    const sync = deferred<void>();
    jest.mocked(waitForSyncAfterWrite).mockReturnValueOnce(sync.promise);

    await fireEvent(await rowFor('Dry Red Chillies'), 'accessibilityAction', { nativeEvent: { actionName: 'delete' } });
    await act(async () => {
      pressAlertButton(jest.mocked(showAlert), 'Delete item');
    });

    expect(reloadSpy).toHaveBeenCalledWith({
      afterWrite: true,
      activeChange: { item: toActive(CHILLIES), active: false },
    });
    expect(screen.queryByTestId('no-rate-strip', hidden)).toBeNull();

    jest.mocked(listActiveItems).mockResolvedValue([]);
    await act(async () => {
      sync.resolve();
    });
    await flush();
  });
});

describe('WH-512 ItemPage after-write rates sync', () => {
  it('passes { afterWrite: true, activeChange } on Deactivate and Activate (including rateSource="standard")', async () => {
    const item = { id: 'i1', name: 'Dry Red Chillies', packaging: 'Bag', description: 'Whole', active: true, created_at: '2026-01-01' };
    jest.mocked(itemService.getItemById).mockResolvedValue({ success: true, message: '', data: item } as never);

    await render(<ItemPage />);
    const deactivateBtn = await screen.findByTestId('item-details-deactivate');

    const sync1 = deferred<void>();
    jest.mocked(waitForSyncAfterWrite).mockReturnValueOnce(sync1.promise);
    jest.mocked(itemService.toggleItemActive).mockResolvedValueOnce({ success: true, message: '' } as never);

    await user.press(deactivateBtn);
    await act(async () => {
      pressAlertButton(jest.mocked(showAlert), 'Deactivate item');
    });

    expect(reloadSpy).toHaveBeenCalledWith({
      afterWrite: true,
      activeChange: {
        item: { id: 'i1', name: 'Dry Red Chillies', packaging: 'Bag', description: 'Whole', track_weight: true },
        active: false,
        rateSource: undefined,
      },
    });
    expect(await screen.findByTestId('item-deactivated')).toBeOnTheScreen();
    await act(async () => {
      sync1.resolve();
    });

    const sync2 = deferred<void>();
    jest.mocked(waitForSyncAfterWrite).mockReturnValueOnce(sync2.promise);
    jest.mocked(itemService.toggleItemActive).mockResolvedValueOnce({ success: true, message: '', rateSource: 'standard' } as never);

    await user.press(await screen.findByTestId('item-details-activate'));

    expect(reloadSpy).toHaveBeenLastCalledWith({
      afterWrite: true,
      activeChange: {
        item: { id: 'i1', name: 'Dry Red Chillies', packaging: 'Bag', description: 'Whole', track_weight: true },
        active: true,
        rateSource: 'standard',
      },
    });
    expect(screen.queryByTestId('item-deactivated', hidden)).toBeNull();
    await act(async () => {
      sync2.resolve();
    });
  });

  it('passes { afterWrite: true, activeChange } on unrated Activate without rateSource', async () => {
    const item = { id: 'i1', name: 'Dry Red Chillies', packaging: 'Bag', description: '', active: false, created_at: '2026-01-01' };
    jest.mocked(itemService.getItemById).mockResolvedValue({ success: true, message: '', data: item } as never);

    await render(<ItemPage />);
    const activateBtn = await screen.findByTestId('item-details-activate');
    jest.mocked(itemService.toggleItemActive).mockResolvedValueOnce({ success: true, message: '' } as never);

    await user.press(activateBtn);

    expect(reloadSpy).toHaveBeenCalledWith({
      afterWrite: true,
      activeChange: {
        item: { id: 'i1', name: 'Dry Red Chillies', packaging: 'Bag', description: '', track_weight: true },
        active: true,
        rateSource: undefined,
      },
    });
    expect(screen.queryByTestId('item-deactivated', hidden)).toBeNull();
  });
});
