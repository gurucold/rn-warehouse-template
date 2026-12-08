/**
 * WH-228 / WH-557: on the dispatch items step the bags field and its "Enter N bags or fewer" line end above the
 * lifted WizardBottomBar / docked KeyboardStripSlot while the keyboard is up, upperScroll keeps the keyboard open on
 * drag (`keyboardDismissMode="none"`), tableArea clips with `overflow: 'hidden'`, and WH-460 / WH-462 stay intact.
 */
import React from 'react';
import { Keyboard, PixelRatio, StyleSheet, TextInput, View } from 'react-native';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { expectRevealWired, recordedRevealRefs } from '@/tests/helpers/revealWiring';
import { reviewLine } from '@/tests/helpers/dispatchReviewFixtures';
import type { DispatchItemData } from '@/types/dispatch.types';
import { DispatchItemsStep } from '../DispatchItemsStep';

const CUSTOMER = '22222222-3333-4444-8555-666666666666';
const GRN = '11111111-2222-4333-8444-555555555555';

const mockForm = {
  header: { disp_no: 'DD0001', customer_id: '22222222-3333-4444-8555-666666666666', customer_name: 'Example Traders' },
  items: [] as DispatchItemData[],
  images: [] as unknown[],
  validationErrors: {},
  heldBags: {} as Record<string, number>,
  orderLots: {} as Record<string, unknown>,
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
  navigateToStep: jest.fn(),
  resetFormState: jest.fn(),
  submitForm: jest.fn(),
  getLoadedUpdatedAt: jest.fn(),
  reloadDispatch: jest.fn(),
  updateHeaderField: jest.fn(),
  handleDispNoChange: jest.fn(),
};

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } }),
}));
jest.mock('@/hooks/useDispatchForm', () => ({ useDispatchForm: () => mockForm }));
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => ({}),
  useFocusEffect: jest.fn(),
}));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }), addEventListener: () => () => undefined },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/hooks/useRevealFocusedField', () => require('@/tests/helpers/revealWiring').recordRevealRefs());
const mockScrolls: number[] = [];
jest.mock('react-native-keyboard-aware-scroll-view', () => {
  const React = require('react');
  return {
    KeyboardAwareScrollView: React.forwardRef((props: { children?: unknown; keyboardDismissMode?: string; onScrollBeginDrag?: () => void; onTouchStartCapture?: () => void; onTouchEndCapture?: () => void; onTouchCancelCapture?: () => void; onChangeCapture?: () => void }, ref: unknown) => {
      React.useImperativeHandle(ref, () => ({
        scrollForExtraHeightOnAndroid: (by: number) => { mockScrolls.push(by); },
        scrollToPosition: jest.fn(),
      }));
      return React.createElement('View', {
        keyboardDismissMode: props.keyboardDismissMode,
        onScrollBeginDrag: props.onScrollBeginDrag,
        onTouchStartCapture: props.onTouchStartCapture,
        onTouchEndCapture: props.onTouchEndCapture,
        onTouchCancelCapture: props.onTouchCancelCapture,
        onChangeCapture: props.onChangeCapture,
      }, props.children);
    }),
  };
});
jest.mock('@/components/ConfirmDialog', () => ({ ConfirmDialog: 'ConfirmDialog' }));
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: 'SwipeableFormStep' }));
jest.mock('@/components/DispatchStepIndicator', () => ({ DispatchStepIndicator: () => null, dispatchSteps: () => [] }));
let mockSelectGoods: ((grn: unknown, lot: unknown) => void) | undefined;
jest.mock('@/features/dispatch/components/ChooseGoodsSheet', () => ({
  ChooseGoodsSheet: (props: { onSelect: typeof mockSelectGoods }) => {
    mockSelectGoods = props.onSelect;
    return null;
  },
}));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailByNumber: jest.fn() }));
jest.mock('@/services/orderEffects', () => ({
  ...jest.requireActual('@/services/orderEffects'),
  previewCreateDispatch: jest.fn(async () => null),
  previewUpdateDispatch: jest.fn(async () => null),
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));

let showHandlers: Array<(event?: unknown) => void> = [];
let hideHandlers: Array<(event?: unknown) => void> = [];

beforeEach(async () => {
  mockForm.items = [];
  mockScrolls.length = 0;
  showHandlers = [];
  hideHandlers = [];
  mockSelectGoods = undefined;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: (event?: unknown) => void) => {
    if (name === 'keyboardDidShow') showHandlers.push(handler);
    if (name === 'keyboardDidHide') hideHandlers.push(handler);
    return { remove: jest.fn() };
  }) as never);
  recordedRevealRefs.length = 0;
  await render(<DispatchItemsStep mode="create" />);
  await act(async () => {
    mockSelectGoods?.(
      { id: GRN, gr_no: 'G0311', date: '2026-10-01', customer_id: CUSTOMER, customer_name: 'Example Traders' },
      { id: 'lot-1', item_id: 'potato', item_name: 'Example Potatoes', quantity: 100, stock: 40, package_mark: 'M1', rack: 'R1', weight: 50 },
    );
  });
});
afterEach(() => {
  jest.restoreAllMocks();
});

it('Dispatch Items: shows the over-stock error line under the quantity field', async () => {
  await fireEvent.changeText(screen.getByLabelText('Bags to dispatch'), '100');
  expect(screen.getByText(/^Enter 40 bags or fewer/)).toBeOnTheScreen();
});

