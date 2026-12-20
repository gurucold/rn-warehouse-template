/**
 * WH-605 (tests-first): Per-unit / non-weight items — GRN Step 2, Edit GRN preservation,
 * GRN List collapsed card, and offline phone-copy readers.
 *
 * Contract: product/tech/per-unit-items-no-weight.md §2.2, §2.4, §2.7, §3
 * Design:   product/design/per-unit-items-no-weight.md §2.4, §2.7
 */
import React from 'react';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { Alert, Keyboard, TextInput } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { configureStore } from '@reduxjs/toolkit';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import {
  HorizontalItemForm,
  type HorizontalItemFormRef,
  type ItemFormData,
} from '@/features/grn/components/HorizontalItemForm';
import { GrnItemsStep } from '@/features/grn/screens/GrnItemsStep';
import GRNListFiori from '@/components/GRNListFiori';
import { getGRNListPage } from '@/services/grn-service';
import grnFormReducer, { loadGRNData, resetForm, type GRNItemData } from '@/store/slices/grnFormSlice';
import themeReducer from '@/store/slices/themeSlice';
import { createSchema } from '@/features/phone-copy/copySchema';
import type { CopyDriver, SqlValue } from '@/features/phone-copy/copyDriver';
import type { CopyReader } from '@/features/phone-copy/readRoute';
import { readItemSearch } from '@/features/phone-copy/reads/pickers';
import { readActiveItems, readItem, readItemList } from '@/features/phone-copy/reads/items';
import { readGrnEditForm } from '@/features/phone-copy/reads/grnEditForm';
import { showClosedGrnCards } from '@/tests/helpers/grnCards';

type TrackWeightFormData = ItemFormData & { track_weight?: boolean };
type TrackWeightGrnItemData = GRNItemData & { track_weight?: boolean };

const GRN_ID = '11111111-2222-4333-8444-555555555555';
const EGG_ID = '66666666-2222-4333-8444-000000000001';
const POTATO_ID = '66666666-2222-4333-8444-000000000002';

const makeStore = () =>
  configureStore({
    reducer: {
      grnForm: grnFormReducer,
      theme: themeReducer,
      auth: () => ({ userProfile: { id: 'u1', name: 'Asha Fictional', role: 'admin' } }),
      listFilters: () => ({ lists: {} }),
    },
    middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }),
  });

let mockStore = makeStore();
let mockIsCreateMode = true;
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
const mockNetworkStatus = { isConnected: true, type: 'wifi' };
const mockPermissions = { isStaffRole: false, canCreate: true, canUpdate: true, canDelete: true, isCustomer: false };
const mockAccess = { assignedCustomerIds: [] as string[], isCustomerAccount: false };

jest.mock('@/hooks/useNetworkStatus', () => ({
  useIsOffline: () => false,
  useNetworkStatus: () => mockNetworkStatus,
}));
jest.mock('@/features/phone-copy/useCopyOffline', () => ({ useCopyOffline: () => false }));
jest.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => mockPermissions,
}));
jest.mock('@/hooks/useRoleBasedAccess', () => ({
  useRoleBasedAccess: () => mockAccess,
}));
jest.mock('@/hooks/useCanPrint', () => ({ useCanPrint: () => true }));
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
jest.mock('@/components/GRNStepIndicator', () => ({ GRNStepIndicator: () => null }));
jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock'));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => (mockIsCreateMode ? {} : { id: GRN_ID }),
  useFocusEffect: (callback: () => void) => require('react').useEffect(() => callback(), []),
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
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/PrintJobsBottomSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/features/filters/components/FilteredListHeader', () => ({
  FilteredListHeader: require('@/tests/helpers/grnCards').HeaderStepButton,
  filteredEmptyProps: () => ({}),
}));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn(), printFailureMessage: jest.fn() }));
jest.mock('@shopify/flash-list', () => ({
  FlashList: ({ data, renderItem, keyExtractor }: { data: unknown[]; renderItem: (info: { item: unknown }) => React.ReactNode; keyExtractor: (item: unknown) => string }) =>
    require('react').createElement(
      require('react').Fragment,
      null,
      data.map((item) =>
        require('react').createElement(require('react').Fragment, { key: keyExtractor(item) }, renderItem({ item })),
      ),
    ),
}));
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/services/grn-service', () => ({
  ...jest.requireActual('@/services/grn-service'),
  getGRNListPage: jest.fn(),
}));

