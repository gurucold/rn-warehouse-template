/**
 * WH-460 (design/dispatch-entry.md section 9, point 25): on dispatch step 2, while an item's panel is open and the
 * on-screen keyboard is down, the bottom bar holds that item's "Add" (new line) or "Save" (changed line) alone. It does
 * what the strip's button does; with the keyboard up the strip has the button and the bar is hidden; with no panel open
 * the bar is "Back" and "Create dispatch". The real step, the real bar and the real strip; the keyboard's events, the
 * form hook (its calls are what the step saves) and the lot sheet are stand-ins.
 */
import React from 'react';
import { Keyboard } from 'react-native';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { setLanguage } from '@/i18n';
import type { DispatchItemData, GRNDetailHeader, GRNDetailItem } from '@/types/dispatch.types';
import { DispatchItemsStep } from '../DispatchItemsStep';

const CUSTOMER = '22222222-3333-4444-8555-666666666666';
const GRN = '11111111-2222-4333-8444-555555555555';
const ITEM = '33333333-4444-4555-8666-777777777777';
const LOT = '44444444-5555-4666-8777-888888888888';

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
const grnHeader: GRNDetailHeader = { id: GRN, gr_no: 'G0311', date: '2026-10-01', customer_id: CUSTOMER, customer_name: 'Example Traders' };
const lot: GRNDetailItem = { id: LOT, item_id: ITEM, item_name: 'Example Potatoes', quantity: 100, stock: 95, package_mark: 'M1', rack: 'R1', weight: 50 };

const mockForm = {
  header: { disp_no: 'DD0001', disp_date: '2026-10-01', customer_id: CUSTOMER, customer_name: 'Example Traders' },
  items: [] as DispatchItemData[],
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
  navigateToStep: jest.fn(async (_step: number) => true),
  resetFormState: jest.fn(),
  submitForm: jest.fn(),
  getLoadedUpdatedAt: jest.fn(),
  reloadDispatch: jest.fn(),
  updateHeaderField: jest.fn(),
  handleDispNoChange: jest.fn(),
};
const mockGoods: { onSelect?: (grn: GRNDetailHeader, lot: GRNDetailItem) => unknown } = {};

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
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }), addEventListener: () => () => undefined },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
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
  ConfirmDialog: ({ visible, title }: { visible: boolean; title: string }) => {
    if (!visible) return null;
    const { createElement } = jest.requireActual('react');
    return createElement(jest.requireActual('react-native').Text, null, title);
  },
}));
jest.mock('@/components/SwipeableFormStep', () => ({
  __esModule: true,
  default: (props: { children: unknown }) => props.children,
}));
jest.mock('@/components/DispatchStepIndicator', () => ({ DispatchStepIndicator: () => null, dispatchSteps: () => [] }));
jest.mock('@/features/dispatch/components/ChooseGoodsSheet', () => ({
  ChooseGoodsSheet: (props: { onSelect: typeof mockGoods.onSelect }) => {
    mockGoods.onSelect = props.onSelect;
    return null;
  },
}));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailByNumber: jest.fn() }));
jest.mock('@/services/orderEffects', () => ({
  previewCreateDispatch: jest.fn(async () => null),
  previewUpdateDispatch: jest.fn(async () => null),
  orderEffectLines: jest.fn(() => []),
  withOrderEffects: jest.fn((msg: string) => msg),
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));

let showHandlers: Array<() => void> = [];
let hideHandlers: Array<() => void> = [];
const keyboardUp = () => act(async () => { showHandlers.forEach((h) => h()); });
const keyboardDown = () => act(async () => { hideHandlers.forEach((h) => h()); });
const bags = () => screen.getByLabelText('Bags to dispatch');
const barAdd = () => screen.getByTestId('dispatch-items-bar-add');
const openNewItem = async () => {
  await render(<DispatchItemsStep mode="create" />);
  await act(async () => { mockGoods.onSelect!(grnHeader, lot); });
};
const openSavedLine = async () => {
  mockForm.items = [saved()];
  await render(<DispatchItemsStep mode="create" />);
  const user = userEvent.setup({ delay: 0 });
  await user.press(screen.getByTestId('dispatch-items-line-line-1'));
  await user.press(screen.getByTestId('dispatch-items-edit-line-1'));
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mockForm.items = [];
  mockForm.heldBags = {};
  mockGoods.onSelect = undefined;
  showHandlers = [];
  hideHandlers = [];
  setLanguage('en');
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: () => void) => {
    if (name === 'keyboardDidShow') showHandlers.push(handler);
    if (name === 'keyboardDidHide') hideHandlers.push(handler);
    return { remove: jest.fn() };
  }) as never);
});
afterEach(() => {
  setLanguage('en');
  jest.restoreAllMocks();
});

