/**
 * WH-537: "Choose goods" also offers other customers' GRNs. Typing a GRN number on the pad sends a second request, but only
 * from the third typed character (0, 1 and 2 characters send none); the matches are shown under an "Other customers"
 * heading below the customer's own, each with its owner's name, and either request failing shows the sheet's search error.
 * Rows and lots are kept by GRN id (two GRNs can hold the same number) and a GRN's lots are read by its id. The real sheet and
 * the real services run; only the facility's network answers (the table read and the RPCs) are faked.
 */
import React from 'react';
import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { setLanguage } from '@/i18n';
import { ChooseGoodsSheet } from '@/features/dispatch/components/ChooseGoodsSheet';

const DISPATCH_CUSTOMER = 'c-dispatch';
const OWNER_X = 'c-x';
const OWNER_Z = 'c-z';

interface Lot {
  id: string;
  name: string;
  received: number;
  stock: number;
}
interface Grn {
  id: string;
  no: string;
  date: string;
  customer: string;
  owner: string;
  lots: Lot[];
}

const mockServer = {
  grns: [] as Grn[],
  /** What was asked, in order: "own:<pattern>", "other:<pattern>", "lots:<GRN id>", "bynumber:<GRN no>". */
  log: [] as string[],
  failOwn: false,
  failOther: false,
};
const mockHeader = (grn: Grn) => ({ id: grn.id, gr_no: grn.no, date: grn.date, customer_id: grn.customer, customer_name: grn.owner });
const mockLost = { data: null, error: { message: 'Network request failed' } };

jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: async () => ({
    rpc: (name: string, args: { p_customer_id?: string; p_grn_id?: string }) => {
      if (name === 'get_customer_grns_with_stock_dispatch_sorted') {
        const own = mockServer.grns.filter((grn) => grn.customer === args.p_customer_id && grn.lots.some((lot) => lot.stock > 0));
        return Promise.resolve({
          data: own.map((grn) => ({ grn_id: grn.id, gr_no: grn.no, grn_date: grn.date, customer_name: grn.owner })),
          error: null,
        });
      }
      if (name === 'get_grn_prefixes_with_stock') return Promise.resolve({ data: [{ prefix: 'A', grn_count: 4 }], error: null });
      if (name === 'get_grn_details') {
        mockServer.log.push(`lots:${args.p_grn_id}`);
        const grn = mockServer.grns.find((one) => one.id === args.p_grn_id);
        if (!grn) throw new Error(`Mock GRN not found: ${String(args.p_grn_id)}`);
        return Promise.resolve({
          data: {
            success: true,
            data: {
              grn: {
                ...mockHeader(grn),
                items: grn.lots.map((lot) => ({
                  id: lot.id,
                  item_id: `item-${lot.id}`,
                  item_name: lot.name,
                  qty: lot.received,
                  stock: lot.stock,
                  packaging: 'boxes',
                  rack: 'R1',
                  weight: 14,
                })),
              },
            },
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    },
    from: () => {
      const eq: Record<string, unknown> = {};
      const excluded: Record<string, unknown> = {};
      let pattern = '';
      const builder = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        is: () => builder,
        eq: (column: string, value: unknown) => {
          eq[column] = value;
          return builder;
        },
        neq: (column: string, value: unknown) => {
          excluded[column] = value;
          return builder;
        },
        not: (column: string, _operator: string, value: unknown) => {
          excluded[column] = value;
          return builder;
        },
        ilike: (_column: string, value: string) => {
          pattern = value;
          return builder;
        },
        // The GRN looked up by number (the old way to read lots).
        single: () => {
          mockServer.log.push(`bynumber:${String(eq.gr_no)}`);
          const grn = mockServer.grns.find((one) => one.no === eq.gr_no);
          return Promise.resolve(grn ? { data: mockHeader(grn), error: null } : mockLost);
        },
        // The search by GRN number: the customer's own (eq customer_id) or the other customers' (customer_id excluded).
        then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => {
          const other = excluded.customer_id !== undefined;
          mockServer.log.push(`${other ? 'other' : 'own'}:${pattern}`);
          const matches = new RegExp(`^${pattern.replace(/%/g, '.*')}$`, 'i');
          const rows = mockServer.grns
            .filter((grn) => matches.test(grn.no) && grn.lots.some((lot) => lot.stock > 0))
            .filter((grn) => (other ? grn.customer !== excluded.customer_id : grn.customer === eq.customer_id))
            .map(mockHeader);
          const failed = other ? mockServer.failOther : mockServer.failOwn;
          return Promise.resolve(failed ? mockLost : { data: rows, error: null }).then(resolve, reject);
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

// A lots table is shown once its texts are measured; with no layout engine the sheet gives up after a second.
jest.setTimeout(30000);
const LATER = { timeout: 4000 };
const SEARCH_FAILED = "Couldn't load the GRNs. Check your connection and try again.";

const lot = (id: string, name: string, stock: number, received = 100): Lot => ({ id, name, received, stock });

/** The clock the sheet's 300 ms choose guard reads. */
let now = 1000;

beforeEach(() => {
  now = 1000;
  jest.spyOn(performance, 'now').mockImplementation(() => now);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  setLanguage('en');
  mockServer.log = [];
  mockServer.failOwn = false;
  mockServer.failOther = false;
  mockServer.grns = [
    // The dispatch customer's own GRN, and two other customers' GRNs that hold the very same number.
    { id: 'g-own', no: 'A0244', date: '2026-11-16', customer: DISPATCH_CUSTOMER, owner: 'Example Traders', lots: [lot('l-apple', 'Apple', 50), lot('l-pear', 'Pear', 20)] },
    { id: 'g-x', no: 'A0244', date: '2026-11-10', customer: OWNER_X, owner: 'Fictional Stores', lots: [lot('l-mango', 'Mango', 40)] },
    { id: 'g-z', no: 'A0244', date: '2026-11-12', customer: OWNER_Z, owner: 'Sample Merchants', lots: [lot('l-rice', 'Rice', 30)] },
    // Another customer's GRN with two lots and a number nobody else holds.
    { id: 'g-x2', no: 'A0310', date: '2026-11-11', customer: OWNER_X, owner: 'Fictional Stores', lots: [lot('l-guava', 'Guava', 60), lot('l-fig', 'Fig', 70)] },
  ];
});
afterEach(() => {
  setLanguage('en');
  jest.restoreAllMocks();
});

const user = () => userEvent.setup({ delay: 0 });
const digits = async (typed: string) => {
  for (const digit of typed) await user().press(screen.getByRole('button', { name: `Enter GRN digit ${digit}` }));
};
const sheet = (onSelect = jest.fn()) => (
  <ChooseGoodsSheet isVisible onClose={jest.fn()} onSelect={onSelect} customerId={DISPATCH_CUSTOMER} addedLotIds={[]} keepLotIds={[]} />
);
const opened = async (onSelect = jest.fn()) => {
  await render(sheet(onSelect));
  await screen.findByRole('button', { name: /^GRN A0244,/ }, LATER);
  mockServer.log = [];
};
const asked = (kind: 'own' | 'other') => mockServer.log.filter((entry) => entry.startsWith(`${kind}:`));
const heading = () => screen.queryByRole('header', { name: 'Other customers' });
/** The card of a GRN of another customer, by its id. */
const otherCard = (id: string) => screen.queryByTestId(`choose-goods-other-grn-${id}`);
/** Draws a control (the layout event the guard counts from) and lets the guard's 300 ms pass. */
const drawnAndArmed = async (from: ReturnType<typeof screen.getByTestId>) => {
  let node: ReturnType<typeof screen.queryByTestId> = from;
  while (node && !node.props.onLayout) node = node.parent;
  if (!node) throw new Error('No ancestor with onLayout found');
  await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 60 } } });
  now += 300;
};

describe('from how many typed characters other customers show', () => {
  it.each([['0'], ['04'], ['25']])("sends no second request and shows no heading for the typed %s (fewer than 3 characters)", async (typed) => {
    await opened();

    await digits(typed);

    await waitFor(() => expect(asked('own')).toHaveLength(typed.length));
    expect(asked('other')).toEqual([]);
    expect(heading()).not.toBeOnTheScreen();
  });

  it('sends the second request on the third character, with the same pattern as the own search', async () => {
    await opened();

    await digits('24');
    expect(asked('other')).toEqual([]);
    await digits('4');

    await waitFor(() => expect(asked('other')).toEqual(['other:%244%']));
    expect(asked('own')).toEqual(['own:%2%', 'own:%24%', 'own:%244%']);
    expect(await screen.findByRole('header', { name: 'Other customers' }, LATER)).toBeOnTheScreen();
  });

  it('takes the group away again when a character is deleted and fewer than 3 are left', async () => {
    await opened();
    await digits('244');
    expect(await screen.findByRole('header', { name: 'Other customers' }, LATER)).toBeOnTheScreen();
    mockServer.log = [];

    await user().press(screen.getByRole('button', { name: 'Delete last character' }));

    await waitFor(() => expect(heading()).not.toBeOnTheScreen());
    expect(asked('other')).toEqual([]);
  });
});

describe('with a prefix button chosen, the prefix does not count: other customers show from 3 digits', () => {
  const usePrefix = async () => {
    await user().press(await screen.findByRole('button', { name: /^Use GRN prefix A,/ }, LATER));
  };

  it.each([[''], ['2'], ['24']])('sends no second request for the prefix and the digits "%s"', async (typed) => {
    await opened();
    await usePrefix();

    await digits(typed);

    await waitFor(() => expect(asked('own').length).toBeGreaterThan(0));
    expect(asked('other')).toEqual([]);
    expect(heading()).not.toBeOnTheScreen();
  });

  it('sends it on the third digit, and its pattern still starts with the prefix, as the own search does', async () => {
    await opened();
    await usePrefix();

    await digits('24');
    expect(asked('other')).toEqual([]);
    await digits('4');

    await waitFor(() => expect(asked('other')).toEqual(['other:A%244%']));
    expect(asked('own')).toContain('own:A%244%');
    expect(await screen.findByRole('header', { name: 'Other customers' }, LATER)).toBeOnTheScreen();
  });
});

describe('the "Other customers" group', () => {
  it("lists the other customers' GRNs below the customer's own, each with its owner's name", async () => {
    await opened();

    await digits('244');

    expect(await screen.findByRole('header', { name: 'Other customers' }, LATER)).toBeOnTheScreen();
    expect(screen.getByTestId('choose-goods-other-customers')).toBeOnTheScreen();
    expect(screen.getByTestId('choose-goods-other-owner-g-x')).toHaveTextContent('Fictional Stores');
    expect(screen.getByTestId('choose-goods-other-owner-g-z')).toHaveTextContent('Sample Merchants');
    expect(otherCard('g-x')).toBeOnTheScreen();
    expect(otherCard('g-z')).toBeOnTheScreen();
    // Order on the sheet: the customer's own GRN, then the heading, then the other customers' GRNs.
    // Positions in the rendered tree, in document order (no serialising of the tree).
    const marks = screen.container
      .queryAll((node) => {
        const label = String(node.props.accessibilityLabel ?? '');
        return (
          node.props.testID === 'choose-goods-other-customers' ||
          node.props.testID === 'choose-goods-other-grn-g-x' ||
          (/^GRN A0244,/.test(label) && /Apple/.test(label) && !label.includes('Fictional Stores'))
        );
      })
      .map((node) => (node.props.testID ?? 'own-grn') as string);
    expect([...new Set(marks)]).toEqual(['own-grn', 'choose-goods-other-customers', 'choose-goods-other-grn-g-x']);
  });

  it("says the owner's name in the spoken label of another customer's GRN, after its date, and not in the customer's own", async () => {
    await opened();

    await digits('244');

    await screen.findByRole('header', { name: 'Other customers' }, LATER);
    expect(screen.getByTestId('choose-goods-other-grn-g-x').props.accessibilityLabel).toMatch(/^GRN A0244,.*Fictional Stores/);
    expect(screen.getByRole('button', { name: /^GRN A0244,.*Apple/ }).props.accessibilityLabel).not.toMatch(/Fictional Stores|Sample Merchants/);
  });

  it('shows the group alone, with its heading, when only other customers match', async () => {
    await opened();

    await digits('310');

    expect(await screen.findByRole('header', { name: 'Other customers' }, LATER)).toBeOnTheScreen();
    expect(otherCard('g-x2')).toBeOnTheScreen();
    expect(screen.queryByText('No GRNs match')).not.toBeOnTheScreen();
  });

  it('shows no group when no other customer matches, only the no-match text', async () => {
    await opened();

    await digits('999');

    expect(await screen.findByText('No GRNs match')).toBeOnTheScreen();
    await waitFor(() => expect(asked('other')).toEqual(['other:%999%']));
    expect(heading()).not.toBeOnTheScreen();
  });


  it('is headed in Gujarati when the language is Gujarati', async () => {
    await opened();
    await digits('244');
    await screen.findByRole('header', { name: 'Other customers' }, LATER);

    setLanguage('gu');
    await screen.rerender(sheet());

    expect(await screen.findByRole('header', { name: 'બીજા વેપારીઓ' }, LATER)).toBeOnTheScreen();
  });
});

describe('either request failing', () => {
  it.each([
    ['the customer\'s own', 'failOwn'],
    ["the other customers'", 'failOther'],
  ] as const)('shows the search error when %s request fails, and no group', async (_name, flag) => {
    await opened();
    mockServer[flag] = true;

    await digits('244');

    expect(await screen.findByText(SEARCH_FAILED, {}, LATER)).toBeOnTheScreen();
    expect(heading()).not.toBeOnTheScreen();
    expect(otherCard('g-x')).not.toBeOnTheScreen();
  });
});

describe('two GRNs with the same number', () => {
  it("keeps one row for each, with its own lots read by the GRN's id and never by its number", async () => {
    await opened();

    await digits('244');
    await screen.findByRole('header', { name: 'Other customers' }, LATER);

    // Each one-lot GRN says what it holds: Mango is Fictional Stores', Rice is Sample Merchants'.
    expect(await screen.findByRole('button', { name: 'Add Mango from GRN A0244' }, LATER)).toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: 'Add Rice from GRN A0244' }, LATER)).toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: /^GRN A0244,/ })).toHaveLength(3);
    // The own GRN's lots were read when the sheet opened (before the log was cleared) and are not read twice; its card says what it holds.
    expect(screen.getByRole('button', { name: /^GRN A0244,.*Apple, Pear/ })).toBeOnTheScreen();
    expect(mockServer.log).toEqual(expect.arrayContaining(['lots:g-x', 'lots:g-z']));
    expect(mockServer.log).not.toContain('lots:g-own');
    expect(mockServer.log.filter((entry) => entry.startsWith('bynumber:'))).toEqual([]);
  });

  it("opening one does not open the other, and its lots are its own", async () => {
    await opened();
    await digits('244');
    await screen.findByRole('button', { name: 'Add Mango from GRN A0244' }, LATER);

    await user().press(screen.getByTestId('choose-goods-other-grn-g-x'));

    expect(await screen.findByRole('button', { name: /^Mango, .*40 boxes left$/ }, LATER)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Rice, / })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Apple, / })).not.toBeOnTheScreen();
  });

  it("chooses the lot of the GRN that was tapped when both hold the same number: Quick add on the second one", async () => {
    const onSelect = jest.fn();
    await opened(onSelect);
    await digits('244');
    await screen.findByRole('button', { name: 'Add Rice from GRN A0244' }, LATER);

    const pill = screen.getByTestId('choose-goods-quick-add-other-g-z');
    await drawnAndArmed(pill);
    await user().press(pill);

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'g-z', gr_no: 'A0244' }),
      expect.objectContaining({ id: 'l-rice', item_name: 'Rice' })
    );
  });

  it("chooses a lot of another customer's GRN with onSelect, as for the customer's own", async () => {
    const onSelect = jest.fn();
    await opened(onSelect);
    await digits('310');
    await user().press(await screen.findByTestId('choose-goods-other-grn-g-x2', {}, LATER));

    const row = await screen.findByRole('button', { name: /^Guava, .*60 boxes left$/ }, LATER);
    await drawnAndArmed(row);
    await user().press(row);

    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'g-x2', gr_no: 'A0310', customer_id: OWNER_X, customer_name: 'Fictional Stores' }),
      expect.objectContaining({ id: 'l-guava', item_name: 'Guava' })
    );
  });
});

describe('before anything is typed', () => {
  it("lists only the customer's own GRNs, with no heading and no other request", async () => {
    await render(sheet());

    expect(await screen.findByRole('button', { name: /^GRN A0244,/ }, LATER)).toBeOnTheScreen();
    expect(heading()).not.toBeOnTheScreen();
    expect(otherCard('g-x')).not.toBeOnTheScreen();
    // The sheet has finished its reads on opening (the own GRN's lots were read, which comes after the list), so a request
    // for other customers' GRNs with nothing typed would be in the log by now.
    await waitFor(() => expect(mockServer.log).toContain('lots:g-own'));
    expect(asked('other')).toEqual([]);
  });
});
