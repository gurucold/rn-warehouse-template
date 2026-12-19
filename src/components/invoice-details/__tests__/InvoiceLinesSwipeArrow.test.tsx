/**
 * WH-627: an opened lot's line table (Invoice details, Line items) that is wider than its space shows the sideways
 * arrow on its last line row, in place of the grey ▸. The real tab, table, arrow and Reanimated run; the viewport is
 * laid out by its layout event and the table is moved by its real pan gesture.
 */
import React from 'react';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { GestureHandlerRootView, Gesture, State } from 'react-native-gesture-handler';
import { fireGestureHandler } from 'react-native-gesture-handler/jest-utils';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { setLanguage } from '@/i18n';
import { resetScreenReaderKnown } from '@/hooks/useScreenReader';
import { iconSize, space } from '@/theme/tokens';
import { InvoiceLineItemsTab, type InvoiceLineItem } from '../InvoiceLineItemsTab';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppStore: () => ({ getState: () => ({ invoiceForm: { items: [], editedItems: {}, bulkPricing: {}, header: {} } }), subscribe: () => () => undefined, dispatch: jest.fn() }),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
let mockReduceMotion = false;
jest.mock('react-native-reanimated', () => {
  const actual = jest.requireActual('react-native-reanimated');
  return new Proxy(actual, {
    get: (target, key) => (key === 'useReducedMotion' ? () => mockReduceMotion : target[key as keyof typeof target]),
  });
});
let mockWidth = 360;
let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 780, scale: 3, fontScale: mockFontScale }),
}));

const line = (n: number, lot = 'cumin'): InvoiceLineItem => ({
  id: `${lot}-${n}`,
  item_name: lot === 'cumin' ? 'Cumin Seed' : 'Black Pepper',
  charge: 9,
  charge_per_unit: 9,
  labour_rate: 3,
  tax: 5,
  grn_id: 'grn-1',
  gr_no: 'BIG001',
  grn_item_id: `lot-${lot}`,
  package_mark: 'CS/1',
  weight: 50,
  dispatch_id: `d-${lot}-${n}`,
  dispatch_no: `BDG${n}`,
  dispatch_date: '2026-05-10',
  dispatch_qty: 10,
  no_of_days: 35,
  duration: '1.5',
  server_tax_amount: 8.25,
  server_total_amount: 173.25,
});
const lines = (count: number, lot = 'cumin') => Array.from({ length: count }, (_, n) => line(n + 1, lot));

