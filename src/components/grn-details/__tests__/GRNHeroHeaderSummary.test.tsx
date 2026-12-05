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

describe('GRN summary figures', () => {
  it('writes each figure with the unit when the lots share one: "400 bags"', async () => {
    await render(hero(400, 300, 100, 'bag'));
    expect(screen.getByLabelText('Received, 400 bags')).toBeOnTheScreen();
    expect(screen.getByLabelText('In stock, 300 bags')).toBeOnTheScreen();
    expect(screen.getByLabelText('Dispatched, 100 bags')).toBeOnTheScreen();
  });

  it('writes a word of the facility\'s own as typed, and a Box lot in boxes', async () => {
    await render(hero(400, 300, 100, 'Katta'));
    expect(screen.getByLabelText('Received, 400 Katta')).toBeOnTheScreen();
    await screen.unmount();
    await render(hero(40, 30, 10, 'box'));
    expect(screen.getByLabelText('Received, 40 boxes')).toBeOnTheScreen();
  });

  it('writes the bare figures when the lots are counted in different things, or in none', async () => {
    await render(hero(400, 300, 100, MIXED_PACKAGING));
    expect(screen.getByLabelText('Received: 400')).toBeOnTheScreen();
    expect(screen.getByLabelText('In stock: 300')).toBeOnTheScreen();
    await screen.unmount();
    await render(hero(400, 300, 100));
    expect(screen.getByLabelText('Dispatched: 100')).toBeOnTheScreen();
  });
});

describe('GRN summary shares', () => {
  it('writes 1% and 99% for 1 of 200 in stock, never 101%, with the counts exact', async () => {
    await render(hero(200, 1, 199, 'bag'));
    expect(screen.getByText('In stock 1%')).toBeOnTheScreen();
    expect(screen.getByText('Dispatched 99%')).toBeOnTheScreen();
    expect(screen.getByLabelText('1% in stock, 99% dispatched')).toBeOnTheScreen();
    expect(screen.getByLabelText('In stock, 1 bag')).toBeOnTheScreen();
    expect(screen.getByLabelText('Dispatched, 199 bags')).toBeOnTheScreen();
  });

  it('writes "<1%" with 99% for a share that rounds to 0, and says "less than 1 percent" aloud', async () => {
    await render(hero(300, 1, 299, 'bag'));
    expect(screen.getByText('In stock <1%')).toBeOnTheScreen();
    expect(screen.getByText('Dispatched 99%')).toBeOnTheScreen();
    expect(screen.getByLabelText('less than 1 percent in stock, 99% dispatched')).toBeOnTheScreen();
  });

  it('writes the shares in Gujarati digits', async () => {
    setLanguage('gu');
    await render(hero(300, 1, 299, 'bag'));
    expect(screen.getByText(/<૧%/)).toBeOnTheScreen();
    expect(screen.getByText(/૯૯%/)).toBeOnTheScreen();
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
