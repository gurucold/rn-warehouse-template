/**
 * WH-442: GRN step 2 keyboard strip in `HorizontalItemForm` — inline fallback vs `KeyboardStripSlot`,
 * Rack -> Floor -> Chamber -> Mark progression, clearing a chip keeps the strip, part-only/no-preset
 * facilities, Item chips with no dropdown under Item and keyboard kept up on pick, Mark "Add item" /
 * "Review" actions, and one-line hero banner while the keyboard is up.
 */
import React from 'react';
import { AccessibilityInfo, Keyboard, ScrollView, TextInput, View } from 'react-native';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { KeyboardStripSlot, type KeyboardStripSlotHandle } from '@/components/KeyboardStrip';
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { setLanguage } from '@/i18n';
import { space } from '@/theme/tokens';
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
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ isStaffRole: false }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-image', () => ({ Image: 'Image' }));
const mockPresets = jest.fn();
jest.mock('@/services/rackPresetsService', () => ({ rackPresetsForForm: () => mockPresets() }));
jest.mock('@/services/item-service', () => ({
  itemService: { getItemList: jest.fn(async () => ({ success: false, data: [] })) },
  ItemService: { createItem: jest.fn(), getItemList: jest.fn(async () => ({ success: false, data: [] })) },
}));

const emptyLine = (over: Partial<ItemFormData> = {}): ItemFormData => ({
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
  ...over,
});

function Harness({
  initial = emptyLine(),
  withSlot = false,
  onSaveItem = jest.fn(),
  onReviewItem = jest.fn(),
  savedItemsCount = 2,
}: {
  initial?: ItemFormData;
  withSlot?: boolean;
  onSaveItem?: () => void;
  onReviewItem?: () => void;
  savedItemsCount?: number;
}) {
  const [current, setCurrent] = React.useState(initial);
  const slotRef = React.useRef<KeyboardStripSlotHandle | null>(null);
  return (
    <View>
      <View testID="form-host">
        <HorizontalItemForm
          currentItem={current}
          onFieldChange={(field, value) => setCurrent((prev) => ({ ...prev, [field]: value }))}
          onImagePick={jest.fn()}
          onImageRemove={jest.fn()}
          onSaveItem={onSaveItem}
          onReviewItem={onReviewItem}
          onViewAll={jest.fn()}
          stripSlot={withSlot ? slotRef : undefined}
          isValid
          isEditing={false}
          editingItemNumber={1}
          savedItemsCount={savedItemsCount}
        />
      </View>
      {withSlot ? (
        <View testID="slot-host">
          <KeyboardStripSlot ref={slotRef} />
        </View>
      ) : null}
    </View>
  );
}

const user = () => userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
const flushMicrotasks = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

const textInputFocus = () => (TextInput.prototype as unknown as { focus: jest.Mock }).focus;
const focusedLabels = () =>
  textInputFocus().mock.contexts.map((ctx: { props: { accessibilityLabel?: string } }) => ctx.props.accessibilityLabel);

type KeyboardListener = (event?: { endCoordinates?: { height?: number } }) => void;
let keyboardListeners: Record<string, Set<KeyboardListener>>;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockPresets.mockResolvedValue({ floor: ['F1', 'F2'], chamber: ['C4', 'C7'] });
  jest.mocked(getAuthenticatedClient).mockResolvedValue({ rpc: mockRpc } as never);
  keyboardListeners = {
    keyboardDidShow: new Set(),
    keyboardDidHide: new Set(),
    keyboardWillShow: new Set(),
    keyboardWillHide: new Set(),
  };
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((eventName: string, cb: KeyboardListener) => {
    keyboardListeners[eventName]?.add(cb);
    return { remove: () => { keyboardListeners[eventName]?.delete(cb); } };
  }) as never);
  jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
});

afterEach(async () => {
  await act(() => {
    jest.runOnlyPendingTimers();
  });
  jest.restoreAllMocks();
  jest.useRealTimers();
  setLanguage('en');
});

