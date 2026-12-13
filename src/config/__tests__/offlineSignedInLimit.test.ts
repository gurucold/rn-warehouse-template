/**
 * WH-576 slice 4 (contract section 1 "7 days", section 3; card point 3; cases A5a to A5c): the phone opens signed in with no
 * connection for 7 days since the server last confirmed the person, on the wall clock. `isOfflineLimitPassed` is unchanged;
 * only the constant is renamed and set to 7 days. No stored time, an unreadable time, or a clock more than 5 minutes behind
 * the latest time the phone has shown still count as passed (WH-349's handling, kept).
 *
 * WH-543's kept records have their own 30 days on their own constant; nothing here reads it.
 */
import { CLOCK_SET_BACK_TOLERANCE_MS, isOfflineLimitPassed, OFFLINE_SIGNED_IN_LIMIT_MS } from '@/config/offlineLimit';

const DAY = 24 * 60 * 60 * 1000;
const CONFIRMED = new Date('2026-12-01T06:00:00.000Z').getTime();
const kept = { cachedAt: CONFIRMED, confirmedAt: CONFIRMED, seenAt: CONFIRMED };

describe('the 7 days signed in with no connection', () => {
  it('A5: the limit is 7 days', () => {
    expect(OFFLINE_SIGNED_IN_LIMIT_MS).toBe(7 * DAY);
  });

  it('A5a: 6 days after the confirmation it has not passed', () => {
    expect(isOfflineLimitPassed(kept, CONFIRMED + 6 * DAY)).toBe(false);
  });

  it('A5c: 7 days less 1 ms it has not passed', () => {
    expect(isOfflineLimitPassed(kept, CONFIRMED + 7 * DAY - 1)).toBe(false);
  });

  it('A5b: exactly 7 days, and 8 days, it has passed', () => {
    expect(isOfflineLimitPassed(kept, CONFIRMED + 7 * DAY)).toBe(true);
    expect(isOfflineLimitPassed(kept, CONFIRMED + 8 * DAY)).toBe(true);
  });

  it('A5: a copy kept before `confirmedAt` existed counts from `cachedAt`, by the same 7 days', () => {
    expect(isOfflineLimitPassed({ cachedAt: CONFIRMED }, CONFIRMED + 7 * DAY - 1)).toBe(false);
    expect(isOfflineLimitPassed({ cachedAt: CONFIRMED }, CONFIRMED + 7 * DAY)).toBe(true);
  });

  it('A5: opening offline on day 6 does not move the limit: day 7 from the confirmation has passed', () => {
    expect(isOfflineLimitPassed({ ...kept, seenAt: CONFIRMED + 6 * DAY }, CONFIRMED + 7 * DAY)).toBe(true);
  });
});

describe('a phone that cannot tell the time (WH-349, kept)', () => {
  it('no stored time, or an unreadable one, counts as passed', () => {
    expect(isOfflineLimitPassed({}, CONFIRMED + DAY)).toBe(true);
    expect(isOfflineLimitPassed({ confirmedAt: 'yesterday' as never }, CONFIRMED + DAY)).toBe(true);
    expect(isOfflineLimitPassed({ confirmedAt: CONFIRMED, seenAt: Number.NaN }, CONFIRMED + DAY)).toBe(true);
  });

  it('a clock set back more than 5 minutes behind the latest time shown counts as passed; 5 minutes or less does not', () => {
    const seen = { ...kept, seenAt: CONFIRMED + 2 * DAY };
    expect(isOfflineLimitPassed(seen, CONFIRMED + 2 * DAY - CLOCK_SET_BACK_TOLERANCE_MS - 1)).toBe(true);
    expect(isOfflineLimitPassed(seen, CONFIRMED + 2 * DAY - CLOCK_SET_BACK_TOLERANCE_MS)).toBe(false);
  });
});
