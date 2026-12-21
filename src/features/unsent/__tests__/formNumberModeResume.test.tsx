/**
 * WH-161 N5, changed by WH-693 (spec grn-number-offline-clash-draft.md step 4a, Design 9): an unfinished GRN form's number mode
 * goes into the kept form, but "Continue" decides it again from the connection and unsent work at that moment, never from what
 * was saved.
 *
 * Real: useFormDraft, formDrafts, formNumberMode, offlineNew's mode decision, the unsent store, the phone copy, the Redux store.
 * Faked at the edge: the server's answers, expo-sqlite, files, NetInfo, AppState, the signed-in person (newRecordPhone.ts), and the
 * "Continue / Start new" alert (the person's answer).
 */
import { eraseEverything, resetEnv } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { server } from '@/tests/unsent/unsentPhone';
import { bootNewRecords, LETTERS_RULE } from '@/tests/unsent/newRecordPhone';

jest.mock('@/store/hooks', () => ({
  useAppStore: () => require('@/store').store,
  useAppDispatch: () => require('@/store').store.dispatch,
  useAppSelector: (selector: (state: unknown) => unknown) => selector(require('@/store').store.getState()),
}));
jest.mock('@/utils/alert', () => ({
  askAlert: async (_title: string, _message: string, buttons: { value: string }[]) => buttons[0].value, // "Continue"
  showAlert: jest.fn(),
}));

type Rtl = typeof import('@testing-library/react-native/pure');
type Modes = typeof import('@/features/unsent/formNumberMode');

/**
 * The modules the test drives, loaded after the phone boots (bootPhone resets the module registry, so the renderer and the hook
 * must come from the same fresh React). `pure` because a test cannot register hooks; each test unmounts what it rendered.
 */
function load() {
  return {
    rtl: require('@testing-library/react-native/pure') as Rtl,
    modes: require('@/features/unsent/formNumberMode') as Modes,
    drafts: require('@/features/unsent/formDrafts') as typeof import('@/features/unsent/formDrafts'),
    useFormDraft: (require('@/features/unsent/useFormDraft') as typeof import('@/features/unsent/useFormDraft')).useFormDraft,
    store: (require('@/store') as typeof import('@/store')).store,
    grnSlice: require('@/store/slices/grnFormSlice') as typeof import('@/store/slices/grnFormSlice'),
  };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-27T09:00:00+05:30') });
  resetEnv();
  files.reset();
  server.reset();
});
afterEach(async () => {
  jest.useRealTimers();
  await eraseEverything();
});

describe('N5: a continued form decides its number mode again (WH-693)', () => {
  it('offline, the mode decided at open (typed: the phone numbers the GRN) is written with the kept form', async () => {
    const phone = await bootNewRecords({ rule: LETTERS_RULE });
    await phone.offline();
    const { rtl, modes, drafts, useFormDraft, store, grnSlice } = load();
    expect(await modes.decideFormNumberMode('grn')).toBe('typed');

    const hook = await rtl.renderHook(() => useFormDraft('grn', null, true, () => true));
    await rtl.act(async () => {
      store.dispatch(grnSlice.updateHeader({ customer_id: 'c1', customer_name: 'asha Traders' }));
      await jest.advanceTimersByTimeAsync(1_500);
    });
    await hook.unmount();

    const kept = await drafts.loadFormDraft('grn', null);
    expect(kept).not.toBeNull();
    expect((kept!.state as { numberMode?: string }).numberMode).toBe('typed');
  });

  it.each([
    ['pending', 'reachable', 'online'],
    ['typed', 'reachable', 'online'],
    ['pending', 'offline', 'typed'],
    ['online', 'offline', 'typed'],
  ] as const)('a form kept as %s and continued %s is %s', async (saved, connection, decided) => {
    const phone = await bootNewRecords({ rule: LETTERS_RULE });
    const { rtl, modes, drafts, useFormDraft, store, grnSlice } = load();
    const filled = grnSlice.default(undefined, grnSlice.updateHeader({ customer_id: 'c1', customer_name: 'asha Traders' }));
    expect(await drafts.saveFormDraft({ kind: 'grn', grnId: null, state: { ...filled, numberMode: saved }, customer: 'asha Traders' })).toBe(true);
    if (connection === 'offline') await phone.offline();

    const hook = await rtl.renderHook(() => useFormDraft('grn', null, true, () => true));
    await rtl.act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });
    expect(hook.result.current.ready).toBe(true);
    expect(store.getState().grnForm.header.customer_name).toBe('asha Traders');

    // Decided from the connection and unsent work now, never taken from what was saved (spec step 4a).
    expect(modes.getFormNumberMode('grn')).toBe(decided);
    // The form's open decision runs now: the mode "Continue" decided stands, even when the connection changes (rule 4).
    if (connection === 'offline') await phone.online();
    else await phone.offline();
    expect(await modes.decideFormNumberMode('grn')).toBe(decided);
    expect(modes.getFormNumberMode('grn')).toBe(decided);

    // Once the form closes, the next open decides afresh.
    await hook.unmount();
    expect(await modes.decideFormNumberMode('grn')).toBe(connection === 'offline' ? 'online' : 'typed');
  });
});
