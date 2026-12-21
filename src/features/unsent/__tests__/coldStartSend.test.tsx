/// <reference types="node" />
/// <reference types="jest" />
/**
 * WH-693: after a cold start, work saved with no connection is sent without any screen being opened. One case per kind of item
 * the queue holds. The restarted app loads what the app's entry loads: `PhoneCopyLifecycle` (mounted by app/_layout.tsx, see
 * src/tests/phoneCopyMount.scan.test.ts) is rendered and NOTHING else of the unsent work is imported by the test, above all no
 * send kind: a kind the app does not load at start leaves its item on the phone.
 *
 * Real: the lifecycle component, the queue, the send engine, the four kinds, the unsent-work file, the phone copy. Faked at the
 * edge: the server's answers, expo-sqlite, files, NetInfo, AppState, the signed-in person, the route.
 */
import React from 'react';
import { render } from '@testing-library/react-native';
import { bootPhone, env, eraseEverything, resetEnv, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { addPhoto, rawRows, server, type RpcAnswer } from '@/tests/unsent/unsentPhone';
import { bootNewRecords, callsOf, grnPayload, grnSaved, SERVER_IDENTITY, type NewRecordPhone } from '@/tests/unsent/newRecordPhone';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() },
  usePathname: () => '/',
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));
jest.mock('@/store/hooks', () => ({ useAppSelector: () => false, useAppDispatch: () => jest.fn() }));

const uploads: string[] = [];
const ok = (extra: Record<string, unknown> = {}): RpcAnswer => ({ data: { success: true, ...extra }, error: null });

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-27T09:00:00+05:30') });
  resetEnv();
  files.reset();
  server.reset();
  uploads.length = 0;
});
afterEach(async () => {
  await jest.advanceTimersByTimeAsync(50);
  await eraseEverything();
  await jest.advanceTimersByTimeAsync(50);
  jest.clearAllTimers();
  jest.useRealTimers();
});

/** The phone with no connection, where `save` puts one piece of work on it. */
async function savedOffline(save: (phone: NewRecordPhone) => Promise<unknown>) {
  const phone = await bootNewRecords();
  await phone.offline();
  await save(phone);
  await jest.advanceTimersByTimeAsync(50);
}

/** The app is killed and opened again with the connection back: its modules load afresh, and only the lifecycle is mounted. */
async function coldStartOnline() {
  await setReachable(true);
  bootPhone('admin', { waitForWorkClock: true });
  // One React for the renderer and the freshly loaded app.
  jest.doMock('react', () => React);
  const supabase = require('@/config/supabaseConfig') as Record<string, unknown>;
  const client = async () => ({
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      if (name.startsWith('get_sync_')) return env.feed.rpc(name, args);
      server.calls.push({ name, args });
      return server.answers[name]?.(args) ?? { data: null, error: { message: 'No internet connection', code: 'NETWORK' } };
    },
    storage: {
      from: () => ({
        upload: async (path: string) => {
          uploads.push(path);
          return { data: { path }, error: null };
        },
        remove: async () => ({ data: [], error: null }),
      }),
    },
  });
  supabase.getAuthenticatedClient = client;
  supabase.getSupabaseClient = client;
  supabase.beginOperatorMutation = () => () => undefined;
  const { saveOperatorServer } = require('@/config/operatorServer') as typeof import('@/config/operatorServer');
  await saveOperatorServer({ ...SERVER_IDENTITY, displayName: 'Fictional Cold Store', companyName: 'Fictional Cold Store' } as never);
  (require('@/config/facilityCapabilities') as typeof import('@/config/facilityCapabilities')).setFacilityCapabilities(SERVER_IDENTITY as never, { sync: true });
  (require('@/config/backendFeatures') as typeof import('@/config/backendFeatures')).setFacilityRelease(SERVER_IDENTITY as never, {
    schemaHead: '00000000009999_wh161_topics',
  });
  // The registry is empty here: the restart is a real one, and whatever registers below is what the app itself loads.
  const kinds = require('@/features/unsent/sendKinds') as typeof import('@/features/unsent/sendKinds');
  for (const kind of ['newGrn', 'grnEdit', 'lotChange', 'photos']) expect(kinds.getSendKind(kind)).toBeUndefined();

  const { PhoneCopyLifecycle } = require('@/features/phone-copy/components/PhoneCopyLifecycle') as typeof import('@/features/phone-copy/components/PhoneCopyLifecycle');
  const view = await render(<PhoneCopyLifecycle />);
  await jest.advanceTimersByTimeAsync(5_000);
  return view;
}

