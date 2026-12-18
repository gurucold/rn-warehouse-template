/**
 * WH-642: GRN "Select sender" offers "Add new customer" when nothing matches, and comes back with the new customer
 * chosen. WH-644: the same from "Select customer", and each sheet gets its own result back. The real expo-router stack, GRN step 1, customer sheet, Add customer form, form hook, GRN store and the
 * search and customer services run. Faked: the server's answers, the native bottom sheet (drawn only while open) and
 * the phone's keyboard events.
 */
import React from 'react';
import { Keyboard, Text, TextInput } from 'react-native';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import 'expo-router/build/testing-library/mocks';
import { getMockContext } from 'expo-router/build/testing-library/mock-config';
import { ExpoRoot } from 'expo-router/build/ExpoRoot';
import { router, Stack } from 'expo-router';
import { configureStore } from '@reduxjs/toolkit';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { routerStore } from '@/tests/helpers/routerStore';
import { installHardwareBack } from '@/tests/helpers/hardwareBack';
import grnFormReducer, { loadGRNData, resetForm } from '@/store/slices/grnFormSlice';
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { setCopyOffline } from '@/features/phone-copy/syncEngine';
import { resetSyncSnapshot } from '@/features/phone-copy/syncStore';
import { showAlert } from '@/utils/alert';
import { showToast } from '@/utils/toast';
import { setLanguage } from '@/i18n';
import { resetFacilityRelease, setFacilityRelease } from '@/config/backendFeatures';
import GRNFormStep1 from '../../../app/grn-form/step1';
import GRNEditStep1 from '../../../app/grn-edit/[id]/step1';
import CustomerFormRoute from '../../../app/customer-form';

