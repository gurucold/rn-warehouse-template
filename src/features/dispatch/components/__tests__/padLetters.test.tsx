/**
 * WH-580 (replaces the WH-458 two-letter rule): the GRN letters the "Choose goods" pad shows. At most three, in the order
 * picked, a letter once: (1) the series holding the most stock by quantity, (2) the series with the most GRNs with stock,
 * (3) the next by quantity. A tie goes to the other measure, then alphabetical. Only series with stock count. An older
 * server sends no quantity: the GRN count then decides, then alphabetical.
 *
 * `padLetters` is called directly; the server's answer goes through the real `getGRNPrefixesWithStock`; the last group
 * draws the real sheet with the real services. Only the facility's network answers are faked.
 */
import React from 'react';
import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { setLanguage, t } from '@/i18n';
import { ChooseGoodsSheet, padLetters } from '@/features/dispatch/components/ChooseGoodsSheet';
import { getGRNPrefixesWithStock } from '@/features/dispatch/services/grnDetailService';

const CUSTOMER = 'c-dispatch';

const mockServer = {
  /** What `get_grn_prefixes_with_stock` answers: an array, or the nested `{ success, data }` form. */
  prefixes: [] as unknown,
  /** The customer's GRN numbers with stock. */
  grns: [] as string[],
  /** The patterns the customer's own search by GRN number was asked with, in order. */
  asked: [] as string[],
};
const mockHeader = (no: string) => ({ id: `id-${no}`, gr_no: no, date: '2026-11-16', customer_id: 'c-dispatch', customer_name: 'Fictional Traders' });

jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: async () => ({
    rpc: (name: string, args: { p_grn_id?: string }) => {
      if (name === 'get_customer_grns_with_stock_dispatch_sorted') {
        return Promise.resolve({
          data: mockServer.grns.map((no) => ({ grn_id: `id-${no}`, gr_no: no, grn_date: '2026-11-16', customer_name: 'Fictional Traders' })),
          error: null,
        });
      }
      if (name === 'get_grn_prefixes_with_stock') return Promise.resolve({ data: mockServer.prefixes, error: null });
      if (name === 'get_grn_details') {
        const no = String(args.p_grn_id).replace(/^id-/, '');
        const items = ['Apple', 'Pear'].map((item) => ({
          id: `${no}-${item}`, item_id: `item-${item}`, item_name: item, qty: 100, stock: 40, packaging: 'bags', rack: 'R1', weight: 14,
        }));
        return Promise.resolve({ data: { success: true, data: { grn: { ...mockHeader(no), items } } }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
    from: () => {
      let pattern = '';
      let other = false;
      const builder = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        is: () => builder,
        eq: () => builder,
        neq: () => {
          other = true;
          return builder;
        },
        not: () => {
          other = true;
          return builder;
        },
        ilike: (_column: string, value: string) => {
          pattern = value;
          return builder;
        },
        single: () => Promise.resolve({ data: null, error: { message: 'not used' } }),
        // The search by GRN number: the customer's own; other customers hold nothing here.
        then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => {
          if (other) return Promise.resolve({ data: [], error: null }).then(resolve, reject);
          mockServer.asked.push(pattern);
          const matches = new RegExp(`^${pattern.replace(/%/g, '.*')}$`, 'i');
          return Promise.resolve({ data: mockServer.grns.filter((no) => matches.test(no)).map(mockHeader), error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  }),
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/hooks/useBelowCopyBar', () => ({
  useWindowInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.setTimeout(30000);
const LATER = { timeout: 4000 };

type Prefixes = Parameters<typeof padLetters>[0];
/** One series: its letter, its number of GRNs with stock and, when given, its stock quantity (left out: the key is absent). */
type Series = [prefix: string, grnCount: unknown, stockQuantity?: unknown];
const list = (...rows: Series[]): Prefixes =>
  rows.map(([prefix, grnCount, ...quantity]) => (quantity.length ? { prefix, grnCount, stockQuantity: quantity[0] } : { prefix, grnCount })) as unknown as Prefixes;
const letters = (rows: Prefixes) => padLetters(rows).map((one) => one.prefix);

/** The card's example: Z = 3 GRNs, 900 bags; A = 5 GRNs, 500 bags; B = 10 GRNs, 40 bags; C = 1 GRN, 10 bags. */
const CARD_EXAMPLE: Series[] = [['Z', 3, 900], ['A', 5, 500], ['B', 10, 40], ['C', 1, 10]];

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  setLanguage('en');
  mockServer.prefixes = [];
  mockServer.grns = [];
  mockServer.asked = [];
});
afterEach(() => {
  jest.restoreAllMocks();
  setLanguage('en');
});

describe('padLetters: the three picks', () => {
  it("shows Z, B, A for the card's example: most stock, then most GRNs, then the next by stock; no C", () => {
    expect(letters(list(...CARD_EXAMPLE))).toEqual(['Z', 'B', 'A']);
  });

  it("gives the card's example the same answer whatever order the server lists the series in", () => {
    expect(letters(list(...[...CARD_EXAMPLE].reverse()))).toEqual(['Z', 'B', 'A']);
    expect(letters(list(CARD_EXAMPLE[3], CARD_EXAMPLE[1], CARD_EXAMPLE[0], CARD_EXAMPLE[2]))).toEqual(['Z', 'B', 'A']);
  });

  it('never shows more than three letters', () => {
    expect(letters(list(['A', 6, 600], ['B', 5, 500], ['C', 4, 400], ['D', 3, 300], ['E', 2, 200]))).toEqual(['A', 'B', 'C']);
  });

  it('shows a letter once when it leads both measures: the second is the next by GRNs, the third the next by stock', () => {
    // A leads both. Of the rest, C has the most GRNs (8) and B the most stock (500); D is left out.
    expect(letters(list(['A', 10, 900], ['B', 2, 500], ['C', 8, 40], ['D', 1, 300]))).toEqual(['A', 'C', 'B']);
  });

  it('skips for the third pick a letter the second pick took: the third is the next by stock not yet shown', () => {
    // By stock: Z, B, A, C. B also has the most GRNs, so it is second; the third is A, not B again.
    expect(letters(list(['Z', 1, 900], ['B', 9, 800], ['A', 2, 300], ['C', 3, 100]))).toEqual(['Z', 'B', 'A']);
  });

  it('keeps the figures of each picked series', () => {
    expect(padLetters(list(...CARD_EXAMPLE))).toEqual([
      { prefix: 'Z', grnCount: 3, stockQuantity: 900 },
      { prefix: 'B', grnCount: 10, stockQuantity: 40 },
      { prefix: 'A', grnCount: 5, stockQuantity: 500 },
    ]);
  });

  it('does not change the list it was given', () => {
    const given = list(['B', 1, 10], ['A', 5, 500], ['C', 3, 40], ['D', 2, 900]);
    const before = JSON.stringify(given);
    padLetters(given);
    expect(JSON.stringify(given)).toBe(before);
  });
});

describe('padLetters: ties go to the other measure, then alphabetical', () => {
  it('first pick, equal stock: the series with more GRNs', () => {
    expect(letters(list(['A', 2, 500], ['B', 7, 500], ['C', 9, 10]))).toEqual(['B', 'C', 'A']);
  });

  it('first pick, equal stock and equal GRNs: alphabetical', () => {
    expect(letters(list(['B', 3, 500], ['A', 3, 500], ['C', 1, 10]))).toEqual(['A', 'B', 'C']);
  });

  it('second pick, equal GRNs: the series with more stock', () => {
    expect(letters(list(['Z', 1, 900], ['K', 5, 100], ['M', 5, 300], ['Q', 2, 200]))).toEqual(['Z', 'M', 'Q']);
  });

  it('second pick, equal GRNs and equal stock: alphabetical', () => {
    expect(letters(list(['Z', 1, 900], ['M', 5, 100], ['K', 5, 100], ['Q', 1, 500]))).toEqual(['Z', 'K', 'Q']);
  });

  it('third pick, equal stock: the series with more GRNs', () => {
    expect(letters(list(['Z', 1, 900], ['B', 9, 10], ['K', 2, 100], ['M', 4, 100]))).toEqual(['Z', 'B', 'M']);
  });

  it('third pick, equal stock and equal GRNs: alphabetical', () => {
    expect(letters(list(['Z', 1, 900], ['B', 9, 10], ['M', 2, 100], ['K', 2, 100]))).toEqual(['Z', 'B', 'K']);
  });
});

describe('padLetters: fewer than three series with stock', () => {
  it('gives nothing for no series', () => {
    expect(padLetters([])).toEqual([]);
  });

  it('keeps a single series', () => {
    expect(padLetters(list(['A', 4, 120]))).toEqual([{ prefix: 'A', grnCount: 4, stockQuantity: 120 }]);
  });

  it('shows two letters for two series, the one with more stock first though it has fewer GRNs', () => {
    expect(letters(list(['A', 5, 100], ['Z', 1, 900]))).toEqual(['Z', 'A']);
  });

  it('shows two letters, each once, when one series leads both measures', () => {
    expect(letters(list(['Z', 1, 100], ['A', 5, 900]))).toEqual(['A', 'Z']);
  });

  it('leaves out a series whose stock is all dispatched (no GRNs with stock, no quantity)', () => {
    expect(letters(list(['Z', 3, 900], ['A', 0, 0], ['B', 2, 40]))).toEqual(['Z', 'B']);
    expect(letters(list(['A', 0, 0]))).toEqual([]);
    expect(letters(list(['A', 0]))).toEqual([]);
  });
});

describe('padLetters: an older server sends no quantity', () => {
  it('ranks by the number of GRNs, now up to three', () => {
    expect(letters(list(['A', 3], ['B', 9], ['C', 5], ['D', 1]))).toEqual(['B', 'C', 'A']);
  });

  it('puts equal GRN counts in alphabetical order and cuts a four-way tie at three', () => {
    expect(letters(list(['C', 2], ['D', 2], ['A', 2], ['B', 2]))).toEqual(['A', 'B', 'C']);
  });

  it('breaks a tie for a later place alphabetically', () => {
    expect(letters(list(['Z', 8], ['M', 3], ['K', 3], ['J', 1]))).toEqual(['Z', 'K', 'M']);
  });

  it('ranks the same when the quantity arrives as 0 on every row (what the service gives for an older server)', () => {
    expect(letters(list(['A', 3, 0], ['B', 9, 0], ['C', 5, 0], ['D', 1, 0]))).toEqual(['B', 'C', 'A']);
  });

  it('with a quantity on only some rows, counts a missing one as 0: it can still be picked for its GRNs', () => {
    // By stock: Z 900, C 10, then A and B at 0. By GRNs: B 10, A 5, Z 3, C 1.
    expect(letters(list(['Z', 3, 900], ['A', 5], ['B', 10], ['C', 1, 10]))).toEqual(['Z', 'B', 'C']);
    // A series with GRNs but no quantity still has stock, so two series show two letters.
    expect(letters(list(['A', 5], ['Z', 3, 900]))).toEqual(['Z', 'A']);
  });
});

describe('padLetters: figures that are not plain numbers', () => {
  it('reads a count that arrives as a numeric string, and compares it as a number (10 beats 9)', () => {
    expect(padLetters(list(['A', '9'], ['B', '10']))).toEqual([
      { prefix: 'B', grnCount: 10, stockQuantity: 0 },
      { prefix: 'A', grnCount: 9, stockQuantity: 0 },
    ]);
  });

  it('reads a quantity that arrives as a numeric string, and compares it as a number (1000 beats 900)', () => {
    expect(padLetters(list(['A', 5, '900'], ['B', 1, '1000']))).toEqual([
      { prefix: 'B', grnCount: 1, stockQuantity: 1000 },
      { prefix: 'A', grnCount: 5, stockQuantity: 900 },
    ]);
  });

  it.each([[undefined], [null], ['abc'], [NaN], [Infinity]])('counts %p GRNs as 0, so at equal stock a series with a real count comes first', (bad) => {
    expect(padLetters(list(['A', bad, 100], ['B', 1, 100]))).toEqual([
      { prefix: 'B', grnCount: 1, stockQuantity: 100 },
      { prefix: 'A', grnCount: 0, stockQuantity: 100 },
    ]);
  });

  it.each([[undefined], [null], ['abc'], [NaN], [Infinity]])('counts a quantity of %p as 0, so at equal GRNs a series with a real quantity comes first', (bad) => {
    expect(padLetters(list(['A', 2, bad], ['B', 2, 1]))).toEqual([
      { prefix: 'B', grnCount: 2, stockQuantity: 1 },
      { prefix: 'A', grnCount: 2, stockQuantity: 0 },
    ]);
  });

  it.each([[undefined], [null], ['abc'], [NaN], [Infinity]])('leaves out a series whose count is %p and that has no quantity: nothing says it has stock', (bad) => {
    expect(padLetters(list(['A', bad], ['B', 1]))).toEqual([{ prefix: 'B', grnCount: 1, stockQuantity: 0 }]);
  });
});

describe("getGRNPrefixesWithStock carries the server's stock_quantity", () => {
  it('as a number, beside the prefix and the GRN count', async () => {
    mockServer.prefixes = [{ prefix: 'Z', grn_count: 3, stock_quantity: 900 }, { prefix: 'A', grn_count: 5, stock_quantity: 500.5 }];
    expect(await getGRNPrefixesWithStock(CUSTOMER)).toEqual([
      { prefix: 'Z', grnCount: 3, stockQuantity: 900 },
      { prefix: 'A', grnCount: 5, stockQuantity: 500.5 },
    ]);
  });

  it('from the nested { success, data } answer too', async () => {
    mockServer.prefixes = { success: true, data: [{ prefix: 'Z', grn_count: 3, stock_quantity: 900 }] };
    expect(await getGRNPrefixesWithStock(CUSTOMER)).toEqual([{ prefix: 'Z', grnCount: 3, stockQuantity: 900 }]);
  });

  it('turns a numeric string into a number', async () => {
    mockServer.prefixes = [{ prefix: 'Z', grn_count: 3, stock_quantity: '900' }];
    const [z] = await getGRNPrefixesWithStock(CUSTOMER);
    expect(z.stockQuantity).toBe(900);
  });

  it.each([
    ['absent (an older server)', { prefix: 'Z', grn_count: 3 }],
    ['undefined', { prefix: 'Z', grn_count: 3, stock_quantity: undefined }],
    ['null', { prefix: 'Z', grn_count: 3, stock_quantity: null }],
    ['not a number', { prefix: 'Z', grn_count: 3, stock_quantity: 'many' }],
  ])('gives 0 when it is %s', async (_what, row) => {
    mockServer.prefixes = [row];
    expect(await getGRNPrefixesWithStock(CUSTOMER)).toEqual([{ prefix: 'Z', grnCount: 3, stockQuantity: 0 }]);
  });

  it("an older server's answer (no stock_quantity on any row) is ranked by GRN count, then alphabetical", async () => {
    mockServer.prefixes = [{ prefix: 'D', grn_count: 5 }, { prefix: 'A', grn_count: 3 }, { prefix: 'B', grn_count: 9 }, { prefix: 'C', grn_count: 5 }, { prefix: 'E', grn_count: 1 }];
    expect(letters(await getGRNPrefixesWithStock(CUSTOMER))).toEqual(['B', 'C', 'D']);
  });

  it("the new server's answer for the card's example is picked as Z, B, A", async () => {
    mockServer.prefixes = CARD_EXAMPLE.map(([prefix, grn_count, stock_quantity]) => ({ prefix, grn_count, stock_quantity }));
    expect(letters(await getGRNPrefixesWithStock(CUSTOMER))).toEqual(['Z', 'B', 'A']);
  });
});

describe('the pad on "Choose goods"', () => {
  const sheet = async () => {
    await render(<ChooseGoodsSheet isVisible onClose={jest.fn()} onSelect={jest.fn()} customerId={CUSTOMER} addedLotIds={[]} keepLotIds={[]} />);
    await screen.findByRole('button', { name: /^GRN Z0001/ }, LATER);
  };
  /** The spoken names of the keys that follow the digit 0 on the pad: its third row. */
  const thirdRow = (keys: number) => {
    const names = screen.getAllByRole('button').map((one) => String(one.props.accessibilityLabel));
    const from = names.indexOf('Enter GRN digit 0') + 1;
    return names.slice(from, from + keys);
  };
  const card = (no: string) => screen.queryByRole('button', { name: new RegExp(`^GRN ${no}`) });

  beforeEach(() => {
    mockServer.grns = ['Z0001', 'Z0002', 'B0003', 'A0004', 'C0005'];
  });

  it("shows the card's example as the keys Z, B, A in that order, then \"abc\" and backspace, and no C", async () => {
    mockServer.prefixes = CARD_EXAMPLE.map(([prefix, grn_count, stock_quantity]) => ({ prefix, grn_count, stock_quantity }));
    await sheet();

    const z = await screen.findByRole('button', { name: 'Use GRN prefix Z, 3 GRNs' }, LATER);
    expect(thirdRow(5)).toEqual([
      'Use GRN prefix Z, 3 GRNs',
      'Use GRN prefix B, 10 GRNs',
      'Use GRN prefix A, 5 GRNs',
      'Type an item or a mark',
      'Delete last character',
    ]);
    expect(within(z).getByText('Z')).toBeOnTheScreen();
    expect(within(screen.getByRole('button', { name: 'Use GRN prefix B, 10 GRNs' })).getByText('B')).toBeOnTheScreen();
    expect(within(screen.getByRole('button', { name: 'Use GRN prefix A, 5 GRNs' })).getByText('A')).toBeOnTheScreen();
    expect(within(screen.getByRole('button', { name: 'Type an item or a mark' })).getByText('abc')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Use GRN prefix C,/ })).not.toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: /^Use GRN prefix / })).toHaveLength(3);
  });

  it('narrows the list to the series of the letter key pressed, as before', async () => {
    mockServer.prefixes = CARD_EXAMPLE.map(([prefix, grn_count, stock_quantity]) => ({ prefix, grn_count, stock_quantity }));
    await sheet();
    const user = userEvent.setup({ delay: 0 });

    await user.press(await screen.findByRole('button', { name: 'Use GRN prefix B, 10 GRNs' }, LATER));

    expect(await screen.findByRole('search', { name: 'Search GRN number, B' }, LATER)).toBeOnTheScreen();
    await waitFor(() => expect(card('Z0001')).not.toBeOnTheScreen(), LATER);
    expect(card('B0003')).toBeOnTheScreen();
    expect(card('A0004')).not.toBeOnTheScreen();
    expect(mockServer.asked).toHaveLength(1);
    expect(mockServer.asked[0]).toMatch(/^B/);

    // The third key, picked by stock, works the same way.
    await user.press(screen.getByRole('button', { name: 'Use GRN prefix A, 5 GRNs' }));
    expect(await screen.findByRole('search', { name: 'Search GRN number, A' }, LATER)).toBeOnTheScreen();
    await waitFor(() => expect(card('B0003')).not.toBeOnTheScreen(), LATER);
    expect(card('A0004')).toBeOnTheScreen();
  });

  it('shows two letter keys for a customer with two series, then "abc" and backspace', async () => {
    mockServer.prefixes = [{ prefix: 'A', grn_count: 5, stock_quantity: 100 }, { prefix: 'Z', grn_count: 1, stock_quantity: 900 }];
    await sheet();

    await screen.findByRole('button', { name: 'Use GRN prefix Z, 1 GRN' }, LATER);
    expect(thirdRow(4)).toEqual(['Use GRN prefix Z, 1 GRN', 'Use GRN prefix A, 5 GRNs', 'Type an item or a mark', 'Delete last character']);
  });

  it('says "1 GRN" on the key of a series with one GRN and "2 GRNs" on one with two (WH-580)', async () => {
    mockServer.prefixes = [{ prefix: 'Y', grn_count: 2, stock_quantity: 17 }, { prefix: 'X', grn_count: 1, stock_quantity: 20 }];
    await sheet();

    await screen.findByRole('button', { name: 'Use GRN prefix X, 1 GRN' }, LATER);
    expect(thirdRow(4)).toEqual(['Use GRN prefix X, 1 GRN', 'Use GRN prefix Y, 2 GRNs', 'Type an item or a mark', 'Delete last character']);
    expect(screen.queryByRole('button', { name: /1 GRNs/ })).not.toBeOnTheScreen();
  });

  it('in Gujarati keeps the same words for one GRN and for many, with Gujarati digits (WH-580)', async () => {
    setLanguage('gu');
    mockServer.prefixes = [{ prefix: 'Y', grn_count: 12, stock_quantity: 17 }, { prefix: 'X', grn_count: 1, stock_quantity: 20 }];
    await render(<ChooseGoodsSheet isVisible onClose={jest.fn()} onSelect={jest.fn()} customerId={CUSTOMER} addedLotIds={[]} keepLotIds={[]} />);

    await screen.findByRole('button', { name: 'શરૂઆતનો અક્ષર X વાપરો, ૧ આવક પાવતી' }, LATER);
    const names = screen.getAllByRole('button').map((one) => String(one.props.accessibilityLabel));
    expect(names.filter((name) => name.startsWith('શરૂઆતનો અક્ષર '))).toEqual(['શરૂઆતનો અક્ષર X વાપરો, ૧ આવક પાવતી', 'શરૂઆતનો અક્ષર Y વાપરો, ૧૨ આવક પાવતી']);
  });

  it("shows an older server's series by GRN count: three keys, the most GRNs first", async () => {
    mockServer.prefixes = [{ prefix: 'A', grn_count: 3 }, { prefix: 'B', grn_count: 9 }, { prefix: 'C', grn_count: 5 }, { prefix: 'Z', grn_count: 1 }];
    await sheet();

    await screen.findByRole('button', { name: 'Use GRN prefix B, 9 GRNs' }, LATER);
    expect(thirdRow(5)).toEqual([
      'Use GRN prefix B, 9 GRNs',
      'Use GRN prefix C, 5 GRNs',
      'Use GRN prefix A, 3 GRNs',
      'Type an item or a mark',
      'Delete last character',
    ]);
  });
});

describe('the spoken text of a letter key (dispatch.grnSheet.usePrefix, WH-580)', () => {
  const spoken = (count: number, language: 'en' | 'gu') => t('dispatch.grnSheet.usePrefix', { prefix: 'X', count }, language);

  it('in English says "GRN" for exactly one and "GRNs" for every other count, 0 included', () => {
    expect(spoken(1, 'en')).toBe('Use GRN prefix X, 1 GRN');
    expect(spoken(0, 'en')).toBe('Use GRN prefix X, 0 GRNs');
    expect(spoken(2, 'en')).toBe('Use GRN prefix X, 2 GRNs');
    expect(spoken(11, 'en')).toBe('Use GRN prefix X, 11 GRNs');
    expect(spoken(21, 'en')).toBe('Use GRN prefix X, 21 GRNs');
  });

  it('in Gujarati says the same words for every count, with Gujarati digits', () => {
    expect(spoken(0, 'gu')).toBe('શરૂઆતનો અક્ષર X વાપરો, ૦ આવક પાવતી');
    expect(spoken(1, 'gu')).toBe('શરૂઆતનો અક્ષર X વાપરો, ૧ આવક પાવતી');
    expect(spoken(2, 'gu')).toBe('શરૂઆતનો અક્ષર X વાપરો, ૨ આવક પાવતી');
    expect(spoken(36, 'gu')).toBe('શરૂઆતનો અક્ષર X વાપરો, ૩૬ આવક પાવતી');
  });
});
