/// <reference types="node" />
/// <reference types="jest" />
/**
 * WH-693 (spec step 15a, criterion 18; Design 10.7, 11, 12): one draft never makes two GRNs. While a draft's resend is unsent,
 * being sent, waiting for an answer or held for a supervisor, the draft cannot be opened or deleted; every outcome of the resend
 * then frees it or removes it. Also what Sync activity says of it, the "Accepted" and missing-photo lines, a draft that cannot be
 * opened, and a kill while a GRN becomes a draft.
 *
 * Real: the queue, the send engine, the hand-over, the drafts, the activity, the phone copy, the unsent-work file and the
 * "Sync activity" screen. Faked at the edge: the server's answers, expo-sqlite, files, NetInfo, the signed-in person, the router,
 * the toast, the dialog and the list component.
 */
import { env, eraseEverything, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { files, fileSystemModule } from '@/tests/phoneCopy/fakeFiles';
import { rawRows, rawRun, server, GATEWAY_TIMEOUT } from '@/tests/unsent/unsentPhone';
import { bootNewRecords, callsOf, grnPayload, grnSaved, refusal, type NewRecordPhone } from '@/tests/unsent/newRecordPhone';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() },
  Stack: { Screen: () => null },
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));
jest.mock('@/store/hooks', () => ({
  useAppStore: () => require('@/store').store,
  useAppDispatch: () => require('@/store').store.dispatch,
  useAppSelector: (selector: (state: unknown) => unknown) => selector(require('@/store').store.getState()),
}));
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/flashListMock'));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/components/ui/HeaderBackButton', () => ({ HeaderBackButton: () => null }));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => false }));
jest.mock('@/utils/alert', () => ({ askAlert: jest.fn(), showAlert: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));

const FIRST_REFUSED = '2026-11-27T04:00:00+00:00';
const SECOND_REFUSED = '2026-11-29T04:00:00+00:00';
const hidden = { includeHiddenElements: true };

const offlineNew = () => require('@/features/unsent/offlineNew') as typeof import('@/features/unsent/offlineNew');
const drafts = () => require('@/features/unsent/clashDrafts') as typeof import('@/features/unsent/clashDrafts');
const opener = () => require('@/features/unsent/openClashDraft') as typeof import('@/features/unsent/openClashDraft');
const router = () => (require('expo-router') as { router: { push: jest.Mock } }).router;
const toast = () => (require('@/utils/toast') as { showToast: jest.Mock }).showToast;

type Body = { localId: string; args: Record<string, unknown> };
const itemRows = () => rawRows<{ id: string; kind: string; state: string; body: string; held_id: string | null }>('items', 'ORDER BY seq');
const draftRows = () => rawRows<{ id: string; first_request_key: string; first_refused_at: number }>('drafts');
const activity = () => rawRows<{ event: string; number: string | null }>('activity', 'ORDER BY at, rowid');
const events = async () => (await activity()).map(entry => entry.event).sort();

const taken = (refusedAt: string) =>
  refusal('NUMBER_TAKEN', { draft: true, number: 'A-7', refused_at: refusedAt, holder: { grn_id: 'g-other', gr_no: 'A-7', customer_name: 'Bina Fictional Stores' } });
const holdOk = (args: Record<string, unknown>) => ({
  data: { success: true, held: (args.p_items as { request_key: string }[]).map((item, index) => ({ request_key: item.request_key, id: `held-${index + 1}`, state: 'held' })) },
  error: null,
});

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-27T09:00:00+05:30') });
  resetEnv();
  files.reset();
  server.reset();
  // A feed that carries the held items to staff-side roles (format 5), so a supervisor's decision reaches the phone.
  env.feed.format = 5;
  env.feed.rows.held_items = [];
  const feed = env.feed.rpc.bind(env.feed);
  env.feed.rpc = async (name, args) => {
    const answer = await feed(name, args);
    const data = answer.data as { success?: boolean; entities?: string[] } | null;
    if (name !== 'get_sync_start' || !data?.success || !data.entities || data.entities.includes('held_items')) return answer;
    return { ...answer, data: { ...data, entities: [...data.entities, 'held_items'] } };
  };
});
afterEach(async () => {
  await jest.advanceTimersByTimeAsync(50);
  await eraseEverything();
  await jest.advanceTimersByTimeAsync(50);
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const settle = () => jest.advanceTimersByTimeAsync(300);

async function save(form: Record<string, unknown> = {}, number = 'A-7') {
  const work = offlineNew().saveNewGrn(grnPayload({ number }) as never, { numberMode: 'typed', ...form } as never);
  await jest.advanceTimersByTimeAsync(100);
  return work;
}

/** A GRN numbered offline and refused when sent: the phone then holds one draft. */
async function phoneWithDraft() {
  const phone = await bootNewRecords();
  await phone.offline();
  await save();
  server.answers.save_grn = () => taken(FIRST_REFUSED);
  await phone.online();
  await phone.pass();
  const [draft] = await draftRows();
  server.calls.length = 0;
  return { phone, draft: draft! };
}

/** The draft saved again as `number` with no connection: its resend waits on the phone. */
async function resendQueued(number = 'A-8') {
  const { phone, draft } = await phoneWithDraft();
  await phone.offline();
  await save({ clashDraft: { id: draft.id, firstRequestKey: draft.first_request_key } }, number);
  const [item] = await itemRows();
  return { phone, draft, localId: (JSON.parse(item!.body) as Body).localId };
}

/** The resend is refused for another reason than its number and handed to the holding list. */
async function resendHeld() {
  const { phone, draft } = await resendQueued();
  server.answers.save_grn = () => refusal('RATE_MISSING', { lines: [{ item_name: 'Peas' }] });
  server.answers.hold_items = holdOk;
  await phone.online();
  await phone.pass();
  const handed = callsOf('hold_items')[0]!.args.p_items as { body: Body }[];
  return { phone, draft, body: handed[0]!.body };
}

/** A sync that brings the phone the recorder's held item in `state`. */
async function syncHeld(
  phone: NewRecordPhone,
  body: Body,
  state: 'held' | 'accepted' | 'rejected',
  acceptedAs: { grn_id: string; gr_no: string } | null = { grn_id: 'grn-server-9', gr_no: 'A-8' }
) {
  const row = {
    id: 'held-1',
    kind: 'newGrn',
    state,
    needs_decision: state === 'held',
    body,
    what: { key: 'offline.unsent.whatNewGrn' },
    customer_name: 'asha Traders',
    decided_at: state === 'held' ? null : '2026-11-27T08:00:00+05:30',
    result: state === 'accepted' ? acceptedAs : null,
    seen_at: null,
  };
  env.feed.changeAnswers.push({
    position: '1048577', as_of: env.feed.asOf, more: false, reload_all: null, reload: [],
    changes: [{ e: 'held_items', id: row.id, op: 'upsert', v: 'a'.repeat(16), row }],
  } as never);
  expect(await phone.phone.engine.syncNow('open')).toBe('done');
  await settle();
}

/** The draft as the person has it: locked (and how), or free. */
const lockOf = async () => (await drafts().listOwnDrafts())[0]!.lock;

async function expectLocked(draftId: string, kind: 'sending' | 'held') {
  expect(await lockOf()).toMatchObject({ kind, number: 'A-8' });
  expect(await drafts().ownDraftLock(draftId)).toMatchObject({ kind });
  expect(await drafts().countOwnDrafts()).toBe(0);
  expect(await drafts().deleteOwnDraft(draftId)).toBe(false);
  expect(await opener().openClashDraft(draftId)).toBe('locked');
  expect(router().push).not.toHaveBeenCalled();
  expect((await draftRows()).map(row => row.id)).toEqual([draftId]);
}
async function expectFree(draftId: string) {
  expect(await lockOf()).toBeNull();
  expect(await drafts().countOwnDrafts()).toBe(1);
  expect(await drafts().deleteOwnDraft(draftId)).toBe(true);
  expect(await draftRows()).toEqual([]);
}

describe('a draft with a resend on its way is locked, and every outcome frees or removes it', () => {
  it('unsent: it cannot be opened or deleted; accepted by the server: the draft is gone, one GRN was asked for', async () => {
    const { phone, draft } = await resendQueued();
    await expectLocked(draft.id, 'sending');

    server.answers.save_grn = () => grnSaved('A-8');
    await phone.online();
    await phone.pass();

    expect(await draftRows()).toEqual([]);
    expect(callsOf('save_grn')).toHaveLength(1);
  });

  it('the answer is lost: still locked, until the same request is answered', async () => {
    const { phone, draft } = await resendQueued();
    server.answers.save_grn = () => GATEWAY_TIMEOUT;
    await phone.online();
    await phone.pass(100);

    await expectLocked(draft.id, 'sending');
  });

  it('refused for its number again: free, with its first date', async () => {
    const { phone, draft } = await resendQueued();
    server.answers.save_grn = () => taken(SECOND_REFUSED);
    await phone.online();
    await phone.pass();

    const [after] = await draftRows();
    expect(after!.first_refused_at).toBe(Date.parse(FIRST_REFUSED));
    await expectFree(after!.id);
    expect(draft.id).not.toBe(after!.id);
  });

  it('the unsent GRN is deleted: free', async () => {
    const { phone, draft } = await resendQueued();
    const [item] = await itemRows();

    await phone.queue.deleteItem(item!.id);

    await expectFree(draft.id);
  });

  it('held for a supervisor: locked, before and after the phone has the held item', async () => {
    const { phone, draft, body } = await resendHeld();
    await expectLocked(draft.id, 'held');

    await syncHeld(phone, body, 'held');

    // The phone's own row has left: the lock is read from the held item of the copy.
    expect(await itemRows()).toEqual([]);
    await expectLocked(draft.id, 'held');
  });

  it('held and then accepted: the draft goes, with one "Accepted" entry that opens the GRN', async () => {
    const { phone, body } = await resendHeld();

    await syncHeld(phone, body, 'accepted');

    expect(await draftRows()).toEqual([]);
    expect((await events()).filter(event => event === 'accepted')).toHaveLength(1);
    await drafts().keepDraftsInTime();
    expect((await events()).filter(event => event === 'accepted')).toHaveLength(1);

    const screen = await showActivity();
    expect(screen.getByText('New GRN', hidden)).toBeOnTheScreen();
    const entry = screen.getByRole('button', { name: /New GRN, Accepted · GRN A-8/ });
    await press(screen, entry);
    expect(router().push).toHaveBeenCalledWith('/grn-details/grn-server-9');
  });

  it('held and then rejected: free again', async () => {
    const { phone, draft, body } = await resendHeld();

    await syncHeld(phone, body, 'rejected');

    expect((await events()).filter(event => event === 'accepted')).toEqual([]);
    await expectFree(draft.id);
  });
});

describe("a held resend's lock stays with the draft (Test's check of 11ded96d3)", () => {
  /** A resend held for a supervisor whose own item has left the phone for the copy. */
  async function heldInCopy() {
    const held = await resendHeld();
    await syncHeld(held.phone, held.body, 'held');
    expect(await itemRows()).toEqual([]);
    return held;
  }

  it('while the copy cannot be read the draft stays locked; a rejection read later frees it, and it stays free', async () => {
    const { draft, body } = await heldInCopy();

    // The app is opened again and the copy is not ready yet: it holds no held rows, which says nothing.
    const reopened = await bootNewRecords({ withCopy: false });
    await jest.advanceTimersByTimeAsync(2_000);
    await drafts().keepDraftsInTime();
    await expectLocked(draft.id, 'held');

    await reopened.phone.engine.startPhoneCopy();
    await syncHeld(reopened, body, 'rejected');
    expect(await lockOf()).toBeNull();

    // Opened again with the copy not ready: the lock does not come back.
    await bootNewRecords({ withCopy: false });
    await jest.advanceTimersByTimeAsync(2_000);
    await expectFree(draft.id);
  });
});

describe('the app is killed while an accepted resend is being marked sent', () => {
  it('leaves no free draft: the item is not marked sent without the draft going with it', async () => {
    const { phone, draft } = await resendQueued();
    // The draft's removal never happens: the step is cut off there.
    await rawRun("CREATE TRIGGER cut BEFORE DELETE ON drafts BEGIN SELECT RAISE(ABORT, 'cut off'); END");
    server.answers.save_grn = () => grnSaved('A-8');
    await phone.online();
    await phone.pass();

    expect((await itemRows()).map(item => item.state)).not.toContain('sent');
    await expectLocked(draft.id, 'sending');

    // Opened again: the server says what became of that request, and the draft goes with it.
    await rawRun('DROP TRIGGER cut');
    server.answers.get_submission_result = () => ({ data: { found: true, response: grnSaved('A-8').data }, error: null });
    const reopened = await bootNewRecords({ withCopy: false });
    await jest.advanceTimersByTimeAsync(2_000);
    await reopened.pass();

    expect(await draftRows()).toEqual([]);
    expect((await itemRows()).map(item => item.state)).toEqual(['sent']);
    // One GRN was asked for.
    expect(callsOf('save_grn')).toHaveLength(1);
  });
});

describe('an accepted held item with no number', () => {
  it('reads "Accepted" in Activity, never "Sent" (Design 13)', async () => {
    const { phone, body } = await resendHeld();

    await syncHeld(phone, body, 'accepted', null);

    const screen = await showActivity();
    // With no GRN to open the entry is no button.
    expect(screen.getByLabelText('New GRN, Accepted, 8:00 am')).toBeOnTheScreen();
    expect(screen.queryByLabelText(/New GRN, Sent,/)).not.toBeOnTheScreen();
  });
});

/** "Sync activity" on this phone, loaded from the same fresh modules as the phone. */
async function showActivity() {
  require('@testing-library/react-native/dist/matchers/extend-expect');
  const rtl = require('@testing-library/react-native/pure') as typeof import('@testing-library/react-native/pure');
  const React = require('react') as typeof import('react');
  const { GestureHandlerRootView } = require('react-native-gesture-handler') as typeof import('react-native-gesture-handler');
  const { UnsentItemsScreen } = require('@/features/unsent/UnsentItemsScreen') as typeof import('@/features/unsent/UnsentItemsScreen');
  await rtl.render(React.createElement(GestureHandlerRootView, null, React.createElement(UnsentItemsScreen)));
  await rtl.act(async () => {
    await settle();
  });
  return Object.assign(rtl.screen, { rtl });
}
type Screen = Awaited<ReturnType<typeof showActivity>>;
async function press(screen: Screen, node: Parameters<Screen['rtl']['userEvent']['press']>[0]) {
  await screen.rtl.userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(node);
  await screen.rtl.act(async () => {
    await settle();
  });
}
const actionsOf = (node: { props: Record<string, unknown> }) => (node.props.accessibilityActions as { name: string }[]).map(action => action.name);

describe('Sync activity shows the draft as it is', () => {
  it('a free draft says "Draft" and offers Open and Delete', async () => {
    const { draft } = await phoneWithDraft();
    const screen = await showActivity();

    const row = screen.getByRole('button', { name: /A-7.*Draft, not opened$/ });
    expect(screen.getByTestId(`draft-row-tag-${draft.id}`, hidden)).toHaveTextContent('Draft');
    expect(actionsOf(row)).toEqual(['activate', 'delete']);
  });

  it('a locked one says "Being sent" and the number, offers no Delete, and opens the unsent GRN', async () => {
    const { draft, localId } = await resendQueued();
    const screen = await showActivity();

    const row = screen.getByRole('button', { name: /Saved again as GRN A-8, waiting to be sent\. Cleared on .*, Being sent$/ });
    expect(screen.getByTestId(`draft-row-tag-${draft.id}`, hidden)).toHaveTextContent('Being sent');
    expect(screen.queryByTestId(`draft-row-unopened-${draft.id}`, hidden)).not.toBeOnTheScreen();
    expect(actionsOf(row)).toEqual(['activate']);

    await press(screen, row);
    expect(router().push).toHaveBeenCalledWith(`/grn-details/${localId}`);
  });

  it('a held one says "Held" and opens the held item', async () => {
    const { draft } = await resendHeld();
    const screen = await showActivity();

    const row = screen.getByRole('button', { name: /Sent as GRN A-8 and held for a supervisor\. Cleared on .*, Held$/ });
    expect(screen.getByTestId(`draft-row-tag-${draft.id}`, hidden)).toHaveTextContent('Held');
    expect(actionsOf(row)).toEqual(['activate']);

    await press(screen, row);
    expect(router().push).toHaveBeenCalledWith({ pathname: '/held-item/[id]', params: { id: 'held-1', own: '1' } });
  });

  it('a locked one whose number is not known says so with no blank in the sentence (Design 13)', async () => {
    const { draft } = await resendQueued();
    const [item] = await itemRows();
    const body = JSON.parse(item!.body) as Body;
    delete body.args.p_gr_no;
    await rawRun(`UPDATE items SET body = '${JSON.stringify(body)}'`);
    const screen = await showActivity();

    expect(screen.getByRole('button', { name: /This GRN was already saved again\. It can't be saved twice\., Being sent$/ })).toBeOnTheScreen();
    expect(screen.getByTestId(`draft-row-tag-${draft.id}`, hidden)).toHaveTextContent('Being sent');
  });

  it('a draft that cannot be put in the form says it could not be opened', async () => {
    await phoneWithDraft();
    await rawRun('UPDATE drafts SET form_row = NULL');
    const screen = await showActivity();

    await press(screen, screen.getByRole('button', { name: /A-7.*Draft/ }));

    expect(toast()).toHaveBeenCalledWith("Couldn't open this draft. Try again.");
    expect(router().push).not.toHaveBeenCalled();
  });
});

describe('a GRN sent without a photo that was missing on the phone', () => {
  const SENTENCE = 'A photo file is missing on this phone; the GRN was sent without it.';
  /** A GRN saved with no connection and sent; with `missing`, it names a photo whose file is not there. */
  async function sent(missing: boolean) {
    const phone = await bootNewRecords();
    await phone.offline();
    await save();
    const [item] = await itemRows();
    if (missing) {
      await rawRun(
        `INSERT INTO item_photos (item_id, file, client_photo_id, role) VALUES ('${item!.id}', 'file:///phone/documents/unsent-work/photos/gone.jpg', 'photo-1', 'header')`
      );
    }
    server.answers.save_grn = () => grnSaved('A-7');
    await phone.online();
    await phone.pass();
    return showActivity();
  }

  it('keeps the sentence on its "Sent" entry after the item is gone', async () => {
    const screen = await sent(true);

    expect(screen.getByText(SENTENCE)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: new RegExp(`New GRN A-7, Sent, .*${SENTENCE.replace('.', '\\.')}`) })).toBeOnTheScreen();
  });

  it('says nothing of photos on a GRN that had none missing', async () => {
    const screen = await sent(false);

    expect(screen.getByRole('button', { name: /New GRN A-7, Sent, / })).toBeOnTheScreen();
    expect(screen.queryByText(SENTENCE)).not.toBeOnTheScreen();
  });
});

describe('the app is killed while a refused GRN is becoming a draft', () => {
  const PHOTOS = ['file:///phone/documents/unsent-work/photos/one.jpg', 'file:///phone/documents/unsent-work/photos/two.jpg'];
  const inDrafts = () => [...files.held.keys()].filter(path => path.includes('unsent-work/drafts/'));

  it('loses no photo and leaves no stray file: the draft made after reopening has both', async () => {
    const phone = await bootNewRecords();
    await phone.offline();
    await save();
    const [item] = await itemRows();
    for (const [index, uri] of PHOTOS.entries()) {
      files.held.set(uri, 1200);
      await rawRun(`INSERT INTO item_photos (item_id, file, client_photo_id, role) VALUES ('${item!.id}', '${uri}', 'photo-${index}', 'header')`);
    }
    // The second copy into the drafts folder never ends: the app is killed there, before the step commits.
    const File = fileSystemModule().File;
    const real = File.prototype.copy;
    let copies = 0;
    const copy = jest.spyOn(File.prototype, 'copy').mockImplementation(function (this: InstanceType<typeof File>, to) {
      copies += 1;
      if (copies === 2) return new Promise<never>(() => undefined) as never;
      return real.call(this, to);
    });
    server.answers.save_grn = () => taken(FIRST_REFUSED);
    await phone.online();
    void phone.engine.sendNow('send-now');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(copies).toBe(2);
    expect(inDrafts()).toHaveLength(1);
    expect(await draftRows()).toEqual([]);
    copy.mockRestore();
    const [orphan] = inDrafts();

    const reopened = await bootNewRecords({ withCopy: false });
    await jest.advanceTimersByTimeAsync(2_000);
    await reopened.pass();

    expect(await draftRows()).toHaveLength(1);
    const photos = await rawRows<{ missing: number; file: string }>('draft_photos');
    expect(photos.map(photo => photo.missing)).toEqual([0, 0]);
    expect(inDrafts()).toHaveLength(2);
    expect(inDrafts()).not.toContain(orphan);
  });
});
