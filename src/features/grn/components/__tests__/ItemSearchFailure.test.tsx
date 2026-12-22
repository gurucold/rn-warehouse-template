/**
 * WH-443: a failed item search on the GRN item form says it could not search and offers "Try again" on the keyboard strip,
 * without "Add item" or "No matches". Uses the real `HorizontalItemForm`, `RemoteAutocompleteInput` and `searchItems`,
 * faking only the network/auth edge and phone-copy read route.
 */
import React from 'react';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { setLanguage } from '@/i18n';
import { HorizontalItemForm, type ItemFormData } from '../HorizontalItemForm';

const mockRpc = jest.fn();
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(),
  getSupabaseClient: jest.fn(),
}));
jest.mock('@/features/phone-copy/readRoute', () => ({
  forCustomerAccounts: (fn: unknown) => fn,
  readVia: jest.fn(async () => null),
}));
let mockIsStaff = false;
let mockHasStaffAddItem = true;
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ isStaffRole: mockIsStaff }) }));
jest.mock('@/config/backendFeatures', () => ({
  backendHasFeature: (feature: string) => (feature === 'staffAddItem' ? mockHasStaffAddItem : true),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('@/services/rackPresetsService', () => ({ rackPresetsForForm: jest.fn(async () => ({ floor: ['F1'], chamber: ['C4'] })) }));
jest.mock('@/services/item-service', () => ({
  itemService: { getItemList: jest.fn(async () => ({ success: false, data: [] })) },
  ItemService: { createItem: jest.fn(), getItemList: jest.fn(async () => ({ success: false, data: [] })) },
}));

const emptyLine: ItemFormData = {
  grn_trl_id: 'line-1',
  item_table_id: '',
  item_name: '',
  packaging: '',
  qty: '',
  weight: '',
  rack: '',
  package_mark: '',
  trl_images: [],
  errors: {},
};

function Harness() {
  const [current, setCurrent] = React.useState(emptyLine);
  return (
    <HorizontalItemForm
      currentItem={current}
      onFieldChange={(field, value) => setCurrent((prev) => ({ ...prev, [field]: value }))}
      onImagePick={jest.fn()}
      onImageRemove={jest.fn()}
      onSaveItem={jest.fn()}
      isValid={false}
      isEditing={false}
      editingItemNumber={1}
      savedItemsCount={0}
    />
  );
}

const user = () => userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
const flushMicrotasks = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

async function typeAndSearch(query: string) {
  const input = screen.getByLabelText('Search items');
  await fireEvent(input, 'focus', {});
  await fireEvent.changeText(input, query);
  await act(async () => {
    jest.advanceTimersByTime(400);
  });
  await flushMicrotasks();
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockIsStaff = false;
  mockHasStaffAddItem = true;
  jest.mocked(getAuthenticatedClient).mockResolvedValue({ rpc: mockRpc } as never);
});

afterEach(async () => {
  await act(() => {
    jest.runOnlyPendingTimers();
  });
  jest.useRealTimers();
  setLanguage('en');
});

describe('WH-443: item search failure on the GRN keyboard strip', () => {
  it('shows "Couldn\'t search items." (polite) and "Try again", with no "Add item" or "No matches", on a server error', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Server error' } });
    await render(<Harness />);

    await typeAndSearch('Pot');

    const caption = screen.getByText("Couldn't search items.");
    expect(caption).toBeOnTheScreen();
    expect(caption).toHaveProp('accessibilityLiveRegion', 'polite');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Add item' })).not.toBeOnTheScreen();
    expect(screen.queryByText('No matches')).not.toBeOnTheScreen();
  });

  it('shows the failed state on an authentication failure too', async () => {
    jest.mocked(getAuthenticatedClient).mockRejectedValue(new Error('Sign in required'));
    await render(<Harness />);

    await typeAndSearch('Pot');

    expect(screen.getByText("Couldn't search items.")).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Add item' })).not.toBeOnTheScreen();
    expect(screen.queryByText('No matches')).not.toBeOnTheScreen();
  });

  it('"Try again" reruns the same query immediately without waiting for debounce', async () => {
    mockRpc
      .mockResolvedValueOnce({ data: null, error: { message: 'Temporary error' } })
      .mockResolvedValueOnce({ data: { items: [{ id: 'i1', name: 'Potato', packaging: 'Bag' }] }, error: null });
    await render(<Harness />);

    await typeAndSearch('Pot');
    expect(screen.getByText("Couldn't search items.")).toBeOnTheScreen();
    expect(mockRpc).toHaveBeenCalledTimes(1);

    await user().press(screen.getByRole('button', { name: 'Try again' }));
    // Retry uses delay 0, not the 400ms debounce.
    await act(async () => {
      jest.advanceTimersByTime(0);
    });
    await flushMicrotasks();

    expect(mockRpc).toHaveBeenCalledTimes(2);
    expect(mockRpc).toHaveBeenLastCalledWith('search_items_autocomplete', {
      p_search_query: 'Pot',
      p_active_only: true,
      p_limit: 20,
      p_keep_limit: true,
    });
    expect(screen.queryByText("Couldn't search items.")).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Select receipt item Potato · Bag' })).toBeOnTheScreen();
  });

  it('typing a new letter resets the failed state', async () => {
    mockRpc
      .mockResolvedValueOnce({ data: null, error: { message: 'Temporary error' } })
      .mockResolvedValueOnce({ data: { items: [{ id: 'i1', name: 'Potato', packaging: 'Bag' }] }, error: null });
    await render(<Harness />);

    await typeAndSearch('Pot');
    expect(screen.getByText("Couldn't search items.")).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('Search items'), 'Pota');
    expect(screen.queryByText("Couldn't search items.")).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();

    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await flushMicrotasks();
    expect(screen.getByRole('button', { name: 'Select receipt item Potato · Bag' })).toBeOnTheScreen();
  });

  it('pressing the clear button resets the failed state and hides the strip', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Temporary error' } });
    await render(<Harness />);

    await typeAndSearch('Pot');
    expect(screen.getByText("Couldn't search items.")).toBeOnTheScreen();

    await user().press(screen.getByRole('button', { name: 'Clear text' }));
    expect(screen.queryByText("Couldn't search items.")).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();
    expect(screen.queryByTestId('grn-keyboard-strip')).not.toBeOnTheScreen();
  });

  it('keeps "No matches" and "Add item" when the search succeeds with no matches', async () => {
    mockRpc.mockResolvedValue({ data: { items: [] }, error: null });
    await render(<Harness />);

    await typeAndSearch('Zzz');

    expect(screen.queryByText("Couldn't search items.")).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();
    expect(screen.getByText('No matches')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add item' })).toBeOnTheScreen();
  });

  it('shows the failed caption and Try again chip in Gujarati', async () => {
    setLanguage('gu');
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Server error' } });
    await render(<Harness />);

    const input = screen.getByLabelText('આઇટમ શોધો');
    await fireEvent(input, 'focus', {});
    await fireEvent.changeText(input, 'Pot');
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await flushMicrotasks();

    expect(screen.getByText('આઇટમ શોધી શકાઈ નથી.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'ફરી પ્રયાસ કરો' })).toBeOnTheScreen();
  });
});
