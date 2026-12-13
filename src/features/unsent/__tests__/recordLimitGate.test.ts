/**
 * WH-576 slice 4 (contract sections 1, 3 and 5; card acceptance checks 1, 3, 4 and 6; cases A1a, A1b, A3, A4, A4b, A6, E1 to
 * E13 and E15): recording stops 2 hours after the last finished sync, whatever is unsent, and a finished sync is the only
 * thing that opens it again. The clock is the work clock: it survives a kill, and when the phone cannot tell, the limit
 * counts as reached.
 *
 * Real: the sync engine and the copy, the unsent store, queue, send engine, work clock, gate and `refuseAtLimit`, i18n, the
 * auth slice, `deriveStatusBar`. Faked at the edge (src/tests/unsent/recordLimitPhone.ts): the server's answers, expo-sqlite,
 * files, NetInfo, AppState, the phone's clock (Jest's fake timers: `Date.now` is the wall clock and is set with
 * `setSystemTime`; `performance.now` is the monotonic clock and moves only with time passing), the dialog and the router
 * (what they were asked to show), and `flushFormDraft` (asked or not).
 *
 * A kill is `reopen()` (modules loaded again over the phone's files); the phone clock is moved while the app is dead by
 * `jest.setSystemTime` with no timer advanced.
 */
import { eraseEverything, env, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { failStatement } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { seedWarehouse } from '@/tests/phoneCopy/grnDataset';
import { clearPlannedFailures, rawRows, rawRun, server } from '@/tests/unsent/unsentPhone';
import {
  alerts, alertShown, barOf, BOOT_AT, bootLimitPhone, formFlushed, HOUR, MIN, reopen, routerPush, runOnCopy, syncedAtTen, TEN,
  TWO_HOURS, type LimitPhone,
} from '@/tests/unsent/recordLimitPhone';

const SECOND = 1000;
const TWELVE = TEN + TWO_HOURS;
const advance = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const moveWall = (ms: number) => jest.setSystemTime(Date.now() + ms);
const waits = { kind: 'testRecord', body: { lines: [{ item: 'Potato', bags: 40 }] }, what: 'GRN for Asha Fictional Traders' };
const OPEN = { ok: true };
const STOPPED = { ok: false, count: 0, unreadable: false };
const summary = (phone: LimitPhone) => phone.store.getUnsentSummary();
/** The time to record by is told to the second (the summary keeps the same object within a second). */
const expectRecordBy = (phone: LimitPhone, time: number) => expect(Math.abs(summary(phone).sendBy - time)).toBeLessThanOrEqual(SECOND);

const TITLE = 'Connect to record more';
const MESSAGE_UPDATED = 'This phone has not been updated for over 2 hours. Connect to the internet, then you can record more.';
const MESSAGE_ONE = 'This phone has not been updated for over 2 hours, and 1 item is not sent. Connect and send it, then you can record more.';
const FORM_KEPT = 'Your form is kept. Finish it after connecting.';
const UNREADABLE_TITLE = "Can't record right now";
const UNREADABLE = "Couldn't read this phone's unsent entries. Close the app and open it again.";
/** The first statement of opening the unsent file (unsentDb.ts `openFile`); the copy's file never runs it. */
const UNSENT_FILE_OPEN = /synchronous = FULL; PRAGMA foreign_keys = OFF/;

beforeEach(() => {
  jest.useFakeTimers({ now: BOOT_AT });
  resetEnv(); files.reset(); server.reset();
  alertShown.mockClear(); routerPush.mockClear(); formFlushed.mockClear();
});
afterEach(async () => {
  clearPlannedFailures();
  // A send pass still running ends by setting a retry timer: let it end on the fake clock, then drop what is left.
  await jest.advanceTimersByTimeAsync(50);
  await eraseEverything();
  await jest.advanceTimersByTimeAsync(50);
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe('A1: synced at 10:00, the connection off, nothing unsent', () => {
  it('A1a: at 11:59 recording is open, to record by 12:00, and the bar says so on line 2, neutral', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(119 * MIN);
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    expect(phone.dialog.refuseAtLimit()).toBe(false);
    expect(summary(phone)).toMatchObject({ count: 0, limitReached: false });
    expectRecordBy(phone, TWELVE);
    const bar = barOf(phone, { offline: true });
    expect(bar).toMatchObject({ row: 3, tone: 'neutral', limit: false });
    expect(bar.line2).toMatchObject({ key: 'recordBy', count: 0 });
    expect(Math.abs(bar.line2!.time! - TWELVE)).toBeLessThanOrEqual(SECOND);
    expect(alertShown).not.toHaveBeenCalled();
  });

  it('A1a/A1b: open at 1 h 59 min 59 s after the sync, stopped at 2 h 00 min 00 s', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(TWO_HOURS - SECOND);
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    expect(summary(phone).limitReached).toBe(false);
    await advance(SECOND);
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
    expect(summary(phone)).toMatchObject({ count: 0, limitReached: true, sendBy: 0 });
  });

  it('A1b: at 12:01 the dialog is "Connect to record more" with the nothing-unsent message and Close alone; nothing opens', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(121 * MIN);
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
    expect(phone.dialog.refuseAtLimit()).toBe(true);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toMatchObject({ title: TITLE, message: MESSAGE_UPDATED, buttons: ['Close'] });
    alerts()[0].press('Close');
    expect(routerPush).not.toHaveBeenCalled();
    expect(formFlushed).not.toHaveBeenCalled();
  });

  it('A1b: at 12:01 the bar is critical with the clock icon and line 2 `updateLimit`', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(121 * MIN);
    const bar = barOf(phone, { offline: true });
    expect(bar).toMatchObject({ row: 3, limit: true, tone: 'critical', icon: 'clock-alert-outline' });
    expect(bar.line2).toEqual({ key: 'updateLimit', count: 0 });
  });
});

