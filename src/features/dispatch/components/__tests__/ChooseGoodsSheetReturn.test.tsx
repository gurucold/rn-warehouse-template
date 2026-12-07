/**
 * WH-469: dispatch step 2 -> "Add item" -> "Choose goods" -> "View GRN" -> Back. The sheet opens again as it was left
 * (open cards, pad digits or typed text, place in the list), shows the kept figures at once and reads them again quietly;
 * a failed read keeps them. A later "Add item", or another customer, starts fresh.
 *
 * The real step, the real sheet and the real GRN service. Stand-ins: the server behind the Supabase client, the form hook,
 * and the router, whose focus callbacks `comeBack` runs again as Back from the GRN details does.
 */
import React from 'react';
import { FlatList } from 'react-native';
import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { setLanguage } from '@/i18n';
import { DispatchItemsStep } from '@/features/dispatch/screens/DispatchItemsStep';

const mockCustomerA = '22222222-3333-4444-8555-666666666666';
const mockCustomerB = '99999999-3333-4444-8555-666666666666';

interface Lot {
  id: string;
  name: string;
  received: number;
  stock: number;
}
interface Grn {
  id: string;
  no: string;
  customer: string;
  lots: Lot[];
}

const mockServer = {
  grns: [] as Grn[],
  /** No request gets through. */
  offline: false,
  /** GRN numbers whose lots cannot be read. */
  unreadable: new Set<string>(),
  /** What was asked, in order: "list", "search:<pattern>", "lots:<GRN no>". */
  log: [] as string[],
  held: new Map<string, Promise<void>>(),
  /** Holds the answers of one kind of request until the returned function is called. */
  hold(key: string): () => Promise<void> {
    let open = () => {};
    this.held.set(key, new Promise<void>((resolve) => (open = resolve)));
    return () =>
      act(async () => {
        this.held.delete(key);
        open();
      });
  },
  async answer(key: string, data: () => unknown) {
    this.log.push(key);
    await this.held.get(key.startsWith('search:') ? 'search' : key);
    const lost = this.offline || (key.startsWith('lots:') && this.unreadable.has(key.slice(5)));
    return lost ? { data: null, error: { message: 'Network request failed' } } : { data: data(), error: null };
  },
};

const mockHeaderRow = (grn: Grn) => ({ id: grn.id, gr_no: grn.no, date: '2026-11-16', customer_id: grn.customer, customer_name: 'Fictional Traders' });
const mockStocked = (customer: string) => mockServer.grns.filter((grn) => grn.customer === customer && grn.lots.some((lot) => lot.stock > 0));

jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: async () => ({
    rpc: (name: string, args: { p_customer_id?: string; p_grn_id?: string }) => {
      if (name === 'get_customer_grns_with_stock_dispatch_sorted') {
        return mockServer.answer('list', () =>
          mockStocked(args.p_customer_id!).map((grn) => ({ grn_id: grn.id, gr_no: grn.no, grn_date: '2026-11-16', customer_name: 'Fictional Traders' }))
        );
      }
      if (name === 'get_grn_prefixes_with_stock') {
        return Promise.resolve(mockServer.offline ? { data: null, error: { message: 'Network request failed' } } : { data: [{ prefix: 'A', grn_count: 2 }, { prefix: 'D', grn_count: 1 }], error: null });
      }
      if (name === 'get_grn_details') {
        const grn = mockServer.grns.find((one) => one.id === args.p_grn_id)!;
        // Lots are read by the GRN's id; the read is recorded, held and lost under "lots:<GRN no>" as the lookup by number was.
        return mockServer.answer(`lots:${grn.no}`, () => ({
          success: true,
          data: {
            grn: {
              ...mockHeaderRow(grn),
              items: grn.lots.map((lot) => ({ id: lot.id, item_id: `item-${lot.id}`, item_name: lot.name, qty: lot.received, stock: lot.stock, packaging: 'boxes', rack: 'R1', weight: 14 })),
            },
          },
        }));
      }
      return Promise.resolve({ data: null, error: null });
    },
    from: () => {
      const filters: Record<string, string> = {};
      const builder = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        eq: (column: string, value: string) => {
          filters[column] = value;
          return builder;
        },
        ilike: (_column: string, pattern: string) => {
          filters.pattern = pattern;
          return builder;
        },
        // The GRN looked up by number before its details are read.
        single: () => mockServer.answer(`lots:${filters.gr_no}`, () => mockHeaderRow(mockServer.grns.find((grn) => grn.no === filters.gr_no)!)),
        // The pad's search by GRN number.
        then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => {
          const matches = new RegExp(`^${filters.pattern.replace(/%/g, '.*')}$`, 'i');
          return mockServer
            .answer(`search:${filters.pattern}`, () => mockStocked(filters.customer_id!).filter((grn) => matches.test(grn.no)).map(mockHeaderRow))
            .then(resolve, reject);
        },
      };
      return builder;
    },
  }),
}));