let pans: ReturnType<typeof Gesture.Pan>[] = [];
beforeEach(() => {
  jest.useFakeTimers();
  resetScreenReaderKnown();
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
  pans = [];
  const makePan = Gesture.Pan.bind(Gesture);
  jest.spyOn(Gesture, 'Pan').mockImplementation(() => {
    const pan = makePan();
    pans.push(pan);
    return pan;
  });
});
afterEach(() => {
  mockWidth = 360;
  mockFontScale = 1;
  mockReduceMotion = false;
  setLanguage('en');
  resetScreenReaderKnown();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

type Host = ReturnType<typeof screen.getByTestId>;
const draw = (items: InvoiceLineItem[]) => render(<GestureHandlerRootView><InvoiceLineItemsTab items={items} /></GestureHandlerRootView>);
const byTestId = (id: string) => screen.getByTestId(id, { includeHiddenElements: true });
const arrowsIn = (node: Host) => node.queryAll((n) => n.props.name === 'chevron-right');
const arrows = () => arrowsIn(screen.container as unknown as Host);
const body = (lot = 'cumin') => byTestId(`invoice-lines-lot-${lot}`);
const tick = async (ms = 2000) => {
  for (let passed = 0; passed < ms; passed += 100) await act(async () => { jest.advanceTimersByTime(100); });
};
/** The width the visible part of a lot's rows is laid out at. */
const layout = async (width: number, lot = 'cumin') => {
  for (const view of body(lot).queryAll((n) => typeof n.props.onLayout === 'function')) {
    await fireEvent(view, 'layout', { nativeEvent: { layout: { width } } });
  }
  await tick();
};
/** Swipes the table of the lot that was opened `nth` (each has a heading pan and then a rows pan). */
const swipe = async (translationX: number, nth = 0) => {
  await act(async () => {
    fireGestureHandler(pans[nth * 2 + 1]!, [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationX: 0, velocityX: 0 },
      { state: State.ACTIVE, translationX, velocityX: 0 },
      { state: State.END, translationX, velocityX: 0 },
    ]);
  });
  await tick();
};
/** What the arrow's animated style holds now. */
const arrowStyle = (node: Host = arrows()[0]!) => {
  const { opacity, transform } = (node.parent!.props as { jestAnimatedStyle: { value: { opacity: number | { toValue: number }; transform: { translateX: number }[] } } }).jestAnimatedStyle.value;
  return { opacity: typeof opacity === 'number' ? opacity : opacity.toValue, x: transform[0]!.translateX };
};
/** The widths of the fades at the right edge of a lot's rows. */
const rightFadeWidths = (lot = 'cumin') =>
  body(lot)
    .queryAll((n) => n.props.pointerEvents === 'none')
    .map((n) => StyleSheet.flatten(n.props.style) as { right?: number; width?: number })
    .filter((style) => style?.right === 0 && style.width !== undefined)
    .map((style) => style.width!);
/** The box that places the arrow over the rows: the nearest ancestor with a height. */
const arrowBox = (node: Host) => {
  for (let at = node.parent; at; at = at.parent) {
    const style = StyleSheet.flatten(at.props.style) as { height?: number; bottom?: number; position?: string } | undefined;
    if (style?.height !== undefined && style.position === 'absolute') return style;
  }
  return undefined;
};
const rowHeight = (id: string) => (StyleSheet.flatten(byTestId(id).props.style) as { height: number }).height;
const hasGlyph = (glyph: string) => screen.queryAllByText(glyph, { includeHiddenElements: true }).length;

describe('the sideways arrow on an opened invoice lot (WH-627)', () => {
  it('stands once, on the last line row, hidden from screen readers and touches, with no grey ▸', async () => {
    await draw(lines(3));
    await layout(200);

    expect(arrows()).toHaveLength(1);
    expect(arrowsIn(body())).toHaveLength(1);
    expect(arrowBox(arrows()[0]!)).toMatchObject({ bottom: 0, height: rowHeight('invoice-line-cumin-3') });
    expect(arrowStyle().opacity).toBe(1);
    const above: { pointerEvents?: string; importantForAccessibility?: string }[] = [];
    for (let at = arrows()[0]!.parent; at; at = at.parent) above.push(at.props);
    expect(above.map((p) => p.pointerEvents)).toContain('none');
    expect(above.map((p) => p.importantForAccessibility)).toContain('no-hide-descendants');
    expect(hasGlyph('▸')).toBe(0);
    expect(hasGlyph('◂')).toBe(1);
    expect(rightFadeWidths()).toHaveLength(1);
    expect(rightFadeWidths()[0]).toBeGreaterThanOrEqual(space.sm + iconSize.md);
  });

  it('stands on the only line of a one-line lot', async () => {
    await draw(lines(1));
    await layout(200);

    expect(arrows()).toHaveLength(1);
    expect(arrowBox(arrows()[0]!)).toMatchObject({ bottom: 0, height: rowHeight('invoice-line-cumin-1') });
    expect(hasGlyph('▸')).toBe(0);
  });

  it('goes at the right end of the table and comes back when the table is swiped left again', async () => {
    await draw(lines(2));
    await layout(200);
    expect(arrowStyle().opacity).toBe(1);

    await swipe(-5000);
    expect(arrowStyle().opacity).toBe(0);

    await swipe(100);
    expect(arrowStyle().opacity).toBe(1);
    expect(hasGlyph('▸')).toBe(0);
  });

  it('is absent when every column fits', async () => {
    mockWidth = 2400;
    await draw(lines(2));
    await layout(2300);

    expect(byTestId('invoice-line-cumin-2')).toBeTruthy();
    expect(arrows()).toHaveLength(0);
    // The rows' fade keeps its usual width.
    expect(rightFadeWidths()).toEqual([20]);
    expect(hasGlyph('▸')).toBe(0);
  });

  it('waits for the last line of a long lot, not the last row drawn so far', async () => {
    await draw(lines(130));
    expect(screen.queryAllByTestId(/^invoice-line-cumin-\d+$/, { includeHiddenElements: true })).toHaveLength(40);
    expect(arrows()).toHaveLength(0);

    await tick(1000);
    expect(screen.queryAllByTestId(/^invoice-line-cumin-\d+$/, { includeHiddenElements: true })).toHaveLength(130);
    expect(arrows()).toHaveLength(1);
    expect(arrowBox(arrows()[0]!)).toMatchObject({ bottom: 0 });
  });

  it('gives each of two open lots its own arrow, and only the swiped one loses it', async () => {
    await draw([...lines(2), ...lines(2, 'pepper')]);
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.press(byTestId('invoice-group-row-lot-cumin'));
    await user.press(byTestId('invoice-group-row-lot-pepper'));
    await layout(200, 'cumin');
    await layout(200, 'pepper');

    expect(arrowsIn(body('cumin'))).toHaveLength(1);
    expect(arrowsIn(body('pepper'))).toHaveLength(1);
    await swipe(-5000, 0);
    expect(arrowStyle(arrowsIn(body('cumin'))[0]!).opacity).toBe(0);
    expect(arrowStyle(arrowsIn(body('pepper'))[0]!).opacity).toBe(1);
  });

  it('nudges until the first swipe', async () => {
    await draw(lines(2));
    await layout(200);
    // The nudge is under way: the timers above stopped part-way through it.
    const seen = [arrowStyle().x];
    await tick(300);
    seen.push(arrowStyle().x);
    expect(seen.some((x) => x > 0)).toBe(true);

    await swipe(-40);
    expect(arrowStyle().x).toBe(0);
  });

  it('stands still under Reduce Motion', async () => {
    mockReduceMotion = true;
    await draw(lines(2));
    await layout(200);
    const seen: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      await tick(100);
      seen.push(arrowStyle().x);
    }
    expect(seen).toEqual(seen.map(() => 0));
    expect(arrowStyle().opacity).toBe(1);
  });

  it('is there in Gujarati at large text, still with no grey ▸', async () => {
    setLanguage('gu');
    mockFontScale = 2;
    await draw(lines(2));
    await layout(200);

    expect(arrows()).toHaveLength(1);
    expect(arrowStyle().opacity).toBe(1);
    expect(hasGlyph('▸')).toBe(0);
  });
});