describe('A3: the connection is back', () => {
  it('A3: still refused while the sync runs; open again when it ends, with no restart, and the listeners are told', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(121 * MIN);
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
    const listener = jest.fn();
    phone.store.subscribeUnsent(listener);

    const answer = env.feed.hold(call => call.name === 'get_sync_changes');
    await phone.online();
    const run = phone.sync('reconnect');
    await answer.opened;
    // Connected, the sync on its way: recording is still stopped (acceptance check 3 says "after the sync").
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
    expect(phone.dialog.refuseAtLimit()).toBe(true);
    listener.mockClear();

    answer.release();
    expect(await run).toBe('done');
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    expect(summary(phone)).toMatchObject({ limitReached: false });
    expectRecordBy(phone, Date.now() + TWO_HOURS);
    expect(listener).toHaveBeenCalled();
    expect(phone.dialog.refuseAtLimit()).toBe(false);
  });

  it('A3: a sync that fails opens nothing', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(121 * MIN);
    await phone.online();
    env.feed.failWhen = call => call.name === 'get_sync_changes';
    expect(await phone.sync('reconnect')).toBe('failed');
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
  });
});

describe('A4: an item recorded before the limit', () => {
  it('A4: recorded at 11:30, it is still unsent at 12:01; the dialog and the bar give the count; it is sent when the connection returns', async () => {
    const phone = await syncedAtTen();
    phone.kinds.registerSendKind('testRecord', { lane: 'record', send: async () => { server.calls.push({ name: 'save_test', args: {} }); return { kind: 'sent', result: { number: 'GRN 7' } }; } });
    await phone.offline();
    await advance(90 * MIN);
    const { id } = await phone.queue.enqueue(waits);
    await advance(31 * MIN);

    expect(await phone.queue.listItems()).toMatchObject([{ id, state: 'saved' }]);
    expect(summary(phone)).toMatchObject({ count: 1, limitReached: true });
    expect(phone.gate.canStartWork()).toEqual({ ok: false, count: 1, unreadable: false });
    expect(phone.dialog.refuseAtLimit()).toBe(true);
    expect(alerts()[0]).toMatchObject({ title: TITLE, message: MESSAGE_ONE, buttons: ['Unsent items', 'Close'] });
    alerts()[0].press('Unsent items');
    expect(routerPush).toHaveBeenCalledWith('/unsent-items');
    expect(barOf(phone, { offline: true }).line2).toEqual({ key: 'unsentLimit', count: 1 });
    expect(server.calls).toHaveLength(0);

    await phone.online();
    await phone.engine.sendNow('reconnect');
    await advance(SECOND);
    expect(server.calls.filter(call => call.name === 'save_test')).toHaveLength(1);
    expect(summary(phone).count).toBe(0);
    // Nothing was dropped by the limit: the one row recorded is the one row sent.
    expect((await rawRows('items')).map(row => row.id)).toEqual([id]);
  });

  it('A4b: recorded at 11:30, at 11:45 the bar says to send it by 12:00 (last sync + 2 h), not 13:30', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(90 * MIN);
    await phone.queue.enqueue(waits);
    await advance(15 * MIN);
    expect(summary(phone)).toMatchObject({ count: 1, limitReached: false });
    expectRecordBy(phone, TWELVE);
    const bar = barOf(phone, { offline: true });
    expect(bar.line2).toMatchObject({ key: 'unsent', count: 1 });
    expect(Math.abs(bar.line2!.time! - TWELVE)).toBeLessThanOrEqual(SECOND);
    // And the item does not move the limit: recording stops at 12:00.
    await advance(15 * MIN);
    expect(phone.gate.canStartWork()).toEqual({ ok: false, count: 1, unreadable: false });
  });

  it('A4: sending the unsent items does not, by itself, open recording again: only a finished sync does', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(90 * MIN);
    const { id } = await phone.queue.enqueue(waits);
    await advance(31 * MIN);
    await phone.queue.deleteItem(id);
    expect(summary(phone).count).toBe(0);
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
  });
});