const METRICS = { frame: { x: 0, y: 0, width: 392, height: 780 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const Safe = ({ children }: { children: React.ReactNode }) => (
  <SafeAreaProvider initialMetrics={METRICS}>{children}</SafeAreaProvider>
);

const user = () => userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
const flushMicrotasks = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

const textInputFocus = () => (TextInput.prototype as unknown as { focus: jest.Mock }).focus;
const focusedLabels = () =>
  textInputFocus().mock.contexts.map(
    (ctx: { props: { accessibilityLabel?: string } }) => ctx.props.accessibilityLabel,
  );

const makeLine = (over: Partial<TrackWeightFormData> = {}): TrackWeightFormData => ({
  grn_trl_id: 'line-1',
  item_table_id: EGG_ID,
  item_name: 'Fictional Egg',
  packaging: 'Tray',
  qty: '100',
  weight: '0',
  rack: '20B/F1/C4',
  package_mark: 'MK1',
  trl_images: [],
  errors: {},
  ...over,
});

const savedStoreLine = (over: Partial<TrackWeightGrnItemData> = {}): TrackWeightGrnItemData => ({
  grn_trl_id: '55555555-2222-4333-8444-000000000001',
  item_table_id: EGG_ID,
  item_name: 'Fictional Egg',
  packaging: 'Tray',
  qty: 20,
  stock: 20,
  weight: 25,
  rack: '20B/F1/C4',
  package_mark: 'MK1',
  trl_images: [],
  ...over,
});

async function openCopyReader(): Promise<{ db: DatabaseSync; q: CopyReader }> {
  const db = new DatabaseSync(':memory:');
  const driver: CopyDriver = {
    exec: async (sql) => { db.exec(sql); },
    run: async (sql, params = []) => {
      const info = db.prepare(sql).run(...(params as SQLInputValue[]));
      return { changes: Number(info.changes) };
    },
    all: async <T,>(sql: string, params: SqlValue[] = []) =>
      db.prepare(sql).all(...(params as SQLInputValue[])) as unknown as T[],
    transaction: async (work) => { await work(driver); },
    close: async () => { db.close(); },
    path: null,
  };
  await createSchema(driver);
  const q: CopyReader = {
    all: driver.all,
    get: async <T,>(sql: string, params: SqlValue[] = []) =>
      (db.prepare(sql).get(...(params as SQLInputValue[])) as unknown as T) ?? null,
    rank: async () => undefined,
    asOf: '2026-10-14T10:00:00Z',
    phase: 'ready',
    copyId: 'copy-605',
    format: 3,
    role: 'admin',
  };
  return { db, q };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStore = makeStore();
  mockIsCreateMode = true;
  mockPresets.mockResolvedValue({ floor: ['F1', 'F2'], chamber: ['C4', 'C7'] });
  jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  jest.spyOn(require('react-native').Vibration, 'vibrate').mockImplementation(() => {});
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('WH-605: GRN Step 2 HorizontalItemForm weight field', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(global, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });
  it('hides grn-weight-field, skips Weight on Quantity Next >, and passes requiredErrors with weight "0" when track_weight === false', async () => {
    const ref = React.createRef<HorizontalItemFormRef>();
    await render(
      <HorizontalItemForm
        ref={ref}
        currentItem={makeLine({ track_weight: false, qty: '', rack: '', package_mark: '', weight: '0' })}
        onFieldChange={jest.fn()}
        onImagePick={jest.fn()}
        onImageRemove={jest.fn()}
        onSaveItem={jest.fn()}
        isValid
        isEditing={false}
        editingItemNumber={1}
        savedItemsCount={0}
      />,
      { wrapper: Safe },
    );
    await flushMicrotasks();

    expect(screen.queryByTestId('grn-weight-field')).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('Weight each, in kilograms')).not.toBeOnTheScreen();

    // Missing Quantity / Floor / Chamber / Mark are still flagged, while weight '0' is exempted.
    const missingAll = ref.current!.requiredErrors();
    expect(missingAll.weight).toBeUndefined();
    expect(missingAll.qty).toBeTruthy();
    expect(missingAll.rack).toBeTruthy();
    expect(missingAll.package_mark).toBeTruthy();

    // When Quantity, Rack (Floor+Chamber), and Mark are present, requiredErrors is completely empty even with weight '0'.
    await screen.rerender(
      <HorizontalItemForm
        ref={ref}
        currentItem={makeLine({ track_weight: false, qty: '100', rack: '20B/F1/C4', package_mark: 'MK1', weight: '0' })}
        onFieldChange={jest.fn()}
        onImagePick={jest.fn()}
        onImageRemove={jest.fn()}
        onSaveItem={jest.fn()}
        isValid
        isEditing={false}
        editingItemNumber={1}
        savedItemsCount={0}
      />,
    );
    expect(ref.current!.requiredErrors()).toEqual({});

    // Focusing Quantity and tapping Next > moves focus straight to Rack (not Weight).
    await fireEvent(screen.getByLabelText('Receipt item quantity'), 'focus', {});
    textInputFocus().mockClear();
    await user().press(screen.getByTestId('grn-strip-next'));
    expect(focusedLabels()).toContain('Rack');
    expect(focusedLabels()).not.toContain('Weight each, in kilograms');
  });

  it.each([true, undefined] as const)(
    'shows grn-weight-field and still rejects weight "0" or "" when track_weight is %s',
    async (trackWeight) => {
      const ref = React.createRef<HorizontalItemFormRef>();
      await render(
        <HorizontalItemForm
          ref={ref}
          currentItem={makeLine({
            item_table_id: POTATO_ID,
            item_name: 'Fictional Potato',
            packaging: 'Bag',
            track_weight: trackWeight,
            weight: '0',
          })}
          onFieldChange={jest.fn()}
          onImagePick={jest.fn()}
          onImageRemove={jest.fn()}
          onSaveItem={jest.fn()}
          isValid
          isEditing={false}
          editingItemNumber={1}
          savedItemsCount={0}
        />,
        { wrapper: Safe },
      );
      await flushMicrotasks();

      expect(screen.getByTestId('grn-weight-field')).toBeOnTheScreen();
      expect(ref.current!.requiredErrors().weight).toBe('Weight each is required');

      await screen.rerender(
        <HorizontalItemForm
          ref={ref}
          currentItem={makeLine({
            item_table_id: POTATO_ID,
            item_name: 'Fictional Potato',
            packaging: 'Bag',
            track_weight: trackWeight,
            weight: '',
          })}
          onFieldChange={jest.fn()}
          onImagePick={jest.fn()}
          onImageRemove={jest.fn()}
          onSaveItem={jest.fn()}
          isValid
          isEditing={false}
          editingItemNumber={1}
          savedItemsCount={0}
        />,
      );
      expect(ref.current!.requiredErrors().weight).toBe('Weight each is required');
    },
  );
});

