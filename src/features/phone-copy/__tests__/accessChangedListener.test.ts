/**
 * WH-562, the sync engine's side: after the server orders a reload for ACCESS_CHANGED, the next run that ends well tells
 * the access listener once; a listener that answers false (or throws) is told again after the next run; a session end
 * drops what is still owed. Real: the engine, the copy, the schema. Faked at the edge: the server's answers (fakeFeed)
 * and the phone's native modules (phoneEnv).
 */
import { bootPhone, env, eraseEverything, resetEnv, type Phone } from '@/tests/phoneCopy/phoneEnv';
import { grnRow } from '@/tests/phoneCopy/fakeFeed';

const reloadAll = (reason: string) => ({
  position: '9999999', as_of: '2026-11-25T05:30:00.000+00:00', more: false, reload_all: { reason }, reload: [] as string[], changes: [],
}) as never;
const emptyPage = () => ({
  position: '1048700', as_of: '2026-11-25T05:30:00.000+00:00', more: false, reload_all: null, reload: [] as string[], changes: [],
}) as never;

async function loaded(): Promise<Phone> {
  const phone = bootPhone();
  await phone.engine.startPhoneCopy();
  expect(await phone.engine.syncNow('open')).toBe('done');
  return phone;
}

beforeEach(() => {
  resetEnv();
  env.feed.rows.customers.push({ id: 'c1', row: { id: 'c1', name: 'Fictional Customer 1' } });
  env.feed.rows.goodsreceived.push(grnRow('g1', { gr_no: 'G-001', customer_id: 'c1', customer_name: 'Fictional Customer 1', date: '2026-11-20' }));
});
afterEach(async () => { await eraseEverything(); });

