/**
 * WH-605 (tests-first): Per-unit / non-weight items — flat per-unit rate helpers,
 * GRN Review Rates, GrnRateSheet, GrnItemRates, ItemPricingTab, and RateForm.
 *
 * Contract: product/tech/per-unit-items-no-weight.md §2.1, §2.5, §2.6, §3
 * Design:   product/design/per-unit-items-no-weight.md §2.5–2.6, §3
 */
import React from 'react';
import { render, screen, userEvent, fireEvent } from '@testing-library/react-native';
import * as rateText from '@/features/item-pricing/rateText';
import * as editModel from '@/features/item-pricing/editModel';
import {
  groupRows,
  preloadAdd,
  priceRows,
  type GrnLine,
  type PricedRow,
  type RateContext,
  type RateRow,
} from '@/features/grn/rates/grnRateModel';
import { GrnRatesSection } from '@/features/grn/rates/GrnRatesSection';
import { GrnRateSheet } from '@/features/grn/rates/GrnRateSheet';
import { GrnItemRates } from '@/features/grn/rates/GrnItemRates';
import { ItemPricingTab } from '@/features/item-pricing/components/ItemPricingTab';
import { RateForm } from '@/features/item-pricing/components/RateForm';
import { RateBandFields } from '@/features/item-pricing/components/RateBandFields';
import { useItemRatesFor, type UseItemRatesForResult } from '@/features/item-pricing/useItemRates';
import { getGrnItemRates } from '@/services/item-pricing-service';
import { rate } from '@/tests/helpers/rateEditorFixtures';
import type { ItemStoragePrice } from '@/types/item-pricing.types';
import type { RpcGrnItemRate } from '@/types/rpc-canonical.types';

let mockRole: 'admin' | 'supervisor' | 'staff' = 'admin';
let mockFontScale = 1;

jest.mock('@/components/common/SearchableBottomSheet', () => ({ SearchableBottomSheet: () => null }));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      theme: { preference: 'light', brand: 'orange' },
      auth: { userProfile: { id: 'u1', role: mockRole } },
    }),
}));
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn() },
  useFocusEffect: (cb: () => void) => require('react').useEffect(cb, [cb]),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 393, height: 851, scale: 2.75, fontScale: mockFontScale }),
}));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('@/hooks/useLeaveGuard', () => ({
  useLeaveGuard: () => ({ leaveWithoutAsking: (go: () => void) => go() }),
}));
jest.mock('@/features/item-pricing/useItemRates', () => ({ useItemRatesFor: jest.fn() }));
jest.mock('@/features/item-pricing/useStandardRate', () => ({
  useStandardRate: () => ({
    rate: {
      tiers: [{ weight_min: 0, weight_max: 50, unit_price: 4, labour_rate: 1, tax_percent: 5 }],
      updatedAt: null,
      updatedByName: null,
    },
    status: 'ready',
    refresh: jest.fn(),
    key: 'k',
    serverNeedsUpdate: false,
  }),
}));
jest.mock('@/features/item-pricing/useRateActions', () => ({
  useRateActions: () => ({ busy: false, dialog: null }),
}));
jest.mock('@/services/item-pricing-service', () => ({
  replaceItemRates: jest.fn(),
  listItemRates: jest.fn(),
  getGrnItemRates: jest.fn(),
}));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn(), askAlert: jest.fn() }));
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: 'DateTimePicker',
  DateTimePickerAndroid: { open: jest.fn() },
}));

type TrackWeightGrnLine = GrnLine & { track_weight?: boolean };
type TrackWeightRateRow = RateRow & { track_weight?: boolean };
type TrackWeightPricedRow = PricedRow & { track_weight?: boolean };
type TrackWeightRpcGrnItemRate = RpcGrnItemRate & { track_weight?: boolean };
type TrackWeightEditorContext = editModel.EditorContext & { trackWeight?: boolean };
type TrackWeightOpenArgs = Parameters<typeof editModel.initialDraft>[0] & { trackWeight?: boolean };

const rateTextMod = rateText as Record<string, unknown>;
const editModelMod = editModel as Record<string, unknown>;

const DAY = '2026-10-14';
const grnCtx: RateContext = { customerId: 'cust-1', day: DAY, priceType: 'monthly' };

