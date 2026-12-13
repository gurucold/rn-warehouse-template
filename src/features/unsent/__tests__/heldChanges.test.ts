/**
 * WH-567 (Design offline-capture.md 7.9 PQ8, 7.11h): the marks of the recorder's own change while a supervisor holds it. The strip's
 * sentence and the lot row's footnote are read from the two sources the marker has: the unsent-work file's own held row, then the
 * phone copy's `held_items` row (which carries `body` for the recorder only). They go when the copy says accepted or rejected, last
 * over an app kill, and are never shown for another person.
 *
 * Real: the unsent store and queue, the phone copy and its sync, `heldChanges`, `HeldChangeMarkers`' words, i18n.
 * Faked at the edge: the change feed and the RPC answers, expo-sqlite, files, NetInfo (as recorderHeld.test.ts).
 */
// Required after the phone boots: it resets the module registry, and the hook must share the app's React.
import { env, eraseEverything, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import type { FeedRow } from '@/tests/phoneCopy/fakeFeed';
import { restart, rpcKind, server, type RpcAnswer } from '@/tests/unsent/unsentPhone';
import { bootHolding, recorderHeldFeedRow, serverRefusal, type HoldingPhone } from '@/tests/unsent/holdingPhone';
const setLanguage = (language: 'en' | 'gu') => (require('@/i18n') as typeof import('@/i18n')).setLanguage(language);
import { en } from '@/i18n/locales/en';
import { gu } from '@/i18n/locales/gu';

const GRN = 'g-B1';
const LOT = 'l06';
const LOT2 = 'l07';

const heldChanges = () => require('@/features/unsent/heldChanges') as typeof import('@/features/unsent/heldChanges');
const markers = () => require('@/features/unsent/HeldChangeMarkers') as typeof import('@/features/unsent/HeldChangeMarkers');
const heldLotNote = () => require('@/features/unsent/useHeldLotNote') as typeof import('@/features/unsent/useHeldLotNote');

/** The strip's sentence for the GRN, or null when none is shown. */
const strip = (lotIds: string[] = [LOT, LOT2]): string | null => {
  const held = heldChanges().currentHeldChanges().byGrn.get(GRN);
  return held ? markers().heldStripText(held, lotIds) : null;
};
/** The footnote words of a lot, read through the hook the Items tab uses. */
const note = async (lotId: string): Promise<string | null> => {
  const { renderHook } = require('@testing-library/react-native/pure') as typeof import('@testing-library/react-native/pure');
  const { result } = await renderHook(() => heldLotNote().useHeldLotNote());
  return result.current(lotId);
};

const grnEditBody = (extra: Record<string, unknown>) => ({ v: 1, grnId: GRN, loadedAt: '2026-11-27T08:00:00.000Z', recordedAt: '2026-11-27T09:00:00+05:30', ...extra });
const ownRow = (id: string, kind: string, body: unknown, overrides: Record<string, unknown> = {}): FeedRow =>
  recorderHeldFeedRow({ id, kind, what: { key: 'offline.unsent.whatChange', params: { number: 'B1', fields: ['qty'] } }, reason: 'belowDispatched', reason_data: {}, lines: null, grn_id: GRN, body, ...overrides });
const qtyHeld = (id = 'held-qty') => ownRow(id, 'grnEdit', grnEditBody({ lots: { [LOT]: { qty: { from: 5, to: 1 } } } }));

async function recorder(rows: FeedRow[]): Promise<HoldingPhone> {
  const phone = await bootHolding({ role: 'staff', profileId: 'profile-staff-1', heldFeedRows: rows, withCopy: true });
  expect(phone.phone.engine.isCopyReadable()).toBe(true);
  return phone;
}
/** The server tells the recorder's phone about a decision or a new held row at its next sync. */
async function deliver(phone: HoldingPhone, row: FeedRow, position = '1048577') {
  env.feed.changeAnswers.push({
    position, as_of: '2026-11-27T09:06:00+00:00', more: false, reload_all: null, reload: [],
    changes: [{ e: 'held_items', id: row.id, op: 'upsert', v: 'b'.repeat(16), row: row.row }],
  });
  expect(await phone.sync()).toBe('done');
}

// The first case boots the whole phone (modules are required lazily after the registry reset); on a loaded host with a cold
// transform cache that took over the 5 s default (seen when many files ran together). Later cases take well under 1 s.
jest.setTimeout(20000);

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-27T09:00:00+05:30'), doNotFake: ['setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask'] });
  resetEnv();
  files.reset();
  server.reset();
});
afterEach(async () => {
  jest.useRealTimers();
  await setLanguage('en');
  await eraseEverything();
});

