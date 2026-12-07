/**
 * WH-458 (WH-476): the GRN letters the number pad shows: the series with the most GRNs with stock, at most two,
 * the larger first, a tie alphabetical, and a count that is a number, a numeric string or missing.
 */
import { padLetters } from '@/features/dispatch/components/ChooseGoodsSheet';

jest.mock('@/store/hooks', () => ({ useAppDispatch: () => jest.fn(), useAppSelector: jest.fn() }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: 'View' }));
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({ __esModule: true, default: 'View' }));

type Prefixes = Parameters<typeof padLetters>[0];
const list = (...rows: [string, unknown][]): Prefixes => rows.map(([prefix, grnCount]) => ({ prefix, grnCount })) as unknown as Prefixes;
const letters = (rows: Prefixes) => padLetters(rows).map((one) => one.prefix);

describe('padLetters', () => {
  it('gives nothing for no series', () => {
    expect(padLetters([])).toEqual([]);
  });

  it('keeps a single series', () => {
    expect(padLetters(list(['A', 4]))).toEqual([{ prefix: 'A', grnCount: 4 }]);
  });

  it('keeps only the two series with the most GRNs, the larger first', () => {
    expect(letters(list(['A', 3], ['B', 9], ['C', 5], ['D', 1]))).toEqual(['B', 'C']);
  });

  it('puts a tie in alphabetical order and cuts a three-way tie at two', () => {
    expect(letters(list(['C', 2], ['A', 2], ['B', 2]))).toEqual(['A', 'B']);
  });

  it('breaks a tie for second place alphabetically', () => {
    expect(letters(list(['Z', 8], ['M', 3], ['K', 3]))).toEqual(['Z', 'K']);
  });

  it('reads a count that arrives as a numeric string, and compares it as a number (10 beats 9)', () => {
    expect(padLetters(list(['A', '9'], ['B', '10']))).toEqual([
      { prefix: 'B', grnCount: 10 },
      { prefix: 'A', grnCount: 9 },
    ]);
  });

  it.each([[undefined], [null], ['abc'], [NaN], [Infinity]])('counts %p as 0, so a series with a real count comes first', (bad) => {
    expect(padLetters(list(['A', bad], ['B', 1]))).toEqual([
      { prefix: 'B', grnCount: 1 },
      { prefix: 'A', grnCount: 0 },
    ]);
  });

  it('does not change the list it was given', () => {
    const given = list(['B', 1], ['A', 5], ['C', 3]);
    const before = JSON.stringify(given);
    padLetters(given);
    expect(JSON.stringify(given)).toBe(before);
  });
});
