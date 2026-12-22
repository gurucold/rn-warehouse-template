/**
 * WH-576 slice 3 (contract section 3 `statusBarState.ts`, section 5; Design Part 15.1 and 15.5, rulings D2, D3, D4, N2): the
 * status bar's rows and line 2 under the record limit. Row 8 is "2 hours since the last finished sync", with or without
 * unsent work; before it, offline with nothing unsent, line 2 says when recording will stop. `deriveStatusBar`,
 * `deriveUnsentLine`, `line2OpensUnsent` and `deriveBarNeed` are pure.
 */
import {
  deriveBarNeed,
  deriveStatusBar,
  deriveUnsentLine,
  line2OpensUnsent,
  type StatusBarInput,
  type StatusBarRow,
  type StatusBarView,
  type UnsentSummary,
} from '@/features/phone-copy/statusBarState';

const AS_OF = Date.parse('2026-12-09T04:30:00Z');
/** 12:00 in India: the last sync (10:00) plus 2 hours. */
const RECORD_BY = Date.parse('2026-12-09T06:30:00Z');
const base: StatusBarInput = {
  phase: 'ready', loading: false, offline: false, current: true, lastRunFailed: false,
  asOf: AS_OF, storageLow: false, unsent: null, running: false,
};
/** Nothing unsent, the limit an hour or so away. */
const open: UnsentSummary = { count: 0, sendBy: RECORD_BY, limitReached: false, unreadable: false, waitingForAdmin: 0, held: 0 };
const reached: UnsentSummary = { ...open, sendBy: 0, limitReached: true };
const rows: Record<StatusBarRow, Partial<StatusBarInput>> = {
  1: {},
  2: { current: false, running: true },
  3: { offline: true, current: false },
  4: { current: false, lastRunFailed: true },
  5: { phase: 'stage1', loading: true, current: false, asOf: null, running: true },
  7: { phase: 'empty', current: false, offline: true, asOf: null },
};
const view = (row: StatusBarRow, unsent: UnsentSummary, patch: Partial<StatusBarInput> = {}): StatusBarView => {
  const result = deriveStatusBar({ ...base, ...rows[row], ...patch, unsent });
  expect(result.row).toBe(row);
  return result;
};
const line2 = (row: StatusBarRow, unsent: UnsentSummary) => view(row, unsent).line2;

describe('before the limit', () => {
  it('A1a: offline (row 3), nothing unsent: line 2 is `recordBy` with the time to record by, neutral, not row 8', () => {
    const v = view(3, open);
    expect(v.line2).toEqual({ key: 'recordBy', count: 0, time: RECORD_BY });
    expect(v).toMatchObject({ limit: false, tone: 'neutral', icon: 'cloud-off-outline', action: null });
    expect(v.line1).toEqual([{ key: 'offline', time: AS_OF }]);
  });

  it('E14: row 4 (reachable, the last run failed), nothing unsent: line 2 is `recordBy`, and "Try again" stays', () => {
    const v = view(4, open);
    expect(v.line2).toEqual({ key: 'recordBy', count: 0, time: RECORD_BY });
    expect(v).toMatchObject({ limit: false, tone: 'neutral', action: 'retry' });
  });

  it.each<StatusBarRow>([1, 2, 5, 7])('E14: row %s has no `recordBy` line', row => {
    expect(line2(row, open)).toBeNull();
  });

  it('E6: no time to record by (no tick, the copy not loaded): no `recordBy` line on any row', () => {
    for (const row of [1, 2, 3, 4, 5, 7] as StatusBarRow[]) expect(line2(row, { ...open, sendBy: 0 })).toBeNull();
  });

  it('A4b: offline with an item unsent: line 2 is `unsent` with the count and the same time to record by', () => {
    expect(line2(3, { ...open, count: 1 })).toEqual({ key: 'unsent', count: 1, time: RECORD_BY });
  });

  it('A6: online and up to date with nothing unsent: no line 2, and the bar has nothing to say', () => {
    const v = view(1, open);
    expect(v).toMatchObject({ line2: null, limit: false, tone: 'neutral' });
    expect(deriveBarNeed({ pending: false, openShown: false, view: v, slowUpdate: false })).toBe('quiet');
    const updating = view(2, open);
    expect(updating.line2).toBeNull();
    expect(deriveBarNeed({ pending: false, openShown: false, view: updating, slowUpdate: false })).toBe('hold');
  });
});

