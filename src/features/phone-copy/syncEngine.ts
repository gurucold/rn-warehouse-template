/**
 * The sync engine of the phone copy (WH-298, product/tech/app-offline-copy-and-sync.md section 6): the first load in
 * one pass, the changes, the server-ordered reloads, the daily comparison, one run at a time, and the schedule that
 * PhoneCopyLifecycle switches on. Never in the background. Every page is stored in one local transaction with its
 * position or cursor, so a kill resumes and nothing shows half a page.
 *
 * Each run belongs to one session (its scope) and one engine epoch: before every local transaction it checks both, and
 * stops without writing when either changed (sign-out, another person, background, erase). A token refresh changes
 * neither.
 */
import NetInfo from '@react-native-community/netinfo';
import { getLanStatus } from '@/config/lanTransport';
import { isOfflineState } from '@/config/netOffline';
import { hasActiveUploadHold, subscribeFacilityWrite, subscribeUploadHoldReleased } from '@/config/facilityWrite';
import { hasCapability } from '@/config/facilityCapabilities';
import { registerSessionScoped } from '@/config/sessionScopedRegistry';
import { getSessionGeneration } from '@/config/sessionLifecycle';
import { noteRpcSupport } from '@/config/facilityRpcSupport';
import { captureMessage } from '@/config/sentryConfig';
import { getSessionCacheScope } from '@/utils/cacheManager';
import { createLogger, loggableError } from '@/utils/logger';
import { workTickWhenStarted } from '@/features/unsent/workClock';
import { applyChanges, finishReload, stageRows, writeRows } from './applyBatch';
import { compareChecksums, type ChecksumResult } from './checksums';
import { forgetCopyChanges, noteCopyChange, publishCopyChanges } from './copyChanges';
import { copyKindOf, signedInRole, storedCopyKind } from './copyKind';
import { CopyKeyUnreadableError, eraseCopyFiles, openCopy, replaceWithEmptyCopy, setBeforeErase } from './copyDb';
import type { CopyDriver } from './copyDriver';
import { recordCopyKeyReadTry, resetCopyKeyReadTries } from './copyKeyReadTries';
import {
  ALL_ENTITIES, CUSTOMER_COPY_FORMAT, SYNC_FORMATS, createIndexes, isEntityName, rebuildAllSearch, type EntityName,
} from './copySchema';
import { isDiskFull, isSpaceShort, readCopyStorage } from './copyStorage';
import {
  SyncFailedError, SyncRefusedError, SyncSessionEndedError, SyncStoppedError, SyncUnsupportedError, getSyncChanges,
  getSyncChecksums, getSyncPage, getSyncStart, type Change, type SyncChanges, type SyncPage,
} from './syncApi';
import { getSyncSnapshot, resetSyncSnapshot, updateSyncSnapshot, type CopyPhase, type SyncSnapshot } from './syncStore';

export type SyncTrigger = 'open' | 'foreground' | 'reconnect' | 'interval' | 'pull-to-refresh' | 'after-send' | 'after-write' | 'retry' | 'checksum' | 'orders';
export type SyncOutcome = 'done' | 'offline' | 'failed' | 'busy-queued' | 'off' | 'stopped';

const logger = createLogger('[phone-copy]');