// react-redux cannot be loaded under Jest here: its three hooks over this test's real store.
jest.mock('react-redux', () => {
  const R = require('react');
  const subscribe = (listener: () => void) => mockStoreNow().subscribe(listener);
  const state = () => mockStoreNow().getState();
  const dispatch = (action: never) => mockStoreNow().dispatch(action);
  return {
    useSelector: (selector: (value: unknown) => unknown) => selector(R.useSyncExternalStore(subscribe, state)),
    useDispatch: () => dispatch,
    useStore: () => mockStoreNow(),
  };
});
const mockStoreNow = () => store;
jest.mock('@/config/supabaseConfig',() => ({ getAuthenticatedClient: jest.fn(), getSessionIdentity: jest.fn() }));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
const mockServer = { origin: 'https://warehouse.example.test', instanceId: 'instance-0001', displayName: 'One', companyName: 'Example' };
jest.mock('@/config/operatorServer', () => ({
  ...jest.requireActual('@/config/operatorServer'),
  getActiveOperatorServer: () => mockServer,
}));
jest.mock('@/store/slices/authSlice', () => ({ forceLogoutOnInvalidToken: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-keyboard-aware-scroll-view', () => ({
  KeyboardAwareScrollView: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock'));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('@/features/grn/components/SupervisorBottomSheet', () => ({ SupervisorBottomSheet: () => null }));
jest.mock('@/components/common/SearchableBottomSheet', () => ({ SearchableBottomSheet: () => null }));
jest.mock('@/components/skeletons/SkeletonBox', () => ({ SkeletonBox: () => null }));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/services/vehicle-suggestion-service', () => ({ getTopVehicleSuggestion: jest.fn(), getVehicleSuggestions: jest.fn(() => Promise.resolve([])) }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));

/** The library reports a close only when its animation ends: while true, that report has not arrived yet. */
let mockHoldCloseReport = false;
jest.mock('@gorhom/bottom-sheet', () => {
  const R = require('react');
  const { TextInput: Input, View } = require('react-native');
  const sheet = R.forwardRef((props: { children?: React.ReactNode; onChange?: (index: number) => void }, ref: unknown) => {
    const [open, setOpen] = R.useState(false);
    const reported = R.useRef(false);
    R.useImperativeHandle(ref, () => ({ expand: () => setOpen(true), close: () => setOpen(false), forceClose: () => setOpen(false) }), []);
    R.useEffect(() => {
      if (reported.current === open) return;
      reported.current = open;
      if (open) props.onChange?.(0);
      else if (!mockHoldCloseReport) props.onChange?.(-1);
    });
    return open ? R.createElement(R.Fragment, null, props.children) : null;
  });
  const list = ({ data, renderItem, ListEmptyComponent, ListHeaderComponent, contentContainerStyle, keyboardShouldPersistTaps }: any) =>
    R.createElement(
      View,
      { testID: 'sheet-list', style: contentContainerStyle, keyboardShouldPersistTaps },
      ListHeaderComponent ?? null,
      data.length ? data.map((item: unknown, index: number) => R.createElement(R.Fragment, { key: index }, renderItem({ item }))) : ListEmptyComponent,
    );
  return { __esModule: true, default: sheet, BottomSheetBackdrop: 'BottomSheetBackdrop', BottomSheetTextInput: Input, BottomSheetFlatList: list };
});

// ---------------------------------------------------------------------------
// The server
// ---------------------------------------------------------------------------
type Row = { id: string; name: string; mobile: string; city?: string; address?: string; active: boolean };
let customers: Row[];
let searchFails: boolean;
let searchHangs: boolean;
let createAnswers: ('saved' | 'no-id' | 'timeout')[];
const digits = (text: string) => text.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
const rpc = jest.fn(async (name: string, args: Record<string, any>) => {
  if (name === 'search_customers') {
    if (searchHangs) return new Promise<never>(() => undefined);
    if (searchFails) return { data: null, error: { code: '', message: 'Network request failed' } };
    const q = String(args.p_search_query).toLowerCase();
    return {
      data: customers.filter((c) => (args.p_include_inactive || c.active) && (c.name.toLowerCase().includes(q) || (digits(q) !== '' && digits(c.mobile).startsWith(digits(q))))),
      error: null,
    };
  }
  if (name === 'create_customer') {
    const answer = createAnswers.shift() ?? 'saved';
    if (answer === 'timeout') return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    const id = `new-${customers.filter((c) => c.id.startsWith('new-')).length + 1}`;
    customers.push({ id, name: args.p_name, mobile: args.p_mobile, city: args.p_city, address: args.p_address, active: true });
    return { data: { success: true, message: '', data: answer === 'no-id' ? {} : { customer_id: id } }, error: null };
  }
  return { data: null, error: null };
});
const from = () => ({
  select: () => ({
    in: async (_column: string, ids: string[]) => ({
      data: customers.filter((c) => ids.includes(c.id)).map((c) => ({ id: c.id, active: c.active, deleted_at: null })),
      error: null,
    }),
  }),
});
const called = (name: string) => rpc.mock.calls.filter(([called_]) => called_ === name);

// ---------------------------------------------------------------------------
// The app
// ---------------------------------------------------------------------------
let role: string;
const makeStore = () => {
  const auth = { userProfile: { id: 'u1', name: 'Asha Fictional', role } };
  const theme = { preference: 'light', brand: 'orange' };
  return configureStore({
    reducer: { grnForm: grnFormReducer, auth: (state = auth) => state, theme: (state = theme) => state },
    middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }),
  });
};
let store: ReturnType<typeof makeStore>;
const header = () => store.getState().grnForm.header;

let backKey: ReturnType<typeof installHardwareBack>;
const keyboard: Record<string, ((event: unknown) => void)[]> = {};
const user = userEvent.setup({ delay: 0, advanceTimers: (ms) => { jest.advanceTimersByTime(ms); } });

const settle = async () => { await act(async () => { await jest.advanceTimersByTimeAsync(2000); }); };
const pathname = () => routerStore.getRouteInfo().pathname;

const mount = async (path = '/grn-form/step1') => {
  store = makeStore();
  if (path.startsWith('/grn-edit')) {
    const empty = grnFormReducer(undefined, resetForm()).header;
    store.dispatch(loadGRNData({
      grnId: 'g1',
      header: {
        ...empty, gr_no: 'A0010', date: '2026-09-30', registration: 'GJ01XX0000', note: 'Bags are wet',
        supervisor_id: 'u1', supervisor_name: 'Asha Fictional', sender_id: 'old', sender_name: 'Old Sender', customer_id: 'old', customer_name: 'Old Sender',
      },
      items: [],
    }));
  }
  const context = getMockContext({
    _layout: () => <Stack screenOptions={{ headerShown: false }} />,
    index: () => <Text>Home</Text>,
    'grn-form/step1': GRNFormStep1,
    'grn-edit/[id]/step1': GRNEditStep1,
    'customer-form': CustomerFormRoute,
    'customer/[id]': () => <Text>Customer page</Text>,
  });
  await render(<ExpoRoot context={context} location={path} />);
  await settle();
};

const searchBox = () => screen.getByLabelText('Search customers');
const sheetIsOpen = () => screen.queryByLabelText('Search customers') !== null;
const addButton = () => screen.queryByRole('button', { name: 'Add new customer' });
const openPicker = async (field: 'Sender' | 'Customer' = 'Sender') => {
  await user.press(screen.getByRole('button', { name: new RegExp(`^${field}, `) }));
  await settle();
};
const searchFor = async (text: string) => {
  await user.clear(searchBox());
  await user.paste(searchBox(), text);
  await settle();
};
const tapAdd = async () => {
  await user.press(screen.getByRole('button', { name: 'Add new customer' }));
  await settle();
};
const toForm = async (search: string) => {
  await openPicker();
  await searchFor(search);
  await tapAdd();
};
const nameInput = () => screen.getByLabelText('Customer name, required');
const mobileInput = () => screen.getByLabelText('Mobile number after plus 91, required');
const fill = async (input: () => ReturnType<typeof nameInput>, text: string) => {
  await user.clear(input());
  await user.paste(input(), text);
};
const save = async () => {
  await user.press(screen.getByRole('button', { name: 'Add customer' }));
  await settle();
};
const goBack = async () => {
  await act(async () => { router.back(); });
  await settle();
};
const lastAlert = () => {
  const [title, message, buttons] = jest.mocked(showAlert).mock.calls.at(-1)!;
  return { title, message, buttons: (buttons ?? []) as { text?: string; onPress?: () => void }[] };
};
const answer = async (text: string) => {
  const button = lastAlert().buttons.find((candidate) => candidate.text === text)!;
  await act(async () => { button.onPress?.(); });
  await settle();
};

beforeEach(async () => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  await AsyncStorage.clear();
  process.env.EXPO_ROUTER_IMPORT_MODE = 'sync';
  setLanguage('en');
  role = 'admin';
  customers = [{ id: 'c1', name: 'Acme Foods', mobile: '9999900308', city: 'Rajkot', active: true }];
  searchFails = false;
  searchHangs = false;
  createAnswers = [];
  mockHoldCloseReport = false;
  jest.mocked(getAuthenticatedClient).mockResolvedValue({ rpc, from } as never);
  Object.keys(keyboard).forEach((key) => delete keyboard[key]);
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, listener: (e: unknown) => void) => {
    (keyboard[event] ??= []).push(listener);
    return { remove: () => { keyboard[event] = keyboard[event].filter((known) => known !== listener); } };
  }) as never);
  for (const level of ['log', 'warn', 'error', 'debug', 'info'] as const) jest.spyOn(console, level).mockImplementation(() => undefined);
  resetSyncSnapshot({ feature: 'on' });
  setCopyOffline(false);
  backKey = installHardwareBack();
});

