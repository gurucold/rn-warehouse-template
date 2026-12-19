/**
 * WH-489: the GRN summary's figures carry the lots' unit, the shares never read 101% or a false 0%, and an empty stock
 * dot is dim. The counts are shown exactly; only the percentages are written rounded.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { GRNHeroHeader } from '../GRNHeroHeader';
import { setLanguage } from '@/i18n/language';
import { MIXED_PACKAGING } from '@/utils/packagingWord';
import { getTokens, space } from '@/theme/tokens';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 411, height: 891, scale: 2.6, fontScale: 1 }),
}));

afterEach(() => setLanguage('en'));

const hero = (qty: number, stock: number, dispatched: number, packaging?: string) => (
  <GRNHeroHeader gr_no="A0301" total_qty={qty} total_stock={stock} total_dispatched={dispatched} packaging={packaging} />
);

type Json = { type: string; props: Record<string, unknown>; children: Array<Json | string> | null };
const walk = (n: Json): Json[] => [n, ...(n.children ?? []).flatMap(c => (typeof c === 'string' ? [] : walk(c)))];
/** The two round marks before the legend words, in order drawn: in stock, then dispatched. */
const legendDots = () => {
  const tree = screen.toJSON() as unknown as Json | Json[];
  return ([] as Json[]).concat(tree).flatMap(walk)
    .map(n => StyleSheet.flatten(n.props.style as never) as Record<string, unknown> | undefined)
    .filter((style): style is Record<string, unknown> => !!style && style.width === space.sm && style.height === space.sm);
};

/** The bar is hidden from screen readers; it is drawn only when something was received (and not at the compact text scale). */
const barsDrawn = () => {
  const tree = screen.toJSON() as unknown as Json | Json[];
  return ([] as Json[]).concat(tree).flatMap(walk).filter(n => n.props.importantForAccessibility === 'no-hide-descendants').length;
};
const spoken = (stock: string, received: string, dispatched: string, share?: string) =>
  `${stock} in stock of ${received} received, ${dispatched} dispatched${share ? `, ${share} in stock` : ''}`;

describe('GRN summary line (WH-620)', () => {
  it('writes the in-stock number with "(of N bags received)" when the lots share one unit', async () => {
    await render(hero(359, 249, 110, 'bag'));
    expect(screen.getByText('249 in stock (of 359 bags received)')).toBeOnTheScreen();
  });

  it('writes a word of the facility\'s own as typed, and a Box lot in boxes', async () => {
    await render(hero(400, 300, 100, 'Katta'));
    expect(screen.getByText('300 in stock (of 400 Katta received)')).toBeOnTheScreen();
    await screen.unmount();
    await render(hero(40, 30, 10, 'box'));
    expect(screen.getByText('30 in stock (of 40 boxes received)')).toBeOnTheScreen();
  });

  it('writes the bare received figure when the lots are counted in different things, or in none', async () => {
    await render(hero(400, 300, 100, MIXED_PACKAGING));
    expect(screen.getByText('300 in stock (of 400 received)')).toBeOnTheScreen();
    await screen.unmount();
    await render(hero(400, 300, 100));
    expect(screen.getByText('300 in stock (of 400 received)')).toBeOnTheScreen();
  });

  it('is in Gujarati, with Gujarati digits', async () => {
    setLanguage('gu');
    await render(hero(359, 249, 110, 'bag'));
    expect(screen.getByText('૨૪૯ સ્ટોકમાં (આવક ૩૫૯ નંગ)')).toBeOnTheScreen();
  });
});

