/**
 * DispatchLinesTable (WH-444, design section 9 points 10-19; migrated from DispatchReviewStepTable + DispatchReviewStepRows):
 * Two columns (Item, Qty) with total as the table's own footer row inside the card (`bodyScroll`).
 * Closed row: 2 lines max — plain bold "A101/100 · Item · 50 kg" (not a hyperlink) + mark & rack (no "N left"), Qty
 * number only. Tapping anywhere expands the row: full name, qty with unit, order's ask when it differs, Edit,
 * View GRN (between Edit and Remove, spoken "View GRN A101", pushes /grn-details/<id>), Remove.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { useDispatchLinesTable } from '@/features/dispatch/components/DispatchLinesTable';
import { setLanguage } from '@/i18n';
import { iconSize } from '@/theme/tokens';
import type { DispatchItemData, OrderLotAsk } from '@/types/dispatch.types';
import { reviewLine } from '@/tests/helpers/dispatchReviewFixtures';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/features/dispatch/services/grnDetailService', () => ({ getGRNDetailById: jest.fn(), getGRNDetailByNumber: jest.fn() }));

let lastOnEdit = jest.fn();
let lastOnRemove = jest.fn();

function Harness({
  items,
  isCreateMode = true,
  orderLots = {},
}: {
  items: DispatchItemData[];
  isCreateMode?: boolean;
  orderLots?: Record<string, OrderLotAsk>;
}) {
  const { dataTable } = useDispatchLinesTable({
    items,
    isCreateMode,
    orderLots,
    onEdit: lastOnEdit,
    onRemove: lastOnRemove,
  });
  return dataTable;
}

type El = ReturnType<typeof screen.getByText>;
const hidden = { includeHiddenElements: true };
const show = async (
  items: DispatchItemData[],
  opts: { isCreateMode?: boolean; orderLots?: Record<string, OrderLotAsk> } = {},
) => {
  await render(<Harness items={items} isCreateMode={opts.isCreateMode} orderLots={opts.orderLots} />);
};

beforeEach(() => {
  jest.clearAllMocks();
  lastOnEdit = jest.fn();
  lastOnRemove = jest.fn();
});
afterEach(() => {
  setLanguage('en');
});

const textOf = (element: El): string => [element.props.children].flat().join('').replace(/\u00A0/g, ' ');
const textsIn = (element: El): string[] => within(element).queryAllByText(/./, hidden).map(textOf);
const byId = (id: string) => screen.getByTestId(id, hidden);
const table = () => byId('dispatch-items-table');
const row = (id: string) => byId(`dispatch-items-line-${id}`);
// WH-625: each heading is an icon whose spoken name is the word.
const headingHosts = () => within(table()).queryAllByTestId(/^dispatch-items-table-heading-/, hidden);
const headings = () => headingHosts().map((h) => h.props.accessibilityLabel as string);
const headingIcons = () => headingHosts().map((h) => h.queryAll((n) => typeof n.props.name === 'string').map((n) => n.props.name as string));
/** What the table writes before its first row: a heading word, if one were drawn. */
const headingWords = () => {
  const all = textsIn(table());
  const firstRowText = all.find((text) => text.startsWith('A'));
  return firstRowText ? all.slice(0, all.indexOf(firstRowText)) : all;
};

const columnWidth = (node: El): number | undefined => {
  for (let n: El | null = node; n; n = n.parent) {
    const width = (StyleSheet.flatten(n.props.style) as { width?: unknown } | undefined)?.width;
    if (typeof width === 'number') return width;
  }
  return undefined;
};
const textNode = (line: El, text: string) =>
  within(line).queryAllByText(/./, hidden).filter((n) => textOf(n) === text)[0];

const ordinary = () => [
  reviewLine(1, { grn: 'A101', received: 100, quantity: 5 }) as DispatchItemData,
  reviewLine(2, { grn: 'A102', received: 80, quantity: 7 }) as DispatchItemData,
];

