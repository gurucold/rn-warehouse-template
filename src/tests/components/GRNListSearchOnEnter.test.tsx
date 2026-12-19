/**
 * The GRN list waits until the search is entered (WH-652, design smart-search-grn-list.md 2.2, checks 11-13): the real
 * list, header, search field, dropdown, filter hook, filter store and search service. Stand-ins only at the edge: the
 * list read (getGRNListPage), the server's name lookup (rpc) and the keyboard.
 */
import React from 'react';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { Keyboard, StyleSheet, View } from 'react-native';
import { configureStore } from '@reduxjs/toolkit';
import GRNListFiori from '@/components/GRNListFiori';
import { forgetRecentSearches, rememberSearch } from '@/features/filters/components/ListSearchField';
import { getGRNListPage } from '@/services/grn-service';
import listFilterReducer, { applyListFilters } from '@/store/slices/listFilterSlice';
import { t } from '@/i18n';

const mockProfile = { id: 'u1', name: 'Asha Fictional', role: 'admin' };
const makeStore = () =>
  configureStore({
    reducer: {
      listFilters: listFilterReducer,
      auth: (state: unknown = { userProfile: mockProfile }) => state,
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
jest.mock('@/store/slices/authSlice', () => ({ logout: { fulfilled: { type: 'auth/logout/fulfilled' } } }));
// The phone's connection (a native module): online.
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: jest.fn(async () => ({ isConnected: true, isInternetReachable: true, type: 'wifi' })), addEventListener: jest.fn(() => jest.fn()), configure: jest.fn() },
}));
const mockRpc = jest.fn();
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(async () => ({ rpc: mockRpc })),
  getSupabaseClient: jest.fn(),
}));
jest.mock('@/config/backendFeatures', () => ({
  ...jest.requireActual('@/config/backendFeatures'),
  backendHasFeature: (feature: string) => feature === 'smartSearch',
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() }, useFocusEffect: jest.fn() }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
const mockPermissions = { canCreate: true, canUpdate: true, canDelete: true, isCustomer: false };
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => mockPermissions }));
const mockAccess = { assignedCustomerIds: [] as string[], isCustomerAccount: false };
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => mockAccess }));
jest.mock('@/hooks/useCanPrint', () => ({ useCanPrint: () => true }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false, useNetworkStatus: () => ({ isConnected: true, type: 'wifi' }) }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn(), printFailureMessage: jest.fn() }));
// Reduce Motion on: the greying changes at once, not by a fade.
jest.mock('react-native-reanimated', () => ({ __esModule: true, ...jest.requireActual('react-native-reanimated'), useReducedMotion: () => true }));
// How often the screen has drawn its list.
let mockListDraws = 0;
jest.mock('@shopify/flash-list', () => {
  const React = require('react');
  return {
    FlashList: React.forwardRef(({ data, renderItem, keyExtractor, ...props }: any, ref: React.Ref<unknown>) => {
      mockListDraws += 1;
      React.useImperativeHandle(ref, () => ({ scrollToOffset: () => undefined }));
      return React.createElement('FlashList', props, data.map((item: any) => React.createElement(React.Fragment, { key: keyExtractor(item) }, renderItem({ item }))));
    }),
  };
});
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({ __esModule: true, default: ({ children }: any) => children }));
jest.mock('@/services/grn-service', () => ({
  ...jest.requireActual('@/services/grn-service'),
  getGRNListPage: jest.fn(),
}));

const POTATOES = { kind: 'item', id: 'item-potato', name: 'Fictional Potatoes', detail: 'Bag', replaces: ['potat'], tier: 'last_word' };
const POTATOES_SIMILAR = { kind: 'item', id: 'item-potato', name: 'Fictional Potatoes', detail: 'Bag', replaces: ['potatos'] };
const PEAS_SIMILAR = { kind: 'item', id: 'item-peas', name: 'Fictional Peas', detail: 'Bag', replaces: ['potatos'] };

const row = {
  id: 'g-1', grn_id: 'g-1', grn_item_id: 'g-1-i', gr_no: 'A0301', date: '2026-10-01', customer_id: 'c1', customer_name: 'Fictional Traders',
  supervisor_name: null, registration: null, item_id: 'gur', item_name: 'Fictional Gur', packaging: 'Bag', qty: 10, stock: 10, weight: 12,
};
const page = (items: object[]) =>
  ({ success: true, data: { items, pagination: { total_count: items.length, limit: 20, offset: 0, unit: 'receipt', has_more: false } } }) as never;

type Params = { p_filters?: { search?: string; item_ids?: string[] } };
/** What each load of the list since the last `forgetLoads` asked for. */
const loads = () => jest.mocked(getGRNListPage).mock.calls.map(([params]) => {
  const filters = (params as Params).p_filters;
  return { search: filters?.search, items: filters?.item_ids };
});
const forgetLoads = () => jest.mocked(getGRNListPage).mockClear();
const suggestCalls = () => mockRpc.mock.calls.filter(([, args]) => args.p_mode === 'suggest').map(([, args]) => args.p_search);
/** Every search the list's filters held, however briefly. */
let searchesHeld: unknown[];