describe('what is shown while the recorder\'s own change is held (from the copy\'s held_items row)', () => {
  it('a held quantity: the strip and the lot footnote say it in Design\'s words', async () => {
    await recorder([qtyHeld()]);
    expect(strip()).toBe('Held for a supervisor: you set Quantity to 1.');
    expect(await note(LOT)).toBe('Held: Quantity 1');
    expect(await note(LOT2)).toBeNull();
  });

  it('two fields of one lot: pairs joined in the strip, and ONE footnote for the lot', async () => {
    await recorder([ownRow('held-pair', 'grnEdit', grnEditBody({ lots: { [LOT]: { rack: { from: 'D-4', to: 'C-2' }, package_mark: { from: '', to: 'X' } } } }))]);
    expect(strip()).toBe('Held for a supervisor: you set Rack to C-2, Mark to X.');
    expect(await note(LOT)).toBe('Held: Rack C-2, Mark X');
  });

  it('the same field on two lots is said once per lot, in the order of the rows', async () => {
    await recorder([ownRow('held-two-lots', 'grnEdit', grnEditBody({ lots: { [LOT2]: { rack: { from: 'A', to: 'B-2' } }, [LOT]: { rack: { from: 'D-4', to: 'C-2' } } } }))]);
    expect(strip([LOT, LOT2])).toBe('Held for a supervisor: you set Rack to C-2, Rack to B-2.');
    expect(await note(LOT)).toBe('Held: Rack C-2');
    expect(await note(LOT2)).toBe('Held: Rack B-2');
  });

  it('a cleared value reads "empty"', async () => {
    await recorder([ownRow('held-empty', 'grnEdit', grnEditBody({ lots: { [LOT]: { rack: { from: 'D-4', to: null } } } }))]);
    expect(strip()).toBe('Held for a supervisor: you set Rack to empty.');
    expect(await note(LOT)).toBe('Held: Rack empty');
  });

  it.each([[true, 'On'], [false, 'Off']])('Lien set to %s reads "%s"', async (to, word) => {
    await recorder([ownRow('held-lien', 'grnEdit', grnEditBody({ header: { leon: { from: !to, to } } }))]);
    expect(strip()).toBe(`Held for a supervisor: you set Lien to ${word}.`);
    expect(await note(LOT)).toBeNull();
  });

  it.each([
    ['lines added', { linesAdded: [{ clientLineId: 'c1', item_name: 'Example Beans', qty: 2 }] }],
    ['lines removed', { linesRemoved: [{ lotId: LOT, item_name: 'Example Rice', qty: 3 }] }],
  ])('%s alone: the general strip and no lot footnote', async (_name, extra) => {
    await recorder([ownRow('held-lines', 'grnEdit', grnEditBody(extra))]);
    expect(strip()).toBe('Held for a supervisor: your changes to this GRN.');
    expect(await note(LOT)).toBeNull();
  });

  it('lines removed together with a changed quantity: the general strip (never none), and the changed lot keeps its footnote', async () => {
    await recorder([ownRow('held-mixed', 'grnEdit', grnEditBody({ lots: { [LOT]: { qty: { from: 5, to: 1 } } }, linesRemoved: [{ lotId: LOT2, item_name: 'Example Rice', qty: 3 }] }))]);
    expect(strip()).toBe('Held for a supervisor: your changes to this GRN.');
    expect(await note(LOT)).toBe('Held: Quantity 1');
    expect(await note(LOT2)).toBeNull();
  });

  it('a held quick change of a lot reads the same way', async () => {
    await recorder([ownRow('held-lc', 'lotChange', { lotId: LOT, grnId: GRN, recordedAt: '2026-11-27T09:05:00+05:30', changes: { rack: { from: 'D-4', to: 'C-2' } } })]);
    expect(strip()).toBe('Held for a supervisor: you set Rack to C-2.');
    expect(await note(LOT)).toBe('Held: Rack C-2');
  });

  it('Gujarati: the strip and the footnote use Design\'s Gujarati words and digits', async () => {
    await recorder([ownRow('held-gu', 'grnEdit', grnEditBody({ lots: { [LOT]: { qty: { from: 5, to: 1 } } } }))]);
    await setLanguage('gu');
    expect(strip()).toBe('સુપરવાઇઝરના નિર્ણય માટે રોકેલું: તમે નંગ ૧ કર્યું હતું.');
    expect(await note(LOT)).toBe('રોકેલું: નંગ ૧');
  });
});

