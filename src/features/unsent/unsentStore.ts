/**
 * What the app knows of the unsent work, in memory (WH-301, product/tech/app-offline-unsent-work.md sections 2, 5 and 9):
 * the rows of the file, the person they are read for, and `UnsentSummary`, which the status bar, the gate and the account
 * actions read synchronously. Rebuilt from the file after every write and every change of session.
 */
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isWarehouseCopyRole } from '@/config/copyRoles';
import { hasCapability, subscribeFacilityCapabilities } from '@/config/facilityCapabilities';
import { getActiveOperatorServer } from '@/config/operatorServer';
import { onSessionChange } from '@/config/sessionLifecycle';
import { getSyncSnapshot, subscribeSync } from '@/features/phone-copy/syncStore';
import { getSessionCacheScope } from '@/utils/cacheManager';
import { createLogger, loggableError } from '@/utils/logger';
import './lotChangeKind';
import './photosKind';
import { ownHeldCopyRows, subscribeHeldRows } from '@/features/holding/heldRows';
import { keepDraftsInTime } from './clashDrafts';
import { recordLimit, type RecordLimit } from './recordLimit';
import { startSendEngine } from './sendEngine';
import { getUnsentDb, unsentFileExists } from './unsentDb';
import { allItems, onUnsentChange, sweepOrphanFormFiles, UNSENT_STATES, type ItemRow } from './unsentRows';
import { cannotSendUnsent, currentPersonRole } from './unsentRole';
import { noteWorkClockFailed, startWorkClock, workNow } from './workClock';

const logger = createLogger('[unsent]');
const KNOWN_WAITING_KEY = 'unsent_known_waiting_v1';

export interface UnsentSummary {
  /** Own items not sent yet (a photo group is one); 0 while the file cannot be read or the items wait for an administrator. */
  count: number;
  /** The clock time to record by (last finished sync + 2 h, ms since the epoch); 0 when the limit is none or reached. */
  sendBy: number;
  limitReached: boolean;
  /** The file could not be read: nothing is known, the limit counts as passed (Design 4.6, DQ2). */
  unreadable: boolean;
  /** Whether this scope was last seen with waiting own unsent items (persisted apart from the SQLite file). */
  knownWaiting: boolean;
  /** Whether the unsent file exists (or cannot be confirmed absent); `false` only when confirmed absent. */
  fileExists: boolean;
  /** Own items kept but not sendable because the role is now customer (Product PQ5). */
  waitingForAdmin: number;
  /** Own items the server holds (and rejections not opened yet): the status bar says so when nothing is unsent (WH-304, Design 7.9 DQ6). */
  held: number;
}

const state = {
  started: false,
  dbInitialized: false,
  swept: false,
  unreadable: false,
  fileExists: true,
  knownWaitingLoaded: false,
  knownWaitingScopes: new Set<string>(),
  scope: null as string | null,
  rows: [] as ItemRow[],
  version: 0,
  loading: Promise.resolve(),
  deadlineTimer: null as ReturnType<typeof setTimeout> | null,
  summary: {
    count: 0,
    sendBy: 0,
    limitReached: false,
    unreadable: false,
    knownWaiting: false,
    fileExists: true,
    waitingForAdmin: 0,
    held: 0,
  } as UnsentSummary,
};

function createListeners() {
  const listeners = new Set<() => void>();
  return {
    add: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    fire: (): void => {
      for (const listener of [...listeners]) listener();
    },
  };
}
const listeners = createListeners();

/** Own rows that are still unsent. */
export const ownUnsentRows = (): ItemRow[] =>
  state.scope === null ? [] : state.rows.filter(row => row.scope === state.scope && UNSENT_STATES.includes(row.state));

/**
 * How many entries the person sees: a photos item waiting for its record counts with the record, once (WH-161). The one count the
 * bar, the 2-hour gate and the sign-out refusal all show and compare.
 */
export const countEntries = (rows: readonly Pick<ItemRow, 'id' | 'kind' | 'depends_on'>[]): number =>
  rows.filter(row => !(row.kind === 'photos' && row.depends_on !== null && rows.some(other => other.id === row.depends_on))).length;

/**
 * How many items the person has that the server holds: their own rows in `held` and the rows of the copy that are held or
 * rejected and not opened yet, one per held id (the file's row and the copy's are the same item; WH-304).
 */