describe('two-column layout and total footer', () => {
  it('shows two columns (Item, Qty), plain bold GRN/received, truncated item name, plain weight, mark & rack, and numbers-only Qty', async () => {
    await show(ordinary());

    expect(headings()).toEqual(['Item', 'Qty']);
    expect(headingIcons()).toEqual([['package-variant-closed'], ['truck-fast-outline']]);
    expect(headingWords()).toEqual([]);
    // Newest first: u2 before u1
    expect(textsIn(row('u1'))).toEqual(['A101/100', ' · Fictional item 1', ' · 50 kg', 'M1', 'R1', '5']);
    expect(textsIn(row('u2'))).toEqual(['A102/80', ' · Fictional item 2', ' · 50 kg', 'M2', 'R2', '7']);

    const itemName = textNode(row('u1'), ' · Fictional item 1');
    expect(itemName).toHaveProp('numberOfLines', 1);
    expect(itemName).toHaveProp('ellipsizeMode', 'tail');

    // GRN number is plain text, NOT a hyperlink button inside the closed row
    expect(within(row('u1')).queryAllByRole('button')).toHaveLength(0);
    // No "N left" on the closed row
    expect(screen.queryByText(/left/)).not.toBeOnTheScreen();

    // Qty column width is shared across header, rows, and total
    const rowQtyWidth = columnWidth(textNode(row('u1'), '5'));
    const totalQtyWidth = columnWidth(textNode(byId('dispatch-items-total'), '12'));
    // WH-625: as wide as its figures or its heading icon; the old 64 dp floor is gone.
    expect(rowQtyWidth).toBeGreaterThanOrEqual(iconSize.lg);
    expect(rowQtyWidth).toBeLessThan(64);
    expect(totalQtyWidth).toBe(rowQtyWidth);
  });

  it('sums every line and counts lines and GRNs in the table footer row', async () => {
    await show([...ordinary(), reviewLine(3, { grn: 'A101', received: 100, quantity: 9999 }) as DispatchItemData]);

    const total = screen.getByLabelText('Total: 3 item lines from 3 GRNs, 10,011 bags dispatched', hidden);
    expect(total).toBe(byId('dispatch-items-total'));
    expect(textsIn(total)).toEqual(['Total', '3 item lines · 3 GRNs', '10,011']);
  });

  it('counts lines with the same grns_id as 1 GRN, and distinct grns_id values sharing a GRN number as 2 GRNs (WH-542)', async () => {
    const sameGrnLines = [
      reviewLine(1, { grn: 'A101', quantity: 3 }) as DispatchItemData,
      { ...reviewLine(2, { grn: 'A101', quantity: 4 }), grns_id: 'g1' } as DispatchItemData,
    ];
    await show(sameGrnLines);
    expect(screen.getByLabelText('Total: 2 item lines from 1 GRN, 7 bags dispatched', hidden)).toBeOnTheScreen();
    expect(textsIn(byId('dispatch-items-total'))).toEqual(['Total', '2 item lines · 1 GRN', '7']);

    const distinctGrnSameNo = [
      reviewLine(1, { grn: 'A101', quantity: 3 }) as DispatchItemData,
      reviewLine(2, { grn: 'A101', quantity: 4 }) as DispatchItemData,
    ];
    await screen.rerender(<Harness items={distinctGrnSameNo} />);
    expect(screen.getByLabelText('Total: 2 item lines from 2 GRNs, 7 bags dispatched', hidden)).toBeOnTheScreen();
    expect(textsIn(byId('dispatch-items-total'))).toEqual(['Total', '2 item lines · 2 GRNs', '7']);
  });
});

describe('spoken label and omitted empty values', () => {
  it('each line is one element for a screen reader without stock count', async () => {
    await show([reviewLine(1, { grn: 'A101', quantity: 5, stock: 40, mark: 'PM', weight: 50, received: 100, rack: 'R3' }) as DispatchItemData]);

    expect(row('u1')).toHaveAccessibleName(
      'GRN A101, Received 100 bags, Fictional item 1, Package mark PM, Rack R3, 50 kg each, 5 bags'
    );
  });

  it('a line without a rack omits rack from the row and spoken label', async () => {
    await show([reviewLine(1, { rack: '', received: 1677 }) as DispatchItemData]);

    expect(textsIn(row('u1'))).not.toContain('—');
    expect(row('u1')).toHaveAccessibleName(
      'GRN A101, Received 1,677 bags, Fictional item 1, Package mark M1, 50 kg each, 5 bags'
    );
  });
});

