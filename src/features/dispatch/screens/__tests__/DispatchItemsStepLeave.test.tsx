/**
 * Leaving and saving lines on the dispatch items step (step 2 of 2, WH-444).
 *
 * The step holds one open item panel at a time. Saving a line happens with the
 * keyboard's Next key or the strip's Add/Save button (no Review step); the
 * footer's Back asks "Go back to details?" when items would be left behind, and
 * "Create dispatch" is disabled while an item panel is open.
 */
import React from 'react';
import { Keyboard, Platform } from 'react-native';
import type { MutableRefObject } from 'react';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { getTokens, space } from '@/theme/tokens';
import { showAlert } from '@/utils/alert';
import { installHardwareBack } from '@/tests/helpers/hardwareBack';
import { getGRNDetailById, getGRNDetailByNumber } from '@/features/dispatch/services/grnDetailService';
import type { DispatchItemData, GRNDetailHeader, GRNDetailItem } from '@/types/dispatch.types';
import { DispatchItemsStep } from '../DispatchItemsStep';
import DispatchFormStep2 from '../../../../../app/dispatch-form/step2';
import DispatchEditStep2 from '../../../../../app/dispatch-edit/[id]/step2';

const CUSTOMER = '22222222-3333-4444-8555-666666666666';
const GRN = '11111111-2222-4333-8444-555555555555';
const ITEM = '33333333-4444-4555-8666-777777777777';
const LOT = '44444444-5555-4666-8777-888888888888';
const OTHER_LOT = '55555555-6666-4777-8888-999999999999';

/** A saved line: 5 bags of a lot that still holds `grnItems_stock` more. */
const saved = (over: Partial<DispatchItemData> = {}): DispatchItemData => ({
  unique_id: 'line-1',
  grns_id: GRN,
  grns_gr_no: 'G0311',
  grns_date: '2026-10-01',
  grns_customer_name: 'Example Traders',
  grns_customer_id: CUSTOMER,
  grnItems_id: LOT,
  grnItems_item_id: ITEM,
  grnItems_item_name: 'Example Potatoes',
  grnItems_quantity: 100,
  grnItems_stock: 95,
  grnItems_package_mark: 'M1',
  grnItems_rack: 'R1',
  grnItems_weight: 50,
  disp_quantity: 5,
  ...over,
});

const grnHeader = (over: Partial<GRNDetailHeader> = {}): GRNDetailHeader => ({
  id: GRN,
  gr_no: 'G0311',
  date: '2026-10-01',
  customer_id: CUSTOMER,
  customer_name: 'Example Traders',
  ...over,
});

const lotDetail = (over: Partial<GRNDetailItem> = {}): GRNDetailItem => ({
  id: LOT,
  item_id: ITEM,
  item_name: 'Example Potatoes',
  quantity: 100,
  stock: 95,
  package_mark: 'M1',
  rack: 'R1',
  weight: 50,
  ...over,
});

const mockForm = {
  header: { disp_no: 'DD0001', disp_date: '2026-10-01', customer_id: CUSTOMER, customer_name: 'Example Traders' },
  items: [] as DispatchItemData[],
  images: [] as unknown[],
  validationErrors: {},
  heldBags: {} as Record<string, number>,
  isCreateMode: true,
  returnToCaller: false,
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
  navigateToStep: jest.fn(async (_step: number) => true),
  resetFormState: jest.fn(),
  submitForm: jest.fn(),
  getLoadedUpdatedAt: jest.fn(),
  reloadDispatch: jest.fn(),
  updateHeaderField: jest.fn(),
  handleDispNoChange: jest.fn(),
};

