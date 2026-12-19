/**
 * WH-627: in Step 2, "Show dispatch details" opens a line table. When it is wider than its space the sideways arrow
 * stands on the card's last line row, in place of the grey ▸, and is not drawn while a cell of that row has the focus.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { Gesture, State } from 'react-native-gesture-handler';
import { fireGestureHandler } from 'react-native-gesture-handler/jest-utils';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { iconSize, space } from '@/theme/tokens';
import { makeInvoiceStore, fillNewInvoice, groupLines, invoiceLine, type InvoiceStore } from '@/tests/helpers/invoiceFixtures';
import { ConnectedEditor, inputOf, openAllGroups, type Host } from '@/tests/helpers/invoiceItemsHarness';

let mockStore: InvoiceStore;
let mockWidth = 411;
jest.mock('@/store/hooks', () => require('@/tests/helpers/invoiceFixtures').storeHooks(() => mockStore));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/flashListMock'));
jest.mock('react-native-keyboard-aware-scroll-view', () => ({ listenToKeyboardEvents: () => (component: unknown) => component }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 800, scale: 3, fontScale: 1 }),
}));

let pans: ReturnType<typeof Gesture.Pan>[] = [];
beforeEach(() => {
  jest.useFakeTimers();
  mockWidth = 411;
  pans = [];
  const makePan = Gesture.Pan.bind(Gesture);
  jest.spyOn(Gesture, 'Pan').mockImplementation(() => {
    const pan = makePan();
    pans.push(pan);
    return pan;
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const tick = async (ms = 2000) => {
  for (let passed = 0; passed < ms; passed += 100) await act(async () => { jest.advanceTimersByTime(100); });
};
async function mount(lines = groupLines(3)) {
  mockStore = makeInvoiceStore();
  fillNewInvoice(mockStore, lines);
  await render(<ConnectedEditor />);
  await openAllGroups();
  await tick(100);
}
const row = (tempId: string) => screen.getByTestId(`line-${tempId}`);
const arrowsIn = (node: Host) => node.queryAll((n) => n.props.name === 'chevron-right');
const arrows = () => arrowsIn(screen.root!);
const layout = async (tempId: string, width = 200) => {
  for (const view of row(tempId).queryAll((n) => typeof n.props.onLayout === 'function')) {
    await fireEvent(view, 'layout', { nativeEvent: { layout: { width } } });
  }
  await tick();
};
const swipe = async (translationX: number) => {
  await act(async () => {
    fireGestureHandler(pans[pans.length - 1]!, [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationX: 0, velocityX: 0 },
      { state: State.ACTIVE, translationX, velocityX: 0 },
      { state: State.END, translationX, velocityX: 0 },
    ]);
  });
  await tick();
};
const arrowStyle = () => {
  const { opacity, transform } = (arrows()[0]!.parent!.props as { jestAnimatedStyle: { value: { opacity: number | { toValue: number }; transform: { translateX: number }[] } } }).jestAnimatedStyle.value;
  return { opacity: typeof opacity === 'number' ? opacity : opacity.toValue, x: transform[0]!.translateX };
};
/** The usual width of an edge fade: a row without the arrow keeps it. */
const NARROW = 20;
/** The widths of the fades at the right edge of a row. */
const rightFadeWidths = (tempId: string) =>
  row(tempId)
    .queryAll((n) => n.props.pointerEvents === 'none')
    .map((n) => StyleSheet.flatten(n.props.style) as { right?: number; width?: number })
    .filter((style) => style?.right === 0 && style.width !== undefined)
    .map((style) => style.width!);
const hasGlyph = (glyph: string) => screen.queryAllByText(glyph, { includeHiddenElements: true }).length > 0;
const focus = (id: string) => fireEvent(inputOf(id), 'focus', {});
const blur = (id: string) => fireEvent(inputOf(id), 'blur', {});

