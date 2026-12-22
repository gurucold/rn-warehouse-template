/**
 * WH-418: `syncAfterReload` feature gate, `getSyncChanges` `p_after_reload` RPC flag, and `syncEngine` `catchUp` wiring
 * (product/tech/sync-grn-atomic-closure.md sections 3 and 4 item 2).
 *
 * Real: `backendFeatures`, `syncApi`, `syncEngine`, `applyBatch`, `copySchema`, `copyDb`, `syncStore`.
 * Faked at the edge: `operatorServer.getActiveOperatorServer` (active facility identity), `getAuthenticatedClient().rpc`
 * (network boundary via `fakeFeed.ts` or unit stub), and native phone modules via `phoneEnv.ts`.
 */
import type { BackendFeature } from '@/config/backendFeatures';
import type { SyncChanges } from '@/features/phone-copy/syncApi';
import { grnRow, hex, lotRow, type Change } from '@/tests/phoneCopy/fakeFeed';
import {
  SCOPE_ORIGIN, bootPhone, env, eraseEverything, metaOf, resetEnv, type Phone,
} from '@/tests/phoneCopy/phoneEnv';

type ReleaseMode = 'supported' | 'older' | 'absent';
type GetSyncChangesWithOptions = (
  from: string,
  copy: string,
  stop: Promise<never>,
  options?: { afterReload?: boolean },
) => Promise<SyncChanges>;

const SERVER = { origin: SCOPE_ORIGIN, instanceId: 'instance-a' };
const DROPPED = new Set([
  'dispatch', 'dispatch_trl', 'dispatch_images', 'invoice', 'invoice_trl', 'payments', 'orders', 'order_items',
]);

let activeServer: { origin: string; instanceId: string } | null = SERVER;

function syncAfterReloadGate(features: typeof import('@/config/backendFeatures')): number {
  const gate = (features.INTRODUCED_BY_MIGRATION as Record<string, unknown>).syncAfterReload;
  expect(typeof gate).toBe('number');
  expect(Number.isInteger(gate)).toBe(true);
  expect(gate as number).toBeGreaterThanOrEqual(249);
  return gate as number;
}

function setBackendRelease(features: typeof import('@/config/backendFeatures'), mode: ReleaseMode): void {
  features.resetFacilityRelease();
  if (mode === 'absent') return;
  const gate = syncAfterReloadGate(features);
  const schemaHead = mode === 'supported'
    ? `${String(gate).padStart(14, '0')}_sync_grn_atomic_closure`
    : `${String(gate - 1).padStart(14, '0')}_older`;
  features.setFacilityRelease(SERVER, { backendRelease: 'v0.7.0', schemaHead });
}

function expectExactSyncChangesKeys(args: Record<string, unknown>, expectedAfterReload: boolean): void {
  expect('p_after_reload' in args).toBe(expectedAfterReload);
  if (expectedAfterReload) {
    expect(args.p_after_reload).toBe(true);
    expect(Object.keys(args).sort()).toEqual(['p_after_reload', 'p_copy', 'p_limit', 'p_position']);
  } else {
    expect(Object.keys(args).sort()).toEqual(['p_copy', 'p_limit', 'p_position']);
  }
}

describe('WH-418 feature gate: syncAfterReload', () => {
  const loadFeatures = () => {
    jest.resetModules();
    activeServer = SERVER;
    jest.doMock('@/config/operatorServer', () => ({ getActiveOperatorServer: () => activeServer }));
    const features = require('@/config/backendFeatures') as typeof import('@/config/backendFeatures');
    features.resetFacilityRelease();
    return features;
  };

  it('INTRODUCED_BY_MIGRATION.syncAfterReload exists as an integer migration >= 249', () => {
    const features = loadFeatures();
    syncAfterReloadGate(features);
  });

  it('backendHasFeature("syncAfterReload") flips cleanly at gate vs gate - 1, and is false when schemaHead is absent', () => {
    const features = loadFeatures();
    const hasSyncAfterReload = () => features.backendHasFeature('syncAfterReload' as BackendFeature);

    expect(hasSyncAfterReload()).toBe(false);
    features.setFacilityRelease(SERVER, { backendRelease: 'v0.7.0', schemaHead: null });
    expect(hasSyncAfterReload()).toBe(false);

    setBackendRelease(features, 'older');
    expect(hasSyncAfterReload()).toBe(false);

    setBackendRelease(features, 'supported');
    expect(hasSyncAfterReload()).toBe(true);

    activeServer = null;
    expect(hasSyncAfterReload()).toBe(false);
  });
});

