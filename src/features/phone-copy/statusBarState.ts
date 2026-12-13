/**
 * Which state the offline status bar shows (WH-298; Design product/design/offline-capture.md Part 1, 1.5, with the
 * answer to P9; contract 8.2). Pure: no React, no clock.
 */
import type { CopyPhase } from './syncStore';

/** Unsent work (WH-301; `null` while the offline feature is off). */
export interface UnsentSummary {
  count: number;
  /** When recording stops on the phone's clock (last finished sync + 2 h, ms); 0 when none. */
  sendBy: number;
  limitReached: boolean;
  /** The unsent file could not be read (Design 4.6): no count, critical. */
  unreadable?: boolean;
  /** Whether waiting own unsent items were last known for this scope (WH-396). */
  knownWaiting?: boolean;
  /** Own items kept but not sendable (role lowered, account deactivated): information only (Design 4.9). */
  waitingForAdmin?: number;
  /** Own items the server holds or rejected and the person has not opened (WH-304, Design 7.9 DQ6); line 2 says so when nothing is unsent. */
  held?: number;
}

export interface StatusBarInput {
  phase: CopyPhase;
  /** A sync is loading the copy (the first stage shows "Loading the warehouse onto this phone…"). */
  loading: boolean;
  offline: boolean;
  current: boolean;
  lastRunFailed: boolean;
  /** The server's time of the copy (ms), or null. */
  asOf: number | null;
  storageLow: boolean;
  unsent: UnsentSummary | null;
  running: boolean;
}

export type StatusBarRow = 1 | 2 | 3 | 4 | 5 | 7;
export type OfflineStatusKey =
  | 'upToDate' | 'updating' | 'offline' | 'updateFailed' | 'firstLoad' | 'notReady'
  | 'storageLow' | 'opening' | 'openFailed';
export type StatusBarIcon =
  | 'check-circle-outline' | 'sync' | 'cloud-off-outline' | 'cloud-refresh-outline' | 'cloud-download-outline'
  | 'clock-alert-outline' | 'harddisk' | 'cloud-alert-outline';

export interface StatusBarView {
  /** The line-1 row of Design 1.5. */
  row: StatusBarRow;
  /** Row 8: 2 hours since the last finished sync, or the unsent file cannot be read. */
  limit: boolean;
  /** Row 9: storage running short. */
  storage: boolean;
  tone: 'neutral' | 'critical';
  icon: StatusBarIcon;
  line1: { key: OfflineStatusKey; time?: number }[];
  line2: {
    key:
      | 'unsent'
      | 'sending'
      | 'unsentFeatureOff'
      | 'unsentLimit'
      | 'unsentUnreadable'
      | 'waitingForAdmin'
      | 'heldLine'
      | 'recordBy'
      | 'updateLimit';
    count: number;
    time?: number;
  } | null;
  action: 'retry' | null;
  actionDisabled: boolean;
}

/**
 * A customer account's bar (WH-306, Design 9.1): drawn only while the first load is not done (rows 5 and 7 and the states
 * before the copy is opened), and nowhere else; no line 2. Those rows are the ones of the two phases before the copy is ready.
 */
export const customerBarShown = (phase: CopyPhase): boolean => phase === 'empty' || phase === 'stage1';

/** What the bar draws: a row of 1.5, or one of the two states before the copy is opened. */
export type StatusBarContent = Pick<StatusBarView, 'tone' | 'icon' | 'line1' | 'line2' | 'action' | 'actionDisabled'>;

/** Before the copy is opened (Design 1.5): still opening after the empty wait, or an attempt has failed. */
export function deriveOpeningBar(input: { failed: boolean; retrying: boolean }): StatusBarContent {
  return {
    tone: 'neutral',
    icon: input.failed ? 'cloud-alert-outline' : 'sync',
    line1: [{ key: input.failed ? 'openFailed' : 'opening' }],
    line2: null,
    action: input.failed ? 'retry' : null,
    actionDisabled: input.retrying,
  };
}

