import React from 'react';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { Keyboard, StyleSheet, TextInput } from 'react-native';
import { radius, touchTarget } from '@/theme/tokens';
import { ListSearchField, SEARCH_DEBOUNCE_MS, forgetRecentSearches, rememberSearch } from '../components/ListSearchField';
import { TextEditor, TextRangeEditor } from '../components/editors/RangeEditors';
import { useSearchSuggestionsChannel, type SearchSuggestionsChannel } from '../components/SmartSearchNames';
import { t } from '@/i18n';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');

type Json = NonNullable<ReturnType<typeof screen.toJSON>>;
type JsonNode = Extract<Json, { type: string }>;

/** The first node under `node` (itself included) that satisfies `test`. No query reaches a View by its style. */
function findJson(node: Json | string | null | undefined, test: (found: JsonNode) => boolean): JsonNode | undefined {
  if (!node || typeof node === 'string') return undefined;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findJson(child, test);
      if (hit) return hit;
    }
    return undefined;
  }
  if (test(node)) return node;
  for (const child of node.children ?? []) {
    const hit = findJson(child, test);
    if (hit) return hit;
  }
  return undefined;
}

describe('ListSearchField', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const setup = () => userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
  const searchBox = () => screen.getByPlaceholderText('Search');

  /** Replaces the text of the box with `text`, then waits out the debounce. */
  const type = async (user: ReturnType<typeof setup>, text: string) => {
    await user.clear(searchBox());
    await user.paste(searchBox(), text);
    await act(() => {
      jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS + 10);
    });
  };

  // M4-18: one letter stays in the field but is not searched for.
  it('says that one letter is not searched for', async () => {
    const user = setup();
    const onSearch = jest.fn();
    await render(<ListSearchField listKey="grn-list" value="" onSearch={onSearch} placeholder="Search" />);
    expect(screen.queryByText(t('filters.search.minLength'))).toBeNull();

    await type(user, 'B');
    expect(onSearch).not.toHaveBeenCalled();
    expect(screen.getByText(t('filters.search.minLength'))).toBeOnTheScreen();

    await type(user, 'B9');
    expect(onSearch).toHaveBeenCalledWith('B9');
    expect(screen.queryByText(t('filters.search.minLength'))).toBeNull();
  });

  // X1-8: the server reads the first eight words of a search and drops the rest.
  it('says that words after the eighth are not searched for', async () => {
    const user = setup();
    const onSearch = jest.fn();
    await render(<ListSearchField listKey="grn-list" value="" onSearch={onSearch} placeholder="Search" />);

    await type(user, 'one two three four five six seven eight');
    expect(screen.queryByText(t('filters.search.tooManyWords'))).toBeNull();

    await type(user, 'one two three four five six seven eight nine');
    expect(screen.getByText(t('filters.search.tooManyWords'))).toBeOnTheScreen();
    expect(t('filters.search.tooManyWords')).toBe('Only the first eight words are searched.');
  });

  // M4-10: the server reads at most 120 characters of a search.
  it('takes no more text than the server reads', async () => {
    await render(<ListSearchField listKey="grn-list" value="" onSearch={jest.fn()} placeholder="Search" />);
    expect(searchBox()).toHaveProp('maxLength', 120);
  });

  // The clear button empties the field and the search, and puts the keyboard away.
  it('clears the text and the search and dismisses the keyboard once when the clear button is pressed', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
    try {
      const user = setup();
      const onSearch = jest.fn();
      await render(<ListSearchField listKey="clear-test" value="" onSearch={onSearch} placeholder="Search" />);
      await type(user, 'garlic');
      expect(searchBox()).toHaveDisplayValue('garlic');
      expect(onSearch).toHaveBeenLastCalledWith('garlic');
      expect(dismiss).not.toHaveBeenCalled();

      await user.press(screen.getByRole('button', { name: t('common.clearSearch') }));
      expect(dismiss).toHaveBeenCalledTimes(1);
      expect(searchBox()).toHaveDisplayValue('');
      expect(onSearch).toHaveBeenLastCalledWith('');
      // Nothing to clear any more: the button is gone.
      expect(screen.queryByRole('button', { name: t('common.clearSearch') })).toBeNull();
    } finally {
      dismiss.mockRestore();
    }
  });

  // §11.2: a recent search is a whole touch target, its 32 high pill drawn inside; no hitSlop.
  it('offers each recent search as a whole touch target, and searches it again', async () => {
    const user = setup();
    rememberSearch('recent-target-test', 'garlic');
    const onSearch = jest.fn();
    await render(<ListSearchField listKey="recent-target-test" value="" onSearch={onSearch} placeholder="Search" />);
    // A press does not focus a TextInput in the test renderer.
    await fireEvent(searchBox(), 'focus', {});
    const name = t('filters.search.searchAgain', { text: 'garlic' });
    const chip = screen.getByRole('button', { name });
    expect(StyleSheet.flatten(chip.props.style).minHeight).toBe(touchTarget);
    expect(chip.props.hitSlop).toBeUndefined();
    const chipJson = findJson(screen.toJSON(), node => node.props.accessibilityLabel === name);
    const pill = findJson(chipJson, node => node.type === 'View' && StyleSheet.flatten(node.props.style)?.borderRadius === radius.pill);
    expect(StyleSheet.flatten(pill!.props.style).minHeight).toBe(32);
    await user.press(chip);
    expect(onSearch).toHaveBeenCalledWith('garlic');
  });
});

