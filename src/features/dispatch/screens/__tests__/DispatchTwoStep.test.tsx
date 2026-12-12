/**
 * WH-444 two-step Dispatch form tests:
 * - Step 1: one-row header with number & date buttons, lock icons & alerts on Edit / invoiced date, customer sheet opens
 *   on `transitionEnd` in Create only (not Edit or Generate dispatch), recent-vehicle chips strip omits "—" and shows
 *   "Next" on the strip while hiding the bottom bar, and "Add a note" reveals Notes.
 * - Step 2: quantity strip Add/Save button, double-tap save lock (WH-445), View GRN keeps draft intact, and Create
 *   dispatch after GRN stock drops during a GRN visit still submits and handles server stock refusal cleanly (point 17).
 */
import React from 'react';
import { Keyboard, Platform } from 'react-native';
import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { router, useFocusEffect } from 'expo-router';
import { DispatchHeaderStep } from '@/features/dispatch/screens/DispatchHeaderStep';
import { DispatchItemsStep } from '@/features/dispatch/screens/DispatchItemsStep';
import { getGRNDetailById, getGRNDetailByNumber } from '@/features/dispatch/services/grnDetailService';
import { getRecentVehicles } from '@/features/dispatch/services/recentVehiclesService';
import { showAlert } from '@/utils/alert';
import type { DispatchItemData, GRNDetailHeader, GRNDetailItem } from '@/types/dispatch.types';

const mockOpenSheet = jest.fn();
const mockStripShow = jest.fn();
let mockTransitionListeners: Array<(event: { data?: { closing?: boolean } }) => void> = [];
let mockGoodsSelect: ((grn: GRNDetailHeader, lot: GRNDetailItem) => void) | undefined;

const mockForm: Record<string, unknown> = {};
const resetForm = (over: Record<string, unknown> = {}) => {
  Object.keys(mockForm).forEach((k) => delete mockForm[k]);
  Object.assign(mockForm, {
    header: {
      disp_no: 'I0042',
      disp_date: '2026-10-01',
      customer_id: '',
      customer_name: '',
      customer_address: '',
      customer_city: '',
      customer_mobile: '',
      registration: '',
      supervisor_id: 'u1',
      supervisor_name: 'Asha',
      note: '',
    },
    items: [] as DispatchItemData[],
    images: [],
    heldBags: {},
    orderLots: {},
    validationErrors: {},
    isGeneratingNumber: false,
    dispNoTyped: false,
    dateChosenByUser: false,
    numberReason: null,
    numberHint: null,
    isCreateMode: true,
    isChanged: false,
    isSaving: false,
    isCheckingAnswer: false,
    isReloading: false,
    invoicedNumber: null,
    updateHeaderField: jest.fn((field: string, value: string) => {
      (mockForm.header as Record<string, unknown>)[field] = value;
    }),
    updateHeaderFields: jest.fn((fields: Record<string, unknown>) => {
      Object.assign(mockForm.header as Record<string, unknown>, fields);
    }),
    handleDispNoChange: jest.fn(),
    clearFieldValidationError: jest.fn(),
    addImageToForm: jest.fn(),
    updateImageUploadProgress: jest.fn(),
    updateImageUploadStatus: jest.fn(),
    removeImageFromForm: jest.fn(),
    addFormItems: jest.fn((newItems: DispatchItemData[]) => {
      (mockForm.items as DispatchItemData[]).push(...newItems);
    }),
    updateFormItem: jest.fn(),
    removeFormItem: jest.fn(),
    submitForm: jest.fn(),
    getLoadedUpdatedAt: jest.fn(),
    reloadDispatch: jest.fn(),
    navigateToStep: jest.fn(async () => true),
    resetFormState: jest.fn(),
  }, over);
};