const mockForm = {
  header: { disp_no: 'DD0001', disp_date: '2026-12-01', customer_id: mockCustomerA, customer_name: 'Fictional Traders' },
  items: [] as unknown[],
  images: [] as unknown[],
  validationErrors: {},
  heldBags: {} as Record<string, number>,
  isCreateMode: true,
  isChanged: false,
  isSaving: false,
  isCheckingAnswer: false,
  isReloading: false,
  isGeneratingNumber: false,
  invoicedNumber: null,
  numberHint: null,
  numberReason: null,
  addFormItems: jest.fn(),
  updateFormItem: jest.fn(),
  removeFormItem: jest.fn(),
  navigateToStep: jest.fn(async () => true),
  resetFormState: jest.fn(),
  submitForm: jest.fn(),
  getLoadedUpdatedAt: jest.fn(),
  reloadDispatch: jest.fn(),
  updateHeaderField: jest.fn(),
  handleDispNoChange: jest.fn(),
};
const mockFocus = new Set<() => void | (() => void)>();

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } }),
}));
jest.mock('@/hooks/useDispatchForm', () => ({ useDispatchForm: () => mockForm }));
jest.mock('expo-router', () => {
  const mockRouter = { replace: jest.fn(), back: jest.fn(), push: jest.fn(), dismissTo: jest.fn(), canGoBack: jest.fn(() => true) };
  return {
    router: mockRouter,
    useRouter: () => mockRouter,
    useLocalSearchParams: () => ({}),
    useFocusEffect: (callback: () => void | (() => void)) =>
      require('react').useEffect(() => {
        mockFocus.add(callback);
        const cleanup = callback();
        return () => {
          mockFocus.delete(callback);
          cleanup?.();
        };
      }, [callback]),
  };
});
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }), addEventListener: () => () => undefined },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('react-native-keyboard-aware-scroll-view', () => {
  const ReactMock = require('react');
  return {
    KeyboardAwareScrollView: ReactMock.forwardRef((props: { children?: unknown }, ref: unknown) => {
      ReactMock.useImperativeHandle(ref, () => ({ scrollToPosition: jest.fn() }));
      return ReactMock.createElement('KeyboardAwareScrollView', null, props.children);
    }),
  };
});
jest.mock('@/components/ConfirmDialog', () => ({ ConfirmDialog: () => null }));
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: (props: { children: unknown }) => props.children }));
jest.mock('@/components/DispatchStepIndicator', () => ({ DispatchStepIndicator: () => null, dispatchSteps: () => [] }));
jest.mock('@/services/orderEffects', () => ({
  previewCreateDispatch: jest.fn(async () => null),
  previewUpdateDispatch: jest.fn(async () => null),
  orderEffectLines: jest.fn(() => []),
  withOrderEffects: jest.fn((msg: string) => msg),
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));

// A lots table is shown once its texts are measured; with no layout engine the sheet gives up after a second.
jest.setTimeout(30000);
const LATER = { timeout: 4000 };

const lot = (id: string, name: string, stock: number, received = 500): Lot => ({ id, name, received, stock });
const stockOf = (grNo: string, name: string) => mockServer.grns.find((grn) => grn.no === grNo)!.lots.find((one) => one.name === name)!;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  setLanguage('en');
  mockFocus.clear();
  mockForm.header = { ...mockForm.header, customer_id: mockCustomerA };
  mockServer.offline = false;
  mockServer.unreadable.clear();
  mockServer.held.clear();
  mockServer.log = [];
  mockServer.grns = [
    { id: 'g-a0298', no: 'A0298', customer: mockCustomerA, lots: [lot('l1', 'Apple', 226), lot('l2', 'Pear', 10)] },
    { id: 'g-a0299', no: 'A0299', customer: mockCustomerA, lots: [lot('l3', 'Mango', 40), lot('l4', 'Guava', 30)] },
    { id: 'g-d0102', no: 'D0102', customer: mockCustomerA, lots: [lot('l5', 'Plum', 20), lot('l6', 'Fig', 25)] },
    { id: 'g-b0777', no: 'B0777', customer: mockCustomerB, lots: [lot('l7', 'Date', 60), lot('l8', 'Kiwi', 70)] },
  ];
});
afterEach(() => jest.restoreAllMocks());

