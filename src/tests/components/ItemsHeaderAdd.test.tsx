/**
 * WH-575: the "Add item" button at the end of the Items header (now given through headerRightOptions) is found
 * in the header and opens the item form.
 */
import React from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import ItemsScreen from '../../../app/items';
import { itemService } from '@/services/item-service';
import { getItemStoragePrices, listActiveItems, listAllRates } from '@/services/item-pricing-service';
import { clearItemRatesCache } from '@/features/item-pricing/useItemRates';

const mockScreenOptions: Record<string, unknown>[] = [];
const mockState = {
  theme: { preference: 'light' as const, brand: 'orange' as const },
  auth: { userProfile: { id: 'u1', role: 'staff', name: 'Dev Staff' } },
};

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  // Draws what the screen puts in the stack header, so the button can be found and pressed as the person would.
  Stack: { Screen: (props: { options?: Record<string, unknown> }) => { if (props.options) mockScreenOptions.push(props.options); return require('@/tests/helpers/stackScreenMock').StackScreenMock(props); } },
  useIsFocused: () => true,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }),
}));
jest.mock('@/services/item-service', () => ({
  itemService: { getItemList: jest.fn(), getItemById: jest.fn(), createItem: jest.fn(), updateItem: jest.fn(), deleteItem: jest.fn(), toggleItemActive: jest.fn() },
}));
jest.mock('@/services/item-pricing-service', () => ({
  getItemStoragePrices: jest.fn(),
  listActiveItems: jest.fn(),
  listAllRates: jest.fn(),
  listItemRates: jest.fn(),
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/hooks/useLeaveGuard', () => ({
  useLeaveGuard: () => ({ leaveWithoutAsking: (go: () => void) => go() }),
}));

const user = userEvent.setup({ delay: 0 });

beforeEach(() => {
  jest.clearAllMocks();
  clearItemRatesCache();
  jest.mocked(getItemStoragePrices).mockResolvedValue({ success: true, data: [], pagination: { total_count: 0, limit: 1, offset: 0, has_more: false } } as never);
  jest.mocked(listActiveItems).mockResolvedValue([]);
  jest.mocked(listAllRates).mockResolvedValue([]);
  jest.mocked(itemService.getItemList).mockResolvedValue({ success: true, message: '', data: [{ id: 'i-a', name: 'Anise', packaging: 'Bag', description: '', active: true }], pagination: { total_count: 1 } } as never);
});

it('the header has an Add item button, and pressing it opens the item form', async () => {
  await render(<GestureHandlerRootView><ItemsScreen /></GestureHandlerRootView>);
  await user.press(await screen.findByRole('button', { name: 'Add item' }));
  expect(router.push).toHaveBeenCalledWith('/item-form');
});

describe('on iOS 26 the same button is a plain custom right item', () => {
  const realOS = Platform.OS;
  beforeEach(() => { mockScreenOptions.length = 0; Platform.OS = 'ios'; });
  afterEach(() => { Platform.OS = realOS; });

  it('the options carry one custom item with the shared background hidden, and pressing its Add item opens the item form', async () => {
    await render(<GestureHandlerRootView><ItemsScreen /></GestureHandlerRootView>);
    const withItems = mockScreenOptions.filter((o) => typeof o.unstable_headerRightItems === 'function').pop();
    if (!withItems) throw new Error('the Items screen gave no unstable_headerRightItems to Stack.Screen');
    const items = (withItems.unstable_headerRightItems as () => { type: string; element: React.ReactElement; hidesSharedBackground: boolean }[])();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: 'custom', hidesSharedBackground: true });
    await render(items[0].element);
    await user.press(screen.getAllByRole('button', { name: 'Add item' }).pop() as never);
    expect(router.push).toHaveBeenCalledWith('/item-form');
  });
});