describe('WH-605: GRN Step 2 switching & Edit GRN weight preservation (GrnItemsStep.tsx)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(global, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });
  const selectAutocompleteItem = async (item: { id: string; name: string; packaging: string; track_weight: boolean }) => {
    mockRpc.mockResolvedValueOnce({ data: { items: [item] }, error: null });
    const searchInput = screen.getByLabelText('Search items');
    await fireEvent(searchInput, 'focus', {});
    await fireEvent.changeText(searchInput, item.name.slice(0, 4));
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await flushMicrotasks();
    await user().press(
      screen.getByRole('button', { name: `Select receipt item ${item.name} · ${item.packaging}` }),
    );
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
  };

  it('selecting a track_weight: false item sets weight to 0 & hides grn-weight-field; switching to track_weight: true clears "0" so WH-446 requires > 0', async () => {
    await render(<GrnItemsStep mode="create" />, { wrapper: Safe });
    await flushMicrotasks();

    await selectAutocompleteItem({ id: EGG_ID, name: 'Fictional Egg', packaging: 'Tray', track_weight: false });
    expect(screen.queryByTestId('grn-weight-field')).not.toBeOnTheScreen();

    // Fill Quantity, Rack, Mark and save -> stores weight: 0 cleanly without needing Weight each.
    await fireEvent.changeText(screen.getByLabelText('Receipt item quantity'), '50');
    await fireEvent(screen.getByLabelText('Rack'), 'focus', {});
    await user().press(screen.getByRole('button', { name: /^Floor,/ }));
    await user().press(screen.getByRole('radio', { name: 'Floor F1' }));
    await user().press(screen.getByRole('radio', { name: 'Chamber C4' }));
    await fireEvent.changeText(screen.getByLabelText('Mark'), 'EGG-1');
    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();
    expect(mockStore.getState().grnForm.items[0]).toMatchObject({ item_table_id: EGG_ID, weight: 0 });

    // Start a new line: pick track_weight: false first, then switch to track_weight: true -> weight '0' is cleared!
    await selectAutocompleteItem({ id: EGG_ID, name: 'Fictional Egg', packaging: 'Tray', track_weight: false });
    expect(screen.queryByTestId('grn-weight-field')).not.toBeOnTheScreen();

    await selectAutocompleteItem({ id: POTATO_ID, name: 'Fictional Potato', packaging: 'Bag', track_weight: true });
    expect(screen.getByTestId('grn-weight-field')).toBeOnTheScreen();
    expect(screen.getByLabelText('Weight each, in kilograms')).toHaveDisplayValue('');

    await fireEvent.changeText(screen.getByLabelText('Receipt item quantity'), '10');
    await fireEvent.changeText(screen.getByLabelText('Mark'), 'POT-1');
    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();

    expect(mockStore.getState().grnForm.items).toHaveLength(1);
    expect(screen.getByText('Weight each is required')).toBeOnTheScreen();
  });

  it('Edit GRN hides grn-weight-field while preserving stored weight: 25 on both uninvoiced and invoiced lines whose item has track_weight: false', async () => {
    mockIsCreateMode = false;
    const header = grnFormReducer(undefined, resetForm()).header;
    const uninvoiced = savedStoreLine({
      grn_trl_id: '55555555-2222-4333-8444-000000000010',
      weight: 25,
      track_weight: false,
    });
    const invoiced = savedStoreLine({
      grn_trl_id: '55555555-2222-4333-8444-000000000011',
      weight: 25,
      track_weight: false,
      locks: { dispatched: false, hasHistory: true, invoiced: true, invoiceNo: 'INV-101', onOrder: false },
    });
    mockStore.dispatch(loadGRNData({ grnId: GRN_ID, header, items: [uninvoiced, invoiced] }));

    await render(<GrnItemsStep mode="edit" />, { wrapper: Safe });
    await flushMicrotasks();

    // Open uninvoiced line -> Weight field hidden, editing Mark and saving preserves weight: 25.
    await user().press(screen.getByRole('button', { name: /New item 3.*View 2 saved items/ }));
    await user().press(screen.getByRole('button', { name: /Item 1, Fictional Egg/ }));
    await flushMicrotasks();
    expect(screen.queryByTestId('grn-weight-field')).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('Weight each, in kilograms')).not.toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Mark'), 'MK-EDITED');
    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();
    expect(mockStore.getState().grnForm.items[0].weight).toBe(25);
    expect(mockStore.getState().grnForm.items[0].package_mark).toBe('MK-EDITED');

    // Open invoiced/locked line -> Weight field hidden, saving preserves weight: 25 too.
    await user().press(screen.getByRole('button', { name: /New item 3.*View 2 saved items/ }));
    await user().press(screen.getByRole('button', { name: /Item 2, Fictional Egg/ }));
    await flushMicrotasks();
    expect(screen.queryByTestId('grn-weight-field')).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('Weight each, in kilograms')).not.toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Mark'), 'MK-INV');
    await user().press(screen.getByRole('button', { name: 'Save receipt item' }));
    await flushMicrotasks();
    expect(mockStore.getState().grnForm.items[1].weight).toBe(25);
    expect(mockStore.getState().grnForm.items[1].package_mark).toBe('MK-INV');
  });
});