describe('GRN summary line under the bar (WH-620)', () => {
  it('shows In stock with its percentage on the left and Dispatched with its number on the right, and keeps the bar', async () => {
    await render(hero(359, 249, 110, 'bag'));
    expect(screen.getByText('In stock 69%')).toBeOnTheScreen();
    expect(screen.getByText('Dispatched 110')).toBeOnTheScreen();
    expect(screen.queryByText(/Dispatched \d+%/)).not.toBeOnTheScreen();
    expect(barsDrawn()).toBe(1);
    // In stock first (left), Dispatched after it (right): the order they are drawn.
    const order = screen.queryAllByText(/^(In stock|Dispatched) /).map(n => String(n.props.children[0]));
    expect(order).toEqual(['In stock', 'Dispatched']);
  });

  it('writes 1% for 1 of 200 in stock, with the dispatched count exact', async () => {
    await render(hero(200, 1, 199, 'bag'));
    expect(screen.getByText('In stock 1%')).toBeOnTheScreen();
    expect(screen.getByText('Dispatched 199')).toBeOnTheScreen();
    expect(screen.getByLabelText(spoken('1', '200 bags', '199', '1%'))).toBeOnTheScreen();
  });

  it('writes "<1%" for a share that rounds to 0, and says "less than 1 percent" aloud', async () => {
    await render(hero(300, 1, 299, 'bag'));
    expect(screen.getByText('In stock <1%')).toBeOnTheScreen();
    expect(screen.getByText('Dispatched 299')).toBeOnTheScreen();
    expect(screen.getByLabelText(spoken('1', '300 bags', '299', 'less than 1 percent'))).toBeOnTheScreen();
  });

  it('writes the percentage and the dispatched number in Gujarati digits', async () => {
    setLanguage('gu');
    await render(hero(300, 1, 299, 'bag'));
    expect(screen.getByText(/<૧%/)).toBeOnTheScreen();
    expect(screen.getByText('જાવક ૨૯૯')).toBeOnTheScreen();
  });

  it('draws no bar and no line under it when nothing was received', async () => {
    await render(hero(0, 0, 0, 'bag'));
    expect(barsDrawn()).toBe(0);
    expect(legendDots()).toHaveLength(0);
    expect(screen.queryByText(/^In stock/)).not.toBeOnTheScreen();
    expect(screen.queryByText(/^Dispatched/)).not.toBeOnTheScreen();
    expect(screen.getByText('0 in stock (of 0 bags received)')).toBeOnTheScreen();
  });
});

describe('GRN summary spoken label (WH-620)', () => {
  it('is one element for the summary line, the bar and the line under it', async () => {
    await render(hero(359, 249, 110, 'bag'));
    const label = spoken('249', '359 bags', '110', '69%');
    expect(screen.getByLabelText(label)).toHaveProp('accessible', true);
    expect(screen.getAllByLabelText(/./)).toHaveLength(1);
    // The old separate stops are gone.
    expect(screen.queryByLabelText(/^Received/)).not.toBeOnTheScreen();
    expect(screen.queryByLabelText(/dispatched$/)).not.toBeOnTheScreen();
  });

  it('leaves out the share when nothing was received', async () => {
    await render(hero(0, 0, 0, 'bag'));
    expect(screen.getByLabelText('0 in stock of 0 bags received, 0 dispatched')).toBeOnTheScreen();
  });

  it('counts with the bare received figure when the lots share no unit', async () => {
    await render(hero(400, 300, 100, MIXED_PACKAGING));
    expect(screen.getByLabelText(spoken('300', '400', '100', '75%'))).toBeOnTheScreen();
  });

  it('is in Gujarati', async () => {
    setLanguage('gu');
    await render(hero(359, 249, 110, 'bag'));
    expect(screen.getByLabelText('૨૪૯ સ્ટોકમાં, આવક ૩૫૯ નંગ, જાવક ૧૧૦, સ્ટોકમાં ૬૯%')).toBeOnTheScreen();
    await screen.unmount();
    await render(hero(0, 0, 0, 'bag'));
    expect(screen.getByLabelText('૦ સ્ટોકમાં, આવક ૦ નંગ, જાવક ૦')).toBeOnTheScreen();
  });
});

describe('GRN summary legend dots', () => {
  const t = getTokens('orange', 'light');

  it('draws the in-stock dot bright while there is stock', async () => {
    await render(hero(100, 40, 60, 'bag'));
    const [stockDot] = legendDots();
    expect(stockDot.backgroundColor).toBe(t.documentTint.grn.accent);
  });

  it('draws the in-stock dot in the dim track colour at 0% in stock', async () => {
    await render(hero(100, 0, 100, 'bag'));
    expect(screen.getByText('In stock 0%')).toBeOnTheScreen();
    const [stockDot] = legendDots();
    expect(stockDot.backgroundColor).toBe(t.documentTint.grn.track);
  });
});