describe('keyboard down, a new item open', () => {
  it('the bar holds Add alone, named Add, and the Back / Create dispatch pair and the old note are gone', async () => {
    await openNewItem();

    expect(screen.getByRole('button', { name: 'Add' })).toBe(barAdd());
    expect(screen.queryByRole('button', { name: 'Back to dispatch details' })).not.toBeOnTheScreen();
    expect(screen.queryByTestId('dispatch-review-submit')).not.toBeOnTheScreen();
    expect(screen.queryByText('Add or close the open item first.')).not.toBeOnTheScreen();
  });

  it('Add is disabled until a quantity is typed, and the strip is not shown', async () => {
    await openNewItem();
    expect(barAdd()).toBeDisabled();
    expect(screen.queryByTestId('dispatch-quantity-strip-add')).not.toBeOnTheScreen();

    await fireEvent.changeText(bags(), '4');
    expect(barAdd()).toBeEnabled();
  });

  it('Add with a quantity adds that line, closes the panel and the bar returns to Create dispatch', async () => {
    const user = userEvent.setup({ delay: 0 });
    await openNewItem();
    await fireEvent.changeText(bags(), '4');

    await user.press(barAdd());

    expect(mockForm.addFormItems).toHaveBeenCalledTimes(1);
    expect(mockForm.addFormItems).toHaveBeenCalledWith([expect.objectContaining({ grnItems_id: LOT, disp_quantity: 4 })]);
    expect(screen.queryByTestId('dispatch-items-panel')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('dispatch-items-bar-add')).not.toBeOnTheScreen();
    expect(screen.getByTestId('dispatch-review-submit')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Back to dispatch details' })).toBeOnTheScreen();
  });

  it('more bags than the stock: the same error as the keyboard route, nothing is added and the panel stays open', async () => {
    const user = userEvent.setup({ delay: 0 });
    await openNewItem();
    await fireEvent.changeText(bags(), '120');

    await user.press(barAdd());

    expect(mockForm.addFormItems).not.toHaveBeenCalled();
    expect(screen.getByText('Enter 95 bags or fewer. That is the available stock.')).toBeOnTheScreen();
    expect(screen.getByTestId('dispatch-items-panel')).toBeOnTheScreen();
    expect(bags()).toHaveDisplayValue('120');
    expect(barAdd()).toBeOnTheScreen();
  });
});

describe('keyboard down, a saved line open for change', () => {
  it('the bar holds Save alone, and pressing it saves the changed quantity', async () => {
    const user = userEvent.setup({ delay: 0 });
    await openSavedLine();

    expect(screen.getByRole('button', { name: 'Save' })).toBe(barAdd());
    expect(screen.queryByRole('button', { name: 'Add' })).not.toBeOnTheScreen();
    expect(barAdd()).toBeEnabled();

    await fireEvent.changeText(bags(), '8');
    await user.press(barAdd());

    expect(mockForm.updateFormItem).toHaveBeenCalledTimes(1);
    expect(mockForm.updateFormItem).toHaveBeenCalledWith('line-1', expect.objectContaining({ unique_id: 'line-1', disp_quantity: 8 }));
    expect(mockForm.addFormItems).not.toHaveBeenCalled();
    expect(screen.queryByTestId('dispatch-items-panel')).not.toBeOnTheScreen();
  });

  it('with the quantity cleared Save is disabled', async () => {
    await openSavedLine();
    await fireEvent.changeText(bags(), '');
    expect(barAdd()).toBeDisabled();
  });
});

describe('keyboard up', () => {
  it('the strip has the one Add button and the bar button is not there (no duplicate)', async () => {
    await openNewItem();
    await fireEvent(bags(), 'focus');
    await keyboardUp();

    expect(screen.getByTestId('dispatch-quantity-strip-add')).toBeOnTheScreen();
    expect(screen.queryByTestId('dispatch-items-bar-add')).not.toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: 'Add' })).toHaveLength(1);
    expect(screen.queryByTestId('dispatch-review-submit')).not.toBeOnTheScreen();
  });

  it('putting the keyboard down swaps the strip button for the bar button, and a keyboard up swaps it back', async () => {
    await openNewItem();
    await fireEvent(bags(), 'focus');
    await keyboardUp();
    await keyboardDown();

    expect(screen.queryByTestId('dispatch-quantity-strip-add')).not.toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: 'Add' })).toHaveLength(1);
    expect(barAdd()).toBeOnTheScreen();

    await keyboardUp();
    expect(screen.getByTestId('dispatch-quantity-strip-add')).toBeOnTheScreen();
    expect(screen.queryByTestId('dispatch-items-bar-add')).not.toBeOnTheScreen();
  });

  it('an edited line shows Save on the strip and none on the bar', async () => {
    await openSavedLine();
    await fireEvent(bags(), 'focus');
    await keyboardUp();

    expect(screen.getByTestId('dispatch-quantity-strip-add')).toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: 'Save' })).toHaveLength(1);
    expect(screen.queryByTestId('dispatch-items-bar-add')).not.toBeOnTheScreen();
  });
});