const makeEggRows = (rows: ItemStoragePrice[] = []): UseItemRatesForResult => ({
  itemRates: {
    item: { id: 'egg', name: 'Egg', packaging: 'Tray', track_weight: false } as never,
    rows,
  },
  ownRows: rows,
  status: 'ready',
  notFound: false,
  refreshing: false,
  refreshError: false,
  lastUpdated: 1,
  refresh: jest.fn().mockResolvedValue(undefined),
});

beforeEach(() => {
  jest.clearAllMocks();
  mockRole = 'admin';
  mockFontScale = 1;
});

describe('WH-605: pure helpers (rateText.ts & editModel.ts)', () => {
  it('exports FLAT_BAND_MIN, FLAT_BAND_MAX, isFlatBand, flatPerUnitText, and bandOrFlatText with expected formatting', () => {
    expect(rateTextMod.FLAT_BAND_MIN).toBe(0);
    expect(rateTextMod.FLAT_BAND_MAX).toBe(100000);

    const isFlatBand = rateTextMod.isFlatBand as ((min: number, max: number) => boolean) | undefined;
    expect(typeof isFlatBand).toBe('function');
    expect(isFlatBand!(0, 100000)).toBe(true);
    expect(isFlatBand!(0, 50)).toBe(false);

    const flatPerUnitText = rateTextMod.flatPerUnitText as ((packaging?: string | null) => string) | undefined;
    expect(typeof flatPerUnitText).toBe('function');
    expect(flatPerUnitText!('Tray')).toBe('Flat per Tray');

    const bandOrFlatText = rateTextMod.bandOrFlatText as
      | ((
          min: number,
          max: number,
          options?: { trackWeight?: boolean; packaging?: string | null; singleBand?: boolean },
        ) => string)
      | undefined;
    expect(typeof bandOrFlatText).toBe('function');

    expect(bandOrFlatText!(0, 100000, { trackWeight: false, packaging: 'Tray' })).toBe('Flat per Tray');
    expect(bandOrFlatText!(0, 50, { trackWeight: false, packaging: 'Tray', singleBand: false })).toBe('0–50 kg');
    expect(bandOrFlatText!(0, 50, { trackWeight: false, packaging: 'Tray', singleBand: true })).toBe('Flat per Tray');
    expect(bandOrFlatText!(0, 100000, { trackWeight: true, packaging: 'Bag' })).toBe('0–100000 kg');
  });

  it('isFlatRateEdit handles add, addCustomer, 1-band correct/change/upcoming, multi-band correct, and trackWeight !== false', () => {
    const isFlatRateEdit = editModelMod.isFlatRateEdit as
      | ((draft: editModel.Draft, ctx: TrackWeightEditorContext) => boolean)
      | undefined;
    expect(typeof isFlatRateEdit).toBe('function');

    const oneBandDraft: editModel.Draft = {
      priceType: 'monthly',
      startsOn: DAY,
      startsOnChoice: 'today',
      firstFrom: 0,
      bands: [{ upTo: '100000', rent: '5' }],
      labour: '1',
      tax: '5',
    };
    const twoBandDraft: editModel.Draft = {
      ...oneBandDraft,
      bands: [
        { upTo: '30', rent: '5' },
        { upTo: '60', rent: '7' },
      ],
    };
    const baseCtx: TrackWeightEditorContext = {
      mode: 'add',
      itemId: 'egg',
      itemName: 'Egg',
      customerId: null,
      customerName: null,
      priceTypeChoosable: true,
      today: DAY,
      canStartInPast: true,
      managerOnly: false,
      plannedGone: false,
      rows: [],
      editingIds: [],
      originalStart: null,
      copied: false,
      trackWeight: false,
    };

    expect(isFlatRateEdit!(oneBandDraft, { ...baseCtx, mode: 'add', trackWeight: false })).toBe(true);
    expect(isFlatRateEdit!(oneBandDraft, { ...baseCtx, mode: 'addCustomer', customerId: 'c1', trackWeight: false })).toBe(true);
    expect(isFlatRateEdit!(oneBandDraft, { ...baseCtx, mode: 'correct', trackWeight: false })).toBe(true);
    expect(isFlatRateEdit!(oneBandDraft, { ...baseCtx, mode: 'change', trackWeight: false })).toBe(true);
    expect(isFlatRateEdit!(oneBandDraft, { ...baseCtx, mode: 'upcoming', trackWeight: false })).toBe(true);
    expect(isFlatRateEdit!(twoBandDraft, { ...baseCtx, mode: 'correct', trackWeight: false })).toBe(false);
    expect(isFlatRateEdit!(oneBandDraft, { ...baseCtx, mode: 'add', trackWeight: true })).toBe(false);
    expect(isFlatRateEdit!(oneBandDraft, { ...baseCtx, mode: 'add', trackWeight: undefined })).toBe(false);
  });

  it('initialDraft & fieldOrder for trackWeight: false: single flat band [0, 100000] on add, omits kg fields, and preserves 2 legacy bands on correct', () => {
    const openAdd = editModel.initialDraft({
      mode: 'add',
      params: { mode: 'add', item_id: 'egg', item_name: 'Egg' } as never,
      rows: [],
      role: 'admin',
      today: DAY,
      trackWeight: false,
    } as TrackWeightOpenArgs);

    expect(openAdd.draft.firstFrom).toBe(0);
    expect(openAdd.draft.bands).toHaveLength(1);
    expect(openAdd.draft.bands[0].upTo).toBe('100000');

    const callFieldOrder = editModel.fieldOrder as (
      draft: editModel.Draft,
      ctxOrCustomerId: string | null | TrackWeightEditorContext,
    ) => string[];
    const order = callFieldOrder(openAdd.draft, openAdd.context as TrackWeightEditorContext);
    expect(order).not.toContain('firstFrom');
    expect(order).not.toContain('band.0.from');
    expect(order).not.toContain('band.0.upTo');
    expect(order).toContain('band.0.rent');

    const legacyRows = [
      rate('egg', null, 0, 30, 4, 1, 5, '2025-01-01', null, 'monthly', 'Egg'),
      rate('egg', null, 31, 60, 6, 1, 5, '2025-01-01', null, 'monthly', 'Egg'),
    ];
    const openCorrect = editModel.initialDraft({
      mode: 'correct',
      params: { mode: 'correct', item_id: 'egg', item_name: 'Egg', starts_on: '2025-01-01' } as never,
      rows: legacyRows,
      role: 'admin',
      today: DAY,
      trackWeight: false,
    } as TrackWeightOpenArgs);

    expect(openCorrect.draft.bands).toHaveLength(2);
    expect(openCorrect.draft.bands.map((b) => b.upTo)).toEqual(['30', '60']);
  });
});

