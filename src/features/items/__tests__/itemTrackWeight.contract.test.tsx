/**
 * WH-605 (tests-first): Per-unit / non-weight items — feature gate, Add item, Edit item,
 * Item Overview, and GRN inline AddItemSheet.
 *
 * Contract: product/tech/per-unit-items-no-weight.md §2.1, §2.3, §3
 * Design:   product/design/per-unit-items-no-weight.md §2.1–2.3, §3
 */
import React from 'react';
import { act, render, screen, userEvent, within } from '@testing-library/react-native';
import {
  backendHasFeature,
  INTRODUCED_BY_MIGRATION,
  resetFacilityRelease,
  setFacilityRelease,
} from '@/config/backendFeatures';
import ItemFormScreen from '../../../../app/item-form';
import ItemEditScreen from '../../../../app/item-edit/[id]';
import { ItemOverviewTab } from '@/components/item-details/ItemOverviewTab';
import { AddItemSheet } from '@/features/grn/components/AddItemSheet';
import { itemService } from '@/services/item-service';
import { listItemRates } from '@/services/item-pricing-service';
import { markItemRatesStale, useItemRates } from '@/features/item-pricing/useItemRates';
import { useStandardRate } from '@/features/item-pricing/useStandardRate';
import { showAlert } from '@/utils/alert';
import { pressAlertButton } from '@/tests/helpers/alertMock';
import type { Item } from '@/types/item.types';
import type { ActiveItem, ItemStoragePrice } from '@/types/item-pricing.types';

type TrackWeightItem = Item & { track_weight?: boolean };
type TrackWeightActiveItem = ActiveItem & { track_weight?: boolean };

const SERVER = { origin: 'https://wh605.example.test', instanceId: 'instance-605' };
const SCHEMA_277 = '00000000000277_facility_admin_contact.sql';
const SCHEMA_278 = '00000000000278_item_track_weight.sql';

let mockActiveServer: { origin: string; instanceId: string } | null = SERVER;
let mockRole: 'admin' | 'supervisor' | 'staff' = 'admin';
let mockSearchParamId = 'item-edit-1';
let sheetProps: Record<string, unknown> = {};

jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => mockActiveServer,
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      theme: { preference: 'light', brand: 'orange' },
      auth: { userProfile: { id: 'u1', role: mockRole } },
    }),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
  Stack: { Screen: () => null },
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ id: mockSearchParamId }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('@/hooks/useLeaveGuard', () => ({
  useLeaveGuard: () => ({ leaveWithoutAsking: (go: () => void) => go() }),
}));
jest.mock('@/features/items/packagingSuggestions', () => ({
  ...jest.requireActual('@/features/items/packagingSuggestions'),
  usePackagingWords: () => ({ groups: [], suggestions: ['Bag', 'Tray'] }),
}));
jest.mock('@/components/common/SearchableBottomSheet', () => ({
  SearchableBottomSheet: (props: Record<string, unknown>) => {
    sheetProps = props;
    return null;
  },
}));
jest.mock('@/features/gst/ItemGstTreatment', () => ({ ItemGstTreatment: () => null }));
jest.mock('@/features/phone-copy/useNeedsConnection', () => ({
  useNeedsConnectionV3: () => false,
  needsConnectionLabel: (label: string) => label,
}));
jest.mock('@/services/item-service', () => ({
  itemService: {
    createItem: jest.fn(),
    getItemById: jest.fn(),
    updateItem: jest.fn(),
  },
}));
jest.mock('@/services/item-pricing-service', () => ({
  listItemRates: jest.fn(),
  getItemStoragePrices: jest.fn(),
}));
jest.mock('@/features/item-pricing/useItemRates', () => ({
  useItemRates: jest.fn(),
  markItemRatesStale: jest.fn(),
}));
jest.mock('@/features/item-pricing/useStandardRate', () => ({
  useStandardRate: jest.fn(),
}));
jest.mock('@/utils/alert', () => require('@/tests/helpers/alertMock').alertModuleMock(jest.fn()));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));

const migrationMap = INTRODUCED_BY_MIGRATION as Record<string, number>;
const hasFeature = backendHasFeature as (feature: string) => boolean;