describe('WH-605: GRN List collapsed card (GRNListFiori.tsx)', () => {
  it('omits "0 kg" on an all-per-unit GRN card while keeping "500 kg" on a mixed GRN card', async () => {
    const items = [
      {
        id: 'grn-egg-only',
        grn_id: 'grn-egg-only',
        grn_item_id: 'lot-egg-1',
        gr_no: 'A0100',
        date: '2026-10-14',
        customer_id: 'c1',
        customer_name: 'Fictional Traders',
        supervisor_name: null,
        registration: null,
        item_id: EGG_ID,
        item_name: 'Fictional Egg',
        packaging: 'Tray',
        qty: 1200,
        stock: 1200,
        weight: 0,
      },
      {
        id: 'grn-mixed',
        grn_id: 'grn-mixed',
        grn_item_id: 'lot-mix-1',
        gr_no: 'A0101',
        date: '2026-10-14',
        customer_id: 'c1',
        customer_name: 'Fictional Traders',
        supervisor_name: null,
        registration: null,
        item_id: EGG_ID,
        item_name: 'Fictional Egg',
        packaging: 'Tray',
        qty: 100,
        stock: 100,
        weight: 0,
      },
      {
        id: 'grn-mixed',
        grn_id: 'grn-mixed',
        grn_item_id: 'lot-mix-2',
        gr_no: 'A0101',
        date: '2026-10-14',
        customer_id: 'c1',
        customer_name: 'Fictional Traders',
        supervisor_name: null,
        registration: null,
        item_id: POTATO_ID,
        item_name: 'Fictional Potato',
        packaging: 'Bag',
        qty: 10,
        stock: 10,
        weight: 50,
      },
    ];
    jest.mocked(getGRNListPage).mockResolvedValue({
      success: true,
      data: { items, pagination: { total: items.length, limit: 20, offset: 0, unit: 'receipt', has_more: false } },
    } as never);

    await render(<GRNListFiori />);
    await showClosedGrnCards();
    await screen.findByTestId('grn-card-grn-egg-only');

    expect(screen.queryByText(/\b0\s*kg\b/i)).not.toBeOnTheScreen();
    expect(screen.getByTestId('grn-card-grn-egg-only').props.accessibilityLabel).not.toMatch(/\b0\s*kg\b/i);
    expect(screen.getByText(/500\s*kg/i)).toBeOnTheScreen();
  });
});

