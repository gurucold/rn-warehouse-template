/**
 * WH-605: a per-unit item (track_weight false) shows no weight, even on an older line that stored one (1 kg).
 * track_weight true or a missing flag shows the weight as before. GRN details, dispatch lines and details,
 * invoice lines and order lines. Names and numbers are fictional.
 */
import React from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { render, screen, userEvent } from '@testing-library/react-native';
import { GRNItemsTab, type GRNItem } from '@/components/grn-details/GRNItemsTab';
import { DispatchItemsTab } from '@/components/dispatch-details/DispatchItemsTab';
import { DispatchGRNsTab } from '@/components/dispatch-details/DispatchGRNsTab';
import { mapDispatchItems } from '@/components/dispatch-details/dispatchDetailsModel';
import { InvoiceLineItemsTab, type InvoiceLineItem } from '@/components/invoice-details/InvoiceLineItemsTab';
import { distinctWeights } from '@/features/invoice/utils/groupInvoiceItems';
import { useDispatchLinesTable } from '@/features/dispatch/components/DispatchLinesTable';
import OrderItemCard from '@/components/OrderItemCard';
import type { OrderItem } from '@/types/order.types';
import type { DispatchItemData } from '@/types/dispatch.types';
import { reviewLine } from '../helpers/dispatchReviewFixtures';
import { withGestures } from '../helpers/gestureRoot';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/StockIndicator', () => 'StockIndicator');
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailByNumber: jest.fn() }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 780, scale: 3, fontScale: 1 }),
}));

/** The weight of the item the line is of, as the server sends the flag: false, true, or not at all. */
type Flag = boolean | undefined;
const flagged = (flag: Flag) => (flag === undefined ? {} : { track_weight: flag });

const hidden = { includeHiddenElements: true };
const texts = (): string[] =>
  screen.queryAllByText(/[\s\S]*/, hidden).map((node) => [node.props.children].flat().join('').replace(/\u00a0/g, ' '));
const weightWords = () => texts().filter((text) => /\bkg\b/.test(text));

const GRN_LINE = (flag: Flag) =>
  ({ id: 'line-1', item_name: 'Fictional Potatoes', qty: 10, stock: 10, weight: 1, package_mark: 'M1', rack: '', packaging: 'Bag', ...flagged(flag) }) as unknown as GRNItem;
const DISPATCH_LINE = (flag: Flag) => ({
  id: 'line-1', item_name: 'Fictional Potatoes', dispatch_quantity: 4, grn_no: '311', grn_date: '2026-10-09', grn_id: 'g1',
  weight: 1, original_quantity: 10, package_mark: 'PM', ...flagged(flag),
});
const INVOICE_LINE = (flag: Flag): InvoiceLineItem[] => [
  { id: 'l1', item_name: 'Fictional Onions', charge: 5, tax: 5, grn_item_id: 'gi-1', dispatch_id: 'd1', dispatch_no: 'I0001', dispatch_qty: 4, grn_quantity: 100, weight: 1, package_mark: 'PT', no_of_days: 30, duration: '1', ...flagged(flag) },
];
const ORDER_LINE = (flag: Flag): OrderItem => ({
  id: 'line-1', order_id: 'order-1', grn_item_id: 'lot-1', requested_quantity: 3, created_at: '',
  grn_item: { id: 'lot-1', name: 'Fictional Onions', packaging: 'Bag', current_stock: 10, original_quantity: 10, gr_id: 'grn-1', package_mark: 'PT', weight: 1, ...flagged(flag) },
});
function LinesTable({ flag }: { flag: Flag }) {
  const { dataTable } = useDispatchLinesTable({
    items: [{ ...reviewLine(1, { weight: 1 }), ...(flag === undefined ? {} : { grnItems_track_weight: flag }) } as DispatchItemData],
    isCreateMode: true, orderLots: {}, onEdit: jest.fn(), onRemove: jest.fn(),
  });
  return dataTable;
}