describe('when it goes', () => {
  it('an accepted or rejected item shows neither once the sync tells the phone', async () => {
    const phone = await recorder([qtyHeld('held-a'), ownRow('held-b', 'lotChange', { lotId: LOT2, grnId: GRN, recordedAt: '2026-11-27T09:05:00+05:30', changes: { rack: { from: 'x', to: 'C-2' } } })]);
    expect(strip()).not.toBeNull();
    expect(await note(LOT2)).toBe('Held: Rack C-2');

    await deliver(phone, { ...qtyHeld('held-a'), row: { ...qtyHeld('held-a').row, state: 'accepted', decided_at: '2026-11-27T09:30:00+05:30', decided_by_name: 'Meera Fictional', result: { grn_id: GRN, gr_no: 'B1' } } });
    expect(await note(LOT)).toBeNull();
    // The other item is still held: only the accepted one went.
    expect(await note(LOT2)).toBe('Held: Rack C-2');

    const rejectedRow = ownRow('held-b', 'lotChange', { lotId: LOT2, grnId: GRN, recordedAt: '2026-11-27T09:05:00+05:30', changes: { rack: { from: 'x', to: 'C-2' } } }, { state: 'rejected', decided_at: '2026-11-27T09:40:00+05:30', reject_reason: 'No' });
    await deliver(phone, rejectedRow, '1048578');
    expect(await note(LOT2)).toBeNull();
    expect(strip()).toBeNull();
  });
});

describe('from the unsent-work file, until the copy has the item, and over an app kill', () => {
  const SAVE = 'set_lot_rack_and_mark';
  async function heldInFile() {
    const phone = await bootHolding({ role: 'staff', withCopy: true });
    phone.kinds.registerSendKind('lotChange', rpcKind(phone, SAVE));
    await phone.offline();
    await phone.queue.enqueue({
      kind: 'lotChange',
      body: { lotId: LOT, grnId: GRN, recordedAt: '2026-11-27T09:05:00+05:30', changes: { rack: { from: 'D-4', to: 'C-2' } } },
      what: 'GRN B1: Rack changed',
      customer: 'asha Traders',
      targetRef: { grnId: GRN, lotIds: [LOT] },
    });
    server.answers[SAVE] = (): RpcAnswer => serverRefusal('LOT_NOT_FOUND', 'Lot deleted');
    server.answers.hold_items = (args): RpcAnswer => ({
      data: { success: true, held: (args.p_items as { request_key: string }[]).map((item, index) => ({ request_key: item.request_key, id: `file-held-${index + 1}`, state: 'held' })) },
      error: null,
    });
    await phone.online();
    await phone.pass();
    return phone;
  }

  it('the file\'s held row shows the marker, which survives an app kill and a restart of the store', async () => {
    await heldInFile();
    expect(strip()).toBe('Held for a supervisor: you set Rack to C-2.');
    expect(await note(LOT)).toBe('Held: Rack C-2');

    await restart();
    expect(strip()).toBe('Held for a supervisor: you set Rack to C-2.');
    expect(await note(LOT)).toBe('Held: Rack C-2');
  });

  it('the copy\'s row takes over from the file\'s without a second mark, and its decision clears it', async () => {
    const phone = await heldInFile();
    const copyRow = ownRow('file-held-1', 'lotChange', { lotId: LOT, grnId: GRN, recordedAt: '2026-11-27T09:05:00+05:30', changes: { rack: { from: 'D-4', to: 'C-2' } } });
    await deliver(phone, copyRow);
    expect(strip()).toBe('Held for a supervisor: you set Rack to C-2.');
    expect(await note(LOT)).toBe('Held: Rack C-2');

    await deliver(phone, { ...copyRow, row: { ...copyRow.row, state: 'accepted', decided_at: '2026-11-27T09:30:00+05:30', decided_by_name: 'Meera Fictional', result: { grn_id: GRN, gr_no: 'B1' } } }, '1048578');
    expect(strip()).toBeNull();
    expect(await note(LOT)).toBeNull();
  });
});