describe('WH-605: offline phone-copy readers (pickers.ts, items.ts, grnEditForm.ts)', () => {
  it('readItemSearch and items readers propagate track_weight: false when present and omit it when absent', async () => {
    const { db, q } = await openCopyReader();
    try {
      const insertItem = db.prepare(
        'INSERT INTO items (id, v, v_hi, v_lo, row, name, active, name_lc, packaging_lc, description_lc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      insertItem.run(
        EGG_ID,
        '0000000000000001',
        0,
        1,
        JSON.stringify({ id: EGG_ID, name: 'Fictional Egg', packaging: 'Tray', description: 'White', active: true, track_weight: false }),
        'Fictional Egg',
        1,
        'fictional egg',
        'tray',
        'white',
      );
      insertItem.run(
        POTATO_ID,
        '0000000000000002',
        0,
        2,
        JSON.stringify({ id: POTATO_ID, name: 'Fictional Legacy Bag', packaging: 'Bag', description: 'Old', active: true }),
        'Fictional Legacy Bag',
        1,
        'fictional legacy bag',
        'bag',
        'old',
      );

      const search = await readItemSearch(q, '', true);
      const eggSearch = search.items.find((r) => r.id === EGG_ID) as unknown as Record<string, unknown>;
      const legacySearch = search.items.find((r) => r.id === POTATO_ID) as unknown as Record<string, unknown>;
      expect(eggSearch.track_weight).toBe(false);
      expect('track_weight' in legacySearch).toBe(false);

      const list = await readItemList(q, { search: null, activeOnly: true, limit: 20, offset: 0 });
      const eggList = list.items.find((r) => r.id === EGG_ID) as Record<string, unknown>;
      const legacyList = list.items.find((r) => r.id === POTATO_ID) as Record<string, unknown>;
      expect(eggList.track_weight).toBe(false);
      expect('track_weight' in legacyList).toBe(false);

      const active = await readActiveItems(q);
      const eggActive = active.find((r) => r.id === EGG_ID) as Record<string, unknown>;
      const legacyActive = active.find((r) => r.id === POTATO_ID) as Record<string, unknown>;
      expect(eggActive.track_weight).toBe(false);
      expect('track_weight' in legacyActive).toBe(false);

      const singleEgg = (await readItem(q, EGG_ID)) as Record<string, unknown>;
      const singleLegacy = (await readItem(q, POTATO_ID)) as Record<string, unknown>;
      expect(singleEgg.track_weight).toBe(false);
      expect('track_weight' in singleLegacy).toBe(false);
    } finally {
      db.close();
    }
  });

  it('readGrnEditForm attaches track_weight: false from items table and defaults to true when absent', async () => {
    const { db, q } = await openCopyReader();
    try {
      const insertItem = db.prepare(
        'INSERT INTO items (id, v, v_hi, v_lo, row, name, active, name_lc, packaging_lc, description_lc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      insertItem.run(
        EGG_ID,
        '0000000000000001',
        0,
        1,
        JSON.stringify({ id: EGG_ID, name: 'Fictional Egg', packaging: 'Tray', active: true, track_weight: false }),
        'Fictional Egg',
        1,
        'fictional egg',
        'tray',
        null,
      );
      insertItem.run(
        POTATO_ID,
        '0000000000000002',
        0,
        2,
        JSON.stringify({ id: POTATO_ID, name: 'Fictional Legacy Bag', packaging: 'Bag', active: true }),
        'Fictional Legacy Bag',
        1,
        'fictional legacy bag',
        'bag',
        null,
      );

      db.prepare(
        'INSERT INTO goodsreceived (id, v, v_hi, v_lo, row, gr_no, date, customer_id, deleted_at, gr_no_lc, customer_name_lc, registration_lc, date_us, gr_no_sk, imported, invoiced, out_of_stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(
        GRN_ID,
        '0000000000000003',
        0,
        3,
        JSON.stringify({
          id: GRN_ID,
          gr_no: 'A0200',
          date: '2026-10-14',
          customer_id: 'c1',
          customer_name: 'Fictional Traders',
          deleted_at: null,
          pricing_mode: 'MONTHLY',
        }),
        'A0200',
        '2026-10-14',
        'c1',
        null,
        'a0200',
        'fictional traders',
        null,
        1,
        'a0200',
        0,
        0,
        0,
      );

      const insertLot = db.prepare(
        'INSERT INTO goodsreceived_trl (id, v, v_hi, v_lo, row, gr_id, item_id, qty, stock, item_name_lc, package_mark_lc, rack_lc, weight, packaging, emptied_us) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      insertLot.run(
        'lot-1',
        '0000000000000004',
        0,
        4,
        JSON.stringify({ id: 'lot-1', gr_id: GRN_ID, item_id: EGG_ID, item_name: 'Fictional Egg', packaging: 'Tray', qty: 100, stock: 100, weight: 0, rack: 'F1/C4', package_mark: 'M1' }),
        GRN_ID,
        EGG_ID,
        100,
        100,
        'fictional egg',
        'm1',
        'f1/c4',
        0,
        'Tray',
        null,
      );
      insertLot.run(
        'lot-2',
        '0000000000000005',
        0,
        5,
        JSON.stringify({ id: 'lot-2', gr_id: GRN_ID, item_id: POTATO_ID, item_name: 'Fictional Legacy Bag', packaging: 'Bag', qty: 10, stock: 10, weight: 50, rack: 'F1/C4', package_mark: 'M2' }),
        GRN_ID,
        POTATO_ID,
        10,
        10,
        'fictional legacy bag',
        'm2',
        'f1/c4',
        50,
        'Bag',
        null,
      );

      const loaded = await readGrnEditForm(q, GRN_ID);
      expect(loaded).not.toBeNull();
      const loadedItems = loaded!.items as TrackWeightGrnItemData[];
      const eggLot = loadedItems.find((i) => i.grn_trl_id === 'lot-1');
      const legacyLot = loadedItems.find((i) => i.grn_trl_id === 'lot-2');
      expect(eggLot?.track_weight).toBe(false);
      expect(legacyLot?.track_weight).toBe(true);
    } finally {
      db.close();
    }
  });
});