const box = () => screen.getByPlaceholderText(t('filters.list.grn.search'));
const wait = (ms = 1000) => act(async () => {
  await jest.advanceTimersByTimeAsync(ms);
});
const open = async () => {
  await render(<GRNListFiori />);
  await screen.findByTestId('grn-card-g-1');
  forgetLoads();
};
const type = async (text: string) => {
  await fireEvent(box(), 'focus');
  await fireEvent.changeText(box(), text);
  await wait();
};
const putKeyboardAway = async () => {
  await fireEvent(box(), 'blur');
  await wait();
};
const submit = async () => {
  await fireEvent(box(), 'submitEditing');
  await wait();
};
const press = async (name: string | RegExp) => {
  await userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(screen.getByRole('button', { name }));
  await wait();
};

beforeEach(() => {
  jest.useFakeTimers();
  forgetRecentSearches();
  mockStore = makeStore();
  searchesHeld = [];
  mockStore.subscribe(() => searchesHeld.push(mockStore.getState().listFilters.lists['grn-list']?.values.search));
  jest.mocked(getGRNListPage).mockReset();
  jest.mocked(getGRNListPage).mockImplementation(async params => page((params as Params).p_filters?.search === 'potatos' ? [] : [row]));
  mockRpc.mockReset();
  mockRpc.mockImplementation(async (_fn: string, args: { p_mode: string; p_search: string }) => {
    if (args.p_mode === 'suggest') return { data: { names: [POTATOES] }, error: null };
    if (args.p_search === 'potatos') return { data: { outcome: 'several', typed: 'potatos', names: [POTATOES_SIMILAR, PEAS_SIMILAR] }, error: null };
    return { data: { outcome: 'none' }, error: null };
  });
  // The test renderer measures nothing: give the field and the list's area a place, so the dropdown is drawn.
  jest.spyOn(View.prototype as unknown as { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void }, 'measureInWindow')
    .mockImplementation(callback => callback(0, 100, 360, 500));
  // As on a phone, putting the keyboard away takes the focus from the field, a moment later.
  jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {
    setTimeout(() => {
      const field = screen.queryByPlaceholderText(t('filters.list.grn.search'));
      if (field) void fireEvent(field, 'blur');
    }, 0);
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('does not search or reload the list while typing; only the names under the field follow the text', async () => {
  await open();

  await type('potat');
  expect(screen.getByRole('button', { name: /^Fictional Potatoes/ })).toBeOnTheScreen();
  await type('potato');

  expect(suggestCalls()).toEqual(['potat', 'potato']);
  expect(mockRpc.mock.calls.map(([, args]) => args.p_mode)).toEqual(['suggest', 'suggest']);
  expect(loads()).toEqual([]);
  expect(screen.getByTestId('grn-card-g-1')).toBeOnTheScreen();
});

it('loads once for the Search key, and not again when the keyboard is then put away', async () => {
  await open();
  await type('gur');

  await submit();
  await putKeyboardAway();

  expect(loads()).toEqual([{ search: 'gur', items: undefined }]);
});

it('loads once when the keyboard is put away with text in the field', async () => {
  await open();
  await type('gur');

  await putKeyboardAway();

  expect(loads()).toEqual([{ search: 'gur', items: undefined }]);
});

it('loads once for a tapped recent search', async () => {
  rememberSearch('grn-list', 'gur');
  await open();
  await fireEvent(box(), 'focus');

  await press(t('filters.search.searchAgain', { text: 'gur' }));
  // On the tap itself, not only when the keyboard goes.
  expect(loads()).toEqual([{ search: 'gur', items: undefined }]);
  await putKeyboardAway();

  expect(loads()).toEqual([{ search: 'gur', items: undefined }]);
});

it('loads once when a searched field is emptied by deleting', async () => {
  await open();
  await type('gur');
  await submit();
  forgetLoads();

  await type('');
  await putKeyboardAway();

  expect(loads()).toEqual([{ search: undefined, items: undefined }]);
});

it('loads once when a searched field is emptied with the clear button', async () => {
  await open();
  await type('gur');
  await submit();
  forgetLoads();

  await press(t('common.clearSearch'));

  expect(loads()).toEqual([{ search: undefined, items: undefined }]);
});

it('loads once for a tapped name and never searches the typed text, though the tap closes the keyboard', async () => {
  await open();
  await type('potat');

  await press(/^Fictional Potatoes/);

  expect(Keyboard.dismiss).toHaveBeenCalled();
  expect(loads()).toEqual([{ search: undefined, items: ['item-potato'] }]);
  expect(searchesHeld).not.toContain('potat');
  expect(box()).toHaveDisplayValue('');
  expect(screen.queryByTestId('search-suggestions')).not.toBeOnTheScreen();
});

it('keeps the words a tapped name did not answer, and searches them with the name in one load', async () => {
  await open();
  await type('hari potat');

  await press(/^Fictional Potatoes/);
  await putKeyboardAway();

  expect(loads()).toEqual([{ search: 'hari', items: ['item-potato'] }]);
  expect(searchesHeld).not.toContain('hari potat');
  expect(box()).toHaveDisplayValue('hari');
});

// A name is not searched first even when the field lets go of the focus at once, inside the tap.
it('does not search the typed text when the focus goes the moment the keyboard is dismissed', async () => {
  jest.mocked(Keyboard.dismiss).mockImplementation(() => {
    box().props.onBlur();
  });
  await open();
  await type('hari potat');

  await press(/^Fictional Potatoes/);

  expect(searchesHeld).not.toContain('hari potat');
  // The name stays in its filter: the words left are not searched again over it.
  expect(loads()).toEqual([{ search: 'hari', items: ['item-potato'] }]);
});

it('loads once for a name tapped in place of "no match"', async () => {
  await open();
  await type('potatos');
  await submit();
  forgetLoads();

  await press(/^Fictional Peas/);
  await putKeyboardAway();

  expect(loads()).toEqual([{ search: undefined, items: ['item-peas'] }]);
  expect(box()).toHaveDisplayValue('');
});

// Design 2.3, check 14: the rows are greyed while they are not the answer to the search field and the filters.
describe('the rows greyed while they are not the search result', () => {
  const GREY = 0.6;
  const rows = () => (screen.root ? [screen.root, ...screen.root.queryAll(() => true)] : []).find(node => (node.type as unknown) === 'FlashList')!;
  /** How strongly the list area shows: the opacity of everything around the rows, multiplied. */
  const shade = () => {
    let shown = 1;
    for (let node = rows().parent; node; node = node.parent) {
      const { opacity } = StyleSheet.flatten(node.props.style) ?? {};
      if (opacity !== undefined) shown *= Number(opacity);
    }
    return Math.round(shown * 100) / 100;
  };
  /** The next load of the list waits until the returned function answers it. */
  const holdNextLoad = () => {
    let answer!: (value: never) => void;
    jest.mocked(getGRNListPage).mockImplementationOnce(() => new Promise(resolve => {
      answer = resolve;
    }));
    return async (value: never = page([row])) => {
      await act(async () => answer(value));
      await wait();
    };
  };

  it('is in full colour as loaded and with one letter typed, and grey from the second, with no redraw of the rows', async () => {
    await open();
    expect(shade()).toBe(1);

    await type('g');
    expect(shade()).toBe(1);

    const draws = mockListDraws;
    await type('gu');
    expect(shade()).toBe(GREY);
    await type('gur');
    expect(shade()).toBe(GREY);
    expect(mockListDraws).toBe(draws);
    expect(loads()).toEqual([]);
  });

  it('stays grey while the entered search loads, and is in full colour when its rows show', async () => {
    await open();
    await type('gur');
    const answer = holdNextLoad();

    await submit();
    expect(shade()).toBe(GREY);

    await answer();
    expect(shade()).toBe(1);
  });

  it('is in full colour again when the text is once more the one the rows answer', async () => {
    await open();
    await type('gur');
    await submit();

    await type('gurx');
    expect(shade()).toBe(GREY);
    await type('gur ');
    expect(shade()).toBe(1);
  });

  it('is in full colour again when a text never searched is deleted', async () => {
    await open();
    await type('gur');

    await type('');

    expect(shade()).toBe(1);
  });

  it('is grey while an emptied search loads the whole list', async () => {
    await open();
    await type('gur');
    await submit();
    const answer = holdNextLoad();

    await type('');
    expect(shade()).toBe(GREY);

    await answer();
    expect(shade()).toBe(1);
  });

  it('is grey while a tapped name loads, and in full colour with its rows', async () => {
    await open();
    await type('hari potat');
    const answer = holdNextLoad();

    await press(/^Fictional Potatoes/);
    expect(shade()).toBe(GREY);

    await answer();
    expect(shade()).toBe(1);
  });

  it('is grey while a filter changed from outside loads over the old rows', async () => {
    await open();
    const answer = holdNextLoad();

    await act(async () => {
      mockStore.dispatch(applyListFilters({ key: 'grn-list', values: { items: [{ id: 'item-potato', label: 'Fictional Potatoes' }] } }));
    });
    expect(shade()).toBe(GREY);

    await answer();
    expect(shade()).toBe(1);
  });

  it('keeps full colour through a pull to refresh, also one that fails', async () => {
    await open();
    const answer = holdNextLoad();

    await act(async () => {
      rows().props.refreshControl.props.onRefresh();
    });
    expect(shade()).toBe(1);

    await answer({ success: false, message: 'refused' } as never);
    expect(screen.getByTestId('grn-stale-strip')).toBeOnTheScreen();
    expect(shade()).toBe(1);
  });

  it('keeps full colour while more rows load at the bottom', async () => {
    jest.mocked(getGRNListPage).mockResolvedValueOnce({
      success: true,
      data: { items: [row], pagination: { total_count: 2, limit: 20, offset: 0, unit: 'receipt', has_more: true } },
    } as never);
    await open();
    holdNextLoad();

    await act(async () => {
      rows().props.onEndReached();
    });

    // The next page is being asked for.
    expect(loads()).toHaveLength(1);
    expect(shade()).toBe(1);
  });
});