const timed = (key: OfflineStatusKey, asOf: number | null): { key: OfflineStatusKey; time?: number } =>
  asOf === null ? { key } : { key, time: asOf };

/**
 * Line 2 of the bar: what is unsent, held, waiting for an administrator, unreadable, or the record-limit state. `featureOff`
 * is given with the feature off (WH-301, Product and Design 2026-11-28): the 2-hour limit stops nothing, so there is no
 * limit line, and while nothing is being sent the count is told with `unsentFeatureOff`, connected or not.
 */
export function deriveUnsentLine(
  unsent: UnsentSummary | null,
  offline: boolean,
  featureOff: { sending: boolean } | null,
  row?: StatusBarRow
): StatusBarView['line2'] {
  if (unsent === null) return null;
  if (unsent.unreadable === true) {
    if (featureOff && unsent.knownWaiting !== true) return null;
    return { key: 'unsentUnreadable', count: 0 };
  }
  if (featureOff) {
    if ((unsent.waitingForAdmin ?? 0) > 0) return { key: 'waitingForAdmin', count: unsent.waitingForAdmin ?? 0 };
    if (unsent.count > 0) {
      return featureOff.sending && !offline ? { key: 'sending', count: unsent.count } : { key: 'unsentFeatureOff', count: unsent.count };
    }
    if ((unsent.held ?? 0) > 0) return { key: 'heldLine', count: unsent.held ?? 0 };
    return null;
  }
  if (unsent.limitReached) {
    return unsent.count > 0 ? { key: 'unsentLimit', count: unsent.count } : { key: 'updateLimit', count: 0 };
  }
  if ((unsent.waitingForAdmin ?? 0) > 0) return { key: 'waitingForAdmin', count: unsent.waitingForAdmin ?? 0 };
  if (unsent.count > 0) {
    return offline ? { key: 'unsent', count: unsent.count, time: unsent.sendBy } : { key: 'sending', count: unsent.count };
  }
  if ((row === 3 || row === 4) && unsent.sendBy > 0) return { key: 'recordBy', count: 0, time: unsent.sendBy };
  if ((unsent.held ?? 0) > 0) return { key: 'heldLine', count: unsent.held ?? 0 };
  return null;
}

export function deriveStatusBar(input: StatusBarInput): StatusBarView {
  let row: StatusBarRow;
  let icon: StatusBarIcon;
  let line1: StatusBarView['line1'];
  const notLoaded = input.phase === 'empty' || input.phase === 'stage1';
  if (notLoaded && input.loading && !input.offline) {
    row = 5;
    icon = 'cloud-download-outline';
    line1 = [{ key: 'firstLoad' }];
  } else if (notLoaded) {
    row = 7;
    icon = 'cloud-off-outline';
    line1 = [{ key: 'notReady' }];
  } else if (input.offline) {
    row = 3;
    icon = 'cloud-off-outline';
    line1 = [timed('offline', input.asOf)];
  } else if (input.current) {
    row = 1;
    icon = 'check-circle-outline';
    line1 = [{ key: 'upToDate' }];
  } else if (input.lastRunFailed) {
    row = 4;
    icon = 'cloud-refresh-outline';
    line1 = [timed('updateFailed', input.asOf)];
  } else {
    row = 2;
    icon = 'sync';
    line1 = [timed('updating', input.asOf)];
  }

  let action: StatusBarView['action'] = row === 4 || row === 7 ? 'retry' : null;
  const storage = input.storageLow;
  if (storage) {
    line1 = [{ key: 'storageLow' }];
    icon = 'harddisk';
    action = null;
  }

  const unsent = input.unsent;
  const unreadable = unsent?.unreadable === true;
  const limit = unsent !== null && (unreadable || unsent.limitReached);
  const line2 = deriveUnsentLine(unsent, input.offline, null, row);
  if (limit) {
    icon = 'clock-alert-outline';
    if (row !== 4) action = null;
  }

  return {
    row,
    limit,
    storage,
    tone: limit || storage ? 'critical' : 'neutral',
    icon,
    line1,
    line2,
    action,
    actionDisabled: input.running,
  };
}

