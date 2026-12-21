/**
 * WH-442 & WH-446: `GrnItemsStep` + `HorizontalItemForm` end-to-end step-2 rules:
 * - WH-442: hidden bottom bar while keyboard is up, strip "Add item" and "Review" actions, untouched new line dropped
 *   silently on Review ("Add at least one item" when none saved; line with one field typed still validated).
 * - WH-446: Mark, Floor, Chamber and Weight (> 0) required on New & Edit, online & offline; Floor/Chamber error border
 *   and OK-alert focus/strip targeting; facility without Chamber/Floor presets saves without them; Rack text and photo
 *   stay optional; old saved line lacking these does not block another line, while opening and saving that old line
 *   requires all four.
 */
import React from 'react';
import { Alert, Keyboard, StyleSheet, TextInput } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { configureStore } from '@reduxjs/toolkit';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { GrnItemsStep } from '@/features/grn/screens/GrnItemsStep';
import grnFormReducer, { loadGRNData, resetForm, type GRNItemData } from '@/store/slices/grnFormSlice';
import themeReducer from '@/store/slices/themeSlice';
import { getTokens } from '@/theme/tokens';

const ITEM_ID = '66666666-2222-4333-8444-555555555555';
const GRN_ID = '11111111-2222-4333-8444-555555555555';

const makeStore = () =>
  configureStore({
    reducer: {
      grnForm: grnFormReducer,
      theme: themeReducer,
      auth: () => ({ userProfile: { id: 'u1', role: 'admin' } }),
    },
    middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }),
  });
let mockStore = makeStore();
let mockIsCreateMode = true;
let mockOffline = false;
const mockPresets = jest.fn();
const mockRpc = jest.fn();

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockStore.dispatch,
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockStore.getState()),
}));
jest.mock('@/hooks', () => ({
  useGRNForm: () => ({
    header: mockStore.getState().grnForm.header,
    items: mockStore.getState().grnForm.items,
    grnId: mockIsCreateMode ? null : GRN_ID,
    tempGrnId: null,
    isCreateMode: mockIsCreateMode,
    validationErrors: {},
    isGeneratingNumber: false,
    numberHint: null,
    numberReason: null,
    updateHeaderField: jest.fn(),
    handleGrNoChange: jest.fn(),
    resetFormState: jest.fn(),
  }),
}));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => mockOffline }));
jest.mock('@/features/phone-copy/useCopyOffline', () => ({ useCopyOffline: () => mockOffline }));
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ isStaffRole: false }) }));
jest.mock('@/services/rackPresetsService', () => ({ rackPresetsForForm: () => mockPresets() }));
jest.mock('@/config/supabaseConfig', () => ({
  getAuthenticatedClient: jest.fn(async () => ({ rpc: mockRpc })),
  getSupabaseClient: jest.fn(),
}));
jest.mock('@/features/phone-copy/readRoute', () => ({
  forCustomerAccounts: (fn: unknown) => fn,
  readVia: jest.fn(async () => null),
}));
jest.mock('@/services/item-service', () => ({
  itemService: { getItemList: jest.fn(async () => ({ success: false, data: [] })) },
  ItemService: { createItem: jest.fn(), getItemList: jest.fn(async () => ({ success: false, data: [] })) },
}));
jest.mock('@/components/GRNStepIndicator', () => ({
  GRNStepIndicator: (props: { onStepPress?: (step: number) => void }) => {
    const { Pressable, Text } = require('react-native');
    return (
      <Pressable accessibilityRole="button" accessibilityLabel="Step 3 Review" onPress={() => props.onStepPress?.(3)}>
        <Text>Step 3</Text>
      </Pressable>
    );
  },
}));
jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock'));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => (mockIsCreateMode ? {} : { id: GRN_ID }),
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/config/nativeHandoff', () => ({ withNativeHandoff: (run: () => unknown) => run() }));
jest.mock('@/features/grn/services/imageUploadService', () => ({
  deleteGRNImage: jest.fn(),
  generateTempGRNId: () => 'temp_grn_generated',
  uploadGRNItemImage: jest.fn(),
  validateImageFile: () => ({ valid: true }),
}));