describe('the sideways arrow on the Step 2 line table (WH-627)', () => {
  it('stands on the last line row only, ignores touches, and there is no grey ▸ in the table', async () => {
    await mount();

    expect(arrows()).toHaveLength(1);
    expect(arrowsIn(row('edit_2_0'))).toHaveLength(1);
    const above: unknown[] = [];
    for (let at = arrows()[0]!.parent; at; at = at.parent) above.push(at.props.pointerEvents);
    expect(above).toContain('none');
    expect(hasGlyph('▸')).toBe(false);
    expect(hasGlyph('◂')).toBe(true);
    expect(rightFadeWidths('edit_2_0')).toHaveLength(1);
    expect(rightFadeWidths('edit_2_0')[0]).toBeGreaterThanOrEqual(space.sm + iconSize.md);
    expect(rightFadeWidths('edit_0_0')).toEqual([NARROW]);
  });

  it('stands on the only line of a one-line card', async () => {
    await mount(groupLines(1));

    expect(arrows()).toHaveLength(1);
    expect(arrowsIn(row('edit_0_0'))).toHaveLength(1);
    expect(hasGlyph('▸')).toBe(false);
  });

  it('gives each of two open cards its own arrow on its last line', async () => {
    await mount([...groupLines(2), ...[2, 3].map((n) => invoiceLine({ package_mark: 'M2' }, n))]);

    expect(arrows()).toHaveLength(2);
    expect(arrowsIn(row('edit_1_0'))).toHaveLength(1);
    expect(arrowsIn(row('edit_3_0'))).toHaveLength(1);
  });

  it('goes at the right end of the table and comes back when the table is swiped left again', async () => {
    await mount();
    await layout('edit_2_0');
    expect(arrowStyle().opacity).toBe(1);

    await swipe(-5000);
    expect(arrowStyle().opacity).toBe(0);

    await swipe(100);
    expect(arrowStyle().opacity).toBe(1);
  });

  it('is absent when every column fits', async () => {
    mockWidth = 2400;
    await mount();

    expect(row('edit_2_0')).toBeOnTheScreen();
    expect(arrows()).toHaveLength(0);
    expect(rightFadeWidths('edit_2_0')).toEqual([NARROW]);
    expect(hasGlyph('▸')).toBe(false);
  });

  it('is not drawn while a cell of its row has the focus, and returns when the cell is left', async () => {
    await mount();

    for (const field of ['charge', 'labour_rate']) {
      await focus(`cell|edit_2_0|${field}`);
      expect(arrows()).toHaveLength(0);
      expect(rightFadeWidths('edit_2_0')).toEqual([NARROW]);
      expect(hasGlyph('▸')).toBe(false);
      await blur(`cell|edit_2_0|${field}`);
      expect(arrows()).toHaveLength(1);
    }
  });

  it('stays away when the focus moves from one cell of the row to the other', async () => {
    await mount();

    await focus('cell|edit_2_0|charge');
    await focus('cell|edit_2_0|labour_rate');
    await blur('cell|edit_2_0|charge');

    expect(arrows()).toHaveLength(0);
  });

  it('stays on the last row while a cell of another row has the focus', async () => {
    await mount();

    await focus('cell|edit_0_0|charge');

    expect(arrowsIn(row('edit_2_0'))).toHaveLength(1);
  });

  it('nudges when drawn again on a table that has not been moved, and not on one already swiped', async () => {
    await mount();
    // Wide enough that focusing the Charge cell does not have to move the table to show it.
    await layout('edit_2_0', 400);
    const redraw = async () => {
      await focus('cell|edit_2_0|charge');
      // Any move of the table to show the cell is over before the arrow is drawn again.
      await tick(1000);
      await blur('cell|edit_2_0|charge');
      const seen: number[] = [];
      for (let i = 0; i < 10; i += 1) {
        await tick(100);
        seen.push(arrowStyle().x);
      }
      return seen;
    };

    expect((await redraw()).some((x) => x > 0)).toBe(true);
    await swipe(-40);
    expect((await redraw()).filter((x) => x !== 0)).toEqual([]);
  });
});