describe('expanding a row and View GRN (point 19)', () => {
  it('tapping anywhere on a closed row expands it to show full name, qty with unit, Edit, View GRN, and Remove', async () => {
    const user = userEvent.setup({ delay: 0 });
    await show([reviewLine(1, { grn: 'A0298', received: 227, quantity: 4, name: 'Long Apple Name' }) as DispatchItemData]);

    expect(screen.queryByTestId('dispatch-items-details-u1')).not.toBeOnTheScreen();

    await user.press(row('u1'));

    const details = screen.getByTestId('dispatch-items-details-u1');
    expect(details).toBeOnTheScreen();
    expect(within(details).getByText('Long Apple Name')).toBeOnTheScreen();
    expect(within(details).getByText('4 bags')).toBeOnTheScreen();

    const buttons = within(details).getAllByRole('button');
    expect(buttons.map((b) => b.props.accessibilityLabel)).toEqual(['Edit', 'View GRN A0298', 'Remove']);

    await user.press(screen.getByTestId('dispatch-items-grn-link-u1'));
    expect(router.push).toHaveBeenCalledWith('/grn-details/g1');

    await user.press(screen.getByTestId('dispatch-items-edit-u1'));
    expect(lastOnEdit).toHaveBeenCalledWith(expect.objectContaining({ unique_id: 'u1' }));

    await user.press(screen.getByTestId('dispatch-items-remove-u1'));
    expect(lastOnRemove).toHaveBeenCalledWith(expect.objectContaining({ unique_id: 'u1' }));
  });

  it('shows the order ask inside the open row only when it differs from the dispatched quantity', async () => {
    const user = userEvent.setup({ delay: 0 });
    const items = [
      reviewLine(1, { quantity: 5 }) as DispatchItemData,
      reviewLine(2, { quantity: 7 }) as DispatchItemData,
    ];
    await show(items, {
      orderLots: {
        l1: { requested: 10, defaultQuantity: 5 },
        l2: { requested: 7, defaultQuantity: 7 },
      },
    });

    await user.press(row('u1'));
    expect(within(screen.getByTestId('dispatch-items-details-u1')).getByText('Order asks for 10 bags')).toBeOnTheScreen();

    await user.press(row('u2'));
    expect(within(screen.getByTestId('dispatch-items-details-u2')).queryByText(/Order asks/)).not.toBeOnTheScreen();
  });
});

// WH-485: an open line holds the item being added or edited (WH-460); it stays open, with its actions, when the
// rows are read again and after the line is edited.
describe('an open line stays open when the lines are read again (WH-485)', () => {
  const again = (items: DispatchItemData[]) => screen.rerender(<Harness items={items} />);
  const detailsOf = (id: string) => screen.queryByTestId(`dispatch-items-details-${id}`, hidden);

  it('stays open with its Edit and Remove when step 2 reloads its rows as new objects', async () => {
    const user = userEvent.setup({ delay: 0 });
    await show(ordinary());
    await user.press(row('u1'));
    expect(detailsOf('u1')).toBeOnTheScreen();

    await again(ordinary());
    expect(detailsOf('u1')).toBeOnTheScreen();
    expect(within(detailsOf('u1')!).getByRole('button', { name: 'Edit' })).toBeOnTheScreen();
    expect(within(detailsOf('u1')!).getByRole('button', { name: 'Remove' })).toBeOnTheScreen();
    expect(detailsOf('u2')).not.toBeOnTheScreen();
  });

  it('stays open, showing the new quantity, after the line is edited', async () => {
    const user = userEvent.setup({ delay: 0 });
    await show(ordinary());
    await user.press(row('u1'));

    await again([reviewLine(1, { grn: 'A101', received: 100, quantity: 9 }) as DispatchItemData, ordinary()[1]]);
    expect(within(detailsOf('u1')!).getByText('9 bags')).toBeOnTheScreen();
  });

  it('leaves no empty open panel when the open line is removed meanwhile', async () => {
    const user = userEvent.setup({ delay: 0 });
    await show(ordinary());
    await user.press(row('u1'));

    await again([ordinary()[1]]);
    expect(detailsOf('u1')).not.toBeOnTheScreen();
    expect(detailsOf('u2')).not.toBeOnTheScreen();
    expect(screen.queryAllByTestId(/^dispatch-items-details-/, hidden)).toHaveLength(0);
  });
});