describe('A6: online, nothing changes', () => {
  it('A6: a sync every 45 s for 3 hours, nothing unsent: never refused, no dialog, no bar', async () => {
    const phone = await syncedAtTen();
    for (let run = 0; run < (3 * HOUR) / (45 * SECOND); run += 1) {
      await advance(45 * SECOND);
      expect(await phone.sync('interval')).toBe('done');
      expect(phone.gate.canStartWork()).toEqual(OPEN);
    }
    expect(phone.dialog.refuseAtLimit()).toBe(false);
    expect(alertShown).not.toHaveBeenCalled();
    const bar = barOf(phone, { offline: false });
    expect(bar).toMatchObject({ line2: null, limit: false, tone: 'neutral' });
    const { deriveBarNeed } = require('@/features/phone-copy/statusBarState') as typeof import('@/features/phone-copy/statusBarState');
    expect(['quiet', 'hold']).toContain(deriveBarNeed({ customer: false, pending: false, openShown: false, phase: 'ready', view: bar, slowUpdate: false }));
    // Each finished sync restarts the 2 hours: they now run from the last one, three hours after the first.
    expectRecordBy(phone, TEN + 3 * HOUR + TWO_HOURS);
  });
});

describe('E1 to E5: a kill, and the phone clock', () => {
  it('E1: killed at 11:00 and opened at 11:30: still to record by 12:00, and stopped at 12:00', async () => {
    const first = await syncedAtTen();
    await first.offline();
    await advance(HOUR);
    moveWall(30 * MIN);
    const phone = await reopen();
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    expectRecordBy(phone, TWELVE);
    await advance(30 * MIN - SECOND);
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    await advance(SECOND);
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
  });

  it('E2: opened with the clock set back 10 minutes: stopped at once (cannot tell), and a finished sync clears it', async () => {
    const first = await syncedAtTen();
    await first.offline();
    await advance(10 * MIN);
    moveWall(-10 * MIN);
    const phone = await reopen();
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
    expect(summary(phone)).toMatchObject({ limitReached: true, count: 0 });
    await phone.online();
    expect(await phone.sync('reconnect')).toBe('done');
    expect(phone.gate.canStartWork()).toEqual(OPEN);
  });

  it('E3: opened with the clock 4 minutes back (a correction): not stopped, and no time is added', async () => {
    const first = await syncedAtTen();
    await first.offline();
    await advance(10 * MIN);
    moveWall(-4 * MIN);
    const phone = await reopen();
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    // 10 minutes are used, no more: 110 minutes are left.
    await advance(110 * MIN - SECOND);
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    await advance(SECOND);
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
  });

  it('E4: the clock moved 3 hours forward while the app runs: not stopped; the 2 hours still run on time passed', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(30 * MIN);
    moveWall(3 * HOUR);
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    expect(summary(phone).limitReached).toBe(false);
    await advance(90 * MIN - SECOND);
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    await advance(SECOND);
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
  });

  it('E4: the clock set back an hour while the app runs has no effect either', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(30 * MIN);
    moveWall(-HOUR);
    await advance(90 * MIN - SECOND);
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    await advance(SECOND);
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
  });

  it('E5: opened with the clock 3 hours on (the app was closed): stopped, the whole gap counts', async () => {
    const first = await syncedAtTen();
    await first.offline();
    await advance(10 * MIN);
    moveWall(3 * HOUR);
    const phone = await reopen();
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
  });

  it('E5: opened one hour on: that hour counts, and recording stops 50 minutes later', async () => {
    const first = await syncedAtTen();
    await first.offline();
    await advance(10 * MIN);
    moveWall(HOUR);
    const phone = await reopen();
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    await advance(50 * MIN - SECOND);
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    await advance(SECOND);
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
  });
});

