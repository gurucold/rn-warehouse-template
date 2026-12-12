/**
 * WH-223: SearchableBottomSheet `scrollToKey` regression tests when staying mounted across
 * `isVisible` false -> true reopens, with `resultLimit`, and preserving WH-211 invariants
 * (scroll only once per opening on the first unfiltered list, never while filtered or on clear).
 *
 * Runs the real SearchableBottomSheet and useSearchAutocomplete hook; only `@gorhom/bottom-sheet`
 * is replaced by a stand-in whose list ref exposes `scrollToIndex` / `scrollToOffset` spies.
 */
import React from 'react';
import { Text } from 'react-native';
import { act, render as rtlRender, screen, userEvent } from '@testing-library/react-native';
import { SearchableBottomSheet } from '../SearchableBottomSheet';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1' } } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(() => Promise.resolve(null)),
  setItem: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/hooks', () => ({
  useSearchAutocomplete: jest.requireActual('@/hooks/useSearchAutocomplete').useSearchAutocomplete,
}));

type MockRenderFn = (info: { item: unknown; index: number }) => unknown;
type MockKeyFn = (item: unknown) => string;
const mockListSpies = { scrollToIndex: jest.fn(), scrollToOffset: jest.fn() };
jest.mock('@gorhom/bottom-sheet', () => {
  const ReactMock = require('react');
  const { TextInput: RNTextInput, View } = require('react-native');
  const modal = ReactMock.forwardRef((props: { children?: React.ReactNode }, ref: unknown) => {
    ReactMock.useImperativeHandle(ref, () => ({ present: jest.fn(), dismiss: jest.fn() }));
    return ReactMock.createElement(View, null, props.children);
  });
  const list = ReactMock.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    ReactMock.useImperativeHandle(ref, () => mockListSpies);
    const data = props.data as unknown[];
    const renderRow = props.renderItem as MockRenderFn;
    const keyOf = props.keyExtractor as MockKeyFn;
    const Empty = props.ListEmptyComponent as React.ComponentType | undefined;
    return ReactMock.createElement(
      View,
      null,
      data.length === 0 && Empty ? ReactMock.createElement(Empty) : null,
      ...data.map((item: unknown, index: number) =>
        ReactMock.createElement(ReactMock.Fragment, { key: keyOf(item) }, renderRow({ item, index }))
      )
    );
  });
  return {
    __esModule: true,
    BottomSheetModal: modal,
    BottomSheetView: View,
    BottomSheetBackdrop: View,
    BottomSheetTextInput: RNTextInput,
    BottomSheetFlatList: list,
  };
});

type Row = { id: string; name: string };
const ROWS: Row[] = [
  { id: 'a', name: 'Alpha' },
  { id: 'b', name: 'Bravo' },
  { id: 'c', name: 'Charlie' },
  { id: 'd', name: 'Delta' },
  { id: 'e', name: 'Echo' },
  { id: 'f', name: 'Foxtrot' },
];

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const flush = async (ms = 400) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};

const renderSheet = async (element: React.ReactElement) => {
  await rtlRender(element);
  await flush(0);
};

const user = () => userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
const searchInput = () => screen.getByPlaceholderText('Search');

function buildSheet(props: {
  isVisible: boolean;
  scrollToKey?: string;
  resultLimit?: number;
  title?: string;
  searchFn: (query: string) => Promise<Row[]>;
}) {
  return (
    <SearchableBottomSheet<Row>
      isVisible={props.isVisible}
      onClose={jest.fn()}
      onSelect={jest.fn()}
      title={props.title ?? 'Choose item'}
      searchFn={props.searchFn}
      renderItem={(row) => <Text>{row.name}</Text>}
      keyExtractor={(row) => row.id}
      minQueryLength={0}
      scrollToKey={props.scrollToKey}
      resultLimit={props.resultLimit}
    />
  );
}