describe('WH-442: GRN step 2 keyboard strip', () => {
  it('draws the strip inline when no slot is given, and inside KeyboardStripSlot when one is given', async () => {
    await render(<Harness withSlot={false} />);
    await screen.findByRole('button', { name: 'Floor, not chosen' });
    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    expect(within(screen.getByTestId('form-host')).getByTestId('grn-keyboard-strip')).toBeOnTheScreen();

    await screen.unmount();
    await render(<Harness withSlot />);
    await screen.findByRole('button', { name: 'Floor, not chosen' });
    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    expect(within(screen.getByTestId('form-host')).queryByTestId('grn-keyboard-strip')).not.toBeOnTheScreen();
    expect(within(screen.getByTestId('slot-host')).getByTestId('grn-keyboard-strip')).toBeOnTheScreen();
  });

  it('Rack focus -> Floor strip -> choosing floor -> Chamber strip -> choosing chamber -> focus moves to Mark', async () => {
    const scrollTo = ScrollView.prototype.scrollTo as unknown as jest.Mock;
    await render(<Harness />);
    await screen.findByRole('button', { name: 'Floor, not chosen' });

    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    expect(within(screen.getByTestId('grn-keyboard-strip')).getByRole('header')).toHaveTextContent('Floor');
    expect(screen.getByRole('radio', { name: 'Floor F1' })).toBeOnTheScreen();

    await user().press(screen.getByRole('radio', { name: 'Floor F1' }));
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('Chamber');
    expect(within(screen.getByTestId('grn-keyboard-strip')).getByRole('header')).toHaveTextContent('Chamber');
    expect(screen.getByRole('radio', { name: 'Chamber C4' })).toBeOnTheScreen();

    textInputFocus().mockClear();
    scrollTo.mockClear();
    await user().press(screen.getByRole('radio', { name: 'Chamber C4' }));
    expect(focusedLabels()).toContain('Mark');
    expect(scrollTo).toHaveBeenCalled();
  });

  it('scrolls the Floor / Chamber row to the chosen chip when it lays out, and again only when its x changes (WH-451)', async () => {
    const scrollTo = ScrollView.prototype.scrollTo as unknown as jest.Mock;
    const layoutAt = (name: string, x: number) =>
      fireEvent(screen.getByRole('radio', { name }), 'layout', { nativeEvent: { layout: { x, y: 0, width: 60, height: 44 } } });
    await render(<Harness initial={emptyLine({ rack: '20B/F1/C4' })} />);
    await screen.findByRole('button', { name: 'Floor, F1' });
    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});

    // Only the chosen chip reports; its x is where the row is scrolled to, less the row's margin.
    scrollTo.mockClear();
    await layoutAt('Floor F1', 200);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ x: 200 - space.lg, animated: false });

    // The same x again does nothing; a new x scrolls again.
    await layoutAt('Floor F1', 200);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    await layoutAt('Floor F1', 330);
    expect(scrollTo).toHaveBeenLastCalledWith({ x: 330 - space.lg, animated: false });

    // A chip that is not chosen has no layout handler, so it never moves the row.
    scrollTo.mockClear();
    await layoutAt('Floor F2', 500);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('tapping a chosen chip clears it and keeps the strip on that part', async () => {
    await render(<Harness initial={emptyLine({ rack: '20B/F1/C4' })} />);
    await screen.findByRole('button', { name: 'Floor, F1' });

    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    expect(within(screen.getByTestId('grn-keyboard-strip')).getByRole('header')).toHaveTextContent('Floor');
    await user().press(screen.getByRole('radio', { name: 'Floor F1' }));
    expect(screen.getByRole('button', { name: 'Floor, not chosen' })).toBeOnTheScreen();
    expect(within(screen.getByTestId('grn-keyboard-strip')).getByRole('header')).toHaveTextContent('Floor');

    await user().press(screen.getByRole('button', { name: 'Chamber, C4' }));
    expect(within(screen.getByTestId('grn-keyboard-strip')).getByRole('header')).toHaveTextContent('Chamber');
    await user().press(screen.getByRole('radio', { name: 'Chamber C4' }));
    expect(screen.getByRole('button', { name: 'Chamber, not chosen' })).toBeOnTheScreen();
    expect(within(screen.getByTestId('grn-keyboard-strip')).getByRole('header')).toHaveTextContent('Chamber');
  });

  it('tapping a Rack part from another field focuses Rack and keeps that part on the strip', async () => {
    await render(<Harness />);
    await screen.findByRole('button', { name: 'Chamber, not chosen' });

    await fireEvent(screen.getByLabelText('Receipt item quantity'), 'focus', {});
    textInputFocus().mockClear();
    await user().press(screen.getByRole('button', { name: 'Chamber, not chosen' }));
    expect(focusedLabels()).toContain('Rack');
    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    expect(within(screen.getByTestId('grn-keyboard-strip')).getByRole('header')).toHaveTextContent('Chamber');
  });

  it('handles Floor-only, Chamber-only and no-preset facilities', async () => {
    mockPresets.mockResolvedValueOnce({ floor: ['F1'], chamber: [] });
    await render(<Harness />);
    await screen.findByRole('button', { name: 'Floor, not chosen' });
    expect(screen.queryByRole('button', { name: /^Chamber,/ })).not.toBeOnTheScreen();
    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    await user().press(screen.getByRole('radio', { name: 'Floor F1' }));
    expect(within(screen.getByTestId('grn-keyboard-strip')).getByRole('header')).toHaveTextContent('Floor');
    await screen.unmount();

    mockPresets.mockResolvedValueOnce({ floor: [], chamber: ['C4'] });
    await render(<Harness />);
    await screen.findByRole('button', { name: 'Chamber, not chosen' });
    expect(screen.queryByRole('button', { name: /^Floor,/ })).not.toBeOnTheScreen();
    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    expect(within(screen.getByTestId('grn-keyboard-strip')).getByRole('header')).toHaveTextContent('Chamber');
    await screen.unmount();

    mockPresets.mockResolvedValueOnce({ floor: [], chamber: [] });
    await render(<Harness />);
    await flushMicrotasks();
    expect(screen.queryByRole('button', { name: /^Floor,/ })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Chamber,/ })).not.toBeOnTheScreen();
    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    expect(screen.queryByTestId('grn-keyboard-strip')).not.toBeOnTheScreen();
  });

  it('shows item chips on the strip with NO dropdown under Item in any state, and moves to Quantity with keyboard up on pick', async () => {
    let resolveSearch: (value: unknown) => void = () => undefined;
    mockRpc.mockReturnValueOnce(new Promise((resolve) => { resolveSearch = resolve; }));
    await render(<Harness />);

    const itemInput = screen.getByLabelText('Search items');
    await fireEvent(itemInput, 'focus', {});
    await fireEvent.changeText(itemInput, 'Pot');
    await act(async () => { jest.advanceTimersByTime(400); });
    // Loading state: strip shows, no inline/overlay dropdown under Item.
    expect(screen.getByTestId('grn-keyboard-strip')).toBeOnTheScreen();
    expect(screen.queryByText('No matches')).not.toBeOnTheScreen();

    // Results state: item chip on strip, no dropdown list under Item.
    await act(async () => {
      resolveSearch({ data: { items: [{ id: 'p1', name: 'Potato', packaging: 'Bag' }] }, error: null });
    });
    await flushMicrotasks();
    const chip = within(screen.getByTestId('grn-keyboard-strip')).getByRole('button', { name: 'Select receipt item Potato · Bag' });
    expect(screen.getAllByRole('button', { name: 'Select receipt item Potato · Bag' })).toHaveLength(1);

    textInputFocus().mockClear();
    await user().press(chip);
    await act(async () => { jest.advanceTimersByTime(100); });
    expect(Keyboard.dismiss).not.toHaveBeenCalled();
    expect(focusedLabels()).toContain('Receipt item quantity');
  });

  it('shows "Add item" and "Review" on the strip while Mark has focus and a value, and hides them when Mark is empty', async () => {
    const onSaveItem = jest.fn();
    const onReviewItem = jest.fn();
    await render(<Harness initial={emptyLine({ package_mark: '' })} onSaveItem={onSaveItem} onReviewItem={onReviewItem} />);

    const mark = screen.getByLabelText('Mark');
    await fireEvent(mark, 'focus', {});
    expect(screen.queryByTestId('grn-strip-add-item')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('grn-strip-review')).not.toBeOnTheScreen();

    await fireEvent.changeText(mark, 'M1');
    expect(screen.getByTestId('grn-strip-add-item')).toBeOnTheScreen();
    expect(screen.getByTestId('grn-strip-review')).toBeOnTheScreen();

    await user().press(screen.getByTestId('grn-strip-add-item'));
    expect(onSaveItem).toHaveBeenCalledTimes(1);
    await user().press(screen.getByTestId('grn-strip-review'));
    expect(onReviewItem).toHaveBeenCalledTimes(1);

    await fireEvent.changeText(mark, '   ');
    expect(screen.queryByTestId('grn-strip-add-item')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('grn-strip-review')).not.toBeOnTheScreen();
  });

  it('collapses the hero banner to one line while the keyboard is up', async () => {
    await render(<Harness initial={emptyLine({ item_name: 'Potato', qty: '50', packaging: 'Bag' })} savedItemsCount={3} />);

    expect(screen.getByText('New item')).toBeOnTheScreen();
    expect(screen.getByText('50 Bag')).toBeOnTheScreen();
    expect(screen.getByText('Item 4 · Potato').props.numberOfLines).toBe(3);

    await act(() => {
      keyboardListeners.keyboardDidShow.forEach((cb) => cb({ endCoordinates: { height: 280 } }));
    });
    expect(screen.queryByText('New item')).not.toBeOnTheScreen();
    expect(screen.queryByText('50 Bag')).not.toBeOnTheScreen();
    expect(screen.getByText('Item 4 · Potato').props.numberOfLines).toBe(1);
    expect(screen.getByText('3 saved')).toBeOnTheScreen();

    await act(() => {
      keyboardListeners.keyboardDidHide.forEach((cb) => cb());
    });
    expect(screen.getByText('New item')).toBeOnTheScreen();
    expect(screen.getByText('50 Bag')).toBeOnTheScreen();
  });
});