const states = async () => (await rawRows<{ kind: string; state: string }>('items', 'ORDER BY seq')).map(row => `${row.kind}:${row.state}`);

describe('after a cold start, work saved offline is sent with no screen opened', () => {
  it('a new GRN', async () => {
    await savedOffline(async () => {
      const { saveNewGrn } = require('@/features/unsent/offlineNew') as typeof import('@/features/unsent/offlineNew');
      await saveNewGrn(grnPayload({ number: 'A-7' }) as never, { numberMode: 'typed' });
    });
    expect(await states()).toEqual(['newGrn:saved']);
    server.answers.save_grn = () => grnSaved('A-7');

    const view = await coldStartOnline();

    expect(callsOf('save_grn')).toHaveLength(1);
    expect(callsOf('save_grn')[0]!.args).toMatchObject({ p_gr_no: 'A-7', p_customer_id: 'c1' });
    expect(await states()).toEqual(['newGrn:sent']);
    await view.unmount();
  });

  it('an edit of a GRN', async () => {
    await savedOffline(async () => {
      const { saveGrnEditOffline } = require('@/features/grn/offline-edit/grnEditKind') as typeof import('@/features/grn/offline-edit/grnEditKind');
      await saveGrnEditOffline(
        'grn-0001',
        { v: 1, grnId: 'grn-0001', loadedAt: null, recordedAt: '2026-11-27T03:30:00.000Z', header: { note: { from: '', to: 'Gate 2' } } },
        [],
        { grnNumber: '12' }
      );
    });
    expect(await states()).toEqual(['grnEdit:saved']);
    server.answers.apply_grn_changes = () => ok();

    const view = await coldStartOnline();

    expect(callsOf('apply_grn_changes')).toHaveLength(1);
    expect(callsOf('apply_grn_changes')[0]!.args).toMatchObject({ p_grn_id: 'grn-0001', p_changes: { header: { note: { to: 'Gate 2' } } } });
    expect(await states()).toEqual(['grnEdit:sent']);
    await view.unmount();
  });

  it('a change of a lot\'s rack', async () => {
    await savedOffline(async () => {
      const { saveLotChange } = require('@/features/quick-change/lotChangeService') as typeof import('@/features/quick-change/lotChangeService');
      await saveLotChange({ lotId: 'lot-0001', grnId: 'grn-0001', grnNumber: '12', copy: { rack: 'A-1', package_mark: 'M1' }, rack: 'B-2' });
    });
    expect(await states()).toEqual(['lotChange:saved']);
    server.answers.set_lot_rack_and_mark = () => ok({ changed: ['rack'], replaced: [] });

    const view = await coldStartOnline();

    expect(callsOf('set_lot_rack_and_mark')).toHaveLength(1);
    expect(callsOf('set_lot_rack_and_mark')[0]!.args).toMatchObject({ p_lot_id: 'lot-0001', p_changes: { rack: { to: 'B-2', from: 'A-1' } } });
    expect(await states()).toEqual(['lotChange:sent']);
    await view.unmount();
  });

  it('photos of a GRN', async () => {
    await savedOffline(async phone => {
      await phone.queue.enqueue({
        kind: 'photos',
        body: { doc: 'grn', recordId: 'grn-0001' },
        what: '1 photo for GRN 12',
        photos: [{ file: addPhoto('gate.jpg'), role: 'header' }],
      });
    });
    expect(await states()).toEqual(['photos:saved']);
    server.answers.register_grn_image_upload = () => ok({ status: 'registered', image_id: 'img-1', storage_path: 'grn/p-1.jpg', upload_token: 't', bucket: 'grn-images' });
    server.answers.confirm_grn_image_upload = () => ok();

    const view = await coldStartOnline();

    expect(callsOf('register_grn_image_upload')).toHaveLength(1);
    expect(callsOf('register_grn_image_upload')[0]!.args).toMatchObject({ p_grn_id: 'grn-0001', p_image_type: 'header' });
    expect(uploads).toEqual(['grn/p-1.jpg']);
    expect(callsOf('confirm_grn_image_upload')).toHaveLength(1);
    expect(await states()).toEqual(['photos:sent']);
    await view.unmount();
  });
});