jest.mock('@/hooks/useDispatchForm', () => ({ useDispatchForm: () => mockForm }));
jest.mock('@/features/dispatch/services/recentVehiclesService', () => ({
  getRecentVehicles: jest.fn(),
  isVehicleChip: jest.requireActual('@/features/dispatch/services/recentVehiclesService').isVehicleChip,
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } }),
}));
jest.mock('expo-router', () => {
  const mockRouter = { replace: jest.fn(), back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
  return {
    router: mockRouter,
    useRouter: () => mockRouter,
    useLocalSearchParams: () => ({}),
    useFocusEffect: jest.fn(),
    useNavigation: () => ({
      addListener: (_type: string, cb: (event: { data?: { closing?: boolean } }) => void) => {
        mockTransitionListeners.push(cb);
        return () => { mockTransitionListeners = mockTransitionListeners.filter((listener) => listener !== cb); };
      },
    }),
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
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/CustomerSearchBottomSheet', () => ({
  CustomerSearchBottomSheet: require('react').forwardRef((_props: unknown, ref: unknown) => {
    require('react').useImperativeHandle(ref, () => ({ open: mockOpenSheet, close: jest.fn() }));
    return null;
  }),
}));
jest.mock('@/features/grn/components/SupervisorBottomSheet', () => ({ SupervisorBottomSheet: () => null }));
jest.mock('@/components/KeyboardStrip', () => {
  const ReactMock = require('react');
  return {
    KeyboardStrip: ({ children, trailing, testID }: { children?: React.ReactNode; trailing?: React.ReactNode; testID?: string }) =>
      ReactMock.createElement(require('react-native').View, { testID }, children, trailing),
    KeyboardStripSlot: ReactMock.forwardRef((_props: unknown, ref: unknown) => {
      const [content, setContent] = ReactMock.useState(null);
      ReactMock.useImperativeHandle(ref, () => ({
        show: (el: React.ReactNode) => {
          mockStripShow(el);
          setContent(el);
        },
      }));
      return content;
    }),
  };
});
jest.mock('@/features/dispatch/components/ChooseGoodsSheet', () => ({
  ChooseGoodsSheet: (props: { onSelect: typeof mockGoodsSelect }) => {
    mockGoodsSelect = props.onSelect;
    return null;
  },
}));
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailByNumber: jest.fn(), getGRNDetailById: jest.fn() }));
jest.mock('@/services/orderEffects', () => ({
  ...jest.requireActual('@/services/orderEffects'),
  previewCreateDispatch: jest.fn(async () => null),
  previewUpdateDispatch: jest.fn(async () => null),
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));

beforeEach(() => {
  jest.clearAllMocks();
  mockTransitionListeners = [];
  mockGoodsSelect = undefined;
  jest.mocked(getRecentVehicles).mockResolvedValue([]);
  resetForm();
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('Step 1 (DispatchHeaderStep)', () => {
  it('shows number and date as header buttons with no step-1 number/date inputs, and alerts on locked taps in Edit', async () => {
    resetForm({
      isCreateMode: false,
      invoicedNumber: 'INV-9',
      header: { ...(mockForm.header as object), customer_id: 'c1', customer_name: 'Fictional Traders', registration: 'GJ01AB1234' },
    });
    const user = userEvent.setup({ delay: 0 });
    await render(<DispatchHeaderStep mode="edit" />);

    expect(screen.queryByLabelText('Dispatch number')).not.toBeOnTheScreen();
    const numBtn = screen.getByTestId('dispatch-header-number-button');
    const dateBtn = screen.getByTestId('dispatch-header-date-button');
    expect(numBtn.props.accessibilityLabel).toContain('locked');
    expect(dateBtn.props.accessibilityLabel).toContain('locked');

    await user.press(numBtn);
    expect(showAlert).toHaveBeenCalledWith('Dispatch number', 'A saved dispatch keeps its number.', [{ text: 'OK' }]);

    await user.press(dateBtn);
    expect(showAlert).toHaveBeenCalledWith('Date', expect.stringContaining('INV-9'), [{ text: 'OK' }]);
  });

  it('opens CustomerSearchBottomSheet on transitionEnd in Create (once), and NOT in Edit or Generate dispatch', async () => {
    await render(<DispatchHeaderStep mode="create" />);
    expect(mockOpenSheet).not.toHaveBeenCalled();

    // Closing transition does not open it
    await act(async () => { mockTransitionListeners.forEach((cb) => cb({ data: { closing: true } })); });
    expect(mockOpenSheet).not.toHaveBeenCalled();

    // Opening transition opens it once
    await act(async () => { mockTransitionListeners.forEach((cb) => cb({ data: { closing: false } })); });
    await act(async () => { mockTransitionListeners.forEach((cb) => cb({ data: { closing: false } })); });
    expect(mockOpenSheet).toHaveBeenCalledTimes(1);

    // Generate dispatch (customer already set) does not open it
    mockOpenSheet.mockClear();
    mockTransitionListeners = [];
    resetForm({ header: { ...(mockForm.header as object), customer_id: 'c1', customer_name: 'Fictional Traders' } });
    await render(<DispatchHeaderStep mode="create" />);
    await act(async () => { mockTransitionListeners.forEach((cb) => cb({ data: { closing: false } })); });
    expect(mockOpenSheet).not.toHaveBeenCalled();

    // Edit does not open it
    resetForm({ isCreateMode: false, header: { ...(mockForm.header as object), customer_id: '' } });
    await render(<DispatchHeaderStep mode="edit" />);
    expect(mockTransitionListeners).toHaveLength(0);
    expect(mockOpenSheet).not.toHaveBeenCalled();
  });

  it('opens the customer sheet once; a rerender, a later customer pick or a fresh transition does not open it again (WH-451)', async () => {
    await render(<DispatchHeaderStep mode="create" />);
    await act(async () => { mockTransitionListeners.forEach((cb) => cb({ data: { closing: false } })); });
    expect(mockOpenSheet).toHaveBeenCalledTimes(1);

    // A rerender (the mocked navigation object is new on every render), then a customer chosen, then another transition.
    await screen.rerender(<DispatchHeaderStep mode="create" />);
    (mockForm.header as Record<string, unknown>).customer_id = 'c1';
    (mockForm.header as Record<string, unknown>).customer_name = 'Fictional Traders';
    await screen.rerender(<DispatchHeaderStep mode="create" />);
    await act(async () => { mockTransitionListeners.forEach((cb) => cb({ data: { closing: false } })); });
    expect(mockOpenSheet).toHaveBeenCalledTimes(1);
  });

  it('a customer chosen before the step has opened does not cancel the sheet that the empty step decided on (WH-451)', async () => {
    await render(<DispatchHeaderStep mode="create" />);
    (mockForm.header as Record<string, unknown>).customer_id = 'c1';
    await screen.rerender(<DispatchHeaderStep mode="create" />);
    expect(mockOpenSheet).not.toHaveBeenCalled();
    await act(async () => { mockTransitionListeners.forEach((cb) => cb({ data: { closing: false } })); });
    expect(mockOpenSheet).toHaveBeenCalledTimes(1);
  });

  it('vehicle strip omits "—", chip tap fills field without advancing, shows Next on strip and hides bottom bar', async () => {
    jest.mocked(getRecentVehicles).mockResolvedValue(['—', 'GJ01AB1111', 'GJ01CD2222']);
    resetForm({
      header: { ...(mockForm.header as object), customer_id: 'c1', customer_name: 'Fictional Traders', supervisor_id: 'u1', supervisor_name: 'Asha' },
    });
    const user = userEvent.setup({ delay: 0 });
    await render(<DispatchHeaderStep mode="create" />);

    const vehicleInput = screen.getByLabelText('Vehicle registration');
    await fireEvent(vehicleInput, 'focus');

    // Bottom bar Next is still shown because registration is empty
    expect(screen.getByRole('button', { name: 'Next' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: '—' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'GJ01AB1111' })).toBeOnTheScreen();

    // Chip tap fills field only (does not auto-advance)
    await user.press(screen.getByRole('button', { name: 'GJ01AB1111' }));
    expect(mockForm.updateHeaderField).toHaveBeenCalledWith('registration', 'GJ01AB1111');
    expect(mockForm.navigateToStep).not.toHaveBeenCalled();

    // Rerender with registration filled: strip shows Next, bottom bar hides
    await screen.rerender(<DispatchHeaderStep mode="create" />);
    expect(screen.getByTestId('dispatch-vehicle-strip-next')).toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: 'Next' })).toHaveLength(1);

    await user.press(screen.getByTestId('dispatch-vehicle-strip-next'));
    expect(mockForm.navigateToStep).toHaveBeenCalledWith(2);
  });

  it('reveals Notes field when "Add a note" is pressed', async () => {
    const user = userEvent.setup({ delay: 0 });
    await render(<DispatchHeaderStep mode="create" />);
    expect(screen.queryByLabelText('Notes')).not.toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Add a note' }));
    expect(screen.getByLabelText('Notes')).toBeOnTheScreen();
  });
});

