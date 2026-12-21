/**
 * WH-659, design smart-search-grn-list.md 2.4: the dropdown under a search field shows the phone's names at once, asks
 * the server after 150 ms only when the phone has none, and never lets an older answer replace a newer one.
 *
 * Real: ListSearchField, SearchSuggestions. The two lookups it is given (the phone's and the server's) are answered by
 * the test, so it can say when each answers.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { ListSearchField } from '../components/ListSearchField';
import { SearchSuggestions, useSearchSuggestionsChannel, type SearchSuggestionsProps } from '../components/SmartSearchNames';
import type { GrnSearchName } from '@/services/search-service';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');

const named = (name: string): GrnSearchName => ({ kind: 'item', id: name, name, detail: 'Bag', replaces: [], tier: 'all_words' });
type Local = NonNullable<SearchSuggestionsProps['loadLocal']>;
type Server = SearchSuggestionsProps['load'];

const local = jest.fn<ReturnType<Local>, Parameters<Local>>();
const server = jest.fn<ReturnType<Server>, Parameters<Server>>();

/** An answer the test gives when it likes. */
function held<T>() {
  let give!: (value: T) => void;
  const promise = new Promise<T>(resolve => { give = resolve; });
  return { promise, give: (value: T) => act(async () => { give(value); await jest.advanceTimersByTimeAsync(0); }) };
}

function Screen() {
  const channel = useSearchSuggestionsChannel();
  return (
    <View>
      <ListSearchField listKey="names" value="" onSearch={jest.fn()} placeholder="Search" suggestions={channel.binding} searchOnEnter />
      <SearchSuggestions channel={channel} loadLocal={local} load={server} onPick={jest.fn()} />
    </View>
  );
}

const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const type = async (text: string) => {
  await fireEvent(screen.getByPlaceholderText('Search'), 'focus');
  await fireEvent.changeText(screen.getByPlaceholderText('Search'), text);
  await wait(0);
};
const offered = () =>
  screen.queryAllByRole('button', { name: /^Fictional / }).map(button => /^Fictional \w+/.exec(String(button.props.accessibilityLabel))![0]);

beforeEach(async () => {
  jest.useFakeTimers();
  local.mockReset();
  server.mockReset();
  server.mockResolvedValue([named('Fictional Server')]);
  jest.spyOn(View.prototype as unknown as { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void }, 'measureInWindow')
    .mockImplementation(callback => callback(0, 100, 360, 500));
  await render(<Screen />);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('shows the phone\'s names with no pause after the letter, and never asks the server for them', async () => {
  local.mockResolvedValue([named('Fictional Gur')]);

  await type('gur');
  expect(offered()).toEqual(['Fictional Gur']);
  await wait(1000);

  expect(local.mock.calls).toEqual([['gur']]);
  expect(server).not.toHaveBeenCalled();
});

it('closes at once when the phone finds none, and asks the server 150 ms after the last letter', async () => {
  local.mockImplementation(async text => (text === 'gur' ? [named('Fictional Gur')] : []));
  await type('gur');

  await type('gurx');
  expect(screen.queryByTestId('search-suggestions')).not.toBeOnTheScreen();
  await wait(149);
  expect(server).not.toHaveBeenCalled();
  await wait(1);

  expect(server.mock.calls.map(([text]) => text)).toEqual(['gurx']);
  expect(offered()).toEqual(['Fictional Server']);
});

it('asks the server when the phone cannot tell, keeping the names on screen meanwhile', async () => {
  local.mockImplementation(async text => (text === 'gur' ? [named('Fictional Gur')] : null));
  await type('gur');

  await type('gurx');
  await wait(149);
  expect(offered()).toEqual(['Fictional Gur']);
  expect(server).not.toHaveBeenCalled();
  await wait(1);

  expect(offered()).toEqual(['Fictional Server']);
});

it('does not ask the server while the phone is slow to answer and then has names', async () => {
  const phone = held<GrnSearchName[] | null>();
  local.mockReturnValue(phone.promise);
  await type('gur');
  await wait(400);
  expect(server).not.toHaveBeenCalled();

  await phone.give([named('Fictional Gur')]);

  expect(offered()).toEqual(['Fictional Gur']);
  expect(server).not.toHaveBeenCalled();
});

it('asks the server once a slow phone answers that it has none', async () => {
  const phone = held<GrnSearchName[] | null>();
  local.mockReturnValue(phone.promise);
  await type('gur');
  await wait(400);

  await phone.give([]);

  expect(server.mock.calls.map(([text]) => text)).toEqual(['gur']);
  expect(offered()).toEqual(['Fictional Server']);
});

it('never replaces the phone\'s names with an older answer of the phone', async () => {
  const older = held<GrnSearchName[] | null>();
  local.mockImplementation(text => (text === 'gu' ? older.promise : Promise.resolve([named('Fictional Gur')])));
  await type('gu');
  await wait(200);
  await type('gur');

  await older.give([named('Fictional Guava')]);
  await wait(1000);

  expect(offered()).toEqual(['Fictional Gur']);
  expect(server).not.toHaveBeenCalled();
});

it('does not ask the server for a text already typed past', async () => {
  const older = held<GrnSearchName[] | null>();
  local.mockImplementation(text => (text === 'gu' ? older.promise : Promise.resolve([named('Fictional Gur')])));
  await type('gu');
  await wait(200);
  await type('gur');

  await older.give([]);

  expect(server).not.toHaveBeenCalled();
  expect(offered()).toEqual(['Fictional Gur']);
});

it('never replaces the phone\'s names with an older answer of the server', async () => {
  const slow = held<GrnSearchName[]>();
  server.mockReturnValue(slow.promise);
  local.mockImplementation(async text => (text === 'gux' ? [] : [named('Fictional Gur')]));
  await type('gux');
  await wait(150);
  expect(server).toHaveBeenCalledTimes(1);
  await type('gur');

  await slow.give([named('Fictional Server')]);

  expect(offered()).toEqual(['Fictional Gur']);
});