const makeActiveItem = (
  id: string,
  name: string,
  packaging: string,
  trackWeight?: boolean,
): TrackWeightActiveItem => ({
  id,
  name,
  packaging,
  ...(trackWeight !== undefined ? { track_weight: trackWeight } : {}),
});

const makePrice = (over: Partial<ItemStoragePrice> & Pick<ItemStoragePrice, 'item_id' | 'weight_min' | 'weight_max'>): ItemStoragePrice => ({
  id: `price-${over.item_id}-${over.weight_min}`,
  item_name: over.item_id,
  customer_id: null,
  customer_name: null,
  price_type: 'monthly',
  unit_price: 5,
  labour_rate: 1,
  tax_percent: 5,
  effective_from: '2026-01-01',
  effective_to: null,
  created_at: '2026-01-01T00:00:00Z',
  created_by: 'u1',
  ...over,
});

const makeItem = (over: Partial<TrackWeightItem> = {}): TrackWeightItem => ({
  id: 'item-edit-1',
  name: 'Fictional Egg',
  packaging: 'Tray',
  description: '',
  active: true,
  ...over,
});

let user: ReturnType<typeof userEvent.setup>;

beforeEach(() => {
  jest.clearAllMocks();
  resetFacilityRelease();
  mockActiveServer = SERVER;
  setFacilityRelease(SERVER, { backendRelease: 'v0.9.0', schemaHead: SCHEMA_278 });
  mockRole = 'admin';
  mockSearchParamId = 'item-edit-1';
  sheetProps = {};

  jest.mocked(useStandardRate).mockReturnValue({
    rate: {
      tiers: [{ weight_min: 0, weight_max: 50, unit_price: 4, labour_rate: 1, tax_percent: 5 }],
      updatedAt: null,
      updatedByName: null,
    },
    status: 'ready',
    refresh: jest.fn(),
    key: 'k',
    serverNeedsUpdate: false,
  });
  jest.mocked(useItemRates).mockReturnValue({
    items: [
      makeActiveItem('item-weight', 'Fictional Potato', 'Bag', true),
      makeActiveItem('item-unit', 'Fictional Duck Egg', 'Tray', false),
    ],
    rates: [
      makePrice({ item_id: 'item-weight', weight_min: 0, weight_max: 50 }),
      makePrice({ item_id: 'item-unit', weight_min: 0, weight_max: 100000 }),
    ],
    status: 'ready',
    refreshing: false,
    lastUpdated: 1,
    refreshError: false,
    error: null,
    refresh: jest.fn(),
    itemRates: () => undefined,
  } as never);
  jest.mocked(itemService.createItem).mockResolvedValue({
    success: true,
    message: 'ok',
    data: { id: 'new-1', name: 'Fictional Egg', active: true, rate_source: 'none' },
  } as never);
  jest.mocked(itemService.updateItem).mockResolvedValue({
    success: true,
    message: 'ok',
    data: makeItem({ track_weight: false }),
  } as never);
  jest.mocked(listItemRates).mockResolvedValue([]);

  jest.useFakeTimers();
  user = userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
  jest.setSystemTime(new Date('2026-10-14T10:00:00+05:30'));
});

afterEach(() => {
  jest.useRealTimers();
});

describe('WH-605: feature gate (backendFeatures.ts)', () => {
  it('defines INTRODUCED_BY_MIGRATION.itemTrackWeight >= 278', () => {
    expect(migrationMap.itemTrackWeight).toBeGreaterThanOrEqual(278);
  });

  it('returns false on migration 277 and true on migration 278', () => {
    setFacilityRelease(SERVER, { schemaHead: SCHEMA_277 });
    expect(hasFeature('itemTrackWeight')).toBe(false);

    setFacilityRelease(SERVER, { schemaHead: SCHEMA_278 });
    expect(hasFeature('itemTrackWeight')).toBe(true);
  });
});

