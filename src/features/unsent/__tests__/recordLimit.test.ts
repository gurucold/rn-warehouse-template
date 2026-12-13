/**
 * WH-576 slice 2 (contract section 1, its last five lines, and section 3): the record limit as a pure rule. Recording stops
 * 2 hours after the last finished sync, counted on the work clock from the synced tick; when the phone cannot tell, the
 * limit counts as reached. No clock and no store are read: every time is an argument.
 */
import { recordLimit } from '@/features/unsent/recordLimit';

const MIN = 60_000;
const HOUR = 60 * MIN;
const LIMIT = 2 * HOUR;
/** 10:00 in India on the phone's wall clock, and an unrelated reading of the work clock at that moment. */
const WALL_AT_SYNC = new Date('2026-12-09T10:00:00+05:30').getTime();
const TICK = 5 * HOUR + 17 * MIN;
const after = (elapsed: number, patch: Partial<Parameters<typeof recordLimit>[0]> = {}) =>
  recordLimit({ syncedTick: TICK, copyReady: true, workNow: TICK + elapsed, wallNow: WALL_AT_SYNC + elapsed, ...patch });

describe('recordLimit: the 2 hours from the synced tick', () => {
  it('A1a: 1 h 59 min after the sync it is open, to record by 12:00 on the wall clock', () => {
    expect(after(119 * MIN)).toEqual({ state: 'open', recordBy: WALL_AT_SYNC + LIMIT });
  });

  it('A1a/A1b: open at 1 h 59 min 59 s, reached at 2 h 00 min 00 s (the comparison is >=)', () => {
    expect(after(LIMIT - 1000)).toEqual({ state: 'open', recordBy: WALL_AT_SYNC + LIMIT });
    expect(after(LIMIT - 1).state).toBe('open');
    expect(after(LIMIT)).toEqual({ state: 'reached' });
  });

  it('A1b: reached a minute past the 2 hours, and a day past them', () => {
    expect(after(LIMIT + MIN)).toEqual({ state: 'reached' });
    expect(after(26 * HOUR)).toEqual({ state: 'reached' });
  });

  it('A3: at the moment of a sync the whole 2 hours are ahead', () => {
    expect(after(0)).toEqual({ state: 'open', recordBy: WALL_AT_SYNC + LIMIT });
  });

  it('A4b: the time to record by is the wall clock now plus what is left on the work clock, whatever the wall clock reads', () => {
    // The wall clock was moved 3 hours on while the app runs (E4): 30 minutes are used, 90 are left from the new time.
    const now = WALL_AT_SYNC + 3 * HOUR + 30 * MIN;
    expect(recordLimit({ syncedTick: TICK, copyReady: true, workNow: TICK + 30 * MIN, wallNow: now })).toEqual({
      state: 'open',
      recordBy: now + 90 * MIN,
    });
  });
});

describe('recordLimit: when the phone cannot tell', () => {
  it('E11: a tick later than the work clock (the ledger was lost or replaced) counts as reached', () => {
    expect(after(-1)).toEqual({ state: 'reached' });
    expect(after(-3 * HOUR)).toEqual({ state: 'reached' });
  });

  it('E7: no tick and a ready copy (an install upgraded with no connection) counts as reached', () => {
    expect(after(0, { syncedTick: null })).toEqual({ state: 'reached' });
  });

  it('E6: no tick and no ready copy is no limit: nothing can be recorded on that phone', () => {
    expect(after(0, { syncedTick: null, copyReady: false })).toEqual({ state: 'none' });
    expect(after(5 * HOUR, { syncedTick: null, copyReady: false })).toEqual({ state: 'none' });
  });

});

describe('recordLimit: a tick of 0 is a tick (Answers to Test\'s questions, 3)', () => {
  it('a sync that ended at work clock 0: open at that moment, to record by 2 hours later', () => {
    expect(recordLimit({ syncedTick: 0, copyReady: true, workNow: 0, wallNow: WALL_AT_SYNC })).toEqual({
      state: 'open',
      recordBy: WALL_AT_SYNC + LIMIT,
    });
  });

  it('from a tick of 0: open at 1 h 59 min 59 s, reached at 2 hours', () => {
    expect(recordLimit({ syncedTick: 0, copyReady: true, workNow: LIMIT - 1000, wallNow: WALL_AT_SYNC + LIMIT - 1000 })).toEqual({
      state: 'open',
      recordBy: WALL_AT_SYNC + LIMIT,
    });
    expect(recordLimit({ syncedTick: 0, copyReady: true, workNow: LIMIT, wallNow: WALL_AT_SYNC + LIMIT })).toEqual({ state: 'reached' });
  });

  it('a tick of 0 with no ready copy is still a tick, not "none"', () => {
    expect(recordLimit({ syncedTick: 0, copyReady: false, workNow: LIMIT, wallNow: WALL_AT_SYNC + LIMIT })).toEqual({ state: 'reached' });
  });
});

describe('recordLimit: with a tick the tick decides; `copyReady` is read only when there is none (Answers, 2)', () => {
  it('tick 1 hour old, the copy not ready: open, to record by an hour from now', () => {
    expect(after(HOUR, { copyReady: false })).toEqual({ state: 'open', recordBy: WALL_AT_SYNC + LIMIT });
  });

  it('the copy not ready: open at 1 h 59 min 59 s, reached at 2 hours, as with a ready copy', () => {
    expect(after(LIMIT - 1000, { copyReady: false })).toEqual(after(LIMIT - 1000));
    expect(after(LIMIT - 1000, { copyReady: false }).state).toBe('open');
    expect(after(LIMIT, { copyReady: false })).toEqual({ state: 'reached' });
  });

  it('tick ahead of the work clock, the copy not ready: reached', () => {
    expect(after(-1, { copyReady: false })).toEqual({ state: 'reached' });
  });
});