describe('E6, E7: no tick', () => {
  it('E6: a phone with no copy (empty, cut off): gate refuses while offline (R5), no time to record by, no `recordBy` line', async () => {
    seedWarehouse();
    await bootLimitPhone({ firstSync: false }).then(async phone => {
      await phone.offline();
      await advance(5 * HOUR);
      expect(phone.snapshot().phase).toBe('empty');
      expect(phone.gate.canStartWork()).toEqual(STOPPED);
      expect(summary(phone)).toMatchObject({ limitReached: false, sendBy: 0 });
      expect(barOf(phone, { offline: true }).line2).toBeNull();
      // Control: online before a sync is open; once its first sync ends, the 2 hours run from that moment.
      await phone.online();
      expect(phone.gate.canStartWork()).toEqual(OPEN);
      expect(await phone.sync('open')).toBe('done');
      expectRecordBy(phone, Date.now() + TWO_HOURS);
    });
  });

  it('E6: the first load running (stage 1, online): no limit and no time to record by until that load ends', async () => {
    seedWarehouse();
    const phone = await bootLimitPhone({ firstSync: false });
    const page = env.feed.hold(call => call.name === 'get_sync_page' && call.args.p_entity === 'goodsreceived');
    const run = phone.sync('open');
    await page.opened;
    expect(phone.snapshot().phase).toBe('stage1');
    // (No hours pass here: a page held longer than the request's own time limit would fail the load.)
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    expect(summary(phone)).toMatchObject({ limitReached: false, sendBy: 0 });
    expect(barOf(phone, { offline: false }).line2).toBeNull();
    page.release();
    expect(await run).toBe('done');
    expectRecordBy(phone, Date.now() + TWO_HOURS);
  });

  it('E7: a ready copy with no tick (an install upgraded with no connection): stopped until its first sync ends', async () => {
    const first = await syncedAtTen();
    await runOnCopy(first, "DELETE FROM meta WHERE k = 'synced_tick'");
    await first.offline();
    const phone = await reopen();
    expect(phone.snapshot()).toMatchObject({ phase: 'ready' });
    expect(phone.snapshot().syncedTick ?? null).toBeNull();
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
    expect(summary(phone)).toMatchObject({ limitReached: true, sendBy: 0 });
    expect(phone.dialog.refuseAtLimit()).toBe(true);
    expect(alerts()[0]).toMatchObject({ title: TITLE, message: MESSAGE_UPDATED, buttons: ['Close'] });
    await phone.online();
    expect(await phone.sync('reconnect')).toBe('done');
    expect(phone.gate.canStartWork()).toEqual(OPEN);
  });
});

describe('E8, E10: who the limit is for', () => {
  it('E8: with the offline feature off an old tick stops nothing, and the unsent-only bar says nothing of it', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(3 * HOUR);
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
    phone.setSyncCapability(false);
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    expect(summary(phone)).toMatchObject({ limitReached: false, sendBy: 0 });
    const { deriveUnsentLine } = require('@/features/phone-copy/statusBarState') as typeof import('@/features/phone-copy/statusBarState');
    expect(deriveUnsentLine(summary(phone), true, { sending: false })).toBeNull();
  });

  it('E10: a customer account with a ready copy and a tick 3 hours old is not stopped; a staff member with the same tick is', async () => {
    seedWarehouse();
    const phone = await bootLimitPhone({ role: 'customer', firstSync: false });
    await advance(MIN);
    phone.setSnapshot({ phase: 'ready', feature: 'on', syncedTick: phone.clock.workNow() });
    await advance(3 * HOUR);
    expect(summary(phone)).toMatchObject({ limitReached: false });
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    phone.setRole('staff');
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
  });

  it.each(['admin', 'supervisor', 'staff'] as const)('E10: %s is stopped at 2 hours', async role => {
    const phone = await syncedAtTen({ role });
    await phone.offline();
    await advance(TWO_HOURS - SECOND);
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    await advance(SECOND);
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
  });
});