describe('WH-605: Add item (app/item-form.tsx + ItemRateChoice)', () => {
  const fillAddForm = async (name = 'Fictional Egg', packaging = 'Tray') => {
    await render(<ItemFormScreen />);
    await user.type(screen.getByLabelText('Item name, required'), name);
    await user.type(screen.getByLabelText('Packaging, required'), packaging);
  };

  it('renders item-track-weight-switch checked by default on backend 278, and hides it + omits p_track_weight on backend 277', async () => {
    await fillAddForm();
    const toggle = screen.getByTestId('item-track-weight-switch');
    expect(toggle).toHaveProp('accessibilityRole', 'switch');
    expect(toggle.props.accessibilityState).toMatchObject({ checked: true });

    await screen.unmount();
    setFacilityRelease(SERVER, { schemaHead: SCHEMA_277 });
    await fillAddForm('Fictional Onion', 'Bag');
    expect(screen.queryByTestId('item-track-weight-switch')).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Add item' }));
    const sent277 = jest.mocked(itemService.createItem).mock.calls[0][0] as unknown as Record<string, unknown>;
    expect('p_track_weight' in sent277).toBe(false);
  });

  it('flipping Off updates subtitle with typed packaging, replaces Standard rate with Set rate later, and sends p_track_weight: false', async () => {
    await fillAddForm();
    const toggle = screen.getByTestId('item-track-weight-switch');
    await user.press(toggle);

    expect(toggle.props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.getByText('No weight on GRN; priced flat per Tray.')).toBeOnTheScreen();
    expect(screen.queryByRole('radio', { name: 'Standard rate' })).not.toBeOnTheScreen();
    const laterChip = screen.getByRole('radio', { name: 'Set rate later' });
    expect(laterChip).toBeSelected();
    expect(screen.getByTestId('rate-later-summary')).toHaveTextContent(
      'No initial rate. Set a flat rate after adding.',
    );

    await user.press(screen.getByRole('button', { name: 'Add item' }));
    const sent = jest.mocked(itemService.createItem).mock.calls[0][0] as unknown as Record<string, unknown>;
    expect(sent.p_track_weight).toBe(false);
    expect('p_rate_from_item' in sent).toBe(false);
  });

  it('filters "Same as another item" strictly to track_weight === false items and shows empty unit copy when none qualify', async () => {
    await fillAddForm();
    await user.press(screen.getByTestId('item-track-weight-switch'));
    await user.press(screen.getByRole('radio', { name: 'Same as another item' }));
    await user.press(screen.getByTestId('rate-source-row'));

    let offered: { id: string }[] = [];
    const searchFn = sheetProps.searchFn as (q: string) => Promise<{ id: string }[]>;
    await act(async () => {
      offered = await searchFn('');
    });
    expect(offered.map((i) => i.id)).toEqual(['item-unit']);

    // Now none of the track_weight === false items have an active rate in force today.
    jest.mocked(useItemRates).mockReturnValue({
      items: [makeActiveItem('item-weight', 'Fictional Potato', 'Bag', true)],
      rates: [makePrice({ item_id: 'item-weight', weight_min: 0, weight_max: 50 })],
      status: 'ready',
      refreshing: false,
      lastUpdated: 1,
      refreshError: false,
      error: null,
      refresh: jest.fn(),
      itemRates: () => undefined,
    } as never);
    await screen.rerender(<ItemFormScreen />);
    await user.press(screen.getByTestId('rate-source-row'));

    await act(async () => {
      offered = await (sheetProps.searchFn as (q: string) => Promise<{ id: string }[]>)('');
    });
    expect(offered).toEqual([]);
    expect(sheetProps.emptySearchText).toBe('No per-unit item has a rate in force today to copy.');
  });

  it('flipping back On restores Standard rate and clears any incompatible non-weight copied item', async () => {
    await fillAddForm();
    await user.press(screen.getByTestId('item-track-weight-switch'));
    await user.press(screen.getByRole('radio', { name: 'Same as another item' }));
    await user.press(screen.getByTestId('rate-source-row'));

    const onSelect = sheetProps.onSelect as (item: ActiveItem) => void;
    await act(async () => {
      onSelect(makeActiveItem('item-unit', 'Fictional Duck Egg', 'Tray', false));
    });
    expect(screen.getByText('Fictional Duck Egg')).toBeOnTheScreen();

    // Flipping back On clears the non-weight source and returns to Standard rate.
    await user.press(screen.getByTestId('item-track-weight-switch'));
    expect(screen.getByRole('radio', { name: 'Standard rate' })).toBeSelected();

    await user.press(screen.getByRole('radio', { name: 'Same as another item' }));
    expect(screen.queryByText('Fictional Duck Egg')).not.toBeOnTheScreen();
    expect(screen.getByText('Choose an item')).toBeOnTheScreen();
  });
});