const mockProps: {
  indicator?: { onStepPress: (step: number) => unknown; onCancel?: () => void; backOnFirstStep?: { hasData: boolean } };
  swipe?: { onSwipeRight: () => unknown; onSwipeLeft: () => unknown };
  goods?: { onSelect: (grn: GRNDetailHeader, lot: GRNDetailItem) => unknown };
} = {};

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
    useFocusEffect: (callback: () => void | (() => void)) => require('react').useEffect(callback, [callback]),
  };
});
jest.mock('@/features/dispatch/screens', () => ({
  DispatchItemsStep: jest.requireActual('@/features/dispatch/screens/DispatchItemsStep').DispatchItemsStep,
}));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }), addEventListener: () => () => undefined },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: mockInsetBottom, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-keyboard-aware-scroll-view', () => {
  const ReactMock = require('react');
  return {
    KeyboardAwareScrollView: ReactMock.forwardRef((props: { children?: unknown }, ref: unknown) => {
      ReactMock.useImperativeHandle(ref, () => ({ scrollToPosition: jest.fn() }));
      return ReactMock.createElement('KeyboardAwareScrollView', null, props.children);
    }),
  };
});
jest.mock('@/components/ConfirmDialog', () => ({
  ConfirmDialog: ({ visible, title, confirmText, cancelText, onConfirm, onCancel }: {
    visible: boolean; title: string; confirmText: string; cancelText: string; onConfirm: () => void; onCancel: () => void;
  }) => {
    if (!visible) return null;
    const { createElement } = jest.requireActual('react');
    const { Pressable, Text, View } = jest.requireActual('react-native');
    return createElement(
      View,
      null,
      createElement(Text, null, title),
      createElement(Pressable, { accessibilityRole: 'button', onPress: onConfirm }, createElement(Text, null, confirmText)),
      cancelText ? createElement(Pressable, { accessibilityRole: 'button', onPress: onCancel }, createElement(Text, null, cancelText)) : null,
    );
  },
}));
jest.mock('@/components/SwipeableFormStep', () => ({
  __esModule: true,
  default: (props: { children: unknown; onSwipeRight: () => unknown; onSwipeLeft: () => unknown }) => {
    mockProps.swipe = props;
    return props.children;
  },
}));
jest.mock('@/components/DispatchStepIndicator', () => ({
  DispatchStepIndicator: (props: NonNullable<typeof mockProps.indicator>) => {
    mockProps.indicator = props;
    return null;
  },
  dispatchSteps: () => [],
}));
jest.mock('@/features/dispatch/components/ChooseGoodsSheet', () => ({
  ChooseGoodsSheet: (props: NonNullable<typeof mockProps.goods>) => {
    mockProps.goods = props;
    return null;
  },
}));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailById: jest.fn(), getGRNDetailByNumber: jest.fn() }));
jest.mock('@/services/orderEffects', () => ({
  previewCreateDispatch: jest.fn(async () => null),
  previewUpdateDispatch: jest.fn(async () => null),
  orderEffectLines: jest.fn(() => []),
  withOrderEffects: jest.fn((msg: string) => msg),
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));

let mockInsetBottom = 0;
const DETAILS = 1;
const tokens = getTokens('orange', 'light');

const indicator = () => mockProps.indicator!;
const swipe = () => mockProps.swipe!;
const pressButton = (name: string) => userEvent.setup({ delay: 0 }).press(screen.getByRole('button', { name }));
const bags = () => screen.getByLabelText('Bags to dispatch');
const shows = (text: string | RegExp) => expect(screen.getByText(text)).toBeOnTheScreen();
const hides = (text: string | RegExp) => expect(screen.queryByText(text)).not.toBeOnTheScreen();
const BACK_QUESTION = 'Go back to details?';
const quantityLabel = () => screen.getByText(/^Bags to dispatch/);

const pickGoods = (grn: GRNDetailHeader, lot: GRNDetailItem) =>
  act(async () => { mockProps.goods!.onSelect(grn, lot); });

const type = async (text: string) => {
  await fireEvent.changeText(bags(), text);
};

const saveLine = async () => {
  await fireEvent(bags(), 'submitEditing');
};

/** Expands a saved line in DispatchLinesTable and presses its Edit button. */
const correct = async (line: DispatchItemData) => {
  const user = userEvent.setup({ delay: 0 });
  await user.press(screen.getByTestId(`dispatch-items-line-${line.unique_id}`));
  await user.press(screen.getByTestId(`dispatch-items-edit-${line.unique_id}`));
};
const call = async (how: () => unknown) => {
  await act(async () => { await how(); });
};

// The on-screen keyboard: the step listens to the keyboard's own events (useKeyboardShown), so the tests raise and
// lower it the way the phone does. Down is the starting state.
let showHandlers: Array<() => void> = [];
let hideHandlers: Array<() => void> = [];
const keyboardUp = () => act(async () => { showHandlers.forEach((h) => h()); });
const keyboardDown = () => act(async () => { hideHandlers.forEach((h) => h()); });

let back: ReturnType<typeof installHardwareBack>;
const mount = async (element: React.ReactElement) => {
  await render(element);
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  Object.keys(mockProps).forEach((key) => delete mockProps[key as keyof typeof mockProps]);
  mockForm.items = [];
  mockForm.heldBags = {};
  mockForm.isCreateMode = true;
  mockForm.returnToCaller = false;
  mockForm.isChanged = false;
  jest.mocked(router.canGoBack).mockReturnValue(true);
  mockForm.navigateToStep.mockImplementation(async () => true);
  back = installHardwareBack();
  showHandlers = [];
  hideHandlers = [];
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: () => void) => {
    if (name === 'keyboardDidShow') showHandlers.push(handler);
    if (name === 'keyboardDidHide') hideHandlers.push(handler);
    return { remove: jest.fn() };
  }) as never);
  const detailAnswer = async () => {
    const line = mockForm.items[0] ?? saved();
    return {
      success: true,
      data: {
        grn: grnHeader(),
        items: [
          lotDetail({ stock: line.grnItems_stock }),
          lotDetail({ id: OTHER_LOT, quantity: 40, stock: 40, package_mark: 'M2', rack: 'R2' }),
        ],
      },
    } as unknown as Awaited<ReturnType<typeof getGRNDetailByNumber>>;
  };
  jest.mocked(getGRNDetailById).mockImplementation(detailAnswer);
  jest.mocked(getGRNDetailByNumber).mockImplementation(detailAnswer);
});
afterEach(() => {
  back.restore();
  jest.restoreAllMocks();
});