describe('Step 2 (DispatchItemsStep) WH-444 flows', () => {
  const GRN_UUID = '11111111-2222-4333-8444-555555555555';
  const ITEM_UUID = '33333333-4444-4555-8666-777777777777';
  const LOT_UUID = '44444444-5555-4666-8777-888888888888';
  const CUST_UUID = '22222222-3333-4444-8555-666666666666';
  const sampleGrn: GRNDetailHeader = { id: GRN_UUID, gr_no: 'A0298', date: '2026-10-01', customer_id: CUST_UUID, customer_name: 'Fictional Traders' };
  const sampleLot: GRNDetailItem = { id: LOT_UUID, item_id: ITEM_UUID, item_name: 'Apple', quantity: 50, stock: 20, package_mark: 'G/4', packaging: 'boxes', rack: 'F2', weight: 14 };

  it('quantity strip Add button is disabled when empty, enabled when non-empty, and double-tap saves once', async () => {
    resetForm({ header: { ...(mockForm.header as object), customer_id: CUST_UUID, customer_name: 'Fictional Traders' } });
    // The strip shows only while the on-screen keyboard is up (WH-460): raise it the way the phone does.
    const showHandlers: Array<() => void> = [];
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: () => void) => {
      if (name === 'keyboardDidShow') showHandlers.push(handler);
      return { remove: jest.fn() };
    }) as never);
    await render(<DispatchItemsStep mode="create" />);

    await act(async () => { mockGoodsSelect!(sampleGrn, sampleLot); });
    const qtyInput = screen.getByLabelText('Boxes to dispatch');
    await fireEvent(qtyInput, 'focus');
    expect(screen.queryByTestId('dispatch-quantity-strip-add')).not.toBeOnTheScreen();
    await act(async () => { showHandlers.forEach((h) => h()); });

    expect(screen.getByTestId('dispatch-quantity-strip-add')).toBeDisabled();

    await fireEvent.changeText(qtyInput, '5');
    expect(screen.getByTestId('dispatch-quantity-strip-add')).toBeEnabled();

    // Rapid double tap / submit only adds one line (savingLine lock, WH-445)
    await act(async () => {
      qtyInput.props.onSubmitEditing();
      qtyInput.props.onSubmitEditing();
    });
    expect(mockForm.addFormItems).toHaveBeenCalledTimes(1);
    expect(mockForm.addFormItems).toHaveBeenCalledWith([expect.objectContaining({ grnItems_id: LOT_UUID, disp_quantity: 5 })]);
  });

  it('View GRN pushes /grn-details/<id> keeping draft intact, and Create dispatch handles server stock refusal cleanly (point 17)', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const savedLine: DispatchItemData = {
      unique_id: 'u1',
      grns_id: GRN_UUID,
      grns_gr_no: 'A0298',
      grns_date: '2026-10-01',
      grns_customer_name: 'Fictional Traders',
      grns_customer_id: CUST_UUID,
      grnItems_id: LOT_UUID,
      grnItems_item_id: ITEM_UUID,
      grnItems_item_name: 'Apple',
      grnItems_quantity: 50,
      grnItems_stock: 20,
      grnItems_package_mark: 'G/4',
      grnItems_packaging: 'boxes',
      grnItems_rack: 'F2',
      grnItems_weight: 14,
      disp_quantity: 15,
    };
    resetForm({
      header: { ...(mockForm.header as object), customer_id: CUST_UUID, customer_name: 'Fictional Traders' },
      items: [savedLine],
    });
    jest.mocked(mockForm.submitForm as jest.Mock).mockImplementation(async (_inv: boolean, onFailure: (t: string, m: string) => void) => {
      onFailure('Insufficient stock', 'Only 10 boxes left in GRN A0298.');
      return { success: false, error: 'Only 10 boxes left in GRN A0298.' };
    });

    const user = userEvent.setup({ delay: 0 });
    await render(<DispatchItemsStep mode="create" />);

    // Open row -> View GRN
    await user.press(screen.getByTestId('dispatch-items-line-u1'));
    await user.press(screen.getByTestId('dispatch-items-grn-link-u1'));
    expect(router.push).toHaveBeenCalledWith(`/grn-details/${GRN_UUID}`);
    expect(mockForm.resetFormState).not.toHaveBeenCalled();

    // Create dispatch -> Confirm -> server refuses because stock dropped during visit
    await user.press(screen.getByTestId('dispatch-review-submit'));
    expect(await screen.findByText('Create dispatch I0042?')).toBeOnTheScreen();
    const createButtons = screen.getAllByRole('button', { name: 'Create dispatch' });
    await user.press(createButtons[createButtons.length - 1]);
    expect(mockForm.submitForm).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(showAlert).toHaveBeenCalledWith('Insufficient stock', 'Only 10 boxes left in GRN A0298.'));
    expect(mockForm.resetFormState).not.toHaveBeenCalled();
    expect(screen.getByTestId('dispatch-items-line-u1')).toBeOnTheScreen();
  });

  it('uses live lot stock on Edit when higher or lower than stale line stock, and updates an open panel on focus retry (WH-444)', async () => {
    const makeSavedLine = (stock: number, qty = 5): DispatchItemData => ({
      unique_id: 'u1',
      grns_id: GRN_UUID,
      grns_gr_no: 'A0298',
      grns_date: '2026-10-01',
      grns_customer_name: 'Fictional Traders',
      grns_customer_id: CUST_UUID,
      grnItems_id: LOT_UUID,
      grnItems_item_id: ITEM_UUID,
      grnItems_item_name: 'Apple',
      grnItems_quantity: 50,
      grnItems_stock: stock,
      grnItems_package_mark: 'G/4',
      grnItems_packaging: 'boxes',
      grnItems_rack: 'F2',
      grnItems_weight: 14,
      disp_quantity: qty,
    });

    // 1. Live stock higher than stale (10 stale + 5 held = 15 old max; 40 live + 5 held = 45 new max)
    jest.mocked(getGRNDetailById).mockResolvedValue({
      success: true,
      data: { grn: sampleGrn, items: [{ ...sampleLot, stock: 40 }] },
    } as never);
    resetForm({
      isCreateMode: false,
      header: { ...(mockForm.header as object), customer_id: CUST_UUID, customer_name: 'Fictional Traders' },
      items: [makeSavedLine(10, 5)],
      heldBags: { [LOT_UUID]: 5 },
    });

    const user = userEvent.setup({ delay: 0 });
    await render(<DispatchItemsStep mode="edit" />);
    await waitFor(() => expect(getGRNDetailById).toHaveBeenCalledWith(GRN_UUID, true));
    expect(getGRNDetailByNumber).not.toHaveBeenCalled();

    // Simulate initial focus so a subsequent focus callback acts as returning from View GRN
    const focusStockCb = () =>
      jest.mocked(useFocusEffect).mock.calls.map(([cb]) => cb).find((cb) => String(cb).includes('retryStockRef')) as
        | (() => void)
        | undefined;
    await act(async () => { focusStockCb()?.(); });

    await user.press(screen.getByRole('button', { name: /^GRN A0298, Received 50 boxes/ }));
    await user.press(screen.getByRole('button', { name: 'Edit' }));
    expect(await screen.findByText('45 in stock')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Dispatch all 45' })).toBeOnTheScreen();

    // Post-open focus retry (e.g. returning from View GRN): live stock drops to 12 -> max updates to 17
    let resolveRetry!: (value: unknown) => void;
    jest.mocked(getGRNDetailById).mockImplementationOnce(
      () => new Promise((resolve) => { resolveRetry = resolve; }) as never
    );
    await act(async () => { focusStockCb()?.(); });
    await act(async () => {
      resolveRetry({ success: true, data: { grn: sampleGrn, items: [{ ...sampleLot, stock: 12 }] } });
    });
    expect(await screen.findByText('17 in stock')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Dispatch all 17' })).toBeOnTheScreen();

    // Validating/saving against higher live stock (back to 40 -> 45) accepts 30 (above stale 15)
    let resolveRefresh!: (value: unknown) => void;
    jest.mocked(getGRNDetailById).mockImplementationOnce(
      () => new Promise((resolve) => { resolveRefresh = resolve; }) as never
    );
    await act(async () => { focusStockCb()?.(); });
    await act(async () => {
      resolveRefresh({ success: true, data: { grn: sampleGrn, items: [{ ...sampleLot, stock: 40 }] } });
    });
    expect(await screen.findByText('45 in stock')).toBeOnTheScreen();

    const qtyInput = screen.getByLabelText('Boxes to dispatch');
    await user.clear(qtyInput);
    await user.type(qtyInput, '30', { submitEditing: true });
    expect(mockForm.updateFormItem).toHaveBeenCalledWith('u1', expect.objectContaining({ disp_quantity: 30, grnItems_stock: 40 }));

    // 2. Live stock lower than stale (10 stale + 5 held = 15 old max; 2 live + 5 held = 7 new max)
    await screen.unmount();
    jest.clearAllMocks();
    jest.mocked(getGRNDetailById).mockResolvedValue({
      success: true,
      data: { grn: sampleGrn, items: [{ ...sampleLot, stock: 2 }] },
    } as never);
    resetForm({
      isCreateMode: false,
      header: { ...(mockForm.header as object), customer_id: CUST_UUID, customer_name: 'Fictional Traders' },
      items: [makeSavedLine(10, 5)],
      heldBags: { [LOT_UUID]: 5 },
    });

    await render(<DispatchItemsStep mode="edit" />);
    await waitFor(() => expect(getGRNDetailById).toHaveBeenCalledWith(GRN_UUID, true));
    expect(getGRNDetailByNumber).not.toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: /^GRN A0298, Received 50 boxes/ }));
    await user.press(screen.getByRole('button', { name: 'Edit' }));
    expect(await screen.findByText('7 in stock')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Dispatch all 7' })).toBeOnTheScreen();

    const lowerQtyInput = screen.getByLabelText('Boxes to dispatch');
    await user.clear(lowerQtyInput);
    await user.type(lowerQtyInput, '10', { submitEditing: true });
    expect(screen.getByText('Enter 7 boxes or fewer. That is the original stock.')).toBeOnTheScreen();
    expect(mockForm.updateFormItem).not.toHaveBeenCalled();
  });
});