describe('filter text boxes', () => {
  // M4-6: document numbers are stored in capitals.
  it('a document-number range box holds capitals and 0-9', async () => {
    const onChange = jest.fn();
    const user = userEvent.setup({ delay: 0 });
    await render(<TextRangeEditor label="GRN no." value={undefined} onChange={onChange} />);
    await user.paste(screen.getAllByPlaceholderText(t('common.any'))[0], 'a૦૦૧૦');
    expect(onChange).toHaveBeenCalledWith({ from: 'A0010', to: undefined });
  });

  // M4-8: ૦-૯ typed into Package or GRN number matched nothing.
  it('a text box holds 0-9 whatever digits were typed', async () => {
    const onChange = jest.fn();
    const user = userEvent.setup({ delay: 0 });
    await render(<TextEditor label="Package" value={undefined} onChange={onChange} />);
    await user.paste(screen.getByLabelText('Package'), 'red ૧૨');
    expect(onChange).toHaveBeenCalledWith('red 12');
  });
});

// WH-252: a list that wants to know when the search box is in use (focused, or holding text) is told, and lets the
// focus go when the keyboard is closed with the Back key.
describe('ListSearchField in use (WH-252)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  const box = () => screen.getByPlaceholderText('Search');

  it('says in use while it has the focus and not in use after it lets go with nothing typed', async () => {
    const onInUseChange = jest.fn();
    await render(<ListSearchField listKey="in-use-1" value="" onSearch={jest.fn()} placeholder="Search" onInUseChange={onInUseChange} />);
    expect(onInUseChange).toHaveBeenLastCalledWith(false);
    await fireEvent(box(), 'focus');
    expect(onInUseChange).toHaveBeenLastCalledWith(true);
    await fireEvent(box(), 'blur');
    expect(onInUseChange).toHaveBeenLastCalledWith(false);
  });

  it('stays in use after the focus goes while something is typed in it', async () => {
    const onInUseChange = jest.fn();
    await render(<ListSearchField listKey="in-use-2" value="" onSearch={jest.fn()} placeholder="Search" onInUseChange={onInUseChange} />);
    await fireEvent(box(), 'focus');
    await fireEvent.changeText(box(), 'garlic');
    await fireEvent(box(), 'blur');
    expect(onInUseChange).toHaveBeenLastCalledWith(true);
  });

  it('lets the focus go when the keyboard is closed, so "in use" ends there', async () => {
    const hide: Array<() => void> = [];
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: () => void) => {
      if (name === 'keyboardDidHide') hide.push(handler);
      return { remove: jest.fn() };
    }) as never);
    const blur = jest.spyOn(TextInput.prototype, 'blur').mockImplementation(() => undefined);
    jest.spyOn(TextInput.prototype, 'isFocused').mockReturnValue(true);
    await render(<ListSearchField listKey="in-use-3" value="" onSearch={jest.fn()} placeholder="Search" onInUseChange={jest.fn()} />);
    expect(hide).toHaveLength(1);
    await act(async () => { hide[0](); });
    expect(blur).toHaveBeenCalledTimes(1);
  });

  it('a field that is not asked about its use does not take the focus away when the keyboard closes', async () => {
    const listened: string[] = [];
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string) => {
      listened.push(name);
      return { remove: jest.fn() };
    }) as never);
    await render(<ListSearchField listKey="in-use-4" value="" onSearch={jest.fn()} placeholder="Search" />);
    expect(listened).not.toContain('keyboardDidHide');
  });
});

