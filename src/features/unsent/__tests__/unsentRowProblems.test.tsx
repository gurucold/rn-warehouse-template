/**
 * WH-506 (Design ruling): a row's failure reason and its "photo missing" line carry the alert icon and a colour by tag:
 * `status.critical.text` for a row that is waiting (Waiting, Sending, Held, Not passed on), `status.negative.text` for every
 * other row. The spoken label of the row names a missing photo, in English and in Gujarati.
 *
 * Real: `UnsentRow`, the theme tokens, i18n. Faked: the icon font (a host `Icon` that keeps its props) and the theme state.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { setLanguage } from '@/i18n';
import { UnsentRow } from '@/features/unsent/UnsentRow';
import type { UnsentListRow } from '@/features/unsent/unsentList';
import { getTokens } from '@/theme/tokens';

const mockState = { theme: { preference: 'light', brand: 'orange' } };
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => {
  const { View } = require('react-native');
  // Keeps the name, colour and accessibility props the row gives its icon.
  return (props: { name: string }) => <View {...props} testID={`icon-${props.name}`} />;
});
const alertIcons = () => screen.queryAllByTestId('icon-alert-circle', { hidden: true });

const tokens = getTokens('orange', 'light');
const NEGATIVE = tokens.status.negative.text;
const CRITICAL = tokens.status.critical.text;

const row = (overrides: Partial<UnsentListRow> = {}): UnsentListRow => ({
  id: 'r1',
  state: 'held',
  section: 'held',
  title: 'GRN for Asha Fictional Traders',
  customer: null,
  recordedAt: new Date('2026-12-05T08:30:00+05:30').getTime(),
  sentNumber: null,
  photoMissing: false,
  tag: 'held',
  form: null,
  reason: 'Refused: Deleted',
  target: {},
  ...overrides,
});
const show = (r: UnsentListRow) => render(<UnsentRow row={r} divider={false} onOpen={jest.fn()} onDelete={jest.fn()} />);

afterEach(async () => {
  await setLanguage('en');
});

describe('the reason line', () => {
  it.each([['waiting'], ['sending'], ['held'], ['notPassedOn']] as const)('a row tagged %s uses the waiting colour', async tag => {
    await show(row({ tag }));
    expect(screen.getByTestId('unsent-row-reason-r1')).toHaveStyle({ color: CRITICAL });
  });

  it.each([['saved'], ['sent'], ['rejected'], ['accepted']] as const)('a row tagged %s uses the failed colour', async tag => {
    await show(row({ tag }));
    expect(screen.getByTestId('unsent-row-reason-r1')).toHaveStyle({ color: NEGATIVE });
  });

  it('the two colours differ, so the tag decides something', () => {
    expect(NEGATIVE).not.toBe(CRITICAL);
  });

  it('has the alert icon in the same colour, hidden from the screen reader', async () => {
    await show(row({ tag: 'rejected' }));
    const icons = alertIcons();
    expect(icons).toHaveLength(1);
    expect(icons[0].props.color).toBe(NEGATIVE);
    expect(icons[0].props.importantForAccessibility).toBe('no');
  });

  it('has no alert icon when the row has no reason', async () => {
    await show(row({ reason: null }));
    expect(alertIcons()).toHaveLength(0);
  });
});

describe('the photo-missing line', () => {
  it('reads its words with the alert icon and the failed colour on a sent row', async () => {
    await show(row({ tag: 'sent', section: 'sent', reason: null, photoMissing: true }));
    const line = screen.getByTestId('unsent-row-photo-missing-r1');
    expect(line).toHaveTextContent('A photo file is missing on this phone; the GRN was sent without it.');
    expect(line).toHaveStyle({ color: NEGATIVE });
    expect(alertIcons()).toHaveLength(1);
  });

  it('a held row with a reason and a missing photo shows both lines with the waiting colour', async () => {
    await show(row({ photoMissing: true }));
    expect(screen.getByTestId('unsent-row-reason-r1')).toHaveStyle({ color: CRITICAL });
    expect(screen.getByTestId('unsent-row-photo-missing-r1')).toHaveStyle({ color: CRITICAL });
    expect(alertIcons()).toHaveLength(2);
  });
});

describe('the spoken label of the row', () => {
  it('ends with the missing photo after the reason', async () => {
    await show(row({ photoMissing: true, target: { grnId: 'g-1' } }));
    expect(screen.getByTestId('unsent-row-r1').props.accessibilityLabel).toMatch(
      /Refused: Deleted, A photo file is missing on this phone; the GRN was sent without it\.$/
    );
  });

  it('does not mention a photo when none is missing', async () => {
    await show(row({ target: { grnId: 'g-1' } }));
    expect(screen.getByTestId('unsent-row-r1').props.accessibilityLabel).not.toMatch(/photo/i);
  });

  it('says it in Gujarati', async () => {
    await setLanguage('gu');
    await show(row({ photoMissing: true, reason: null, tag: 'sent', section: 'sent' }));
    expect(screen.getByTestId('unsent-row-r1').props.accessibilityLabel).toContain('આ ફોનમાં એક ફોટો ફાઇલ નથી; આવક પાવતી તેના વગર મોકલાઈ.');
  });
});
