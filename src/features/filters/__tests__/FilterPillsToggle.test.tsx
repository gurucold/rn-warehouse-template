/**
 * The filter pills of the four list tabs show only when asked for (WH-653, design filter-pills-toggle.md): the real
 * header, filter bar, filter hook and filter store.
 */
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { configureStore } from '@reduxjs/toolkit';
import listFilterReducer, { applyListFilters } from '@/store/slices/listFilterSlice';
import { FilteredListHeader } from '../components/FilteredListHeader';
import { FILTER_CONFIGS } from '../configs';
import { useListFilters } from '../useListFilters';
import { setLanguage } from '@/i18n';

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

type ListKey = 'grn-list' | 'dispatch-list' | 'invoice-list' | 'order-list';

function List({ listKey, expandable = true }: { listKey: ListKey; expandable?: boolean }) {
  const config = FILTER_CONFIGS[listKey];
  const filters = useListFilters(config as never);
  return (
    <FilteredListHeader
      title="List"
      config={config as never}
      filters={filters as never}
      expand={expandable ? { expanded: false, onToggle: jest.fn(), nounPlural: 'GRNs' } : undefined}
    />
  );
}

const user = userEvent.setup({ delay: 0 });
const button = (name: string | RegExp) => screen.queryByRole('button', { name });
const press = (name: string | RegExp) => user.press(screen.getByRole('button', { name }));
const stored = (key: ListKey) => mockStore.getState().listFilters.lists[key];
const set = (key: ListKey, values: Record<string, unknown>) => act(async () => {
  mockStore.dispatch(applyListFilters({ key, values: values as never }));
});
/** The number drawn on the filter button; it is not read by itself. */
const badge = (count: string) => screen.queryByText(count, { includeHiddenElements: true });
const labels = () => screen.queryAllByRole('button').map(node => node.props.accessibilityLabel as string);

beforeEach(() => {
  mockStore = makeStore();
  jest.mocked(router.push).mockClear();
});
afterEach(() => setLanguage('en'));