const METRICS = { frame: { x: 0, y: 0, width: 392, height: 780 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const Safe = ({ children }: { children: React.ReactNode }) => (
  <SafeAreaProvider initialMetrics={METRICS}>{children}</SafeAreaProvider>
);

const savedItem = (over: Partial<GRNItemData> = {}): GRNItemData => ({
  grn_trl_id: 'line-1',
  item_table_id: ITEM_ID,
  item_name: 'Fictional Potatoes',
  packaging: 'Bag',
  qty: 10,
  stock: 10,
  weight: 50,
  rack: '20B/F1/C4',
  package_mark: 'MK1',
  trl_images: [],
  ...over,
});

const tokens = getTokens('orange', 'light');
const user = () => userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
const flushMicrotasks = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

type KeyboardListener = (event?: { endCoordinates?: { height?: number } }) => void;
let keyboardListeners: Record<string, Set<KeyboardListener>>;
let alertSpy: jest.SpyInstance;

const textInputFocus = () => (TextInput.prototype as unknown as { focus: jest.Mock }).focus;
const focusedLabels = () =>
  textInputFocus().mock.contexts.map((ctx: { props: { accessibilityLabel?: string } }) => ctx.props.accessibilityLabel);

async function mountStep(mode: 'create' | 'edit' = 'create') {
  mockIsCreateMode = mode === 'create';
  await render(<GrnItemsStep mode={mode} />, { wrapper: Safe });
  await flushMicrotasks();
}

async function pickItem(name = 'Potato', id = ITEM_ID) {
  mockRpc.mockResolvedValueOnce({ data: { items: [{ id, name, packaging: 'Bag' }] }, error: null });
  const input = screen.getByLabelText('Search items');
  await fireEvent(input, 'focus', {});
  await fireEvent.changeText(input, name.slice(0, 3));
  await act(async () => { jest.advanceTimersByTime(400); });
  await flushMicrotasks();
  await user().press(screen.getByRole('button', { name: `Select receipt item ${name} · Bag` }));
  await act(async () => { jest.advanceTimersByTime(100); });
}

async function fillValidItem({ skipWeight = false, skipFloor = false, skipChamber = false, skipMark = false, rackText = '20B' } = {}) {
  await pickItem();
  await fireEvent.changeText(screen.getByLabelText('Receipt item quantity'), '10');
  if (!skipWeight) await fireEvent.changeText(screen.getByLabelText('Weight each, in kilograms'), '50');
  if (rackText) await fireEvent.changeText(screen.getByLabelText('Rack'), rackText);
  if (!skipFloor) {
    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    await user().press(screen.getByRole('button', { name: /^Floor,/ }));
    await user().press(screen.getByRole('radio', { name: 'Floor F1' }));
  }
  if (!skipChamber) {
    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    await user().press(screen.getByRole('button', { name: /^Chamber,/ }));
    await user().press(screen.getByRole('radio', { name: 'Chamber C4' }));
  }
  if (!skipMark) await fireEvent.changeText(screen.getByLabelText('Mark'), 'MARK1');
}

function borderOfButton(node: ReturnType<typeof screen.getByRole>) {
  const style = StyleSheet.flatten(node.props.style);
  return { color: style?.borderColor, width: style?.borderWidth };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockStore = makeStore();
  mockIsCreateMode = true;
  mockOffline = false;
  mockPresets.mockResolvedValue({ floor: ['F1', 'F2'], chamber: ['C4', 'C7'] });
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
  jest.spyOn(require('react-native').Vibration, 'vibrate').mockImplementation(() => {});
  jest.spyOn(global, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => { cb(0); return 0; });
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(async () => {
  await act(() => {
    jest.runOnlyPendingTimers();
  });
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('WH-442: GrnItemsStep keyboard bar & untouched line behaviour', () => {
  it('hides WizardBottomBar while the keyboard is up and brings it back when the keyboard hides', async () => {
    await mountStep('create');
    expect(screen.getByTestId('grn-items-add')).toBeOnTheScreen();

    await act(() => {
      keyboardListeners.keyboardDidShow.forEach((cb) => cb({ endCoordinates: { height: 280 } }));
    });
    expect(screen.queryByTestId('grn-items-add')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Review' })).not.toBeOnTheScreen();

    await act(() => {
      keyboardListeners.keyboardDidHide.forEach((cb) => cb());
    });
    expect(screen.getByTestId('grn-items-add')).toBeOnTheScreen();
  });

  // WH-681: the next new item starts with a blank rack, floor and chamber (it used to carry the saved line's rack).
  it('drops an untouched new line, its rack blank, silently on Review (after saving a line), and refuses when none is saved', async () => {
    // 0 saved lines -> "Add at least one item to this GRN."
    await mountStep('create');
    await user().press(screen.getByRole('button', { name: 'Review' }));
    expect(alertSpy).toHaveBeenCalledWith('Add an item', 'Add at least one item to this GRN.');
    expect(router.push).not.toHaveBeenCalled();
    await screen.unmount();

    // 1 saved line -> the new line is blank, Review drops it silently
    alertSpy.mockClear();
    mockStore = makeStore();
    await mountStep('create');
    await fillValidItem();
    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();
    expect(mockStore.getState().grnForm.items).toHaveLength(1);
    // What was saved kept its rack, floor and chamber; the next item has none of the three.
    expect(mockStore.getState().grnForm.items[0]).toMatchObject({ rack: '20B/F1/C4' });
    expect(screen.getByLabelText('Rack')).toHaveDisplayValue('');
    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    expect(screen.getByRole('button', { name: /^Floor,/ })).toHaveAccessibleName('Floor, not chosen');
    expect(screen.getByRole('button', { name: /^Chamber,/ })).toHaveAccessibleName('Chamber, not chosen');

    await user().press(screen.getByRole('button', { name: 'Review' }));
    expect(alertSpy).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith('/grn-form/step3');

    // Step 3 circle also drops untouched new line silently
    await screen.unmount();
    jest.mocked(router.push).mockClear();
    const header = grnFormReducer(undefined, resetForm()).header;
    mockStore = makeStore();
    mockStore.dispatch(loadGRNData({ grnId: GRN_ID, header, items: [savedItem()] }));
    await mountStep('create');
    await user().press(screen.getByRole('button', { name: 'Step 3 Review' }));
    expect(alertSpy).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith('/grn-form/step3');
  });

  it('still validates a new line that has one field typed on Review', async () => {
    const header = grnFormReducer(undefined, resetForm()).header;
    mockStore.dispatch(loadGRNData({ grnId: GRN_ID, header, items: [savedItem()] }));
    await mountStep('create');

    await fireEvent.changeText(screen.getByLabelText('Receipt item quantity'), '5');
    await user().press(screen.getByRole('button', { name: 'Review' }));
    expect(alertSpy).toHaveBeenCalled();
    expect(alertSpy.mock.calls[0][0]).toBe('Save this item?');
    expect(router.push).not.toHaveBeenCalled();

    const buttons = alertSpy.mock.calls[0][2] as { text: string; onPress?: () => Promise<void> }[];
    alertSpy.mockClear();
    await act(async () => {
      await buttons.find((b) => b.text === 'Save item')?.onPress?.();
    });
    expect(alertSpy).toHaveBeenCalledWith('Check the item details', expect.any(String), expect.any(Array));
    expect(router.push).not.toHaveBeenCalled();
  });

  it('strip "Add item" saves and moves cursor to Item; strip "Review" saves and opens step 3', async () => {
    await mountStep('create');
    await fillValidItem();
    const mark = screen.getByLabelText('Mark');
    await fireEvent(mark, 'focus', {});
    textInputFocus().mockClear();

    await user().press(screen.getByTestId('grn-strip-add-item'));
    await flushMicrotasks();
    expect(mockStore.getState().grnForm.items).toHaveLength(1);
    expect(focusedLabels()).toContain('Search items');

    // WH-681: line 2 starts with no rack, floor or chamber. Without them it is not saved and step 3 does not open.
    await fillValidItem({ skipFloor: true, skipChamber: true, rackText: '' });
    await fireEvent(screen.getByLabelText('Mark'), 'focus', {});
    await user().press(screen.getByTestId('grn-strip-review'));
    await flushMicrotasks();
    expect(mockStore.getState().grnForm.items).toHaveLength(1);
    expect(router.push).not.toHaveBeenCalled();

    // Its own rack, floor and chamber entered, the same strip button saves it and opens step 3.
    await fillValidItem({ skipWeight: true, skipMark: true });
    await fireEvent(screen.getByLabelText('Mark'), 'focus', {});
    await user().press(screen.getByTestId('grn-strip-review'));
    await flushMicrotasks();
    expect(mockStore.getState().grnForm.items).toHaveLength(2);
    expect(mockStore.getState().grnForm.items[1]).toMatchObject({ rack: '20B/F1/C4' });
    expect(router.push).toHaveBeenCalledWith('/grn-form/step3');
  });
});

describe('WH-448: which weight message shows on an unlocked weight', () => {
  const press = async () => {
    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();
  };

  it.each(['-5', '2.5', 'abc'])('"%s" shows the whole-number message, not "required", and is not saved', async (typed) => {
    await mountStep('create');
    await fillValidItem({ skipWeight: true });
    await fireEvent.changeText(screen.getByLabelText('Weight each, in kilograms'), typed);
    await press();
    expect(mockStore.getState().grnForm.items).toHaveLength(0);
    expect(screen.getByText('Weight must be a whole number')).toBeOnTheScreen();
    expect(screen.queryByText('Weight each is required')).not.toBeOnTheScreen();
  });

  it.each(['', '0', '00', '0.0', '-0', '૦'])('"%s" shows "required" and is not saved', async (typed) => {
    await mountStep('create');
    await fillValidItem({ skipWeight: true });
    if (typed !== '') await fireEvent.changeText(screen.getByLabelText('Weight each, in kilograms'), typed);
    await press();
    expect(mockStore.getState().grnForm.items).toHaveLength(0);
    expect(screen.getByText('Weight each is required')).toBeOnTheScreen();
    expect(screen.queryByText('Weight must be a whole number')).not.toBeOnTheScreen();
  });
});

describe('WH-446: Mark, Floor, Chamber and Weight required on GRN item', () => {
  it.each([
    ['create', false],
    ['create', true],
    ['edit', false],
    ['edit', true],
  ] as const)('%s (offline=%s): blocks save when Weight (empty or 0), Floor, Chamber, or Mark is missing', async (mode, offline) => {
    mockOffline = offline;
    if (mode === 'edit') {
      const header = grnFormReducer(undefined, resetForm()).header;
      mockStore.dispatch(loadGRNData({ grnId: GRN_ID, header, items: [] }));
    }

    // 1. Missing Weight (empty)
    await mountStep(mode);
    await fillValidItem({ skipWeight: true });
    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();
    expect(mockStore.getState().grnForm.items).toHaveLength(0);
    expect(screen.getByText('Weight each is required')).toBeOnTheScreen();

    // 2. Weight = 0
    await fireEvent.changeText(screen.getByLabelText('Weight each, in kilograms'), '0');
    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();
    expect(mockStore.getState().grnForm.items).toHaveLength(0);
    expect(screen.getByText('Weight each is required')).toBeOnTheScreen();
    await screen.unmount();

    // 3. Missing Floor: shows grn.item.floorRequired, error border on Floor part, OK focuses Rack & opens Floor strip
    mockStore = makeStore();
    alertSpy.mockClear();
    await mountStep(mode);
    await fillValidItem({ skipFloor: true });
    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();
    expect(mockStore.getState().grnForm.items).toHaveLength(0);
    expect(screen.getByText('Choose a floor')).toBeOnTheScreen();
    expect(borderOfButton(screen.getByRole('button', { name: 'Floor, not chosen' }))).toEqual({
      color: tokens.status.negative.border,
      width: 2,
    });
    textInputFocus().mockClear();
    const floorOk = (alertSpy.mock.calls[0][2] as { text: string; onPress?: () => void }[])[0];
    await act(async () => {
      floorOk.onPress?.();
      jest.advanceTimersByTime(250);
    });
    expect(focusedLabels()).toContain('Rack');
    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    expect(screen.getByRole('radio', { name: 'Floor F1' })).toBeOnTheScreen();
    await screen.unmount();

    // 4. Missing Chamber: shows grn.item.chamberRequired, error border on Chamber part, OK focuses Rack & opens Chamber strip
    mockStore = makeStore();
    alertSpy.mockClear();
    await mountStep(mode);
    await fillValidItem({ skipChamber: true });
    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();
    expect(mockStore.getState().grnForm.items).toHaveLength(0);
    expect(screen.getByText('Choose a chamber')).toBeOnTheScreen();
    expect(borderOfButton(screen.getByRole('button', { name: 'Chamber, not chosen' }))).toEqual({
      color: tokens.status.negative.border,
      width: 2,
    });
    textInputFocus().mockClear();
    const chamberOk = (alertSpy.mock.calls[0][2] as { text: string; onPress?: () => void }[])[0];
    await act(async () => {
      chamberOk.onPress?.();
      jest.advanceTimersByTime(250);
    });
    expect(focusedLabels()).toContain('Rack');
    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    expect(screen.getByRole('radio', { name: 'Chamber C4' })).toBeOnTheScreen();
    await screen.unmount();

    // 5. Missing Mark
    mockStore = makeStore();
    await mountStep(mode);
    await fillValidItem({ skipMark: true });
    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();
    expect(mockStore.getState().grnForm.items).toHaveLength(0);
    expect(screen.getByText('Mark is required')).toBeOnTheScreen();
  });

  it('saves without Chamber in a facility with no Chamber buttons, and with empty Rack text and no photo', async () => {
    mockPresets.mockResolvedValue({ floor: ['F1'], chamber: [] });
    await mountStep('create');
    await fillValidItem({ skipChamber: true, rackText: '' });

    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();

    expect(alertSpy).not.toHaveBeenCalled();
    expect(mockStore.getState().grnForm.items).toHaveLength(1);
    expect(mockStore.getState().grnForm.items[0]).toMatchObject({
      weight: 50,
      rack: 'F1',
      package_mark: 'MARK1',
      trl_images: [],
    });
  });

  it('does not block saving another line when an old saved line lacks Mark, Floor, Chamber and Weight, while saving that old line requires all four', async () => {
    const oldIncomplete = savedItem({ grn_trl_id: 'old-1', weight: 0, rack: '20B', package_mark: '' });
    const completeSecond = savedItem({ grn_trl_id: 'good-2', item_name: 'Onion' });
    const header = grnFormReducer(undefined, resetForm()).header;
    mockStore.dispatch(loadGRNData({ grnId: GRN_ID, header, items: [oldIncomplete, completeSecond] }));
    await mountStep('edit');

    // Open and save the complete second line -> oldIncomplete does not block it
    await user().press(screen.getByRole('button', { name: /New item 3.*View 2 saved items/ }));
    await user().press(screen.getByRole('button', { name: /Item 2, Onion/ }));
    await fireEvent.changeText(screen.getByLabelText('Mark'), 'MK2');
    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();
    expect(alertSpy).not.toHaveBeenCalled();
    expect(mockStore.getState().grnForm.items[1].package_mark).toBe('MK2');

    // Open the old incomplete line and try to save it -> requires all four
    await user().press(screen.getByRole('button', { name: /New item 3.*View 2 saved items/ }));
    await user().press(screen.getByRole('button', { name: /Item 1, Fictional Potatoes/ }));
    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();

    expect(alertSpy).toHaveBeenCalledWith('Check the item details', expect.any(String), expect.any(Array));
    expect(screen.getByText('Weight each is required')).toBeOnTheScreen();
    expect(screen.getByText('Choose a floor')).toBeOnTheScreen();
    expect(screen.getByText('Mark is required')).toBeOnTheScreen();
  });
});
