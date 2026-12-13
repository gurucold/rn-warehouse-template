/// <reference types="node" />
/// <reference types="jest" />
/**
 * A phone for the WH-576 tests (product/tech/wh-576-two-hour-limit-from-last-sync.md, section 5): `bootUnsent()` (the
 * unsent-work phone) with the signed-in role set in the real store, the sync calls answered by the fake feed, and the phone
 * copy loaded by the real engine. A sync here is the real `syncNow` against that feed; a kill is `reopen()`.
 *
 * Faked only at the edge, as unsentPhone.ts: the server's answers (`env.feed` for the sync calls, `server` for the rest),
 * expo-sqlite, files, NetInfo, AppState, the clock (Jest's fake timers: `Date.now` is the wall clock, `performance.now`
 * the monotonic one), and the dialog and the router (what they were asked to show or open).
 *
 * The types below are the contract's signatures of section 3; the build has not made them yet (tests first).
 */
import { env, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { seedWarehouse } from '@/tests/phoneCopy/grnDataset';
import { bootUnsent, NO_NETWORK, server, type UnsentPhone } from '@/tests/unsent/unsentPhone';
import type { SyncOutcome, SyncTrigger } from '@/features/phone-copy/syncEngine';
import type { SyncSnapshot } from '@/features/phone-copy/syncStore';

export type LimitRole = 'admin' | 'supervisor' | 'staff' | 'customer';
/** `WorkGate` as section 3 gives it: no `oldestAgeMs`, and `unreadable`. */
export type LimitGate = { ok: true } | { ok: false; count: number; unreadable: boolean };
export interface LimitSummary {
  count: number;
  sendBy: number;
  limitReached: boolean;
  unreadable: boolean;
  waitingForAdmin: number;
  held: number;
}
/** `SyncSnapshot` with the tick of section 3. */
export type TickSnapshot = SyncSnapshot & { syncedTick?: number | null };

export const MIN = 60_000;
export const HOUR = 60 * MIN;
/** The record limit, as a number of the test's own (the constant is asserted once, in syncedTick.test.ts). */
export const TWO_HOURS = 2 * HOUR;
/** 10:00 in India: the moment the first sync of a booted phone ends. */
export const TEN = new Date('2026-12-09T10:00:00+05:30').getTime();
/**
 * The app is opened at 10:00 on a new phone and synced at once, so the first sync's tick is 0 on the work clock: a tick of
 * 0 is a tick (contract, "Answers to Test's questions", 3), and every case here runs on one.
 */
export const BOOT_AT = TEN;

/**
 * The helper's own reader of the fixture's `synced_tick`, by the rule of contract section 3 (null for null, '' and anything
 * that is not a finite number >= 0; 0 is a tick). The build's `parseTick` is tested in syncedTick.test.ts, not through this.
 */
function parseTick(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export const alertShown = jest.fn();
export const routerPush = jest.fn();
export const formFlushed = jest.fn(async () => undefined);
export interface ShownAlert { title: string; message: string; buttons: string[]; press(text: string): void }
/** The dialogs `showAlert` was asked to show, in order. */
export const alerts = (): ShownAlert[] =>
  alertShown.mock.calls.map(([title, message, buttons]) => {
    const list = (buttons ?? []) as { text: string; onPress?: () => void }[];
    return {
      title: title as string,
      message: message as string,
      buttons: list.map(button => button.text),
      press: (text: string) => list.find(button => button.text === text)?.onPress?.(),
    };
  });

export interface LimitPhone extends Omit<UnsentPhone, 'gate' | 'store'> {
  gate: { canStartWork(): LimitGate };
  store: {
    initUnsent(): Promise<void>;
    getUnsentSummary(): LimitSummary;
    subscribeUnsent(listener: () => void): () => void;
  };
  dialog: { refuseAtLimit(options?: { formOpen?: boolean }): boolean };
  clock: { workNow(): number };
  snapshot(): TickSnapshot;
  setSnapshot(patch: Partial<TickSnapshot>): void;
  setRole(role: LimitRole): void;
  offline(): Promise<void>;
  online(): Promise<void>;
  sync(trigger?: SyncTrigger): Promise<SyncOutcome>;
}

export interface BootLimitOptions {
  role?: LimitRole;
  /** false: the modules are loaded and the copy is not opened, nothing is started (the test does it in its own order). */
  start?: boolean;
  /** With `start`: run the first sync, which ends at `TEN` on a phone booted at `BOOT_AT`. */
  firstSync?: boolean;
}

/** The app's modules loaded over the phone's files, the role signed in. Fake timers must be on. */
export async function bootLimitPhone({ role = 'staff', start = true, firstSync = true }: BootLimitOptions = {}): Promise<LimitPhone> {
  jest.doMock('@/utils/alert', () => ({ showAlert: alertShown, askAlert: jest.fn() }));
  jest.doMock('expo-router', () => ({ router: { push: routerPush, back: jest.fn(), replace: jest.fn() } }));
  const phone = await bootUnsent();
  jest.doMock('@/features/unsent/useFormDraft', () => ({ ...jest.requireActual('@/features/unsent/useFormDraft'), flushFormDraft: formFlushed }));
  // The sync calls go to the fake feed, every other call to the facility's answers (`server`).
  const supabase = require('@/config/supabaseConfig') as Record<string, unknown>;
  const routed = async () => ({
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      if (name.startsWith('get_sync_')) return env.feed.rpc(name, args);
      server.calls.push({ name, args });
      return server.answers[name]?.(args) ?? NO_NETWORK;
    },
  });
  supabase.getAuthenticatedClient = routed;
  supabase.getSupabaseClient = routed;
  // react-redux is not transformed by this repo's Jest config; nothing here calls its hooks.
  jest.doMock('react-redux', () => ({ useSelector: () => undefined, useDispatch: () => () => undefined }));
  const { store } = require('@/store') as typeof import('@/store');
  const auth = require('@/store/slices/authSlice') as typeof import('@/store/slices/authSlice');
  const setRole = (next: LimitRole) => {
    store.dispatch(auth.setUserProfile({ id: 'profile-1', role: next, name: 'Asha Fictional' } as never));
  };
  setRole(role);
  phone.kinds.registerSendKind('testRecord', { lane: 'record', send: async () => ({ kind: 'transient' }) });
  const engine = phone.phone.engine;
  const result: LimitPhone = {
    ...phone,
    gate: phone.gate as unknown as LimitPhone['gate'],
    store: phone.store as unknown as LimitPhone['store'],
    dialog: require('@/features/unsent/limitDialog'),
    clock: require('@/features/unsent/workClock'),
    snapshot: () => phone.phone.syncStore.getSyncSnapshot() as TickSnapshot,
    setSnapshot: patch => phone.phone.syncStore.updateSyncSnapshot(patch as Partial<SyncSnapshot>),
    setRole,
    offline: async () => {
      await setReachable(false);
      engine.setCopyOffline(true);
    },
    online: async () => {
      await setReachable(true);
      engine.setCopyOffline(false);
    },
    sync: (trigger = 'reconnect') => engine.syncNow(trigger),
  };
  if (!start) return result;
  await result.store.initUnsent();
  if (!env.reachable) engine.setCopyOffline(true);
  await engine.startPhoneCopy();
  // Until the copy is open the snapshot has no tick and the limit reads "none": the cases assert only after this.
  expect(result.snapshot().copyOpen).toBe(true);
  if (firstSync) {
    await jest.advanceTimersByTimeAsync(TEN - Date.now());
    expect(await result.sync('open')).toBe('done');
  }
  return result;
}

/** A phone with a warehouse on its server, opened at `BOOT_AT` and synced at 10:00. */
export async function syncedAtTen(options: Omit<BootLimitOptions, 'start' | 'firstSync'> = {}): Promise<LimitPhone> {
  seedWarehouse();
  return bootLimitPhone(options);
}

/** A kill and reopen: the modules are loaded again over the phone's files, the copy is opened, no sync runs. */
export const reopen = (options: Omit<BootLimitOptions, 'start' | 'firstSync'> = {}): Promise<LimitPhone> =>
  bootLimitPhone({ ...options, firstSync: false });

/** The tick the copy's file holds (`meta.synced_tick`), read as the build reads it; null when there is none. */
export async function tickInCopy(phone: LimitPhone): Promise<number | null> {
  const db = await phone.phone.copyDb.openCopy((await phone.phone.scope())!);
  const [row] = await db.all<{ v: string }>("SELECT v FROM meta WHERE k = 'synced_tick'");
  return parseTick(row?.v ?? null);
}

/** One statement on the phone copy's file (a test that takes the tick out of it). */
export async function runOnCopy(phone: LimitPhone, sql: string): Promise<void> {
  const db = await phone.phone.copyDb.openCopy((await phone.phone.scope())!);
  await db.run(sql);
}

/** The bar's view for the phone's state now: the real `deriveStatusBar` over the real summary and snapshot. */
export function barOf(phone: LimitPhone, patch: { offline: boolean }) {
  const { deriveStatusBar } = require('@/features/phone-copy/statusBarState') as typeof import('@/features/phone-copy/statusBarState');
  const snapshot = phone.snapshot();
  return deriveStatusBar({
    phase: snapshot.phase,
    loading: snapshot.running === 'first-load',
    offline: patch.offline,
    current: snapshot.current,
    lastRunFailed: snapshot.lastRunFailed,
    asOf: snapshot.asOf === null ? null : Date.parse(snapshot.asOf),
    storageLow: snapshot.storageLow,
    unsent: phone.store.getUnsentSummary(),
    running: snapshot.running !== null,
  });
}