describe('WH-605: Edit item (app/item-edit/[id].tsx)', () => {
  it('reflects loaded item.track_weight on backend 278 and hides switch + omits p_track_weight on backend 277', async () => {
    jest.mocked(itemService.getItemById).mockResolvedValue({
      success: true,
      message: '',
      data: makeItem({ name: 'Fictional Quail Egg', packaging: 'Tray', track_weight: false }),
    } as never);

    await render(<ItemEditScreen />);
    const toggle = await screen.findByTestId('item-track-weight-switch');
    expect(toggle.props.accessibilityState).toMatchObject({ checked: false });

    await screen.unmount();
    setFacilityRelease(SERVER, { schemaHead: SCHEMA_277 });
    jest.mocked(itemService.getItemById).mockResolvedValue({
      success: true,
      message: '',
      data: makeItem({ name: 'Fictional Potato', packaging: 'Bag', track_weight: true }),
    } as never);
    await render(<ItemEditScreen />);
    await screen.findByDisplayValue('Fictional Potato');
    expect(screen.queryByTestId('item-track-weight-switch')).not.toBeOnTheScreen();

    await user.type(screen.getByDisplayValue('Fictional Potato'), ' Red');
    await user.press(screen.getByRole('button', { name: 'Save item' }));
    const sent277 = jest.mocked(itemService.updateItem).mock.calls[0][0] as unknown as Record<string, unknown>;
    expect('p_track_weight' in sent277).toBe(false);
  });

  it('warns before saving On -> Off when multi-band or non-zero-min rates exist; Cancel aborts, Confirm sends p_track_weight: false', async () => {
    jest.mocked(itemService.getItemById).mockResolvedValue({
      success: true,
      message: '',
      data: makeItem({ name: 'Fictional Egg', packaging: 'Tray', track_weight: true }),
    } as never);
    jest.mocked(listItemRates).mockResolvedValue([
      makePrice({ item_id: 'item-edit-1', weight_min: 0, weight_max: 20, unit_price: 4 }),
      makePrice({ item_id: 'item-edit-1', weight_min: 21, weight_max: 50, unit_price: 6 }),
    ]);

    await render(<ItemEditScreen />);
    await user.press(await screen.findByTestId('item-track-weight-switch'));
    await user.press(screen.getByRole('button', { name: 'Save item' }));

    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(jest.mocked(showAlert).mock.calls[0][0]).toBe('Switch to flat per-Tray rates?');
    expect(itemService.updateItem).not.toHaveBeenCalled();

    // Cancel keeps form open without calling updateItem.
    await act(async () => {
      pressAlertButton(jest.mocked(showAlert), 'Cancel');
    });
    expect(itemService.updateItem).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Fictional Egg')).toBeOnTheScreen();

    // Confirm saves p_track_weight: false.
    await user.press(screen.getByRole('button', { name: 'Save item' }));
    await act(async () => {
      pressAlertButton(jest.mocked(showAlert), 'Save item');
    });
    expect(itemService.updateItem).toHaveBeenCalledWith(
      expect.objectContaining({ p_item_id: 'item-edit-1', p_track_weight: false }),
    );
    expect(markItemRatesStale).toHaveBeenCalled();
  });

  it('saves directly without warning when only a single [0, 100000] flat rate exists', async () => {
    jest.mocked(itemService.getItemById).mockResolvedValue({
      success: true,
      message: '',
      data: makeItem({ name: 'Fictional Egg', packaging: 'Tray', track_weight: true }),
    } as never);
    jest.mocked(listItemRates).mockResolvedValue([
      makePrice({ item_id: 'item-edit-1', weight_min: 0, weight_max: 100000, unit_price: 5 }),
    ]);

    await render(<ItemEditScreen />);
    await user.press(await screen.findByTestId('item-track-weight-switch'));
    await user.press(screen.getByRole('button', { name: 'Save item' }));

    expect(showAlert).not.toHaveBeenCalled();
    expect(itemService.updateItem).toHaveBeenCalledWith(
      expect.objectContaining({ p_item_id: 'item-edit-1', p_track_weight: false }),
    );
  });
});

