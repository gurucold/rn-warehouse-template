/**
 * WH-647: similar names in the customer sheet and the Customer filter picker. Real: both components, the customer picker
 * source, the search service, the release table and the texts. Faked at the edge: the server's replies.
 */
import React, { useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { CustomerSearchBottomSheet, type CustomerSearchBottomSheetProps } from '../CustomerSearchBottomSheet';
import { OptionPicker } from '@/features/filters/components/editors/OptionPicker';
import { customerSource } from '@/features/filters/pickerSources';
import { resetFacilityRelease, setFacilityRelease } from '@/config/backendFeatures';
import type { FilterContext, PickedOption, PickerField } from '@/features/filters/types';
import { setLanguage } from '@/i18n';

const mockState = { theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'admin', name: 'Asha Fictional' } } };
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/slices/authSlice', () => ({ forceLogoutOnInvalidToken: jest.fn() }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock'));

const mockServer = { origin: 'https://warehouse.example.test', instanceId: 'instance-a' };
jest.mock('@/config/operatorServer', () => ({
  ...jest.requireActual('@/config/operatorServer'),
  getActiveOperatorServer: () => mockServer,
}));

type Reply = { data: unknown; error: unknown };
const mockRpc = jest.fn<Promise<Reply>, [string, Record<string, unknown>]>();
jest.mock('@/config/supabaseConfig', () => {
  // The picker's first page is a direct table read: empty here.
  const query = { select: () => query, order: () => query, limit: async () => ({ data: [], error: null }) };
  const client = async () => ({ rpc: (name: string, args: Record<string, unknown>) => mockRpc(name, args), from: () => query });
  return { getAuthenticatedClient: client, getSupabaseClient: client };
});

// The native sheet as a plain box; its list draws the header, the rows or the empty state, and the footer, in that order.
jest.mock('@gorhom/bottom-sheet', () => {
  const R = require('react');
  const sheet = R.forwardRef((props: { children?: React.ReactNode }, ref: unknown) => {
    R.useImperativeHandle(ref, () => ({ expand: jest.fn(), close: jest.fn(), forceClose: jest.fn() }));
    return R.createElement(R.Fragment, null, props.children);
  });
  return {
    __esModule: true,
    default: sheet,
    BottomSheetBackdrop: 'BottomSheetBackdrop',
    BottomSheetTextInput: require('react-native').TextInput,
    BottomSheetFlatList: (p: {
      data: unknown[]; renderItem: (x: { item: unknown }) => React.ReactNode;
      ListHeaderComponent?: React.ReactNode; ListFooterComponent?: React.ReactNode; ListEmptyComponent?: React.ReactNode;
    }) => R.createElement(
      R.Fragment, null, p.ListHeaderComponent,
      p.data.length ? p.data.map((item, index) => R.createElement(R.Fragment, { key: index }, p.renderItem({ item }))) : p.ListEmptyComponent,
      p.ListFooterComponent
    ),
  };
});

const patel = { id: 's1', name: 'Ramesh Patel', city: 'Deesa' };
const patil = { id: 's2', name: 'Ramesh Patil', city: 'Palanpur' };
const ok = (data: unknown): Reply => ({ data, error: null });
/** The server's replies, by the searched text: what the exact search finds, and what the similar one does. */
let exact: (text: string) => Reply | Promise<Reply>;
let similar: (text: string) => Reply | Promise<Reply>;
const askedSimilar = () => mockRpc.mock.calls.filter(([name]) => name === 'search_similar_customers').map(([, args]) => args);

let announce: jest.SpyInstance;
const user = userEvent.setup({ delay: 0 });

