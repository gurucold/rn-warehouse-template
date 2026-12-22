/// <reference types="node" />
/// <reference types="jest" />
/**
 * WH-693 (Design 15; spec steps 15 and 15a; Product's ruling 2; Test's rework 3): the last step's Save on a form opened from a
 * clash draft.
 *  - A draft with photos that is answered "Possible duplicate" asks today's question; "Save anyway", or "Cancel" and a second
 *    Create GRN, gives one GRN with its photos.
 *  - A draft opened again after a photo copy of its form went missing gets the copy back.
 *  - With offline work off the draft is locked while its direct save runs, goes when the server accepts it and is free when the
 *    server refuses it.
 *  - A direct save whose answer the form never got (app killed, form left) is settled later from the server, by the request
 *    codes kept in the lock, never by sending it again (rework 4).
 *
 * Real: `GrnReviewStep`, `createGRN`, the queued Save, the queue, the send engine, the drafts and their lock, the unfinished
 * form, the unsent-work file, i18n. Faked at the edge: the server's answers, expo-sqlite, files, NetInfo, the dialog, the
 * router and the native pieces of the screen.
 */
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { configureStore } from '@reduxjs/toolkit';
import { setCopyOffline } from '@/features/phone-copy/syncEngine';
import { updateSyncSnapshot } from '@/features/phone-copy/syncStore';
import { GrnReviewStep } from '@/features/grn/screens/GrnReviewStep';
import { buildSaveGrnArgs } from '@/features/grn/services/saveGrnArgs';
import { countOwnDrafts, deleteOwnDraft, endDirectSave, keepDraftsInTime, listOwnDrafts, lockDraftForDirectSave, noteDirectSaveKey, noteSyncServerTime } from '@/features/unsent/clashDrafts';
import { loadFormDraft, saveFormDraft } from '@/features/unsent/formDrafts';
import { saveNewGrn } from '@/features/unsent/offlineNew';
import { openClashDraft } from '@/features/unsent/openClashDraft';
import { setOpenDraftLink } from '@/features/unsent/openDraftLink';
import { grnPhotosOf } from '@/features/unsent/queuedGrnSave';
import { sendNow } from '@/features/unsent/sendEngine';
import { setFacilityCapabilities } from '@/config/facilityCapabilities';
import grnFormReducer, { type GRNFormState } from '@/store/slices/grnFormSlice';
import themeReducer from '@/store/slices/themeSlice';
import { askAlert, showAlert } from '@/utils/alert';
import { env, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { addPhoto, GATEWAY_TIMEOUT, NO_NETWORK, rawRows, rawRun, server, type RpcAnswer } from '@/tests/unsent/unsentPhone';
import { duplicateWarning, grnSaved, refusal } from '@/tests/unsent/newRecordPhone';
import { justSynced, resetPhone, SERVER, settle, startPhone, stopPhone } from '@/tests/unsent/entryPointScreen';

jest.mock('react-redux', () => ({ useSelector: () => undefined, useDispatch: () => () => undefined }));
jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.sqlite(), { virtual: true });
jest.mock('expo-secure-store', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.secureStore());
jest.mock('expo-file-system', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule());
jest.mock('@react-native-community/netinfo', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.netinfo());
jest.mock('@/config/lanTransport', () => ({ ...require('@/tests/phoneCopy/phoneEnv').mockFactories.lan(), setLanContext: () => undefined }));
jest.mock('expo-crypto', () => {
  const nodeCrypto = require('node:crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: async (_algorithm: string, data: string) => nodeCrypto.createHash('sha256').update(data).digest('hex'),
    digest: async (_algorithm: string, data: Uint8Array) => new Uint8Array(nodeCrypto.createHash('sha256').update(data).digest()).buffer,
    getRandomBytesAsync: async (count: number) => new Uint8Array(nodeCrypto.randomBytes(count)),
    randomUUID: () => nodeCrypto.randomUUID(),
  };
});
jest.mock('@/config/supabaseConfig', () => {
  const base = require('@/tests/phoneCopy/phoneEnv').mockFactories.supabase();
  const { server: facility, NO_NETWORK } = require('@/tests/unsent/unsentPhone');
  const client = async () => ({
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      facility.calls.push({ name, args });
      return (await facility.answers[name]?.(args)) ?? NO_NETWORK;
    },
    storage: { from: () => ({ upload: async () => ({ data: {}, error: null }), remove: async () => ({ data: [], error: null }) }) },
  });
  return { ...base, getAuthenticatedClient: client, getSupabaseClient: client, beginOperatorMutation: () => () => undefined };
});

