/**
 * Leaving the item in the form of the GRN items step (owner decision of
 * 2026-10-14, review finding UX-01): an item that was not checkmarked is asked
 * about on every way out: footer Next and Back, both step circles, the
 * phone's Back key and opening another saved item.
 *
 * Two defects were confirmed on a phone before this:
 *  A. with a correction to a saved item in the form, Next asked nothing and
 *     Review showed the old saved values;
 *  B. "Discard item" went on with the discarded line: it was checked and
 *     stored as if "Save item" had been chosen.
 */
import React from 'react';
import { Alert, Platform } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { configureStore, type UnknownAction } from '@reduxjs/toolkit';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { GrnItemsStep, type GrnItemsBackGuard } from '@/features/grn/screens/GrnItemsStep';
import { uploadGRNItemImage } from '@/features/grn/services/imageUploadService';
import { releaseLocalPhotos } from '@/utils/localPhotoFiles';
import { setLanguage } from '@/i18n';
import grnFormReducer, {
  addItem,
  reconcileItems,
  removeItem,
  restoreItemImages,
  setCurrentStep,
  updateItem,
  type GRNImageData,
  type GRNItemData,
} from '@/store/slices/grnFormSlice';

const GRN_ID = '11111111-2222-4333-8444-555555555555';

const makeStore = () => configureStore({ reducer: { grnForm: grnFormReducer }, middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }) });
let mockStore = makeStore();
const mockActions: UnknownAction[] = [];
const mockDispatch = (action: UnknownAction) => {
  mockActions.push(action);
  return mockStore.dispatch(action);
};
let mockMode: 'create' | 'edit' = 'edit';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' }, grnForm: mockStore.getState().grnForm }),
}));
jest.mock('@/hooks', () => ({
  useGRNForm: () => {
    const items = require('react').useSyncExternalStore(mockStore.subscribe, () => mockStore.getState().grnForm.items);
    return {
      header: { gr_no: 'A0010' },
      items,
      validationErrors: {},
      grnId: mockMode === 'edit' ? GRN_ID : null,
      tempGrnId: null,
      isCreateMode: mockMode === 'create',
      resetFormState: jest.fn(),
    };
  },
}));
// Children are stand-ins that keep their props, so the test can call their handlers.
// The form's stand-in also takes what the step asks of the form through its ref.
const mockFormRef = {
  focusField: jest.fn(),
  resetScroll: jest.fn(),
  revealField: jest.fn(),
  startNextLine: jest.fn(),
  requiredErrors: jest.fn(() => ({})),
};
const mockProps: Record<'form' | 'sheet' | 'bar' | 'indicator', any> = { form: null, sheet: null, bar: null, indicator: null };
jest.mock('@/features/grn/components/HorizontalItemForm', () => ({
  HorizontalItemForm: require('react').forwardRef((props: object, ref: React.Ref<unknown>) => {
    require('react').useImperativeHandle(ref, () => mockFormRef);
    mockProps.form = props;
    return null;
  }),
}));
jest.mock('@/features/grn/components/ItemsSummaryBottomSheet', () => ({
  __esModule: true,
  default: (props: object) => { mockProps.sheet = props; return null; },
}));
jest.mock('@/components/WizardBottomBar', () => ({
  __esModule: true,
  default: (props: object) => { mockProps.bar = props; return null; },
}));
jest.mock('@/components/GRNStepIndicator', () => ({
  GRNStepIndicator: (props: object) => { mockProps.indicator = props; return null; },
}));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => ({ id: '11111111-2222-4333-8444-555555555555' }),
  // The step is in focus for as long as it is mounted.
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));
jest.mock('@/config/nativeHandoff', () => ({ withNativeHandoff: (run: () => unknown) => run() }));
jest.mock('@/features/grn/services/imageUploadService', () => ({
  deleteGRNImage: jest.fn(),
  generateTempGRNId: () => 'temp_grn_generated',
  uploadGRNItemImage: jest.fn(),
  validateImageFile: () => ({ valid: true }),
}));
jest.mock('@/utils/localPhotoFiles', () => ({
  LOCAL_PHOTO_OWNERS: { grnForm: 'grn-form' },
  registerLocalPhoto: jest.fn(async () => true),
  releaseLocalPhotos: jest.fn(async () => 0),
}));

/** Every file given to releaseLocalPhotos, in order. */
const releasedFiles = () => jest.mocked(releaseLocalPhotos).mock.calls.flatMap(([uris]) => [...uris]);

/** Ids shaped as the server's (the item form checks the item id). */
const lineId = (n: number) => `55555555-2222-4333-8444-${String(n).padStart(12, '0')}`;
const itemId = (n: number) => `66666666-2222-4333-8444-${String(n).padStart(12, '0')}`;
const NEW_ITEM_ID = '77777777-2222-4333-8444-555555555555';
const SAVED_PHOTO = 'bbbbbbbb-2222-4333-8444-555555555555';
const savedPhoto: GRNImageData = {
  id: SAVED_PHOTO,
  fileName: 'mark.webp',
  imageUrl: 'https://example.invalid/mark',
  storagePath: 'items/g/l/mark.webp',
  uploadStatus: 'completed',
};

/** Line n: quantity 10 + n, rack R(n mod 4), mark Mn. Line 5 is "Fictional item 5", 15, R1, M5. */
const line = (n: number, overrides: Partial<GRNItemData> = {}): GRNItemData => ({
  grn_trl_id: lineId(n),
  item_table_id: itemId(n % 9),
  item_name: `Fictional item ${n % 9}`,
  packaging: 'Bag',
  qty: 10 + n,
  stock: 10 + n,
  weight: 50,
  rack: `R${n % 4}`,
  package_mark: `M${n}`,
  trl_images: [],
  ...overrides,
});
const lines = (count: number, overrides: Record<number, Partial<GRNItemData>> = {}) =>
  Array.from({ length: count }, (_, index) => line(index + 1, overrides[index + 1]));

const ITEM_ACTIONS: string[] = [addItem.type, updateItem.type, reconcileItems.type, removeItem.type, restoreItemImages.type];
const itemActions = () => mockActions.filter((action) => ITEM_ACTIONS.includes(action.type));
const storedItems = () => mockStore.getState().grnForm.items;
/** The lines Next handed on to Review. */
const sentToReview = () => mockActions.find((action) => action.type === reconcileItems.type)?.payload as GRNItemData[] | undefined;
const wentToDetails = () => mockActions.some((action) => action.type === setCurrentStep.type && action.payload === 1);