describe('Dispatch Edit: a slow line read against a live stock read (WH-452)', () => {
  const GRN_UUID = '11111111-2222-4333-8444-555555555555';
  const ITEM_UUID = '33333333-4444-4555-8666-777777777777';
  const LOT_UUID = '44444444-5555-4666-8777-888888888888';
  const CUST_UUID = '22222222-3333-4444-8555-666666666666';
  const sampleGrn: GRNDetailHeader = { id: GRN_UUID, gr_no: 'A0298', date: '2026-10-01', customer_id: CUST_UUID, customer_name: 'Fictional Traders' };
  const sampleLot: GRNDetailItem = { id: LOT_UUID, item_id: ITEM_UUID, item_name: 'Apple', quantity: 50, stock: 20, package_mark: 'G/4', packaging: 'boxes', rack: 'F2', weight: 14 };
  const savedLine: DispatchItemData = {
    unique_id: 'u1',
    grns_id: GRN_UUID,
    grns_gr_no: 'A0298',
    grns_date: '2026-10-01',
    grns_customer_name: 'Fictional Traders',
    grns_customer_id: CUST_UUID,
    grnItems_id: LOT_UUID,
    grnItems_item_id: ITEM_UUID,
    grnItems_item_name: 'Apple',
    grnItems_quantity: 50,
    grnItems_stock: 10,
    grnItems_package_mark: 'G/4',
    grnItems_packaging: 'boxes',
    grnItems_rack: 'F2',
    grnItems_weight: 14,
    disp_quantity: 5,
  };
  const answer = (stock: number) => ({ success: true, data: { grn: sampleGrn, items: [{ ...sampleLot, stock }] } });

  /** Opens the saved line for Edit while its own detail read is held back; the screen's first read says 40. */
  const openEditWithSlowRead = async () => {
    jest.mocked(getGRNDetailById).mockResolvedValue(answer(40) as never);
    resetForm({
      isCreateMode: false,
      header: { ...(mockForm.header as object), customer_id: CUST_UUID, customer_name: 'Fictional Traders' },
      items: [savedLine],
      heldBags: { [LOT_UUID]: 5 },
    });
    const user = userEvent.setup({ delay: 0 });
    await render(<DispatchItemsStep mode="edit" />);
    await waitFor(() => expect(getGRNDetailById).toHaveBeenCalledWith(GRN_UUID, true));
    expect(getGRNDetailByNumber).not.toHaveBeenCalled();
    const focusStock = () =>
      jest.mocked(useFocusEffect).mock.calls.map(([cb]) => cb).find((cb) => String(cb).includes('retryStockRef')) as () => void;
    await act(async () => { focusStock()(); }); // first focus only marks the screen as focused once

    let resolveSlow!: (value: unknown) => void;
    // Both the line's own read and the live stock reads go by the GRN's id (WH-542).
    jest.mocked(getGRNDetailById).mockImplementationOnce(() => new Promise((resolve) => { resolveSlow = resolve; }) as never);
    await user.press(screen.getByTestId('dispatch-items-line-u1'));
    await user.press(screen.getByTestId('dispatch-items-edit-u1'));
    expect(await screen.findByText('45 in stock')).toBeOnTheScreen(); // the live figure 40 plus the 5 bags held
    return { focusStock, resolveSlow: (value: unknown) => resolveSlow(value) };
  };

  it('a live read that started and finished before the slow answer keeps its figure', async () => {
    const { focusStock, resolveSlow } = await openEditWithSlowRead();
    jest.mocked(getGRNDetailById).mockResolvedValueOnce(answer(12) as never);
    await act(async () => { focusStock()(); });
    expect(await screen.findByText('17 in stock')).toBeOnTheScreen();

    await act(async () => { resolveSlow(answer(33)); });

    expect(screen.getByText('17 in stock')).toBeOnTheScreen();
    expect(screen.queryByText('38 in stock')).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Dispatch all 17' })).toBeOnTheScreen();
  });

  it('with no live read since, the slow answer sets the figure as before', async () => {
    const { resolveSlow } = await openEditWithSlowRead();

    await act(async () => { resolveSlow(answer(33)); });

    expect(await screen.findByText('38 in stock')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Dispatch all 38' })).toBeOnTheScreen();
  });
});