describe('WH-605: Item Overview (ItemOverviewTab.tsx)', () => {
  it('shows Pricing basis ("Flat per Tray" / "By weight (kg)") on backend 278 and hides it on backend 277', async () => {
    const noop = jest.fn();
    await render(
      <ItemOverviewTab
        item={makeItem({ name: 'Fictional Egg', packaging: 'Tray', track_weight: false })}
        busy={false}
        onToggleActive={noop}
        onDelete={noop}
      />,
    );
    expect(within(screen.getByTestId('item-pricing-basis')).getByText('Flat per Tray')).toBeOnTheScreen();

    await screen.rerender(
      <ItemOverviewTab
        item={makeItem({ name: 'Fictional Potato', packaging: 'Bag', track_weight: true })}
        busy={false}
        onToggleActive={noop}
        onDelete={noop}
      />,
    );
    expect(within(screen.getByTestId('item-pricing-basis')).getByText('By weight (kg)')).toBeOnTheScreen();

    setFacilityRelease(SERVER, { schemaHead: SCHEMA_277 });
    await screen.rerender(
      <ItemOverviewTab
        item={makeItem({ name: 'Fictional Egg', packaging: 'Tray', track_weight: false })}
        busy={false}
        onToggleActive={noop}
        onDelete={noop}
      />,
    );
    expect(screen.queryByTestId('item-pricing-basis')).not.toBeOnTheScreen();
  });
});

describe('WH-605: GRN inline Add item sheet (AddItemSheet.tsx)', () => {
  it.each(['admin', 'staff'] as const)(
    '%s on backend 278: renders add-item-track-weight-switch (default On) and passes p_track_weight: false + track_weight: false onAdded',
    async (role) => {
      mockRole = role;
      const onAdded = jest.fn();
      await render(
        <AddItemSheet visible initialName="Fictional Quail Egg" onClose={jest.fn()} onAdded={onAdded} />,
      );

      const toggle = screen.getByTestId('add-item-track-weight-switch');
      expect(toggle).toHaveProp('accessibilityRole', 'switch');
      expect(toggle.props.accessibilityState).toMatchObject({ checked: true });

      await user.type(screen.getByLabelText('Packaging, required'), 'Tray');
      await user.press(toggle);
      expect(toggle.props.accessibilityState).toMatchObject({ checked: false });

      await user.press(screen.getByRole('button', { name: 'Save item' }));
      expect(itemService.createItem).toHaveBeenCalledWith(
        expect.objectContaining({ p_name: 'Fictional Quail Egg', p_packaging: 'Tray', p_track_weight: false }),
      );
      expect(onAdded).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'new-1', name: 'Fictional Quail Egg', packaging: 'Tray', track_weight: false }),
      );
    },
  );

  it('hides add-item-track-weight-switch and omits p_track_weight on older backend 277 (while showing it on 278)', async () => {
    await render(
      <AddItemSheet visible initialName="Fictional Egg" onClose={jest.fn()} onAdded={jest.fn()} />,
    );
    expect(screen.getByTestId('add-item-track-weight-switch')).toBeOnTheScreen();
    await screen.unmount();

    setFacilityRelease(SERVER, { schemaHead: SCHEMA_277 });
    const onAdded = jest.fn();
    await render(
      <AddItemSheet visible initialName="Fictional Egg" onClose={jest.fn()} onAdded={onAdded} />,
    );
    expect(screen.queryByTestId('add-item-track-weight-switch')).not.toBeOnTheScreen();

    await user.type(screen.getByLabelText('Packaging, required'), 'Tray');
    await user.press(screen.getByRole('button', { name: 'Save item' }));
    const sent277 = jest.mocked(itemService.createItem).mock.calls[0][0] as unknown as Record<string, unknown>;
    expect('p_track_weight' in sent277).toBe(false);
  });
});