let mockStore: ReturnType<typeof makeStore>;
jest.mock('@/store/hooks', () => {
  const { useSyncExternalStore } = require('react');
  return {
    useAppDispatch: () => mockStore.dispatch,
    useAppSelector: (selector: (state: unknown) => unknown) => useSyncExternalStore(mockStore.subscribe, () => selector(mockStore.getState())),
  };
});
let mockForm: Record<string, unknown>;
jest.mock('@/hooks', () => ({ useGRNForm: () => mockForm }));
// The upload itself is faked for the direct save; the queued save sends its photos through the queue's own steps.
jest.mock('@/features/grn/services/imageUploadService', () => ({
  ...jest.requireActual('@/features/grn/services/imageUploadService'),
  generateTempGRNId: () => 'temp_grn_fixture',
  uploadGRNPhotos: jest.fn(async () => ({ uploadedCount: 2, failed: [] })),
  unpreparedGRNPhotos: jest.fn(() => null),
}));
jest.mock('@/features/grn/rates/useGrnRates', () => require('@/tests/helpers/grnRatesMock').grnRatesModuleMock());
jest.mock('@/features/grn/rates/GrnRatesSection', () => ({ GrnRatesSection: () => null }));
jest.mock('@/features/grn/rates/GrnRateSheet', () => ({ GrnRateSheet: () => null }));
jest.mock('@/features/item-pricing/useStandardRate', () => ({ useStandardRate: () => ({ rate: null, status: 'ready' }) }));
jest.mock('@/features/grn/components/ImageUploadButton', () => ({ ImageUploadButton: 'ImageUploadButton' }));
jest.mock('@/features/grn/components/ImagePreviewGrid', () => ({ ImagePreviewGrid: 'ImagePreviewGrid' }));
jest.mock('@/components/ConfirmDialog', () => ({
  ConfirmDialog: (props: { visible: boolean; onConfirm: () => unknown }) =>
    props.visible
      ? require('react').createElement(require('react-native').Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Confirm', onPress: props.onConfirm })
      : null,
}));
jest.mock('@/components/DocumentSuccessDialog', () => ({
  DocumentSuccessDialog: (props: { isVisible: boolean; documentData?: { documentNo: string } | null }) =>
    props.isVisible ? require('react').createElement(require('react-native').Text, null, `Saved GRN ${props.documentData?.documentNo}`) : null,
}));
jest.mock('@/components/WizardBottomBar', () => ({
  __esModule: true,
  default: (props: { onNext: () => unknown }) =>
    require('react').createElement(require('react-native').Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Wizard next', onPress: props.onNext }),
}));
jest.mock('expo-router', () => ({ router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() }, useRouter: () => ({ back: jest.fn() }), useFocusEffect: jest.fn(), useLocalSearchParams: () => ({}) }));
jest.mock('react-native-paper-dates', () => ({ DatePickerModal: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-paper', () => ({ Snackbar: 'Snackbar' }));
jest.mock('@/hooks/useHaptics', () => ({ triggerSuccess: jest.fn(), triggerError: jest.fn(), triggerWarning: jest.fn() }));
jest.mock('@/components/GRNStepIndicator', () => ({ GRNStepIndicator: 'GRNStepIndicator' }));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: 'PrintRangeDialog' }));
jest.mock('react-native-keyboard-aware-scroll-view', () => {
  const { createElement, forwardRef, useImperativeHandle } = require('react');
  const { ScrollView } = require('react-native');
  return {
    KeyboardAwareScrollView: forwardRef((props: Record<string, unknown>, ref: unknown) => {
      useImperativeHandle(ref, () => ({ scrollToPosition: () => undefined, scrollToFocusedInput: () => undefined }));
      return createElement(ScrollView, props);
    }),
  };
});
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
jest.mock('@/services/orderEffects', () => ({ ...jest.requireActual('@/services/orderEffects'), previewUpdateGrn: jest.fn(async () => null) }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn(), askAlert: jest.fn(), whenAlertsClosed: jest.fn(async () => undefined) }));
jest.mock('@/features/grn/schemas/grnValidation', () => ({
  ...jest.requireActual('@/features/grn/schemas/grnValidation'),
  validateStep3: jest.fn(async () => ({ isValid: true, errors: {} })),
}));
jest.mock('@/services/print-service', () => ({ printGRNRange: jest.fn() }));
jest.mock('@/services/pdf-service', () => ({ generateGRNPDF: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));

const CONNECTION = 'Check your connection';

const photo = (id: string, uri: string) => ({ id, fileName: uri.slice(uri.lastIndexOf('/') + 1), imageUrl: uri, uploadStatus: 'completed' as const });
/** A fictional Create GRN form with one GRN photo and one line photo, both picked into the cache. */
function typedForm() {
  const header = {
    gr_no: 'A-7', date: '2026-12-01', customer_id: 'c1', customer_name: 'Asha Fictional Traders', supervisor_id: 'sup-1',
    supervisor_name: 'Fictional Supervisor', sender_id: '', sender_name: '', registration: '', note: '', leon: false,
    pricing_mode: 'MONTHLY' as const,
    gr_images: [photo('aaaaaaaa-2222-4333-8444-555555555555', addPhoto('front.jpg'))],
  };
  const line = {
    grn_trl_id: '55555555-2222-4333-8444-555555555555', item_table_id: 'i1', item_name: 'Peas', packaging: 'Bag', qty: 10,
    stock: 10, weight: 25, rack: '', package_mark: '', trl_images: [photo('bbbbbbbb-2222-4333-8444-555555555555', addPhoto('bags.jpg'))],
  };
  return { ...grnFormReducer(undefined, { type: 'init' }), header, items: [line], currentStep: 1 } as unknown as GRNFormState;
}

function makeStore(grnForm: GRNFormState) {
  return configureStore({
    reducer: { grnForm: grnFormReducer, theme: themeReducer, auth: (s: unknown = { userProfile: { id: 'profile-1', role: 'staff' } }) => s },
    preloadedState: { grnForm: grnForm as never },
    middleware: defaults => defaults({ serializableCheck: false, immutableCheck: false }),
  });
}

const drafts = () => rawRows<{ id: string; direct_lock: string | null }>('drafts');
const draftPhotoFiles = () => [...files.held.keys()].filter(path => path.includes('unsent-work/drafts/'));
const events = async () => (await rawRows<{ event: string }>('activity', 'ORDER BY at, rowid')).map(row => row.event);
const dialogs = () => jest.mocked(showAlert).mock.calls.map(call => `${call[0]} ${call[1] ?? ''}`);

async function setOffline(offline: boolean) {
  await setReachable(!offline);
  setCopyOffline(offline);
}

/** A GRN with its two photos, saved with no connection and refused for its number when sent: the phone holds one draft. */
async function phoneWithDraft(): Promise<string> {
  const state = typedForm();
  await setOffline(true);
  expect(await saveFormDraft({ kind: 'grn', state: state as never, customer: state.header.customer_name })).toBeTruthy();
  const payload = { header: state.header, items: state.items, nonce: 'form-nonce-1' };
  const saved = await saveNewGrn(payload as never, { numberMode: 'typed', photos: grnPhotosOf(payload as never) });
  expect(saved.path).toBe('saved');
  server.answers.save_grn = () =>
    refusal('NUMBER_TAKEN', { draft: true, number: 'A-7', refused_at: '2026-11-27T04:00:00+00:00', holder: { grn_id: 'g-other', gr_no: 'A-7', customer_name: 'Bina Fictional Stores' } });
  // Sent a minute later: no form waits for the answer any more, so the refusal becomes a draft.
  await rawRun('UPDATE items SET recorded_at = recorded_at - 60000');
  await setOffline(false);
  await act(async () => {
    await sendNow('send-now');
  });
  await settle();
  const [draft] = await drafts();
  expect(draft).toBeDefined();
  server.calls.length = 0;
  return draft!.id;
}

/** The draft opened in the form, as the person has it, with the number changed to A-8 on step 1. */
async function openInForm(id: string) {
  expect(await openClashDraft(id)).toBe('opened');
  const open = await loadFormDraft('grn');
  const state = open!.state as GRNFormState;
  const header = { ...state.header, gr_no: 'A-8' };
  mockStore = makeStore({ ...state, header, currentStep: 1 });
  mockForm = {
    header, items: state.items, validationErrors: {}, grnId: null, tempGrnId: 'temp_grn_fixture', isSaving: false, isCreateMode: true,
    isGeneratingNumber: false, numberHint: null, numberReason: null, handleGrNoChange: jest.fn(), updateHeaderField: jest.fn(),
    updateHeaderFields: jest.fn(), navigateToStep: jest.fn(async () => true), resetFormState: jest.fn(), offerNextNumber: jest.fn(async () => 'A-9'),
  };
  setOpenDraftLink(state.clashDraft!);
  return state;
}
const photosOfForm = (state: GRNFormState) => [...(state.header.gr_images ?? []), ...state.items.flatMap(item => item.trl_images ?? [])].map(image => image.imageUrl);

const user = () => userEvent.setup({ delay: 0 });
/** "Create GRN" on the last step, then "Confirm", and everything the press starts. */
async function createGrn() {
  await user().press(screen.getByRole('button', { name: 'Wizard next' }));
  await settle();
  await user().press(screen.getByRole('button', { name: 'Confirm' }));
  await settle();
  await settle();
}

/** The facility warns of a likely duplicate while it is asked to, and saves the GRN when told to save anyway. */
function facilityWarnsOfDuplicate() {
  server.answers.save_grn = args => (args.p_warn_duplicate ? duplicateWarning() : grnSaved('A-8'));
  server.answers.register_grn_image_upload = args => ({
    data: { success: true, status: 'registered', image_id: `img-${args.p_file_name}`, storage_path: `grn/${args.p_file_name}`, upload_token: 't', bucket: 'grn-images' },
    error: null,
  });
  server.answers.confirm_grn_image_upload = () => ({ data: { success: true }, error: null });
}

/** One GRN was saved, with the GRN photo and the line's photo, and nothing of the draft is left. */
async function expectOneGrnWithItsPhotos() {
  const saves = server.calls.filter(call => call.name === 'save_grn');
  expect(saves.filter(call => !call.args.p_warn_duplicate)).toHaveLength(1);
  expect(saves.at(-1)!.args).toMatchObject({ p_gr_no: 'A-8', p_warn_duplicate: false });
  const registered = server.calls.filter(call => call.name === 'register_grn_image_upload').map(call => call.args);
  expect(registered).toHaveLength(2);
  expect(registered).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ p_grn_id: 'grn-server-1', p_image_type: 'header', p_file_size: 1200 }),
      expect.objectContaining({ p_grn_id: 'grn-server-1', p_image_type: 'item', p_grn_item_id: 'item-server-0', p_file_size: 1200 }),
    ])
  );
  expect(server.calls.filter(call => call.name === 'confirm_grn_image_upload')).toHaveLength(2);
  expect(screen.getByText('Saved GRN A-8')).toBeOnTheScreen();
  expect(await drafts()).toEqual([]);
  expect(await events()).toContain('draftSent');
  expect(dialogs().filter(text => text.includes(CONNECTION))).toEqual([]);
}

