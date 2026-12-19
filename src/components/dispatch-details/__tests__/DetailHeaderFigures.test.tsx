/**
 * Summaries of the Dispatch, GRN and Invoice pages (style guide §14.2): a GRN figure wraps as words, an invoice
 * amount is never cut or shrunk (WH-472), the dispatch summary has no figures, only its tags (WH-622), and the three
 * pages do not add a second bottom inset: the root stack already pads the Android navigation bar. The number, date and
 * customer are on the page's card top, not in these summaries (WH-471).
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { InvoiceHeroHeader } from '../../invoice-details/InvoiceHeroHeader';
import { GRNHeroHeader } from '../../grn-details/GRNHeroHeader';
import { DispatchHeroHeader } from '../DispatchHeroHeader';
import { space } from '@/theme/tokens';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
// A test sets the system font scale here; left unset, the window is the one jest gives (font scale 2).
let mockFontScale: number | undefined;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const actual = jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions');
  return {
    __esModule: true,
    default: () =>
      mockFontScale === undefined ? actual.default() : { width: 411, height: 891, scale: 2.6, fontScale: mockFontScale },
  };
});

afterEach(() => {
  mockFontScale = undefined;
});

describe('header figures never split', () => {
  it('invoice total and tax are never cut or shrunk', async () => {
    await render(<InvoiceHeroHeader total_items={3} total_amount={126800932} tax_amount={192123594} />);
    const money = screen.getAllByText(/₹/);
    expect(money).toHaveLength(2);
    expect(money[0]).toHaveTextContent('₹12,68,00,932.00');
    expect(money[1]).toHaveTextContent('₹19,21,23,594.00');
    for (const n of money) {
      // No line limit: a long amount wraps under its label rather than end in "…" or shrink.
      expect(n.props.numberOfLines).toBeUndefined();
      expect(n.props.adjustsFontSizeToFit).toBeUndefined();
    }
  });

  it('GRN figures are never cut or shrunk: the summary line wraps as words (WH-620)', async () => {
    await render(<GRNHeroHeader gr_no="G1" total_qty={823662} total_stock={5} total_dispatched={1} />);
    // The received figure ("(of 8,23,662 bags received)") is in the summary line, which has no line limit and no shrinking.
    const summary = screen.getByText(/^5 in stock \(of 8,23,662 received\)$/);
    expect(summary.props.numberOfLines).toBeUndefined();
    expect(summary.props.adjustsFontSizeToFit).toBeUndefined();
    for (const part of screen.getAllByText(/662|^5$/)) {
      expect(part.props.numberOfLines).toBeUndefined();
      expect(part.props.adjustsFontSizeToFit).toBeUndefined();
    }
  });

});

describe('dispatch header has no figures (WH-622)', () => {
  const surface = () => StyleSheet.flatten(screen.root!.props.style);
  // Any digit in any text, or in any label a screen reader would say, hidden ones included.
  const noFigures = () => {
    expect(screen.queryByText(/\d|[૦-૯]/, { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(screen.queryByLabelText(/\d|[૦-૯]|item|bag|dispatched/i, { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(screen.queryByText(/item|bag|dispatched/i, { includeHiddenElements: true })).not.toBeOnTheScreen();
  };

  it.each([
    ['complete', 823662, false],
    ['complete and imported', 823662, true],
    ['pending', 0, false],
    ['pending and imported', 0, true],
  ])('%s: no Items or Bags figure, at normal and large text', async (_name, quantity, imported) => {
    for (const scale of [1.3, 2]) {
      mockFontScale = scale;
      const view = await render(<DispatchHeroHeader total_quantity={quantity} imported={imported} />);
      noFigures();
      await view.unmount();
    }
  });

  it('the status tag and the Imported tag show when they apply', async () => {
    const pending = await render(<DispatchHeroHeader total_quantity={0} />);
    expect(screen.getByTestId('dispatch-status-tag')).toHaveTextContent('Pending');
    expect(screen.queryByText('Imported')).not.toBeOnTheScreen();
    await pending.unmount();
    const both = await render(<DispatchHeroHeader total_quantity={0} imported />);
    expect(screen.getByTestId('dispatch-status-tag')).toHaveTextContent('Pending');
    expect(screen.getByTestId('dispatch-imported-tag')).toHaveTextContent('Imported');
    await both.unmount();
    await render(<DispatchHeroHeader total_quantity={5} imported />);
    expect(screen.queryByTestId('dispatch-status-tag')).not.toBeOnTheScreen();
    expect(screen.getByTestId('dispatch-imported-tag')).toHaveTextContent('Imported');
  });

  it('complete and not imported: an empty body with no top padding, only a bottom space.sm', async () => {
    for (const scale of [1, 2]) {
      mockFontScale = scale;
      const view = await render(<DispatchHeroHeader total_quantity={5} />);
      expect(screen.root!.children).toHaveLength(0);
      expect(surface()).toMatchObject({ paddingTop: 0, paddingBottom: space.sm });
      await view.unmount();
    }
  });

  it('with a tag: the usual padding (tighter from large text), and a gap only between two tags', async () => {
    const gap = () => StyleSheet.flatten(screen.getByTestId('dispatch-status-tag').props.style).marginBottom;
    mockFontScale = 1;
    const alone = await render(<DispatchHeroHeader total_quantity={0} />);
    expect(surface()).toMatchObject({ paddingTop: space.md, paddingBottom: space.lg });
    expect(gap()).toBeUndefined();
    await alone.unmount();
    const both = await render(<DispatchHeroHeader total_quantity={0} imported />);
    expect(gap()).toBe(space.sm);
    await both.unmount();
    const onlyImported = await render(<DispatchHeroHeader total_quantity={5} imported />);
    expect(surface()).toMatchObject({ paddingTop: space.md, paddingBottom: space.lg });
    await onlyImported.unmount();
    mockFontScale = 2;
    await render(<DispatchHeroHeader total_quantity={0} />);
    expect(surface()).toMatchObject({ paddingTop: space.sm, paddingBottom: space.sm });
  });
});

describe('no doubled bottom inset', () => {
  const root = path.resolve(__dirname, '../../../..');
  const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

  it('the root stack pads the Android bottom inset', () => {
    expect(read('app/_layout.tsx')).toMatch(/paddingBottom: androidBottomPadding/);
  });

  it.each(['dispatch', 'grn', 'invoice'])('%s page pads the bottom on iOS only', page => {
    const src = read(`app/${page}-details/[id].tsx`);
    expect(src).not.toMatch(/paddingBottom:\s*insets\.bottom/);
    // Only iOS adds the inset itself; Android gets it from the root stack.
    expect(src).toMatch(/paddingBottom: Platform\.OS === 'ios' \? insets\.bottom : 0/);
  });
});

describe('large text', () => {
  it('header spacing tightens from font scale 1.5', async () => {
    const heights: Record<string, number> = {};
    for (const scale of [1, 2]) {
      mockFontScale = scale;
      const view = await render(<GRNHeroHeader gr_no="G1" total_qty={5} total_stock={5} total_dispatched={0} />);
      // The header's outermost view.
      heights[scale] = StyleSheet.flatten(screen.root!.props.style).paddingTop;
      await view.unmount();
    }
    expect(heights[1]).toBeGreaterThan(heights[2]);
  });
});

describe('header at large text (from font scale 1.5)', () => {
  const invoice = (amount = 12345, tax = 600) => <InvoiceHeroHeader total_items={3} total_amount={amount} tax_amount={tax} />;

  it.each([
    ['invoice', () => invoice(), '₹12,345.00'],
    ['GRN', () => <GRNHeroHeader gr_no="GRN77" total_qty={5} total_stock={5} total_dispatched={0} />, '5'],
  ])('%s: the summary keeps its figures at 1.3 and 2, texts capped', async (_n, make, figure) => {
    mockFontScale = 1.3;
    const normal = await render(make());
    expect(screen.getByText(figure)).toBeOnTheScreen();
    await normal.unmount();
    mockFontScale = 2;
    await render(make());
    expect(screen.getByText(figure)).toBeOnTheScreen();
    // The header's own texts are capped at 1.5 (the shared status tag keeps its own 1.6).
    const capped = screen.getAllByText(/./).filter(n => n.props.maxFontSizeMultiplier === 1.5);
    expect(capped.length).toBeGreaterThanOrEqual(3);
  });

  it('invoice: the total on its own row, items and tax side by side, wrapping only when one does not fit its half', async () => {
    mockFontScale = 2;
    await render(invoice(12345, 600));
    const total = screen.getByLabelText('Total ₹12,345.00');
    const items = screen.getByLabelText('Items, 3');
    const tax = screen.getByLabelText('Tax ₹600.00');
    // Items and Tax share a wrapping row; the total is not in it.
    const pair = items.parent!;
    expect(tax.parent).toBe(pair);
    expect(total.parent).not.toBe(pair);
    expect(pair).toHaveStyle({ flexDirection: 'row', flexWrap: 'wrap' });
    expect(items).toHaveStyle({ minWidth: '50%' });
    expect(tax).toHaveStyle({ minWidth: '50%' });
  });

  it('GRN: stock bar shown at 1.3, hidden at 2.0 while the legend text stays, read as one stop', async () => {
    const grn = <GRNHeroHeader gr_no="G1" total_qty={10} total_stock={6} total_dispatched={4} />;
    // The bar is the one part of the split hidden from the screen reader.
    const bars = () =>
      screen.getByLabelText('6 in stock of 10 received, 4 dispatched, 60% in stock').queryAll(n => n.props.accessibilityElementsHidden === true);
    mockFontScale = 1.3;
    const normal = await render(grn);
    expect(screen.getByLabelText('6 in stock of 10 received, 4 dispatched, 60% in stock')).toHaveProp('accessible', true);
    expect(bars()).toHaveLength(1);
    expect(bars()[0]).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
    await normal.unmount();
    mockFontScale = 2;
    await render(grn);
    expect(bars()).toHaveLength(0);
    expect(screen.getAllByText(/60%/).length).toBeGreaterThan(0);
  });
});