// WH-500: a screen that shows the recent searches itself uses onBlankChange; the field draws no chips of its own.
describe('ListSearchField blank state (WH-500)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    forgetRecentSearches();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  const box = () => screen.getByPlaceholderText('Search');

  it('reports blank initially and while focused, draws no recent row of its own, and flips on typing and clearing', async () => {
    rememberSearch('blank-test', 'garlic');
    const onBlankChange = jest.fn();
    await render(<ListSearchField listKey="blank-test" value="" onSearch={jest.fn()} placeholder="Search" onBlankChange={onBlankChange} />);
    expect(onBlankChange).toHaveBeenLastCalledWith(true);

    await fireEvent(box(), 'focus');
    expect(onBlankChange).toHaveBeenLastCalledWith(true);
    expect(screen.queryByRole('button', { name: t('filters.search.searchAgain', { text: 'garlic' }) })).not.toBeOnTheScreen();

    await fireEvent.changeText(box(), 'g');
    expect(onBlankChange).toHaveBeenLastCalledWith(false);

    await fireEvent.changeText(box(), '   ');
    expect(onBlankChange).toHaveBeenLastCalledWith(true);
  });

  it('lets the focus go when the keyboard is closed while onBlankChange is given', async () => {
    const hide: Array<() => void> = [];
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: () => void) => {
      if (name === 'keyboardDidHide') hide.push(handler);
      return { remove: jest.fn() };
    }) as never);
    const blur = jest.spyOn(TextInput.prototype, 'blur').mockImplementation(() => undefined);
    jest.spyOn(TextInput.prototype, 'isFocused').mockReturnValue(true);
    await render(<ListSearchField listKey="blank-blur" value="" onSearch={jest.fn()} placeholder="Search" onBlankChange={jest.fn()} />);
    expect(hide).toHaveLength(1);
    blur.mockClear();
    await act(async () => { hide[0](); });
    expect(blur).toHaveBeenCalledTimes(1);
  });
});