type Tree = Awaited<ReturnType<typeof render>>;
async function mountStep(mode: 'create' | 'edit', stored: GRNItemData[], backGuard?: React.RefObject<GrnItemsBackGuard | null>) {
  mockMode = mode;
  mockStore = makeStore();
  stored.forEach((item) => mockStore.dispatch(addItem(item)));
  const tree = await render(<GrnItemsStep mode={mode} backGuard={backGuard} />);
  mockActions.length = 0;
  return tree;
}

// The stand-ins draw nothing and hand the step's latest props to these helpers (no query can reach a prop).
const form = (_tree: Tree) => ({ props: mockProps.form });
const sheet = (_tree: Tree) => ({ props: mockProps.sheet });
const bar = (_tree: Tree) => ({ props: mockProps.bar });
const indicator = (_tree: Tree) => ({ props: mockProps.indicator });
/** What the form shows of its item. */
const inForm = (tree: Tree) => {
  const { currentItem, isEditing, editingItemNumber } = form(tree).props;
  return { id: currentItem.grn_trl_id, item: currentItem.item_table_id, qty: currentItem.qty, rack: currentItem.rack, mark: currentItem.package_mark, isEditing, editingItemNumber };
};

const set = (tree: Tree, field: string, value: string) =>
  act(() => form(tree).props.onFieldChange(field, value));
const pressNext = (tree: Tree) => act(async () => { await bar(tree).props.onNext(); });
/** A tap on saved item n in the saved-items sheet: it reports the row, closes, and (iOS) tells when it is gone. */
const openRow = (tree: Tree, n: number) =>
  act(async () => {
    sheet(tree).props.onEditItem(sheet(tree).props.items[n - 1]);
    sheet(tree).props.onClose();
    sheet(tree).props.onDismissed?.();
  });
/** Saved item 5 in the form with quantity 99 and rack TEMP typed, not checkmarked. */
async function correctRowFive(tree: Tree) {
  await openRow(tree, 5);
  await set(tree, 'qty', '99');
  await set(tree, 'rack', 'TEMP');
}

const alerts = () => jest.mocked(Alert.alert).mock.calls;
const lastAlert = () => alerts().at(-1);
const buttonTexts = () => lastAlert()?.[2]?.map((button) => button.text);
/** Presses a button of the dialog shown last. */
async function answer(text: string) {
  const button = lastAlert()?.[2]?.find((candidate) => candidate.text === text);
  expect(button).toBeDefined();
  await act(async () => { await button!.onPress?.(); });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockActions.length = 0;
  Object.keys(mockProps).forEach((key) => { mockProps[key as keyof typeof mockProps] = null; });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(require('react-native').Vibration, 'vibrate').mockImplementation(() => {});
  jest.spyOn(global, 'requestAnimationFrame').mockImplementation((run: FrameRequestCallback) => { run(0); return 0; });
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  jest.mocked(router.back).mockReset();
  jest.restoreAllMocks();
  setLanguage('en');
});

