/**
 * WH-161 (design 10.3): a GRN not sent yet has no number, and the hero header says "Number when sent". With a number
 * it does not; the number itself is in the title on the page's card top (WH-471, GrnDetailsNewGrnTitle).
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { GRNHeroHeader } from '../GRNHeroHeader';
import { setLanguage } from '@/i18n/language';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
// A normal font scale (the jest default is the compact 2).
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 411, height: 891, scale: 2.6, fontScale: 1 }),
}));

afterEach(() => setLanguage('en'));

const hero = (grNo: string) => (
  <GRNHeroHeader gr_no={grNo} total_qty={10} total_stock={10} total_dispatched={0} />
);

describe('GRN hero header number', () => {
  it('shows "Number when sent" when the number is empty', async () => {
    await render(hero(''));

    expect(screen.getByText('Number when sent')).toBeOnTheScreen();
  });

  it('shows "Number when sent" when the number is only spaces', async () => {
    await render(hero('   '));

    expect(screen.getByText('Number when sent')).toBeOnTheScreen();
  });

  // An unsent GRN can reach the header with no number at all (null or undefined, not ''): it must not crash.
  it('shows "Number when sent" when the number is null', async () => {
    await render(hero(null as unknown as string));

    expect(screen.getByText('Number when sent')).toBeOnTheScreen();
  });

  it('shows "Number when sent" when the number is undefined', async () => {
    await render(hero(undefined as unknown as string));

    expect(screen.getByText('Number when sent')).toBeOnTheScreen();
  });

  it('speaks the pending number', async () => {
    await render(hero(''));

    expect(screen.getByLabelText('number when sent')).toHaveTextContent('Number when sent');
  });

  it('shows and speaks no pending text when there is a number', async () => {
    await render(hero('A0010'));

    expect(screen.getByLabelText('10 in stock of 10 received, 0 dispatched, 100% in stock')).toBeOnTheScreen();
    expect(screen.queryByText('Number when sent')).not.toBeOnTheScreen();
    expect(screen.queryByLabelText(/number when sent/i)).not.toBeOnTheScreen();
    // The summary does not repeat the number the title shows.
    expect(screen.queryByText(/A0010/)).not.toBeOnTheScreen();
  });

  it('shows the pending text in Gujarati', async () => {
    setLanguage('gu');
    await render(hero(''));

    expect(screen.getByText('મોકલતી વખતે નંબર')).toBeOnTheScreen();
  });
});