export function ownHeldCount(): number {
  // Records only (WH-301): a photos item held with its record is not counted on its own, as `countEntries` does for unsent ones.
  const entries = new Map<string, { id: string; kind: string; depends_on: string | null }>();
  const heldIdOfRow = new Map<string, string>();
  for (const row of state.rows) {
    if (row.scope !== state.scope || row.state !== 'held') continue;
    heldIdOfRow.set(row.id, row.held_id ?? row.id);
  }
  for (const row of state.rows) {
    if (row.scope !== state.scope || row.state !== 'held') continue;
    const id = row.held_id ?? row.id;
    entries.set(id, { id, kind: row.kind, depends_on: row.depends_on === null ? null : (heldIdOfRow.get(row.depends_on) ?? null) });
  }
  for (const row of ownHeldCopyRows()) {
    if (row.state !== 'held' && row.state !== 'rejected') continue;
    const follows = row.raw.follows;
    entries.set(row.id, { id: row.id, kind: row.kind, depends_on: typeof follows === 'string' && follows !== '' ? follows : null });
  }
  return countEntries([...entries.values()]);
}

/** The count of the person's own unsent entries. */
export const ownUnsentCount = (): number => countEntries(ownUnsentRows());

async function ensureKnownWaitingLoaded(): Promise<void> {
  if (state.knownWaitingLoaded) return;
  try {
    const raw = await AsyncStorage.getItem(KNOWN_WAITING_KEY);
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string') state.knownWaitingScopes.add(item);
        }
      }
    }
    state.knownWaitingLoaded = true;
  } catch (error) {
    logger.warn('The known-waiting marker could not be read', loggableError(error));
  }
}

async function syncKnownWaitingForScope(scope: string, waiting: boolean): Promise<void> {
  await ensureKnownWaitingLoaded();
  const had = state.knownWaitingScopes.has(scope);
  if (had === waiting) return;
  if (waiting) state.knownWaitingScopes.add(scope);
  else state.knownWaitingScopes.delete(scope);
  // If AsyncStorage failed to load, keep the change in memory only so other scopes' persisted markers are not overwritten.
  if (!state.knownWaitingLoaded) return;
  try {
    await AsyncStorage.setItem(KNOWN_WAITING_KEY, JSON.stringify([...state.knownWaitingScopes]));
  } catch (error) {
    logger.warn('The known-waiting marker could not be saved', loggableError(error));
  }
}

function currentRecordLimit(): RecordLimit {
  if (!hasCapability('sync') || !isWarehouseCopyRole(currentPersonRole())) {
    return { state: 'none' };
  }
  const sync = getSyncSnapshot();
  return recordLimit({
    syncedTick: sync.syncedTick ?? null,
    copyReady: sync.phase === 'ready' && sync.feature !== 'off',
    workNow: workNow(),
    wallNow: Date.now(),
  });
}

function clearDeadlineTimer(): void {
  if (state.deadlineTimer !== null) {
    clearTimeout(state.deadlineTimer);
    state.deadlineTimer = null;
  }
}

function armDeadlineTimer(): void {
  clearDeadlineTimer();
  if (state.unreadable) return;
  const limit = currentRecordLimit();
  if (limit.state !== 'open') return;
  const delay = Math.max(1, Math.ceil(limit.recordBy - Date.now()));
  const timer = setTimeout(() => {
    state.deadlineTimer = null;
    notify();
  }, delay);
  (timer as { unref?: () => void }).unref?.();
  state.deadlineTimer = timer;
}

function notify(): void {
  armDeadlineTimer();
  listeners.fire();
}

function build(): UnsentSummary {
  const knownWaiting = state.scope !== null && state.knownWaitingScopes.has(state.scope);
  if (state.unreadable) {
    return {
      count: 0,
      sendBy: 0,
      limitReached: true,
      unreadable: true,
      knownWaiting,
      fileExists: state.fileExists,
      waitingForAdmin: 0,
      held: 0,
    };
  }
  const limit = currentRecordLimit();
  const limitReached = limit.state === 'reached';
  const sendBy = limit.state === 'open' ? limit.recordBy : 0;
  const counted = ownUnsentRows();
  if (counted.length > 0 && cannotSendUnsent()) {
    return {
      count: 0,
      sendBy,
      limitReached,
      unreadable: false,
      knownWaiting,
      fileExists: state.fileExists,
      waitingForAdmin: counted.length,
      held: 0,
    };
  }
  return {
    count: countEntries(counted),
    sendBy,
    limitReached,
    unreadable: false,
    knownWaiting,
    fileExists: state.fileExists,
    waitingForAdmin: 0,
    held: ownHeldCount(),
  };
}

/** The summary now. The same object while nothing in it changed (for `useSyncExternalStore`). */
export function getUnsentSummary(): UnsentSummary {
  const next = build();
  const last = state.summary;
  const same =
    next.count === last.count &&
    next.limitReached === last.limitReached &&
    next.unreadable === last.unreadable &&
    next.knownWaiting === last.knownWaiting &&
    next.fileExists === last.fileExists &&
    next.waitingForAdmin === last.waitingForAdmin &&
    next.held === last.held &&
    Math.abs(next.sendBy - last.sendBy) < 1000;
  if (!same) state.summary = next;
  return state.summary;
}

