/**
 * WH-576 slice 4 (contract section 2 "Entry points" and section 5; cases A1c, E12c and E12d): what three of the ten entry
 * points do at the record limit with NOTHING unsent, which today never refuses:
 *  - 4: the quick rack or marking change, opening the sheet and its Save (A1c);
 *  - 9: "Create dispatch" on the Dispatch tab (E12c, Product P2);
 *  - 10: Save of a dispatch form, which no longer says "Your form is kept." (E12d, Design N1).
 * Entry points 1, 2, 3, 5 (A1c) and 6, 7, 8 (E12c) each have their own screen's harness: entryPointsGrnList, -GrnDetails,
 * -GrnReview, -OrderPage and -OrderPanel beside this file. The R5 cases here are the same three with no copy on the phone
 * (contract "No copy (R5)", answered 2026-12-10): connected, as today; with the connection gone, the limit dialog.
 *
 * Real: `useQuickChange` with its sheet, `useOpenNewDispatchForm`, `useDispatchSave`, `refuseAtLimit`, the gate, the unsent
 * store and file, the sync snapshot, the auth slice, i18n. Faked at the edge: expo-sqlite, files, NetInfo, the facility's
 * server, the dialog and the router (what they were asked to show or open), and `flushFormDraft` (asked or not).
 *
 * The limit is reached here as in case E7: a ready copy with no synced tick (the phone cannot tell). It is open with a tick
 * of this moment. Both are set with `updateSyncSnapshot`, as contract section 5 allows.
 */