describe('WH-562: the access listener', () => {
  it('is told once, after the run that ends well following an ACCESS_CHANGED reload, and not again after the next run', async () => {
    const phone = await loaded();
    const told = jest.fn(async () => true);
    phone.engine.subscribeAccessChanged(told);
    env.feed.changeAnswers.push(reloadAll('ACCESS_CHANGED'));
    expect(await phone.engine.syncNow('pull-to-refresh')).toBe('done');
    expect(told).toHaveBeenCalledTimes(1);
    env.feed.changeAnswers.push(emptyPage());
    expect(await phone.engine.syncNow('interval')).toBe('done');
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('is not told after a reload for another reason', async () => {
    const phone = await loaded();
    const told = jest.fn(async () => true);
    phone.engine.subscribeAccessChanged(told);
    env.feed.changeAnswers.push(reloadAll('RESET'));
    expect(await phone.engine.syncNow('pull-to-refresh')).toBe('done');
    expect(told).not.toHaveBeenCalled();
  });

  it('a listener that could not read is told again after the next run, and then no more', async () => {
    const phone = await loaded();
    const told = jest.fn<Promise<boolean>, []>().mockResolvedValueOnce(false).mockResolvedValue(true);
    phone.engine.subscribeAccessChanged(told);
    env.feed.changeAnswers.push(reloadAll('ACCESS_CHANGED'));
    expect(await phone.engine.syncNow('pull-to-refresh')).toBe('done');
    expect(told).toHaveBeenCalledTimes(1);
    env.feed.changeAnswers.push(emptyPage());
    expect(await phone.engine.syncNow('interval')).toBe('done');
    expect(told).toHaveBeenCalledTimes(2);
    env.feed.changeAnswers.push(emptyPage());
    expect(await phone.engine.syncNow('interval')).toBe('done');
    expect(told).toHaveBeenCalledTimes(2);
  });

  it('a listener that throws is told again after the next run', async () => {
    const phone = await loaded();
    const told = jest.fn<Promise<boolean>, []>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(true);
    phone.engine.subscribeAccessChanged(told);
    env.feed.changeAnswers.push(reloadAll('ACCESS_CHANGED'));
    expect(await phone.engine.syncNow('pull-to-refresh')).toBe('done');
    env.feed.changeAnswers.push(emptyPage());
    expect(await phone.engine.syncNow('interval')).toBe('done');
    expect(told).toHaveBeenCalledTimes(2);
  });

  it('what is still owed is dropped when the session ends: the next run does not tell the listener', async () => {
    const phone = await loaded();
    const told = jest.fn<Promise<boolean>, []>().mockResolvedValue(false);
    phone.engine.subscribeAccessChanged(told);
    env.feed.changeAnswers.push(reloadAll('ACCESS_CHANGED'));
    expect(await phone.engine.syncNow('pull-to-refresh')).toBe('done');
    expect(told).toHaveBeenCalledTimes(1);
    await phone.registry.runSessionScopedClears({ dispatch: () => undefined });
    env.feed.changeAnswers.push(emptyPage());
    await phone.engine.syncNow('interval');
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('an unsubscribed listener is not told', async () => {
    const phone = await loaded();
    const told = jest.fn(async () => true);
    phone.engine.subscribeAccessChanged(told)();
    env.feed.changeAnswers.push(reloadAll('ACCESS_CHANGED'));
    expect(await phone.engine.syncNow('pull-to-refresh')).toBe('done');
    expect(told).not.toHaveBeenCalled();
  });

  describe('a listener that could not read, while its session ended during the wait, is owed nothing (WH-562)', () => {
    // bootPhone loads the modules afresh, so the end of the session is made on the booted copies of them.
    const endSession = () => {
      (require('@/config/sessionLifecycle') as typeof import('@/config/sessionLifecycle')).advanceSessionGeneration();
    };
    const outcomes = {
      'answers false': async () => false,
      'throws': async () => { throw new Error('offline'); },
    };
    for (const [outcomeName, outcome] of Object.entries(outcomes)) {
      it(`${outcomeName} after the session generation changed: the next good run does not tell it again`, async () => {
        const phone = await loaded();
        const told = jest.fn(async () => { endSession(); return outcome(); });
        phone.engine.subscribeAccessChanged(told);
        env.feed.changeAnswers.push(reloadAll('ACCESS_CHANGED'));
        expect(await phone.engine.syncNow('pull-to-refresh')).toBe('done');
        expect(told).toHaveBeenCalledTimes(1);
        await phone.engine.startPhoneCopy();
        env.feed.changeAnswers.push(emptyPage());
        expect(await phone.engine.syncNow('interval')).toBe('done');
        expect(told).toHaveBeenCalledTimes(1);
      });
    }
  });

  describe('WH-565: a listener that could not read while the copy was stopped (backgrounded) keeps its retry in the same session', () => {
    const outcomes = {
      'answers false': async () => false,
      'throws': async () => { throw new Error('offline'); },
    };
    for (const [outcomeName, outcome] of Object.entries(outcomes)) {
      it(`${outcomeName} after the copy was stopped (engine epoch changed): keeps accessChangeOwed and retries cleanly on restart`, async () => {
        const phone = await loaded();
        let failedOnce = false;
        const told = jest.fn(async () => {
          if (!failedOnce) {
            failedOnce = true;
            void phone.engine.stopPhoneCopy();
            return outcome();
          }
          return true;
        });
        phone.engine.subscribeAccessChanged(told);
        env.feed.changeAnswers.push(reloadAll('ACCESS_CHANGED'));
        expect(await phone.engine.syncNow('pull-to-refresh')).toBe('done');
        expect(told).toHaveBeenCalledTimes(1);
        await phone.engine.startPhoneCopy();
        env.feed.changeAnswers.push(emptyPage());
        expect(await phone.engine.syncNow('interval')).toBe('done');
        expect(told).toHaveBeenCalledTimes(2);
        env.feed.changeAnswers.push(emptyPage());
        expect(await phone.engine.syncNow('interval')).toBe('done');
        expect(told).toHaveBeenCalledTimes(2);
      });
    }
  });

  it('a first load whose page answers another copy id tells the listener once after the run that ends well, and not again after the next run', async () => {
    const phone = bootPhone();
    await phone.engine.startPhoneCopy();
    const told = jest.fn(async () => true);
    phone.engine.subscribeAccessChanged(told);
    env.feed.pageCopy = '1.other-log.access-changed';
    env.feed.hold(c => {
      if (c.name === 'get_sync_start' && env.feed.named('get_sync_start').length === 2) env.feed.pageCopy = null;
      return false;
    });
    expect(await phone.engine.syncNow('open')).toBe('done');
    expect(env.feed.named('get_sync_start')).toHaveLength(2);
    expect(told).toHaveBeenCalledTimes(1);
    env.feed.changeAnswers.push(emptyPage());
    expect(await phone.engine.syncNow('interval')).toBe('done');
    expect(told).toHaveBeenCalledTimes(1);
  });
});