export const isUnsentReadable = (): boolean => !state.unreadable;
export const currentUnsentScope = (): string | null => state.scope;
/** All rows loaded, every person's (the strip of other people's items and the sweep read them). */
export const loadedUnsentRows = (): readonly ItemRow[] => state.rows;

export const subscribeUnsent = listeners.add;

async function reload(): Promise<void> {
  const version = (state.version += 1);
  let scope: string | null = null;
  try {
    scope = await getSessionCacheScope();
    if (!hasCapability('sync') && unsentFileExists() === false) {
      if (version !== state.version) return;
      state.scope = scope;
      state.rows = [];
      state.unreadable = false;
      state.fileExists = false;
      listeners.fire();
      clearDeadlineTimer();
      return;
    }
    const rows = await allItems();
    if (version !== state.version) return;
    state.scope = scope;
    state.rows = rows;
    state.unreadable = false;
    state.fileExists = true;
    if (state.scope !== null) {
      await syncKnownWaitingForScope(state.scope, ownUnsentCount() > 0);
      if (version !== state.version) return;
    }
  } catch (error) {
    if (version !== state.version) return;
    logger.warn('The unsent-work file could not be read', loggableError(error));
    await ensureKnownWaitingLoaded();
    if (version !== state.version) return;
    state.scope = scope;
    state.unreadable = true;
    state.fileExists = unsentFileExists() !== false;
    state.rows = [];
  }
  notify();
}

/** Loads the snapshot again from the file. */
export function refreshUnsent(): Promise<void> {
  state.loading = state.loading.then(reload, reload);
  return state.loading;
}

/**
 * Called at app open: opens the file, starts the work clock, loads the snapshot. A file that cannot be read is kept as it
 * is and reported as unreadable (the limit then counts as passed, the account actions are refused); it is read again after
 * the next change of session or write.
 */
export async function initUnsent(): Promise<void> {
  const firstStart = !state.started;
  if (firstStart) {
    state.started = true;
    startSendEngine();
    onUnsentChange(refreshUnsent);
    subscribeHeldRows(() => {
      listeners.fire();
      // WH-693 (spec step 15a): a held resend of a clash draft that a supervisor decided changes the draft (accepted: it goes).
      void keepDraftsInTime();
    });
    subscribeSync(() => notify());
    onSessionChange(() => {
      state.scope = null;
      notify();
      void refreshUnsent();
    });
    subscribeFacilityCapabilities(() => {
      if (hasCapability('sync') && !state.dbInitialized) {
        void initUnsent().catch(error => logger.warn('The unsent-work file could not be started', loggableError(error)));
      } else {
        notify();
      }
    });
  }
  if (!hasCapability('sync') && unsentFileExists() === false) {
    await refreshUnsent();
    return;
  }
  state.dbInitialized = true;
  try {
    const db = await getUnsentDb();
    const [newest] = await db.all<{ top: number | null; n: number }>('SELECT max(recorded_tick) AS top, count(*) AS n FROM items');
    await startWorkClock(db, newest && newest.n > 0 ? newest.top : null);
  } catch (error) {
    noteWorkClockFailed();
    logger.warn('The unsent-work file could not be opened at start', loggableError(error));
  }
  if (!state.swept) {
    state.swept = true;
    await sweepOrphanFormFiles();
    // WH-693: drafts past their 14 days and activity past its 240, by the server's time as last seen (an app not opened for
    // longer clears them now).
    await keepDraftsInTime();
  }
  await refreshUnsent();
}

/** The summary as a hook. */
export function useUnsentSummary(): UnsentSummary {
  return useSyncExternalStore(subscribeUnsent, getUnsentSummary, getUnsentSummary);
}

/**
 * Whether this phone keeps unsent work (an item not sent yet, or an unfinished form) for the person of the saved sign-in,
 * for the screens that cannot start a session: "away too long" and "Sign in again" say it is kept (Design 11.2, 12.3). Asked
 * of the file, with no session loaded. When the saved sign-in cannot be read, the facility's items of anyone count. A file
 * that cannot be read says nothing: the screen does not promise what cannot be checked.
 */
export async function hasKeptWork(): Promise<boolean> {
  if (!hasCapability('sync') && unsentFileExists() === false) return false;
  try {
    const db = await getUnsentDb();
    const scope = await getSessionCacheScope();
    const server = getActiveOperatorServer();
    const mine = (own: string): boolean => {
      if (scope !== null) return own === scope;
      const [origin, instance] = JSON.parse(own) as string[];
      return server !== null && origin === server.origin && instance === server.instanceId;
    };
    const items = await db.all<{ scope: string }>(`SELECT scope FROM items WHERE state IN ('saved', 'sending', 'refused')`);
    const forms = await db.all<{ scope: string }>('SELECT scope FROM forms');
    return [...items, ...forms].some(row => mine(row.scope));
  } catch (error) {
    logger.warn('Whether unsent work is kept could not be told', loggableError(error));
    return false;
  }
}