describe('getSyncChanges p_after_reload gating (syncApi.ts)', () => {
  const mockRpc = jest.fn(async (_name: string, _args: Record<string, unknown>) => ({
    data: {
      success: true,
      format: 8,
      position: '1048576',
      as_of: '2026-11-29T05:30:00.000+00:00',
      more: false,
      reload_all: null,
      reload: [],
      changes: [],
    },
    error: null,
  }));

  const loadApi = () => {
    jest.resetModules();
    activeServer = SERVER;
    mockRpc.mockClear();
    jest.doMock('@/config/operatorServer', () => ({ getActiveOperatorServer: () => activeServer }));
    jest.doMock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: async () => ({ rpc: mockRpc }) }));
    const features = require('@/config/backendFeatures') as typeof import('@/config/backendFeatures');
    const syncApi = require('@/features/phone-copy/syncApi') as typeof import('@/features/phone-copy/syncApi');
    features.resetFacilityRelease();
    return { features, syncApi };
  };

  const neverStop = () => new Promise<never>(() => undefined);

  it('passes p_after_reload: true when { afterReload: true } and backendHasFeature("syncAfterReload") is true', async () => {
    const { features, syncApi } = loadApi();
    setBackendRelease(features, 'supported');
    expect(features.backendHasFeature('syncAfterReload' as BackendFeature)).toBe(true);

    const getChanges = syncApi.getSyncChanges as GetSyncChangesWithOptions;
    await getChanges('1048576', 'copy-1', neverStop(), { afterReload: true });

    expect(mockRpc).toHaveBeenCalledTimes(1);
    const [rpcName, rpcArgs] = mockRpc.mock.calls[0];
    expect(rpcName).toBe('get_sync_changes');
    expect(rpcArgs).toEqual({
      p_position: '1048576',
      p_copy: 'copy-1',
      p_limit: syncApi.PAGE_LIMIT,
      p_after_reload: true,
    });
    expectExactSyncChangesKeys(rpcArgs, true);
  });

  it('omits p_after_reload when { afterReload: true } and backend is older (gate - 1)', async () => {
    const { features, syncApi } = loadApi();
    setBackendRelease(features, 'older');
    expect(features.backendHasFeature('syncAfterReload' as BackendFeature)).toBe(false);

    const getChanges = syncApi.getSyncChanges as GetSyncChangesWithOptions;
    await getChanges('1048576', 'copy-1', neverStop(), { afterReload: true });

    expect(mockRpc).toHaveBeenCalledTimes(1);
    const [rpcName, rpcArgs] = mockRpc.mock.calls[0];
    expect(rpcName).toBe('get_sync_changes');
    expect(rpcArgs).toEqual({
      p_position: '1048576',
      p_copy: 'copy-1',
      p_limit: syncApi.PAGE_LIMIT,
    });
    expectExactSyncChangesKeys(rpcArgs, false);
  });

  it('omits p_after_reload when { afterReload: true } and schemaHead is absent', async () => {
    const { features, syncApi } = loadApi();
    setBackendRelease(features, 'absent');
    expect(features.backendHasFeature('syncAfterReload' as BackendFeature)).toBe(false);

    const getChanges = syncApi.getSyncChanges as GetSyncChangesWithOptions;
    await getChanges('1048576', 'copy-1', neverStop(), { afterReload: true });

    expect(mockRpc).toHaveBeenCalledTimes(1);
    const [rpcName, rpcArgs] = mockRpc.mock.calls[0];
    expect(rpcName).toBe('get_sync_changes');
    expectExactSyncChangesKeys(rpcArgs, false);
  });

  it('omits p_after_reload when { afterReload: false } or options are omitted, even when syncAfterReload is supported', async () => {
    const { features, syncApi } = loadApi();
    setBackendRelease(features, 'supported');
    expect(features.backendHasFeature('syncAfterReload' as BackendFeature)).toBe(true);

    const getChanges = syncApi.getSyncChanges as GetSyncChangesWithOptions;
    await getChanges('1048576', 'copy-1', neverStop());
    await getChanges('1048576', 'copy-1', neverStop(), { afterReload: false });

    expect(mockRpc).toHaveBeenCalledTimes(2);
    for (const [rpcName, rpcArgs] of mockRpc.mock.calls) {
      expect(rpcName).toBe('get_sync_changes');
      expect(rpcArgs).toEqual({
        p_position: '1048576',
        p_copy: 'copy-1',
        p_limit: syncApi.PAGE_LIMIT,
      });
      expectExactSyncChangesKeys(rpcArgs, false);
    }
  });
});

