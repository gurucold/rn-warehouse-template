/**
 * WH-765: 20 vs 21 hits and limited-results banner rules across all three item pickers:
 *  - `HorizontalItemForm` (GRN keyboard strip)
 *  - `ScanItemPicker` (register-photo item picker)
 *  - `OptionPicker` (filter sheet item picker)
 */
import React from 'react';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { setLanguage } from '@/i18n';
import { HorizontalItemForm, type ItemFormData } from '../HorizontalItemForm';
import { ScanItemPicker } from '@/features/grn/register-photo/components/ScanItemPicker';
import { OptionPicker } from '@/features/filters/components/editors/OptionPicker';
import type { FilterContext, PickerField } from '@/features/filters/types';

const mockRpc = jest.fn();
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(),
  getSupabaseClient: jest.fn(),
}));
jest.mock('@/features/phone-copy/readRoute', () => ({
  forCustomerAccounts: (fn: unknown) => fn,
  readVia: jest.fn(async () => null),
}));
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ isStaffRole: false }) }));
jest.mock('@/config/backendFeatures', () => ({ backendHasFeature: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/hooks/useBelowCopyBar', () => ({ useWindowInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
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

const makeItems = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `i-${i + 1}`,
    name: `Lentil ${String(i + 1).padStart(2, '0')}`,
    packaging: 'Bag',
    track_weight: true,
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

function FormHarness() {
  const [current, setCurrent] = React.useState(emptyLine);
  return (
    <HorizontalItemForm
      currentItem={current}
      onFieldChange={(field, value) => setCurrent(prev => ({ ...prev, [field]: value }))}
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

const LIMITED_EN = 'Showing the first 20 of 21 items. Type more letters.';
const LIMITED_GU = '૨૧ માંથી પહેલી ૨૦ આઇટમ બતાવી છે. વધુ અક્ષર લખો.';

const flushMicrotasks = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

async function typeAndWait(labelOrPlaceholder: string, query: string, byLabel = true) {
  const input = byLabel ? screen.getByLabelText(labelOrPlaceholder) : screen.getByPlaceholderText(labelOrPlaceholder);
  await fireEvent(input, 'focus', {});
  await fireEvent.changeText(input, query);
  await act(async () => {
    jest.advanceTimersByTime(400);
  });
  await flushMicrotasks();
}

/** Collects rendered text strings in tree order to confirm `first` appears strictly before `second`. */
function expectTextBefore(first: string, second: string) {
  const texts: string[] = [];
  const walk = (node: unknown) => {
    if (typeof node === 'string') {
      texts.push(node);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const children = (node as { children?: unknown[] }).children;
    if (Array.isArray(children)) {
      for (const child of children) walk(child);
    }
  };
  walk(screen.toJSON());
  const firstAt = texts.findIndex(text => text.includes(first));
  const secondAt = texts.findIndex(text => text.includes(second));
  expect(firstAt).toBeGreaterThan(-1);
  expect(secondAt).toBeGreaterThan(firstAt);
}

const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  setLanguage('en');
  jest.mocked(getAuthenticatedClient).mockResolvedValue({ rpc: mockRpc } as never);
});

afterEach(async () => {
  await act(() => {
    jest.runOnlyPendingTimers();
  });
  jest.useRealTimers();
  setLanguage('en');
});

describe('WH-765: HorizontalItemForm keyboard strip limited notice', () => {
  it('hides the limited line when exactly 20 hits match (shown=20, total=20)', async () => {
    mockRpc.mockResolvedValue({ data: { items: makeItems(20), total_count: 20 }, error: null });
    await render(<FormHarness />);

    await typeAndWait('Search items', 'Lentil');

    expect(screen.queryByText(/Showing the first/)).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add item' })).toBeOnTheScreen();
  });

  it('shows the limited line BEFORE "Add item" when 21 hits exist, and "Add item" stays reachable', async () => {
    mockRpc.mockResolvedValue({ data: { items: makeItems(20), total_count: 21 }, error: null });
    await render(<FormHarness />);

    await typeAndWait('Search items', 'Lentil');

    expect(screen.getByText(LIMITED_EN)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add item' })).toBeOnTheScreen();
    expectTextBefore(LIMITED_EN, 'Add item');
  });

  it('shows Gujarati text with Gujarati digits when 21 hits exist in Gujarati', async () => {
    setLanguage('gu');
    mockRpc.mockResolvedValue({ data: { items: makeItems(20), total_count: 21 }, error: null });
    await render(<FormHarness />);

    await typeAndWait('આઇટમ શોધો', 'Lentil');

    expect(screen.getByText(LIMITED_GU)).toBeOnTheScreen();
  });

  it('hides the limited line while loading and after a failed search', async () => {
    let resolveSearch!: (value: unknown) => void;
    mockRpc.mockImplementationOnce(() => new Promise(resolve => { resolveSearch = resolve; }));
    await render(<FormHarness />);

    const input = screen.getByLabelText('Search items');
    await fireEvent(input, 'focus', {});
    await fireEvent.changeText(input, 'Lentil');
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect(screen.queryByText(/Showing the first/)).not.toBeOnTheScreen();

    await act(async () => {
      resolveSearch({ data: null, error: { message: 'Server error' } });
    });
    await flushMicrotasks();
    expect(screen.getByText("Couldn't search items.")).toBeOnTheScreen();
    expect(screen.queryByText(/Showing the first/)).not.toBeOnTheScreen();
  });
});

describe('WH-765: ScanItemPicker limited notice', () => {
  it('hides the limited line when shown=20 and total=20', async () => {
    mockRpc.mockResolvedValue({ data: { items: makeItems(20), total_count: 20 }, error: null });
    await render(<ScanItemPicker visible onClose={jest.fn()} onPick={jest.fn()} />);

    await typeAndWait('Search items', 'Lentil', false);

    expect(screen.queryByText(/Showing the first/)).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add item' })).toBeOnTheScreen();
  });

  it('shows the limited line BEFORE "Add item" when shown=20 and total=21, and "Add item" stays pressable', async () => {
    mockRpc.mockResolvedValue({ data: { items: makeItems(20), total_count: 21 }, error: null });
    await render(<ScanItemPicker visible onClose={jest.fn()} onPick={jest.fn()} />);

    await typeAndWait('Search items', 'Lentil', false);

    expect(screen.getByText(LIMITED_EN)).toBeOnTheScreen();
    const addButton = screen.getByRole('button', { name: 'Add item' });
    expect(addButton).toBeOnTheScreen();
    expectTextBefore(LIMITED_EN, 'Add item');
    await user().press(addButton);
  });

  it('shows Gujarati limited notice with Gujarati digits in ScanItemPicker', async () => {
    setLanguage('gu');
    mockRpc.mockResolvedValue({ data: { items: makeItems(20), total_count: 21 }, error: null });
    await render(<ScanItemPicker visible onClose={jest.fn()} onPick={jest.fn()} />);

    await typeAndWait('આઇટમ શોધો', 'Lentil', false);

    expect(screen.getByText(LIMITED_GU)).toBeOnTheScreen();
  });

  it('hides the limited line while loading and after a failed search in ScanItemPicker', async () => {
    let resolveSearch!: (value: unknown) => void;
    mockRpc.mockImplementationOnce(() => new Promise(resolve => { resolveSearch = resolve; }));
    await render(<ScanItemPicker visible onClose={jest.fn()} onPick={jest.fn()} />);

    const input = screen.getByPlaceholderText('Search items');
    await fireEvent.changeText(input, 'Lentil');
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect(screen.queryByText(/Showing the first/)).not.toBeOnTheScreen();

    await act(async () => {
      resolveSearch({ data: null, error: { message: 'Server error' } });
    });
    await flushMicrotasks();
    expect(screen.getByText("Couldn't search items.")).toBeOnTheScreen();
    expect(screen.queryByText(/Showing the first/)).not.toBeOnTheScreen();
  });
});

describe('WH-765: OptionPicker limited notice', () => {
  const ctx: FilterContext = { role: 'admin', isWarehouseRole: true, assignedCustomers: [] };
  const makeField = (search: PickerField['source']['search'], initial?: PickerField['source']['initial']): PickerField => ({
    key: 'item_ids',
    kind: 'picker',
    label: 'Item',
    icon: 'package-variant',
    noun: ['item', 'items'],
    source: {
      initial: initial ?? (async () => makeItems(5).map(i => ({ id: i.id, label: i.name }))),
      search,
    },
  });

  it('hides the limited line on the initial list (not searching) and when shown=20, total=20', async () => {
    const search = jest.fn(async () => ({ options: makeItems(20).map(i => ({ id: i.id, label: i.name })), total: 20 }));
    await render(<OptionPicker field={makeField(search)} value={[]} onChange={jest.fn()} ctx={ctx} />);
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await flushMicrotasks();
    expect(screen.queryByText(/Showing the first/)).not.toBeOnTheScreen();

    await typeAndWait('Search items', 'Le');
    expect(screen.queryByText(/Showing the first/)).not.toBeOnTheScreen();
  });

  it('shows the limited line while searching when total=21 > shown=20 (EN and GU)', async () => {
    const search = jest.fn(async () => ({ options: makeItems(20).map(i => ({ id: i.id, label: i.name })), total: 21 }));
    await render(<OptionPicker field={makeField(search)} value={[]} onChange={jest.fn()} ctx={ctx} />);

    await typeAndWait('Search items', 'Le');
    expect(screen.getByText(LIMITED_EN)).toBeOnTheScreen();

    setLanguage('gu');
    await typeAndWait('Search items', 'Len');
    expect(screen.getByText(LIMITED_GU)).toBeOnTheScreen();
  });

  it('hides the limited line while loading and after a failed search', async () => {
    let rejectSearch!: (error: Error) => void;
    const search = jest.fn(() => new Promise<never>((_resolve, reject) => { rejectSearch = reject; }));
    await render(<OptionPicker field={makeField(search)} value={[]} onChange={jest.fn()} ctx={ctx} />);

    const input = screen.getByLabelText('Search items');
    await fireEvent.changeText(input, 'Le');
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect(screen.queryByText(/Showing the first/)).not.toBeOnTheScreen();

    await act(async () => {
      rejectSearch(new Error('Network down'));
    });
    await flushMicrotasks();
    expect(screen.getByText(/Couldn't load items/)).toBeOnTheScreen();
    expect(screen.queryByText(/Showing the first/)).not.toBeOnTheScreen();
  });
});
