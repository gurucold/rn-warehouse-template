/**
 * WH-510: ItemsScreen A–Z rail, sortForRail ordering, LIST_LIMIT, searchInUse hiding & right padding,
 * scrollToLetter / onScrollToIndexFailed, deactivated tag & accessibility, and no-rate-strip RateStrip box.
 */
import React from 'react';
import { FlatList, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import ItemsScreen from '../../../app/items';
import { itemService } from '@/services/item-service';
import { getItemStoragePrices, listActiveItems, listAllRates } from '@/services/item-pricing-service';
import { clearItemRatesCache } from '@/features/item-pricing/useItemRates';
import { getTokens, touchTarget } from '@/theme/tokens';

let mockState = {
  theme: { preference: 'light' as const, brand: 'orange' as const },
  auth: { userProfile: { id: 'u1', role: 'staff', name: 'Dev Staff' } },
};
let mockFocused = true;

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  Stack: { Screen: () => null },
  useIsFocused: () => mockFocused,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }),
}));
jest.mock('@/services/item-service', () => ({
  itemService: {
    getItemList: jest.fn(),
    getItemById: jest.fn(),
    createItem: jest.fn(),
    updateItem: jest.fn(),
    deleteItem: jest.fn(),
    toggleItemActive: jest.fn(),
  },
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

const hidden = { includeHiddenElements: true } as const;
const user = userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });

const UNSORTED_ITEMS = [
  { id: 'i-num', name: '24 Hours Masala', packaging: 'Bag', description: '', active: true },
  { id: 'i-gu', name: 'જીરું', packaging: 'Bag', description: '', active: true },
  { id: 'i-e', name: 'Élan Cardamom', packaging: 'Box', description: '', active: false },
  { id: 'i-g', name: 'Garlic', packaging: 'Bag', description: '', active: true },
  { id: 'i-a', name: 'Anise', packaging: 'Bag', description: '', active: true },
];

const listOf = (data: unknown[], total = data.length) => ({
  success: true,
  message: '',
  data,
  pagination: { total_count: total },
});

const mount = async () => {
  await render(
    <GestureHandlerRootView>
      <ItemsScreen />
    </GestureHandlerRootView>
  );
};

/** Item rows on screen in rendered order (each row announces how it opens). */
const rowNames = () =>
  screen
    .queryAllByHintText('Opens the item.')
    .map((node) => String(node.props.accessibilityLabel).split(',')[0]);

/** Rail buttons (hidden from screen readers per WH-495). */
const railButtons = () => screen.queryAllByLabelText(/^Jump to /, hidden);
const railButton = (letter: string) => screen.getByRole('button', { name: `Jump to ${letter}`, hidden: true });

const listPaddingRight = () => {
  const scroll = screen.root!.queryAll((node) => (node.type as unknown) === 'RCTScrollView')[0];
  return (StyleSheet.flatten(scroll?.props.contentContainerStyle) as { paddingRight?: number } | undefined)?.paddingRight;
};

const searchBox = () => screen.getByLabelText('Search item or packaging');

let scrollToIndexSpy: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockFocused = true;
  mockState = {
    theme: { preference: 'light', brand: 'orange' },
    auth: { userProfile: { id: 'u1', role: 'staff', name: 'Dev Staff' } },
  };
  clearItemRatesCache();
  jest.mocked(getItemStoragePrices).mockResolvedValue({
    success: true,
    data: [],
    pagination: { total_count: 0, limit: 1, offset: 0, has_more: false },
  } as never);
  jest.mocked(listActiveItems).mockResolvedValue([]);
  jest.mocked(listAllRates).mockResolvedValue([]);
  jest.mocked(itemService.getItemList).mockResolvedValue(listOf(UNSORTED_ITEMS) as never);
  scrollToIndexSpy = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => {});
});

afterEach(() => {
  scrollToIndexSpy.mockRestore();
  jest.useRealTimers();
});