/** A copy is current for this long after a full sync (spec "current"). */
const CURRENT_MS = 60_000;
/** The next sync after a full one: inside the minute, so the bar does not flicker (contract 6.6). */
const INTERVAL_MS = 45_000;
/** Waits after failed runs while the server is reachable. */
const BACKOFF_MS = [5_000, 15_000, 30_000, 60_000] as const;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Reasons whose old copy is still true as of its time (Product's P1): kept readable until the new one is complete. */
const KEEP_OLD_REASONS: readonly string[] = ['BULK_IMPORT', 'LOG_PURGED'];
/** Refusals of the changes call that mean "load everything again". */
const RELOAD_REFUSALS: readonly string[] = ['SYNC_BAD_POSITION', 'SYNC_BAD_COPY'];

/** The server's format or entity list is not this app's: the feature is off. */
class FeatureOffError extends Error {}
/** Access changed during a first load: its rows are dropped and it starts again at get_sync_start. */
class RestartLoadError extends Error {}
/** The server ordered a reload of everything. */
class ReloadAllError extends Error {
  constructor(readonly reason: string) {
    super(`reload_all ${reason}`);
  }
}

interface Cursor {
  entity: EntityName;
  after: string | null;
}
interface PendingReload {
  whole: boolean;
  entities: EntityName[];
  position: string;
  cursor: Cursor | null;
  /** A whole reload: what the new copy is. */
  copy?: string;
  format?: number;
  asOf?: string;
}
/** A catch-up that is staged (WH-409): where it asks from next, what the copy's time becomes, and the copy a whole reload brought. */
interface CatchupMark {
  position: string;
  asOf: string;
  copy?: string;
}
/** A reload kept as a step of the staged catch-up; its rows are in stage_rows until the last page arrives. */
interface ReloadStep {
  /** What this step still reapplies (a later reload of an entity takes it out of here). */
  entities: EntityName[];
  /** Everything the reload covered; a whole reload's entity list in meta comes from here. */
  all?: EntityName[];
  whole: boolean;
  copy?: string;
  format?: number;
}
interface Run {
  epoch: number;
  scope: string;
  stop: Promise<never>;
  db: CopyDriver;
  /** A reload of everything already happened in this run: no comparison after it. */
  reloadedAll: boolean;
}

function makeStop() {
  let fire: () => void = () => undefined;
  const promise = new Promise<never>((_, reject) => {
    fire = () => reject(new SyncStoppedError());
  });
  promise.catch(() => undefined);
  return { promise, fire };
}

/** Timers of the engine never keep a process alive on their own (a test runner); the phone's timers have no unref. */
function later(ms: number, task: () => void): ReturnType<typeof setTimeout> {
  const timer = setTimeout(task, ms);
  (timer as unknown as { unref?: () => void }).unref?.();
  return timer;
}

const engine = {
  started: false,
  /** The server ended the session: nothing runs until the session is set up again. */
  halted: false,
  epoch: 0,
  stop: makeStop(),
  run: null as Promise<SyncOutcome> | null,
  again: false,
  schedule: false,
  foreground: true,
  offline: false,
  /** Screens that follow the connection; each removes itself on unmount. */
  offlineListeners: new Set<() => void>(),
  /** Listeners told when a sync run ended well (the unsent work is sent again then). */
  runEndListeners: new Set<() => void | Promise<void>>(),
  /**
   * The server said the person's access changed (WH-562): their profile and customers are read again after the next
   * run that ends well, until a listener has read them.
   */
  accessChangeOwed: false,
  /** Told after such a run; each answers whether it read what it needed (false: asked again after the next run). */
  accessListeners: new Set<() => Promise<boolean>>(),
  backoff: 0,
  timer: null as ReturnType<typeof setTimeout> | null,
  currentTimer: null as ReturnType<typeof setTimeout> | null,
  /** The same local write failed this many runs in a row (contract 6.5): at three the copy is loaded again. */
  writeFailures: 0,
  /** Online writes accepted by the server (WH-299): counted, so a run that began before one does not clear it. */
  writeSeq: 0,
  writePending: false,
  writeTimer: null as ReturnType<typeof setTimeout> | null,
  writeTimerKind: null as 'delay' | 'hold' | null,
  writeWaiters: new Set<() => void>(),
};

/** Several writes close together make one sync. */
const WRITE_SYNC_DELAY_MS = 400;
/** The longest the sync waits for the confirm of a photo upload that has been registered. */
const UPLOAD_HOLD_MS = 30_000;

// ---------- meta ----------

async function meta(db: CopyDriver, key: string): Promise<string | null> {
  const rows = await db.all<{ v: string }>('SELECT v FROM meta WHERE k = ?', [key]);
  return rows[0]?.v ?? null;
}
const setMeta = (tx: CopyDriver, key: string, value: string) =>
  tx.run('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', [key, value]);
const deleteMeta = (tx: CopyDriver, key: string) => tx.run('DELETE FROM meta WHERE k = ?', [key]);

function parseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
const isPhase = (value: string | null): value is CopyPhase =>
  value === 'empty' || value === 'stage1' || value === 'ready';
const phaseOf = async (db: CopyDriver): Promise<CopyPhase> => {
  const value = await meta(db, 'phase');
  return isPhase(value) ? value : 'empty';
};
const entityList = (raw: string | null): EntityName[] => (parseJson<unknown[]>(raw) ?? []).filter(isEntityName);

// ---------- run guard ----------

async function guard(run: Run): Promise<void> {
  if (run.epoch !== engine.epoch) throw new SyncStoppedError();
  const scope = await getSessionCacheScope();
  if (run.epoch !== engine.epoch) throw new SyncStoppedError();
  // Not read is not another session: nothing is written now, and the run is tried again (WH-355).
  if (!scope) throw new SyncFailedError('session not read');
  if (scope !== run.scope) throw new SyncStoppedError();
}

/** One local transaction of this run, after the guard. */
async function write(run: Run, work: (tx: CopyDriver) => Promise<void>): Promise<void> {
  await guard(run);
  await run.db.transaction(work);
}

// ---------- published state ----------

function publish(patch: Partial<SyncSnapshot>): void {
  // The first real state ends a failed open; until then the bar keeps saying so.
  const endsFailedOpen = patch.pending === false && getSyncSnapshot().openFailed === true;
  updateSyncSnapshot(endsFailedOpen ? { ...patch, openFailed: false } : patch);
}

/** An attempt to open the copy failed while the bar still waits for it (Design 1.5). */
function noteOpenFailed(epoch: number): void {
  if (epoch === engine.epoch && getSyncSnapshot().pending) publish({ openFailed: true });
}

/**
 * The copy's file or key failed this attempt. Nothing is counted and nothing erased for it, online or offline, however
 * long it lasts (WH-355, WH-364): only copyDb erases, for a file SQLite proved unreadable with a key that was read.
 */
function noteOpenError(epoch: number, error: unknown): void {
  if (epoch === engine.epoch && isDiskFull(error)) publish({ storageLow: true });
}

function setCurrent(on: boolean): void {
  if (engine.currentTimer) clearTimeout(engine.currentTimer);
  engine.currentTimer = null;
  if (on) {
    engine.currentTimer = later(CURRENT_MS, () => {
      engine.currentTimer = null;
      publish({ current: false });
    });
  }
  publish({ current: on });
}

/** Reads size and free space; low storage follows free space (a failed write sets it on its own). */
function noteStorage(db: CopyDriver, writeWorked: boolean): void {
  const { copyBytes, freeBytes } = readCopyStorage(db.path);
  const patch: Partial<SyncSnapshot> = { copyBytes, freeBytes };
  if (isSpaceShort(freeBytes)) patch.storageLow = true;
  else if (writeWorked) patch.storageLow = false;
  publish(patch);
}

/** Enough of the copy is on the phone to be read: all of it (the first load is one pass, WH-381). */
const isReadablePhase = (phase: CopyPhase): boolean => phase === 'ready';

/** Reads a stored work-clock tick from the copy's meta; 0 is a valid tick, null for missing or invalid values. */
export function parseTick(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * What the open copy holds. A readable copy, or any copy without a connection, is the bar's state at once; otherwise
 * a load is about to run, and the bar waits for it (never "not ready" for the moment before it begins).
 */
async function publishFromMeta(db: CopyDriver, offline: boolean): Promise<void> {
  const phase = await phaseOf(db);
  const format = Number(await meta(db, 'format'));
  const kind = storedCopyKind(await meta(db, 'kind'), format > 0);
  const syncedTick = parseTick(await meta(db, 'synced_tick'));
  const patch: Partial<SyncSnapshot> = { phase, asOf: await meta(db, 'as_of'), syncedTick, format: format || undefined, kind, copyOpen: true };
  if (phase !== 'empty' && SYNC_FORMATS.includes(format) && getSyncSnapshot().feature !== 'off') patch.feature = 'on';
  if (isReadablePhase(phase) || offline) patch.pending = false;
  publish(patch);
  noteStorage(db, false);
}

// ---------- first load (contract 6.2) ----------

/** Empties the copy's data, keeping its file, key, schema and scope. */
async function clearData(tx: CopyDriver): Promise<void> {
  for (const entity of ALL_ENTITIES) await tx.run(`DELETE FROM ${entity}`);
  await tx.exec('DELETE FROM lot_search; DELETE FROM text_rank; DELETE FROM stage_rows; DELETE FROM stage_changes; DELETE FROM money_stale; DELETE FROM money_answers;');
  await tx.run("DELETE FROM meta WHERE k NOT IN ('schema_version', 'scope')");
  await setMeta(tx, 'phase', 'empty');
}

/**
 * The copy this session's role may keep reads a format this app knows; a customer account's copy only from
 * `CUSTOMER_COPY_FORMAT` (formats 4 to 6 are read for the warehouse roles only).
 */
function readableFormat(format: number): boolean {
  if (!SYNC_FORMATS.includes(format)) return false;
  return copyKindOf(signedInRole()) !== 'customer' || format >= CUSTOMER_COPY_FORMAT;
}
const readableStart = (start: { format: number }): boolean => readableFormat(start.format);

async function startLoad(run: Run): Promise<void> {
  const kind = copyKindOf(signedInRole());
  // No known role, no copy: a copy is stored for the kind that loaded it, and a guess could keep a warehouse copy for a customer.
  // The run fails before anything is written and is tried again once the profile is known.
  if (!kind) throw new SyncFailedError('role not known');
  // A customer account's copy is for a facility that says it has the feature (contract 11 O3): no copy file otherwise.
  if (kind === 'customer' && !hasCapability('sync')) throw new FeatureOffError();
  const start = await getSyncStart(run.stop);
  if (!readableStart(start) || !start.entities.every(isEntityName)) throw new FeatureOffError();
  // A name listed twice would send the page cursor round in a circle: each entity is loaded once, at its first place.
  const entities: EntityName[] = [...new Set(start.entities)];
  await write(run, async tx => {
    await clearData(tx);
    await setMeta(tx, 'format', String(start.format));
    await setMeta(tx, 'kind', kind);
    await setMeta(tx, 'copy', start.copy);
    await setMeta(tx, 'start_position', start.position);
    await setMeta(tx, 'as_of', start.asOf);
    await setMeta(tx, 'entities', JSON.stringify(entities));
    await setMeta(tx, 'phase', 'stage1');
    if (entities.length) await setMeta(tx, 'load_cursor', JSON.stringify({ entity: entities[0], after: null }));
  });
  publish({ feature: 'on', phase: 'stage1', asOf: start.asOf, syncedTick: null, format: start.format, kind });
}

async function fetchPage(run: Run, cursor: Cursor): Promise<SyncPage> {
  try {
    return await getSyncPage(cursor.entity, cursor.after, run.stop);
  } catch (error) {
    if (error instanceof SyncRefusedError && error.reason === 'SYNC_UNKNOWN_ENTITY') throw new RestartLoadError();
    throw error;
  }
}

async function firstLoad(run: Run): Promise<void> {
  publish({ running: 'first-load', pending: false });
  // Everything is loaded; the first catch-up makes the copy readable (WH-409).
  if ((await meta(run.db, 'load_done')) !== null) return;
  if ((await phaseOf(run.db)) === 'empty') await startLoad(run);
  const db = run.db;
  const entities = entityList(await meta(db, 'entities'));
  const copy = await meta(db, 'copy');
  let cursor = parseJson<Cursor>(await meta(db, 'load_cursor'));
  const nextOf = (entity: EntityName, nextAfter: string | null): Cursor | null => {
    if (nextAfter) return { entity, after: nextAfter };
    const index = entities.indexOf(entity);
    return index >= 0 && index + 1 < entities.length ? { entity: entities[index + 1], after: null } : null;
  };
  let pending = cursor ? fetchPage(run, cursor) : null;
  while (cursor && pending) {
    const page = await pending;
    if (page.copy !== copy) {
      engine.accessChangeOwed = true;
      throw new RestartLoadError();
    }
    const next = nextOf(cursor.entity, page.nextAfter);
    // The next page is asked for while this one is written.
    pending = next ? fetchPage(run, next) : null;
    pending?.catch(() => undefined);
    const entity = cursor.entity;
    await write(run, async tx => {
      await writeRows(tx, entity, page.rows);
      if (next) await setMeta(tx, 'load_cursor', JSON.stringify(next));
      else await deleteMeta(tx, 'load_cursor');
    });
    cursor = next;
  }
  const startPosition = await meta(db, 'start_position');
  await write(run, async tx => {
    // The indexes and the lot search table are built here; the phase becomes ready with the first catch-up, so no read
    // sees a GRN that changed during the load with only some of its lines (WH-409).
    await createIndexes(tx, entities);
    await rebuildAllSearch(tx);
    await setMeta(tx, 'load_done', '1');
    await deleteMeta(tx, 'load_cursor');
    if (startPosition) await setMeta(tx, 'position', startPosition);
    await deleteMeta(tx, 'start_position');
  });
  noteStorage(db, true);
}

// ---------- reloads (contract 6.4) ----------

async function runReload(run: Run, pending: PendingReload): Promise<void> {
  publish({ running: 'reload' });
  // A staged whole reload may have brought a new copy id that the copy's own meta does not hold until the catch-up ends.
  const copy = pending.whole
    ? pending.copy
    : parseJson<CatchupMark>(await meta(run.db, 'catchup'))?.copy ?? (await meta(run.db, 'copy'));
  let cursor = pending.cursor;
  while (cursor) {
    const page = await getSyncPage(cursor.entity, cursor.after, run.stop);
    if (page.copy !== copy) throw new ReloadAllError('ACCESS_CHANGED');
    const index = pending.entities.indexOf(cursor.entity);
    const next: Cursor | null = page.nextAfter
      ? { entity: cursor.entity, after: page.nextAfter }
      : index + 1 < pending.entities.length ? { entity: pending.entities[index + 1], after: null } : null;
    const entity = cursor.entity;
    await write(run, async tx => {
      await stageRows(tx, entity, page.rows);
      await setMeta(tx, 'pending_reload', JSON.stringify({ ...pending, cursor: next }));
    });
    cursor = next;
  }
  // The reload is not applied here: it is a step of the catch-up that follows, applied with the rest in one transaction (WH-409).
  await write(run, async tx => {
    const step: ReloadStep = {
      entities: pending.entities, all: pending.entities, whole: pending.whole, copy: pending.copy, format: pending.format,
    };
    await tx.run('INSERT INTO stage_changes (kind, body) VALUES (?, ?)', ['reload', JSON.stringify(step)]);
    const before = parseJson<CatchupMark>(await meta(tx, 'catchup'));
    const mark: CatchupMark = {
      position: pending.position,
      asOf: pending.asOf ?? before?.asOf ?? (await meta(tx, 'as_of')) ?? '',
      copy: pending.copy ?? before?.copy,
    };
    await setMeta(tx, 'catchup', JSON.stringify(mark));
    await deleteMeta(tx, 'pending_reload');
  });
}

/** The reloads of this catch-up that are already staged lose these entities: the newer reload brings them again. */
async function dropFromStagedReloads(tx: CopyDriver, entities: readonly EntityName[]): Promise<void> {
  const steps = await tx.all<{ seq: number; body: string }>("SELECT seq, body FROM stage_changes WHERE kind = 'reload'");
  for (const { seq, body } of steps) {
    const step = parseJson<ReloadStep>(body);
    if (!step) continue;
    const kept = step.entities.filter(entity => !entities.includes(entity));
    if (kept.length !== step.entities.length) {
      await tx.run('UPDATE stage_changes SET body = ? WHERE seq = ?', [JSON.stringify({ ...step, entities: kept }), seq]);
    }
  }
}

/** What is written in the transaction that records a reload, so that an app closed at any moment has both or neither (WH-738). */
interface WithReload {
  /** What the answer that ordered the reload also brought. Staged as a page of its own, before the reload's rows. */
  changes?: readonly Change[];
  /** Notes that are only true once the reload is recorded. */
  notes?: (tx: CopyDriver) => Promise<void>;
}

async function beginReload(run: Run, entities: EntityName[], position: string, { changes = [], notes }: WithReload = {}): Promise<void> {
  const pending: PendingReload = { whole: false, entities, position, cursor: entities.length ? { entity: entities[0], after: null } : null };
  await write(run, async tx => {
    if (entities.length) {
      await tx.run(`DELETE FROM stage_rows WHERE entity IN (${entities.map(() => '?').join(', ')})`, entities);
      await dropFromStagedReloads(tx, entities);
    }
    if (changes.length) await tx.run('INSERT INTO stage_changes (kind, body) VALUES (?, ?)', ['page', JSON.stringify(changes)]);
    await setMeta(tx, 'pending_reload', JSON.stringify(pending));
    await notes?.(tx);
  });
  await runReload(run, pending);
}

/** A reload of everything: kept readable meanwhile, or erased first (Product's P1). */
async function reloadAll(run: Run, reason: string): Promise<void> {
  logger.info(`Reload of the whole copy ordered: ${reason}`);
  run.reloadedAll = true;
  if (reason === 'ACCESS_CHANGED') engine.accessChangeOwed = true;
  const { freeBytes } = readCopyStorage(run.db.path);
  if (KEEP_OLD_REASONS.includes(reason) && !isSpaceShort(freeBytes) && (await phaseOf(run.db)) === 'ready') {
    publish({ running: 'reload' });
    const start = await getSyncStart(run.stop);
    if (!readableStart(start) || !start.entities.every(isEntityName)) throw new FeatureOffError();
    const entities: EntityName[] = [...new Set(start.entities)];
    const pending: PendingReload = {
      whole: true, entities, position: start.position, copy: start.copy, format: start.format, asOf: start.asOf,
      cursor: entities.length ? { entity: entities[0], after: null } : null,
    };
    await write(run, async tx => {
      // A reload of everything replaces whatever this catch-up had staged.
      await tx.run('DELETE FROM stage_rows');
      await tx.run('DELETE FROM stage_changes');
      await deleteMeta(tx, 'catchup');
      await setMeta(tx, 'pending_reload', JSON.stringify(pending));
    });
    await runReload(run, pending);
    return;
  }
  await guard(run);
  run.db = await replaceWithEmptyCopy(run.scope);
  publish({ phase: 'empty', asOf: null, syncedTick: null, current: false });
}

// ---------- changes (contract 6.3) ----------

/**
 * The last page of a catch-up (WH-409): what was staged by earlier pages and reloads is applied in order, then this
 * page, and the position, the time and (after a first load) the ready phase move: one transaction, so no read sees a
 * document half applied. With nothing staged this is the single transaction of one page.
 */
async function finishCatchUp(run: Run, page: SyncChanges, staged: boolean, loadDone: boolean): Promise<void> {
  const touched = new Set<EntityName>();
  const whole: { format?: number } = {};
  const tick = await workTickWhenStarted();
  await write(run, async tx => {
    for (let after = 0; staged; ) {
      // One step at a time: memory holds one page.
      const step = (await tx.all<{ seq: number; kind: string; body: string }>(
        'SELECT seq, kind, body FROM stage_changes WHERE seq > ? ORDER BY seq LIMIT 1', [after]
      ))[0];
      if (!step) break;
      after = step.seq;
      if (step.kind === 'page') {
        const changes = parseJson<Change[]>(step.body) ?? [];
        for (const entity of await applyChanges(tx, changes, true)) touched.add(entity);
        continue;
      }
      const reload = parseJson<ReloadStep>(step.body);
      if (!reload) continue;
      await finishReload(tx, reload.entities, reload.whole);
      for (const entity of reload.entities) touched.add(entity);
      if (reload.whole) {
        if (reload.copy) await setMeta(tx, 'copy', reload.copy);
        if (reload.format !== undefined) {
          await setMeta(tx, 'format', String(reload.format));
          whole.format = reload.format;
        }
        await setMeta(tx, 'entities', JSON.stringify(reload.all ?? reload.entities));
      }
    }
    for (const entity of await applyChanges(tx, page.changes, true)) touched.add(entity);
    await setMeta(tx, 'position', page.position);
    await setMeta(tx, 'as_of', page.asOf);
    if (tick !== null) await setMeta(tx, 'synced_tick', String(tick));
    if (staged) {
      await tx.run('DELETE FROM stage_changes');
      await deleteMeta(tx, 'catchup');
    }
    if (loadDone) {
      await setMeta(tx, 'phase', 'ready');
      await deleteMeta(tx, 'load_done');
    }
  });
  const syncedTick = tick ?? parseTick(await meta(run.db, 'synced_tick'));
  if (loadDone) {
    publish({ phase: 'ready', syncedTick });
    for (const entity of entityList(await meta(run.db, 'entities'))) touched.add(entity);
  }
  noteCopyChange(touched);
  publish({ asOf: page.asOf, syncedTick, ...(whole.format !== undefined ? { format: whole.format } : {}) });
}

async function hasStagedReload(db: CopyDriver): Promise<boolean> {
  return (await db.all("SELECT 1 FROM stage_changes WHERE kind = 'reload' LIMIT 1")).length > 0;
}

async function catchUp(run: Run): Promise<void> {
  publish({ running: 'changes' });
  const loadDone = (await meta(run.db, 'load_done')) !== null;
  for (;;) {
    // A staged catch-up goes on from where its last page ended (a kill resumes there).
    const mark = parseJson<CatchupMark>(await meta(run.db, 'catchup'));
    const position = mark?.position ?? (await meta(run.db, 'position'));
    const copy = mark?.copy ?? (await meta(run.db, 'copy'));
    if (!position || !copy) throw new ReloadAllError('POSITION_AHEAD');
    const afterReload = loadDone || (mark !== null && (await hasStagedReload(run.db)));
    let answer;
    try {
      answer = await getSyncChanges(position, copy, run.stop, { afterReload });
    } catch (error) {
      if (error instanceof SyncRefusedError && RELOAD_REFUSALS.includes(error.reason)) {
        logger.warn(`Changes refused (${error.reason}): the copy is loaded again`);
        throw new ReloadAllError(error.reason);
      }
      throw error;
    }
    if (answer.reloadAll) {
      if (answer.reloadAll === 'FORMAT_CHANGED' && answer.format !== null && !readableFormat(answer.format)) throw new FeatureOffError();
      throw new ReloadAllError(answer.reloadAll);
    }
    if (answer.reload.length) {
      await beginReload(run, answer.reload, answer.position, { changes: answer.changes });
      publish({ running: 'changes' });
      continue;
    }
    const page = answer;
    if (!page.more) {
      await finishCatchUp(run, page, mark !== null, loadDone);
      return;
    }
    // More follows: this page waits, in its own short write, until the last one arrives.
    const next: CatchupMark = { position: page.position, asOf: page.asOf, copy: mark?.copy };
    await write(run, async tx => {
      await tx.run('INSERT INTO stage_changes (kind, body) VALUES (?, ?)', ['page', JSON.stringify(page.changes)]);
      await setMeta(tx, 'catchup', JSON.stringify(next));
    });
  }
}

// ---------- daily comparison (contract 6.7) ----------

/** Times per entity kept in meta. A plain number is what an app before WH-738 wrote: one time for all of `entities`. */
function entityTimes(raw: string | null, entities: readonly EntityName[]): Map<EntityName, number> {
  const kept = parseJson<unknown>(raw);
  if (typeof kept === 'number') return new Map(entities.map(entity => [entity, kept]));
  const times = new Map<EntityName, number>();
  if (typeof kept !== 'object' || kept === null) return times;
  for (const [entity, time] of Object.entries(kept)) if (isEntityName(entity) && typeof time === 'number') times.set(entity, time);
  return times;
}

/**
 * Asks for one entity at a time. In meta: `checksum_at`, when each entity was last compared; `checksum_tried`, when the ones still open
 * were last asked for; `checksum_partial_at`, the last try that left something open (no answer, not settled, or cut off).
 * After such a try nothing is asked for an hour (WH-738), also after a restart: it is written before the call leaves. What got no
 * answer goes last the next time, so one entity that always fails does not keep the others from being compared.
 */
async function compareIfDue(run: Run): Promise<void> {
  if (run.reloadedAll) return;
  const now = Date.now();
  const partial = Number(await meta(run.db, 'checksum_partial_at')) || null;
  if (partial !== null && partial <= now && now - partial < HOUR_MS) return;
  const entities = entityList(await meta(run.db, 'entities'));
  const comparedAt = entityTimes(await meta(run.db, 'checksum_at'), entities);
  const triedAt = entityTimes(await meta(run.db, 'checksum_tried'), entities);
  const due = entities
    .filter(entity => {
      const at = comparedAt.get(entity);
      return at === undefined || now - at > DAY_MS || at > now;
    })
    .sort((a, b) => (triedAt.get(a) ?? 0) - (triedAt.get(b) ?? 0));
  if (!due.length) return;
  const position = await meta(run.db, 'position');
  const copy = await meta(run.db, 'copy');
  if (!position || !copy) return;
  publish({ running: 'checksums' });
  const noteTimes = async (tx: CopyDriver, openSince: number | null) => {
    await setMeta(tx, 'checksum_at', JSON.stringify(Object.fromEntries(comparedAt)));
    await setMeta(tx, 'checksum_tried', JSON.stringify(Object.fromEntries(triedAt)));
    if (openSince === null) await deleteMeta(tx, 'checksum_partial_at');
    else await setMeta(tx, 'checksum_partial_at', String(openSince));
  };
  const compared = (entity: EntityName) => {
    comparedAt.set(entity, now);
    triedAt.delete(entity);
  };
  const mismatched: ChecksumResult['mismatched'] = [];
  let open = false;
  for (const entity of due) {
    triedAt.set(entity, Date.now());
    await write(run, tx => noteTimes(tx, Date.now()));
    let answer;
    try {
      answer = await getSyncChecksums(position, copy, entity, run.stop);
    } catch (error) {
      if (!(error instanceof SyncFailedError) && !(error instanceof SyncRefusedError)) throw error;
      logger.info(`The daily comparison of ${entity} got no answer; what is left is tried in an hour`);
      open = true;
      break;
    }
    if (answer.reloadAll) throw new ReloadAllError(answer.reloadAll);
    const result = await compareChecksums(run.db, answer.entities.filter(entry => entry.e === entity));
    // A difference counts as compared only when its reload is recorded, below: a run cut off before that finds it again in an hour.
    if (result.unsettled) open = true;
    else if (result.mismatched.length) mismatched.push(...result.mismatched);
    else compared(entity);
  }
  for (const m of mismatched) {
    logger.warn(`Checksum mismatch on ${m.entity}: phone ${m.phoneCount}, server ${m.serverCount}; reloading it`);
    captureMessage(`sync_checksum_mismatch ${m.entity} phone=${m.phoneCount} server=${m.serverCount}`, 'warning');
    compared(m.entity);
  }
  const notes = (tx: CopyDriver) => noteTimes(tx, open ? Date.now() : null);
  if (!mismatched.length) {
    await write(run, notes);
    return;
  }
  // Staged like any reload, then the catch-up of this run brings what changed meanwhile and applies both together (WH-409).
  await beginReload(run, mismatched.map(m => m.entity), position, { notes });
  await catchUp(run);
}

// ---------- one run ----------

async function work(run: Run): Promise<void> {
  if (engine.writeFailures >= 3) {
    // The same local write failed three runs in a row: the copy is loaded again from nothing.
    engine.writeFailures = 0;
    await guard(run);
    run.db = await replaceWithEmptyCopy(run.scope);
    // Said together with the load that follows, so the bar never reads "not ready" in between.
    publish({ phase: 'empty', asOf: null, syncedTick: null, current: false, running: 'first-load', pending: false });
  }
  for (let round = 0; ; round += 1) {
    if (round >= 4) throw new SyncFailedError('too many restarts');
    try {
      if ((await phaseOf(run.db)) !== 'ready') await firstLoad(run);
      const pending = parseJson<PendingReload>(await meta(run.db, 'pending_reload'));
      if (pending) await runReload(run, pending);
      await catchUp(run);
      await compareIfDue(run);
      return;
    } catch (error) {
      if (error instanceof RestartLoadError) {
        await write(run, clearData);
        publish({ phase: 'empty', asOf: null, syncedTick: null });
        continue;
      }
      if (error instanceof ReloadAllError) {
        await reloadAll(run, error.reason);
        continue;
      }
      throw error;
    }
  }
}

async function readOffline(): Promise<boolean> {
  try {
    const state = await NetInfo.fetch();
    return isOfflineState(state, getLanStatus());
  } catch {
    // Not knowing is not offline: the request itself will tell.
    return false;
  }
}

/** The feature is off for this session: no copy, today's banner (criterion 14). */
async function turnOff(): Promise<void> {
  clearScheduleTimer();
  clearWriteTimer();
  setCurrent(false);
  await eraseCopyFiles();
  resetSyncSnapshot({ feature: 'off' });
}

/** The copy of this run, its state published when the open at start failed or left that to the run. */
async function openForRun(scope: string, epoch: number, offline: boolean): Promise<CopyDriver> {
  const publishWhenPending = async (db: CopyDriver) => {
    if (epoch === engine.epoch && getSyncSnapshot().pending) await publishFromMeta(db, offline);
    return db;
  };
  try {
    return await publishWhenPending(await openCopy(scope));
  } catch (error) {
    // The file is kept and the open is tried again, whatever the error was.
    noteOpenError(epoch, error);
    throw error;
  }
}

/**
 * The copy's key could not be read (WH-365). After 3 failed reads in a row, one of them after a fresh start, and only
 * online, a new key is written and then the old file goes (replaceWithEmptyCopy), and the copy loads again with the
 * bar's first-load state. The sign-in, the facility and unsent work are not touched. Null: nothing replaced.
 */
async function replaceForUnreadableKey(scope: string, epoch: number, offline: boolean): Promise<CopyDriver | null> {
  const due = await recordCopyKeyReadTry();
  if (!due || offline || epoch !== engine.epoch) return null;
  try {
    const db = await replaceWithEmptyCopy(scope);
    await resetCopyKeyReadTries();
    if (epoch === engine.epoch) {
      publish({ pending: true, openFailed: false });
      await publishFromMeta(db, false);
    }
    return db;
  } catch {
    // The new key could not be written: the old file and key are as they were, and the next run counts again.
    return null;
  }
}

async function runOnce(): Promise<SyncOutcome> {
  const epoch = engine.epoch;
  const scope = await getSessionCacheScope();
  if (epoch !== engine.epoch) return 'stopped';
  const offline = await readOffline();
  setCopyOffline(offline);
  // Offline the copy is still opened when the bar does not yet know what is on the phone.
  if (offline && !getSyncSnapshot().pending) return 'offline';
  let db: CopyDriver;
  try {
    // The session could not be read just now (secure storage): nothing is decided, and the run is tried again.
    if (!scope) throw new SyncFailedError('session not read');
    db = await openForRun(scope, epoch, offline);
  } catch (error) {
    logger.warn('The copy could not be opened');
    const replaced = scope && error instanceof CopyKeyUnreadableError ? await replaceForUnreadableKey(scope, epoch, offline) : null;
    if (!replaced) {
      noteOpenFailed(epoch);
      publish({ lastRunFailed: true });
      return 'failed';
    }
    db = replaced;
  }
  if (epoch !== engine.epoch) return 'stopped';
  if (offline) return 'offline';
  if (!scope) return 'failed';
  const run: Run = { epoch, scope, stop: engine.stop.promise, db, reloadedAll: false };
  try {
    await work(run);
    engine.writeFailures = 0;
    publish({ lastRunFailed: false, running: null, pending: false });
    setCurrent(!engine.offline);
    noteStorage(run.db, true);
    publishCopyChanges();
    return 'done';
  } catch (error) {
    if (error instanceof SyncStoppedError || epoch !== engine.epoch) {
      publish({ running: null });
      return 'stopped';
    }
    if (error instanceof SyncUnsupportedError || error instanceof FeatureOffError) {
      if (error instanceof SyncUnsupportedError) noteRpcSupport('sync', false);
      logger.info('The server has no phone copy for this app: the feature is off');
      await turnOff();
      return 'off';
    }
    publish({ running: null });
    if (error instanceof SyncSessionEndedError) {
      // Today's forced sign-out ends the session and erases the copy; nothing more is asked meanwhile.
      engine.halted = true;
      clearScheduleTimer();
      clearWriteTimer();
      return 'stopped';
    }
    if (isDiskFull(error)) publish({ storageLow: true });
    else if (!(error instanceof SyncFailedError) && !(error instanceof SyncRefusedError)) {
      engine.writeFailures += 1;
      logger.error('A write to the phone copy failed', error instanceof Error ? error.name : 'unknown');
    }
    publish({ lastRunFailed: true, pending: false });
    return 'failed';
  }
}

/** One run; after a failed open it is marked as the retry for as long as it lasts. */
async function runMarkingRetry(): Promise<SyncOutcome> {
  if (!getSyncSnapshot().openFailed) return runOnce();
  publish({ openRetrying: true });
  try {
    return await runOnce();
  } finally {
    if (getSyncSnapshot().openRetrying) publish({ openRetrying: false });
  }
}

// ---------- schedule (contract 6.6) ----------

function clearScheduleTimer(): void {
  if (engine.timer) clearTimeout(engine.timer);
  engine.timer = null;
}

function scheduleAfter(outcome: SyncOutcome): void {
  clearScheduleTimer();
  if (!engine.schedule || !engine.started || engine.halted || !engine.foreground) return;
  // Offline nothing is scheduled, except another try at a copy that could not be opened.
  if (engine.offline && !getSyncSnapshot().pending) return;
  let wait: number | null = null;
  if (outcome === 'done') {
    engine.backoff = 0;
    wait = INTERVAL_MS;
  } else if (outcome === 'failed') {
    wait = BACKOFF_MS[Math.min(engine.backoff, BACKOFF_MS.length - 1)];
    engine.backoff += 1;
  }
  if (wait === null) return;
  engine.timer = later(wait, () => {
    engine.timer = null;
    void syncNow('interval');
  });
}

// ---------- public ----------

/** Session ready and the feature on: opens the copy and publishes what it holds. Makes no request. */
export async function startPhoneCopy(): Promise<void> {
  if (engine.started) return;
  engine.started = true;
  engine.halted = false;
  const epoch = engine.epoch;
  const scope = await getSessionCacheScope();
  // Stopped or erased while the session was read: nothing is opened, or made, after that.
  if (epoch !== engine.epoch) return;
  if (!scope) {
    // The session could not be read just now: the run that follows tries again.
    noteOpenFailed(epoch);
    return;
  }
  try {
    const db = await openCopy(scope);
    await publishFromMeta(db, await readOffline());
  } catch (error) {
    // The run that follows tries again (and again after it, as after any failed run).
    logger.warn('The copy could not be opened');
    noteOpenError(epoch, error);
    noteOpenFailed(epoch);
  }
}

/** Drops the request in flight, waits for a local transaction to end, cancels the timers. Keeps the file. */
export async function stopPhoneCopy(): Promise<void> {
  engine.started = false;
  engine.again = false;
  engine.epoch += 1;
  engine.stop.fire();
  engine.stop = makeStop();
  clearScheduleTimer();
  clearWriteTimer();
  const running = engine.run;
  if (running) await running.catch(() => undefined);
  engine.writePending = false;
  flushWriteWaiters();
  // A load that was cut off is not "not ready" on the next return: the bar waits for the run that resumes it.
  publish(isReadablePhase(getSyncSnapshot().phase) ? { running: null } : { running: null, pending: true });
  setCurrent(false);
}

/** Restarts the copy after an erase while PhoneCopyLifecycle stayed mounted (e.g. a change of copy role kind; WH-388). */
export async function resumePhoneCopyIfScheduled(): Promise<void> {
  if (!engine.schedule || !engine.foreground || engine.halted || engine.started) return;
  await startPhoneCopy();
  if (engine.schedule && engine.foreground && !engine.halted && engine.started) await syncNow('open');
}

/** Runs a sync now, or after the one in progress (single flight). */
export async function syncNow(trigger: SyncTrigger): Promise<SyncOutcome> {
  if (!engine.started || engine.halted) return 'stopped';
  if (getSyncSnapshot().feature === 'off') return 'off';
  if (engine.run) {
    // "Try again" while a run is going does nothing (its button is disabled).
    if (trigger !== 'retry') engine.again = true;
    return 'busy-queued';
  }
  if (trigger === 'retry' || trigger === 'reconnect') engine.backoff = 0;
  clearScheduleTimer();
  const epoch = engine.epoch;
  const writesBefore = engine.writeSeq;
  const running = runMarkingRetry();
  engine.run = running;
  let outcome: SyncOutcome;
  try {
    outcome = await running;
  } finally {
    if (engine.run === running) engine.run = null;
  }
  if (epoch !== engine.epoch) {
    // The run was cut by a stop or a session change: its waiters go on now, not at their own limit.
    flushWriteWaiters();
    return outcome;
  }
  if (outcome === 'done' && engine.accessChangeOwed) await tellAccessChanged();
  if (outcome === 'done') {
    // A listener that works (WH-304: the held rows are read, an opened rejection is sent) is waited for, so what a caller reads after the run is current.
    for (const listener of [...engine.runEndListeners]) {
      try {
        await listener();
      } catch (error) {
        logger.warn('A listener of the end of a sync run failed', loggableError(error));
      }
    }
  }
  // A run that began after the last online write has brought it in; one that failed or went offline will not, so a
  // screen waiting for it goes on (it reads the server or the copy as it did before).
  if (outcome !== 'done' || (engine.writeSeq === writesBefore && !engine.again)) {
    if (outcome === 'done') engine.writePending = false;
    flushWriteWaiters();
  }
  if (engine.again && outcome !== 'off' && outcome !== 'stopped') {
    engine.again = false;
    void syncNow('interval');
  } else {
    engine.again = false;
    scheduleAfter(outcome);
  }
  return outcome;
}

/** The access change is told once every listener has read what it needed; a failed read is tried after the next run. */
async function tellAccessChanged(): Promise<void> {
  engine.accessChangeOwed = false;
  const generation = getSessionGeneration();
  // A session that ended while a listener ran owes nothing: the next one reads its own profile at sign-in.
  // Backgrounding only stops the copy (advancing engine.epoch) within the same session, so keep the retry (WH-565).
  const sameSession = () => generation === getSessionGeneration();
  for (const listener of [...engine.accessListeners]) {
    try {
      if (!(await listener()) && sameSession()) engine.accessChangeOwed = true;
    } catch (error) {
      if (sameSession()) engine.accessChangeOwed = true;
      logger.warn('A listener of an access change failed', loggableError(error));
    }
  }
}

/** Phase 'ready', and the feature not off. */
export function isCopyReadable(): boolean {
  const snapshot = getSyncSnapshot();
  return snapshot.feature !== 'off' && snapshot.phase === 'ready';
}

/** PhoneCopyLifecycle: the interval and the waits after a failure run only while it is mounted. */
export function setSyncSchedule(on: boolean): void {
  engine.schedule = on;
  if (!on) clearScheduleTimer();
}

/** PhoneCopyLifecycle: the app's foreground. */
export function setCopyForeground(active: boolean): void {
  engine.foreground = active;
  if (!active) clearScheduleTimer();
}

/** The connection: offline the copy is never current and nothing is scheduled. */
export function setCopyOffline(offline: boolean): void {
  const changed = engine.offline !== offline;
  engine.offline = offline;
  if (offline) {
    if (!getSyncSnapshot().pending) clearScheduleTimer();
    clearWriteTimer();
    setCurrent(false);
  }
  if (changed) for (const listener of [...engine.offlineListeners]) listener();
}

/** The connection as the engine was last told (WH-299: the read route uses it, with no second NetInfo listener). */
export function isCopyOffline(): boolean {
  return engine.offline;
}

/** Told after each sync run that ended well (WH-301: the 'sync' trigger of the send engine). */
export function subscribeSyncRunEnd(listener: () => void | Promise<void>): () => void {
  engine.runEndListeners.add(listener);
  return () => {
    engine.runEndListeners.delete(listener);
  };
}

/**
 * Told after a sync run that ended well once the server has said the person's access changed (ACCESS_CHANGED, WH-562).
 * The listener answers whether it read what it needed; false or a throw tells it again after the next such run.
 */
export function subscribeAccessChanged(listener: () => Promise<boolean>): () => void {
  engine.accessListeners.add(listener);
  return () => {
    engine.accessListeners.delete(listener);
  };
}

export function subscribeCopyOffline(listener: () => void): () => void {
  engine.offlineListeners.add(listener);
  return () => {
    engine.offlineListeners.delete(listener);
  };
}

function flushWriteWaiters(): void {
  for (const done of [...engine.writeWaiters]) done();
}

function clearWriteTimer(): void {
  if (engine.writeTimer) clearTimeout(engine.writeTimer);
  engine.writeTimer = null;
  engine.writeTimerKind = null;
}

/** True when the screens read the copy and the phone is online: only then does a write need a sync to be seen. */
function copyFollowsWrites(): boolean {
  return engine.started && !engine.halted && !engine.offline && isCopyReadable();
}

function armWriteTimer(ms: number, kind: 'delay' | 'hold'): void {
  clearWriteTimer();
  engine.writeTimerKind = kind;
  engine.writeTimer = later(ms, () => {
    engine.writeTimer = null;
    engine.writeTimerKind = null;
    void syncNow('after-write');
  });
}

/**
 * The request layer says the server accepted a write (src/config/facilityWrite.ts). The copy holds what the write
 * changed (and stock, for the writes it does not hold), so ask for a sync once the writes stop coming (WH-299, contract
 * "After an online write"). Reads never reach here; several writes make one sync.
 */
function noteOnlineWrite(photoStep: boolean): void {
  if (!copyFollowsWrites()) return;
  engine.writeSeq += 1;
  engine.writePending = true;
  // Photo uploads run concurrently (WH-397): a photo step (register, confirm, cancel) is held up to UPLOAD_HOLD_MS while
  // an upload hold is active, then the sync waits WRITE_SYNC_DELAY_MS once the last hold releases. Later photo steps
  // keep the existing 30 s safety deadline rather than pushing it out. Any other write (a customer or item edit made
  // while photos still go up) is not held: it takes the normal delay and replaces a pending hold (WH-401). A refused
  // registration releases its hold at once in the upload service, which re-arms the delay (WH-399).
  if (photoStep && hasActiveUploadHold()) {
    if (engine.writeTimer === null || engine.writeTimerKind !== 'hold') {
      armWriteTimer(UPLOAD_HOLD_MS, 'hold');
    }
    return;
  }
  armWriteTimer(WRITE_SYNC_DELAY_MS, 'delay');
}

/**
 * Resolves once a sync run that began after the last online write has ended, or after `maxMs`, or at once when nothing
 * is owed (no write, offline, copy not readable). Never rejects. A save screen waits here before it shows a list or opens
 * the new record, so it does not show the state from before the save.
 */
export function waitForSyncAfterWrite(maxMs = 3000): Promise<void> {
  if (!engine.writePending || !copyFollowsWrites()) return Promise.resolve();
  return new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer);
      engine.writeWaiters.delete(finish);
      resolve();
    };
    const timer = setTimeout(finish, maxMs);
    (timer as { unref?: () => void }).unref?.();
    engine.writeWaiters.add(finish);
    // Do not sit out the delay that coalesces writes: the person is waiting.
    if (engine.writeTimer) {
      clearWriteTimer();
      void syncNow('after-write');
    }
  });
}

// The writes noted so far, the timer and the waiting screens belong to one session: nothing of it acts in the next (WH-395).
registerSessionScoped('after-write-sync', () => {
  clearWriteTimer();
  engine.writePending = false;
  engine.writeSeq = 0;
  flushWriteWaiters();
});

// An access change belongs to the session it was said in: the next session reads its own profile at sign-in.
registerSessionScoped('access-change', () => {
  engine.accessChangeOwed = false;
});

subscribeFacilityWrite(noteOnlineWrite);
subscribeUploadHoldReleased(() => {
  if (engine.writePending && copyFollowsWrites()) {
    armWriteTimer(WRITE_SYNC_DELAY_MS, 'delay');
  }
});

setBeforeErase(async () => {
  clearWriteTimer();
  engine.writePending = false;
  flushWriteWaiters();
  await stopPhoneCopy();
  forgetCopyChanges();
  engine.halted = false;
  engine.backoff = 0;
  engine.writeFailures = 0;
});
