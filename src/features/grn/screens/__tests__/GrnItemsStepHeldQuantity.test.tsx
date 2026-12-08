/**
 * WH-566 (Design 7.11i): the items step of the Correct form of a held Edit GRN. A dispatched line whose quantity the held change set
 * (`locks.heldQty`) has its quantity open, with item and packing still locked ("Item and packing locked"); it may not go below what
 * has left the lot (the `belowDispatched` error under Quantity, and Next is blocked, also for a held line never opened). Plain
 * Edit GRN, and a lot on an invoice, keep the quantity locked. Same harness as GrnItemsStepBelowDispatched.test.tsx: the step is
 * real, its child components are stand-ins that show and call the real props.
 */
import React from 'react';
import { Alert } from 'react-native';
import { render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { GrnItemsStep } from '@/features/grn/screens/GrnItemsStep';
import { LOCK_TAG, type LineLock } from '@/features/grn/utils/lineLock';
import * as yup from 'yup';
import { receiptQuantitySchema, receiptStockSchema } from '@/features/grn/schemas/grnValidation';
import { reconcileItems, updateItem } from '@/store/slices/grnFormSlice';

const GRN_ID = '11111111-2222-4333-8444-555555555555';
const LINE_ID = '55555555-2222-4333-8444-555555555555';
const ITEM_ID = '66666666-2222-4333-8444-555555555555';

const mockDispatch = jest.fn();
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, grnForm: { items: [] } }),
}));

const storedLine = (qty: number, locks?: Record<string, unknown>) => ({
  locks,
  grn_trl_id: LINE_ID,
  item_table_id: ITEM_ID,
  item_name: 'Example Potatoes',
  packaging: 'Bag',
  qty,
  stock: 2,
  weight: 50,
  rack: 'C3',
  package_mark: '',
  trl_images: [],
});
const mockForm: Record<string, unknown> = {};
jest.mock('@/hooks', () => ({ useGRNForm: () => mockForm }));

