/**
 * The GRN list waits until the search is entered (WH-652, design smart-search-grn-list.md 2.2 and 2.3, checks 11-16):
 * the real list, header, search field, dropdown, filter hook, filter store and search service. Stand-ins only at the
 * edge: the list read (getGRNListPage), the server's name lookup (rpc) and the keyboard.
 */
import React from 'react';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, Keyboard, ScrollView, StyleSheet, View } from 'react-native';
import { configureStore } from '@reduxjs/toolkit';
import GRNListFiori from '@/components/GRNListFiori';
import { forgetRecentSearches, rememberSearch } from '@/features/filters/components/ListSearchField';
import { getGRNListPage } from '@/services/grn-service';
import listFilterReducer, { applyListFilters } from '@/store/slices/listFilterSlice';
import { setLanguage, t } from '@/i18n';
import { layout, motion, space, typography } from '@/theme/tokens';
import { showClosedGrnCards } from '@/tests/helpers/grnCards';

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
// Reduce Motion on: the greying changes at once, not by a fade. A test of the fade turns it off.
let mockReduceMotion = true;
jest.mock('react-native-reanimated', () => ({ __esModule: true, ...jest.requireActual('react-native-reanimated'), useReducedMotion: () => mockReduceMotion }));
// How often the screen has drawn its list, how often a new list was made, and how often it was told to scroll.
let mockListDraws = 0;
let mockListMounts = 0;
const mockScrollTo = jest.fn();
jest.mock('@shopify/flash-list', () => {
  const React = require('react');
  return {
    FlashList: React.forwardRef(({ data, renderItem, keyExtractor, ...props }: any, ref: React.Ref<unknown>) => {
      mockListDraws += 1;
      React.useEffect(() => {
        mockListMounts += 1;
      }, []);
      React.useImperativeHandle(ref, () => ({ scrollToOffset: mockScrollTo }));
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
const SEVERAL = { data: { outcome: 'several', typed: 'potatos', names: [POTATOES_SIMILAR, PEAS_SIMILAR] }, error: null };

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
  await showClosedGrnCards();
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

/** A row a person (and a screen reader) can reach; `mountedRow` also finds one under the cover. */
const reachableRow = () => screen.queryByTestId('grn-card-g-1');
const mountedRow = () => screen.queryByTestId('grn-card-g-1', { includeHiddenElements: true });
const cover = () => screen.queryByTestId('list-rows-cover');
const HINT = 'Press Search on the keyboard to find GRNs.';
const hint = () => screen.queryByText(HINT);
const loadingLine = () => screen.queryByTestId('list-header-busy', { includeHiddenElements: true });
/** The placeholder rows drawn in the cleared area. */
const placeholders = () => within(screen.getByTestId('list-rows-cover')).queryAllByLabelText(t('lists.loadingContent'));
const noMatch = (search: string) => screen.queryByText(t('filters.empty.noMatchSearch.grn', { search }));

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
const filterBy = (values: Record<string, unknown>) => act(async () => {
  mockStore.dispatch(applyListFilters({ key: 'grn-list', values: values as never }));
});
const ONE_ITEM = { items: [{ id: 'item-potato', label: 'Fictional Potatoes' }] };

beforeEach(() => {
  jest.useFakeTimers();
  forgetRecentSearches();
  mockListDraws = 0;
  mockListMounts = 0;
  mockReduceMotion = true;
  mockScrollTo.mockClear();
  mockStore = makeStore();
  searchesHeld = [];
  mockStore.subscribe(() => searchesHeld.push(mockStore.getState().listFilters.lists['grn-list']?.values.search));
  jest.mocked(getGRNListPage).mockReset();
  jest.mocked(getGRNListPage).mockImplementation(async params => page((params as Params).p_filters?.search === 'potatos' ? [] : [row]));
  mockRpc.mockReset();
  mockRpc.mockImplementation(async (_fn: string, args: { p_mode: string; p_search: string }) => {
    if (args.p_mode === 'suggest') return { data: { names: [POTATOES] }, error: null };
    if (args.p_search === 'potatos') return SEVERAL;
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
  setLanguage('en');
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
  expect(mountedRow()).toBeOnTheScreen();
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

// Design 2.3, check 14.
describe('the rows cleared while the field holds a text the list does not answer', () => {
  it('clears them from the first letter, with only the field\'s own hint', async () => {
    await open();
    expect(cover()).not.toBeOnTheScreen();
    expect(reachableRow()).toBeOnTheScreen();

    await type('g');

    expect(cover()).toBeOnTheScreen();
    expect(reachableRow()).not.toBeOnTheScreen();
    expect(hint()).not.toBeOnTheScreen();
    expect(screen.getByText(t('filters.search.minLength'))).toBeOnTheScreen();
  });

  it('says how to search from the second letter, dropdown open or not, without drawing the rows again or searching', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    await open();
    await type('g');
    const draws = mockListDraws;

    await type('po');
    expect(hint()).toBeOnTheScreen();
    expect(screen.getByTestId('search-suggestions')).toBeOnTheScreen();
    await type('potat');

    expect(hint()).toBeOnTheScreen();
    expect(noMatch('potat')).not.toBeOnTheScreen();
    expect(mockListDraws).toBe(draws);
    expect(loads()).toEqual([]);
    expect(announce.mock.calls.map(([spoken]) => spoken)).not.toContain(HINT);
  });

  it('says it for a GRN number too', async () => {
    await open();

    await type('A0301');

    expect(hint()).toBeOnTheScreen();
    expect(screen.queryByTestId('search-suggestions')).not.toBeOnTheScreen();
  });

  it('says it in Gujarati', async () => {
    setLanguage('gu');
    await open();

    await type('gur');

    expect(screen.getByText('આવક પાવતી શોધવા કીબોર્ડ પર "શોધો" દબાવો.')).toBeOnTheScreen();
  });

  it('covers the list area with an opaque, empty area, the hint at its top left', async () => {
    await open();

    await type('gur');

    const area = StyleSheet.flatten(cover()!.props.style);
    expect(area).toMatchObject({ position: 'absolute', left: 0, right: 0, bottom: 0, top: 0 });
    expect(area.backgroundColor).toMatch(/^#[0-9a-f]{6}$/i);
    expect(area.opacity).toBeUndefined();
    expect(StyleSheet.flatten(screen.getByText(HINT).props.style)).toMatchObject({
      fontSize: typography.subhead.fontSize, paddingHorizontal: layout.marginCompact, paddingTop: space.lg,
    });
  });

  // Check 16.
  it.each([
    ['deleting', () => fireEvent.changeText(box(), '')],
    ['the clear button', () => press(t('common.clearSearch'))],
  ])('brings the same rows back at once by %s, with no load and no scroll', async (_how, empty) => {
    await open();
    mockScrollTo.mockClear();
    const mounts = mockListMounts;
    await type('gu');

    await empty();

    expect(cover()).not.toBeOnTheScreen();
    expect(reachableRow()).toBeOnTheScreen();
    expect(mockListMounts).toBe(mounts);
    expect(mockScrollTo).not.toHaveBeenCalled();
    expect(loads()).toEqual([]);
  });

  it('brings them back when the text is again the one they answer', async () => {
    await open();
    await type('gur');
    await submit();

    await type('gurx');
    expect(cover()).toBeOnTheScreen();
    await type('gur ');

    expect(cover()).not.toBeOnTheScreen();
    expect(reachableRow()).toBeOnTheScreen();
  });

  it('brings them back when one letter is left as the keyboard is put away', async () => {
    await open();
    await type('g');

    await putKeyboardAway();

    expect(cover()).not.toBeOnTheScreen();
    expect(reachableRow()).toBeOnTheScreen();
    expect(screen.getByText(t('filters.search.minLength'))).toBeOnTheScreen();
    expect(loads()).toEqual([]);
  });

  it('enters the search on a tap on the empty area', async () => {
    await open();
    await type('gur');

    await fireEvent.press(cover()!);
    await wait();

    expect(loads()).toEqual([{ search: 'gur', items: undefined }]);
  });

  it('only closes the dropdown on the first tap outside it', async () => {
    await open();
    await type('potat');

    await fireEvent.press(screen.getByTestId('search-suggestions-outside', { includeHiddenElements: true }));
    await wait();

    expect(screen.queryByTestId('search-suggestions')).not.toBeOnTheScreen();
    expect(cover()).toBeOnTheScreen();
    expect(loads()).toEqual([]);
  });
});

// Design 2.3 points 3 to 5, check 15.
describe('the cleared area while the answer loads', () => {
  const enter = async () => {
    await fireEvent(box(), 'submitEditing');
    await wait(0);
  };

  it('stays empty with the loading line and no hint, shows placeholder rows only after 1 second, then the rows', async () => {
    await open();
    await type('gur');
    const answer = holdNextLoad();

    await enter();
    expect(cover()).toBeOnTheScreen();
    expect(hint()).not.toBeOnTheScreen();
    expect(loadingLine()).toBeOnTheScreen();
    await wait(999);
    expect(placeholders()).toHaveLength(0);
    await wait(1);
    expect(placeholders().length).toBeGreaterThan(0);
    expect(reachableRow()).not.toBeOnTheScreen();

    await answer();
    expect(cover()).not.toBeOnTheScreen();
    expect(reachableRow()).toBeOnTheScreen();
    expect(loadingLine()).not.toBeOnTheScreen();
  });

  it('counts the second anew for the next search', async () => {
    await open();
    await type('gur');
    const first = holdNextLoad();
    await enter();
    await wait(1000);
    await first();
    await type('guru');
    holdNextLoad();

    await enter();
    await wait(999);

    expect(placeholders()).toHaveLength(0);
  });

  it('shows no "no match" and no old row while close names are looked up, then the names', async () => {
    let answerNames!: () => void;
    mockRpc.mockImplementation((_fn: string, args: { p_mode: string }) =>
      args.p_mode === 'suggest'
        ? Promise.resolve({ data: { names: [] }, error: null })
        : new Promise(resolve => {
          answerNames = () => resolve(SEVERAL);
        }));
    await open();
    await type('potatos');

    await submit();
    expect(cover()).toBeOnTheScreen();
    expect(noMatch('potatos')).not.toBeOnTheScreen();
    expect(reachableRow()).not.toBeOnTheScreen();

    await act(async () => answerNames());
    await wait();
    expect(cover()).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Fictional Peas/ })).toBeOnTheScreen();
  });

  it('gives way to the error state when the search fails', async () => {
    await open();
    await type('gur');
    jest.mocked(getGRNListPage).mockResolvedValueOnce({ success: false, message: 'refused' } as never);

    await submit();

    expect(cover()).not.toBeOnTheScreen();
    expect(screen.getByText(t('lists.grn.loadFailedTitle'))).toBeOnTheScreen();
  });

  it('stays, after a search, until the whole list is there when the field is emptied', async () => {
    await open();
    await type('gur');
    await submit();
    const answer = holdNextLoad();

    await type('');
    expect(cover()).toBeOnTheScreen();
    expect(hint()).not.toBeOnTheScreen();
    expect(reachableRow()).not.toBeOnTheScreen();

    await answer();
    expect(cover()).not.toBeOnTheScreen();
    expect(reachableRow()).toBeOnTheScreen();
  });

  it('stays, with no hint, while a tapped name loads', async () => {
    await open();
    await type('potat');
    const answer = holdNextLoad();

    await press(/^Fictional Potatoes/);
    expect(cover()).toBeOnTheScreen();
    expect(hint()).not.toBeOnTheScreen();
    expect(reachableRow()).not.toBeOnTheScreen();

    await answer();
    expect(cover()).not.toBeOnTheScreen();
    expect(reachableRow()).toBeOnTheScreen();
  });
});

// Design 2.3 point 7, check 16.
describe('a filter or sort changed, a refresh, more rows', () => {
  const GREY = 0.6;

  it('greys the old rows, not cleared, while a filter changed with an empty field loads', async () => {
    await open();
    const answer = holdNextLoad();

    await filterBy(ONE_ITEM);
    expect(shade()).toBe(GREY);
    expect(cover()).not.toBeOnTheScreen();
    expect(reachableRow()).toBeOnTheScreen();

    await answer();
    expect(shade()).toBe(1);
  });

  it('clears the rows while a filter changed with a text in the field loads', async () => {
    await open();
    await type('gur');
    await submit();
    const answer = holdNextLoad();

    await filterBy({ search: 'gur', ...ONE_ITEM });
    expect(cover()).toBeOnTheScreen();
    expect(hint()).not.toBeOnTheScreen();
    expect(reachableRow()).not.toBeOnTheScreen();

    await answer();
    expect(cover()).not.toBeOnTheScreen();
    expect(reachableRow()).toBeOnTheScreen();
  });

  // The field is empty here: a name tapped earlier must not turn a later filter change into a search.
  it('greys, not clears, a filter changed with an empty field after a name was tapped and taken off again', async () => {
    await open();
    await type('potat');
    await press(/^Fictional Potatoes/);
    await filterBy({});
    await wait();
    expect(box()).toHaveDisplayValue('');
    holdNextLoad();

    await filterBy({ stock: 'in_stock' });

    expect(cover()).not.toBeOnTheScreen();
    expect(shade()).toBe(GREY);
  });

  it('greys, not clears, after a tapped name was taken off again before its rows came', async () => {
    await open();
    await type('potat');
    holdNextLoad();
    await press(/^Fictional Potatoes/);
    expect(cover()).toBeOnTheScreen();
    await filterBy({});
    await wait();
    expect(cover()).not.toBeOnTheScreen();
    holdNextLoad();

    await filterBy({ stock: 'in_stock' });

    expect(cover()).not.toBeOnTheScreen();
    expect(shade()).toBe(GREY);
  });

  it('changes nothing on screen for a pull to refresh, also one that fails', async () => {
    await open();
    const answer = holdNextLoad();

    await act(async () => {
      rows().props.refreshControl.props.onRefresh();
    });
    expect(shade()).toBe(1);
    expect(cover()).not.toBeOnTheScreen();

    await answer({ success: false, message: 'refused' } as never);
    expect(screen.getByTestId('grn-stale-strip')).toBeOnTheScreen();
    expect(shade()).toBe(1);
    expect(cover()).not.toBeOnTheScreen();
  });

  it('changes nothing on screen while more rows load at the bottom', async () => {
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
    expect(cover()).not.toBeOnTheScreen();
  });
});

// WH-662, design 2.5 point 1: the rows of another customer or item show once the list has placed them.
describe('the rows of a chosen name, held until they are in place', () => {
  const GREY = 0.6;
  /** The list's own limit on the wait. */
  const LIMIT = 100;
  const ONE_CUSTOMER = { customers: [{ id: 'c1', label: 'Fictional Traders' }] };
  const TWO_CUSTOMERS = { customers: [{ id: 'c1', label: 'Fictional Traders' }, { id: 'c2', label: 'Fictional Stores' }] };
  /** The rows in either view: a card, or a GRN's lines in the one-line view of a chosen name. */
  const anyRow = (id = 'g-1') => screen.queryByTestId(new RegExp(`^grn-(card|item-lines)-${id}$`));

  /** As `holdNextLoad`, but no time passes after the answer. */
  const holdAnswer = () => {
    let resolve!: (value: never) => void;
    jest.mocked(getGRNListPage).mockImplementationOnce(() => new Promise(done => {
      resolve = done;
    }));
    return async (value: never = page([row])) => {
      await act(async () => resolve(value));
    };
  };
  /** FlashList's report that the rows are in place. */
  const listPlacesRows = () => act(async () => {
    rows().props.onCommitLayoutEffect();
  });
  const chooseByTap = async () => {
    await open();
    await type('potat');
    const answer = holdAnswer();
    await press(/^Fictional Potatoes/);
    return answer;
  };
  const chooseByFilter = async (values: Record<string, unknown> = ONE_ITEM) => {
    await open();
    const answer = holdAnswer();
    await filterBy(values);
    return answer;
  };

  it('keeps them covered after the answer to a tapped name, and shows them when the list has placed them', async () => {
    const answer = await chooseByTap();

    await answer();
    expect(cover()).toBeOnTheScreen();
    expect(anyRow()).not.toBeOnTheScreen();
    expect(hint()).not.toBeOnTheScreen();

    await listPlacesRows();
    expect(cover()).not.toBeOnTheScreen();
    expect(anyRow()).toBeOnTheScreen();
  });

  it('waits no longer than 100 ms for a list that does not report its rows placed', async () => {
    const answer = await chooseByTap();
    await answer();

    await wait(LIMIT - 1);
    expect(cover()).toBeOnTheScreen();
    await wait(1);

    expect(cover()).not.toBeOnTheScreen();
    expect(anyRow()).toBeOnTheScreen();
  });

  it.each([
    ['one customer', ONE_CUSTOMER],
    ['two customers', TWO_CUSTOMERS],
    ['an item', ONE_ITEM],
  ])('keeps the rows greyed for %s chosen in its filter until they are placed', async (_what, values) => {
    const answer = await chooseByFilter(values);

    await answer();
    expect(shade()).toBe(GREY);
    expect(cover()).not.toBeOnTheScreen();

    await listPlacesRows();
    expect(shade()).toBe(1);
    expect(anyRow()).toBeOnTheScreen();
  });

  it('holds them the same way when the filter is taken off again, back to cards', async () => {
    const answer = await chooseByFilter(ONE_CUSTOMER);
    await answer();
    await listPlacesRows();
    const back = holdAnswer();

    await filterBy({});
    await back();
    expect(shade()).toBe(GREY);
    await wait(LIMIT);

    expect(shade()).toBe(1);
    expect(screen.getByTestId('grn-card-g-1')).toBeOnTheScreen();
  });

  // With motion on, the old greying faded away over the new rows.
  it('shows the placed rows at once, without a fade', async () => {
    mockReduceMotion = false;
    // Under jest a fade ends at once, so the animation engine is watched for one being started.
    const fades = jest.spyOn(Animated, 'timing');
    // Only the rows' own fade: the placeholder shimmer runs on the same engine, over a longer time.
    const fadesTo = (opacity: number) => fades.mock.calls.filter(([, config]) => config.toValue === opacity && config.duration === motion.fast);
    const answer = await chooseByFilter();
    // The rows do fade to grey when the name is chosen.
    expect(fadesTo(GREY)).toHaveLength(1);
    await answer();

    await listPlacesRows();

    expect(fadesTo(1)).toHaveLength(0);
    expect(shade()).toBe(1);
  });

  it('does not hold the rows for a filter that chooses no other name', async () => {
    const chosen = await chooseByFilter();
    await chosen();
    await listPlacesRows();
    const answer = holdAnswer();

    await filterBy({ ...ONE_ITEM, stock: 'in_stock' });
    expect(shade()).toBe(GREY);
    await answer();

    expect(shade()).toBe(1);
    expect(cover()).not.toBeOnTheScreen();
  });

  it('does not hold the first rows of the list', async () => {
    await render(<GRNListFiori />);
    await wait(0);
    await showClosedGrnCards();

    expect(cover()).not.toBeOnTheScreen();
    expect(reachableRow()).toBeOnTheScreen();
    expect(shade()).toBe(1);
  });

  it.each([
    ['a name with no GRNs', page([]), () => screen.queryByTestId('list-rows-cover')],
    ['an error', { success: false, message: 'refused' } as never, () => screen.queryByTestId('list-rows-cover')],
  ])('leaves no cover, at once, for %s', async (_what, value, held) => {
    const answer = await chooseByTap();

    await answer(value);

    expect(held()).not.toBeOnTheScreen();
  });

  it('keeps the placeholder rows of a slow answer until the rows are placed', async () => {
    const answer = await chooseByTap();
    await wait(1000);
    expect(placeholders().length).toBeGreaterThan(0);

    await answer();
    expect(placeholders().length).toBeGreaterThan(0);
    await wait(LIMIT);

    expect(cover()).not.toBeOnTheScreen();
    expect(anyRow()).toBeOnTheScreen();
  });

  it('does not show a first name\'s rows when a second is chosen before the first has answered', async () => {
    const numbered = (id: string) => ({ ...(row as object), id, grn_id: id, grn_item_id: `${id}-i` });
    const first = await chooseByTap();
    const second = holdAnswer();
    await filterBy(ONE_CUSTOMER);

    await first(page([numbered('g-stale')]));
    await wait(LIMIT);
    expect(cover()).toBeOnTheScreen();
    expect(screen.queryByTestId(/g-stale$/, { includeHiddenElements: true })).not.toBeOnTheScreen();

    await second(page([numbered('g-2')]));
    expect(cover()).toBeOnTheScreen();
    await listPlacesRows();
    expect(cover()).not.toBeOnTheScreen();
    expect(anyRow('g-2')).toBeOnTheScreen();
    expect(anyRow('g-1')).not.toBeOnTheScreen();
  });

  it('counts the 100 ms anew for a second name chosen before the first one\'s rows are placed', async () => {
    const first = await chooseByFilter();
    await first();
    await wait(LIMIT / 2);
    const second = holdAnswer();
    await filterBy(ONE_CUSTOMER);
    await second();

    // Past the first name's limit, inside the second's.
    await wait(LIMIT - 1);
    expect(shade()).toBe(GREY);
    await wait(1);

    expect(shade()).toBe(1);
  });

  // The list area ends at the keyboard's top; it takes the room back before the rows are seen.
  it('takes the keyboard\'s room back as the keyboard starts to go', async () => {
    const handlers: Record<string, ((event?: unknown) => void)[]> = {};
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: (event?: unknown) => void) => {
      (handlers[name] ??= []).push(handler);
      return { remove: jest.fn() };
    }) as never);
    const send = (name: string, event?: unknown) => act(async () => handlers[name]?.forEach(handler => handler(event)));
    const room = () => {
      for (let node = rows().parent; node; node = node.parent) {
        const { marginBottom } = StyleSheet.flatten(node.props.style) ?? {};
        if (marginBottom !== undefined) return marginBottom;
      }
      return undefined;
    };
    await open();
    // The area's stand-in place ends at 600, the keyboard's top is at 400.
    await send('keyboardDidShow', { endCoordinates: { screenY: 400, height: 300 } });
    expect(room()).toBe(200);

    await send('keyboardWillHide');

    expect(room()).toBe(0);
  });
});

// WH-663, design 2.6: a tapped name is added to the ones already chosen.
describe('a tapped name added to the ones already chosen', () => {
  const customer = (id: string, name: string, word: string) => ({ kind: 'customer', id, name, detail: null, replaces: [word], tier: 'all_words' });
  const HARI = customer('c-hari', 'Fictional Hari Traders', 'hari');
  const MILLS = customer('c-mills', 'Fictional Mills', 'mills');
  const ORCHARD = customer('c-orchard', 'Fictional Orchard', 'orchard');
  const PEAS = { kind: 'item', id: 'item-peas', name: 'Fictional Peas', detail: 'Bag', replaces: ['peas'], tier: 'all_words' };
  const BEANS = { kind: 'item', id: 'item-beans', name: 'Fictional Beans', detail: 'Bag', replaces: ['beans'], tier: 'all_words' };
  /** The server's names for a text: those whose typed word it holds. */
  const offer = (similar: object[] = []) =>
    mockRpc.mockImplementation(async (_fn: string, args: { p_mode: string; p_search: string }) => {
      if (args.p_mode === 'suggest') {
        return { data: { names: [HARI, MILLS, ORCHARD, PEAS, BEANS].filter(name => args.p_search.includes(name.replaces[0])) }, error: null };
      }
      return { data: { outcome: 'several', typed: args.p_search, names: similar }, error: null };
    });
  type Asked = { p_filters?: { search?: string; customer_ids?: string[]; item_ids?: string[]; stock_status?: string }; p_sort_by?: string; p_sort_order?: string };
  const asked = () => jest.mocked(getGRNListPage).mock.calls.map(([params]) => params as Asked);
  const chosen = () => asked().map(({ p_filters }) => ({ search: p_filters?.search, customers: p_filters?.customer_ids, items: p_filters?.item_ids }));
  const held = () => mockStore.getState().listFilters.lists['grn-list']?.values as Record<string, { id: string }[] | undefined>;
  const heldIds = (key: 'customers' | 'items') => held()[key]?.map(option => option.id);
  /** Types a word and taps the name the dropdown offers for it. */
  const add = async (word: string, name: string) => {
    await type(word);
    await userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      .press(within(screen.getByTestId('search-suggestions')).getByRole('button', { name: new RegExp(`^${name}`) }));
    await wait();
  };
  const suggestArgs = () => mockRpc.mock.calls.filter(([, args]) => args.p_mode === 'suggest').at(-1)![1];

  beforeEach(() => offer());

  it('adds a second and a third customer after the first, one load for each tap', async () => {
    await open();

    await add('hari', HARI.name);
    await add('mills', MILLS.name);
    await add('orchard', ORCHARD.name);

    expect(chosen()).toEqual([
      { search: undefined, customers: ['c-hari'], items: undefined },
      { search: undefined, customers: ['c-hari', 'c-mills'], items: undefined },
      { search: undefined, customers: ['c-hari', 'c-mills', 'c-orchard'], items: undefined },
    ]);
    expect(heldIds('customers')).toEqual(['c-hari', 'c-mills', 'c-orchard']);
    expect(box()).toHaveDisplayValue('');
  });

  it('adds a second and a third item the same way, and a customer beside them', async () => {
    await open();

    await add('peas', PEAS.name);
    await add('beans', BEANS.name);
    await add('mills', MILLS.name);

    expect(chosen()).toEqual([
      { search: undefined, customers: undefined, items: ['item-peas'] },
      { search: undefined, customers: undefined, items: ['item-peas', 'item-beans'] },
      { search: undefined, customers: ['c-mills'], items: ['item-peas', 'item-beans'] },
    ]);
  });

  it('asks the server to leave out every name already chosen', async () => {
    await open();
    await add('hari', HARI.name);
    await add('mills', MILLS.name);
    await add('peas', PEAS.name);

    await type('orchard');

    expect(suggestArgs()).toMatchObject({ p_exclude_customer_ids: ['c-hari', 'c-mills'], p_exclude_item_ids: ['item-peas'] });
  });

  it('keeps the other words, the other filters and the sort', async () => {
    await open();
    await filterBy({ stock: 'in_stock' });
    await act(async () => {
      mockStore.dispatch(applyListFilters({ key: 'grn-list', values: { stock: 'in_stock' }, sort: { field: 'gr_no', order: 'asc' } }));
    });
    await wait();
    await add('hari', HARI.name);
    forgetLoads();

    await add('gur mills', MILLS.name);

    expect(chosen()).toEqual([{ search: 'gur', customers: ['c-hari', 'c-mills'], items: undefined }]);
    expect(asked()[0]).toMatchObject({ p_filters: { stock_status: 'in_stock' }, p_sort_order: 'asc' });
    expect(box()).toHaveDisplayValue('gur');
  });

  it('keeps the rows covered for a second name until the list has placed them', async () => {
    await open();
    await add('hari', HARI.name);
    let resolve!: (value: never) => void;
    jest.mocked(getGRNListPage).mockImplementationOnce(() => new Promise(done => {
      resolve = done;
    }));

    await add('mills', MILLS.name);
    expect(cover()).toBeOnTheScreen();
    // The answer, with no time passing for the list's own limit on the wait.
    await act(async () => resolve(page([row])));
    expect(cover()).toBeOnTheScreen();

    await act(async () => {
      rows().props.onCommitLayoutEffect();
    });
    expect(cover()).not.toBeOnTheScreen();
  });

  it('adds a name from "Similar names" to the customer already chosen, and does not offer that one', async () => {
    offer([{ ...HARI, replaces: ['potatos'] }, { ...MILLS, replaces: ['potatos'] }]);
    await open();
    await filterBy({ customers: [{ id: 'c-hari', label: HARI.name }] });
    await wait();
    await type('potatos');
    await submit();
    expect(screen.getByRole('button', { name: /^Fictional Mills/ })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Fictional Hari Traders, / })).not.toBeOnTheScreen();
    forgetLoads();

    await press(/^Fictional Mills/);

    expect(chosen()).toEqual([{ search: undefined, customers: ['c-hari', 'c-mills'], items: undefined }]);
  });

  it('does not offer a chosen item under "Similar names"', async () => {
    offer([POTATOES_SIMILAR, PEAS_SIMILAR]);
    await open();
    await filterBy(ONE_ITEM);
    await wait();
    await type('potatos');

    await submit();

    expect(screen.getByRole('button', { name: /^Fictional Peas/ })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Fictional Potatoes/ })).not.toBeOnTheScreen();
  });

  it('says "no match" when every close name is already chosen', async () => {
    offer([{ ...HARI, replaces: ['potatos'] }]);
    await open();
    await filterBy({ customers: [{ id: 'c-hari', label: HARI.name }] });
    await wait();
    await type('potatos');

    await submit();

    expect(noMatch('potatos')).toBeOnTheScreen();
    expect(screen.queryByText(t('customers.search.similar'))).not.toBeOnTheScreen();
  });

  describe('one pill for each chosen name (design 2.6 point 4)', () => {
    const LONG = 'Fictional Shree Sardar Vegetable and Potato Commission Agency of the Northern Market';
    const NAMES = [
      { id: 'c-hari', label: HARI.name },
      { id: 'c-long', label: LONG },
      { id: 'c-orchard', label: ORCHARD.name },
    ];
    const ITEMS = [{ id: 'item-peas', label: PEAS.name }, { id: 'item-beans', label: BEANS.name }];
    const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    /** The pills and their ×, as a screen reader meets them, in drawing order. */
    const pills = () => screen
      .queryAllByRole('button', { name: /^(Customer|Item|Remove filter|Numbers)\b/ })
      .map(node => node.props.accessibilityLabel as string);
    const customerPill = (name: string) => [`Customer: ${name}. Change`, `Remove filter Customer ${name}`];
    const itemPill = (name: string) => [`Item: ${name}. Change`, `Remove filter Item ${name}`];
    const choose = async (values: Record<string, unknown>) => {
      await open();
      await filterBy(values);
      await wait();
      forgetLoads();
    };

    it('draws them customers first, then items, each in the order chosen, and counts each on the filter button', async () => {
      await open();
      await add('peas', PEAS.name);
      await add('mills', MILLS.name);
      await add('beans', BEANS.name);
      await add('hari', HARI.name);
      await add('orchard', ORCHARD.name);

      expect(pills()).toEqual([
        ...customerPill(MILLS.name), ...customerPill(HARI.name), ...customerPill(ORCHARD.name),
        // An item's name carries its packing word, as the Item filter shows it.
        ...itemPill(`${PEAS.name} · Bag`), ...itemPill(`${BEANS.name} · Bag`),
      ]);
      expect(screen.getByRole('button', { name: 'Show filters, 5 applied' })).toBeOnTheScreen();
    });

    it('reads a long and a short name alone on its pill, with no "+1"', async () => {
      await choose({ customers: [NAMES[1], NAMES[0]] });

      expect(within(screen.getByRole('button', { name: `Customer: ${LONG}. Change` })).getByText(LONG)).toBeOnTheScreen();
      expect(within(screen.getByRole('button', { name: `Customer: ${HARI.name}. Change` })).getByText(HARI.name)).toBeOnTheScreen();
      expect(screen.queryByText(/\+\d/)).not.toBeOnTheScreen();
    });

    it.each([
      ['first', 0, ['c-long', 'c-orchard'], LONG],
      ['middle', 1, ['c-hari', 'c-orchard'], ORCHARD.name],
      ['last', 2, ['c-hari', 'c-long'], 'item'],
    ])('takes out only the %s customer by its ×, in one load, and moves the focus to the next pill', async (_where, at, left, focused) => {
      const send = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined);
      await choose({ customers: NAMES, items: [ITEMS[0]] });
      send.mockClear();

      await press(`Remove filter Customer ${NAMES[at].label}`);

      expect(chosen()).toEqual([{ search: undefined, customers: left, items: ['item-peas'] }]);
      expect(pills()).toEqual([...NAMES.filter(name => left.includes(name.id)).flatMap(name => customerPill(name.label)), ...itemPill(PEAS.name)]);
      expect(screen.getByRole('button', { name: 'Show filters, 3 applied' })).toBeOnTheScreen();
      expect(send.mock.calls.map(([node, event]) => [(node as unknown as { props: { accessibilityLabel: string } }).props.accessibilityLabel, event]))
        .toEqual([[focused === 'item' ? `Item: ${PEAS.name}. Change` : `Customer: ${focused}. Change`, 'focus']]);
    });

    it('moves the focus to the pill before when the last pill of the row is taken out, and to the range read from the search when that follows', async () => {
      const send = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined);
      const focused = () => send.mock.calls.map(([node]) => (node as unknown as { props: { accessibilityLabel: string } }).props.accessibilityLabel);
      await choose({ items: ITEMS });
      send.mockClear();

      await press(`Remove filter Item ${BEANS.name}`);
      expect(focused()).toEqual([`Item: ${PEAS.name}. Change`]);
      expect(chosen()).toEqual([{ search: undefined, customers: undefined, items: ['item-peas'] }]);

      await filterBy({ items: [ITEMS[0]], search: 'A0010 to A0012' });
      await wait();
      send.mockClear();
      await press(`Remove filter Item ${PEAS.name}`);
      expect(focused()).toEqual(['Numbers A0010 to A0012, read from your search. Search for these words as text instead']);
    });

    it('takes every name out with "Clear all"', async () => {
      await choose({ customers: NAMES, items: ITEMS });
      await press('Show filters, 5 applied');

      await press('Clear all filters and the search');

      expect(chosen()).toEqual([{ search: undefined, customers: undefined, items: undefined }]);
      expect(pills()).toEqual([]);
      expect(screen.getByRole('button', { name: 'Hide filters' })).toBeOnTheScreen();
    });

    it('speaks each pill and its × in Gujarati, with the number in Gujarati digits', async () => {
      setLanguage('gu');
      await render(<GRNListFiori />);
      await filterBy({ customers: [NAMES[0]], items: [ITEMS[0]] });
      await wait();

      for (const name of [
        `વેપારી: ${HARI.name}. બદલો`,
        `વેપારી: ${HARI.name} ફિલ્ટર કાઢી નાખો`,
        `આઇટમ: ${PEAS.name}. બદલો`,
        `આઇટમ: ${PEAS.name} ફિલ્ટર કાઢી નાખો`,
        'ફિલ્ટર બતાવો, ૨ લાગુ',
      ]) {
        expect(screen.getByRole('button', { name })).toBeOnTheScreen();
      }
    });

    describe('where the row of pills is scrolled', () => {
      const WIDTH = 300;
      let scrollTo: jest.SpyInstance;
      beforeEach(() => {
        scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: (to: { x: number }) => void }, 'scrollTo');
      });
      const pill = (name: string) => screen.getByRole('button', { name: new RegExp(`^(Customer|Item): ${name}( · Bag)?\\. Change$`) });
      const row = (name: string) => {
        let node = pill(name).parent!;
        while ((node.type as unknown) !== 'RCTScrollView') node = node.parent!;
        return node;
      };
      /** The phone lays out a pill, then (for a new row) the row itself. */
      const layPill = (name: string, x: number, width: number) => {
        // The pill's own frame in the row: the pill and its × together.
        let frame = pill(name).parent!;
        while (!frame.props.onLayout) frame = frame.parent!;
        return fireEvent(frame, 'layout', { nativeEvent: { layout: { x, y: 0, width, height: 44 } } });
      };
      const layRow = (name: string) => fireEvent(row(name), 'layout', { nativeEvent: { layout: { width: WIDTH } } });
      const lastX = () => scrollTo.mock.calls.at(-1)?.[0].x;

      it('brings the pill of each added name into view, whole when it fits', async () => {
        await open();
        await add('hari', HARI.name);
        scrollTo.mockClear();
        await layPill(HARI.name, 250, 150);
        await layRow(HARI.name);
        expect(lastX()).toBe(250 + 150 + space.xl - WIDTH);

        await add('peas', PEAS.name);
        scrollTo.mockClear();
        await layPill(PEAS.name, 600, 120);
        expect(scrollTo.mock.calls).toEqual([[{ x: 600 + 120 + space.xl - WIDTH, animated: false }]]);

        // Wider than the row: shown from its start.
        await add('mills', MILLS.name);
        await layPill(MILLS.name, 700, 400);
        expect(lastX()).toBe(700 - space.xl);
      });

      it('leaves the row where it is after a ×, and goes back to the start for another filter as before', async () => {
        await choose({ customers: NAMES, items: [ITEMS[0]] });
        await layPill(ORCHARD.name, 500, 100);
        await layRow(ORCHARD.name);
        await fireEvent(row(ORCHARD.name), 'contentSizeChange', 800, 48);
        await fireEvent.scroll(row(ORCHARD.name), { nativeEvent: { contentOffset: { x: 200, y: 0 } } });
        scrollTo.mockClear();

        await press(`Remove filter Customer ${HARI.name}`);
        expect(scrollTo).not.toHaveBeenCalled();
        // The only item: its filter goes with it, and the row still stays.
        await press(`Remove filter Item ${PEAS.name}`);
        expect(scrollTo).not.toHaveBeenCalled();

        await filterBy({ customers: NAMES.slice(1), stock: 'in_stock' });
        await wait();
        expect(scrollTo.mock.calls).toEqual([[{ x: 0, animated: false }]]);
      });

      it('pulls the row back to its new end when a × leaves it scrolled past it', async () => {
        await choose({ customers: NAMES });
        await layRow(ORCHARD.name);
        await fireEvent.scroll(row(ORCHARD.name), { nativeEvent: { contentOffset: { x: 400, y: 0 } } });
        await press(`Remove filter Customer ${ORCHARD.name}`);
        scrollTo.mockClear();

        await fireEvent(row(HARI.name), 'contentSizeChange', 520, 48);

        expect(scrollTo.mock.calls).toEqual([[{ x: 520 - WIDTH, animated: false }]]);
      });
    });
  });

  it('adds the same way for a customer account with several customers', async () => {
    mockAccess.isCustomerAccount = true;
    mockAccess.assignedCustomerIds = ['c-hari', 'c-mills', 'c-orchard'];
    mockPermissions.isCustomer = true;
    try {
      await render(<GRNListFiori />);
      await wait();
      forgetLoads();

      await add('hari', HARI.name);
      await add('mills', MILLS.name);

      expect(heldIds('customers')).toEqual(['c-hari', 'c-mills']);
      expect(jest.mocked(getGRNListPage).mock.calls.map(([params]) => (params as Asked).p_filters?.customer_ids))
        .toEqual([['c-hari'], ['c-hari', 'c-mills']]);
    } finally {
      mockAccess.isCustomerAccount = false;
      mockAccess.assignedCustomerIds = [];
      mockPermissions.isCustomer = false;
    }
  });
});
