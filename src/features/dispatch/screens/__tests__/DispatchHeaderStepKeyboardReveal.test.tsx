/**
 * WH-558: Dispatch step 1 docks KeyboardStripSlot (`docked={stripHidesBar}`, `scrollRef={stripHidesBar ? scrollRef : undefined}`)
 * when vehicle focus + complete required header (`showStripNext`) hides WizardBottomBar, keeps `docked={false}` /
 * `scrollRef={undefined}` otherwise, and sets `keyboardDismissMode="none"` on the step 1 scroll view.
 */
import React from 'react';
import { Keyboard, PixelRatio, StyleSheet, TextInput, View } from 'react-native';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { DispatchHeaderStep } from '../DispatchHeaderStep';

const mockScrolls: number[] = [];
const mockForm: Record<string, unknown> = {};

const resetForm = (over: Record<string, unknown> = {}) => {
  Object.keys(mockForm).forEach((k) => delete mockForm[k]);
  Object.assign(mockForm, {
    header: {
      disp_no: 'D/26-27/0001',
      disp_date: '2026-10-28',
      customer_id: '22222222-3333-4444-8555-666666666666',
      customer_name: 'Example Traders',
      customer_address: '',
      customer_city: '',
      customer_mobile: '',
      registration: 'GJ01AB1234',
      supervisor_id: 'u1',
      supervisor_name: 'Asha',
      note: '',
    },
    images: [],
    validationErrors: {},
    isGeneratingNumber: false,
    isCreateMode: true,
    invoicedNumber: null,
    numberHint: null,
    numberReason: null,
    updateHeaderField: jest.fn(),
    updateHeaderFields: jest.fn(),
    handleDispNoChange: jest.fn(),
    clearFieldValidationError: jest.fn(),
    navigateToStep: jest.fn(),
    resetFormState: jest.fn(),
    validateCurrentStep: jest.fn(),
    ...over,
  });
};

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, auth: { userProfile: { id: 'u1', role: 'staff' } } }),
}));
jest.mock('@/hooks/useDispatchForm', () => ({ useDispatchForm: () => mockForm }));
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() },
  useLocalSearchParams: () => ({}),
  useFocusEffect: jest.fn(),
  useNavigation: () => ({ addListener: jest.fn(() => () => {}) }),
}));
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
    KeyboardAwareScrollView: ReactMock.forwardRef(
      (
        props: {
          children?: unknown;
          keyboardDismissMode?: string;
          onScrollBeginDrag?: () => void;
          onTouchStartCapture?: () => void;
          onTouchEndCapture?: () => void;
          onTouchCancelCapture?: () => void;
          onChangeCapture?: () => void;
        },
        ref: unknown,
      ) => {
        ReactMock.useImperativeHandle(ref, () => ({
          scrollForExtraHeightOnAndroid: (by: number) => {
            mockScrolls.push(by);
          },
          scrollToPosition: jest.fn(),
        }));
        return ReactMock.createElement(
          'View',
          {
            keyboardDismissMode: props.keyboardDismissMode,
            onScrollBeginDrag: props.onScrollBeginDrag,
            onTouchStartCapture: props.onTouchStartCapture,
            onTouchEndCapture: props.onTouchEndCapture,
            onTouchCancelCapture: props.onTouchCancelCapture,
            onChangeCapture: props.onChangeCapture,
          },
          props.children,
        );
      },
    ),
  };
});
jest.mock('@/components/SwipeableFormStep', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/CustomerSearchBottomSheet', () => ({ CustomerSearchBottomSheet: () => null }));
jest.mock('@/features/grn/components/SupervisorBottomSheet', () => ({ SupervisorBottomSheet: () => null }));
jest.mock('@/components/DispatchStepIndicator', () => ({ DispatchStepIndicator: () => null, dispatchSteps: () => [] }));
jest.mock('@/services/vehicle-suggestion-service', () => ({ getTopVehicleSuggestion: jest.fn() }));
jest.mock('@/features/dispatch/services/recentVehiclesService', () => ({
  getRecentVehicles: jest.fn(async () => []),
  isVehicleChip: () => true,
}));

let showHandlers: Array<(event?: unknown) => void> = [];
let hideHandlers: Array<(event?: unknown) => void> = [];

beforeEach(() => {
  resetForm();
  mockScrolls.length = 0;
  showHandlers = [];
  hideHandlers = [];
  jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: (event?: unknown) => void) => {
    if (name === 'keyboardDidShow') showHandlers.push(handler);
    if (name === 'keyboardDidHide') hideHandlers.push(handler);
    return { remove: jest.fn() };
  }) as never);
  jest
    .spyOn(View.prototype as unknown as { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void }, 'measureInWindow')
    .mockImplementation(function (this: { props?: { pointerEvents?: string } }, cb) {
      if (this.props?.pointerEvents === 'box-none') {
        cb(0, 1400, 1080, 100);
      }
    });
  const focusedInput = {
    measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 1360, 900, 60),
  };
  jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue(focusedInput as never);
});