describe('GRN items step, Next with a correction that was not checkmarked', () => {
  // Defect A: Next went on without a question and Review showed 15 and R1.
  it.each(['create', 'edit'] as const)('%s: asks before the item is left, and goes nowhere', async (mode) => {
    const tree = await mountStep(mode, lines(10));
    await correctRowFive(tree);

    await pressNext(tree);

    expect(alerts()).toHaveLength(1);
    expect(lastAlert()?.[0]).toBe('Save changes to this item?');
    expect(lastAlert()?.[1]).toBe("Your changes to item 5 (Fictional item 5) haven't been saved yet.");
    expect(buttonTexts()).toEqual(['Keep editing', 'Discard changes', 'Save changes']);
    expect(router.push).not.toHaveBeenCalled();
    expect(itemActions()).toEqual([]);
  });

  it('asks in Gujarati: the position in its digits, the item name as it was typed', async () => {
    setLanguage('gu');
    const tree = await mountStep('edit', lines(10));
    await correctRowFive(tree);

    await pressNext(tree);

    expect(lastAlert()?.[0]).toBe('આ આઇટમના ફેરફાર સાચવવા છે?');
    expect(lastAlert()?.[1]).toBe('આઇટમ ૫ (Fictional item 5) માં કરેલા ફેરફાર હજુ સાચવ્યા નથી.');
    expect(buttonTexts()).toEqual(['ફેરફાર ચાલુ રાખો', 'ફેરફાર છોડી દો', 'ફેરફાર સાચવો']);
  });

  it('Keep editing: the form still holds what was typed and nothing is stored', async () => {
    const tree = await mountStep('edit', lines(10));
    const before = storedItems();
    await correctRowFive(tree);
    await pressNext(tree);

    await answer('Keep editing');

    expect(inForm(tree)).toMatchObject({ id: lineId(5), qty: '99', rack: 'TEMP', isEditing: true, editingItemNumber: 5 });
    expect(storedItems()).toBe(before);
    expect(router.push).not.toHaveBeenCalled();
    // The question is asked again the next time.
    await pressNext(tree);
    expect(alerts()).toHaveLength(2);
  });

  it('asks once: a second Next while the question is open does nothing, and closing it without a button lets it be asked again', async () => {
    const tree = await mountStep('edit', lines(10));
    await correctRowFive(tree);

    await pressNext(tree);
    await pressNext(tree);
    expect(alerts()).toHaveLength(1);

    // Android Back or a tap beside the dialog.
    await act(() => lastAlert()?.[3]?.onDismiss?.());
    await pressNext(tree);
    expect(alerts()).toHaveLength(2);
    expect(inForm(tree)).toMatchObject({ id: lineId(5), qty: '99', rack: 'TEMP' });
  });

  it('Discard changes: the stored items stay as they were, Review opens and the form is new', async () => {
    const tree = await mountStep('edit', lines(10));
    const before = storedItems();
    await correctRowFive(tree);
    await pressNext(tree);

    await answer('Discard changes');

    expect(storedItems()).toBe(before);
    expect(sentToReview()?.map((item) => [item.qty, item.rack])).toEqual(before.map((item) => [item.qty, item.rack]));
    expect(router.push).toHaveBeenCalledWith(`/grn-edit/${GRN_ID}/step3`);
    expect(inForm(tree)).toMatchObject({ item: '', qty: '', mark: '', isEditing: false });
    expect(inForm(tree).id).toMatch(/^item-/);
  });

  it('Save changes: the item is stored as typed, Review gets it, and the other items keep their objects', async () => {
    const tree = await mountStep('edit', lines(10));
    const before = storedItems();
    await correctRowFive(tree);
    await pressNext(tree);

    await answer('Save changes');

    const after = storedItems();
    expect(after).toHaveLength(10);
    expect(after[4]).toMatchObject({ grn_trl_id: lineId(5), qty: 99, stock: 99, rack: 'TEMP', package_mark: 'M5' });
    expect(sentToReview()).toHaveLength(10);
    expect(sentToReview()?.[4]).toMatchObject({ grn_trl_id: lineId(5), qty: 99, stock: 99, rack: 'TEMP' });
    after.forEach((item, index) => {
      if (index !== 4) expect(item).toBe(before[index]);
    });
    expect(itemActions().map((action) => action.type)).toEqual([updateItem.type, reconcileItems.type]);
    expect(router.push).toHaveBeenCalledWith(`/grn-edit/${GRN_ID}/step3`);
    expect(inForm(tree)).toMatchObject({ item: '', qty: '', isEditing: false });
  });

  it('edit: an item with dispatches keeps its stock and its locked quantity when its rack is corrected', async () => {
    const tree = await mountStep('edit', lines(10, { 5: { qty: 100, stock: 60 } }));
    await openRow(tree, 5);
    expect(form(tree).props.isQtyLocked).toBe(true);
    await set(tree, 'rack', 'NEW-RACK');
    await pressNext(tree);
    expect(lastAlert()?.[0]).toBe('Save changes to this item?');

    await answer('Save changes');

    expect(storedItems()[4]).toMatchObject({ grn_trl_id: lineId(5), qty: 100, stock: 60, rack: 'NEW-RACK' });
    expect(sentToReview()?.[4]).toMatchObject({ qty: 100, stock: 60, rack: 'NEW-RACK' });
    expect(router.push).toHaveBeenCalledWith(`/grn-edit/${GRN_ID}/step3`);
  });

  it('a correction that cannot be saved stays in the form, with its error and what was typed', async () => {
    const tree = await mountStep('edit', lines(10));
    const before = storedItems();
    await openRow(tree, 5);
    await set(tree, 'qty', '');
    await set(tree, 'rack', 'TEMP');
    await pressNext(tree);

    await answer('Save changes');

    expect(lastAlert()?.[0]).toBe('Check the item details');
    expect(lastAlert()?.[1]).toBe('Fix the highlighted fields, then save the item.');
    expect(form(tree).props.currentItem.errors.qty).toEqual(expect.any(String));
    expect(inForm(tree)).toMatchObject({ id: lineId(5), qty: '', rack: 'TEMP', isEditing: true, editingItemNumber: 5 });
    expect(storedItems()).toBe(before);
    expect(itemActions()).toEqual([]);
    expect(router.push).not.toHaveBeenCalled();
    // Still a correction that was not checkmarked: it is asked about again.
    await pressNext(tree);
    expect(lastAlert()?.[0]).toBe('Save changes to this item?');
  });

  // Phone run 2026-10-14, plan B step B16: after OK the Quantity field was left
  // with the cursor drawn in it and no keyboard, so the worker had to tap it
  // again. Now the step asks the form to bring it into view and give it the
  // cursor with the keyboard open (the form's own test covers what that does).
  it('a correction with the quantity cleared: OK on the refusal brings Quantity into view and gives it the cursor', async () => {
    const tree = await mountStep('edit', lines(10));
    await openRow(tree, 5);
    await set(tree, 'qty', '');
    await pressNext(tree);
    await answer('Save changes');
    expect(lastAlert()?.slice(0, 2)).toEqual(['Check the item details', 'Fix the highlighted fields, then save the item.']);
    // The stock is checked from the quantity; it has no field of its own.
    expect(Object.keys(form(tree).props.currentItem.errors)).toEqual(['qty', 'stock']);
    // Not while the alert is still open.
    expect(mockFormRef.revealField).not.toHaveBeenCalled();
    expect(mockFormRef.focusField).not.toHaveBeenCalled();

    await answer('OK');

    expect(mockFormRef.revealField.mock.calls).toEqual([['qty']]);
    expect(mockFormRef.focusField.mock.calls).toEqual([['qty']]);
    expect(mockFormRef.resetScroll).not.toHaveBeenCalled();
    // The error stays shown in the form until the worker types.
    expect(form(tree).props.currentItem.errors.qty).toBe('Quantity is required');
  });

  // The form is one sideways row: Weight, Rack and Mark are out of view while Item and Quantity are shown.
  it.each([
    ['a weight that is not a whole number', 'weight', '12.5'],
    ['a rack of more than 30 characters', 'rack', 'R'.repeat(31)],
    ['a mark of more than 60 characters', 'package_mark', 'M'.repeat(61)],
  ])('a correction with %s: OK on the refusal brings that field into view and gives it the cursor', async (_what, field, value) => {
    const tree = await mountStep('edit', lines(10));
    await openRow(tree, 5);
    await set(tree, field, value);
    await pressNext(tree);

    await answer('Save changes');
    expect(lastAlert()?.[1]).toBe('Fix the highlighted fields, then save the item.');
    expect(Object.keys(form(tree).props.currentItem.errors)).toEqual([field]);
    expect(mockFormRef.revealField).not.toHaveBeenCalled();
    expect(mockFormRef.focusField).not.toHaveBeenCalled();
    await answer('OK');

    expect(mockFormRef.revealField.mock.calls).toEqual([[field]]);
    expect(mockFormRef.focusField.mock.calls).toEqual([[field]]);
    expect(mockFormRef.resetScroll).not.toHaveBeenCalled();
  });

  it('a correction with no item: OK on the refusal scrolls the row back to the start and gives the Item field the cursor (D7)', async () => {
    const tree = await mountStep('edit', lines(10));
    await openRow(tree, 5);
    await set(tree, 'item_table_id', '');
    await set(tree, 'item_name', '');
    await pressNext(tree);
    await answer('Save changes');
    expect(lastAlert()?.[1]).toBe('Fix the highlighted fields, then save the item.');
    expect(Object.keys(form(tree).props.currentItem.errors)).toContain('item_table_id');
    // Not while the alert is still open.
    expect(mockFormRef.focusField).not.toHaveBeenCalled();

    await answer('OK');

    expect(mockFormRef.resetScroll).toHaveBeenCalledTimes(1);
    expect(mockFormRef.focusField.mock.calls).toEqual([['item']]);
  });

  it('with several fields wrong, the first of the row is the one brought into view', async () => {
    const tree = await mountStep('edit', lines(10));
    await openRow(tree, 5);
    await set(tree, 'rack', 'R'.repeat(31));
    await set(tree, 'weight', '12.5');
    await pressNext(tree);
    await answer('Save changes');
    await answer('OK');

    // Weight is drawn before Rack.
    expect(mockFormRef.revealField.mock.calls).toEqual([['weight']]);
    expect(mockFormRef.focusField.mock.calls).toEqual([['weight']]);

    // Quantity is drawn before both.
    await set(tree, 'qty', '');
    await pressNext(tree);
    await answer('Save changes');
    await answer('OK');

    expect(mockFormRef.revealField.mock.calls).toEqual([['weight'], ['qty']]);
    expect(mockFormRef.focusField.mock.calls).toEqual([['weight'], ['qty']]);
    expect(mockFormRef.resetScroll).not.toHaveBeenCalled();
  });

  it('a saved item that was opened and not changed is not asked about: the form closes and Review opens', async () => {
    const tree = await mountStep('edit', lines(10));
    const before = storedItems();
    await openRow(tree, 5);
    expect(inForm(tree)).toMatchObject({ id: lineId(5), isEditing: true });

    await pressNext(tree);

    expect(alerts()).toHaveLength(0);
    expect(storedItems()).toBe(before);
    expect(router.push).toHaveBeenCalledWith(`/grn-edit/${GRN_ID}/step3`);
    expect(inForm(tree)).toMatchObject({ item: '', qty: '', isEditing: false });
  });
});