/**
 * Joins two sentences for a screen reader: ". " between them, and only a space when the first already ends in its own
 * mark (a full stop or "…"), so it never reads ".." (WH-301, Design 1.5 row 6).
 */
export function joinSentences(first: string, second: string): string {
  return `${first}${/[.…]$/.test(first) ? ' ' : '. '}${second}`;
}

/** Line 2 of these kinds opens "Unsent items"; informational lines do not. */
export const line2OpensUnsent = (line2: StatusBarView['line2']): boolean =>
  line2 !== null &&
  line2.key !== 'unsentUnreadable' &&
  line2.key !== 'waitingForAdmin' &&
  line2.key !== 'recordBy' &&
  line2.key !== 'updateLimit';

/**
 * What the bar has to say right now (WH-438, Design offline-capture.md 1.9):
 * - `hidden`: nothing, not even a confirmation (the copy is not open yet, under 5 s; a customer account after its first load);
 * - `quiet`: row 1 with nothing unsent or held: nothing to say, unless the bar is already up (then it says "Up to date" for a moment);
 * - `hold`: a routine update under 10 s: no bar of its own, but a bar that is already up stays as it is;
 * - `line2`: row 1 or a routine update with an unsent, held or waiting entry: that line alone;
 * - `full`: the bar as 1.5 draws it.
 */
export type BarNeed = 'hidden' | 'quiet' | 'hold' | 'line2' | 'full';

export interface BarNeedInput {
  /** A customer account: its bar is drawn only before the first load is done (WH-306). */
  customer: boolean;
  /** The copy is not open or holds nothing usable yet and the run that says what happens next has not begun. */
  pending: boolean;
  /** While pending: opening has taken 5 s or more, or has failed. */
  openShown: boolean;
  phase: CopyPhase;
  view: StatusBarView;
  /** The update of row 2 has run 10 s or more. */
  slowUpdate: boolean;
}

export function deriveBarNeed(input: BarNeedInput): BarNeed {
  if (input.pending) return input.openShown ? 'full' : 'hidden';
  if (input.customer) return customerBarShown(input.phase) ? 'full' : 'hidden';
  const { view } = input;
  if (view.limit || view.storage) return 'full';
  if (view.row === 3 || view.row === 4 || view.row === 5 || view.row === 7) return 'full';
  if (view.row === 2 && input.slowUpdate) return 'full';
  if (view.line2 !== null) return 'line2';
  return view.row === 2 ? 'hold' : 'quiet';
}

export type BarMode = 'none' | 'line2' | 'full';

/** The gate's memory of what is on screen (copyBarGate.ts). */
export interface BarMemory {
  /** The bar was drawn at the last commit. */
  visible: boolean;
  /** The "Up to date" confirmation is running (4 s). */
  confirming: boolean;
}

/** A bar that is up stays while a routine update runs, and says "Up to date" after it; a hidden one stays hidden. */
export function deriveBarMode(need: BarNeed, memory: BarMemory): BarMode {
  switch (need) {
    case 'hidden':
      return 'none';
    case 'full':
      return 'full';
    case 'line2':
      return 'line2';
    case 'hold':
      return memory.visible ? 'full' : 'none';
    case 'quiet':
      return memory.visible || memory.confirming ? 'full' : 'none';
  }
}

/**
 * The phone copy is loaded and usable for offline work (WH-438, Product's ruling): "Ready to work offline." is said on
 * "Profile and account" only then. Not during the first load, not while the copy is not ready or cannot be opened.
 */
export const copyUsableOffline = (snapshot: { phase: CopyPhase; pending?: boolean; openFailed?: boolean }): boolean =>
  snapshot.phase === 'ready' && snapshot.pending !== true && snapshot.openFailed !== true;
