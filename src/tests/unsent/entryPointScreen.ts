/// <reference types="node" />
/// <reference types="jest" />
/**
 * What the WH-576 screen tests of the entry points share (contract section 2 "Entry points"; cases A1c, E12c, R5): the
 * phone under a real screen, the three states of the record limit, and the dialog's words from Design Part 15.2.
 *
 * Each test file mocks the edges itself (jest.mock is per file): expo-sqlite, secure store, files, NetInfo, the facility's
 * answers, `showAlert` and the router. Real: the screen, `refuseAtLimit`, the gate, the unsent store and its file, the
 * sync snapshot, the auth slice, i18n.
 *
 * The limit's states are set with `updateSyncSnapshot`, as contract section 5 allows:
 *  - reached: a ready copy with no synced tick (case E7: the phone cannot tell);
 *  - open: a ready copy with a tick of this moment;
 *  - no copy: nothing loaded yet (`phase: 'empty'`), no tick. Connected, recording goes to the facility as today; with
 *    no connection it is refused like the limit (contract section "No copy (R5)", answered 2026-12-10).
 */
import { act } from '@testing-library/react-native';
import { env, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { setCopyOffline } from '@/features/phone-copy/syncEngine';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { rawRows, rawRun, server, unsentFileNames } from '@/tests/unsent/unsentPhone';
import { initUnsent } from '@/features/unsent/unsentStore';
import { workNow } from '@/features/unsent/workClock';
import { updateSyncSnapshot, type SyncSnapshot } from '@/features/phone-copy/syncStore';
import { saveOperatorServer } from '@/config/operatorServer';
import { setFacilityCapabilities } from '@/config/facilityCapabilities';
import { store } from '@/store';
import { setUserProfile } from '@/store/slices/authSlice';
import { showAlert } from '@/utils/alert';

export const SERVER = { origin: 'https://warehouse.example.test', instanceId: 'instance-a', displayName: 'Fictional Cold Store', companyName: 'Fictional Cold Store' };

/** Design Part 15.2, word for word. */
export const WORDS = {
  en: {
    title: 'Connect to record more',
    messageUpdated: 'This phone has not been updated for over 2 hours. Connect to the internet, then you can record more.',
    messageOne: 'This phone has not been updated for over 2 hours, and 1 item is not sent. Connect and send it, then you can record more.',
    messageThree: 'This phone has not been updated for over 2 hours, and 3 items are not sent. Connect and send them, then you can record more.',
    formKept: 'Your form is kept. Finish it after connecting.',
    unsentItems: 'Unsent items',
    close: 'Close',
  },
  gu: {
    title: 'વધુ નોંધવા ઇન્ટરનેટ જોડો',
    messageUpdated: 'આ ફોન ૨ કલાકથી વધુ સમયથી અપડેટ થયો નથી. ઇન્ટરનેટ જોડો, પછી વધુ નોંધી શકશો.',
    messageOne: 'આ ફોન ૨ કલાકથી વધુ સમયથી અપડેટ થયો નથી, અને ૧ એન્ટ્રી મોકલવાની બાકી છે. ઇન્ટરનેટ જોડીને મોકલો, પછી વધુ નોંધી શકશો.',
    messageThree: 'આ ફોન ૨ કલાકથી વધુ સમયથી અપડેટ થયો નથી, અને ૩ એન્ટ્રી મોકલવાની બાકી છે. ઇન્ટરનેટ જોડીને મોકલો, પછી વધુ નોંધી શકશો.',
    formKept: 'તમારું ફોર્મ સાચવેલું છે. ઇન્ટરનેટ જોડ્યા પછી પૂરું કરો.',
    unsentItems: 'મોકલવાની બાકી એન્ટ્રી',
    close: 'બંધ કરો',
  },
} as const;

type Tick = Partial<SyncSnapshot> & { syncedTick?: number | null };
/** A ready copy that was never synced by this build: the phone cannot tell, so the limit counts as reached (E7). */
export const limitReached = () => updateSyncSnapshot({ phase: 'ready', feature: 'on', pending: false, syncedTick: null } as Tick);
/** A sync ended this moment: the whole 2 hours are ahead. */
export const justSynced = () => updateSyncSnapshot({ phase: 'ready', feature: 'on', pending: false, syncedTick: workNow() } as Tick);
/**
 * No copy on the phone (nothing loaded yet) and so no tick, on a CONNECTED phone: recording goes to the facility as today
 * (contract "No copy (R5)": "Connected with no copy the saves go to the server as today").
 */
export const noCopy = () => updateSyncSnapshot({ phase: 'empty', feature: 'on', pending: false, asOf: null, syncedTick: null } as Tick);
/**
 * No copy, no tick and no connection: the limit reads "reached" and every entry point shows the limit dialog (contract
 * "No copy (R5)", Product's ruling of 2026-12-10 with the fall-back P4). The connection is gone for the engine
 * (`isCopyOffline()`) and for NetInfo.
 */
export const noCopyOffline = () =>
  // A screen that is drawn hears of the lost connection: its redraw ends inside this.
  act(async () => {
    noCopy();
    await setReachable(false);
    setCopyOffline(true);
  });

export interface Shown { title: string; message: string; buttons: string[] }
/** The dialogs `showAlert` was asked to show, in order: title, message, button texts. */
export const dialogs = (): Shown[] =>
  jest.mocked(showAlert).mock.calls.map(([title, message, buttons]) => ({
    title: title as string,
    message: message as string,
    buttons: ((buttons ?? []) as { text: string }[]).map(button => button.text),
  }));
/** The limit dialog with nothing unsent: the message alone and "Close" alone. */
export const updatedDialog = (language: 'en' | 'gu' = 'en'): Shown => ({
  title: WORDS[language].title,
  message: WORDS[language].messageUpdated,
  buttons: [WORDS[language].close],
});

/** What the phone holds unsent, as the file has it. */
export const items = () => rawRows<{ id: string; what: string; state: string }>('items', 'ORDER BY seq');

/** `count` items of this person wait on the phone, recorded now. */
export async function seedUnsent(count: number): Promise<void> {
  const scope = JSON.stringify([SERVER.origin, SERVER.instanceId, 'user-1']);
  for (let i = 1; i <= count; i += 1) {
    await rawRun(
      `INSERT INTO items (id, seq, scope, recorder_name, kind, request_key, body, state, attempts, what, recorded_at, recorded_tick) VALUES ('waiting-${i}', ${i}, '${scope}', '', 'seeded', 'k-${i}', '{}', 'saved', 0, 'GRN ${i}: Rack changed', ${Date.now()}, ${Math.floor(workNow())})`
    );
  }
  await initUnsent();
}

/** `beforeAll`: the facility is chosen and the unsent file opened (the work clock starts). */
export async function startPhone(): Promise<void> {
  await saveOperatorServer(SERVER);
  await initUnsent();
}

/** `beforeEach`: a signed-in staff member on a connected phone with sync on and nothing unsent. */
export async function resetPhone(role: 'admin' | 'supervisor' | 'staff' = 'staff'): Promise<void> {
  files.reset();
  server.reset();
  env.subject = 'user-1';
  env.reachable = true;
  setCopyOffline(false);
  setFacilityCapabilities(SERVER, { sync: true });
  store.dispatch(setUserProfile({ id: 'profile-1', role, name: 'Asha Fictional' } as never));
  if (unsentFileNames().length > 0) {
    await rawRun('DELETE FROM forms');
    await rawRun('DELETE FROM items');
  }
  await initUnsent();
}

/** `afterAll`: a send pass started by the last case ends before the file is torn down. */
export async function stopPhone(): Promise<void> {
  if (unsentFileNames().length > 0) await rawRun('DELETE FROM items');
  await initUnsent();
  await new Promise(resolve => setTimeout(resolve, 100));
}

/** Lets what a press started (promises, a store notice) end. */
export const settle = () => act(async () => { for (let i = 0; i < 50; i += 1) await new Promise(resolve => setImmediate(resolve)); });