describe('E9: the unsent file cannot be read', () => {
  async function unreadablePhone(): Promise<LimitPhone> {
    const first = await syncedAtTen();
    await first.offline();
    await advance(10 * MIN);
    for (let i = 0; i < 40; i += 1) failStatement(UNSENT_FILE_OPEN, new Error('database disk image is malformed'));
    return reopen();
  }

  it('E9: the gate says stopped, count 0, unreadable; the bar says the file could not be read', async () => {
    const phone = await unreadablePhone();
    expect(phone.gate.canStartWork()).toEqual({ ok: false, count: 0, unreadable: true });
    const bar = barOf(phone, { offline: true });
    expect(bar).toMatchObject({ limit: true, tone: 'critical' });
    expect(bar.line2).toEqual({ key: 'unsentUnreadable', count: 0 });
  });

  it('E9: the dialog is "Can\'t record right now" with the bar\'s sentence and Close alone', async () => {
    const phone = await unreadablePhone();
    expect(phone.dialog.refuseAtLimit()).toBe(true);
    expect(alerts()[0]).toMatchObject({ title: UNREADABLE_TITLE, message: UNREADABLE, buttons: ['Close'] });
    expect(routerPush).not.toHaveBeenCalled();
  });

  it('E9: with a form open the message is the same, with nothing added (the form cannot be promised as kept); the save is still tried', async () => {
    const phone = await unreadablePhone();
    expect(phone.dialog.refuseAtLimit({ formOpen: true })).toBe(true);
    expect(alerts()[0]).toMatchObject({ title: UNREADABLE_TITLE, message: UNREADABLE, buttons: ['Close'] });
    expect(formFlushed).toHaveBeenCalledTimes(1);
  });
});

describe('E11, E12: the ledger, and what a finished sync opens', () => {
  it('E11: a tick later than the work clock (the ledger row was deleted): stopped', async () => {
    const first = await syncedAtTen();
    await advance(HOUR);
    expect(await first.sync('interval')).toBe('done');
    await first.offline();
    await advance(10 * MIN);
    await rawRun("DELETE FROM meta WHERE key = 'clock'");
    const phone = await reopen();
    // No ledger and nothing unsent: this run's work clock starts from 0, behind the tick of the last sync (one hour).
    expect(phone.snapshot().syncedTick).toBe(HOUR);
    expect(phone.clock.workNow()).toBeLessThan(HOUR);
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
  });

  it('a tick of 0 is a tick: synced at work clock 0 and reopened, open to record by 12:00, stopped at 12:00 (Answers, 3)', async () => {
    const first = await syncedAtTen();
    expect(first.snapshot().syncedTick).toBe(0);
    await first.offline();
    await advance(HOUR);
    const phone = await reopen();
    expect(phone.snapshot()).toMatchObject({ copyOpen: true, phase: 'ready', syncedTick: 0 });
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    expectRecordBy(phone, TWELVE);
    await advance(HOUR - SECOND);
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    await advance(SECOND);
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
  });

  it('E16/E7: a sync that ended with the work clock never started leaves a ready copy with no tick: stopped until the next sync', async () => {
    seedWarehouse();
    const phone = await bootLimitPhone({ start: false });
    await phone.phone.engine.startPhoneCopy();
    const run = phone.sync('open');
    await advance(5 * SECOND);
    expect(await run).toBe('done');
    await phone.store.initUnsent();
    expect(phone.snapshot()).toMatchObject({ phase: 'ready' });
    expect(phone.snapshot().syncedTick ?? null).toBeNull();
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
    expect(await phone.sync('interval')).toBe('done');
    expect(phone.gate.canStartWork()).toEqual(OPEN);
  });

  it('E12: online, a sync finished, one item still refused: recording is open (Product P3)', async () => {
    const phone = await syncedAtTen();
    phone.kinds.registerSendKind('testRecord', { lane: 'record', send: async () => ({ kind: 'refused', reason: 'Not enough stock' }) });
    const { id } = await phone.queue.enqueue(waits);
    await phone.engine.sendNow('send-now');
    expect((await phone.queue.listItems()).find(item => item.id === id)?.state).toBe('refused');
    await phone.offline();
    await advance(TWO_HOURS);
    expect(phone.gate.canStartWork()).toEqual({ ok: false, count: 1, unreadable: false });
    await phone.online();
    expect(await phone.sync('reconnect')).toBe('done');
    expect((await phone.queue.listItems()).find(item => item.id === id)?.state).toBe('refused');
    expect(summary(phone)).toMatchObject({ count: 1, limitReached: false });
    expect(phone.gate.canStartWork()).toEqual(OPEN);
    // The refused item no longer starts a clock of its own: 2 hours on with a sync in between, still open.
    await advance(HOUR);
    expect(await phone.sync('interval')).toBe('done');
    await advance(HOUR + 30 * MIN);
    expect(phone.gate.canStartWork()).toEqual(OPEN);
  });

  it('E12b: connected, every update fails for 2 hours, nothing unsent: stopped; the bar is critical with `updateLimit` and keeps "Try again"', async () => {
    const phone = await syncedAtTen();
    env.feed.failWhen = call => call.name.startsWith('get_sync_');
    for (let run = 0; run < 8; run += 1) {
      await advance(15 * MIN);
      expect(await phone.sync('interval')).toBe('failed');
    }
    expect(phone.snapshot()).toMatchObject({ lastRunFailed: true, current: false });
    expect(phone.gate.canStartWork()).toEqual(STOPPED);
    // "+" on GRN asks the same gate: refused, a save that would have gone straight to the server included (Product P1).
    expect(phone.dialog.refuseAtLimit()).toBe(true);
    expect(alerts()[0]).toMatchObject({ title: TITLE, message: MESSAGE_UPDATED, buttons: ['Close'] });
    const bar = barOf(phone, { offline: false });
    expect(bar).toMatchObject({ row: 4, limit: true, tone: 'critical', icon: 'clock-alert-outline', action: 'retry' });
    expect(bar.line2).toEqual({ key: 'updateLimit', count: 0 });
    // The same state with no connection (row 3): no action.
    expect(barOf(phone, { offline: true })).toMatchObject({ row: 3, limit: true, action: null });
  });
});