const user = () => userEvent.setup({ delay: 0 });
const press = (name: string | RegExp) => user().press(screen.getByRole('button', { name }));
const card = (no: string) => screen.queryByRole('button', { name: new RegExp(`^GRN ${no},`) });
const lotRow = (name: string, stock: number) => screen.queryByRole('button', { name: new RegExp(`^${name}, .*\\b${stock} boxes left$`) });
const findLotRow = (name: string, stock: number) =>
  screen.findByRole('button', { name: new RegExp(`^${name}, .*\\b${stock} boxes left$`) }, LATER);
const sheetTitle = () => screen.queryByRole('header', { name: 'Choose goods' });
const asked = (key: string) => mockServer.log.filter((entry) => entry === key).length;
/** Every GRN's lots have been answered (each card then says what it holds). */
const allRead = (...numbers: string[]) =>
  waitFor(() => numbers.forEach((no) => expect(screen.getByRole('button', { name: new RegExp(`^GRN ${no},.*left`) })).toBeOnTheScreen()), LATER);
/** Long enough for answers to arrive and for the measuring pass to give up. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 1300)));

/** The host view at or above `from` that listens for `handler`: where the native event arrives. */
const nearestWith = (from: ReturnType<typeof screen.getByTestId>, handler: 'onLayout' | 'onContentSizeChange') => {
  let node = from;
  while (!node.props[handler]) node = node.parent!;
  return node;
};
const openChooseGoods = async () => {
  await render(<DispatchItemsStep mode="create" />);
  await press('Add item');
};
const openCard = async (no: string) => {
  await user().press(await screen.findByRole('button', { name: new RegExp(`^GRN ${no},`) }));
};
const viewGrn = async (no: string) => {
  await press(`View GRN ${no}`);
  expect(router.push).toHaveBeenLastCalledWith(`/grn-details/g-${no.toLowerCase()}`);
  expect(sheetTitle()).not.toBeOnTheScreen();
};
/** Back from the GRN details: step 2 is in front again. */
const comeBack = () =>
  act(async () => {
    mockFocus.forEach((callback) => void callback());
  });
/** "Choose goods" with A0298 open, its lots on show and every GRN read. */
const openedA0298 = async () => {
  await openChooseGoods();
  await openCard('A0298');
  await findLotRow('Apple', 226);
  await allRead('A0298', 'A0299', 'D0102');
};