beforeAll(startPhone);
beforeEach(async () => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  await resetPhone();
  await rawRun('DELETE FROM drafts');
  await rawRun('DELETE FROM draft_photos');
  await rawRun('DELETE FROM activity');
  await setOffline(false);
  justSynced();
  // The phone holds a copy, so the facility's offline new records are on (`offlineNewOn`).
  updateSyncSnapshot({ format: 5 });
  env.reachable = true;
});
afterEach(() => {
  setOpenDraftLink(null);
  jest.restoreAllMocks();
});
afterAll(stopPhone);

describe('a draft with photos answered "Possible duplicate"', () => {
  it('Save anyway: one GRN with its photos, the draft gone, and never the connection sentence', async () => {
    const id = await phoneWithDraft();
    await openInForm(id);
    facilityWarnsOfDuplicate();
    jest.mocked(askAlert).mockResolvedValue('save');

    await render(<GrnReviewStep mode="create" />);
    await settle();
    await createGrn();

    expect(jest.mocked(askAlert).mock.calls.map(call => call[0])).toEqual(['Possible duplicate']);
    await expectOneGrnWithItsPhotos();
  });

  it('Cancel, then Create GRN again: asked again with the photos still there, then one GRN with its photos', async () => {
    const id = await phoneWithDraft();
    const state = await openInForm(id);
    facilityWarnsOfDuplicate();
    jest.mocked(askAlert).mockResolvedValueOnce('cancel').mockResolvedValueOnce('save');

    await render(<GrnReviewStep mode="create" />);
    await settle();
    await createGrn();

    // Cancel: the draft stays, free, with its own photos; the form's photos are where it names them; nothing waits to be sent.
    expect((await drafts()).map(row => row.id)).toEqual([id]);
    expect((await listOwnDrafts())[0]!.lock).toBeNull();
    expect(draftPhotoFiles()).toHaveLength(2);
    for (const file of photosOfForm(state)) expect(files.held.has(file)).toBe(true);
    expect(await rawRows('items')).toEqual([]);
    expect(await events()).not.toContain('draftSent');

    await createGrn();

    expect(jest.mocked(askAlert).mock.calls.map(call => call[0])).toEqual(['Possible duplicate', 'Possible duplicate']);
    await expectOneGrnWithItsPhotos();
  });
});

