/**
 * WH-696: a list's day heading writes its date in text.primary and its count in grey (status.neutral), as on Dispatches.
 * It is an option of the shared SectionHeader: every other screen's heading looks as before (title text.secondary,
 * count on brand.fill).
 */
import React from 'react';
import { StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { getTokens } from '@/theme/tokens';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));

const t = getTokens('orange', 'light');
const colorOf = (text: string) => (StyleSheet.flatten(screen.getByText(text).props.style as StyleProp<TextStyle>) as TextStyle).color;
const badgeFill = (count: string) =>
  (StyleSheet.flatten(screen.getByText(count).parent!.props.style as StyleProp<ViewStyle>) as ViewStyle).backgroundColor;

it.each([
  ['an ordinary heading', false, t.text.secondary, t.brand.fill, t.brand.onFill],
  ['a day heading', true, t.text.primary, t.status.neutral.background, t.status.neutral.text],
])('draws %s with its own date, count and count fill colours', async (_name, dayHeading, title, fill, count) => {
  await render(<SectionHeader title="1 Oct 2026" count={2} {...(dayHeading ? { dayHeading } : {})} />);

  expect(colorOf('1 OCT 2026')).toBe(title);
  expect(badgeFill('2')).toBe(fill);
  expect(colorOf('2')).toBe(count);
});