it('Dispatch Items: shows the open item\'s Add alone in the bottom bar while the keyboard is down, hides the bar while it is up, and restores it on hide', async () => {
  // WH-460 (design point 25): panel open, keyboard down: the bar holds the item's Add alone. Create dispatch and the
  // old "Add or close the open item first." note are gone.
  expect(screen.getByTestId('dispatch-items-bar-add')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Create dispatch' })).not.toBeOnTheScreen();
  expect(screen.queryByTestId('dispatch-items-finish-open')).not.toBeOnTheScreen();

  await act(async () => { showHandlers.forEach((h) => h({ endCoordinates: { screenY: 1350, height: 800 } })); });

  expect(screen.queryByTestId('dispatch-items-bar-add')).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Create dispatch' })).not.toBeOnTheScreen();
  expect(screen.queryByTestId('dispatch-items-finish-open')).not.toBeOnTheScreen();

  await act(async () => { hideHandlers.forEach((h) => h({})); });

  expect(screen.getByTestId('dispatch-items-bar-add')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Create dispatch' })).not.toBeOnTheScreen();
  expect(screen.queryByTestId('dispatch-items-finish-open')).not.toBeOnTheScreen();
});

it('Dispatch Items: notes a drag on its scroll view (useRevealScrollRef), so a moved bar does not scroll back', () => {
  if (!screen.root) throw new Error('Expected rendered root');
  const scrolls = screen.root.queryAll((n) => n.type === 'View' && typeof n.props.onScrollBeginDrag === 'function', { includeSelf: true });
  expect(scrolls).toHaveLength(1);
  // WH-243: the scroll view carries the step's own reveal handlers (a dropped spread fails here)
  expect(recordedRevealRefs).toHaveLength(1);
  expectRevealWired(scrolls[0], recordedRevealRefs[0]);
});

it('Dispatch Items (WH-557): keeps keyboardDismissMode="none" on upperScroll, docks KeyboardStripSlot with scrollRef, and clips tableArea with overflow: "hidden"', async () => {
  if (!screen.root) throw new Error('Expected rendered root');
  const scrolls = screen.root.queryAll((n) => n.type === 'View' && typeof n.props.onScrollBeginDrag === 'function', { includeSelf: true });
  expect(scrolls[0]).toHaveProp('keyboardDismissMode', 'none');

  // KeyboardStripSlot stays in-flow (docked) and wires scrollRef so covered focused quantity scrolls above the strip.
  jest
    .spyOn(View.prototype as unknown as { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void }, 'measureInWindow')
    .mockImplementation(function (this: { props?: { pointerEvents?: string } }, cb) {
      if (this.props?.pointerEvents === 'box-none') cb(0, 1400, 1080, 100); // bottom 1500, lift 150, barTop 1250
    });
  const focusedInput = {
    measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 1360, 900, 60), // bottom 1420 > barTop 1400
  };
  jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue(focusedInput as never);

  await act(async () => { showHandlers.forEach((h) => h({ endCoordinates: { screenY: 1350, height: 800 } })); });

  const stripSlot = screen.root.queryAll((n) => n.type === 'View' && n.props.pointerEvents === 'box-none', { includeSelf: true })[0];
  const slotStyle = (StyleSheet.flatten(stripSlot.props.style) ?? {}) as Record<string, unknown>;
  expect(slotStyle.position).toBeUndefined();
  expect(slotStyle.marginBottom).toBe(150);
  expect(mockScrolls.length).toBeGreaterThanOrEqual(1);
  expect(mockScrolls[mockScrolls.length - 1]).toBeGreaterThan(0);

  // Saved items: tableArea has overflow: 'hidden' and WH-460/WH-462 hide bottom bar & Total while keyboard is up.
  await act(async () => { hideHandlers.forEach((h) => h({})); });
  mockForm.items = [reviewLine(1)];
  await screen.rerender(<DispatchItemsStep mode="create" />);
  // Close the open item panel so WH-460's no-panel bar + tableArea are shown cleanly.
  await userEvent.press(screen.getByRole('button', { name: 'Clear this item' }));

  const totalText = screen.getByText('Total');
  expect(totalText).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Create dispatch' })).toBeOnTheScreen();

  // Walk up from Total to the tableArea View (whose parent is stepColumn with flex: 1).
  let tableArea: typeof totalText | null = totalText.parent;
  while (tableArea && !(tableArea.type === 'View' && (StyleSheet.flatten(tableArea.props.style) as Record<string, unknown> | undefined)?.flexShrink === 1000)) {
    tableArea = tableArea.parent;
  }
  expect(tableArea).not.toBeNull();
  expect((StyleSheet.flatten(tableArea?.props.style) as Record<string, unknown>).overflow).toBe('hidden');

  await act(async () => { showHandlers.forEach((h) => h({ endCoordinates: { screenY: 1350, height: 800 } })); });
  expect(screen.queryByRole('button', { name: 'Create dispatch' })).not.toBeOnTheScreen();
  expect(screen.queryByText('Total')).not.toBeOnTheScreen();

  await act(async () => { hideHandlers.forEach((h) => h({})); });
  expect(screen.getByRole('button', { name: 'Create dispatch' })).toBeOnTheScreen();
  expect(screen.getByText('Total')).toBeOnTheScreen();
});