describe('GRN items step, Next with a new item that was not checkmarked', () => {
  // Defect B: the discarded line was checked and stored, so Review showed ten items.
  it('Discard item: nine saved items and a complete tenth give nine in the store and nine for Review', async () => {
    const tree = await mountStep('create', lines(9));
    const before = storedItems();
    await set(tree, 'item_table_id', NEW_ITEM_ID);
    await set(tree, 'item_name', 'Fictional garlic');
    await set(tree, 'qty', '7');
    await pressNext(tree);
    expect(lastAlert()?.[0]).toBe('Save this item?');
    expect(buttonTexts()).toEqual(['Keep editing', 'Discard item', 'Save item']);

    await answer('Discard item');

    expect(storedItems()).toHaveLength(9);
    expect(storedItems()).toBe(before);
    expect(sentToReview()).toHaveLength(9);
    expect(sentToReview()?.some((item) => item.item_table_id === NEW_ITEM_ID)).toBe(false);
    expect(itemActions().map((action) => action.type)).toEqual([reconcileItems.type]);
    expect(router.push).toHaveBeenCalledWith('/grn-form/step3');
    expect(inForm(tree)).toMatchObject({ item: '', qty: '', isEditing: false });
  });

  it('Discard item with nothing saved stays on the step: a GRN needs an item', async () => {
    const tree = await mountStep('create', []);
    await set(tree, 'item_table_id', NEW_ITEM_ID);
    await set(tree, 'item_name', 'Fictional garlic');
    await set(tree, 'qty', '7');
    await pressNext(tree);

    await answer('Discard item');

    expect(lastAlert()?.[0]).toBe('Add an item');
    expect(storedItems()).toEqual([]);
    expect(itemActions()).toEqual([]);
    expect(router.push).not.toHaveBeenCalled();
    expect(inForm(tree)).toMatchObject({ item: '', qty: '' });
  });

  // Before, a part-filled item was dropped without a word.
  it.each([
    ['a mark', 'package_mark', 'HALF'],
    ['a quantity', 'qty', '7'],
    ['an item', 'item_table_id', NEW_ITEM_ID],
    ['a changed rack', 'rack', 'OTHER'],
  ])('a new item with only %s typed is asked about; Save item refuses it and keeps what was typed', async (_what, field, value) => {
    const tree = await mountStep('create', lines(3));
    const before = storedItems();
    await set(tree, field, value);

    await pressNext(tree);
    expect(lastAlert()?.[0]).toBe('Save this item?');
    expect(lastAlert()?.[1]).toBe("The item you're adding hasn't been saved yet.");
    expect(router.push).not.toHaveBeenCalled();

    await answer('Save item');

    expect(lastAlert()?.[0]).toBe('Check the item details');
    expect(form(tree).props.currentItem[field]).toBe(value);
    expect(Object.keys(form(tree).props.currentItem.errors).length).toBeGreaterThan(0);
    expect(storedItems()).toBe(before);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('a new form that only holds the rack of the first saved item is not asked about', async () => {
    const tree = await mountStep('create', lines(3));
    // The rack comes from the most recent saved line, line 3 (WH-56): R3, since line n has rack R(n mod 4).
    expect(inForm(tree)).toMatchObject({ rack: 'R3', item: '', qty: '' });

    await pressNext(tree);

    expect(alerts()).toHaveLength(0);
    expect(router.push).toHaveBeenCalledWith('/grn-form/step3');
  });
});

describe('GRN items step, going back to Details with a correction that was not checkmarked', () => {
  type WayBack = {
    backGuard?: React.RefObject<GrnItemsBackGuard | null>;
    press: (tree: Tree, leave: () => void) => void;
  };
  /** The three ways back. The Back key hands the step what leaving does; the other two go one step back. */
  const waysBack: [string, () => WayBack][] = [
    ['footer Back', () => ({ press: (tree) => bar(tree).props.onPrevious() })],
    ['the Details step circle', () => ({ press: (tree) => indicator(tree).props.onStepPress(1) })],
    ['the phone\'s Back key', () => {
      const backGuard: React.RefObject<GrnItemsBackGuard | null> = { current: null };
      return { backGuard, press: (_tree, leave) => backGuard.current!(leave) };
    }],
  ];

  /**
   * How the step was left. The Back key's route hands the step what leaving
   * does, and only that may be used; the other two go one step back in the stack.
   */
  const NOT_LEFT = { byRouteLeave: 0, byRouterBack: 0 };
  const leftOnce = (way: WayBack) => (way.backGuard ? { byRouteLeave: 1, byRouterBack: 0 } : { byRouteLeave: 0, byRouterBack: 1 });

  async function setUp(way: WayBack, type: (tree: Tree) => Promise<void> | void = correctRowFive) {
    const tree = await mountStep('edit', lines(10), way.backGuard);
    const before = storedItems();
    await type(tree);
    // What the store held for item 5 at the moment the step was left.
    let quantityWhenLeft: number | undefined;
    const record = () => { quantityWhenLeft = storedItems()[4].qty; };
    const routeLeave = jest.fn(record);
    jest.mocked(router.back).mockImplementation(record);
    await act(async () => { way.press(tree, routeLeave); });
    const left = () => ({ byRouteLeave: routeLeave.mock.calls.length, byRouterBack: jest.mocked(router.back).mock.calls.length });
    return { tree, before, left, quantityWhenLeft: () => quantityWhenLeft };
  }

  it.each(waysBack)('%s asks, and goes nowhere until it is answered', async (_name, makeWay) => {
    const { tree, left } = await setUp(makeWay());

    expect(lastAlert()?.[0]).toBe('Save changes to this item?');
    expect(buttonTexts()).toEqual(['Keep editing', 'Discard changes', 'Save changes']);
    expect(left()).toEqual(NOT_LEFT);
    expect(wentToDetails()).toBe(false);

    await answer('Keep editing');
    expect(left()).toEqual(NOT_LEFT);
    expect(inForm(tree)).toMatchObject({ id: lineId(5), qty: '99', rack: 'TEMP' });
  });

  it.each(waysBack)('%s, Discard changes: goes to Details and stores nothing', async (_name, makeWay) => {
    const way = makeWay();
    const { before, left } = await setUp(way);

    await answer('Discard changes');

    expect(storedItems()).toBe(before);
    expect(itemActions()).toEqual([]);
    expect(wentToDetails()).toBe(true);
    expect(left()).toEqual(leftOnce(way));
  });

  it.each(waysBack)('%s, Save changes: stores the item first, then goes to Details', async (_name, makeWay) => {
    const way = makeWay();
    const { left, quantityWhenLeft } = await setUp(way);

    await answer('Save changes');

    expect(itemActions().map((action) => action.type)).toEqual([updateItem.type]);
    expect(storedItems()[4]).toMatchObject({ qty: 99, stock: 99, rack: 'TEMP' });
    expect(wentToDetails()).toBe(true);
    expect(left()).toEqual(leftOnce(way));
    expect(quantityWhenLeft()).toBe(99);
  });

  it.each(waysBack)('%s, Save changes on a correction that cannot be saved: stays on the step', async (_name, makeWay) => {
    const { tree, before, left } = await setUp(makeWay(), async (step) => {
      await openRow(step, 5);
      await set(step, 'qty', '0');
      await set(step, 'rack', 'TEMP');
    });

    await answer('Save changes');

    expect(lastAlert()?.[0]).toBe('Check the item details');
    expect(form(tree).props.currentItem.errors.qty).toEqual(expect.any(String));
    expect(inForm(tree)).toMatchObject({ id: lineId(5), qty: '0', rack: 'TEMP', isEditing: true });
    expect(storedItems()).toBe(before);
    expect(wentToDetails()).toBe(false);
    expect(left()).toEqual(NOT_LEFT);
  });

  it.each(waysBack)('%s with nothing typed goes to Details at once', async (_name, makeWay) => {
    const way = makeWay();
    const { left } = await setUp(way, () => {});

    expect(alerts()).toHaveLength(0);
    expect(wentToDetails()).toBe(true);
    expect(left()).toEqual(leftOnce(way));
  });

  it.each(waysBack)('%s with a new item that was typed asks about it, and Discard item goes to Details', async (_name, makeWay) => {
    const way = makeWay();
    const { before, left } = await setUp(way, async (step) => {
      await set(step, 'item_table_id', NEW_ITEM_ID);
      await set(step, 'item_name', 'Fictional garlic');
      await set(step, 'qty', '7');
    });
    expect(lastAlert()?.[0]).toBe('Save this item?');
    expect(left()).toEqual(NOT_LEFT);

    await answer('Discard item');

    expect(storedItems()).toBe(before);
    expect(wentToDetails()).toBe(true);
    expect(left()).toEqual(leftOnce(way));
  });

  it('takes its guard off the route when the step goes away', async () => {
    const backGuard: React.RefObject<GrnItemsBackGuard | null> = { current: null };
    const tree = await mountStep('create', lines(2), backGuard);
    expect(backGuard.current).toEqual(expect.any(Function));

    await tree.unmount();

    expect(backGuard.current).toBeNull();
  });
});

describe('GRN items step, opening another saved item with an item in the form', () => {
  it('asks, and the form still holds the item that was being corrected', async () => {
    const tree = await mountStep('edit', lines(10));
    await correctRowFive(tree);

    await openRow(tree, 2);

    expect(lastAlert()?.[0]).toBe('Save changes to this item?');
    expect(inForm(tree)).toMatchObject({ id: lineId(5), qty: '99', rack: 'TEMP', isEditing: true, editingItemNumber: 5 });
    expect(itemActions()).toEqual([]);
  });

  it('Save changes: the corrected item is stored and the other one is in the form', async () => {
    const tree = await mountStep('edit', lines(10));
    await correctRowFive(tree);
    await openRow(tree, 2);

    await answer('Save changes');

    expect(storedItems()[4]).toMatchObject({ grn_trl_id: lineId(5), qty: 99, rack: 'TEMP' });
    expect(itemActions().map((action) => action.type)).toEqual([updateItem.type]);
    expect(inForm(tree)).toEqual({ id: lineId(2), item: itemId(2), qty: '12', rack: 'R2', mark: 'M2', isEditing: true, editingItemNumber: 2 });
    expect(router.push).not.toHaveBeenCalled();
    // The item now in the form was not changed: Next asks nothing.
    await pressNext(tree);
    expect(alerts()).toHaveLength(1);
  });

  it('Discard changes: nothing is stored and the other one is in the form', async () => {
    const tree = await mountStep('edit', lines(10));
    const before = storedItems();
    await correctRowFive(tree);
    await openRow(tree, 2);

    await answer('Discard changes');

    expect(storedItems()).toBe(before);
    expect(itemActions()).toEqual([]);
    expect(inForm(tree)).toEqual({ id: lineId(2), item: itemId(2), qty: '12', rack: 'R2', mark: 'M2', isEditing: true, editingItemNumber: 2 });
    // Item 5 is shown in the list with its stored values.
    expect(sheet(tree).props.items[4]).toMatchObject({ grn_trl_id: lineId(5), qty: '15', rack: 'R1' });
  });

  it('Keep editing: the item that was being corrected stays in the form', async () => {
    const tree = await mountStep('edit', lines(10));
    const before = storedItems();
    await correctRowFive(tree);
    await openRow(tree, 2);

    await answer('Keep editing');

    expect(inForm(tree)).toMatchObject({ id: lineId(5), qty: '99', rack: 'TEMP', isEditing: true, editingItemNumber: 5 });
    expect(storedItems()).toBe(before);
  });

  it('a tap on the item that is already in the form does nothing', async () => {
    const tree = await mountStep('edit', lines(10));
    await correctRowFive(tree);

    await openRow(tree, 5);

    expect(alerts()).toHaveLength(0);
    expect(inForm(tree)).toMatchObject({ id: lineId(5), qty: '99', rack: 'TEMP', isEditing: true });
  });

  it('a new item that was typed is asked about too, and Save item stores it before the saved one is opened', async () => {
    const tree = await mountStep('create', lines(3));
    await set(tree, 'item_table_id', NEW_ITEM_ID);
    await set(tree, 'item_name', 'Fictional garlic');
    await set(tree, 'qty', '7');

    await openRow(tree, 2);
    expect(lastAlert()?.[0]).toBe('Save this item?');
    await answer('Save item');

    expect(storedItems()).toHaveLength(4);
    expect(storedItems()[3]).toMatchObject({ item_table_id: NEW_ITEM_ID, qty: 7, stock: 7 });
    expect(inForm(tree)).toMatchObject({ id: lineId(2), qty: '12', isEditing: true, editingItemNumber: 2 });
  });

  it('with nothing typed the saved item opens at once', async () => {
    const tree = await mountStep('edit', lines(10));

    await openRow(tree, 2);

    expect(alerts()).toHaveLength(0);
    expect(inForm(tree)).toMatchObject({ id: lineId(2), qty: '12', isEditing: true, editingItemNumber: 2 });
  });
});

describe('GRN items step, photos of an item that is left', () => {
  const pickedPhoto = () => {
    (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///camera/raw.jpg', fileName: 'raw.jpg', fileSize: 5000, mimeType: 'image/jpeg' }],
    });
    (uploadGRNItemImage as jest.Mock).mockResolvedValue({
      success: true,
      imageId: undefined,
      imageUrl: 'file:///cache/prepared.webp',
      metadata: { fileName: 'raw.webp', fileSize: 1200, mimeType: 'image/webp', uploadTimestamp: '2026-10-10T08:00:00.000Z', storagePath: undefined },
    });
  };
  /** The camera button of the form, then "Choose from gallery". */
  async function pickFromGallery(tree: Tree) {
    await act(() => form(tree).props.onImagePick());
    await answer('Choose from gallery');
  }
  const removedImages = () => mockStore.getState().grnForm.removedImages;

  // A photo taken off a saved item reaches the store at once and waits to be deleted when the GRN is saved.
  it('Discard changes puts a removed saved photo back, and the save no longer deletes it', async () => {
    const tree = await mountStep('edit', lines(10, { 5: { trl_images: [savedPhoto] } }));
    await openRow(tree, 5);
    await act(async () => { await form(tree).props.onImageRemove(SAVED_PHOTO); });
    expect(storedItems()[4].trl_images).toEqual([]);
    expect(removedImages()).toEqual([{ id: SAVED_PHOTO, storagePath: 'items/g/l/mark.webp' }]);

    await pressNext(tree);
    expect(lastAlert()?.[0]).toBe('Save changes to this item?');
    await answer('Discard changes');

    expect(storedItems()[4].trl_images).toEqual([savedPhoto]);
    expect(removedImages()).toEqual([]);
    expect(sentToReview()?.[4].trl_images).toEqual([savedPhoto]);
    expect(sheet(tree).props.items[4].trl_images).toEqual([savedPhoto]);
    expect(releaseLocalPhotos).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith(`/grn-edit/${GRN_ID}/step3`);
  });

  it('Save changes keeps the photo removed, for the save to delete', async () => {
    const tree = await mountStep('edit', lines(10, { 5: { trl_images: [savedPhoto] } }));
    await openRow(tree, 5);
    await act(async () => { await form(tree).props.onImageRemove(SAVED_PHOTO); });
    await pressNext(tree);

    await answer('Save changes');

    expect(storedItems()[4].trl_images).toEqual([]);
    expect(removedImages()).toEqual([{ id: SAVED_PHOTO, storagePath: 'items/g/l/mark.webp' }]);
    expect(sentToReview()?.[4].trl_images).toEqual([]);
  });

  it('Discard changes takes a photo picked for a saved item out again and releases its file', async () => {
    pickedPhoto();
    const tree = await mountStep('edit', lines(10, { 5: { trl_images: [savedPhoto] } }));
    await openRow(tree, 5);
    await pickFromGallery(tree);
    expect(storedItems()[4].trl_images).toHaveLength(2);

    await pressNext(tree);
    expect(lastAlert()?.[0]).toBe('Save changes to this item?');
    await answer('Discard changes');

    expect(storedItems()[4].trl_images).toEqual([savedPhoto]);
    expect(sentToReview()?.[4].trl_images).toEqual([savedPhoto]);
    // The picked original went when the prepared copy replaced it; then the prepared copy.
    expect(releasedFiles()).toEqual(['file:///camera/raw.jpg', 'file:///cache/prepared.webp']);
  });

  // In a new GRN every photo is still a file on the phone: it is uploaded when the GRN is saved.
  const earlierPhoto: GRNImageData = { id: 'temp_100', fileName: 'earlier.webp', imageUrl: 'file:///cache/earlier.webp', uploadStatus: 'completed' };

  it('a photo the saved item already had keeps its file while its removal can still be discarded', async () => {
    const tree = await mountStep('create', lines(3, { 2: { trl_images: [earlierPhoto] } }));
    await openRow(tree, 2);

    await act(async () => { await form(tree).props.onImageRemove(earlierPhoto.id); });
    expect(storedItems()[1].trl_images).toEqual([]);
    expect(releaseLocalPhotos).not.toHaveBeenCalled();

    await pressNext(tree);
    await answer('Discard changes');

    expect(storedItems()[1].trl_images).toEqual([earlierPhoto]);
    expect(sentToReview()?.[1].trl_images).toEqual([earlierPhoto]);
    expect(releaseLocalPhotos).not.toHaveBeenCalled();
  });

  it.each([
    ['Save changes in the question', async (tree: Tree) => { await pressNext(tree); await answer('Save changes'); }],
    ['the checkmark', async (tree: Tree) => { await act(async () => { await form(tree).props.onSaveItem(); }); }],
  ])('a photo the saved item already had: %s makes its removal final and releases its file', async (_how, save) => {
    const tree = await mountStep('create', lines(3, { 2: { trl_images: [earlierPhoto] } }));
    await openRow(tree, 2);
    await act(async () => { await form(tree).props.onImageRemove(earlierPhoto.id); });

    await save(tree);

    expect(storedItems()[1].trl_images).toEqual([]);
    expect(releaseLocalPhotos).toHaveBeenCalledTimes(1);
    expect(releaseLocalPhotos).toHaveBeenCalledWith(['file:///cache/earlier.webp']);
  });

  it('a new item with only a photo is asked about, and Discard item releases the photo\'s file', async () => {
    pickedPhoto();
    const tree = await mountStep('create', lines(3));
    const before = storedItems();
    await pickFromGallery(tree);
    expect(form(tree).props.currentItem.trl_images).toHaveLength(1);

    await pressNext(tree);
    expect(lastAlert()?.[0]).toBe('Save this item?');
    await answer('Discard item');

    expect(storedItems()).toBe(before);
    expect(form(tree).props.currentItem.trl_images).toEqual([]);
    expect(releaseLocalPhotos).toHaveBeenCalledWith(['file:///cache/prepared.webp']);
    expect(router.push).toHaveBeenCalledWith('/grn-form/step3');
  });

  // An item can be checkmarked, and opened again, while its photo is still being
  // prepared. "Discard changes" restores the photos the item had when it was
  // opened: it used to restore that photo as it was then, still "uploading" and
  // pointing at the camera's file, and Review's Save refused the GRN for it.
  describe('a photo that is still being prepared when its item is opened again', () => {
    const preparedAs = (imageUrl: string) => ({
      success: true,
      imageId: undefined,
      imageUrl,
      metadata: { fileName: 'raw.webp', fileSize: 1200, mimeType: 'image/webp', uploadTimestamp: '2026-10-10T08:00:00.000Z', storagePath: undefined },
    });

    /**
     * A third item is typed and given a photo, and it is checkmarked and opened
     * again before the photo has been prepared. `finish` ends the preparation
     * with the result it is given.
     */
    async function reopenedWhilePreparing() {
      // A photo's id is made from the time it is picked at: no two picks in one millisecond.
      let now = Date.parse('2026-10-10T08:00:00.000Z');
      jest.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
      let endPreparation!: (result: unknown) => void;
      (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValue({
        canceled: false,
        assets: [{ uri: 'file:///camera/raw.jpg', fileName: 'raw.jpg', fileSize: 5000, mimeType: 'image/jpeg' }],
      });
      (uploadGRNItemImage as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { endPreparation = resolve; }));

      const tree = await mountStep('create', lines(2));
      await set(tree, 'item_table_id', NEW_ITEM_ID);
      await set(tree, 'item_name', 'Fictional garlic');
      await set(tree, 'qty', '7');
      await act(() => form(tree).props.onImagePick());
      const gallery = lastAlert()?.[2]?.find((candidate) => candidate.text === 'Choose from gallery');
      let picking!: Promise<unknown>;
      await act(async () => {
        // Not waited for: it ends when the photo has been prepared.
        picking = Promise.resolve(gallery!.onPress?.());
        for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
      });
      await act(async () => { await form(tree).props.onSaveItem(); });
      await openRow(tree, 3);

      const unprepared = { uploadStatus: 'uploading', imageUrl: 'file:///camera/raw.jpg' };
      expect(storedItems()[2].trl_images).toMatchObject([unprepared]);
      expect(form(tree).props.currentItem.trl_images).toMatchObject([unprepared]);
      expect(inForm(tree)).toMatchObject({ id: storedItems()[2].grn_trl_id, isEditing: true, editingItemNumber: 3 });

      const finish = (result: unknown) => act(async () => { endPreparation(result); await picking; });
      return { tree, photoId: storedItems()[2].trl_images[0].id, finish };
    }
    /** Everywhere the third item's photos are held once the step is left for Review. */
    const photosOfItemThree = (tree: Tree) => ({
      stored: storedItems()[2].trl_images,
      sentToReview: sentToReview()?.[2].trl_images,
      inSavedItemsSheet: sheet(tree).props.items[2].trl_images,
    });

    it('Discard changes keeps the photo as it is stored once it was prepared, and takes off only the photo added since', async () => {
      const { tree, photoId, finish } = await reopenedWhilePreparing();

      await finish(preparedAs('file:///cache/prepared.webp'));
      const prepared = { id: photoId, uploadStatus: 'completed', imageUrl: 'file:///cache/prepared.webp' };
      expect(storedItems()[2].trl_images).toMatchObject([prepared]);
      expect(form(tree).props.currentItem.trl_images).toMatchObject([prepared]);

      // A second photo is the correction.
      (uploadGRNItemImage as jest.Mock).mockResolvedValueOnce(preparedAs('file:///cache/second.webp'));
      await pickFromGallery(tree);
      expect(storedItems()[2].trl_images).toMatchObject([prepared, { uploadStatus: 'completed', imageUrl: 'file:///cache/second.webp' }]);

      await pressNext(tree);
      expect(lastAlert()?.[0]).toBe('Save changes to this item?');
      await answer('Discard changes');

      expect(photosOfItemThree(tree)).toMatchObject({ stored: [prepared], sentToReview: [prepared], inSavedItemsSheet: [prepared] });
      // Nothing waits to be deleted by the save, and only the second photo's file is given up.
      expect(removedImages()).toEqual([]);
      // Each picked original went when its prepared copy replaced it; only the second photo's copy is given up.
      expect(releasedFiles()).toEqual(['file:///camera/raw.jpg', 'file:///camera/raw.jpg', 'file:///cache/second.webp']);
      expect(router.push).toHaveBeenCalledWith('/grn-form/step3');
    });

    it('the photo becoming ready is not a change: Next asks nothing', async () => {
      const { tree, photoId, finish } = await reopenedWhilePreparing();
      await finish(preparedAs('file:///cache/prepared.webp'));
      const asked = alerts().length;

      await pressNext(tree);

      expect(alerts()).toHaveLength(asked);
      expect(sentToReview()?.[2].trl_images).toMatchObject([{ id: photoId, uploadStatus: 'completed', imageUrl: 'file:///cache/prepared.webp' }]);
      expect(router.push).toHaveBeenCalledWith('/grn-form/step3');
    });

    it('a photo that could not be prepared is gone, which is not a change either: Next asks nothing', async () => {
      const { tree, finish } = await reopenedWhilePreparing();

      await finish({ success: false, error: 'The photo is too large.' });
      expect(lastAlert()?.[0]).toBe("Couldn't use the photo");
      expect(storedItems()[2].trl_images).toEqual([]);
      expect(form(tree).props.currentItem.trl_images).toEqual([]);
      const asked = alerts().length;

      await pressNext(tree);

      expect(alerts()).toHaveLength(asked);
      expect(sentToReview()?.[2].trl_images).toEqual([]);
      expect(router.push).toHaveBeenCalledWith('/grn-form/step3');
    });

    it('Discard changes does not bring back a photo that could not be prepared', async () => {
      const { tree, finish } = await reopenedWhilePreparing();
      await finish({ success: false, error: 'The photo is too large.' });

      await set(tree, 'package_mark', 'OTHER');
      await pressNext(tree);
      expect(lastAlert()?.[0]).toBe('Save changes to this item?');
      await answer('Discard changes');

      expect(photosOfItemThree(tree)).toEqual({ stored: [], sentToReview: [], inSavedItemsSheet: [] });
      // The checkmark that saved the item, then Next: no photos were put back in between.
      expect(itemActions().map((action) => action.type)).toEqual([addItem.type, reconcileItems.type]);
      expect(router.push).toHaveBeenCalledWith('/grn-form/step3');
    });
  });
});

describe('GRN items step, deleting a saved item while a new one is being typed', () => {
  // The stored lines changed, and the step put a new, empty item into the form.
  it.each([
    ['one of three saved items', 3, 2, 2],
    ['the only saved item', 1, 1, 0],
  ])('deleting %s keeps what was typed', async (_what, saved, deleted, left) => {
    const tree = await mountStep('create', lines(saved));
    await set(tree, 'item_table_id', NEW_ITEM_ID);
    await set(tree, 'item_name', 'Fictional garlic');
    await set(tree, 'package_mark', 'HALF');
    const typed = inForm(tree);

    await act(async () => { sheet(tree).props.onRemoveItem(lineId(deleted)); });

    expect(storedItems()).toHaveLength(left);
    expect(form(tree).props.savedItemsCount).toBe(left);
    expect(inForm(tree)).toEqual(typed);
    expect(form(tree).props.currentItem.item_name).toBe('Fictional garlic');
  });

  it('deleting the saved item that is being corrected closes the form', async () => {
    const tree = await mountStep('edit', lines(3));
    await openRow(tree, 2);
    await set(tree, 'qty', '99');

    await act(async () => { sheet(tree).props.onRemoveItem(lineId(2)); });

    expect(storedItems().map((item) => item.grn_trl_id)).toEqual([lineId(1), lineId(3)]);
    expect(inForm(tree)).toMatchObject({ item: '', qty: '', isEditing: false });
    // Nothing is open any more: Next asks nothing.
    await pressNext(tree);
    expect(alerts()).toHaveLength(0);
    expect(router.push).toHaveBeenCalledWith(`/grn-edit/${GRN_ID}/step3`);
  });
});

describe('GRN items step, a saved item tapped in the sheet while an item is unsaved', () => {
  /** What the sheet does when a row is tapped: it reports the row, then closes itself. */
  const tapRowInSheet = (tree: Tree, n: number) =>
    act(async () => {
      sheet(tree).props.onEditItem(sheet(tree).props.items[n - 1]);
      sheet(tree).props.onClose();
    });
  /** iOS tells when the sheet's Modal is fully gone. */
  const sheetGone = (tree: Tree) => act(async () => { sheet(tree).props.onDismissed?.(); });

  // iOS cannot present the question over a Modal that is still going away: it never appears
  // and the step then refuses every way out.
  it('iOS: the question is raised after the sheet has gone, not while it is closing', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const tree = await mountStep('edit', lines(10));
    await correctRowFive(tree);
    await act(async () => { sheet(tree).props.onClose(); });

    await tapRowInSheet(tree, 2);
    expect(alerts()).toHaveLength(0);
    expect(inForm(tree)).toMatchObject({ id: lineId(5), qty: '99' });

    await sheetGone(tree);
    expect(alerts()).toHaveLength(1);
    expect(lastAlert()?.[0]).toBe('Save changes to this item?');
    await answer('Discard changes');
    expect(inForm(tree)).toMatchObject({ id: lineId(2), qty: '12', isEditing: true, editingItemNumber: 2 });
  });

  it('Android: the question is raised once the sheet is hidden', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.useFakeTimers();
    const tree = await mountStep('edit', lines(10));
    await correctRowFive(tree);
    // "View all" opens the sheet (after a short pause); Android has no event for its closing.
    await act(() => form(tree).props.onViewAll());
    await act(async () => { jest.advanceTimersByTime(200); });

    await tapRowInSheet(tree, 2);
    jest.useRealTimers();

    expect(alerts()).toHaveLength(1);
    expect(lastAlert()?.[0]).toBe('Save changes to this item?');
  });

  it('with nothing typed the row opens at once, without waiting for the sheet', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const tree = await mountStep('edit', lines(10));

    await tapRowInSheet(tree, 2);

    expect(alerts()).toHaveLength(0);
    expect(inForm(tree)).toMatchObject({ id: lineId(2), qty: '12', isEditing: true, editingItemNumber: 2 });
  });

  it('a tap on the row already in the form is ignored, also after the sheet has gone', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const tree = await mountStep('edit', lines(10));
    await correctRowFive(tree);

    await tapRowInSheet(tree, 5);
    await sheetGone(tree);

    expect(alerts()).toHaveLength(0);
    expect(inForm(tree)).toMatchObject({ id: lineId(5), qty: '99', rack: 'TEMP' });
  });
});