jest.mock('@/features/grn/components/HorizontalItemForm', () => ({
  HorizontalItemForm: require('react').forwardRef((props: {
    currentItem: Record<string, unknown> & { errors?: { qty?: string } };
    onFieldChange: (field: string, value: string) => void;
    onSaveItem: () => unknown;
    isQtyLocked?: boolean;
    isItemLocked?: boolean;
    isValid: boolean;
  }, _ref: unknown) => {
    const { Pressable, Text, TextInput, View } = require('react-native');
    const { createElement } = require('react');
    return createElement(
      View,
      null,
      ['item_table_id', 'item_name', 'qty', 'rack'].map((field) =>
        createElement(TextInput, {
          key: field,
          accessibilityLabel: field,
          value: String(props.currentItem[field] ?? ''),
          onChangeText: (value: string) => props.onFieldChange(field, value),
        })),
      createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Save line', disabled: !props.isValid, onPress: props.onSaveItem }),
      createElement(Text, { testID: 'qty-state' }, props.isQtyLocked ? 'qty locked' : 'qty open'),
      createElement(Text, { testID: 'item-state' }, props.isItemLocked ? 'item locked' : 'item open'),
      props.currentItem.errors?.qty ? createElement(Text, null, props.currentItem.errors.qty) : null
    );
  }),
}));
jest.mock('@/features/grn/components/ItemsSummaryBottomSheet', () => ({
  __esModule: true,
  default: (props: { items: { grn_trl_id: string }[]; lineLocks?: Map<string, LineLock>; onEditItem: (item: unknown) => void }) => {
    const { Pressable, Text, View } = require('react-native');
    const { createElement } = require('react');
    const { LOCK_TAG: tags } = require('@/features/grn/utils/lineLock') as { LOCK_TAG: typeof LOCK_TAG };
    return createElement(
      View,
      null,
      props.items.map((item) => {
        const lock = props.lineLocks?.get(item.grn_trl_id);
        return createElement(
          View,
          { key: item.grn_trl_id },
          createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel: `Edit ${item.grn_trl_id}`, onPress: () => props.onEditItem(item) }),
          lock ? createElement(Text, { testID: 'sheet-lock-tag' }, tags[lock]()) : null
        );
      })
    );
  },
}));
jest.mock('@/components/WizardBottomBar', () => ({
  __esModule: true,
  default: (props: { onNext: () => unknown }) =>
    require('react').createElement(require('react-native').Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Next', onPress: props.onNext }),
}));
jest.mock('@/components/GRNStepIndicator', () => ({ GRNStepIndicator: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock'));
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => ({ id: '11111111-2222-4333-8444-555555555555' }),
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('@/config/nativeHandoff', () => ({ withNativeHandoff: (run: () => unknown) => run() }));
jest.mock('@/features/grn/services/imageUploadService', () => ({
  deleteGRNImage: jest.fn(),
  generateTempGRNId: () => 'temp_grn_generated',
  uploadGRNItemImage: jest.fn(),
  validateImageFile: () => ({ valid: true }),
}));

function useForm(items: ReturnType<typeof storedLine>[]) {
  Object.assign(mockForm, {
    header: { gr_no: 'A0010' },
    items,
    validationErrors: {},
    grnId: GRN_ID,
    tempGrnId: null,
    isCreateMode: false,
    resetFormState: jest.fn(),
  });
}

const user = userEvent.setup({ delay: 0 });
const show = () => render(<GrnItemsStep mode="edit" />);
const press = (name: string) => user.press(screen.getByRole('button', { name }));
const setQty = async (value: string) => {
  const input = screen.getByLabelText('qty');
  await user.clear(input);
  await user.paste(input, value);
};
const base = { hasHistory: true, onOrder: false };
// The held quantity 1 on a lot with 3 bags dispatched (the WH-307 case): the server's own quantity is 5.
const heldOpen = { ...base, dispatched: true, dispatchedQty: 3, invoiced: false, heldQty: true };
const plainDispatched = { ...base, dispatched: true, dispatchedQty: 3, invoiced: false };
const invoicedHeld = { ...base, dispatched: true, dispatchedQty: 3, invoiced: true, heldQty: true };

describe('Correct form of a held Edit GRN: a dispatched line whose quantity the held change set', () => {
  let alert: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(require('react-native').Vibration, 'vibrate').mockImplementation(() => {});
    jest.spyOn(global, 'requestAnimationFrame').mockImplementation((run: FrameRequestCallback) => { run(0); return 0; });
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('has its quantity open while item and packing stay locked', async () => {
    useForm([storedLine(1, heldOpen)]);
    await show();
    await press(`Edit ${LINE_ID}`);
    expect(screen.getByTestId('qty-state')).toHaveTextContent('qty open');
    expect(screen.getByTestId('item-state')).toHaveTextContent('item locked');
  });

  it('says "Item and packing locked" on the sheet, not "Quantity, item and packing locked"', async () => {
    useForm([storedLine(1, heldOpen)]);
    await show();
    expect(screen.getByTestId('sheet-lock-tag')).toHaveTextContent('Item and packing locked');
    expect(screen.getByTestId('sheet-lock-tag')).not.toHaveTextContent('Quantity');
  });

  it('refuses 2 on a lot with 3 dispatched: the belowDispatched error is under Quantity and the line is not stored', async () => {
    useForm([storedLine(4, heldOpen)]);
    await show();
    await press(`Edit ${LINE_ID}`);
    await setQty('2');
    await press('Save line');

    expect(screen.getByText('2 Bag is less than the 3 Bag already dispatched from this lot.')).toBeOnTheScreen();
    expect(alert).toHaveBeenCalled();
    expect(mockDispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: updateItem.type }));
  });

  it('stores a quantity that covers what has left', async () => {
    useForm([storedLine(1, heldOpen)]);
    await show();
    await press(`Edit ${LINE_ID}`);
    await setQty('4');
    await press('Save line');

    expect(alert).not.toHaveBeenCalled();
    expect(mockDispatch).toHaveBeenCalledWith(updateItem({ grn_trl_id: LINE_ID, item: expect.objectContaining({ qty: 4 }) as never }));
  });

  it('never opened and below what has left: Next opens the line with the error and does not go on to Review', async () => {
    useForm([storedLine(1, heldOpen)]);
    await show();
    await press('Next');

    expect(screen.getByText('1 Bag is less than the 3 Bag already dispatched from this lot.')).toBeOnTheScreen();
    expect(alert).toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('plain Edit GRN (no held quantity): a saved line below what has left, with its quantity locked, does not block Next', async () => {
    useForm([storedLine(1, plainDispatched)]);
    await show();
    await press('Next');

    expect(alert).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith(`/grn-edit/${GRN_ID}/step3`);
  });

  it('never opened and covering what has left: Next goes on to Review', async () => {
    useForm([storedLine(4, heldOpen)]);
    await show();
    await press('Next');

    expect(alert).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith(`/grn-edit/${GRN_ID}/step3`);
  });
});

describe('what stays locked', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(global, 'requestAnimationFrame').mockImplementation((run: FrameRequestCallback) => { run(0); return 0; });
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('plain Edit GRN: a dispatched line keeps its quantity locked and says "Quantity, item and packing locked"', async () => {
    useForm([storedLine(5, plainDispatched)]);
    await show();
    expect(screen.getByTestId('sheet-lock-tag')).toHaveTextContent('Quantity, item and packing locked');
    await press(`Edit ${LINE_ID}`);
    expect(screen.getByTestId('qty-state')).toHaveTextContent('qty locked');
    expect(screen.getByTestId('item-state')).toHaveTextContent('item locked');
  });

  it('a lot on an invoice keeps its quantity locked, even on the Correct form', async () => {
    useForm([storedLine(5, invoicedHeld)]);
    await show();
    expect(screen.getByTestId('sheet-lock-tag')).toHaveTextContent('Quantity, item, packing and weight locked');
    await press(`Edit ${LINE_ID}`);
    expect(screen.getByTestId('qty-state')).toHaveTextContent('qty locked');
  });
});

/**
 * WH-566 send-back: a lot with 200 received, 197 in stock and 3 dispatched. A corrected held quantity moves the stock with it
 * (quantity less what has left), and the stored line then passes the form's own rule "Stock cannot exceed the received quantity".
 */
describe('the stock follows a corrected held quantity (200 received, 197 in stock, 3 dispatched)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(require('react-native').Vibration, 'vibrate').mockImplementation(() => {});
    jest.spyOn(global, 'requestAnimationFrame').mockImplementation((run: FrameRequestCallback) => { run(0); return 0; });
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  /** The line as the Correct form holds it: the server's stock 197 beside the quantity the held change set. */
  const line = (qty: number, stock: number, locks: Record<string, unknown>) => ({ ...storedLine(qty, locks), stock });
  /** The form's own rule, run on what the step stored. */
  const passesStockRule = (qty: number, stock: number) => yup.object({ qty: receiptQuantitySchema, stock: receiptStockSchema }).isValid({ qty, stock });
  const storedFrom = (action: string) => {
    const call = mockDispatch.mock.calls.map(([a]) => a).find((a: { type: string }) => a.type === action);
    return call;
  };

  it('a held 5 on a line never opened: Next stores stock 2, which passes the stock rule, and goes to Review', async () => {
    useForm([line(5, 197, heldOpen)]);
    await show();
    await press('Next');

    const stored = (storedFrom(reconcileItems.type) as { payload: { qty: number; stock: number }[] }).payload[0];
    expect(stored).toMatchObject({ qty: 5, stock: 2 });
    expect(await passesStockRule(stored.qty, stored.stock)).toBe(true);
    expect(router.push).toHaveBeenCalledWith(`/grn-edit/${GRN_ID}/step3`);
  });

  it('a held 1 opened and retyped to 5: the line save stores stock 2, which passes the stock rule', async () => {
    useForm([line(1, 197, heldOpen)]);
    await show();
    await press(`Edit ${LINE_ID}`);
    await setQty('5');
    await press('Save line');

    const stored = (storedFrom(updateItem.type) as { payload: { item: { qty: number; stock: number } } }).payload.item;
    expect(stored).toMatchObject({ qty: 5, stock: 2 });
    expect(await passesStockRule(stored.qty, stored.stock)).toBe(true);
  });

  it('retyped to 250, above the server\'s quantity: stock 247 and it passes', async () => {
    useForm([line(1, 197, heldOpen)]);
    await show();
    await press(`Edit ${LINE_ID}`);
    await setQty('250');
    await press('Save line');

    const stored = (storedFrom(updateItem.type) as { payload: { item: { qty: number; stock: number } } }).payload.item;
    expect(stored).toMatchObject({ qty: 250, stock: 247 });
    expect(await passesStockRule(stored.qty, stored.stock)).toBe(true);
  });

  it('retyped to 2, below what has left: still refused with the below-dispatched error and nothing stored', async () => {
    useForm([line(1, 197, heldOpen)]);
    await show();
    await press(`Edit ${LINE_ID}`);
    await setQty('2');
    await press('Save line');

    expect(screen.getByText('2 Bag is less than the 3 Bag already dispatched from this lot.')).toBeOnTheScreen();
    expect(storedFrom(updateItem.type)).toBeUndefined();
  });

  it('a lot on an invoice keeps the server\'s quantity and stock (190: 7 of the 197 left by a move)', async () => {
    useForm([line(200, 190, invoicedHeld)]);
    await show();
    await press('Next');

    expect((storedFrom(reconcileItems.type) as { payload: unknown[] }).payload[0]).toMatchObject({ qty: 200, stock: 190 });
  });

  it('a plain Edit GRN (no held quantity) on a dispatched line keeps its stored stock', async () => {
    useForm([line(200, 190, plainDispatched)]);
    await show();
    await press('Next');

    expect((storedFrom(reconcileItems.type) as { payload: unknown[] }).payload[0]).toMatchObject({ qty: 200, stock: 190 });
  });
});