describe('syncEngine catchUp p_after_reload integration', () => {
  const upsert = (e: string, id: string, row: Record<string, unknown>, v = `v-${id}-new`): Change => ({
    e, id, op: 'upsert', v: hex(v), row: { id, ...row },
  });
  const page = (position: string, changes: Change[], more = false, extra: Record<string, unknown> = {}) => ({
    position, as_of: '2026-11-29T05:30:00.000+00:00', more, reload_all: null, reload: [] as string[], changes, ...extra,
  }) as never;

  beforeEach(() => {
    resetEnv();
    activeServer = SERVER;
    const f = env.feed;
    f.rows.customers.push({ id: 'c1', row: { id: 'c1', name: 'Fictional Customer 1' } });
    f.rows.items.push({ id: 'it1', row: { id: 'it1', name: 'Fictional Peas', active: true } });
    f.rows.goodsreceived.push(
      grnRow('g1', { gr_no: 'G-001', customer_id: 'c1', customer_name: 'Fictional Customer 1', date: '2026-11-20' }),
    );
    f.rows.goodsreceived_trl.push(
      lotRow('l1', 'g1', { gr_id: 'g1', item_name: 'Fictional Peas', package_mark: 'PK-77', rack: 'A-1' }),
    );
    f.rows.grn_images.push({ id: 'im1', row: { id: 'im1', grn_id: 'g1' } });
    f.rows.grn_lock.push({ id: 'g1', row: { grn_id: 'g1' } });
    const rpc = f.rpc;
    f.rpc = async (name: string, args: Record<string, unknown> = {}) => {
      const answer = await rpc(name, args);
      const data = answer.data as { entities?: unknown[] } | null;
      if (!data?.entities) return answer;
      if (name === 'get_sync_start') {
        return { ...answer, data: { ...data, entities: (data.entities as string[]).filter(e => !DROPPED.has(e)) } };
      }
      if (name === 'get_sync_checksums') {
        return {
          ...answer,
          data: { ...data, entities: (data.entities as Array<{ e: string }>).filter(e => !DROPPED.has(e.e)) },
        };
      }
      return answer;
    };
  });

  afterEach(async () => {
    await eraseEverything();
  });

  function bootWithRelease(mode: ReleaseMode): Phone {
    activeServer = SERVER;
    jest.doMock('@/config/operatorServer', () => ({ getActiveOperatorServer: () => activeServer }));
    const phone = bootPhone();
    const features = require('@/config/backendFeatures') as typeof import('@/config/backendFeatures');
    setBackendRelease(features, mode);
    return phone;
  }

  async function loadReadyPhone(mode: ReleaseMode): Promise<Phone> {
    const phone = bootWithRelease(mode);
    await phone.engine.startPhoneCopy();
    expect(await phone.engine.syncNow('open')).toBe('done');
    env.feed.calls.length = 0;
    return phone;
  }

  const sql = async <T>(phone: Phone, text: string, params: Array<string | number | null> = []) =>
    (await phone.copyDb.openCopy((await phone.scope())!)).all<T>(text, params);

  it('firstLoad -> catchUp passes p_after_reload: true when syncAfterReload is supported, and subsequent catchUp omits it', async () => {
    const phone = bootWithRelease('supported');
    await phone.engine.startPhoneCopy();
    expect(await phone.engine.syncNow('open')).toBe('done');

    const firstCatchUpCalls = env.feed.named('get_sync_changes');
    expect(firstCatchUpCalls).toHaveLength(1);
    expect(firstCatchUpCalls[0].args).toEqual({
      p_position: env.feed.startPosition,
      p_copy: env.feed.copy,
      p_limit: 2000,
      p_after_reload: true,
    });
    expectExactSyncChangesKeys(firstCatchUpCalls[0].args, true);

    env.feed.calls.length = 0;
    expect(await phone.engine.syncNow('interval')).toBe('done');
    const periodicCalls = env.feed.named('get_sync_changes');
    expect(periodicCalls).toHaveLength(1);
    expectExactSyncChangesKeys(periodicCalls[0].args, false);
  });

  it('firstLoad -> catchUp omits p_after_reload when syncAfterReload is unsupported (older backend)', async () => {
    const phone = bootWithRelease('older');
    await phone.engine.startPhoneCopy();
    expect(await phone.engine.syncNow('open')).toBe('done');

    const firstCatchUpCalls = env.feed.named('get_sync_changes');
    expect(firstCatchUpCalls).toHaveLength(1);
    expectExactSyncChangesKeys(firstCatchUpCalls[0].args, false);
  });

  it('normal periodic catchUp (including multi-page more:true with staged pages and no reload) NEVER passes p_after_reload even when supported', async () => {
    const phone = await loadReadyPhone('supported');
    env.feed.changeAnswers.push(
      page('1048600', [upsert('goodsreceived', 'g1', { gr_no: 'G-001', rack: 'A' })], true),
      page('1048650', [upsert('goodsreceived', 'g1', { gr_no: 'G-001', rack: 'B' })], false),
    );

    expect(await phone.engine.syncNow('interval')).toBe('done');
    expect(await phone.engine.syncNow('pull-to-refresh')).toBe('done');

    const calls = env.feed.named('get_sync_changes');
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expectExactSyncChangesKeys(call.args, false);
    }
    // Sanity-check that multi-page catch-up committed cleanly.
    expect(await metaOf(phone, 'position')).toBe('1048650');
  });

  it('staged entity reload (server reload directive) -> next catchUp passes p_after_reload: true when supported, and subsequent catchUp omits it', async () => {
    const phone = await loadReadyPhone('supported');
    env.feed.rows.goodsreceived_trl = [
      lotRow('l1', 'g1', { gr_id: 'g1', item_name: 'Fictional Peas', package_mark: 'PK-77', rack: 'Z-9' }),
    ];
    env.feed.changeAnswers.push(
      page('1048600', [], false, { reload: ['goodsreceived_trl'] }),
      page('1048650', []),
    );

    expect(await phone.engine.syncNow('pull-to-refresh')).toBe('done');
    const reloadCalls = env.feed.named('get_sync_changes');
    expect(reloadCalls).toHaveLength(2);
    expectExactSyncChangesKeys(reloadCalls[0].args, false);
    expect(reloadCalls[1].args).toEqual({
      p_position: '1048600',
      p_copy: env.feed.copy,
      p_limit: 2000,
      p_after_reload: true,
    });
    expectExactSyncChangesKeys(reloadCalls[1].args, true);
    expect(await metaOf(phone, 'position')).toBe('1048650');

    env.feed.calls.length = 0;
    expect(await phone.engine.syncNow('interval')).toBe('done');
    const afterCommitCalls = env.feed.named('get_sync_changes');
    expect(afterCommitCalls).toHaveLength(1);
    expectExactSyncChangesKeys(afterCommitCalls[0].args, false);
  });

  it('staged entity reload (server reload directive) omits p_after_reload when syncAfterReload is unsupported', async () => {
    const phone = await loadReadyPhone('older');
    env.feed.changeAnswers.push(
      page('1048600', [], false, { reload: ['goodsreceived_trl'] }),
      page('1048650', []),
    );

    expect(await phone.engine.syncNow('pull-to-refresh')).toBe('done');
    const reloadCalls = env.feed.named('get_sync_changes');
    expect(reloadCalls).toHaveLength(2);
    for (const call of reloadCalls) {
      expectExactSyncChangesKeys(call.args, false);
    }
    expect(await metaOf(phone, 'position')).toBe('1048650');
  });

  it('staged entity reload (comparison checksum mismatch) -> next catchUp passes p_after_reload: true when supported, and subsequent catchUp omits it', async () => {
    const phone = await loadReadyPhone('supported');
    await sql(phone, "DELETE FROM meta WHERE k IN ('checksum_at', 'checksum_partial_at')");
    env.feed.checksumEdit = answer => ({
      ...answer,
      entities: answer.entities.map(e => (e.e === 'goodsreceived_trl' ? { ...e, count: e.count + 1 } : e)),
    });

    expect(await phone.engine.syncNow('pull-to-refresh')).toBe('done');
    const entities1: string[] = JSON.parse((await metaOf(phone, 'entities'))!);
    const checksumCalls1 = env.feed.named('get_sync_checksums');
    expect(checksumCalls1).toHaveLength(entities1.length);
    expect(checksumCalls1.map(c => c.args.p_entities)).toEqual(entities1.map(e => [e]));
    expect(env.feed.pagesOf('goodsreceived_trl')).toHaveLength(1);

    const calls = env.feed.named('get_sync_changes');
    expect(calls).toHaveLength(2);
    expectExactSyncChangesKeys(calls[0].args, false);
    expect(calls[1].args).toEqual({
      p_position: env.feed.startPosition,
      p_copy: env.feed.copy,
      p_limit: 2000,
      p_after_reload: true,
    });
    expectExactSyncChangesKeys(calls[1].args, true);

    env.feed.calls.length = 0;
    env.feed.checksumEdit = null;
    expect(await phone.engine.syncNow('interval')).toBe('done');
    const afterCommitCalls = env.feed.named('get_sync_changes');
    expect(afterCommitCalls).toHaveLength(1);
    expectExactSyncChangesKeys(afterCommitCalls[0].args, false);
  });

  it('staged entity reload (comparison checksum mismatch) omits p_after_reload when syncAfterReload is unsupported', async () => {
    const phone = await loadReadyPhone('older');
    await sql(phone, "DELETE FROM meta WHERE k IN ('checksum_at', 'checksum_partial_at')");
    env.feed.checksumEdit = answer => ({
      ...answer,
      entities: answer.entities.map(e => (e.e === 'goodsreceived_trl' ? { ...e, count: e.count + 1 } : e)),
    });

    expect(await phone.engine.syncNow('pull-to-refresh')).toBe('done');
    const entities2: string[] = JSON.parse((await metaOf(phone, 'entities'))!);
    const checksumCalls2 = env.feed.named('get_sync_checksums');
    expect(checksumCalls2).toHaveLength(entities2.length);
    expect(checksumCalls2.map(c => c.args.p_entities)).toEqual(entities2.map(e => [e]));

    const calls = env.feed.named('get_sync_changes');
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expectExactSyncChangesKeys(call.args, false);
    }
  });
});
