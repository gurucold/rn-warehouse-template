/**
 * WH-301 slice 1 (updated WH-576; cases C1-C8): the 2-hour work clock. Under WH-576 it runs from the last finished sync
 * (`synced_tick`), survives a kill, a reboot and a changed phone clock, and when the phone cannot tell, the limit counts
 * as passed until the next finished sync. Another person's items never count.
 *
 * Real: the unsent store, queue, work clock, phone-copy sync engine and gate. Faked at the edge: the phone's clock
 * (Jest's fake timers: `Date.now` is the wall clock and is set with `setSystemTime`; `performance.now` is the monotonic
 * clock and moves only with time passing), expo-sqlite, files, NetInfo, AppState, the signed-in person, feed answers.
 */
import { eraseEverything, env, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { seedWarehouse } from '@/tests/phoneCopy/grnDataset';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { bootUnsent, rawRun, restart, server } from '@/tests/unsent/unsentPhone';

const MIN = 60_000;
const HOUR = 60 * MIN;
const START = new Date('2026-11-26T09:00:00+05:30');
const waits = { kind: 'testRecord', body: { lines: [{ item: 'Potato', bags: 40 }] }, what: 'GRN for Asha Fictional Traders' };
const advance = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const wall = () => Date.now();
const moveWall = (ms: number) => jest.setSystemTime(wall() + ms);

type Unsent = Awaited<ReturnType<typeof restart>>;
const routeFeed = () => {
  const supabase = require('@/config/supabaseConfig') as Record<string, unknown>;
  const routed = async () => ({
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      if (name.startsWith('get_sync_')) return env.feed.rpc(name, args);
      server.calls.push({ name, args });
      return server.answers[name]?.(args) ?? { data: null, error: { message: 'No internet connection', code: 'NETWORK' } };
    },
  });
  supabase.getAuthenticatedClient = routed;
  supabase.getSupabaseClient = routed;
  jest.doMock('react-redux', () => ({ useSelector: () => undefined, useDispatch: () => () => undefined }));
  const { store } = require('@/store') as typeof import('@/store');
  const auth = require('@/store/slices/authSlice') as typeof import('@/store/slices/authSlice');
  store.dispatch(auth.setUserProfile({ id: 'profile-1', role: 'staff', name: 'Asha Fictional' } as never));
};
async function start(syncFirst = true): Promise<Unsent> {
  seedWarehouse();
  const phone = await bootUnsent();
  routeFeed();
  phone.kinds.registerSendKind('testRecord', { lane: 'record', send: async () => ({ kind: 'transient' }) });
  await phone.store.initUnsent();
  await phone.phone.engine.startPhoneCopy();
  if (syncFirst) expect(await phone.phone.engine.syncNow('open')).toBe('done');
  return phone;
}
async function kill(): Promise<Unsent> {
  const phone = await restart();
  routeFeed();
  phone.kinds.registerSendKind('testRecord', { lane: 'record', send: async () => ({ kind: 'transient' }) });
  await phone.phone.engine.startPhoneCopy();
  return phone;
}

beforeEach(() => { jest.useFakeTimers({ now: START }); resetEnv(); files.reset(); server.reset(); });
afterEach(async () => { jest.useRealTimers(); await eraseEverything(); });

describe('C1: the limit is 2 hours, to the second', () => {
  it('a new record can be started at 1:59:59 after the last finished sync and not at 2:00:00', async () => {
    const phone = await start();
    await advance(2 * HOUR - 1000);
    expect(phone.gate.canStartWork()).toEqual({ ok: true });
    expect(phone.store.getUnsentSummary().limitReached).toBe(false);
    await advance(1000);
    expect(phone.gate.canStartWork()).toEqual({ ok: false, count: 0, unreadable: false });
    expect(phone.store.getUnsentSummary().limitReached).toBe(true);
  });

  it('starts with the first sync, not with the app: online with no copy, no limit however long the app runs', async () => {
    const phone = await start(false);
    await advance(5 * HOUR);
    expect(phone.gate.canStartWork()).toEqual({ ok: true });
    expect(phone.store.getUnsentSummary().count).toBe(0);
  });

  it('counts from the last finished sync: an item saved later does not restart it, and a finished sync does', async () => {
    const phone = await start();
    await advance(100 * MIN);
    await phone.queue.enqueue(waits);
    await advance(20 * MIN);
    expect(phone.gate.canStartWork()).toEqual({ ok: false, count: 1, unreadable: false });
    expect(await phone.phone.engine.syncNow('reconnect')).toBe('done');
    expect(phone.gate.canStartWork()).toEqual({ ok: true });
  });
});

