/**
 * WH-576 slice 1 (contract sections 0.1 to 0.3, 3 and 7, and "Answers to Test's questions" 1 and 3; case E16): each finished
 * sync notes the work clock's reading (the "synced tick") in the copy's `meta`, in the same write as `as_of`, and publishes
 * it as `SyncSnapshot.syncedTick`. A tick of 0 is a tick. The write waits for the work clock to start, for at most
 * `WORK_TICK_WAIT_MS` (5 s). Nothing reads the tick in this slice.
 *
 * Real: the sync engine, the copy, the unsent store and its work clock. Faked at the edge: the server's answers to the sync
 * calls (fakeFeed.ts), expo-sqlite, files, NetInfo, AppState, the signed-in person, the phone's clock (Jest's fake timers).
 */
import { eraseEverything, env, metaOf, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { failStatement } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { seedWarehouse } from '@/tests/phoneCopy/grnDataset';
import { clearPlannedFailures, server } from '@/tests/unsent/unsentPhone';
import { BOOT_AT, bootLimitPhone, HOUR, MIN, reopen, syncedAtTen, tickInCopy, TWO_HOURS } from '@/tests/unsent/recordLimitPhone';

const advance = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const moveWall = (ms: number) => jest.setSystemTime(Date.now() + ms);
/** `WORK_TICK_WAIT_MS` as a number of the test's own (the constant is asserted once, below). */
const FIVE_SECONDS = 5000;
/** The first statement of opening the unsent file (unsentDb.ts `openFile`); the copy's file never runs it. */
const UNSENT_FILE_OPEN = /synchronous = FULL; PRAGMA foreign_keys = OFF/;

beforeEach(() => { jest.useFakeTimers({ now: BOOT_AT }); resetEnv(); files.reset(); server.reset(); });
afterEach(async () => {
  clearPlannedFailures();
  await jest.advanceTimersByTimeAsync(50);
  await eraseEverything();
  await jest.advanceTimersByTimeAsync(50);
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe('the constants of the work clock (section 3)', () => {
  it('RECORD_LIMIT_MS is 2 hours, under its new name, and WORK_TICK_WAIT_MS is 5 seconds', async () => {
    const phone = await syncedAtTen();
    const clock = phone.clock as unknown as { RECORD_LIMIT_MS: number; WORK_TICK_WAIT_MS: number };
    expect(clock.RECORD_LIMIT_MS).toBe(TWO_HOURS);
    expect(clock.WORK_TICK_WAIT_MS).toBe(FIVE_SECONDS);
  });
});

describe('the tick as the copy keeps it (`parseTick`, section 3)', () => {
  it('0 is a tick; missing, empty, not a number, negative and not finite are none', async () => {
    // The build's own function: a named export of `@/features/phone-copy/syncEngine`, the module the harness loads.
    const { parseTick } = (await bootLimitPhone({ start: false })).phone.engine;
    expect(parseTick('0')).toBe(0);
    expect(parseTick('2400000')).toBe(2_400_000);
    for (const raw of [null, '', ' ', 'soon', '-1', 'Infinity', 'NaN']) expect(parseTick(raw)).toBeNull();
  });
});

describe('a finished sync notes the synced tick (sections 0.1, 0.3 and 3)', () => {
  it('a sync that ends at work clock 0 writes the tick 0 with `as_of`, and publishes 0, not null', async () => {
    const phone = await syncedAtTen();
    // A new phone, synced the moment the app opened: the work clock reads 0.
    expect(phone.clock.workNow()).toBe(0);
    expect(await metaOf(phone.phone, 'as_of')).toBe(env.feed.asOf);
    expect(await metaOf(phone.phone, 'synced_tick')).toBe('0');
    expect(phone.snapshot().syncedTick).toBe(0);
  });

  it('after a kill a tick of 0 is read back from the copy as 0, not as none', async () => {
    const first = await syncedAtTen();
    await first.offline();
    await advance(20 * MIN);
    const phone = await reopen();
    expect(phone.snapshot()).toMatchObject({ phase: 'ready', copyOpen: true, syncedTick: 0 });
  });

  it('each later sync that ends well moves the tick to the work clock of that moment, an integer', async () => {
    const phone = await syncedAtTen();
    await advance(40 * MIN);
    expect(await phone.sync('interval')).toBe('done');
    expect(phone.snapshot().syncedTick).toBe(40 * MIN);
    expect(await metaOf(phone.phone, 'synced_tick')).toBe(String(40 * MIN));
  });

  it('a sync that fails leaves the tick of the last finished one', async () => {
    const phone = await syncedAtTen();
    await advance(40 * MIN);
    expect(await phone.sync('interval')).toBe('done');
    await advance(20 * MIN);
    env.feed.failWhen = call => call.name === 'get_sync_changes';
    expect(await phone.sync('interval')).toBe('failed');
    expect(phone.snapshot().syncedTick).toBe(40 * MIN);
    expect(await tickInCopy(phone)).toBe(40 * MIN);
  });

  it('after a kill a later tick is read back from the copy when it is opened, with no sync', async () => {
    const first = await syncedAtTen();
    await advance(40 * MIN);
    expect(await first.sync('interval')).toBe('done');
    await first.offline();
    await advance(20 * MIN);
    const phone = await reopen();
    expect(phone.snapshot()).toMatchObject({ phase: 'ready', syncedTick: 40 * MIN });
  });

  it('the tick goes with the copy: a phone whose copy was erased has none (section 7)', async () => {
    const phone = await syncedAtTen();
    expect(await tickInCopy(phone)).toBe(0);
    await phone.phone.copyDb.eraseCopy();
    const next = await reopen();
    expect(next.snapshot().syncedTick ?? null).toBeNull();
    expect(await tickInCopy(next)).toBeNull();
  });
});

describe('E16: a sync that finishes before the work clock has started', () => {
  it('E16: the tick written is a real reading of the started clock (the write waited for it)', async () => {
    seedWarehouse();
    // An earlier run of the app leaves a ledger: 10 minutes on the work clock, then the phone is off for an hour.
    const earlier = await bootLimitPhone({ firstSync: false });
    await earlier.offline();
    await advance(10 * MIN);
    moveWall(HOUR);
    // This run: the copy is opened and its sync begins before `initUnsent` has started the clock.
    await earlier.online();
    const phone = await bootLimitPhone({ start: false });
    await phone.phone.engine.startPhoneCopy();
    const run = phone.sync('open');
    await phone.store.initUnsent();
    expect(await run).toBe('done');
    // The started clock reads the ledger's 10 minutes plus the hour away; a clock read before its start knows neither.
    const tick = phone.snapshot().syncedTick;
    expect(tick).toBeGreaterThanOrEqual(70 * MIN);
    expect(tick).toBeLessThanOrEqual(phone.clock.workNow());
    expect(Number.isInteger(tick)).toBe(true);
    expect(await tickInCopy(phone)).toBe(tick);
  });

  it('E16: the clock starting inside the 5 seconds: the sync ends then, with the tick of the started clock', async () => {
    seedWarehouse();
    const phone = await bootLimitPhone({ start: false });
    await phone.phone.engine.startPhoneCopy();
    let outcome: string | null = null;
    const run = phone.sync('open').then(result => { outcome = result; return result; });
    await advance(FIVE_SECONDS - 1000);
    expect(outcome).toBeNull();
    await phone.store.initUnsent();
    await advance(0);
    expect(await run).toBe('done');
    // A new phone: the clock starts from 0.
    expect(phone.snapshot().syncedTick).toBe(0);
    expect(await metaOf(phone.phone, 'synced_tick')).toBe('0');
  });

  it('E16: `initUnsent` never called: the sync is still waiting just before 5 seconds, and ends at 5 seconds with `as_of` written and no tick', async () => {
    seedWarehouse();
    const phone = await bootLimitPhone({ start: false });
    await phone.phone.engine.startPhoneCopy();
    let outcome: string | null = null;
    const run = phone.sync('open').then(result => { outcome = result; return result; });
    await advance(FIVE_SECONDS - 1);
    expect(outcome).toBeNull();
    await advance(1);
    expect(await run).toBe('done');
    expect(phone.snapshot()).toMatchObject({ phase: 'ready', asOf: env.feed.asOf });
    expect(await metaOf(phone.phone, 'as_of')).toBe(env.feed.asOf);
    expect(await metaOf(phone.phone, 'synced_tick')).toBeNull();
    expect(phone.snapshot().syncedTick ?? null).toBeNull();
  });

  it('E16: with the unsent file unopenable the sync ends at once (no 5 seconds), writes no tick and keeps the old one', async () => {
    const first = await syncedAtTen();
    await advance(40 * MIN);
    expect(await first.sync('interval')).toBe('done');
    expect(first.snapshot().syncedTick).toBe(40 * MIN);
    await advance(30 * MIN);
    for (let i = 0; i < 40; i += 1) failStatement(UNSENT_FILE_OPEN, new Error('database disk image is malformed'));
    const phone = await reopen();
    expect(phone.store.getUnsentSummary().unreadable).toBe(true);
    // No timer is advanced: the failed start answers `null` at once.
    expect(await phone.sync('open')).toBe('done');
    expect(await metaOf(phone.phone, 'as_of')).toBe(env.feed.asOf);
    expect(await tickInCopy(phone)).toBe(40 * MIN);
    expect(phone.snapshot().syncedTick).toBe(40 * MIN);
  });
});