describe('a draft opened again after a photo copy of its form went missing', () => {
  it.each([
    ['under the name the form first had', (name: string) => name],
    ['under another name, as a refused resend once left it', (name: string) => name.replace('/form-', '/form-form-')],
  ])('the copy is put back %s, and the draft keeps its own file', async (_how, renamed) => {
    const id = await phoneWithDraft();
    expect(await openClashDraft(id)).toBe('opened');
    const [first] = photosOfForm((await loadFormDraft('grn'))!.state as GRNFormState);
    const named = renamed(first!);
    if (named !== first) {
      const [row] = await rawRows<{ state: string }>('forms');
      const short = (path: string) => path.slice(path.lastIndexOf('/') + 1);
      await rawRun(`UPDATE forms SET state = '${row!.state.split(short(first!)).join(short(named))}'`);
    }
    files.held.delete(first!);
    expect(files.held.has(named)).toBe(false);

    expect(await openClashDraft(id)).toBe('opened');

    const again = photosOfForm((await loadFormDraft('grn'))!.state as GRNFormState);
    expect(again[0]).toBe(named);
    expect(files.held.get(named)).toBe(1200);
    expect(draftPhotoFiles()).toHaveLength(2);
  });
});

describe('offline work off: the draft is saved directly', () => {
  async function formOfDraftWithOfflineOff() {
    const id = await phoneWithDraft();
    await openInForm(id);
    setFacilityCapabilities(SERVER, { sync: false });
    return id;
  }
  const save = async () => {
    await render(<GrnReviewStep mode="create" />);
    await settle();
    await createGrn();
  };
  async function expectLocked(id: string) {
    expect((await drafts())[0]!.direct_lock).not.toBeNull();
    expect((await listOwnDrafts())[0]!.lock).toMatchObject({ kind: 'sending', number: 'A-8' });
    expect(await countOwnDrafts()).toBe(0);
    expect(await deleteOwnDraft(id)).toBe(false);
    expect(await openClashDraft(id)).toBe('locked');
  }
  async function expectFree(id: string) {
    expect((await drafts()).map(row => [row.id, row.direct_lock])).toEqual([[id, null]]);
    expect((await listOwnDrafts())[0]!.lock).toBeNull();
    expect(await deleteOwnDraft(id)).toBe(true);
  }

  it.each([
    ['deleted', 'deleted', async (id: string) => {
      expect(await deleteOwnDraft(id)).toBe(true);
    }],
    ['cleared after its 14 days', 'cleared', async (_id: string) => {
      await noteSyncServerTime(Date.parse('2026-11-27T04:00:00+00:00') + 15 * 24 * 60 * 60 * 1000);
      await keepDraftsInTime();
    }],
  ])('a draft %s while its form is open: Create GRN still sends and saves', async (_how, event, remove) => {
    const id = await formOfDraftWithOfflineOff();
    await remove(id);
    expect(await drafts()).toEqual([]);
    expect(await events()).toContain(event);
    server.answers.save_grn = () => grnSaved('A-8');

    await save();

    expect(server.calls.filter(call => call.name === 'save_grn').map(call => call.args.p_gr_no)).toEqual(['A-8']);
    expect(screen.getByText('Saved GRN A-8')).toBeOnTheScreen();
    expect(dialogs()).toEqual([]);
  });

  it('it is locked while the request is out, and goes with "Draft sent" once the server accepts it', async () => {
    const id = await formOfDraftWithOfflineOff();
    let answer: (value: RpcAnswer) => void = () => undefined;
    server.answers.save_grn = () => new Promise<RpcAnswer>(resolve => { answer = resolve; });

    await save();

    // Saved directly: nothing was put in the queue. An app killed now would leave exactly this on the phone.
    expect(server.calls.filter(call => call.name === 'save_grn')).toHaveLength(1);
    expect(await rawRows('items')).toEqual([]);
    await expectLocked(id);
    expect(await lockDraftForDirectSave(id, { nonce: 'another-form', number: 'A-9' })).toMatchObject({ kind: 'sending' });

    await act(async () => answer(grnSaved('A-8')));
    await settle();

    expect(screen.getByText('Saved GRN A-8')).toBeOnTheScreen();
    expect(await drafts()).toEqual([]);
    expect(await events()).toContain('draftSent');
  });

  it('a draft that could not be removed after the server accepted it stays locked', async () => {
    const id = await formOfDraftWithOfflineOff();
    server.answers.save_grn = () => grnSaved('A-8');
    await rawRun("CREATE TRIGGER keep_drafts BEFORE DELETE ON drafts BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    try {
      await save();
      await expectLocked(id);
    } finally {
      await rawRun('DROP TRIGGER keep_drafts');
    }
  });

  it.each([
    ['its number is taken', () => refusal('NUMBER_TAKEN', { number: 'A-8' })],
    ['a line has no rate', () => refusal('RATE_MISSING', { lines: [{ item_name: 'Peas' }] })],
  ])('refused because %s: the draft stays and is free again', async (_why, answer) => {
    const id = await formOfDraftWithOfflineOff();
    server.answers.save_grn = answer;

    await save();

    expect(server.calls.filter(call => call.name === 'save_grn')).toHaveLength(1);
    await expectFree(id);
    expect(await events()).not.toContain('draftSent');
  });

  it('a possible duplicate answered with Cancel leaves the draft free', async () => {
    const id = await formOfDraftWithOfflineOff();
    facilityWarnsOfDuplicate();
    jest.mocked(askAlert).mockResolvedValue('cancel');

    await save();

    await expectFree(id);
  });
});