describe('saving a line on step 2 (keyboard Next or strip Add/Save)', () => {
  it('a correction from 5 to 7 bags is saved and closes the panel', async () => {
    mockForm.items = [saved()];
    await mount(<DispatchItemsStep mode="create" />);
    await correct(mockForm.items[0]);
    expect(bags()).toHaveDisplayValue('5');
    await type('7');

    await saveLine();

    expect(mockForm.updateFormItem).toHaveBeenCalledTimes(1);
    expect(mockForm.updateFormItem).toHaveBeenCalledWith('line-1', expect.objectContaining({ unique_id: 'line-1', disp_quantity: 7 }));
    expect(mockForm.addFormItems).not.toHaveBeenCalled();
    expect(showAlert).not.toHaveBeenCalled();
    expect(screen.queryByTestId('dispatch-items-panel')).not.toBeOnTheScreen();
  });

  it('a new item that is complete is added to the form and closes the panel', async () => {
    await mount(<DispatchItemsStep mode="create" />);
    await pickGoods(grnHeader(), lotDetail());
    await type('4');

    await saveLine();

    expect(mockForm.addFormItems).toHaveBeenCalledTimes(1);
    expect(mockForm.addFormItems).toHaveBeenCalledWith([expect.objectContaining({ grnItems_id: LOT, disp_quantity: 4 })]);
    expect(screen.queryByTestId('dispatch-items-panel')).not.toBeOnTheScreen();
  });

  it('Create dispatch is disabled when no items are saved or while a panel is open', async () => {
    await mount(<DispatchItemsStep mode="create" />);
    expect(screen.getByTestId('dispatch-review-submit')).toBeDisabled();

    mockForm.items = [saved()];
    await screen.rerender(<DispatchItemsStep mode="create" />);
    expect(screen.getByTestId('dispatch-review-submit')).toBeEnabled();

    // A panel is open and the keyboard is down: the bar holds that line's Save alone (WH-460, design point 25), so
    // Create dispatch is not offered at all, and the old note is gone.
    await correct(mockForm.items[0]);
    expect(screen.queryByTestId('dispatch-review-submit')).not.toBeOnTheScreen();
    expect(screen.getByTestId('dispatch-items-bar-add')).toBeOnTheScreen();
    hides('Add or close the open item first.');

    // With the keyboard up the bar is hidden too: still no Create dispatch to press while the panel is open.
    await keyboardUp();
    expect(screen.queryByTestId('dispatch-review-submit')).not.toBeOnTheScreen();
  });

  it('strip Add/Save button saves a new or edited line when quantity is focused', async () => {
    const user = userEvent.setup({ delay: 0 });
    await mount(<DispatchItemsStep mode="create" />);
    await pickGoods(grnHeader(), lotDetail());
    await fireEvent(bags(), 'focus');
    // The strip shows only while the on-screen keyboard is up (WH-460): focus alone is not enough.
    expect(screen.queryByTestId('dispatch-quantity-strip-add')).not.toBeOnTheScreen();
    await keyboardUp();
    expect(screen.getByTestId('dispatch-quantity-strip-add')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();

    await type('6');
    expect(screen.getByTestId('dispatch-quantity-strip-add')).toBeEnabled();
    await user.press(screen.getByTestId('dispatch-quantity-strip-add'));
    expect(mockForm.addFormItems).toHaveBeenCalledTimes(1);
    expect(mockForm.addFormItems).toHaveBeenCalledWith([expect.objectContaining({ grnItems_id: LOT, disp_quantity: 6 })]);
    expect(screen.queryByTestId('dispatch-items-panel')).not.toBeOnTheScreen();

    mockForm.items = [saved()];
    await screen.rerender(<DispatchItemsStep mode="create" />);
    await keyboardDown();
    await correct(mockForm.items[0]);
    await fireEvent(bags(), 'focus');
    await keyboardUp();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    await type('8');
    await user.press(screen.getByTestId('dispatch-quantity-strip-add'));
    expect(mockForm.updateFormItem).toHaveBeenCalledTimes(1);
    expect(mockForm.updateFormItem).toHaveBeenCalledWith('line-1', expect.objectContaining({ disp_quantity: 8 }));
  });

  it('clearing a new item asks "Clear this item?" only when bags were typed', async () => {
    await mount(<DispatchItemsStep mode="create" />);
    await pickGoods(grnHeader(), lotDetail());
    await pressButton('Clear this item');
    hides('Clear this item?');
    expect(screen.queryByTestId('dispatch-items-panel')).not.toBeOnTheScreen();

    await pickGoods(grnHeader(), lotDetail());
    await type('4');
    await pressButton('Clear this item');
    shows('Clear this item?');
    await pressButton('Keep item');
    hides('Clear this item?');
    expect(bags()).toHaveDisplayValue('4');

    await pressButton('Clear this item');
    await pressButton('Clear item');
    hides('Clear this item?');
    expect(screen.queryByTestId('dispatch-items-panel')).not.toBeOnTheScreen();
  });
});

describe('every way back asks "Go back to details?" as the footer\'s Back does', () => {
  const ways: [string, (guard: MutableRefObject<(() => void) | null>) => unknown][] = [
    ['the footer\'s Back', () => pressButton('Back to dispatch details')],
    ['the Details circle', () => call(() => indicator().onStepPress(DETAILS))],
    ['a swipe to the right', () => call(() => swipe().onSwipeRight())],
    ['the Back key\'s guard', (guard) => call(() => guard.current!())],
  ];

  it.each(ways)('%s, with saved items: the question, and step 1 only after "Go back"', async (_name, leave) => {
    mockForm.items = [saved()];
    const guard: MutableRefObject<(() => void) | null> = { current: null };
    await mount(<DispatchItemsStep mode="create" backGuard={guard} />);
    hides(BACK_QUESTION);

    await leave(guard);

    shows(BACK_QUESTION);
    expect(screen.getByRole('button', { name: 'Go back' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Stay' })).toBeOnTheScreen();
    expect(mockForm.navigateToStep).not.toHaveBeenCalled();

    await pressButton('Stay');
    hides(BACK_QUESTION);
    expect(mockForm.navigateToStep).not.toHaveBeenCalled();

    await leave(guard);
    await pressButton('Go back');
    hides(BACK_QUESTION);
    expect(mockForm.navigateToStep).toHaveBeenCalledTimes(1);
    expect(mockForm.navigateToStep).toHaveBeenCalledWith(DETAILS);
  });

  it.each(ways)('%s, with nothing to lose: step 1 at once', async (_name, leave) => {
    const guard: MutableRefObject<(() => void) | null> = { current: null };
    await mount(<DispatchItemsStep mode="create" backGuard={guard} />);

    await leave(guard);

    hides(BACK_QUESTION);
    expect(mockForm.navigateToStep).toHaveBeenCalledTimes(1);
    expect(mockForm.navigateToStep).toHaveBeenCalledWith(DETAILS);
  });

  it('the guard follows the form: nothing saved, then a complete item typed', async () => {
    const guard: MutableRefObject<(() => void) | null> = { current: null };
    await mount(<DispatchItemsStep mode="create" backGuard={guard} />);
    await pickGoods(grnHeader(), lotDetail());
    await type('4');

    await call(() => guard.current!());

    shows(BACK_QUESTION);
    expect(mockForm.navigateToStep).not.toHaveBeenCalled();
  });

  it('the guard is taken away when the step is left', async () => {
    const guard: MutableRefObject<(() => void) | null> = { current: null };
    await mount(<DispatchItemsStep mode="create" backGuard={guard} />);
    expect(guard.current).toEqual(expect.any(Function));

    await screen.unmount();

    expect(guard.current).toBeNull();
  });
});

describe('the phone\'s Back key on the step itself', () => {
  const routes: [string, boolean, React.ReactElement][] = [
    ['a new dispatch', true, <DispatchFormStep2 key="create" />],
    ['an edited dispatch', false, <DispatchEditStep2 key="edit" />],
  ];

  it.each(routes)('%s, with saved items: the question, and step 1 only after "Go back"', async (_name, isCreateMode, route) => {
    mockForm.items = [saved()];
    mockForm.isCreateMode = isCreateMode;
    await mount(route);

    let taken = false;
    await act(async () => { taken = back.press(); });

    expect(taken).toBe(true);
    shows(BACK_QUESTION);
    expect(mockForm.navigateToStep).not.toHaveBeenCalled();
    expect(router.dismissTo).not.toHaveBeenCalled();
    expect(router.back).not.toHaveBeenCalled();

    await pressButton('Go back');
    expect(mockForm.navigateToStep).toHaveBeenCalledTimes(1);
    expect(mockForm.navigateToStep).toHaveBeenCalledWith(DETAILS);
    expect(back.count()).toBe(1);
  });
});

describe('Saving a line stops on a correction that cannot be saved', () => {
  it('with more bags than the lot holds: the field is marked and it stays open', async () => {
    mockForm.items = [saved({ grnItems_stock: 5, original_disp_quantity: 5 })];
    mockForm.heldBags = { [LOT]: 5 };
    mockForm.isCreateMode = false;
    await mount(<DispatchItemsStep mode="edit" />);
    await correct(mockForm.items[0]);
    await type('11');

    await saveLine();

    expect(mockForm.updateFormItem).not.toHaveBeenCalled();
    expect(mockForm.addFormItems).not.toHaveBeenCalled();
    expect(quantityLabel()).toHaveStyle({ color: tokens.status.negative.text });
    shows('Enter 10 bags or fewer. That is the original stock.');
    hides('Quantity cannot exceed available stock');
    expect(bags()).toHaveDisplayValue('11');
    expect(screen.getByTestId('dispatch-items-panel')).toBeOnTheScreen();
  });

  it('with the bags cleared: the field is marked with the reason only on save', async () => {
    mockForm.items = [saved()];
    await mount(<DispatchItemsStep mode="create" />);
    await correct(mockForm.items[0]);
    await type('');
    expect(quantityLabel()).not.toHaveStyle({ color: tokens.status.negative.text });
    hides('Quantity must be at least 1');

    await saveLine();

    expect(mockForm.updateFormItem).not.toHaveBeenCalled();
    expect(quantityLabel()).toHaveStyle({ color: tokens.status.negative.text });
    shows('Quantity must be at least 1');
  });

  it('with "12.5" typed: the text stays in the field with the reason it was already given', async () => {
    mockForm.items = [saved()];
    await mount(<DispatchItemsStep mode="create" />);
    await correct(mockForm.items[0]);
    await type('12.5');
    shows('Quantity must be a whole number');

    await saveLine();

    expect(mockForm.updateFormItem).not.toHaveBeenCalled();
    expect(bags()).toHaveDisplayValue('12.5');
    expect(quantityLabel()).toHaveStyle({ color: tokens.status.negative.text });
    shows('Quantity must be a whole number');
    hides('Quantity must be at least 1');
  });

  it('a corrected number of bags within the limit saves after the stop', async () => {
    mockForm.items = [saved({ grnItems_stock: 5, original_disp_quantity: 5 })];
    mockForm.heldBags = { [LOT]: 5 };
    mockForm.isCreateMode = false;
    await mount(<DispatchItemsStep mode="edit" />);
    await correct(mockForm.items[0]);
    await type('11');
    await saveLine();
    expect(mockForm.updateFormItem).not.toHaveBeenCalled();

    await type('10');
    await saveLine();

    expect(mockForm.updateFormItem).toHaveBeenCalledWith('line-1', expect.objectContaining({ disp_quantity: 10 }));
    expect(screen.queryByTestId('dispatch-items-panel')).not.toBeOnTheScreen();
  });
});

describe('a correction can be given up, in a new dispatch as in an edited one', () => {
  const stopEditing = () => screen.queryAllByRole('button', { name: 'Stop editing this item' });
  const DISCARD_QUESTION = 'Discard changes to this item?';

  const withSavedLine = async (isCreateMode: boolean) => {
    mockForm.items = [saved()];
    mockForm.isCreateMode = isCreateMode;
    await mount(<DispatchItemsStep mode={isCreateMode ? 'create' : 'edit'} />);
  };
  const correcting = async (isCreateMode: boolean) => {
    await withSavedLine(isCreateMode);
    await correct(mockForm.items[0]);
  };

  it.each([
    ['a new dispatch', true],
    ['an edited dispatch', false],
  ])('%s: the panel names the item being corrected and offers "Stop editing this item"', async (_name, isCreateMode) => {
    await withSavedLine(isCreateMode);
    expect(stopEditing()).toHaveLength(0);

    await correct(mockForm.items[0]);

    expect(stopEditing()).toHaveLength(1);
    shows('Example Potatoes · GRN G0311');
  });

  it.each([
    ['more bags than the lot holds', '96', 'Enter 95 bags or fewer. That is the available stock.'],
    ['the bags cleared', '', 'Quantity must be at least 1'],
    ['bags that are not a whole number', '12.5', 'Quantity must be a whole number'],
  ])('a new dispatch, %s: save stops, the correction is given up, and the saved line stays untouched', async (_what, typed, reason) => {
    await correcting(true);
    await type(typed);

    await saveLine();
    expect(mockForm.updateFormItem).not.toHaveBeenCalled();
    shows(reason);
    expect(bags()).toHaveDisplayValue(typed);

    hides(DISCARD_QUESTION);
    await pressButton('Stop editing this item');
    shows(DISCARD_QUESTION);
    expect(screen.getByRole('button', { name: 'Discard changes' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Keep editing' })).toBeOnTheScreen();
    expect(bags()).toHaveDisplayValue(typed);
    await pressButton('Discard changes');

    hides(DISCARD_QUESTION);
    expect(screen.queryByTestId('dispatch-items-panel')).not.toBeOnTheScreen();
    expect(mockForm.updateFormItem).not.toHaveBeenCalled();
    expect(mockForm.removeFormItem).not.toHaveBeenCalled();
    expect(mockForm.addFormItems).not.toHaveBeenCalled();
    expect(mockForm.items).toEqual([saved()]);
  });

  it('a new dispatch: "Keep editing" leaves the correction in the form as typed', async () => {
    await correcting(true);
    await type('96');
    await pressButton('Stop editing this item');

    await pressButton('Keep editing');

    hides(DISCARD_QUESTION);
    expect(stopEditing()).toHaveLength(1);
    expect(bags()).toHaveDisplayValue('96');
  });

  it('a new dispatch: a correction with nothing changed is given up without a question', async () => {
    await correcting(true);
    expect(bags()).toHaveDisplayValue('5');

    await pressButton('Stop editing this item');

    hides(DISCARD_QUESTION);
    expect(screen.queryByTestId('dispatch-items-panel')).not.toBeOnTheScreen();
    expect(mockForm.updateFormItem).not.toHaveBeenCalled();
  });
});

describe('the bottom bar is the shared WizardBottomBar (R1-08)', () => {
  const bar = () => {
    let node: ReturnType<typeof screen.getByRole> = screen.getByTestId('dispatch-review-submit').parent!;
    while (!within(node).queryByRole('button', { name: 'Back to dispatch details' })) node = node.parent!;
    return node;
  };
  const setOS = (os: 'ios' | 'android') => jest.replaceProperty(Platform, 'OS', os);
  afterEach(() => { mockInsetBottom = 0; });

  it('Android: pads by space.md only, with a 34 dp navigation bar inset (the root stack already pads the screen)', async () => {
    setOS('android');
    mockInsetBottom = 34;
    await mount(<DispatchItemsStep mode="create" />);
    expect(bar()).toHaveStyle({ paddingBottom: space.md });
  });

  it('iOS: adds the inset to space.md', async () => {
    setOS('ios');
    mockInsetBottom = 34;
    await mount(<DispatchItemsStep mode="create" />);
    expect(bar()).toHaveStyle({ paddingBottom: 34 + space.md });
  });

  it('keeps its spoken labels, and shows "Add item" and "Create dispatch" (no "Next" button)', async () => {
    await mount(<DispatchItemsStep mode="create" />);
    shows('Add item');
    shows('Create dispatch');
    hides('Next');
    expect(screen.getByRole('button', { name: 'Back to dispatch details' })).toBeOnTheScreen();
    expect(screen.getByTestId('dispatch-review-submit')).toBeOnTheScreen();
  });

  it('keeps Add item pressable with an empty list and disables Create dispatch until a line is added', async () => {
    await mount(<DispatchItemsStep mode="create" />);
    expect(screen.getByRole('button', { name: 'Add item' })).toBeEnabled();
    expect(screen.getByTestId('dispatch-review-submit')).toBeDisabled();
  });
});

describe('Saving a new line that exceeds stock', () => {
  it('more bags than the stock: the field is marked and it stays open', async () => {
    mockForm.items = [saved({ grnItems_id: OTHER_LOT })];
    await mount(<DispatchItemsStep mode="create" />);
    await pickGoods(grnHeader(), lotDetail({ stock: 95 }));
    await type('120');

    await saveLine();

    expect(mockForm.addFormItems).not.toHaveBeenCalled();
    expect(quantityLabel()).toHaveStyle({ color: tokens.status.negative.text });
    shows('Enter 95 bags or fewer. That is the available stock.');
    expect(bags()).toHaveDisplayValue('120');
  });

  it('after the number is brought within the stock, saving adds the line and closes the panel', async () => {
    mockForm.items = [saved({ grnItems_id: OTHER_LOT })];
    await mount(<DispatchItemsStep mode="create" />);
    await pickGoods(grnHeader(), lotDetail({ stock: 95 }));
    await type('120');
    await saveLine();
    expect(mockForm.addFormItems).not.toHaveBeenCalled();

    await type('90');
    await saveLine();

    expect(mockForm.addFormItems).toHaveBeenCalledWith([expect.objectContaining({ grnItems_id: LOT, disp_quantity: 90 })]);
    expect(screen.queryByTestId('dispatch-items-panel')).not.toBeOnTheScreen();
  });
});

describe('changing the GRN or the lot of a line of an edited dispatch', () => {
  const GRN_B = '66666666-7777-4888-8999-000000000000';
  const LOT_B = '77777777-8888-4999-8000-111111111111';
  const lotB = lotDetail({ id: LOT_B, quantity: 60, stock: 30, package_mark: 'M3', rack: 'R3' });

  const openLine = async () => {
    mockForm.items = [saved({ grnItems_stock: 5, original_disp_quantity: 5 })];
    mockForm.heldBags = { [LOT]: 5 };
    mockForm.isCreateMode = false;
    await mount(<DispatchItemsStep mode="edit" />);
    await correct(mockForm.items[0]);
  };
  const chooseOtherLotB = () => pickGoods(grnHeader({ id: GRN_B, gr_no: 'G0400' }), lotB);

  it('another GRN and lot clears the bags and drops held bags from the old lot', async () => {
    await openLine();
    shows('Example Potatoes · GRN G0311');
    expect(bags()).toHaveDisplayValue('5');

    await chooseOtherLotB();

    shows('Example Potatoes · GRN G0400');
    shows('30 in stock');
    expect(bags()).toHaveDisplayValue('');

    await saveLine();
    shows('Quantity must be at least 1');
    expect(mockForm.updateFormItem).not.toHaveBeenCalled();
  });

  it('the item and lot of the new GRN are what is saved', async () => {
    await openLine();
    await chooseOtherLotB();
    await type('12');

    await saveLine();

    expect(mockForm.updateFormItem).toHaveBeenCalledTimes(1);
    expect(mockForm.updateFormItem).toHaveBeenCalledWith('line-1', expect.objectContaining({
      grns_id: GRN_B,
      grns_gr_no: 'G0400',
      grnItems_id: LOT_B,
      disp_quantity: 12,
      original_disp_quantity: 0,
    }));
  });

  it('the same lot chosen again keeps its bags and held stock', async () => {
    await openLine();

    await pickGoods(grnHeader(), lotDetail({ stock: 5 }));

    shows('10 in stock');
    expect(bags()).toHaveDisplayValue('5');
  });

  it('another lot has none of the bags the line holds: its limit is its own stock', async () => {
    await openLine();
    await pickGoods(grnHeader(), lotDetail({ id: OTHER_LOT, stock: 10 }));

    await type('12');
    shows('Enter 10 bags or fewer. That is the available stock.');
    expect(quantityLabel()).toHaveStyle({ color: tokens.status.negative.text });

    await type('10');
    hides('Enter 10 bags or fewer. That is the available stock.');
    expect(quantityLabel()).not.toHaveStyle({ color: tokens.status.negative.text });
  });

  it('choosing the saved lot again gives the line its bags back', async () => {
    await openLine();
    await pickGoods(grnHeader(), lotDetail({ id: OTHER_LOT, stock: 10 }));
    await pickGoods(grnHeader(), lotDetail({ id: LOT, stock: 5 }));

    await type('11');
    shows('Enter 10 bags or fewer. That is the original stock.');
    await type('10');
    hides('Enter 10 bags or fewer. That is the original stock.');
  });

  it('a line moved to another lot and back finds the bags the dispatch held on the first lot', async () => {
    mockForm.items = [saved({ grnItems_id: OTHER_LOT, grnItems_stock: 40, original_disp_quantity: 0 })];
    mockForm.heldBags = { [LOT]: 5 };
    mockForm.isCreateMode = false;
    await mount(<DispatchItemsStep mode="edit" />);
    await correct(mockForm.items[0]);

    await pickGoods(grnHeader(), lotDetail({ id: LOT, stock: 5 }));

    await type('11');
    shows('Enter 10 bags or fewer. That is the original stock.');
    await type('10');
    hides('Enter 10 bags or fewer. That is the original stock.');
    expect(quantityLabel()).not.toHaveStyle({ color: tokens.status.negative.text });
  });

  it('a new line on a lot the dispatch held (its own line was removed) may take those bags too', async () => {
    mockForm.items = [];
    mockForm.heldBags = { [LOT]: 5 };
    mockForm.isCreateMode = false;
    await mount(<DispatchItemsStep mode="edit" />);
    await pickGoods(grnHeader(), lotDetail({ id: LOT, stock: 5 }));

    await type('11');
    shows('Enter 10 bags or fewer. That is the original stock.');
    await type('10');
    expect(quantityLabel()).not.toHaveStyle({ color: tokens.status.negative.text });
  });

  it('a lot the dispatch did not hold has only its own stock, in an edit as in a new dispatch', async () => {
    mockForm.items = [];
    mockForm.heldBags = { [LOT]: 5 };
    mockForm.isCreateMode = false;
    await mount(<DispatchItemsStep mode="edit" />);
    await pickGoods(grnHeader(), lotDetail({ id: OTHER_LOT, stock: 10 }));

    await type('11');
    shows('Enter 10 bags or fewer. That is the available stock.');
  });
});

describe('the X of an edited dispatch on the items step', () => {
  const asksBeforeX = () => indicator().backOnFirstStep!.hasData;
  beforeEach(() => {
    mockForm.items = [saved({ grnItems_stock: 5, original_disp_quantity: 5 })];
    mockForm.heldBags = { [LOT]: 5 };
    mockForm.isCreateMode = false;
  });

  it('asks when the saved form is unchanged but the bags of the line on screen were changed', async () => {
    await mount(<DispatchItemsStep mode="edit" />);
    await correct(mockForm.items[0]);
    await type('7');

    expect(asksBeforeX()).toBe(true);
  });

  it('asks nothing when the saved form is unchanged and the line on screen is as saved', async () => {
    await mount(<DispatchItemsStep mode="edit" />);
    expect(asksBeforeX()).toBe(false);

    await correct(mockForm.items[0]);
    expect(asksBeforeX()).toBe(false);
  });

  it('asks when the saved form was changed, whatever is on screen', async () => {
    mockForm.isChanged = true;
    await mount(<DispatchItemsStep mode="edit" />);

    expect(asksBeforeX()).toBe(true);
  });
});

describe('the X of an edited dispatch, the line on screen', () => {
  const asksBeforeX = () => indicator().backOnFirstStep!.hasData;
  const stopEditing = () => screen.queryAllByRole('button', { name: 'Stop editing this item' });
  const discardQuestionShown = () => screen.queryByText('Discard changes to this item?') !== null;
  const openSavedLine = async () => {
    mockForm.items = [saved({ grnItems_stock: 5, original_disp_quantity: 5 })];
    mockForm.heldBags = { [LOT]: 5 };
    mockForm.isCreateMode = false;
    await mount(<DispatchItemsStep mode="edit" />);
    await correct(mockForm.items[0]);
  };

  it('another lot of the same item with the bags kept: the X asks, and so does "Stop editing this item"', async () => {
    await openSavedLine();
    expect(asksBeforeX()).toBe(false);

    await pickGoods(grnHeader(), lotDetail({ id: OTHER_LOT, stock: 40 }));
    await type('5');

    expect(asksBeforeX()).toBe(true);
    await pressButton('Stop editing this item');
    expect(discardQuestionShown()).toBe(true);
  });

  it('the saved line untouched: the X asks nothing, and "Stop editing this item" gives it up with no question', async () => {
    await openSavedLine();

    expect(asksBeforeX()).toBe(false);
    await pressButton('Stop editing this item');
    expect(discardQuestionShown()).toBe(false);
    expect(stopEditing()).toHaveLength(0);
  });

  it('a new line with something in it: the X asks', async () => {
    mockForm.isCreateMode = false;
    await mount(<DispatchItemsStep mode="edit" />);
    expect(asksBeforeX()).toBe(false);

    await pickGoods(grnHeader(), lotDetail({ id: OTHER_LOT, stock: 40 }));

    expect(asksBeforeX()).toBe(true);
  });

  it('a line confirmed with Save is not asked about: the X goes back to what the saved form says', async () => {
    await openSavedLine();
    await type('7');
    expect(asksBeforeX()).toBe(true);

    await saveLine();

    expect(mockForm.updateFormItem).toHaveBeenCalledTimes(1);
    expect(asksBeforeX()).toBe(false);
  });
});

describe('cancelling from step 2 in create mode (WH-481)', () => {
  it('when returnToCaller is true and router.canGoBack() is true, resets form and calls router.back()', async () => {
    mockForm.returnToCaller = true;
    jest.mocked(router.canGoBack).mockReturnValue(true);
    await mount(<DispatchItemsStep mode="create" />);

    await call(() => indicator().onCancel!());

    expect(mockForm.resetFormState).toHaveBeenCalledTimes(1);
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('when returnToCaller is true and router.canGoBack() is false, resets form and falls back to /(tabs)/dispatch', async () => {
    mockForm.returnToCaller = true;
    jest.mocked(router.canGoBack).mockReturnValue(false);
    await mount(<DispatchItemsStep mode="create" />);

    await call(() => indicator().onCancel!());

    expect(mockForm.resetFormState).toHaveBeenCalledTimes(1);
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/(tabs)/dispatch');
  });

  it('when returnToCaller is false, resets form and replaces to /dispatch', async () => {
    mockForm.returnToCaller = false;
    await mount(<DispatchItemsStep mode="create" />);

    await call(() => indicator().onCancel!());

    expect(mockForm.resetFormState).toHaveBeenCalledTimes(1);
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/dispatch');
  });
});