beforeEach(() => {
  jest.useFakeTimers();
  mockListSpies.scrollToIndex.mockClear();
  mockListSpies.scrollToOffset.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('SearchableBottomSheet scrollToKey on reopen while mounted (WH-223)', () => {
  it('scrolls to scrollToKey again when reopened while mounted and stale results are replaced before the timer fires', async () => {
    const searchFn = jest.fn(async (q: string) =>
      ROWS.filter((r) => r.name.toLowerCase().includes(q.toLowerCase()))
    );

    await renderSheet(buildSheet({ isVisible: true, scrollToKey: 'd', searchFn }));
    expect(screen.getByText('Delta')).toBeOnTheScreen();
    expect(mockListSpies.scrollToIndex).toHaveBeenCalledTimes(1);
    expect(mockListSpies.scrollToIndex).toHaveBeenCalledWith({ index: 3, animated: false, viewPosition: 0 });

    // Hide without unmounting (stale results remain in state until next open replaces them).
    await screen.rerender(buildSheet({ isVisible: false, scrollToKey: 'd', searchFn }));
    mockListSpies.scrollToIndex.mockClear();

    // Reopen while mounted: searchFn returns a fresh array that replaces stale results before setTimeout(0) fires.
    await screen.rerender(buildSheet({ isVisible: true, scrollToKey: 'd', searchFn }));
    await flush(0);

    expect(mockListSpies.scrollToIndex).toHaveBeenCalledTimes(1);
    expect(mockListSpies.scrollToIndex).toHaveBeenCalledWith({ index: 3, animated: false, viewPosition: 0 });
  });

  it('waits until isLoading becomes false on reopen before scrolling to the refreshed scrollToKey index', async () => {
    const firstSearch = jest.fn(async () => ROWS);
    await renderSheet(buildSheet({ isVisible: true, scrollToKey: 'd', searchFn: firstSearch }));
    expect(mockListSpies.scrollToIndex).toHaveBeenCalledTimes(1);
    expect(mockListSpies.scrollToIndex).toHaveBeenCalledWith({ index: 3, animated: false, viewPosition: 0 });

    await screen.rerender(buildSheet({ isVisible: false, scrollToKey: 'd', searchFn: firstSearch }));
    mockListSpies.scrollToIndex.mockClear();

    // Second open starts loading a refreshed list where 'd' moves from index 3 to index 4.
    const deferred = createDeferred<Row[]>();
    const secondSearch = jest.fn(() => deferred.promise);
    await screen.rerender(buildSheet({ isVisible: true, scrollToKey: 'd', searchFn: secondSearch }));

    // Even past 0ms, must NOT scroll on stale results while isLoading is true.
    await flush(50);
    expect(mockListSpies.scrollToIndex).not.toHaveBeenCalled();

    // Once loading finishes with the refreshed list, scrollToIndex targets the new index (4).
    await act(async () => {
      deferred.resolve([{ id: 'x', name: 'Xray' }, ...ROWS]);
    });
    await flush(0);

    expect(screen.getByText('Xray')).toBeOnTheScreen();
    expect(mockListSpies.scrollToIndex).toHaveBeenCalledTimes(1);
    expect(mockListSpies.scrollToIndex).toHaveBeenCalledWith({ index: 4, animated: false, viewPosition: 0 });
  });

  it('still scrolls on open and reopen while mounted when resultLimit is set', async () => {
    const searchFn = jest.fn(async (q: string) =>
      ROWS.filter((r) => r.name.toLowerCase().includes(q.toLowerCase()))
    );

    await renderSheet(buildSheet({ isVisible: true, scrollToKey: 'd', resultLimit: 5, searchFn }));
    expect(screen.getByText('Delta')).toBeOnTheScreen();
    expect(screen.queryByText('Foxtrot')).not.toBeOnTheScreen();
    expect(mockListSpies.scrollToIndex).toHaveBeenCalledTimes(1);
    expect(mockListSpies.scrollToIndex).toHaveBeenCalledWith({ index: 3, animated: false, viewPosition: 0 });

    await screen.rerender(buildSheet({ isVisible: false, scrollToKey: 'd', resultLimit: 5, searchFn }));
    mockListSpies.scrollToIndex.mockClear();

    await screen.rerender(
      buildSheet({ isVisible: true, scrollToKey: 'd', resultLimit: 5, title: 'Choose item (reopened)', searchFn })
    );
    await flush(0);

    expect(mockListSpies.scrollToIndex).toHaveBeenCalledTimes(1);
    expect(mockListSpies.scrollToIndex).toHaveBeenCalledWith({ index: 3, animated: false, viewPosition: 0 });
  });

  it('preserves WH-211: does not scroll again after filtering and clearing in the same opening', async () => {
    const searchFn = jest.fn(async (q: string) =>
      ROWS.filter((r) => r.name.toLowerCase().includes(q.toLowerCase()))
    );

    await renderSheet(buildSheet({ isVisible: true, scrollToKey: 'd', searchFn }));
    expect(mockListSpies.scrollToIndex).toHaveBeenCalledTimes(1);
    mockListSpies.scrollToIndex.mockClear();

    await user().type(searchInput(), 'del');
    await flush();
    expect(screen.queryByText('Alpha')).not.toBeOnTheScreen();
    expect(screen.getByText('Delta')).toBeOnTheScreen();

    await user().press(screen.getByRole('button', { name: 'Clear search' }));
    await flush();
    expect(screen.getByText('Alpha')).toBeOnTheScreen();
    expect(mockListSpies.scrollToIndex).not.toHaveBeenCalled();

    // Typing and clearing via input text also does not trigger a second scroll.
    await user().type(searchInput(), 'del');
    await flush();
    await user().clear(searchInput());
    await flush();
    expect(screen.getByText('Alpha')).toBeOnTheScreen();
    expect(mockListSpies.scrollToIndex).not.toHaveBeenCalled();
  });

  it('preserves WH-211: filtering while not yet scrolled does not scroll', async () => {
    const deferred = createDeferred<Row[]>();
    const searchFn = jest.fn((q: string) => {
      if (q === '') return deferred.promise;
      return Promise.resolve(ROWS.filter((r) => r.name.toLowerCase().includes(q.toLowerCase())));
    });

    // Open starts loading initial list (not yet scrolled).
    await rtlRender(buildSheet({ isVisible: true, scrollToKey: 'd', searchFn }));
    expect(mockListSpies.scrollToIndex).not.toHaveBeenCalled();

    // User types a filter query before the initial scroll happens (matching rows ['Bravo', 'Delta'], 'd' at index 1).
    await user().type(searchInput(), 'a');
    await flush();
    expect(screen.getByText('Bravo')).toBeOnTheScreen();
    expect(screen.getByText('Delta')).toBeOnTheScreen();
    expect(mockListSpies.scrollToIndex).not.toHaveBeenCalled();

    // Even if the stale initial promise resolves later, the filtered state must not scroll.
    await act(async () => {
      deferred.resolve(ROWS);
    });
    await flush();
    expect(mockListSpies.scrollToIndex).not.toHaveBeenCalled();
  });
});