describe('WH-605: GRN Review Rates (grnRateModel, GrnRatesSection, GrnRateSheet, GrnItemRates)', () => {
  it('groupRows collapses multiple lines of a track_weight: false item (even with differing weights) into one flat row, and preloadAdd defaults to [0, 100000]', () => {
    const lines: TrackWeightGrnLine[] = [
      { item_table_id: 'egg', item_name: 'Egg', weight: 0, packaging: 'Tray', track_weight: false },
      { item_table_id: 'egg', item_name: 'Egg', weight: 18, packaging: 'Tray', track_weight: false },
    ];
    const grouped = groupRows(lines) as TrackWeightRateRow[];
    expect(grouped).toHaveLength(1);
    expect(grouped[0].item_id).toBe('egg');
    expect(grouped[0].track_weight).toBe(false);

    const preload = preloadAdd(grouped[0], {
      rates: [],
      ctx: grnCtx,
      standard: [{ weight_min: 0, weight_max: 50, unit_price: 4, labour_rate: 1, tax_percent: 5 }],
    });
    expect(preload.band).toEqual({ weight_min: 0, weight_max: 100000 });
    expect(preload.origin).toBe('blank');
  });

  it('GrnRatesSection renders "Flat per Tray" and omits "No weight" for track_weight: false', async () => {
    const row: TrackWeightPricedRow = {
      key: 'egg|flat',
      item_id: 'egg',
      item_name: 'Egg',
      weight: 0,
      packaging: 'Tray',
      track_weight: false,
      rate: null,
    };
    await render(
      <GrnRatesSection
        rows={[row]}
        status="ready"
        offline={false}
        oneTime={false}
        day={DAY}
        onChange={jest.fn()}
        onAdd={jest.fn()}
        onUndo={jest.fn()}
        onRetry={jest.fn()}
      />,
    );

    expect(screen.getByText(/Flat per Tray/)).toBeOnTheScreen();
    expect(screen.queryByText(/No weight/i)).not.toBeOnTheScreen();
  });

  it('GrnRateSheet for track_weight: false shows "Egg · Flat per Tray", hides From/Up to (kg), and submits [0, 100000]', async () => {
    const onSave = jest.fn();
    const flatRow: TrackWeightRateRow = {
      key: 'egg|flat',
      item_id: 'egg',
      item_name: 'Egg',
      weight: 0,
      packaging: 'Tray',
      track_weight: false,
    };
    const priced = priceRows([flatRow], { rates: [], ctx: grnCtx, grnRates: [], changes: [] })[0];

    await render(
      <GrnRateSheet
        visible
        onClose={jest.fn()}
        row={priced}
        input={{ rates: [], ctx: grnCtx, standard: null }}
        customerName="Fictional Traders"
        priceTypeText="Monthly"
        onSave={onSave}
      />,
    );

    expect(screen.getByText('Egg · Flat per Tray')).toBeOnTheScreen();
    expect(screen.queryByLabelText(/^From \(kg\)/)).not.toBeOnTheScreen();
    expect(screen.queryByLabelText(/^Up to \(kg\)/)).not.toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('Rent ₹/month'), '12');
    await fireEvent.changeText(screen.getByLabelText('Labour ₹'), '2');
    await fireEvent.changeText(screen.getByLabelText('Tax'), '5');
    await userEvent.press(screen.getByRole('button', { name: 'Save rate' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        weight_min: 0,
        weight_max: 100000,
        unit_price: 12,
        labour_rate: 2,
        tax_percent: 5,
      }),
    );
  });

  it('GrnItemRates collapses track_weight: false lines into one row without a kg subtitle', async () => {
    const lot1: TrackWeightRpcGrnItemRate = {
      grn_item_id: 'lot-1',
      item_id: 'egg',
      item_name: 'Egg',
      weight: 0,
      track_weight: false,
      source: 'item',
      unit_price: 12,
      labour_rate: 2,
      tax_percent: 5,
      weight_min: 0,
      weight_max: 100000,
      varies: false,
    };
    const lot2: TrackWeightRpcGrnItemRate = {
      ...lot1,
      grn_item_id: 'lot-2',
      weight: 18,
    };
    jest.mocked(getGrnItemRates).mockResolvedValue({
      gr_id: 'g1',
      grn_date: DAY,
      price_type: 'monthly',
      invoiced: false,
      rates: [lot1, lot2],
    } as never);

    await render(<GrnItemRates grnId="g1" />);
    const rateRows = await screen.findAllByTestId('grn-item-rate-row');
    expect(rateRows).toHaveLength(1);
    expect(screen.queryByText(/kg each/i)).not.toBeOnTheScreen();
  });
});