describe('at the limit (row 8)', () => {
  it('A1b: nothing unsent, offline: critical, the clock icon, line 2 `updateLimit`, line 1 as row 3', () => {
    const v = view(3, reached);
    expect(v).toMatchObject({ limit: true, tone: 'critical', icon: 'clock-alert-outline', action: null });
    expect(v.line2).toEqual({ key: 'updateLimit', count: 0 });
    expect(v.line1).toEqual([{ key: 'offline', time: AS_OF }]);
  });

  it('A4: something unsent: line 2 `unsentLimit` with the count, critical', () => {
    const v = view(3, { ...reached, count: 1 });
    expect(v).toMatchObject({ limit: true, tone: 'critical', icon: 'clock-alert-outline' });
    expect(v.line2).toEqual({ key: 'unsentLimit', count: 1 });
  });

  it('A1b: with nothing unsent the bar is drawn in full on every row, a connected one included (Design D4)', () => {
    for (const row of [1, 2, 3, 4] as StatusBarRow[]) {
      const v = view(row, reached);
      expect(v).toMatchObject({ limit: true, tone: 'critical' });
      expect(v.line2).toEqual({ key: 'updateLimit', count: 0 });
      expect(deriveBarNeed({ pending: false, openShown: false, view: v, slowUpdate: false })).toBe('full');
    }
  });

  it('E12b: row 4 at the limit keeps "Try again" beside the line (Design N2), critical, the clock icon, `updateLimit`', () => {
    const v = view(4, reached);
    expect(v).toMatchObject({ limit: true, tone: 'critical', icon: 'clock-alert-outline', action: 'retry', actionDisabled: false });
    expect(v.line2).toEqual({ key: 'updateLimit', count: 0 });
    expect(v.line1).toEqual([{ key: 'updateFailed', time: AS_OF }]);
  });

  it('E12b: row 4 keeps "Try again" at the limit with items unsent, and when the unsent file cannot be read', () => {
    expect(view(4, { ...reached, count: 2 })).toMatchObject({ limit: true, action: 'retry' });
    expect(view(4, { ...reached, unreadable: true })).toMatchObject({ limit: true, action: 'retry' });
  });

  it.each<StatusBarRow>([1, 2, 3])('E12b: the same state on row %s has no action', row => {
    expect(view(row, reached)).toMatchObject({ limit: true, action: null });
  });

  it('E12b: low storage and row 7 are as today: no "Try again" at the limit', () => {
    expect(view(4, reached, { storageLow: true })).toMatchObject({ limit: true, storage: true, action: null });
    expect(view(7, { ...reached, unreadable: true })).toMatchObject({ limit: true, action: null });
  });
});

describe('E14b: which line 2 wins (Design D2, first match)', () => {
  it('1: an unreadable unsent file, before anything else', () => {
    expect(line2(3, { ...reached, unreadable: true, waitingForAdmin: 2, held: 1 })).toEqual({ key: 'unsentUnreadable', count: 0 });
  });

  it('2: at the limit, `updateLimit` / `unsentLimit` over `waitingForAdmin` and over `heldLine`', () => {
    expect(line2(3, { ...reached, waitingForAdmin: 2 })).toEqual({ key: 'updateLimit', count: 0 });
    expect(line2(3, { ...reached, held: 3 })).toEqual({ key: 'updateLimit', count: 0 });
    expect(line2(1, { ...reached, held: 3 })).toEqual({ key: 'updateLimit', count: 0 });
    expect(line2(3, { ...reached, count: 2, held: 3 })).toEqual({ key: 'unsentLimit', count: 2 });
  });

  it('3: before the limit, `waitingForAdmin`, then `unsent` (offline) or `sending` (connected), as today', () => {
    expect(line2(3, { ...open, waitingForAdmin: 2 })).toEqual({ key: 'waitingForAdmin', count: 2 });
    expect(line2(3, { ...open, count: 2, held: 1 })).toEqual({ key: 'unsent', count: 2, time: RECORD_BY });
    expect(view(1, { ...open, count: 2, held: 1 }, { sending: true }).line2).toEqual({ key: 'sending', count: 2 });
    // WH-693: connected with no send pass running, the count alone is told.
    expect(line2(1, { ...open, count: 2, held: 1 })).toEqual({ key: 'unsentFeatureOff', count: 2 });
  });

  it.each<StatusBarRow>([3, 4])('4: row %s, nothing unsent, an item held: `recordBy` over `heldLine`', row => {
    expect(line2(row, { ...open, held: 3 })).toEqual({ key: 'recordBy', count: 0, time: RECORD_BY });
  });

  it.each<StatusBarRow>([1, 2])('5: row %s, nothing unsent, an item held: `heldLine`', row => {
    expect(line2(row, { ...open, held: 3 })).toEqual({ key: 'heldLine', count: 3 });
  });

  it('5: rows 3 and 4 with no time to record by: `heldLine`', () => {
    expect(line2(3, { ...open, sendBy: 0, held: 3 })).toEqual({ key: 'heldLine', count: 3 });
    expect(line2(4, { ...open, sendBy: 0, held: 3 })).toEqual({ key: 'heldLine', count: 3 });
  });
});

describe('E14c: the new lines do not open "Unsent items" (Design D3)', () => {
  it('`recordBy` and `updateLimit` are information only', () => {
    expect(line2OpensUnsent({ key: 'recordBy', count: 0, time: RECORD_BY })).toBe(false);
    expect(line2OpensUnsent({ key: 'updateLimit', count: 0 })).toBe(false);
  });

  it('the lines with a count still open it', () => {
    expect(line2OpensUnsent({ key: 'unsentLimit', count: 2 })).toBe(true);
    expect(line2OpensUnsent({ key: 'unsent', count: 2, time: RECORD_BY })).toBe(true);
  });
});

describe('E8: with the offline feature off (`featureOff` given) nothing of the limit is said', () => {
  it('no `recordBy`, no `updateLimit`, no `unsentLimit`: today\'s lines', () => {
    expect(deriveUnsentLine(open, true, { sending: false }, 3)).toBeNull();
    expect(deriveUnsentLine(reached, true, { sending: false }, 3)).toBeNull();
    expect(deriveUnsentLine({ ...reached, count: 2 }, true, { sending: false }, 3)).toEqual({ key: 'unsentFeatureOff', count: 2 });
  });
});