describe('never for another person', () => {
  it('a copy row without a body (a supervisor\'s or another person\'s view) gives no mark', async () => {
    await recorder([{ id: 'held-other', row: { id: 'held-other', kind: 'grnEdit', state: 'held', needs_decision: true, lines: null } }]);
    expect(strip()).toBeNull();
    expect(await note(LOT)).toBeNull();
  });

  it('another person signed in on the same phone does not see the first person\'s held file row', async () => {
    env.subject = 'staff-user-7';
    const phone = await bootHolding({ role: 'staff', withCopy: true });
    phone.kinds.registerSendKind('lotChange', rpcKind(phone, 'set_lot_rack_and_mark'));
    await phone.offline();
    await phone.queue.enqueue({
      kind: 'lotChange',
      body: { lotId: LOT, grnId: GRN, recordedAt: '2026-11-27T09:05:00+05:30', changes: { rack: { from: 'D-4', to: 'C-2' } } },
      what: 'GRN B1: Rack changed',
      customer: 'asha Traders',
      targetRef: { grnId: GRN, lotIds: [LOT] },
    });
    server.answers.set_lot_rack_and_mark = (): RpcAnswer => serverRefusal('LOT_NOT_FOUND', 'Lot deleted');
    server.answers.hold_items = (args): RpcAnswer => ({
      data: { success: true, held: (args.p_items as { request_key: string }[]).map((item, index) => ({ request_key: item.request_key, id: `h-${index + 1}`, state: 'held' })) },
      error: null,
    });
    await phone.online();
    await phone.pass();
    expect(await note(LOT)).toBe('Held: Rack C-2');

    env.subject = 'admin-user-1';
    const other = await bootHolding({ role: 'admin', profileId: 'profile-admin-1', profileName: 'Neha Fictional', withCopy: true });
    await other.store.initUnsent();
    expect(strip()).toBeNull();
    expect(await note(LOT)).toBeNull();
  });
});

describe('Gujarati keys exist for every English key WH-566 and WH-567 added', () => {
  it.each([
    ['grn.item.lockedDispatchedQtyOpen', 'Item and packing locked'],
    ['offline.holding.heldChangePair', '{{field}} to {{value}}'],
    ['offline.holding.heldChangeGeneral', 'Held for a supervisor: your changes to this GRN.'],
  ])('%s', (key, english) => {
    const at = (tree: unknown) => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], tree);
    expect(at(en)).toBe(english);
    const gujarati = at(gu);
    expect(typeof gujarati).toBe('string');
    expect(gujarati).not.toBe('');
    expect(gujarati).not.toBe(english);
  });
});

describe('the key a lot footnote\'s further pairs go through (offline.holding.heldChangeRowPair)', () => {
  it('has an English and a Gujarati template that put the field before the value (no Gujarati word between them, as Design 7.11h)', () => {
    expect(en.offline.holding.heldChangeRowPair).toBe('{{field}} {{value}}');
    expect(typeof gu.offline.holding.heldChangeRowPair).toBe('string');
    expect(gu.offline.holding.heldChangeRowPair).toBe('{{field}} {{value}}');
  });

  it('a lot with two held fields renders its second pair through the key: "Held: Rack C-2, Mark X"', async () => {
    await recorder([ownRow('held-key', 'grnEdit', grnEditBody({ lots: { [LOT]: { rack: { from: 'D-4', to: 'C-2' }, package_mark: { from: '', to: 'X' } } } }))]);
    expect(await note(LOT)).toBe('Held: Rack C-2, Mark X');
  });
});