describe('Back from "View GRN"', () => {
  it('reopens "Choose goods" with the same card open and the others closed, at once and with no spinner', async () => {
    await openedA0298();
    await viewGrn('A0298');
    const release = mockServer.hold('list');

    await comeBack();

    expect(sheetTitle()).toBeOnTheScreen();
    expect(lotRow('Apple', 226)).toBeOnTheScreen();
    expect(lotRow('Pear', 10)).toBeOnTheScreen();
    expect(card('A0299')).toBeOnTheScreen();
    expect(lotRow('Mango', 40)).not.toBeOnTheScreen();
    expect(screen.queryByText('Loading GRNs…')).not.toBeOnTheScreen();
    await release();
  });

  it('keeps the pad digits and the prefix, and searches them again the same way', async () => {
    await openChooseGoods();
    await allRead('A0298', 'A0299', 'D0102');
    await press(/^Use GRN prefix D,/);
    await press('Enter GRN digit 2');
    await findLotRow('Plum', 20);
    await viewGrn('D0102');
    mockServer.log = [];

    await comeBack();

    expect(screen.getByRole('search', { name: 'Search GRN number, D2' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Enter GRN digit 2' })).toBeOnTheScreen();
    expect(lotRow('Plum', 20)).toBeOnTheScreen();
    expect(card('A0298')).not.toBeOnTheScreen();
    await waitFor(() => expect(asked('search:D%2%')).toBe(1));
    await settle();
    expect(card('D0102')).toBeOnTheScreen();
    expect(card('A0298')).not.toBeOnTheScreen();
  });

  it('keeps the typed item text and the keyboard mode', async () => {
    await openChooseGoods();
    await allRead('A0298', 'A0299', 'D0102');
    await press('Type an item or a mark');
    await user().type(screen.getByPlaceholderText('GRN no., item or mark'), 'mango');
    await findLotRow('Mango', 40);
    await viewGrn('A0299');

    await comeBack();

    expect(screen.getByPlaceholderText('GRN no., item or mark')).toHaveDisplayValue('mango');
    expect(screen.getByRole('button', { name: 'Number pad' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Enter GRN digit 2' })).not.toBeOnTheScreen();
    expect(lotRow('Mango', 40)).toBeOnTheScreen();
    expect(card('A0298')).not.toBeOnTheScreen();
    await settle();
    expect(screen.getByPlaceholderText('GRN no., item or mark')).toHaveDisplayValue('mango');
  });

  it('keeps the keyboard mode when nothing has been typed yet', async () => {
    await openedA0298();
    await press('Type an item or a mark');
    await viewGrn('A0298');

    await comeBack();

    expect(screen.getByPlaceholderText('GRN no., item or mark')).toHaveDisplayValue('');
    expect(screen.queryByRole('button', { name: 'Enter GRN digit 2' })).not.toBeOnTheScreen();
  });

  describe('the place in the list', () => {
    const listOf = (no: string) => nearestWith(card(no)!, 'onContentSizeChange');
    const leaveAt = async (offset: number) => {
      await openedA0298();
      await fireEvent.scroll(listOf('A0298'), { nativeEvent: { contentOffset: { x: 0, y: offset } } });
      await viewGrn('A0298');
      const scrollTo = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
      mockServer.offline = true;
      await comeBack();
      await fireEvent(listOf('A0298'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 400 } } });
      return scrollTo;
    };
    const contentHeight = (height: number) => fireEvent(listOf('A0298'), 'contentSizeChange', 400, height);

    it('scrolls back to where it was left, once the list is drawn tall enough, and then leaves it alone', async () => {
      const scrollTo = await leaveAt(300);

      await contentHeight(500);
      expect(scrollTo).toHaveBeenLastCalledWith({ offset: 100, animated: false });
      await contentHeight(2000);
      expect(scrollTo).toHaveBeenLastCalledWith({ offset: 300, animated: false });

      scrollTo.mockClear();
      await contentHeight(2100);
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('does not move the list once the person has started to scroll', async () => {
      const scrollTo = await leaveAt(300);

      await fireEvent(listOf('A0298'), 'scrollBeginDrag');
      await contentHeight(2000);

      expect(scrollTo).not.toHaveBeenCalled();
    });
  });

  it('then lets a lot be chosen, with the stock read after the return', async () => {
    let now = 1000;
    jest.spyOn(performance, 'now').mockImplementation(() => now);
    await openedA0298();
    await viewGrn('A0298');
    stockOf('A0298', 'Apple').stock = 181;
    await comeBack();
    const row = await findLotRow('Apple', 181);

    await fireEvent(nearestWith(row, 'onLayout'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 60 } } });
    now += 1000;
    await user().press(row);

    expect(sheetTitle()).not.toBeOnTheScreen();
    expect(screen.getByTestId('dispatch-items-panel')).toBeOnTheScreen();
    expect(screen.getByText('Apple · GRN A0298')).toBeOnTheScreen();
    expect(screen.getByText('181 in stock')).toBeOnTheScreen();
  });
});

describe('a later opening', () => {
  const expectFresh = async (release: () => Promise<void>) => {
    expect(screen.getByText('Loading GRNs…')).toBeOnTheScreen();
    expect(card('A0298')).not.toBeOnTheScreen();
    await release();
    await screen.findByRole('button', { name: /^GRN A0298,/ });
    expect(screen.getByRole('search', { name: 'Search GRN number, empty' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Apple, / })).not.toBeOnTheScreen();
  };

  it('stays shut on the next return, and "Add item" then opens fresh', async () => {
    await openedA0298();
    await press('Enter GRN digit 8');
    await findLotRow('Apple', 226);
    await viewGrn('A0298');
    await comeBack();
    await press('Close');

    await comeBack();
    expect(sheetTitle()).not.toBeOnTheScreen();

    const release = mockServer.hold('list');
    await press('Add item');
    await expectFresh(release);
  });

  it('after Close without "View GRN" a return opens nothing', async () => {
    await openedA0298();
    await press('Close');

    await comeBack();

    expect(sheetTitle()).not.toBeOnTheScreen();
  });

  it("does not show another customer what was saved for the first one, and the saved state is gone afterwards", async () => {
    await openedA0298();
    await press('Enter GRN digit 8');
    await findLotRow('Apple', 226);
    await viewGrn('A0298');
    mockForm.header = { ...mockForm.header, customer_id: mockCustomerB };
    const releaseOther = mockServer.hold('list');

    await comeBack();

    expect(screen.getByText('Loading GRNs…')).toBeOnTheScreen();
    expect(card('A0298')).not.toBeOnTheScreen();
    await releaseOther();
    expect(await screen.findByRole('button', { name: /^GRN B0777,/ })).toBeOnTheScreen();
    expect(screen.getByRole('search', { name: 'Search GRN number, empty' })).toBeOnTheScreen();

    await press('Close');
    mockForm.header = { ...mockForm.header, customer_id: mockCustomerA };
    const release = mockServer.hold('list');
    await press('Add item');
    await expectFresh(release);
  });
});

describe('reading again after the return', () => {
  it('shows the saved figures until the new ones are ready, then replaces them, never with a spinner', async () => {
    await openedA0298();
    await viewGrn('A0298');
    stockOf('A0298', 'Apple').stock = 173;
    const release = mockServer.hold('lots:A0298');

    await comeBack();
    expect(lotRow('Apple', 226)).toBeOnTheScreen();
    await release();
    // The new figure's width is not measured yet: the saved row is still the one shown, not a hidden table.
    expect(lotRow('Apple', 226)).toBeOnTheScreen();
    expect(screen.queryByText('Loading GRNs…')).not.toBeOnTheScreen();

    expect(await findLotRow('Apple', 173)).toBeOnTheScreen();
    expect(lotRow('Apple', 226)).not.toBeOnTheScreen();
  });

  it('drops an emptied lot and a GRN with no stock left, and lists a GRN that is new', async () => {
    await openedA0298();
    await viewGrn('A0298');
    stockOf('A0298', 'Pear').stock = 0;
    mockServer.grns[1]!.lots.forEach((one) => (one.stock = 0));
    mockServer.grns.push({ id: 'g-a0300', no: 'A0300', customer: mockCustomerA, lots: [lot('l9', 'Lime', 15), lot('l10', 'Melon', 16)] });

    await comeBack();

    await waitFor(() => expect(lotRow('Pear', 10)).not.toBeOnTheScreen(), LATER);
    expect(lotRow('Apple', 226)).toBeOnTheScreen();
    expect(card('A0299')).not.toBeOnTheScreen();
    expect(card('A0300')).toBeOnTheScreen();
  });

  it('reads the open card before the others, and every listed GRN', async () => {
    await openChooseGoods();
    await openCard('D0102');
    await findLotRow('Plum', 20);
    await allRead('A0298', 'A0299', 'D0102');
    await viewGrn('D0102');
    mockServer.log = [];

    await comeBack();

    await waitFor(() => expect(mockServer.log.filter((entry) => entry.startsWith('lots:'))).toHaveLength(3));
    expect(mockServer.log.filter((entry) => entry.startsWith('lots:'))).toEqual(['lots:D0102', 'lots:A0298', 'lots:A0299']);
  });

  it('offline keeps the saved list and lots, with no error and no spinner', async () => {
    await openedA0298();
    await viewGrn('A0298');
    mockServer.offline = true;
    mockServer.log = [];

    await comeBack();
    await waitFor(() => expect(asked('lots:A0298')).toBe(1));
    await settle();

    expect(asked('list')).toBe(1);
    expect(lotRow('Apple', 226)).toBeOnTheScreen();
    expect(lotRow('Pear', 10)).toBeOnTheScreen();
    expect(card('A0299')).toBeOnTheScreen();
    expect(card('D0102')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Use GRN prefix D,/ })).toBeOnTheScreen();
    expect(screen.queryByText(/Couldn't load the GRNs/)).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeOnTheScreen();
    expect(screen.queryByText('Loading GRNs…')).not.toBeOnTheScreen();
  });

  it("keeps one GRN's saved lots when only its own read fails", async () => {
    await openedA0298();
    await viewGrn('A0298');
    mockServer.unreadable.add('A0298');
    stockOf('A0298', 'Apple').stock = 150;
    mockServer.log = [];

    await comeBack();
    await waitFor(() => expect(asked('lots:A0298')).toBe(1));
    await settle();

    expect(lotRow('Apple', 226)).toBeOnTheScreen();
    expect(screen.queryByText(/Couldn't load the GRNs/)).not.toBeOnTheScreen();
  });

  /** Left with A0298 open, returned to offline, then online again with new stock on A0299. */
  const failedThenOnline = async () => {
    await openedA0298();
    await viewGrn('A0298');
    mockServer.offline = true;
    mockServer.log = [];
    await comeBack();
    await waitFor(() => expect(asked('lots:D0102')).toBe(1));
    await settle();
    mockServer.offline = false;
    stockOf('A0299', 'Mango').stock = 33;
    mockServer.log = [];
  };

  it('reads a card whose read failed again when it is opened, showing the saved lots meanwhile', async () => {
    await failedThenOnline();
    const release = mockServer.hold('lots:A0299');

    await openCard('A0299');
    expect(lotRow('Mango', 40)).toBeOnTheScreen();
    await release();

    expect(await findLotRow('Mango', 33)).toBeOnTheScreen();
    expect(asked('lots:A0299')).toBe(1);
  });

  it('reads the saved lots not read yet again on a search', async () => {
    await failedThenOnline();

    await press('Enter GRN digit 9');

    await waitFor(() => expect(asked('lots:A0299')).toBe(1));
    await settle();
    await openCard('A0299');
    expect(await findLotRow('Mango', 33)).toBeOnTheScreen();
  });

  it('reads the saved lots not read yet again when the search is cleared', async () => {
    await openChooseGoods();
    await allRead('A0298', 'A0299', 'D0102');
    await press('Enter GRN digit 8');
    await findLotRow('Apple', 226);
    await viewGrn('A0298');
    mockServer.offline = true;
    mockServer.log = [];
    await comeBack();
    await waitFor(() => expect(asked('lots:D0102')).toBe(1));
    await settle();
    mockServer.offline = false;
    mockServer.log = [];

    await press('Clear search');

    await waitFor(() => expect(asked('lots:D0102')).toBe(1));
    expect(asked('lots:A0299')).toBe(1);
  });

  it('a digit typed while the list is being read again is not overwritten by that older read', async () => {
    await openedA0298();
    await viewGrn('A0298');
    const release = mockServer.hold('list');
    await comeBack();

    await press('Enter GRN digit 8');
    await waitFor(() => expect(card('D0102')).not.toBeOnTheScreen());
    await release();
    await settle();

    expect(screen.getByRole('search', { name: 'Search GRN number, 8' })).toBeOnTheScreen();
    expect(card('A0298')).toBeOnTheScreen();
    expect(card('D0102')).not.toBeOnTheScreen();
  });

  it('left while a search was still being read, searches again and shows its answer', async () => {
    await openedA0298();
    const releaseFirst = mockServer.hold('search');
    await press('Enter GRN digit 9');
    await viewGrn('A0298');
    await releaseFirst();
    mockServer.log = [];
    const release = mockServer.hold('search');

    await comeBack();

    expect(screen.getByRole('search', { name: 'Search GRN number, 9' })).toBeOnTheScreen();
    expect(asked('search:%9%')).toBe(1);
    await release();
    await waitFor(() => expect(card('D0102')).not.toBeOnTheScreen());
    expect(card('A0298')).toBeOnTheScreen();
    expect(card('A0299')).toBeOnTheScreen();
    expect(await findLotRow('Apple', 226)).toBeOnTheScreen();
  });

  it('left while a tapped prefix was still being searched, searches again from the start of the number', async () => {
    await openedA0298();
    const releaseFirst = mockServer.hold('search');
    await press(/^Use GRN prefix D,/);
    await viewGrn('A0298');
    await releaseFirst();
    mockServer.log = [];
    const release = mockServer.hold('search');

    await comeBack();

    expect(screen.getByRole('search', { name: 'Search GRN number, D' })).toBeOnTheScreen();
    expect(asked('search:D%')).toBe(1);
    await release();
    await waitFor(() => expect(card('A0298')).not.toBeOnTheScreen());
    expect(card('D0102')).toBeOnTheScreen();
  });
});

describe('a card tap while a pad search is still being read', () => {
  it('opens and closes the card, and a return shows it as last left', async () => {
    await openedA0298();
    const releaseFirst = mockServer.hold('search');
    await press('Enter GRN digit 9');

    await openCard('A0299');
    expect(await findLotRow('Mango', 40)).toBeOnTheScreen();
    await openCard('A0298');
    expect(lotRow('Apple', 226)).not.toBeOnTheScreen();

    await viewGrn('A0299');
    await releaseFirst();
    await comeBack();

    expect(lotRow('Mango', 40)).toBeOnTheScreen();
    expect(lotRow('Apple', 226)).not.toBeOnTheScreen();
  });
});