describe('no item open', () => {
  it('the bar is Back and Create dispatch as before, with no item button', async () => {
    mockForm.items = [saved()];
    await render(<DispatchItemsStep mode="create" />);

    expect(screen.queryByTestId('dispatch-items-bar-add')).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Back to dispatch details' })).toBeOnTheScreen();
    expect(screen.getByTestId('dispatch-review-submit')).toBeEnabled();
  });

  it('with the keyboard up the bar is hidden, as before', async () => {
    mockForm.items = [saved()];
    await render(<DispatchItemsStep mode="create" />);
    await keyboardUp();

    expect(screen.queryByTestId('dispatch-review-submit')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('dispatch-items-bar-add')).not.toBeOnTheScreen();
  });

  it('Create dispatch with no item open still asks to create the dispatch, and saves no line', async () => {
    const user = userEvent.setup({ delay: 0 });
    mockForm.items = [saved()];
    await render(<DispatchItemsStep mode="create" />);

    await user.press(screen.getByTestId('dispatch-review-submit'));

    expect(await screen.findByText('Create dispatch DD0001?')).toBeOnTheScreen();
    expect(mockForm.addFormItems).not.toHaveBeenCalled();
    expect(mockForm.updateFormItem).not.toHaveBeenCalled();
  });

  it('closing the open item with its X brings Back and Create dispatch back', async () => {
    const user = userEvent.setup({ delay: 0 });
    await openNewItem();
    await user.press(screen.getByRole('button', { name: 'Clear this item' }));

    expect(screen.queryByTestId('dispatch-items-bar-add')).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Back to dispatch details' })).toBeOnTheScreen();
  });
});

describe('Gujarati', () => {
  it('the bar button reads ઉમેરો for a new item and સાચવો for a changed one, and is spoken the same', async () => {
    setLanguage('gu');
    await openNewItem();
    expect(barAdd()).toHaveTextContent('ઉમેરો');
    expect(screen.getByRole('button', { name: 'ઉમેરો' })).toBe(barAdd());
  });

  it('a changed line reads સાચવો', async () => {
    setLanguage('gu');
    await openSavedLine();
    expect(barAdd()).toHaveTextContent('સાચવો');
    expect(screen.getByRole('button', { name: 'સાચવો' })).toBe(barAdd());
  });
});