// WH-652, design smart-search-grn-list.md 2.2: a list that passes `searchOnEnter` (the GRN list) searches when the
// search is entered, not while typing. The fields above, without it, keep the 300 ms search.
describe('ListSearchField that searches on enter (WH-652)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    forgetRecentSearches();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  const box = () => screen.getByPlaceholderText('Search');
  const settle = () => act(() => {
    jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS * 4);
  });
  const mount = async (value = '') => {
    const onSearch = jest.fn();
    await render(<ListSearchField listKey="on-enter" value={value} onSearch={onSearch} placeholder="Search" searchOnEnter />);
    return onSearch;
  };
  const enter = async (text: string) => {
    await fireEvent(box(), 'focus');
    await fireEvent.changeText(box(), text);
  };

  // Every other list, report and Find goods: no `searchOnEnter`, so the pause alone searches.
  it('a field without it still searches 300 ms after the last letter, the keyboard still up', async () => {
    const onSearch = jest.fn();
    await render(<ListSearchField listKey="as-you-type" value="" onSearch={onSearch} placeholder="Search" />);
    await fireEvent(box(), 'focus');
    await fireEvent.changeText(box(), 'garlic');
    await act(() => {
      jest.advanceTimersByTime(299);
    });
    expect(onSearch).not.toHaveBeenCalled();
    await act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(onSearch.mock.calls).toEqual([['garlic']]);
  });

  it('searches nothing while letters are typed or changed', async () => {
    const onSearch = await mount();
    await enter('ga');
    await settle();
    await fireEvent.changeText(box(), 'garlic');
    await settle();
    await fireEvent.changeText(box(), 'garli');
    await settle();
    expect(box()).toHaveDisplayValue('garli');
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('searches once on the Search key, and not again when the keyboard is then put away', async () => {
    const onSearch = await mount();
    await enter('garlic');
    await fireEvent(box(), 'submitEditing');
    await fireEvent(box(), 'blur');
    await settle();
    expect(onSearch.mock.calls).toEqual([['garlic']]);
  });

  it('searches once when the keyboard is put away with text in the field', async () => {
    const onSearch = await mount();
    await enter('garlic ');
    await fireEvent(box(), 'blur');
    await fireEvent(box(), 'focus');
    await fireEvent(box(), 'blur');
    await settle();
    expect(onSearch.mock.calls).toEqual([['garlic']]);
  });

  it('searches once when a recent search is tapped', async () => {
    rememberSearch('on-enter', 'garlic');
    const onSearch = await mount();
    await fireEvent(box(), 'focus');
    await userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(
      screen.getByRole('button', { name: t('filters.search.searchAgain', { text: 'garlic' }) })
    );
    // On the tap itself, not only when the keyboard goes.
    expect(onSearch.mock.calls).toEqual([['garlic']]);
    await fireEvent(box(), 'blur');
    await settle();
    expect(onSearch.mock.calls).toEqual([['garlic']]);
    expect(box()).toHaveDisplayValue('garlic');
  });

  it('ends an earlier search at once when the text is deleted', async () => {
    const onSearch = await mount('garlic');
    await fireEvent(box(), 'focus');
    await fireEvent.changeText(box(), 'g');
    expect(onSearch).not.toHaveBeenCalled();
    await fireEvent.changeText(box(), '');
    // No timer has run: it is at once.
    expect(onSearch.mock.calls).toEqual([['']]);
    await fireEvent(box(), 'blur');
    await settle();
    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it('ends an earlier search at once when the clear button is pressed', async () => {
    jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
    const onSearch = await mount('garlic');
    await userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(screen.getByRole('button', { name: t('common.clearSearch') }));
    await fireEvent(box(), 'blur');
    await settle();
    expect(onSearch.mock.calls).toEqual([['']]);
  });

  it('loads nothing when a field that was never searched is emptied', async () => {
    jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
    const onSearch = await mount();
    await enter('garlic');
    await fireEvent.changeText(box(), '');
    await fireEvent.changeText(box(), 'onion');
    await userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(screen.getByRole('button', { name: t('common.clearSearch') }));
    await fireEvent(box(), 'blur');
    await settle();
    expect(onSearch).not.toHaveBeenCalled();
  });
});

// WH-652 2.3: only a field that waits for the search to be entered says its text is not yet searched, so only its
// list's rows are greyed.
describe('ListSearchField and the rows greyed until searched (WH-652)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it.each([
    ['a field that searches on enter', true, true],
    ['a field that searches as you type', false, false],
  ])('%s, with text not yet searched, reports it: %s', async (_name, searchOnEnter, reported) => {
    let channel!: SearchSuggestionsChannel;
    const Field = () => {
      channel = useSearchSuggestionsChannel();
      return <ListSearchField listKey="hold" value="" onSearch={jest.fn()} placeholder="Search" suggestions={channel.binding} searchOnEnter={searchOnEnter} />;
    };
    await render(<Field />);
    await fireEvent.changeText(screen.getByPlaceholderText('Search'), 'garlic');
    expect(channel.unsearched()).toBe(reported);
  });
});
