/**
 * The title row stays while the rows under it fold away (WH-660, design list-title-row-stays.md): the real header,
 * filter bar, filter hook, filter store, scroll hook and ScrollAwayHeader over a ScrollView, driven with scroll events
 * and layout sizes. The hook's own cases are in useHeaderScrollAway.test.tsx.
 */
import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { configureStore } from '@reduxjs/toolkit';
import listFilterReducer, { applyListFilters } from '@/store/slices/listFilterSlice';
import { FilteredListHeader } from '../components/FilteredListHeader';
import { ScrollAwayHeader } from '../components/ScrollAwayHeader';
import { FILTER_CONFIGS } from '../configs';
import { useHeaderScrollAway } from '../useHeaderScrollAway';
import { useListFilters } from '../useListFilters';
import { touchTarget as D } from '@/theme/tokens';

const makeStore = () =>
  configureStore({
    reducer: {
      listFilters: listFilterReducer,
      auth: (state: unknown = { userProfile: { id: 'u1', name: 'Asha Fictional', role: 'staff' } }) => state,
      theme: (state: unknown = { preference: 'light', brand: 'orange' }) => state,
    },
  });
let mockStore: ReturnType<typeof makeStore>;
jest.mock('@/store/hooks', () => {
  const { useRef, useSyncExternalStore } = jest.requireActual('react');
  return {
    useAppDispatch: () => mockStore.dispatch,
    useAppSelector: (selector: (state: unknown) => unknown) => {
      const last = useRef(null);
      const read = () => {
        const state = mockStore.getState();
        if (!last.current || last.current.state !== state || last.current.selector !== selector) {
          last.current = { state, selector, value: selector(state) };
        }
        return last.current.value;
      };
      return useSyncExternalStore(mockStore.subscribe, read);
    },
  };
});
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn(), getSupabaseClient: jest.fn() }));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/slices/authSlice', () => ({ forceLogoutOnInvalidToken: jest.fn(), logout: { fulfilled: { type: 'auth/logout/fulfilled' } } }));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');

const onExpand = jest.fn();

function List() {
  const config = FILTER_CONFIGS['grn-list'];
  const filters = useListFilters(config as never);
  const scrollAway = useHeaderScrollAway({ listShown: true, busy: false });
  return (
    <View>
      <ScrollAwayHeader
        scrollAway={scrollAway}
        header={
          <FilteredListHeader
            title="GRNs under test"
            config={config as never}
            filters={filters as never}
            expand={{ expanded: false, onToggle: onExpand, nounPlural: 'GRNs' }}
            scrollAway={scrollAway}
          >
            <Text>GRN or Find goods switch</Text>
          </FilteredListHeader>
        }
      />
      <ScrollView testID="list" onScroll={scrollAway.onScroll} />
    </View>
  );
}

const user = userEvent.setup({ delay: 0 });
const button = (name: string | RegExp) => screen.queryByRole('button', { name });
const press = (name: string | RegExp) => user.press(screen.getByRole('button', { name }));
const set = (values: Record<string, unknown>) =>
  act(async () => {
    mockStore.dispatch(applyListFilters({ key: 'grn-list', values: values as never }));
  });
const stored = () => mockStore.getState().listFilters.lists['grn-list'];
const scrollTo = (y: number) =>
  fireEvent.scroll(screen.getByTestId('list'), {
    nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 360, height: 5000 }, layoutMeasurement: { width: 360, height: 600 } },
  });
/** The rows are in view and reachable: the switch and the search field, which fold together. */
const rowsShown = () => screen.queryByText('GRN or Find goods switch') !== null;
const searchShown = () => screen.queryByPlaceholderText(FILTER_CONFIGS['grn-list'].search!.placeholder) !== null;
const sortPill = () => button(/^Sorted by/);

const layoutAbove = (node: ReturnType<typeof screen.getByText>) => {
  let above: typeof node | null = node;
  while (above && !above.props.onLayout) above = above.parent as typeof node | null;
  if (!above) throw new Error('no layout wrapper');
  return above;
};
const measure = (node: ReturnType<typeof screen.getByText>, height: number) =>
  fireEvent(layoutAbove(node), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height } } });

/** Shows the list, gives the title row and the rows their sizes, and scrolls deep so that the rows fold. */
const open = async ({ pillsOn = false, values }: { pillsOn?: boolean; values?: Record<string, unknown> } = {}) => {
  await render(<List />);
  if (values) await set(values);
  if (pillsOn) await press(/^Show filters/);
  await measure(screen.getByRole('header', { name: 'GRNs under test' }), 56);
  await measure(screen.getByText('GRN or Find goods switch'), 120);
};

beforeEach(() => {
  mockStore = makeStore();
  onExpand.mockClear();
  jest.mocked(router.push).mockClear();
});

it('keeps the title row and its buttons while the switch, the search and the pills fold away', async () => {
  await open({ pillsOn: true });
  expect(rowsShown()).toBe(true);
  expect(sortPill()).toBeOnTheScreen();

  await scrollTo(10 * D);

  expect(rowsShown()).toBe(false);
  expect(searchShown()).toBe(false);
  expect(sortPill()).not.toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'GRNs under test' })).toBeOnTheScreen();
  await press('Expand all GRNs');
  expect(onExpand).toHaveBeenCalledTimes(1);
  await press('Tools and settings');
  expect(router.push).toHaveBeenCalledWith('/settings');
});

it('with the pills switched off, a tap on the filter button brings the folded rows back with the pills shown', async () => {
  await open();
  await scrollTo(10 * D);
  expect(rowsShown()).toBe(false);

  await press('Show filters');

  expect(rowsShown()).toBe(true);
  expect(searchShown()).toBe(true);
  expect(sortPill()).toBeOnTheScreen();
  expect(button('Hide filters')).toBeOnTheScreen();
});

it('with the pills already switched on, says "Show filters" while folded and never hides them on that tap', async () => {
  await open({ pillsOn: true, values: { stock: 'in_stock' } });
  expect(screen.getByRole('button', { name: 'Hide filters, 1 applied' }).props.accessibilityState).toEqual({ expanded: true });
  await scrollTo(10 * D);

  expect(button('Hide filters, 1 applied')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Show filters, 1 applied' }).props.accessibilityState).toEqual({ expanded: false });
  // The number on the button is what says a filter is on.
  expect(within(screen.getByRole('button', { name: 'Show filters, 1 applied' })).getByText('1', { includeHiddenElements: true })).toBeOnTheScreen();

  await press('Show filters, 1 applied');

  expect(rowsShown()).toBe(true);
  expect(sortPill()).toBeOnTheScreen();
  expect(stored()?.pillsShown).toBe(true);
  expect(stored()?.values).toEqual({ stock: 'in_stock' });

  // Once the rows are back the button hides the pills again, as before (WH-653).
  await press('Hide filters, 1 applied');
  expect(sortPill()).not.toBeOnTheScreen();
  expect(rowsShown()).toBe(true);
});

it('changes no filter, sort, search or pill switch by folding and coming back', async () => {
  await open({ pillsOn: true, values: { stock: 'in_stock', search: 'garlic' } });
  const before = stored();

  await scrollTo(10 * D);
  expect(rowsShown()).toBe(false);
  await scrollTo(9 * D);
  expect(rowsShown()).toBe(true);

  expect(stored()).toBe(before);
  expect(screen.getByPlaceholderText(FILTER_CONFIGS['grn-list'].search!.placeholder)).toHaveDisplayValue('garlic');
});