describe('offline work off: a direct save whose answer the form never got', () => {
  const DAY = 24 * 60 * 60 * 1000;
  /** The server time of the draft's first refusal: its 14 days are counted from here. */
  const REFUSED = Date.parse('2026-11-27T04:00:00+00:00');
  const found = (): RpcAnswer => ({ data: { found: true, response: grnSaved('A-8').data }, error: null });
  const notFound = (): RpcAnswer => ({ data: { found: false }, error: null });
  const sent = (name: string) => server.calls.filter(call => call.name === name);
  const directLock = async () => (await drafts())[0]?.direct_lock ?? null;

  // The server's time as last seen only goes up and outlives a case: each starts with none, or an earlier one's counts.
  beforeEach(async () => {
    await rawRun("DELETE FROM meta WHERE key LIKE 'server_time:%'");
  });

  async function formOfDraft() {
    const id = await phoneWithDraft();
    await openInForm(id);
    setFacilityCapabilities(SERVER, { sync: false });
    return id;
  }
  /** Create GRN pressed and the request out with no answer yet. */
  async function saveWithNoAnswer() {
    const id = await formOfDraft();
    server.answers.save_grn = () => new Promise<RpcAnswer>(() => undefined);
    const view = await render(<GrnReviewStep mode="create" />);
    await settle();
    await createGrn();
    expect(sent('save_grn')).toHaveLength(1);
    return { id, view };
  }
  /** The phone's clock `ms` ahead from here on. */
  function later(ms: number) {
    const now = Date.now.bind(Date);
    jest.spyOn(Date, 'now').mockImplementation(() => now() + ms);
  }
  const again = async () => {
    await keepDraftsInTime();
    await settle();
  };
  /**
   * The app is killed and opened again: the phone's file is as the dead run left it, the new run knows of no save still running
   * (`endDirectSave` is all the old run's memory there is), and the drafts' housekeeping runs as at app start.
   */
  async function reopen(id: string) {
    endDirectSave(id);
    await again();
  }
  async function killAndRestart(id: string, view: { unmount(): unknown }, after: number) {
    await view.unmount();
    later(after);
    await reopen(id);
  }
  /** The draft is still there, under its lock, and none of the person's actions reach it. */
  async function expectStillLocked(id: string) {
    expect((await drafts()).map(row => row.id)).toEqual([id]);
    expect(await directLock()).not.toBeNull();
    expect((await listOwnDrafts())[0]!.lock).toMatchObject({ kind: 'sending', number: 'A-8' });
    expect(await deleteOwnDraft(id)).toBe(false);
    expect(await openClashDraft(id)).toBe('locked');
    expect(await events()).not.toContain('draftSent');
  }
  async function expectFreeDraft(id: string) {
    expect((await drafts()).map(row => [row.id, row.direct_lock])).toEqual([[id, null]]);
    expect((await listOwnDrafts())[0]!.lock).toBeNull();
    expect(await events()).not.toContain('draftSent');
    expect(await openClashDraft(id)).toBe('opened');
  }
  async function expectGoneAsSent() {
    expect(await drafts()).toEqual([]);
    expect((await events()).filter(event => event === 'draftSent')).toHaveLength(1);
    expect(await events()).not.toContain('cleared');
    expect(draftPhotoFiles()).toEqual([]);
  }

  it('app killed and the server saved it: the draft goes with "Draft sent", asked by the code that was sent, nothing sent again', async () => {
    const { id, view } = await saveWithNoAnswer();
    const code = sent('save_grn')[0]!.args.p_idempotency_key;
    server.answers.get_submission_result = found;

    await killAndRestart(id, view, 1_000);

    await expectGoneAsSent();
    expect(sent('get_submission_result')[0]!.args).toEqual({ p_key: code });
    expect(sent('save_grn')).toHaveLength(1);
  });

  it('app killed and the server did not save it: the draft is free again, nothing sent by itself', async () => {
    const { id, view } = await saveWithNoAnswer();
    server.answers.get_submission_result = notFound;

    await killAndRestart(id, view, 60_000);

    await expectFreeDraft(id);
    expect(sent('save_grn')).toHaveLength(1);
  });

  it('"not found" for a request that may still be running keeps the draft locked', async () => {
    const { id, view } = await saveWithNoAnswer();
    server.answers.get_submission_result = notFound;

    await killAndRestart(id, view, 5_000);

    await expectStillLocked(id);
  });

  it('"not found" after the server no longer keeps the answer keeps the draft locked', async () => {
    const { id, view } = await saveWithNoAnswer();
    server.answers.get_submission_result = notFound;

    await killAndRestart(id, view, 7 * DAY);

    await expectStillLocked(id);
  });

  it.each([
    ['saved it', found, async (_id: string) => expectGoneAsSent()],
    ['did not save it', notFound, expectFreeDraft],
  ])('server unreachable: stays locked, and settles once it answers that it %s', async (_what, answer, expectSettled) => {
    const { id, view } = await saveWithNoAnswer();
    server.answers.get_submission_result = () => NO_NETWORK;

    await killAndRestart(id, view, 60_000);
    await expectStillLocked(id);

    server.answers.get_submission_result = answer;
    await again();

    await expectSettled(id);
    expect(sent('save_grn')).toHaveLength(1);
  });

  it('a form still saving is left alone: the server is not asked and its own answer settles the draft', async () => {
    const id = await formOfDraft();
    let answer: (value: RpcAnswer) => void = () => undefined;
    server.answers.save_grn = () => new Promise<RpcAnswer>(resolve => { answer = resolve; });
    server.answers.get_submission_result = notFound;
    await render(<GrnReviewStep mode="create" />);
    await settle();
    await createGrn();
    later(60_000);

    await again();

    expect(sent('get_submission_result')).toEqual([]);
    await expectStillLocked(id);

    await act(async () => answer(grnSaved('A-8')));
    await settle();
    await expectGoneAsSent();
  });

  it('the form left while the answer was being checked: the draft is settled later from the server', async () => {
    const id = await formOfDraft();
    server.answers.save_grn = () => GATEWAY_TIMEOUT;
    server.answers.get_submission_result = () => NO_NETWORK;
    const view = await render(<GrnReviewStep mode="create" />);
    await settle();
    await createGrn();
    await view.unmount();
    await settle();
    await expectStillLocked(id);

    server.answers.get_submission_result = found;
    await again();

    await expectGoneAsSent();
    expect(sent('save_grn')).toHaveLength(1);
  });

  it('when the code cannot be written into the lock nothing is sent, and the draft stays free', async () => {
    const id = await formOfDraft();
    server.answers.save_grn = () => grnSaved('A-8');
    await rawRun("CREATE TRIGGER no_code BEFORE UPDATE ON drafts WHEN NEW.direct_lock LIKE '%sentAt%' BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    try {
      await render(<GrnReviewStep mode="create" />);
      await settle();
      await createGrn();
    } finally {
      await rawRun('DROP TRIGGER no_code');
    }

    expect(sent('save_grn')).toEqual([]);
    await expectFreeDraft(id);
  });

  it('killed before any request code was written: free again, with no question to the server', async () => {
    const id = await phoneWithDraft();
    await lockDraftForDirectSave(id, { nonce: 'form-nonce-1', number: 'A-8' });

    await reopen(id);

    await expectFreeDraft(id);
    expect(sent('get_submission_result')).toEqual([]);
    expect(sent('save_grn')).toEqual([]);
  });

  it('two codes, one not answered for: stays locked', async () => {
    const id = await phoneWithDraft();
    await lockDraftForDirectSave(id, { nonce: 'form-nonce-1', number: 'A-8' });
    await noteDirectSaveKey(id, 'code-1', Date.now() - 60_000);
    await noteDirectSaveKey(id, 'code-2', Date.now() - 60_000);
    server.answers.get_submission_result = args => (args.p_key === 'code-1' ? notFound() : NO_NETWORK);

    await reopen(id);

    await expectStillLocked(id);
  });

  it('saved and already past its 14 days: it goes as "Draft sent", not "Cleared"', async () => {
    const { id, view } = await saveWithNoAnswer();
    server.answers.get_submission_result = found;
    await view.unmount();
    await noteSyncServerTime(REFUSED + 15 * DAY);

    await reopen(id);

    await expectGoneAsSent();
  });

  it('an old lock with no code stays locked, unasked, until day 14 clears the draft', async () => {
    const id = await phoneWithDraft();
    await rawRun(`UPDATE drafts SET direct_lock = '{"nonce":"form-nonce-1","number":"A-8"}'`);
    server.answers.get_submission_result = notFound;
    await noteSyncServerTime(REFUSED + 13 * DAY);

    await reopen(id);

    await expectStillLocked(id);
    expect(sent('get_submission_result')).toEqual([]);

    await noteSyncServerTime(REFUSED + 14 * DAY);
    await again();

    expect(await drafts()).toEqual([]);
    expect(await events()).toContain('cleared');
    expect(await events()).not.toContain('draftSent');
  });
});