describe('C2: the phone clock changed while the app runs', () => {
  it('a wall clock set back an hour does not stop the elapsed time growing', async () => {
    const phone = await start();
    await advance(30 * MIN);
    moveWall(-HOUR);
    await advance(90 * MIN);
    expect(phone.gate.canStartWork()).toEqual({ ok: false, count: 0, unreadable: false });
  });

  it('a wall clock set forward an hour does not make the elapsed time jump while the app runs', async () => {
    const phone = await start();
    await advance(30 * MIN);
    moveWall(HOUR);
    await advance(MIN);
    expect(phone.gate.canStartWork()).toEqual({ ok: true });
  });
});

describe('C3 to C5: the app was killed, or the phone restarted', () => {
  it('a restart with the wall clock 10 minutes behind where it was: the limit counts as passed (cannot tell)', async () => {
    await start();
    await advance(10 * MIN);
    moveWall(-10 * MIN);
    const phone = await kill();
    expect(phone.gate.canStartWork().ok).toBe(false);
    expect(phone.store.getUnsentSummary().limitReached).toBe(true);
  });

  it('a restart with the wall clock 4 minutes behind (a correction): nothing changes, the elapsed time is what it was', async () => {
    await start();
    await advance(10 * MIN);
    moveWall(-4 * MIN);
    const phone = await kill();
    const gate = phone.gate.canStartWork();
    expect(gate).toEqual({ ok: true });
    await advance(110 * MIN - 1000);
    expect(phone.gate.canStartWork()).toEqual({ ok: true });
    await advance(1000);
    expect(phone.gate.canStartWork().ok).toBe(false);
  });

  it('a restart three hours later (the phone was off): the limit has passed', async () => {
    await start();
    await advance(10 * MIN);
    moveWall(3 * HOUR);
    const phone = await kill();
    expect(phone.gate.canStartWork()).toEqual({ ok: false, count: 0, unreadable: false });
  });

  it('a restart one hour later counts that hour (a phone clock moved forward counts, the safe side)', async () => {
    await start();
    await advance(10 * MIN);
    moveWall(HOUR);
    const phone = await kill();
    expect(phone.gate.canStartWork()).toEqual({ ok: true });
    await advance(50 * MIN);
    expect(phone.gate.canStartWork().ok).toBe(false);
  });

  it('the clock ledger missing or damaged while own items exist: the limit counts as passed', async () => {
    const first = await start();
    await first.queue.enqueue(waits);
    await advance(MIN);
    await rawRun("DELETE FROM meta WHERE key = 'clock'");
    const phone = await kill();
    expect(phone.gate.canStartWork().ok).toBe(false);
  });
});

describe('C6: when the phone could not tell, and a sync finishes', () => {
  it('the unknown clears when a sync finishes, even while an own item is still unsent', async () => {
    const first = await start();
    await first.queue.enqueue(waits);
    await advance(10 * MIN);
    moveWall(-10 * MIN);
    const phone = await kill();
    expect(phone.gate.canStartWork().ok).toBe(false);
    expect(await phone.phone.engine.syncNow('reconnect')).toBe('done');
    expect(phone.store.getUnsentSummary().count).toBe(1);
    expect(phone.gate.canStartWork()).toEqual({ ok: true });
    expect(phone.store.getUnsentSummary().limitReached).toBe(false);
  });
});

describe('C7: only the signed-in person\'s work counts', () => {
  it("another person's old unsent items neither count nor stop this person", async () => {
    const first = await start();
    await first.queue.enqueue(waits);
    await advance(3 * HOUR);
    expect(first.gate.canStartWork().ok).toBe(false);
    env.subject = 'user-2';
    const phone = await kill();
    expect(await phone.phone.engine.syncNow('open')).toBe('done');
    expect(phone.gate.canStartWork()).toEqual({ ok: true });
    expect(phone.store.getUnsentSummary()).toMatchObject({ count: 0, limitReached: false });
    expect(phone.gate.accountActionAllowed()).toEqual({ ok: true });
  });
});

describe('C8: the time to send by', () => {
  it('is the last sync time plus 2 hours, on an unchanged clock', async () => {
    const phone = await start();
    const syncedAt = wall();
    await advance(37 * MIN);
    const sendBy = phone.store.getUnsentSummary().sendBy;
    expect(Math.abs(sendBy - (syncedAt + 2 * HOUR))).toBeLessThanOrEqual(1000);
  });
});