afterEach(() => {
  jest.restoreAllMocks();
});

function stripSlotStyle() {
  if (!screen.root) throw new Error('Expected rendered root');
  const slot = screen.root.queryAll((n) => n.type === 'View' && n.props.pointerEvents === 'box-none', { includeSelf: true })[0];
  return (StyleSheet.flatten(slot.props.style) ?? {}) as Record<string, unknown>;
}

describe('DispatchHeaderStep keyboard reveal & strip docking (WH-558)', () => {
  it('sets keyboardDismissMode="none" on the Step 1 KeyboardAwareScrollView', async () => {
    await render(<DispatchHeaderStep mode="create" />);
    if (!screen.root) throw new Error('Expected rendered root');
    const scrolls = screen.root.queryAll((n) => n.type === 'View' && typeof n.props.onScrollBeginDrag === 'function', { includeSelf: true });
    expect(scrolls).toHaveLength(1);
    expect(scrolls[0]).toHaveProp('keyboardDismissMode', 'none');
  });

  it('docks KeyboardStripSlot with scrollRef when vehicleFocused && showStripNext hides WizardBottomBar, and floats without scrollRef otherwise', async () => {
    await render(<DispatchHeaderStep mode="create" />);

    // Initially vehicle is NOT focused: WizardBottomBar is mounted, KeyboardStripSlot floats without scrollRef.
    expect(screen.getByRole('button', { name: 'Next' })).toBeOnTheScreen();
    expect(screen.queryByTestId('dispatch-vehicle-strip-next')).not.toBeOnTheScreen();

    await act(async () => {
      showHandlers.forEach((h) => h({ endCoordinates: { screenY: 1350, height: 800 } }));
    });
    expect(stripSlotStyle().position).toBe('absolute');
    expect(stripSlotStyle().marginBottom).toBe(150);
    expect(mockScrolls).toHaveLength(0);

    // Focusing Vehicle while showStripNext is true hides WizardBottomBar, docks the slot, and passes scrollRef.
    await fireEvent(screen.getByLabelText('Vehicle registration'), 'focus');
    expect(screen.getByTestId('dispatch-vehicle-strip-next')).toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: 'Next' })).toHaveLength(1);
    expect(stripSlotStyle().position).toBeUndefined();
    expect(stripSlotStyle().marginBottom).toBe(150);
    expect(mockScrolls.length).toBeGreaterThanOrEqual(1);
    expect(mockScrolls[mockScrolls.length - 1]).toBeGreaterThan(0);

    // Focusing another field (Notes) blurs Vehicle: WizardBottomBar returns and slot reverts to floating without scrollRef.
    mockScrolls.length = 0;
    await fireEvent(screen.getByLabelText('Vehicle registration'), 'blur');
    await userEvent.press(screen.getByRole('button', { name: 'Add a note' }));
    await fireEvent(screen.getByLabelText('Notes'), 'focus');
    expect(screen.queryByTestId('dispatch-vehicle-strip-next')).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Next' })).toBeOnTheScreen();
    expect(stripSlotStyle().position).toBe('absolute');
    expect(mockScrolls).toHaveLength(0);
  });

  it('keeps WizardBottomBar mounted and KeyboardStripSlot floating when vehicle is focused but showStripNext is false', async () => {
    resetForm({
      header: {
        ...(mockForm.header as Record<string, unknown>),
        registration: '',
      },
    });
    await render(<DispatchHeaderStep mode="create" />);

    await fireEvent(screen.getByLabelText('Vehicle registration'), 'focus');
    await act(async () => {
      showHandlers.forEach((h) => h({ endCoordinates: { screenY: 1350, height: 800 } }));
    });

    expect(screen.queryByTestId('dispatch-vehicle-strip-next')).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Next' })).toBeOnTheScreen();
    expect(stripSlotStyle().position).toBe('absolute');
    expect(mockScrolls).toHaveLength(0);
  });
});