describe('GRN items step, a photo still being prepared when its item is discarded', () => {
  const pick = async (tree: Tree) => {
    let now = Date.parse('2026-10-10T08:00:00.000Z');
    jest.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
    let end!: (result: unknown) => void;
    (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///camera/raw.jpg', fileName: 'raw.jpg', fileSize: 5000, mimeType: 'image/jpeg' }],
    });
    (uploadGRNItemImage as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { end = resolve; }));
    await set(tree, 'item_table_id', NEW_ITEM_ID);
    await set(tree, 'item_name', 'Fictional garlic');
    await set(tree, 'qty', '7');
    await act(() => form(tree).props.onImagePick());
    const gallery = lastAlert()?.[2]?.find((candidate) => candidate.text === 'Choose from gallery');
    let picking!: Promise<unknown>;
    await act(async () => {
      picking = Promise.resolve(gallery!.onPress?.());
      for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    });
    expect(form(tree).props.currentItem.trl_images).toMatchObject([{ uploadStatus: 'uploading' }]);
    return (result: unknown) => act(async () => { end(result); await picking; });
  };

  it('a failed preparation after "Discard item" shows no message', async () => {
    const tree = await mountStep('create', lines(2));
    const finish = await pick(tree);
    await pressNext(tree);
    await answer('Discard item');
    const asked = alerts().length;

    await finish({ success: false, error: 'The photo is too large.' });

    expect(alerts()).toHaveLength(asked);
    expect(alerts().some((call) => call[0] === 'Could not add photo' || String(call[1]).includes('too large'))).toBe(false);
  });

  it('a prepared copy that arrives after "Discard item" is released', async () => {
    const tree = await mountStep('create', lines(2));
    const finish = await pick(tree);
    await pressNext(tree);
    await answer('Discard item');
    expect(releaseLocalPhotos).toHaveBeenCalledTimes(1);
    expect(releaseLocalPhotos).toHaveBeenCalledWith(['file:///camera/raw.jpg']);

    await finish({
      success: true,
      imageUrl: 'file:///cache/late.webp',
      metadata: { fileName: 'raw.webp', fileSize: 1200, mimeType: 'image/webp', uploadTimestamp: '2026-10-10T08:00:00.000Z' },
    });

    expect(releaseLocalPhotos).toHaveBeenCalledTimes(2);
    expect(releaseLocalPhotos).toHaveBeenLastCalledWith(['file:///cache/late.webp']);
  });
});