import React from 'react';
import { Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { act, render, renderHook, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { env, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { rawRows, rawRun, server, unsentFileNames } from '@/tests/unsent/unsentPhone';
import { initUnsent } from '@/features/unsent/unsentStore';
import { flushFormDraft } from '@/features/unsent/useFormDraft';
import { workNow } from '@/features/unsent/workClock';
import { updateSyncSnapshot, type SyncSnapshot } from '@/features/phone-copy/syncStore';
import { setCopyOffline } from '@/features/phone-copy/syncEngine';
import { useQuickChange, type QuickChangeTarget } from '@/features/quick-change/useQuickChange';
import { useOpenNewDispatchForm } from '@/features/dispatch/hooks/useOpenNewDispatchForm';
import { useDispatchSave, type DispatchSaveForm } from '@/features/dispatch/hooks/useDispatchSave';
import '@/features/unsent/lotChangeKind';
import { saveOperatorServer } from '@/config/operatorServer';
import { setFacilityCapabilities } from '@/config/facilityCapabilities';
import { store } from '@/store';
import { setUserProfile } from '@/store/slices/authSlice';
import { showAlert } from '@/utils/alert';

jest.mock('react-redux', () => ({ useSelector: () => undefined, useDispatch: () => () => undefined }));
jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.sqlite(), { virtual: true });
jest.mock('expo-secure-store', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.secureStore());
jest.mock('expo-file-system', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule());
jest.mock('@react-native-community/netinfo', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.netinfo());
jest.mock('@/config/lanTransport', () => ({ ...require('@/tests/phoneCopy/phoneEnv').mockFactories.lan(), setLanContext: () => undefined }));
jest.mock('@/config/supabaseConfig', () => {
  const base = require('@/tests/phoneCopy/phoneEnv').mockFactories.supabase();
  const client = async () => ({
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      const unsent = require('@/tests/unsent/unsentPhone') as typeof import('@/tests/unsent/unsentPhone');
      unsent.server.calls.push({ name, args });
      return unsent.server.answers[name]?.(args) ?? unsent.NO_NETWORK;
    },
  });
  return { ...base, getAuthenticatedClient: client, getSupabaseClient: client };
});
jest.mock('@/store/hooks', () => {
  const theme = jest.requireActual('@/store/slices/themeSlice').default(undefined, { type: 'init' });
  return {
    useAppSelector: (select: (s: unknown) => unknown) => select({ theme, auth: { userProfile: { id: 'profile-1', role: 'staff' } } }),
    useAppDispatch: () => () => undefined,
  };
});
jest.mock('@/config/backendFeatures', () => ({ ...jest.requireActual('@/config/backendFeatures'), backendHasFeature: () => true }));
jest.mock('@/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn(), askAlert: jest.fn() }));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() },
  useFocusEffect: jest.fn(),
}));
jest.mock('@/features/unsent/useFormDraft', () => ({
  ...jest.requireActual('@/features/unsent/useFormDraft'),
  flushFormDraft: jest.fn(async () => undefined),
}));
// What a dispatch save reaches after the gate: the services at its edge.
jest.mock('@/services/orderEffects', () => ({
  ...jest.requireActual('@/services/orderEffects'),
  previewCreateDispatch: jest.fn(async () => null),
  previewUpdateDispatch: jest.fn(async () => null),
}));
jest.mock('@/hooks/useHaptics', () => ({ triggerSuccess: jest.fn(), triggerError: jest.fn(), triggerWarning: jest.fn() }));
jest.mock('@/features/dispatch/services/dispatchImageService', () => ({
  uploadDeferredDispatchImages: jest.fn(),
  unpreparedDispatchPhotos: () => 'ready',
  giveUpDispatchPhotos: jest.fn(),
}));
jest.mock('@/services/pdf-service', () => ({ generateDispatchPDF: jest.fn(), pdfRefusalSentence: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));

const SERVER = { origin: 'https://warehouse.example.test', instanceId: 'instance-a', displayName: 'Fictional Cold Store', companyName: 'Fictional Cold Store' };
const TARGET: QuickChangeTarget = { lotId: 'lot-0001', grnId: 'grn-0001', grnNumber: '12', customer: 'Asha Fictional Traders', itemName: 'Fictional Peas', shown: { rack: 'A-1', package_mark: 'M1' } };
const TITLE = 'Connect to record more';
const MESSAGE_UPDATED = 'This phone has not been updated for over 2 hours. Connect to the internet, then you can record more.';
const FORM_KEPT = 'Your form is kept. Finish it after connecting.';

type Tick = Partial<SyncSnapshot> & { syncedTick?: number | null };
/** A ready copy that was never synced by this build: the phone cannot tell, so the limit counts as reached (E7). */
const limitReached = () => updateSyncSnapshot({ phase: 'ready', feature: 'on', pending: false, syncedTick: null } as Tick);
/** A sync ended this moment: the whole 2 hours are ahead. */
const justSynced = () => updateSyncSnapshot({ phase: 'ready', feature: 'on', pending: false, syncedTick: workNow() } as Tick);
/** No copy on the phone (nothing loaded yet) and so no tick, on a connected phone: recording goes to the facility as today. */
const noCopy = () => updateSyncSnapshot({ phase: 'empty', feature: 'on', pending: false, asOf: null, syncedTick: null } as Tick);
/**
 * No copy, no tick, and the connection goes (the engine's flag and NetInfo): the limit reads "reached" and every entry
 * point shows the limit dialog (contract "No copy (R5)", answered 2026-12-10: Product's ruling with the fall-back P4).
 */
const noCopyOffline = () =>
  act(async () => {
    noCopy();
    await setReachable(false);
    setCopyOffline(true);
  });
/** One item of this person already waits on the phone. */
const keepOneItem = async () => {
  await rawRun(
    `INSERT INTO items (id, seq, scope, recorder_name, kind, request_key, body, state, attempts, what, recorded_at, recorded_tick) VALUES ('waiting-1', 1, '${JSON.stringify([SERVER.origin, SERVER.instanceId, 'user-1'])}', '', 'seeded', 'k-1', '{}', 'saved', 0, 'GRN 5: Rack changed', ${Date.now()}, ${Math.floor(workNow())})`
  );
  await initUnsent();
};
const MESSAGE_ONE = 'This phone has not been updated for over 2 hours, and 1 item is not sent. Connect and send it, then you can record more.';
const dialogs = () =>
  jest.mocked(showAlert).mock.calls.map(([title, message, buttons]) => ({ title, message, buttons: (buttons ?? []).map(button => button.text) }));
const items = () => rawRows<{ what: string }>('items', 'ORDER BY seq');
const settle = () => act(async () => { for (let i = 0; i < 150; i += 1) await new Promise(resolve => setImmediate(resolve)); });

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 640 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const Safe = ({ children }: { children: React.ReactNode }) => <SafeAreaProvider initialMetrics={METRICS}>{children}</SafeAreaProvider>;
function QuickChangeProbe() {
  const quick = useQuickChange();
  return (
    <>
      <Text testID="open" onPress={() => quick.open(TARGET)}>open</Text>
      {quick.sheet}
    </>
  );
}

beforeAll(async () => { await saveOperatorServer(SERVER); await initUnsent(); });
beforeEach(async () => {
  jest.clearAllMocks();
  files.reset();
  server.reset();
  env.subject = 'user-1';
  env.reachable = true;
  setCopyOffline(false);
  setFacilityCapabilities(SERVER, { sync: true });
  store.dispatch(setUserProfile({ id: 'profile-1', role: 'staff', name: 'Asha Fictional' } as never));
  if (unsentFileNames().length > 0) { await rawRun('DELETE FROM forms'); await rawRun('DELETE FROM items'); }
  await initUnsent();
});

// A send pass started by the last case ends before the file is torn down.
afterAll(async () => {
  await rawRun('DELETE FROM items');
  await initUnsent();
  await new Promise(resolve => setTimeout(resolve, 100));
});

describe('A1c: the quick rack or marking change (entry point 4)', () => {
  it('A1c: at the limit with nothing unsent, the dialog shows instead of the sheet', async () => {
    limitReached();
    await render(<QuickChangeProbe />, { wrapper: Safe });
    await userEvent.press(screen.getByTestId('open'));
    expect(dialogs()).toEqual([{ title: TITLE, message: MESSAGE_UPDATED, buttons: ['Close'] }]);
    expect(screen.queryByTestId('quick-change-sheet')).not.toBeOnTheScreen();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('A1c: the limit reached while the sheet is open: Save shows the dialog and saves nothing', async () => {
    justSynced();
    await render(<QuickChangeProbe />, { wrapper: Safe });
    await userEvent.press(screen.getByTestId('open'));
    expect(screen.getByTestId('quick-change-sheet')).toBeOnTheScreen();
    await userEvent.clear(screen.getByTestId('quick-change-mark'));
    await userEvent.type(screen.getByTestId('quick-change-mark'), 'M9');
    limitReached();
    await userEvent.press(screen.getByTestId('quick-change-save'));
    await settle();
    expect(dialogs()).toEqual([{ title: TITLE, message: MESSAGE_UPDATED, buttons: ['Close'] }]);
    expect(await items()).toEqual([]);
    expect(server.calls).toEqual([]);
  });

  it('A1c control: just synced, the sheet opens and no dialog shows', async () => {
    justSynced();
    await render(<QuickChangeProbe />, { wrapper: Safe });
    await userEvent.press(screen.getByTestId('open'));
    expect(screen.getByTestId('quick-change-sheet')).toBeOnTheScreen();
    expect(showAlert).not.toHaveBeenCalled();
  });

  it('R5 control: no copy on a connected phone: the sheet opens and no dialog shows', async () => {
    noCopy();
    await render(<QuickChangeProbe />, { wrapper: Safe });
    await userEvent.press(screen.getByTestId('open'));
    expect(screen.getByTestId('quick-change-sheet')).toBeOnTheScreen();
    expect(showAlert).not.toHaveBeenCalled();
  });

  it('R5: no copy on the phone and the connection gone: the limit dialog shows instead of the sheet', async () => {
    await render(<QuickChangeProbe />, { wrapper: Safe });
    await noCopyOffline();
    await userEvent.press(screen.getByTestId('open'));
    expect(dialogs()).toEqual([{ title: TITLE, message: MESSAGE_UPDATED, buttons: ['Close'] }]);
    expect(screen.queryByTestId('quick-change-sheet')).not.toBeOnTheScreen();
  });

  // Contract "No copy (R5)": the sheet was opened on a lot read from the facility while the first load was still running,
  // then the connection went. Save meets the limit dialog; no `lotChange` item is kept (lotChangeService.ts:174). The quick
  // change has no form record, so the message alone.
  it('R5: no copy, the connection gone while the sheet is open: Save shows the limit dialog and keeps nothing on the phone', async () => {
    noCopy();
    await render(<QuickChangeProbe />, { wrapper: Safe });
    await userEvent.press(screen.getByTestId('open'));
    await userEvent.clear(screen.getByTestId('quick-change-mark'));
    await userEvent.type(screen.getByTestId('quick-change-mark'), 'M9');
    await noCopyOffline();
    await userEvent.press(screen.getByTestId('quick-change-save'));
    await settle();
    expect(dialogs()).toEqual([{ title: TITLE, message: MESSAGE_UPDATED, buttons: ['Close'] }]);
    expect(await items()).toEqual([]);
    expect(server.calls).toEqual([]);
  });

  it('R5: the same Save with 1 item already kept: the dialog names it, no new item, and that item is unchanged', async () => {
    noCopy();
    await keepOneItem();
    const before = await items();
    expect(before).toHaveLength(1);
    await render(<QuickChangeProbe />, { wrapper: Safe });
    await userEvent.press(screen.getByTestId('open'));
    await userEvent.clear(screen.getByTestId('quick-change-mark'));
    await userEvent.type(screen.getByTestId('quick-change-mark'), 'M9');
    await noCopyOffline();
    await userEvent.press(screen.getByTestId('quick-change-save'));
    await settle();
    expect(dialogs()).toEqual([{ title: TITLE, message: MESSAGE_ONE, buttons: ['Sync activity', 'Close'] }]);
    expect(await items()).toEqual(before);
  });
});

describe('E12c: "Create dispatch" on the Dispatch tab (entry point 9)', () => {
  it('E12c: at the limit with nothing unsent it is refused like a GRN: the dialog, and no form opens', async () => {
    limitReached();
    const { result } = await renderHook(() => useOpenNewDispatchForm());
    await act(async () => { result.current(); });
    expect(dialogs()).toEqual([{ title: TITLE, message: MESSAGE_UPDATED, buttons: ['Close'] }]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('E12c control: just synced, the dispatch form opens', async () => {
    justSynced();
    const { result } = await renderHook(() => useOpenNewDispatchForm());
    await act(async () => { result.current(); });
    expect(showAlert).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith('/dispatch-form/step1');
  });

  it('R5: no copy on the phone and the connection gone: the limit dialog, and no form opens', async () => {
    await noCopyOffline();
    const { result } = await renderHook(() => useOpenNewDispatchForm());
    await act(async () => { result.current(); });
    expect(dialogs()).toEqual([{ title: TITLE, message: MESSAGE_UPDATED, buttons: ['Close'] }]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('R5 control: no copy on a connected phone: the dispatch form opens', async () => {
    noCopy();
    const { result } = await renderHook(() => useOpenNewDispatchForm());
    await act(async () => { result.current(); });
    expect(showAlert).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith('/dispatch-form/step1');
  });
});

describe('E12d: Save of a dispatch form (entry point 10)', () => {
  const submitForm = jest.fn();
  const form = {
    header: { disp_no: 'I0042', disp_date: '2026-12-09', customer_id: 'c1', customer_name: 'Asha Fictional Traders', registration: '', note: '' },
    items: [{ grnItems_id: 'lot-0001', disp_quantity: 4 }],
    images: [],
    isSaving: false,
    isCheckingAnswer: false,
    isReloading: false,
    isCreateMode: true,
    navigateToStep: jest.fn(),
    submitForm,
    getLoadedUpdatedAt: jest.fn(),
    reloadDispatch: jest.fn(),
    resetFormState: jest.fn(),
  } as unknown as DispatchSaveForm;
  const save = async () => {
    const { result } = await renderHook(() => useDispatchSave(form, undefined));
    await act(async () => { await result.current.handleSubmit(); });
    return result;
  };

  it('E12d: at the limit with nothing unsent: the message alone, Close alone; no "Your form is kept.", and no form is saved as unfinished', async () => {
    limitReached();
    await save();
    expect(dialogs()).toEqual([{ title: TITLE, message: MESSAGE_UPDATED, buttons: ['Close'] }]);
    expect(dialogs()[0].message).not.toContain(FORM_KEPT);
    expect(flushFormDraft).not.toHaveBeenCalled();
    expect(submitForm).not.toHaveBeenCalled();
  });

  it('E12d: at the limit with an item unsent: the count message with "Unsent items" and Close, and still no "kept" sentence', async () => {
    limitReached();
    await rawRun(
      `INSERT INTO items (id, seq, scope, recorder_name, kind, request_key, body, state, attempts, what, recorded_at, recorded_tick) VALUES ('waiting-1', 1, '${JSON.stringify([SERVER.origin, SERVER.instanceId, 'user-1'])}', '', 'seeded', 'k-1', '{}', 'saved', 0, 'GRN 5: Rack changed', ${Date.now()}, ${Math.floor(workNow())})`
    );
    await initUnsent();
    await save();
    expect(dialogs()).toEqual([
      {
        title: TITLE,
        message: 'This phone has not been updated for over 2 hours, and 1 item is not sent. Connect and send it, then you can record more.',
        buttons: ['Sync activity', 'Close'],
      },
    ]);
    expect(flushFormDraft).not.toHaveBeenCalled();
    expect(submitForm).not.toHaveBeenCalled();
  });

  it('E12d control: just synced, the Save is not refused', async () => {
    justSynced();
    await save();
    expect(jest.mocked(showAlert).mock.calls.map(([title]) => title)).not.toContain(TITLE);
    expect(flushFormDraft).not.toHaveBeenCalled();
  });

  it('R5: no copy on the phone and the connection gone: the limit dialog with no "kept" sentence, and nothing is sent or kept', async () => {
    await noCopyOffline();
    await save();
    expect(dialogs()).toEqual([{ title: TITLE, message: MESSAGE_UPDATED, buttons: ['Close'] }]);
    expect(flushFormDraft).not.toHaveBeenCalled();
    expect(submitForm).not.toHaveBeenCalled();
    expect(await items()).toEqual([]);
  });

  it('R5 control: no copy on a connected phone: the Save is not refused, and nothing is kept on the phone', async () => {
    noCopy();
    await save();
    expect(jest.mocked(showAlert).mock.calls.map(([title]) => title)).not.toContain(TITLE);
    expect(flushFormDraft).not.toHaveBeenCalled();
    expect(await items()).toEqual([]);
  });

  // Product P8 is closed (2026-12-09): P2 holds, a dispatch meets the 2-hour limit, so E12c and E12d stand as written.
});