describe('WH-605: ItemPricingTab & RateForm (flat vs legacy multi-band)', () => {
  it('ItemPricingTab with trackWeight={false} and a single [0, 100000] rate displays "Flat per Tray" and never "0–100,000 kg"', async () => {
    const rows = [rate('egg', null, 0, 100000, 12, 2, 5, '2026-01-01', null, 'monthly', 'Egg')];
    jest.mocked(useItemRatesFor).mockReturnValue(makeEggRows(rows));

    const ItemPricingTabComp = ItemPricingTab as React.ComponentType<
      React.ComponentProps<typeof ItemPricingTab> & { trackWeight?: boolean }
    >;
    await render(
      <ItemPricingTabComp itemId="egg" itemName="Egg" packaging="Tray" active trackWeight={false} />,
    );

    expect(screen.getByText('Flat per Tray')).toBeOnTheScreen();
    expect(screen.queryByText(/0\s*[–-]\s*100,?000\s*kg/i)).not.toBeOnTheScreen();
  });

  it('flat rate editor (trackWeight: false, add) hides From (kg), Up to (kg), and add-band while keeping rent/labour/tax inputs', async () => {
    jest.mocked(useItemRatesFor).mockReturnValue(makeEggRows([]));

    await render(<RateForm itemId="egg" mode="add" priceType="monthly" />);

    expect(screen.queryByLabelText(/^From \(kg\)/)).not.toBeOnTheScreen();
    expect(screen.queryByLabelText(/^Up to \(kg\)/)).not.toBeOnTheScreen();
    expect(screen.queryByTestId('add-band')).not.toBeOnTheScreen();
    expect(screen.getByTestId('add-rate-band.0.rent')).toBeOnTheScreen();
    expect(screen.getByTestId('add-rate-labour')).toBeOnTheScreen();
    expect(screen.getByTestId('add-rate-tax')).toBeOnTheScreen();
  });

  it('legacy multi-band Correct this rate (trackWeight: false, bands.length === 2) shows legacy-bands-note and keeps both bands visible & editable', async () => {
    const legacy = [
      rate('egg', null, 0, 30, 4, 1, 5, '2025-01-01', null, 'monthly', 'Egg'),
      rate('egg', null, 31, 60, 6, 1, 5, '2025-01-01', null, 'monthly', 'Egg'),
    ];
    jest.mocked(useItemRatesFor).mockReturnValue(makeEggRows(legacy));

    await render(<RateForm itemId="egg" mode="correct" priceType="monthly" startsOn="2025-01-01" />);

    expect(screen.getByTestId('legacy-bands-note')).toHaveTextContent(
      'This older period has weight bands. New rate changes use one flat rate per Tray.',
    );
    expect(screen.getByTestId('add-rate-band-0')).toBeOnTheScreen();
    expect(screen.getByTestId('add-rate-band-1')).toBeOnTheScreen();
    expect(screen.getByTestId('add-rate-band.0.rent')).toBeOnTheScreen();
  });

  it('RateBandFields hides From/Up to/add-band on flat edit and shows legacy-bands-note on 2-band correct', async () => {
    const oneBandDraft: editModel.Draft = {
      priceType: 'monthly',
      startsOn: DAY,
      startsOnChoice: 'today',
      firstFrom: 0,
      bands: [{ upTo: '100000', rent: '12' }],
      labour: '2',
      tax: '5',
    };
    const twoBandDraft: editModel.Draft = {
      ...oneBandDraft,
      bands: [
        { upTo: '30', rent: '4' },
        { upTo: '60', rent: '6' },
      ],
    };
    const ctxBase: TrackWeightEditorContext = {
      mode: 'addCustomer',
      itemId: 'egg',
      itemName: 'Egg',
      customerId: 'cust-1',
      customerName: 'Fictional Traders',
      priceTypeChoosable: true,
      today: DAY,
      canStartInPast: true,
      managerOnly: false,
      plannedGone: false,
      rows: [],
      editingIds: [],
      originalStart: null,
      copied: false,
      trackWeight: false,
    };

    await render(
      <RateBandFields
        draft={oneBandDraft}
        ctx={ctxBase}
        errors={{}}
        onChange={jest.fn()}
        order={['band.0.rent', 'labour', 'tax']}
        packaging="Tray"
      />,
    );
    expect(screen.queryByLabelText(/^From \(kg\)/)).not.toBeOnTheScreen();
    expect(screen.queryByLabelText(/^Up to \(kg\)/)).not.toBeOnTheScreen();
    expect(screen.queryByTestId('add-band')).not.toBeOnTheScreen();
    expect(screen.getByTestId('band-0-rent')).toBeOnTheScreen();
    expect(screen.getByTestId('labour')).toBeOnTheScreen();
    expect(screen.getByTestId('tax')).toBeOnTheScreen();

    await screen.rerender(
      <RateBandFields
        draft={twoBandDraft}
        ctx={{ ...ctxBase, mode: 'correct', customerId: null }}
        errors={{}}
        onChange={jest.fn()}
        order={['band.0.upTo', 'band.0.rent', 'band.1.upTo', 'band.1.rent', 'labour', 'tax']}
        packaging="Tray"
      />,
    );
    expect(screen.getByTestId('legacy-bands-note')).toHaveTextContent(
      'This older period has weight bands. New rate changes use one flat rate per Tray.',
    );
    expect(screen.getByTestId('band-0')).toBeOnTheScreen();
    expect(screen.getByTestId('band-1')).toBeOnTheScreen();
  });
});