beforeEach(() => {
  jest.clearAllMocks();
  exact = () => ok([]);
  similar = () => ok([patel, patil]);
  mockRpc.mockImplementation(async (name, args) =>
    (name === 'search_similar_customers' ? similar : exact)(String(args.p_search_query)));
  setFacilityRelease(mockServer, { schemaHead: '00000000000281_fictional' });
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => undefined);
  for (const method of ['warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => undefined);
});
afterEach(() => {
  setLanguage('en');
  resetFacilityRelease();
  jest.restoreAllMocks();
});

const noMatch = (text: string) => `No customers match "${text}"`;
const rowNames = (role: 'button' | 'checkbox') =>
  screen.queryAllByRole(role, { name: /Ramesh/ }).map(node => node.props.accessibilityLabel as string);
function held() {
  let release!: (reply: Reply) => void;
  const promise = new Promise<Reply>(resolve => { release = resolve; });
  return { promise, release };
}

describe('the customer sheet', () => {
  const onSelect = jest.fn();
  const onAddNew = jest.fn();
  const open = (props: Partial<CustomerSearchBottomSheetProps> = {}) =>
    render(<CustomerSearchBottomSheet onSelect={onSelect} {...props} />);
  const type = (text: string) => user.paste(screen.getByLabelText('Search customers'), text);
  const addButton = () => screen.queryByRole('button', { name: 'Add new customer' });

  it('lists the similar names under the no-match line, says so once, and chooses none', async () => {
    await open();
    await type('Ramesh Patl');
    expect(await screen.findByRole('header', { name: 'Similar names' })).toHaveTextContent('SIMILAR NAMES');
    expect(screen.getByText(noMatch('Ramesh Patl'))).toBeOnTheScreen();
    expect(rowNames('button')).toEqual(['Ramesh Patel, Deesa', 'Ramesh Patil, Palanpur']);
    expect(screen.queryByText('Try fewer letters or another spelling.')).not.toBeOnTheScreen();
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith('No customers match "Ramesh Patl". 2 similar names.', { queue: true });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('chooses a single similar name only when it is tapped', async () => {
    similar = () => ok([patel]);
    await open();
    await type('Ramesh Patl');
    const row = await screen.findByRole('button', { name: 'Ramesh Patel, Deesa' });
    expect(announce).toHaveBeenCalledWith('No customers match "Ramesh Patl". 1 similar name.', { queue: true });
    expect(onSelect).not.toHaveBeenCalled();
    await user.press(row);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 's1', name: 'Ramesh Patel' }));
  });

  it('shows the heading and the announcement in Gujarati', async () => {
    setLanguage('gu');
    await open();
    await user.paste(screen.getByLabelText('વેપારી શોધો'), 'Ramesh Patl');
    expect(await screen.findByRole('header', { name: 'મળતાં આવતાં નામ' })).toHaveTextContent('મળતાં આવતાં નામ');
    expect(announce).toHaveBeenCalledWith('"Ramesh Patl" સાથે મળતો કોઈ વેપારી નથી. ૨ મળતાં આવતાં નામ.', { queue: true });
  });

  it('keeps "searching" until the similar names are in', async () => {
    const reply = held();
    similar = () => reply.promise;
    await open();
    await type('Ramesh Patl');
    await waitFor(() => expect(askedSimilar()).toHaveLength(1));
    expect(screen.getByText('Searching…')).toBeOnTheScreen();
    expect(screen.queryByText(noMatch('Ramesh Patl'))).not.toBeOnTheScreen();
    await act(async () => { reply.release(ok([patel])); });
    expect(await screen.findByRole('button', { name: 'Ramesh Patel, Deesa' })).toBeOnTheScreen();
  });

  it('never lets the similar names of an older search replace a newer answer', async () => {
    const older = held();
    similar = () => older.promise;
    exact = text => ok(text === 'Ramesh' ? [patil] : []);
    await open();
    await type('Ramesx');
    await waitFor(() => expect(askedSimilar()).toHaveLength(1));
    await type('Ramesh');
    expect(await screen.findByRole('button', { name: 'Ramesh Patil, Palanpur' })).toBeOnTheScreen();
    await act(async () => { older.release(ok([patel])); });
    expect(rowNames('button')).toEqual(['Ramesh Patil, Palanpur']);
    expect(screen.queryByRole('header', { name: 'Similar names' })).not.toBeOnTheScreen();
    expect(announce).not.toHaveBeenCalled();
  });

  it('asks for none when the exact search finds a customer', async () => {
    exact = () => ok([patel]);
    await open();
    await type('Ramesh');
    expect(await screen.findByRole('button', { name: 'Ramesh Patel, Deesa' })).toBeOnTheScreen();
    expect(askedSimilar()).toEqual([]);
    expect(screen.queryByRole('header', { name: 'Similar names' })).not.toBeOnTheScreen();
  });

  it('asks for none after a search that failed', async () => {
    exact = () => ({ data: null, error: { message: 'down' } });
    await open();
    await type('Ramesh Patl');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeOnTheScreen();
    expect(askedSimilar()).toEqual([]);
  });

  it.each([
    ['there is none similar', () => { similar = () => ok([]); }],
    ['reading them fails', () => { similar = () => ({ data: null, error: { message: 'down' } }); }],
    ['the server is below schema 281', () => { setFacilityRelease(mockServer, { schemaHead: '00000000000280_fictional' }); }],
  ])('shows the no-match state as before when %s', async (_, arrange) => {
    arrange();
    await open({ onAddNew });
    await type('Ramesh Patl');
    expect(await screen.findByText('Try fewer letters or another spelling.')).toBeOnTheScreen();
    expect(screen.getByText(noMatch('Ramesh Patl'))).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Similar names' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: 'Add new customer' })).toHaveLength(1);
    expect(announce).not.toHaveBeenCalled();
  });

  it('puts "Add new customer" below the similar names and carries the searched text to it', async () => {
    await open({ onAddNew });
    await type('Ramesh Patl');
    await screen.findByRole('header', { name: 'Similar names' });
    const names = screen.getAllByRole('button', { name: /Ramesh|Add new customer/ });
    expect(names).toHaveLength(3);
    expect(names[2]).toBe(addButton());
    await user.press(names[2]);
    expect(onAddNew).toHaveBeenCalledWith('Ramesh Patl');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('has no "Add new customer" where the sheet does not offer it (Dispatch, Orders)', async () => {
    await open();
    await type('Ramesh Patl');
    expect(await screen.findByRole('header', { name: 'Similar names' })).toBeOnTheScreen();
    expect(addButton()).not.toBeOnTheScreen();
  });

  it('shows a deactivated similar name, tagged, where the sheet lists deactivated customers', async () => {
    similar = () => ok([{ ...patel, active: false }]);
    await open({ includeInactive: true });
    await type('Ramesh Patl');
    expect(await screen.findByRole('button', { name: 'Ramesh Patel, Deesa, Deactivated' })).toBeEnabled();
    expect(askedSimilar()).toEqual([{ p_search_query: 'Ramesh Patl', p_limit: 5, p_include_inactive: true }]);
  });

  it('does not ask for deactivated customers in the GRN sheet', async () => {
    await open();
    await type('Ramesh Patl');
    await screen.findByRole('header', { name: 'Similar names' });
    expect(askedSimilar()).toEqual([{ p_search_query: 'Ramesh Patl', p_limit: 5 }]);
  });
});

describe('the Customer filter picker', () => {
  const field: PickerField = { kind: 'picker', key: 'customers', label: 'Customer', icon: 'account-outline', noun: ['customer', 'customers'], source: customerSource };
  const staff: FilterContext = { role: 'staff', isWarehouseRole: true, assignedCustomers: [] };
  const onChange = jest.fn();
  function Picker({ chosen = [], ctx = staff }: { chosen?: PickedOption[]; ctx?: FilterContext }) {
    const [value, setValue] = useState(chosen);
    return <OptionPicker field={field} ctx={ctx} value={value} onChange={next => { onChange(next); setValue(next as PickedOption[]); }} />;
  }
  const type = (text: string) => user.paste(screen.getByLabelText('Search customers'), text);
  const headers = () => screen.queryAllByRole('header').map(node => node.props.children as string);

  it('lists the similar names, unticked, under the no-match message and "Similar names"', async () => {
    await render(<Picker />);
    await type('Ramesh Patl');
    expect(await screen.findByRole('header', { name: 'Similar names' })).toBeOnTheScreen();
    expect(screen.getByText('No customers match "Ramesh Patl".')).toBeOnTheScreen();
    expect(rowNames('checkbox')).toEqual(['Ramesh Patel, Deesa', 'Ramesh Patil, Palanpur']);
    expect(screen.queryByRole('checkbox', { checked: true })).not.toBeOnTheScreen();
    expect(announce).toHaveBeenCalledWith('No customers match "Ramesh Patl". 2 similar names.', { queue: true });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('leaves a single similar name unticked until it is tapped', async () => {
    similar = () => ok([patel]);
    await render(<Picker />);
    await type('Ramesh Patl');
    const row = await screen.findByRole('checkbox', { name: 'Ramesh Patel, Deesa', checked: false });
    expect(onChange).not.toHaveBeenCalled();
    await user.press(row);
    expect(onChange).toHaveBeenCalledWith([{ id: 's1', label: 'Ramesh Patel', detail: 'Deesa' }]);
  });

  it('does not repeat a customer already chosen, nor count it', async () => {
    await render(<Picker chosen={[{ id: 's1', label: 'Ramesh Patel', detail: 'Deesa' }]} />);
    await type('Ramesh Patl');
    expect(await screen.findByRole('header', { name: 'Similar names' })).toBeOnTheScreen();
    expect(headers()).toEqual(['Selected (1)', 'Similar names']);
    expect(rowNames('checkbox')).toEqual(['Ramesh Patel, Deesa', 'Ramesh Patil, Palanpur']);
    expect(announce).toHaveBeenCalledWith('No customers match "Ramesh Patl". 1 similar name.', { queue: true });
  });

  it('shows no heading when every similar name is already chosen', async () => {
    similar = () => ok([patel]);
    await render(<Picker chosen={[{ id: 's1', label: 'Ramesh Patel', detail: 'Deesa' }]} />);
    await type('Ramesh Patl');
    await waitFor(() => expect(askedSimilar()).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Clear search' })).toBeOnTheScreen());
    expect(headers()).toEqual(['Selected (1)']);
    expect(rowNames('checkbox')).toEqual(['Ramesh Patel, Deesa']);
    expect(announce).not.toHaveBeenCalled();
  });

  it('shows "No match" only after the similar names are in', async () => {
    const reply = held();
    similar = () => reply.promise;
    await render(<Picker />);
    await type('Ramesh Patl');
    await waitFor(() => expect(askedSimilar()).toHaveLength(1));
    expect(screen.queryByText('No customers match "Ramesh Patl".')).not.toBeOnTheScreen();
    await act(async () => { reply.release(ok([])); });
    expect(await screen.findByText('No customers match "Ramesh Patl".')).toBeOnTheScreen();
    expect(headers()).toEqual([]);
  });

  it('never lets the similar names of an older search replace a newer answer', async () => {
    const older = held();
    similar = () => older.promise;
    exact = text => ok(text === 'Ramesh' ? [patil] : []);
    await render(<Picker />);
    await type('Ramesx');
    await waitFor(() => expect(askedSimilar()).toHaveLength(1));
    await type('Ramesh');
    expect(await screen.findByRole('checkbox', { name: 'Ramesh Patil, Palanpur' })).toBeOnTheScreen();
    await act(async () => { older.release(ok([patel])); });
    expect(rowNames('checkbox')).toEqual(['Ramesh Patil, Palanpur']);
    expect(headers()).toEqual([]);
    expect(announce).not.toHaveBeenCalled();
  });

  it('asks for none when the exact search finds a customer, or fails', async () => {
    exact = () => ok([patel]);
    await render(<Picker />);
    await type('Ramesh');
    expect(await screen.findByRole('checkbox', { name: 'Ramesh Patel, Deesa' })).toBeOnTheScreen();
    exact = () => ({ data: null, error: { message: 'down' } });
    await type('Ramesh Patl');
    expect(await screen.findByText("Couldn't load customers. Check your connection and try again.")).toBeOnTheScreen();
    expect(askedSimilar()).toEqual([]);
  });

  it('asks for none for a customer account', async () => {
    await render(<Picker ctx={{ role: 'customer', isWarehouseRole: false, assignedCustomers: [{ id: 'c1', label: 'Own Traders' }] }} />);
    await type('Ramesh Patl');
    expect(await screen.findByText('No customers match "Ramesh Patl".')).toBeOnTheScreen();
    expect(mockRpc).not.toHaveBeenCalled();
  });
});