describe('ItemsScreen alphabetical rail & sorting (WH-510)', () => {
  it('loads all items with LIST_LIMIT=10000, sorts via sortForRail (A-Z, Gujarati, #), and renders AlphabeticalRail', async () => {
    await mount();
    await screen.findByText(/Anise/);

    expect(itemService.getItemList).toHaveBeenCalledWith(expect.any(Object), 10000, 0);
    expect(rowNames()).toEqual(['Anise', 'Élan Cardamom', 'Garlic', 'જીરું', '24 Hours Masala']);

    // Rail is hidden from screen readers, but mounted with A–Z + ગુ + # buttons.
    expect(screen.queryAllByLabelText(/^Jump to /)).toEqual([]);
    const labels = railButtons().map((node) => node.props.accessibilityLabel);
    expect(labels).toHaveLength(28);
    expect(labels[0]).toBe('Jump to A');
    expect(labels[26]).toBe('Jump to ગુ');
    expect(labels[27]).toBe('Jump to #');

    // Available letters are enabled; letters with no items are disabled.
    expect(railButton('A').props.accessibilityState).toEqual({ disabled: false, selected: false });
    expect(railButton('E').props.accessibilityState).toEqual({ disabled: false, selected: false });
    expect(railButton('G').props.accessibilityState).toEqual({ disabled: false, selected: false });
    expect(railButton('ગુ').props.accessibilityState).toEqual({ disabled: false, selected: false });
    expect(railButton('#').props.accessibilityState).toEqual({ disabled: false, selected: false });
    expect(railButton('B').props.accessibilityState).toEqual({ disabled: true, selected: false });
    expect(listPaddingRight()).toBe(44);
  });

  it('hides rail and drops right padding on search focus / query / empty list, and restores on blur / clear', async () => {
    jest.mocked(itemService.getItemList).mockImplementation((async (filters: { search?: string }) => {
      if (filters.search === 'gar') {
        return listOf([{ id: 'i-g', name: 'Garlic', packaging: 'Bag', description: '', active: true }]);
      }
      if (filters.search === 'zzzz') {
        return listOf([]);
      }
      return listOf(UNSORTED_ITEMS);
    }) as never);

    await mount();
    await screen.findByText(/Anise/);
    expect(railButtons().length).toBe(28);
    expect(listPaddingRight()).toBe(44);

    // Focus hides rail and frees the 44 dp gutter.
    await fireEvent(searchBox(), 'focus');
    expect(railButtons()).toEqual([]);
    expect(listPaddingRight()).toBe(0);

    // Blur with nothing typed restores rail and 44 dp padding.
    await fireEvent(searchBox(), 'blur');
    expect(railButtons().length).toBe(28);
    expect(listPaddingRight()).toBe(44);

    // Typing a search query keeps rail hidden even after blur.
    await fireEvent(searchBox(), 'focus');
    await user.type(searchBox(), 'gar');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });
    await fireEvent(searchBox(), 'blur');
    expect(railButtons()).toEqual([]);
    expect(listPaddingRight()).toBe(0);

    // Clearing the search restores all items, rail, and padding.
    await user.press(screen.getByRole('button', { name: 'Clear search' }));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });
    expect(await screen.findByText(/Anise/)).toBeOnTheScreen();
    expect(railButtons().length).toBe(28);
    expect(listPaddingRight()).toBe(44);

    // Empty search result also hides the rail and removes right padding.
    await user.type(searchBox(), 'zzzz');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });
    await fireEvent(searchBox(), 'blur');
    expect(screen.getByText('No items match "zzzz"')).toBeOnTheScreen();
    expect(railButtons()).toEqual([]);
    expect(listPaddingRight()).toBe(0);
  });

  it('hides rail and uses 0 right padding when the list is empty', async () => {
    jest.mocked(itemService.getItemList).mockResolvedValue(listOf([]) as never);
    await mount();
    expect(await screen.findByText('No items yet')).toBeOnTheScreen();
    expect(railButtons()).toEqual([]);
    expect(listPaddingRight()).toBe(0);
  });

  it('scrolls FlatList to the matching letter index when tapping a rail letter and handles scroll failure retry', async () => {
    await mount();
    await screen.findByText(/Anise/);

    // Tap 'G' -> Garlic is at index 2 in sorted order.
    await user.press(railButton('G'));
    expect(scrollToIndexSpy).toHaveBeenCalledWith({ index: 2, animated: true, viewPosition: 0 });
    expect(railButton('G').props.accessibilityState).toEqual({ disabled: false, selected: true });

    // Active letter highlight clears after 300ms.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });
    expect(railButton('G').props.accessibilityState).toEqual({ disabled: false, selected: false });

    // Tap 'ગુ' -> index 3, '#' -> index 4.
    await user.press(railButton('ગુ'));
    expect(scrollToIndexSpy).toHaveBeenCalledWith({ index: 3, animated: true, viewPosition: 0 });
    await user.press(railButton('#'));
    expect(scrollToIndexSpy).toHaveBeenCalledWith({ index: 4, animated: true, viewPosition: 0 });

    // Disabled letter does nothing.
    scrollToIndexSpy.mockClear();
    await user.press(railButton('B'));
    expect(scrollToIndexSpy).not.toHaveBeenCalled();

    // onScrollToIndexFailed jumps to highestMeasuredFrameIndex then retries target index after 100ms.
    const scroll = screen.root!.queryAll((node) => (node.type as unknown) === 'RCTScrollView')[0];
    await act(async () => {
      scroll.props.onScrollToIndexFailed({ index: 4, highestMeasuredFrameIndex: 1, averageItemLength: 80 });
    });
    expect(scrollToIndexSpy).toHaveBeenNthCalledWith(1, { index: 1, animated: false });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });
    expect(scrollToIndexSpy).toHaveBeenNthCalledWith(2, { index: 4, animated: true, viewPosition: 0 });
  });

  it('renders Deactivated StatusTag (hidden from screen readers) and speaks Deactivated in row accessibilityLabel', async () => {
    await mount();
    const deactivatedRow = await screen.findByLabelText('Élan Cardamom, Deactivated, Box');
    expect(deactivatedRow).toBeOnTheScreen();
    expect(screen.queryByText('Deactivated')).toBeNull();
    expect(within(deactivatedRow).getByText('Deactivated', hidden)).toBeOnTheScreen();
  });

  it('renders no-rate-strip Show them and Show all inside RateStrip unified bordered box and sorts filtered items', async () => {
    mockState = {
      theme: { preference: 'light', brand: 'orange' },
      auth: { userProfile: { id: 'u1', role: 'admin', name: 'Dev Admin' } },
    };
    const activeForRates = [
      { id: 'i-num', name: '24 Hours Masala', packaging: 'Bag' },
      { id: 'i-a', name: 'Anise', packaging: 'Bag' },
    ];
    jest.mocked(listActiveItems).mockResolvedValue(activeForRates);
    jest.mocked(listAllRates).mockResolvedValue([]);

    await mount();
    const strip = await screen.findByTestId('no-rate-strip');
    const tokens = getTokens('orange', 'light');
    expect(StyleSheet.flatten(strip.props.style)).toMatchObject({
      borderWidth: 1,
      backgroundColor: tokens.status.critical.background,
      borderColor: tokens.status.critical.border,
    });
    expect(strip.props.accessible).toBe(false);

    const showThem = within(strip).getByRole('button', { name: 'Show them' });
    expect(showThem).toBeOnTheScreen();
    expect(StyleSheet.flatten(showThem.props.style).minHeight).toBe(touchTarget);

    await user.press(showThem);
    expect(within(strip).getByRole('button', { name: 'Show all items' })).toBeOnTheScreen();
    expect(rowNames()).toEqual(['Anise', '24 Hours Masala']);
    expect(railButton('A').props.accessibilityState).toEqual({ disabled: false, selected: false });
    expect(railButton('#').props.accessibilityState).toEqual({ disabled: false, selected: false });
    expect(railButton('G').props.accessibilityState).toEqual({ disabled: true, selected: false });
  });

  it('re-sorts via sortForRail when a renamed item returns into focus', async () => {
    jest.mocked(itemService.getItemById).mockResolvedValue({
      success: true,
      data: { id: 'i-a', name: 'Zebra Pepper', packaging: 'Bag', description: '', active: true },
    } as never);

    await mount();
    await screen.findByText(/Anise/);
    expect(rowNames()).toEqual(['Anise', 'Élan Cardamom', 'Garlic', 'જીરું', '24 Hours Masala']);

    await user.press(screen.getByRole('button', { name: 'Anise, Bag' }));
    mockFocused = false;
    await screen.rerender(
      <GestureHandlerRootView>
        <ItemsScreen />
      </GestureHandlerRootView>
    );
    mockFocused = true;
    await screen.rerender(
      <GestureHandlerRootView>
        <ItemsScreen />
      </GestureHandlerRootView>
    );

    expect(await screen.findByText(/Zebra Pepper/)).toBeOnTheScreen();
    expect(rowNames()).toEqual(['Élan Cardamom', 'Garlic', 'Zebra Pepper', 'જીરું', '24 Hours Masala']);
    expect(railButton('A').props.accessibilityState).toEqual({ disabled: true, selected: false });
    expect(railButton('Z').props.accessibilityState).toEqual({ disabled: false, selected: false });
  });
});