describe.each<[ListKey, string]>([
  ['grn-list', 'Filters. Open sort and filter'],
  ['dispatch-list', 'Filters. Open sort and filter'],
  ['invoice-list', 'Filters. Open sort and filter'],
])('the filter button of %s', (key, aPill) => {
  it('shows the row of pills and hides it again, starting hidden, and changes no filter or sort', async () => {
    await render(<List listKey={key} />);
    const show = screen.getByRole('button', { name: 'Show filters' });
    expect(show.props.accessibilityState).toEqual({ expanded: false });
    expect(button(aPill)).not.toBeOnTheScreen();
    expect(button(/^Sorted by/)).not.toBeOnTheScreen();

    await press('Show filters');
    expect(button(aPill)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Hide filters' }).props.accessibilityState).toEqual({ expanded: true });

    await press('Hide filters');
    expect(button(aPill)).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Show filters' })).toBeOnTheScreen();
    expect(stored(key)).toEqual({ values: {}, pillsShown: false });
  });
});

describe('the filter button', () => {
  it('stands left of the expand button, and left of the gear on a list with none', async () => {
    await render(<List listKey="grn-list" />);
    expect(labels()).toEqual(['Show filters', 'Expand all GRNs', 'Tools and settings']);
    await screen.unmount();
    await render(<List listKey="grn-list" expandable={false} />);
    expect(labels()).toEqual(['Show filters', 'Tools and settings']);
  });

  // The Orders list has a search and nothing else to filter or sort by (WH-439): design 6, "No button".
  it('is not offered on the Orders list, which has no filters and no sort', async () => {
    await render(<List listKey="order-list" expandable={false} />);
    expect(labels()).toEqual(['Tools and settings']);
  });

  it('keeps each list\'s own choice while the app is open, and is hidden again after sign-out', async () => {
    await render(<List listKey="grn-list" />);
    await press('Show filters');
    await screen.unmount();

    await render(<List listKey="dispatch-list" />);
    expect(button('Show filters')).toBeOnTheScreen();
    await screen.unmount();

    await render(<List listKey="grn-list" />);
    expect(button('Hide filters')).toBeOnTheScreen();

    await act(async () => {
      mockStore.dispatch({ type: 'auth/logout/fulfilled' });
    });
    expect(button('Show filters')).toBeOnTheScreen();
  });

  it('is spoken in Gujarati, with the number of filters on', async () => {
    setLanguage('gu');
    await render(<List listKey="grn-list" />);
    expect(button('ફિલ્ટર બતાવો')).toBeOnTheScreen();
    await press('ફિલ્ટર બતાવો');
    expect(button('ફિલ્ટર છુપાવો')).toBeOnTheScreen();
    await set('grn-list', { stock: 'in_stock' });
    expect(button('ફિલ્ટર છુપાવો, ૧ લાગુ')).toBeOnTheScreen();
    await press('ફિલ્ટર છુપાવો, ૧ લાગુ');
    expect(button('ફિલ્ટર બતાવો, ૧ લાગુ')).toBeOnTheScreen();
  });
});

// WH-663, design 2.6 point 4: one pill for each chosen name, on the GRN list only.
describe('two chosen customers', () => {
  const HARI_AND_MILLS = { customers: [{ id: 'c1', label: 'Fictional Hari Traders' }, { id: 'c2', label: 'Fictional Mills' }] };

  it('have a pill each on the GRN list, counted as two, with the pills hidden and shown', async () => {
    await render(<List listKey="grn-list" />);
    await set('grn-list', HARI_AND_MILLS);
    const pills = [
      'Customer: Fictional Hari Traders. Change',
      'Remove filter Customer Fictional Hari Traders',
      'Customer: Fictional Mills. Change',
      'Remove filter Customer Fictional Mills',
    ];

    expect(labels()).toEqual(['Show filters, 2 applied', 'Expand all GRNs', 'Tools and settings', ...pills]);
    expect(badge('2')).toBeOnTheScreen();
    expect(screen.queryByText('Fictional Hari Traders +1')).not.toBeOnTheScreen();

    await press('Show filters, 2 applied');
    expect(button('Filters, 2 applied. Open sort and filter')).toBeOnTheScreen();
    expect(labels().filter(label => pills.includes(label))).toEqual(pills);
  });

  // WH-670: the same on Dispatches and Invoices.
  it.each<ListKey>(['dispatch-list', 'invoice-list'])('have a pill each on the %s, counted as two, and each × takes out its own', async key => {
    await render(<List listKey={key} />);
    await set(key, HARI_AND_MILLS);

    expect(screen.getByText('Fictional Hari Traders')).toBeOnTheScreen();
    expect(screen.getByText('Fictional Mills')).toBeOnTheScreen();
    expect(screen.queryByText(/\+\d/)).not.toBeOnTheScreen();
    expect(labels().filter(label => label.startsWith('Remove filter'))).toEqual([
      'Remove filter Customer Fictional Hari Traders',
      'Remove filter Customer Fictional Mills',
    ]);
    expect(button('Show filters, 2 applied')).toBeOnTheScreen();
    expect(badge('2')).toBeOnTheScreen();

    await press('Remove filter Customer Fictional Hari Traders');
    expect(stored(key).values).toEqual({ customers: [{ id: 'c2', label: 'Fictional Mills' }] });
    expect(button('Show filters, 1 applied')).toBeOnTheScreen();

    await press('Remove filter Customer Fictional Mills');
    expect(stored(key).values).toEqual({});
  });
});

// WH-670, check of the card: three customers with a long first name, and on Dispatches items beside them.
describe('three chosen names on Dispatches and Invoices', () => {
  const LONG = 'Fictional Shree Sardar Vegetable and Potato Commission Agency of the Northern Market';
  const CUSTOMERS = [{ id: 'c1', label: LONG }, { id: 'c2', label: 'Fictional Mills' }, { id: 'c3', label: 'Fictional Orchard' }];
  const ITEMS = [{ id: 'i1', label: 'Fictional Peas · Bag' }, { id: 'i2', label: 'Fictional Beans · Bag' }];
  const removeCustomer = (name: string) => `Remove filter Customer ${name}`;
  const removeItem = (name: string) => `Remove filter Item ${name}`;
  const removers = () => labels().filter(label => label.startsWith('Remove filter'));

  describe.each<ListKey>(['dispatch-list', 'invoice-list'])('on the %s', key => {
    it.each([['first', 0], ['middle', 1], ['last', 2]])('takes out only the %s customer, the others in the order chosen', async (_where, at) => {
      await render(<List listKey={key} />);
      await set(key, { customers: CUSTOMERS });
      expect(removers()).toEqual(CUSTOMERS.map(customer => removeCustomer(customer.label)));
      expect(badge('3')).toBeOnTheScreen();

      await press(removeCustomer(CUSTOMERS[at].label));

      const left = CUSTOMERS.filter((_, place) => place !== at);
      expect(stored(key).values).toEqual({ customers: left });
      expect(removers()).toEqual(left.map(customer => removeCustomer(customer.label)));
      expect(button('Show filters, 2 applied')).toBeOnTheScreen();
    });
  });

  it('draws customers and items each with its own pill on Dispatches, and takes out one item alone', async () => {
    await render(<List listKey="dispatch-list" />);
    await set('dispatch-list', { customers: CUSTOMERS.slice(0, 2), items: ITEMS });
    expect(removers()).toEqual([
      removeCustomer(LONG), removeCustomer('Fictional Mills'), removeItem('Fictional Peas · Bag'), removeItem('Fictional Beans · Bag'),
    ]);
    expect(badge('4')).toBeOnTheScreen();

    await press(removeItem('Fictional Peas · Bag'));

    expect(stored('dispatch-list').values).toEqual({ customers: CUSTOMERS.slice(0, 2), items: [ITEMS[1]] });
    expect(button('Show filters, 3 applied')).toBeOnTheScreen();
  });
});

describe('with the pills hidden and filters on', () => {
  const TWO = { stock: 'in_stock', customers: [{ id: 'c1', label: 'Fictional Traders' }] };

  it('shows only the pills that are on, each with its ×, and their number on the button', async () => {
    await render(<List listKey="grn-list" />);
    expect(badge('0')).not.toBeOnTheScreen();

    await set('grn-list', TWO);

    expect(labels()).toEqual([
      'Show filters, 2 applied',
      'Expand all GRNs',
      'Tools and settings',
      'Stock: In stock. Change',
      'Remove filter Stock In stock',
      'Customer: Fictional Traders. Change',
      'Remove filter Customer Fictional Traders',
    ]);
    expect(badge('2')).toBeOnTheScreen();
    expect(screen.queryByText('2')).not.toBeOnTheScreen();
  });

  it('keeps the number while the pills are shown, with the whole row', async () => {
    await render(<List listKey="grn-list" />);
    await set('grn-list', TWO);

    await press('Show filters, 2 applied');

    expect(button('Hide filters, 2 applied')).toBeOnTheScreen();
    expect(button('Filters, 2 applied. Open sort and filter')).toBeOnTheScreen();
    expect(button(/^Sorted by/)).toBeOnTheScreen();
    expect(button('Clear all filters and the search')).toBeOnTheScreen();
  });

  it('removes a filter by its ×, and the row and the number go with the last one', async () => {
    await render(<List listKey="grn-list" />);
    await set('grn-list', TWO);

    await press('Remove filter Stock In stock');
    expect(button('Show filters, 1 applied')).toBeOnTheScreen();
    expect(badge('1')).toBeOnTheScreen();
    expect(button('Remove filter Customer Fictional Traders')).toBeOnTheScreen();

    await press('Remove filter Customer Fictional Traders');
    expect(labels()).toEqual(['Show filters', 'Expand all GRNs', 'Tools and settings']);
    expect(badge('1')).not.toBeOnTheScreen();
    expect(stored('grn-list').values).toEqual({});
  });

  it('opens a pill\'s sheet on a tap, as when shown', async () => {
    await render(<List listKey="grn-list" />);
    await set('grn-list', { stock: 'in_stock' });

    await press('Stock: In stock. Change');

    expect(screen.getByRole('radio', { name: 'In stock' })).toBeOnTheScreen();
  });

  it('keeps a number range read from the search in view', async () => {
    await render(<List listKey="grn-list" />);

    await set('grn-list', { search: 'A0010 to A0012' });

    expect(button('Numbers A0010 to A0012, read from your search. Search for these words as text instead')).toBeOnTheScreen();
    expect(button(/^Sorted by/)).not.toBeOnTheScreen();
    expect(button('Clear all filters and the search')).not.toBeOnTheScreen();
  });

  it('shows no row for a plain typed search, which is not a filter', async () => {
    await render(<List listKey="grn-list" />);

    await set('grn-list', { search: 'garlic' });

    expect(labels().filter(label => label !== 'Clear search')).toEqual(['Show filters', 'Expand all GRNs', 'Tools and settings']);
  });

  it('keeps a filter set elsewhere in view without opening the row', async () => {
    await render(<List listKey="grn-list" />);

    await set('grn-list', { items: [{ id: 'item-1', label: 'Fictional Potatoes' }] });

    expect(button('Item: Fictional Potatoes. Change')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Show filters, 1 applied' }).props.accessibilityState).toEqual({ expanded: false });
  });
});
