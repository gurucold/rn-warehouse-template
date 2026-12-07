/**
 * WH-120: the "RECENT CUSTOMERS" list is checked against each customer's current state, through the real customer
 * service (only the server's answer to the customers read is faked). A deleted customer is left out; a deactivated
 * one shows the "Deactivated" tag and cannot be picked on the GRN pickers, but can on the dispatch and order pickers.
 */
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { CustomerSearchBottomSheet, type CustomerSearchBottomSheetRef } from '../CustomerSearchBottomSheet';
import { RecentCustomersService } from '@/services/recent-customers-service';
import { getAuthenticatedClient } from '@/config/supabaseConfig';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1' } } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn(), getSessionIdentity: jest.fn() }));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/slices/authSlice', () => ({ forceLogoutOnInvalidToken: jest.fn() }));
jest.mock('@/services/recent-customers-service', () => ({
  RecentCustomersService: { getRecentCustomers: jest.fn(), addRecentCustomer: jest.fn(() => Promise.resolve()) },
}));
jest.mock('@gorhom/bottom-sheet', () => {
  const ReactMock = require('react');
  const sheet = ReactMock.forwardRef((props: object, ref: unknown) => {
    ReactMock.useImperativeHandle(ref, () => ({ expand: jest.fn(), close: jest.fn(), forceClose: jest.fn() }));
    return ReactMock.createElement('BottomSheet', props, (props as { children?: unknown }).children);
  });
  return {
    __esModule: true,
    default: sheet,
    BottomSheetBackdrop: 'BottomSheetBackdrop',
    BottomSheetTextInput: require('react-native').TextInput,
    BottomSheetFlatList: ({ data, renderItem }: { data: unknown[]; renderItem: (p: { item: unknown }) => React.ReactNode }) =>
      ReactMock.createElement('BottomSheetFlatList', { data }, data.map((item, index) => ReactMock.createElement(ReactMock.Fragment, { key: index }, renderItem({ item })))),
  };
});

const recent = [
  { id: 'c-live', name: 'Live Traders', timestamp: 3 },
  { id: 'c-off', name: 'Deactivated Traders', timestamp: 2 },
  { id: 'c-gone', name: 'Deleted Traders', timestamp: 1 },
];
const rows = [
  { id: 'c-live', active: true, deleted_at: null },
  { id: 'c-off', active: false, deleted_at: null },
  { id: 'c-gone', active: false, deleted_at: '2026-10-01T00:00:00+00:00' },
];

const inIds = jest.fn();
let selected: jest.Mock;
const user = userEvent.setup({ delay: 0 });

const mount = async (includeInactive: boolean) => {
  const ref = React.createRef<CustomerSearchBottomSheetRef>();
  selected = jest.fn();
  await render(<CustomerSearchBottomSheet ref={ref} onSelect={selected} includeInactive={includeInactive} />);
  await act(async () => { ref.current?.open(); });
};
const pick = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
  jest.mocked(RecentCustomersService.getRecentCustomers).mockResolvedValue(recent);
  inIds.mockImplementation(() => Promise.resolve({ data: rows, error: null }));
  jest.mocked(getAuthenticatedClient).mockResolvedValue({ from: () => ({ select: () => ({ in: inIds }) }) } as never);
});
afterEach(() => {
  jest.useRealTimers();
});

describe('GRN pickers (deactivated customers hidden)', () => {
  it('leaves out a deleted customer and shows a deactivated one tagged and not selectable', async () => {
    await mount(false);
    expect(inIds).toHaveBeenCalledWith('id', ['c-live', 'c-off', 'c-gone']);
    expect(screen.queryByRole('button', { name: /Deleted Traders/ })).not.toBeOnTheScreen();
    expect(pick('Live Traders')).toBeEnabled();
    const off = pick('Deactivated Traders, Deactivated');
    expect(off).toBeDisabled();
    expect(off.props.accessibilityState).toEqual({ disabled: true });
    expect(screen.queryByText('Deactivated')).toBeNull();
    expect(screen.getByText('Deactivated', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('does not select a deactivated recent customer, but selects a live one', async () => {
    await mount(false);
    await user.press(pick('Live Traders'));
    expect(selected).toHaveBeenCalledWith(expect.objectContaining({ id: 'c-live', name: 'Live Traders' }));
  });
});

describe('dispatch and order pickers (includeInactive)', () => {
  it('keeps offering a deactivated customer, tagged, and still leaves out a deleted one', async () => {
    await mount(true);
    expect(screen.queryByRole('button', { name: /Deleted Traders/ })).not.toBeOnTheScreen();
    const off = pick('Deactivated Traders, Deactivated');
    expect(off).toBeEnabled();
    await user.press(off);
    expect(selected).toHaveBeenCalledWith(expect.objectContaining({ id: 'c-off' }));
  });
});

describe('when the current state cannot be read', () => {
  it('shows the picks as stored, all selectable (GRN picker)', async () => {
    jest.mocked(getAuthenticatedClient).mockResolvedValue({
      from: () => ({ select: () => ({ in: () => Promise.resolve({ data: null, error: { code: '', message: 'Network request failed' } }) }) }),
    } as never);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    await mount(false);
    for (const name of ['Live Traders', 'Deactivated Traders', 'Deleted Traders']) {
      expect(pick(name)).toBeEnabled();
    }
  });
});