/** One screen: how to draw it with the flag, and the weight it says when the flag does not hide it. */
const screens: [string, (flag: Flag) => React.ReactElement, RegExp][] = [
  // WH-611 rework 2: the weight each is its own column of the sideways spreadsheet.
  ['GRN details Items tab', (flag) => <GestureHandlerRootView><GRNItemsTab items={[GRN_LINE(flag)]} /></GestureHandlerRootView>, /^1 kg$/],
  // WH-621: a sideways spreadsheet; the Weight each column holds the number alone, at least two digits.
  ['dispatch details Items tab', (flag) => <GestureHandlerRootView><DispatchItemsTab items={[DISPATCH_LINE(flag)]} /></GestureHandlerRootView>, /^01$/],
  ['dispatch details GRNs tab', (flag) => <DispatchGRNsTab items={[DISPATCH_LINE(flag)]} />, /^1 kg each$/],
  ['invoice line items', (flag) => <GestureHandlerRootView><InvoiceLineItemsTab items={INVOICE_LINE(flag)} /></GestureHandlerRootView>, /^PT · 1 kg each$/],
  ['dispatch lines table', (flag) => <LinesTable flag={flag} />, /^ · 1 kg$/],
  ['order line', (flag) => <OrderItemCard item={ORDER_LINE(flag)} onQuantityChange={jest.fn()} onRemove={jest.fn()} />, /^1 kg each$/],
];

describe.each(screens)('%s, a line stored with weight 1 kg', (_name, draw, shown) => {
  it('hides the weight of a per-unit item (track_weight false)', async () => {
    await render(draw(false));
    expect(weightWords()).toEqual([]);
    // A weight written without its unit is hidden too.
    expect(texts().filter((text) => shown.test(text))).toEqual([]);
  });

  it.each([['true', true], ['missing', undefined]])('still shows it when track_weight is %s', async (_label, flag) => {
    await render(draw(flag));
    expect(texts().filter((text) => shown.test(text))).not.toEqual([]);
  });
});

describe('dispatch details Items tab, the spoken row (WH-621)', () => {
  const spoken = () => String(screen.getByTestId('dispatch-item-row-line-1').props.accessibilityLabel);

  it('says no weight for a per-unit item, and "1 kg each" for a weighed one', async () => {
    const first = await render(<DispatchItemsTab items={[DISPATCH_LINE(false)]} />, withGestures);
    expect(spoken()).not.toMatch(/kg/);
    await first.unmount();
    await render(<DispatchItemsTab items={[DISPATCH_LINE(true)]} />, withGestures);
    expect(spoken()).toContain(', 1 kg each, ');
  });
});

describe('the lot mark stays when the weight is hidden', () => {
  it('GRN details Items tab shows "M1" and no weight', async () => {
    await render(<GRNItemsTab items={[GRN_LINE(false)]} />, withGestures);
    expect(texts()).toContain('M1');
    expect(weightWords()).toEqual([]);
  });

  it('invoice line items show "PT" and no weight', async () => {
    await render(<GestureHandlerRootView><InvoiceLineItemsTab items={INVOICE_LINE(false)} /></GestureHandlerRootView>);
    expect(texts()).toContain('PT');
  });
});

describe('mapDispatchItems', () => {
  const line = (grn_item_details: Record<string, unknown>) =>
    [{ id: 'l1', item_details: { name: 'Fictional Potatoes' }, grn_item_details: { weight: 1, ...grn_item_details } }] as unknown as Parameters<typeof mapDispatchItems>[0];

  it('carries track_weight false from grn_item_details, and the stored weight with it', () => {
    const [mapped] = mapDispatchItems(line({ track_weight: false }), 'Unknown');
    expect(mapped.track_weight).toBe(false);
    expect(mapped.weight).toBe(1);
  });

  it('carries true, and leaves the key out when the server sent none', () => {
    expect(mapDispatchItems(line({ track_weight: true }), 'Unknown')[0].track_weight).toBe(true);
    expect('track_weight' in mapDispatchItems(line({}), 'Unknown')[0]).toBe(false);
  });
});

describe('distinctWeights (invoice groups)', () => {
  it('skips a per-unit line and keeps the others', () => {
    expect(distinctWeights([{ weight: 1, track_weight: false }, { weight: 50, track_weight: true }, { weight: 20 }])).toEqual([20, 50]);
  });

  it('gives no weight when every line is per-unit', () => {
    expect(distinctWeights([{ weight: 1, track_weight: false }])).toEqual([]);
  });
});