afterEach(() => {
  backKey.restore();
  setCopyOffline(false);
  resetSyncSnapshot();
  resetFacilityRelease();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('where the button is offered', () => {
  it.each(['admin', 'supervisor'])('is under the no-match message for a %s', async (who) => {
    role = who;
    await mount();
    await openPicker();
    await searchFor('Zeta');
    expect(screen.getByText('No customers match "Zeta"')).toBeOnTheScreen();
    expect(addButton()).toBeOnTheScreen();
  });

  it('is not offered to staff, who keep the message alone', async () => {
    role = 'staff';
    await mount();
    await openPicker();
    await searchFor('Zeta');
    expect(screen.getByText('No customers match "Zeta"')).toBeOnTheScreen();
    expect(addButton()).not.toBeOnTheScreen();
  });

  it('is not there while the search is running', async () => {
    await mount();
    await openPicker();
    searchHangs = true;
    await searchFor('Zeta');
    expect(screen.getByText('Searching…')).toBeOnTheScreen();
    expect(addButton()).not.toBeOnTheScreen();
  });

  it('is not there after a failed search, where Retry stands alone', async () => {
    await mount();
    await openPicker();
    searchFails = true;
    await searchFor('Zeta');
    expect(screen.getByText("Couldn't search customers. Check your connection and try again.")).toBeOnTheScreen();
    expect(screen.getByTestId('customer-search-retry')).toBeOnTheScreen();
    expect(addButton()).not.toBeOnTheScreen();
  });

  it('is not there under matches, or on the sheet before a search', async () => {
    await mount();
    await openPicker();
    expect(screen.getByText('No recent customers', { exact: false })).toBeOnTheScreen();
    expect(addButton()).not.toBeOnTheScreen();
    await searchFor('Acme');
    expect(screen.getByRole('button', { name: 'Acme Foods, Rajkot' })).toBeOnTheScreen();
    expect(addButton()).not.toBeOnTheScreen();
  });

  it('is not there over the recent customers', async () => {
    await AsyncStorage.setItem('recent_customers_u1', JSON.stringify([{ id: 'c1', name: 'Acme Foods', timestamp: 1 }]));
    await mount();
    await openPicker();
    expect(screen.getByRole('button', { name: 'Acme Foods' })).toBeOnTheScreen();
    expect(addButton()).not.toBeOnTheScreen();
  });

  it('is offered by GRN Select customer too', async () => {
    await mount();
    await openPicker('Customer');
    await searchFor('Zeta');
    expect(screen.getByText('No customers match "Zeta"')).toBeOnTheScreen();
    expect(addButton()).toBeOnTheScreen();
  });

  it('offline: says new customers need a connection, in place of the button', async () => {
    await mount();
    await openPicker();
    await searchFor('Zeta');
    await act(async () => { setCopyOffline(true); });
    expect(screen.getByText('New customers need a connection.')).toBeOnTheScreen();
    expect(addButton()).not.toBeOnTheScreen();
  });

  it('reads in Gujarati', async () => {
    setLanguage('gu');
    await mount();
    await user.press(screen.getAllByRole('button').find((b) => b.props.accessibilityHint && /^મોકલનાર/.test(String(b.props.accessibilityLabel)))!);
    await settle();
    await user.paste(screen.getAllByDisplayValue('').at(-1)!, 'Zeta');
    await settle();
    expect(screen.getByRole('button', { name: 'નવા વેપારી ઉમેરો' })).toBeOnTheScreen();
  });
});

describe('the keyboard', () => {
  const room = () => [screen.getByTestId('sheet-list').props.style].flat().reduce((sum, style) => style?.paddingBottom ?? sum, 0);
  const shown = async (height: number) => {
    await act(async () => { keyboard.keyboardDidShow?.forEach((listener) => listener({ endCoordinates: { height } })); });
  };

  it('leaves room under the button for the keyboard, takes it back, and lets one tap reach the button', async () => {
    await mount();
    await openPicker();
    await searchFor('Zeta');
    const without = room();
    await shown(300);
    expect(room()).toBe(without + 300);
    expect(screen.getByTestId('sheet-list').props.keyboardShouldPersistTaps).toBe('handled');
    await act(async () => { keyboard.keyboardDidHide?.forEach((listener) => listener({})); });
    expect(room()).toBe(without);
  });

  it('adds no room under a list of matches', async () => {
    await mount();
    await openPicker();
    await searchFor('Acme');
    const without = room();
    await shown(300);
    expect(room()).toBe(without);
  });
});

describe('to the form and back', () => {
  it('closes the sheet, opens Add customer with the name, and keeps the name out of the route', async () => {
    await mount();
    await toForm('  Zeta Traders  ');
    expect(sheetIsOpen()).toBe(false);
    expect(pathname()).toBe('/customer-form');
    expect(routerStore.getRouteInfo().params).toEqual({});
    expect(nameInput()).toHaveDisplayValue('Zeta Traders');
    expect(mobileInput()).toHaveDisplayValue('');
  });

  it('puts a searched number in Mobile, Gujarati digits read and +91 left out', async () => {
    await mount();
    await toForm('+૯૧ ૯૦૦૦૦ ૦૦૦૯૯');
    expect(mobileInput()).toHaveDisplayValue('90000 00099');
    expect(nameInput()).toHaveDisplayValue('');
  });

  it('left with nothing changed asks nothing and reopens the sheet at the same search', async () => {
    await mount();
    await toForm('Zeta Traders');
    await goBack();
    expect(showAlert).not.toHaveBeenCalled();
    expect(pathname()).toBe('/grn-form/step1');
    expect(searchBox()).toHaveDisplayValue('Zeta Traders');
    expect(addButton()).toBeOnTheScreen();
    expect(header().sender_id).toBe('');
    expect(header().customer_id).toBe('');
  });

  it('left after a change asks first, and Discard reopens the sheet', async () => {
    await mount();
    await toForm('Zeta Traders');
    await fill(nameInput, 'Zeta Traders and Sons');
    await goBack();
    expect(lastAlert().title).toBe('Discard this customer?');
    expect(pathname()).toBe('/customer-form');
    await answer('Discard');
    expect(pathname()).toBe('/grn-form/step1');
    expect(searchBox()).toHaveDisplayValue('Zeta Traders');
  });

  it('Android Back closes the form, not the sheet behind it, even before the sheet reports it is closed', async () => {
    await mount();
    await openPicker();
    await searchFor('Zeta Traders');
    mockHoldCloseReport = true;
    await tapAdd();
    mockHoldCloseReport = false;
    await act(async () => { backKey.press(); });
    await settle();
    expect(pathname()).toBe('/grn-form/step1');
    expect(searchBox()).toHaveDisplayValue('Zeta Traders');
  });

  it('a form opened afterwards from elsewhere is empty and goes to the new customer page', async () => {
    await mount();
    await toForm('Zeta Traders');
    await goBack();
    await user.press(screen.getByRole('button', { name: 'Close' }));
    await act(async () => { router.push('/customer-form'); });
    await settle();
    expect(nameInput()).toHaveDisplayValue('');
    await fill(nameInput, 'Other Stores');
    await fill(mobileInput, '9000000099');
    await save();
    expect(pathname()).toBe('/customer/new-1');
    expect(header().sender_id).toBe('');
  });
});

describe('after Save', () => {
  const focused = () => {
    const spy = jest.spyOn(TextInput.prototype, 'focus');
    return () => (spy.mock.contexts.at(-1) as unknown as { props: { accessibilityLabel?: string } } | undefined)?.props.accessibilityLabel;
  };

  it('returns to the GRN step with the new customer as Sender and Customer, and the cursor in Vehicle registration', async () => {
    await mount();
    await user.paste(screen.getByLabelText('Vehicle registration'), 'GJ01XX0007');
    await toForm('Zeta Traders');
    await fill(mobileInput, '9000000099');
    const lastFocus = focused();
    await save();

    expect(showToast).toHaveBeenCalledWith('Zeta Traders added.');
    expect(pathname()).toBe('/grn-form/step1');
    expect(header()).toMatchObject({
      sender_id: 'new-1', sender_name: 'Zeta Traders', customer_id: 'new-1', customer_name: 'Zeta Traders', registration: 'GJ01XX0007',
    });
    expect(screen.getByRole('button', { name: 'Sender, Zeta Traders' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Customer, Zeta Traders' })).toBeOnTheScreen();
    expect(sheetIsOpen()).toBe(false);
    expect(lastFocus()).toBe('Vehicle registration');
    // Chosen by the id the save gave, with no new search for it: the sheet's search ran once, the form's two checks after it.
    expect(called('search_customers')).toHaveLength(3);

    await openPicker();
    expect(screen.getByRole('button', { name: 'Zeta Traders' })).toBeOnTheScreen();
  });

  it('keeps everything else of an edited GRN, which now carries that customer', async () => {
    await mount('/grn-edit/g1/step1');
    const before = header();
    await toForm('Zeta Traders');
    await fill(mobileInput, '9000000099');
    await save();

    expect(pathname()).toBe('/grn-edit/g1/step1');
    expect(header()).toEqual({ ...before, sender_id: 'new-1', sender_name: 'Zeta Traders', customer_id: 'new-1', customer_name: 'Zeta Traders' });
  });

  it('with no id in the answer, reopens the sheet at the same search and chooses nothing', async () => {
    createAnswers = ['no-id'];
    await mount();
    await toForm('Zeta Traders');
    await fill(mobileInput, '9000000099');
    await save();

    expect(pathname()).toBe('/grn-form/step1');
    expect(searchBox()).toHaveDisplayValue('Zeta Traders');
    expect(header().sender_id).toBe('');
    expect(screen.getByRole('button', { name: /^Zeta Traders/ })).toBeOnTheScreen();
  });

  it('a save that times out stays on the form, and a later save still comes back chosen', async () => {
    createAnswers = ['timeout'];
    await mount();
    await toForm('Zeta Traders');
    await fill(mobileInput, '9000000099');
    await save();
    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(pathname()).toBe('/customer-form');
    expect(header().sender_id).toBe('');

    await save();
    expect(pathname()).toBe('/grn-form/step1');
    expect(header()).toMatchObject({ sender_id: 'new-1', customer_id: 'new-1' });
  });
});

describe('when the customer exists already', () => {
  it('a duplicate name offers the existing customer, and Back from their page reopens the sheet', async () => {
    await mount();
    await toForm('Zeta Traders');
    await fill(nameInput, 'Acme Foods');
    await fill(mobileInput, '9000000099');
    await save();
    expect(lastAlert().title).toBe('Acme Foods already exists');
    await answer('Open customer');
    expect(pathname()).toBe('/customer/c1');
    await goBack();
    expect(pathname()).toBe('/grn-form/step1');
    expect(searchBox()).toHaveDisplayValue('Zeta Traders');
    expect(header().sender_id).toBe('');
    expect(called('create_customer')).toHaveLength(0);
  });

  it('a duplicate mobile is refused under the field; leaving reopens the sheet', async () => {
    await mount();
    await toForm('Zeta Traders');
    await fill(mobileInput, '9999900308');
    await save();
    expect(screen.getByText('Acme Foods already uses this mobile number. Use a different number.')).toBeOnTheScreen();
    expect(called('create_customer')).toHaveLength(0);
    await goBack();
    await answer('Discard');
    expect(searchBox()).toHaveDisplayValue('Zeta Traders');
    expect(header().sender_id).toBe('');
  });

  it('a deactivated customer opened and activated is then found by the same search', async () => {
    customers = [{ id: 'c9', name: 'Zeta Traders', mobile: '9999900999', city: 'Surat', active: false }];
    await mount();
    await toForm('Zeta Traders');
    await fill(mobileInput, '9000000099');
    await save();
    expect(lastAlert().title).toBe('Zeta Traders is deactivated');
    await answer('Open customer');
    customers[0].active = true;
    await goBack();
    await user.press(screen.getByRole('button', { name: 'Zeta Traders, Surat' }));
    await settle();
    expect(header()).toMatchObject({ sender_id: 'c9', customer_id: 'c9' });
  });
});

describe('from Select customer (WH-644)', () => {
  const sheetTitled = (title: 'Select sender' | 'Select customer') => screen.queryByRole('header', { name: title });
  const toFormFromCustomer = async (search: string) => {
    await openPicker('Customer');
    await searchFor(search);
    await tapAdd();
  };
  const closeTheSheet = async () => {
    await user.press(screen.getByRole('button', { name: 'Close' }));
    await settle();
  };

  it.each(['/grn-form/step1', '/grn-edit/g1/step1'])(
    'Save on %s chooses the new customer as a pick there does: the cursor goes nowhere and the keyboard closes',
    async (path) => {
      await mount(path);
      const before = header();
      await toFormFromCustomer('Zeta Traders');
      expect(nameInput()).toHaveDisplayValue('Zeta Traders');
      await fill(mobileInput, '9000000099');
      const focus = jest.spyOn(TextInput.prototype, 'focus');
      const dismiss = jest.spyOn(Keyboard, 'dismiss');
      await save();

      expect(pathname()).toBe(path);
      expect(header()).toEqual({ ...before, sender_id: 'new-1', sender_name: 'Zeta Traders', customer_id: 'new-1', customer_name: 'Zeta Traders' });
      expect(screen.getByRole('button', { name: 'Customer, Zeta Traders' })).toBeOnTheScreen();
      expect(sheetIsOpen()).toBe(false);
      expect(focus.mock.contexts.map((input) => (input as unknown as { props: { accessibilityLabel?: string } }).props.accessibilityLabel))
        .not.toContain('Vehicle registration');
      expect(dismiss).toHaveBeenCalled();
    },
  );

  it('left without saving reopens Select customer, not Select sender, at the same search', async () => {
    await mount();
    await toFormFromCustomer('Zeta Traders');
    await goBack();

    expect(pathname()).toBe('/grn-form/step1');
    expect(sheetTitled('Select customer')).toBeOnTheScreen();
    expect(sheetTitled('Select sender')).not.toBeOnTheScreen();
    expect(searchBox()).toHaveDisplayValue('Zeta Traders');
    expect(header().customer_id).toBe('');
  });

  it('with no id in the answer, reopens Select customer and chooses nothing', async () => {
    createAnswers = ['no-id'];
    await mount();
    await toFormFromCustomer('Zeta Traders');
    await fill(mobileInput, '9000000099');
    await save();

    expect(sheetTitled('Select customer')).toBeOnTheScreen();
    expect(sheetTitled('Select sender')).not.toBeOnTheScreen();
    expect(searchBox()).toHaveDisplayValue('Zeta Traders');
    expect(header().customer_id).toBe('');
  });

  it('one after the other in the same GRN, each request goes back to the sheet it came from', async () => {
    await mount();
    await toForm('Yankee Stores');
    await goBack();
    expect(sheetTitled('Select sender')).toBeOnTheScreen();
    await closeTheSheet();

    await toFormFromCustomer('Zeta Traders');
    await goBack();
    expect(sheetTitled('Select customer')).toBeOnTheScreen();
    expect(sheetTitled('Select sender')).not.toBeOnTheScreen();
    await closeTheSheet();

    await toForm('Yankee Stores');
    await goBack();
    expect(sheetTitled('Select sender')).toBeOnTheScreen();
    expect(sheetTitled('Select customer')).not.toBeOnTheScreen();
    await closeTheSheet();

    await toFormFromCustomer('Zeta Traders');
    await fill(mobileInput, '9000000099');
    await save();
    expect(header()).toMatchObject({ sender_id: 'new-1', customer_id: 'new-1' });
    expect(sheetIsOpen()).toBe(false);

    await toForm('Yankee Stores');
    await fill(mobileInput, '9000000098');
    await save();
    expect(header()).toMatchObject({ sender_id: 'new-2', sender_name: 'Yankee Stores', customer_id: 'new-2' });
    expect(sheetIsOpen()).toBe(false);
  });

  it('offline: says new customers need a connection, in place of the button', async () => {
    await mount();
    await openPicker('Customer');
    await searchFor('Zeta');
    await act(async () => { setCopyOffline(true); });
    expect(screen.getByText('New customers need a connection.')).toBeOnTheScreen();
    expect(addButton()).not.toBeOnTheScreen();
  });
});

describe('staff (WH-643)', () => {
  const serverAt = (schemaHead: string) => setFacilityRelease(mockServer, { schemaHead });
  beforeEach(() => {
    role = 'staff';
    serverAt('00000000000280_staff_add_customer.sql');
  });

  it.each(['Sender', 'Customer'] as const)('is offered the button by Select %s', async (field) => {
    await mount();
    await openPicker(field);
    await searchFor('Zeta');
    expect(screen.getByText('No customers match "Zeta"')).toBeOnTheScreen();
    expect(addButton()).toBeOnTheScreen();
  });

  it.each(['Sender', 'Customer'] as const)('is not offered it by Select %s on a server at migration 279', async (field) => {
    serverAt('00000000000279_x');
    await mount();
    await openPicker(field);
    await searchFor('Zeta');
    expect(screen.getByText('No customers match "Zeta"')).toBeOnTheScreen();
    expect(addButton()).not.toBeOnTheScreen();
  });

  it.each(['Sender', 'Customer'] as const)('saves from Select %s and is back on the GRN with the new customer chosen', async (field) => {
    await mount();
    await openPicker(field);
    await searchFor('Zeta Traders');
    await tapAdd();
    await fill(mobileInput, '9000000099');
    await save();

    expect(called('create_customer')).toHaveLength(1);
    expect(pathname()).toBe('/grn-form/step1');
    expect(header()).toMatchObject({ sender_id: 'new-1', sender_name: 'Zeta Traders', customer_id: 'new-1', customer_name: 'Zeta Traders' });
  });

  it('with no id in the answer, is back at the sheet, not on a customer page', async () => {
    createAnswers = ['no-id'];
    await mount();
    await toForm('Zeta Traders');
    await fill(mobileInput, '9000000099');
    await save();

    expect(pathname()).toBe('/grn-form/step1');
    expect(searchBox()).toHaveDisplayValue('Zeta Traders');
    expect(header().sender_id).toBe('');
  });

  it('a save on a form no sheet asked for goes back, not to the new customer page', async () => {
    await mount();
    await act(async () => { router.push('/customer-form'); });
    await settle();
    await fill(nameInput, 'Other Stores');
    await fill(mobileInput, '9000000099');
    await save();

    expect(called('create_customer')).toHaveLength(1);
    expect(pathname()).toBe('/grn-form/step1');
    expect(screen.queryByText('Customer page')).not.toBeOnTheScreen();
    expect(header().sender_id).toBe('');
  });

  /** The three ways the form finds that the customer exists. */
  const found = {
    'an active customer with the name': {
      existing: { id: 'c1', name: 'Acme Foods', mobile: '9999900308', active: true },
      name: 'Acme Foods',
      mobile: '9000000099',
    },
    'a deactivated customer with the name': {
      existing: { id: 'c9', name: 'Zeta Traders', mobile: '9999900999', active: false },
      name: 'Zeta Traders',
      mobile: '9000000099',
    },
    'a deactivated customer with the mobile number': {
      existing: { id: 'c9', name: 'Old Depot', mobile: '9999900999', active: false },
      name: 'Zeta Traders',
      mobile: '9999900999',
    },
  };
  type Case = keyof typeof found;
  const saveOver = async (which: Case, language: 'en' | 'gu' = 'en') => {
    const { existing, name, mobile } = found[which];
    customers = [existing];
    await mount();
    await toForm('Zeta Traders');
    await fill(nameInput, name);
    await fill(mobileInput, mobile);
    const button = screen.getByRole('button', { name: 'Add customer' });
    await act(async () => { setLanguage(language); });
    await user.press(button);
    await settle();
  };
  const dialog = () => {
    const { title, message, buttons } = lastAlert();
    return { title, message, buttons: buttons.map((button) => button.text) };
  };

  it.each<[Case, 'en' | 'gu', string, string, string[]]>([
    [
      'an active customer with the name', 'en', 'Acme Foods already exists',
      'It has the mobile number +91 99999 00308. Go back and search for it, or change the name.',
      ['Cancel'],
    ],
    [
      'a deactivated customer with the name', 'en', 'Zeta Traders is deactivated',
      'Ask an administrator or a supervisor to activate it again, or use a different name for a new customer.',
      ['Cancel', 'Use a different name'],
    ],
    [
      'a deactivated customer with the mobile number', 'en', 'Old Depot is deactivated',
      'Ask an administrator or a supervisor to activate it again, or add a new customer?',
      ['Cancel', 'Add new customer'],
    ],
    [
      'an active customer with the name', 'gu', 'Acme Foods પહેલેથી છે',
      'તેમનો મોબાઇલ નંબર +91 99999 00308 છે. પાછા જઈને તેમને શોધો, અથવા નામ બદલો.',
      ['રદ કરો'],
    ],
    [
      'a deactivated customer with the name', 'gu', 'Zeta Traders નિષ્ક્રિય છે',
      'તેમને ફરી સક્રિય કરવા એડમિન અથવા સુપરવાઇઝરને કહો, અથવા નવા વેપારી માટે અલગ નામ વાપરો.',
      ['રદ કરો', 'અલગ નામ વાપરો'],
    ],
    [
      'a deactivated customer with the mobile number', 'gu', 'Old Depot નિષ્ક્રિય છે',
      'તેમને ફરી સક્રિય કરવા એડમિન અથવા સુપરવાઇઝરને કહો, કે નવા વેપારી ઉમેરવા છે?',
      ['રદ કરો', 'નવા વેપારી ઉમેરો'],
    ],
  ])('is told of %s in %s, with no way to open it', async (which, language, title, message, buttons) => {
    await saveOver(which, language);

    expect(dialog()).toEqual({ title, message, buttons });
    expect(called('create_customer')).toHaveLength(0);
    expect(pathname()).toBe('/customer-form');
  });

  it('can still add a new customer beside a deactivated one with the same mobile number', async () => {
    await saveOver('a deactivated customer with the mobile number');
    await answer('Add new customer');

    expect(pathname()).toBe('/grn-form/step1');
    expect(header()).toMatchObject({ sender_id: 'new-1', sender_name: 'Zeta Traders' });
  });

  it.each<[Case, string, string[]]>([
    [
      'an active customer with the name',
      'It has the mobile number +91 99999 00308. The name must be different. Open it, or change the name.',
      ['Cancel', 'Open customer'],
    ],
    [
      'a deactivated customer with the name',
      'Open it to activate it again, or use a different name for a new customer.',
      ['Cancel', 'Open customer', 'Use a different name'],
    ],
    [
      'a deactivated customer with the mobile number',
      'Open it to activate it again, or add a new customer?',
      ['Cancel', 'Open customer', 'Add new customer'],
    ],
  ])('a supervisor is still offered to open %s', async (which, message, buttons) => {
    role = 'supervisor';
    await saveOver(which);

    expect(dialog()).toMatchObject({ message, buttons });
  });
});