describe('E13: a form open at the limit, Save', () => {
  it('E13: something unsent: the form is saved as unfinished and the message ends "Your form is kept. Finish it after connecting."', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(90 * MIN);
    await phone.queue.enqueue(waits);
    await advance(31 * MIN);
    expect(phone.dialog.refuseAtLimit({ formOpen: true })).toBe(true);
    expect(formFlushed).toHaveBeenCalledTimes(1);
    expect(alerts()[0]).toMatchObject({ title: TITLE, message: `${MESSAGE_ONE} ${FORM_KEPT}`, buttons: ['Unsent items', 'Close'] });
  });

  it('E13: nothing unsent: the nothing-unsent message, a space, the form sentence; Close alone (Design D6)', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(121 * MIN);
    expect(phone.dialog.refuseAtLimit({ formOpen: true })).toBe(true);
    expect(formFlushed).toHaveBeenCalledTimes(1);
    expect(alerts()[0]).toMatchObject({ title: TITLE, message: `${MESSAGE_UPDATED} ${FORM_KEPT}`, buttons: ['Close'] });
  });

  it('E13: before the limit a Save is not refused and nothing is asked of the form', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(119 * MIN);
    expect(phone.dialog.refuseAtLimit({ formOpen: true })).toBe(false);
    expect(formFlushed).not.toHaveBeenCalled();
    expect(alertShown).not.toHaveBeenCalled();
  });
});

describe('E15: the deadline itself', () => {
  it('E15: with no other event between 11:59 and 12:00, the listeners are told at 12:00', async () => {
    const phone = await syncedAtTen();
    await phone.offline();
    await advance(119 * MIN);
    const listener = jest.fn();
    phone.store.subscribeUnsent(listener);
    await advance(MIN - SECOND);
    expect(summary(phone).limitReached).toBe(false);
    listener.mockClear();
    await advance(SECOND);
    expect(listener).toHaveBeenCalled();
    expect(summary(phone).limitReached).toBe(true);
  });

  it('E15: a sync at 11:00 moves the deadline: nothing is told at 12:00, the listeners are told at 13:00', async () => {
    const phone = await syncedAtTen();
    await advance(HOUR);
    expect(await phone.sync('interval')).toBe('done');
    await phone.offline();
    await advance(HOUR + 30 * MIN);
    expect(summary(phone).limitReached).toBe(false);
    const listener = jest.fn();
    phone.store.subscribeUnsent(listener);
    await advance(30 * MIN - SECOND);
    expect(summary(phone).limitReached).toBe(false);
    listener.mockClear();
    await advance(SECOND);
    expect(listener).toHaveBeenCalled();
    expect(summary(phone).limitReached).toBe(true);
  });
});
