/**
 * WH-543, slice 7 (contract product/tech/wh-543-keep-facility-records.md section 3 "Offline ... Back there must return to My
 * facilities KEEPING the records", section 15 answer 9): `leaveForFacilities(dispatch, { keep })`, the "Back" of the root's
 * "can't open" screens. `keep: true` (the load-error screen: no answer, being upgraded, the offline limit) is
 * `switchKeepingFacility`; `keep: false` ("Update the app", the backend-too-old screen, an unreadable store) is today's
 * `leaveFacility(dispatch, { localOnly: true })`, whose `failed` is answered as `cleanupFailed`.
 *
 * Real: leaveForFacilities, switchKeepingFacility, leaveFacility, the app's store, the token store, the copy, the too-old notes,
 * the i18n strings. Faked at the edge: the network, secure storage, SQLite, files, and the alert (what the person is told).
 * Imports (answer 9): `leaveForFacilities` from `@/features/kept-facilities/leaveForFacilities`.
 *
 * The alert for a switch that answers `failed` (Design, 2026-12-09, on the card): the built title `central.switch.failedTitle`, the
 * message `central.leave.switchFailedMessage` with the facility's name, one button. Its words are asserted in English and Gujarati.
 */
jest.mock('react-redux', () => ({ useDispatch: jest.fn(), useSelector: jest.fn(), useStore: jest.fn() }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '0.1.0' } } }));
jest.mock('@/config/sentryConfig', () => ({
  setSentryUser: jest.fn(), clearSentryUser: jest.fn(), captureException: jest.fn(), captureMessage: jest.fn(), addBreadcrumb: jest.fn(),
}));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    configure: jest.fn(), addEventListener: jest.fn(() => () => {}), refresh: jest.fn(async () => ({})),
    fetch: jest.fn(async () => ({ type: 'wifi', isConnected: true, isInternetReachable: true, details: null })),
  },
}));
jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/fakeExpoSqlite').expoSqliteModule(), { virtual: true });
jest.mock('expo-file-system', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule());
jest.mock('expo-file-system/legacy', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule(), { virtual: true });
// Only what the person is shown is replaced: the teardown uses the module's other exports (dropAlertsWithHandlers).
jest.mock('@/utils/alert', () => ({ ...jest.requireActual('@/utils/alert'), showAlert: jest.fn() }));

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { leaveForFacilities } from '@/features/kept-facilities/leaveForFacilities';
import * as keptFacilities from '@/features/kept-facilities/keptFacilities';
import { store } from '@/store';
import { queryClient } from '@/lib/queryClient';
import { getActiveOperatorServer } from '@/config/operatorServer';
import { AppTooOldError, getAppTooOld, reportAppTooOld } from '@/config/appTooOld';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { showAlert } from '@/utils/alert';
import { setLanguage, t } from '@/i18n';
import { fakeDatabaseNames, resetFakePhone } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { checkFacilityAgain, leavePhone, secure, server, signedInPhone } from '@/tests/helpers/offlineRoleServer';
import {
  CENTRAL_USER, FID_NORTH, LIVE_KEYS, NORTH, copyKeyName, dbName, entryOf, parkedKeysOf, parkedName, scopeOf,
} from '@/tests/helpers/keptPhone';

let copyDb: typeof import('@/features/phone-copy/copyDb');
let liveBefore: Record<string, string | undefined>;
const alerts = () => jest.mocked(showAlert).mock.calls.map(call => [call[0], call[1]]);
const FACILITY_LABEL = NORTH.companyName;
const tooOld = () => reportAppTooOld(new AppTooOldError('This facility needs a newer app', '9.0.0', '0.1.0'));

beforeEach(async () => {
  jest.mocked(showAlert).mockClear();
  resetFakePhone();
  files.reset();
  await signedInPhone();
  resetCentralStateForTests();
  setCentralState({ status: 'signedIn', user: { id: CENTRAL_USER, phoneNumber: '919000000001', name: null, createdAt: '' } });
  secure.set('secure_session_ends_at', String(Date.now() + 86_400_000));
  secure.set('secure_lan_key', JSON.stringify({ id: 'key-1', key: 'c'.repeat(64), facility: `${NORTH.origin}|${NORTH.instanceId}` }));
  liveBefore = Object.fromEntries(LIVE_KEYS.map(key => [key, secure.get(key)]));
  copyDb = require('@/features/phone-copy/copyDb') as typeof import('@/features/phone-copy/copyDb');
  const db = await copyDb.openCopy(scopeOf(NORTH));
  await db.run("INSERT OR REPLACE INTO meta(k, v) VALUES ('marker', 'north-record')");
  server.sent = [];
});
afterEach(async () => {
  jest.restoreAllMocks();
  await copyDb.eraseCopy();
  leavePhone();
});

describe('§3 keep: true ("Back" on the load-error screen: no answer, being upgraded, the offline limit)', () => {
  it('§3 answers left; the records and the parked sign-in stay, and the person is on My facilities', async () => {
    expect(await leaveForFacilities(store.dispatch, { keep: true })).toBe('left');
    expect(getActiveOperatorServer()).toBeNull();
    expect(fakeDatabaseNames()).toEqual([dbName(FID_NORTH)]);
    expect(secure.has(copyKeyName(FID_NORTH))).toBe(true);
    for (const key of LIVE_KEYS) expect(secure.get(parkedName(key, FID_NORTH))).toBe(liveBefore[key]);
    expect((await entryOf(FID_NORTH))?.state).toBe('parked');
    expect(alerts()).toEqual([]);
  });

  it('§3 nothing is revoked through a server that does not answer', async () => {
    await leaveForFacilities(store.dispatch, { keep: true });
    expect(server.sent.map(sent => sent.path)).not.toContain('/rest/v1/rpc/logout_session');
  });

  it('§3 passes { localOnly: true } to switchKeepingFacility so a fallback without a kept copy does not revoke', async () => {
    const switchSpy = jest.spyOn(keptFacilities, 'switchKeepingFacility');
    server.sync = false;
    await checkFacilityAgain();
    server.sent = [];
    expect(await leaveForFacilities(store.dispatch, { keep: true })).toBe('left');
    expect(switchSpy).toHaveBeenCalledWith(store.dispatch, { localOnly: true });
    expect(server.sent.map(sent => sent.path)).not.toContain('/rest/v1/rpc/logout_session');
  });

  it('§15.9 the records still open afterwards: the kept copy has the person\'s records', async () => {
    await leaveForFacilities(store.dispatch, { keep: true });
    const db = await copyDb.openCopy(scopeOf(NORTH));
    expect(await db.all('SELECT v FROM meta WHERE k = ?', ['marker'])).toEqual([{ v: 'north-record' }]);
  });

  it('§15.9 busy (a save is still being sent): the existing alert, nothing parked, the facility stays', async () => {
    jest.spyOn(queryClient, 'isMutating').mockReturnValue(1);
    expect(await leaveForFacilities(store.dispatch, { keep: true })).toBe('busy');
    expect(alerts()).toEqual([[t('auth.server.busyTitle'), t('central.leave.saveInFlight')]]);
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
    expect(getActiveOperatorServer()?.origin).toBe(NORTH.origin);
  });

  /** A switch that keeps the records, on a phone that refuses to save the sign-in (the refresh token cannot be parked). */
  async function switchThatCannotPark() {
    const real = jest.mocked(SecureStore.setItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (name, value, options) => {
      if (name === parkedName('secure_refresh_token', FID_NORTH)) throw new Error('keystore refused');
      return real(name, value, options);
    });
    try {
      return await leaveForFacilities(store.dispatch, { keep: true });
    } finally {
      jest.mocked(SecureStore.setItemAsync).mockImplementation(real);
    }
  }
  /** A notice with one button: no buttons given (the alert's own single button), or exactly one. */
  const buttonCounts = () => jest.mocked(showAlert).mock.calls.map(call => (call[2] === undefined ? 1 : call[2].length));

  it('§15.7, §15.9 failed (the phone refuses to save the sign-in): the person stays on the screen, nothing removed', async () => {
    expect(await switchThatCannotPark()).toBe('failed');
    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(getActiveOperatorServer()?.origin).toBe(NORTH.origin);
    for (const key of LIVE_KEYS) expect(secure.get(key)).toBe(liveBefore[key]);
    expect(fakeDatabaseNames()).toEqual([dbName(FID_NORTH)]);
  });

  it('§15.7 failed: one notice, "Couldn\'t switch facility", with the facility\'s name and the row to use instead, and one button', async () => {
    await switchThatCannotPark();
    expect(alerts()).toEqual([[
      "Couldn't switch facility",
      `${FACILITY_LABEL} is still open and nothing was removed. Try again, or use "Remove from this phone".`,
    ]]);
    expect(buttonCounts()).toEqual([1]);
  });

  it('§15.7 failed: the notice in Gujarati, word for word', async () => {
    setLanguage('gu');
    try {
      await switchThatCannotPark();
      expect(alerts()).toEqual([[
        'કોલ્ડ સ્ટોરેજ બદલી શકાયું નથી',
        `${FACILITY_LABEL} હજુ ખુલ્લું છે અને કશું કાઢવામાં આવ્યું નથી. ફરી પ્રયાસ કરો, અથવા "આ ફોનમાંથી કાઢી નાખો" વાપરો.`,
      ]]);
      expect(buttonCounts()).toEqual([1]);
    } finally {
      setLanguage('en');
    }
  });

  it('§15.7 failed: the keys are central.switch.failedTitle and central.leave.switchFailedMessage, and no "Closed ..." notice is shown', async () => {
    await switchThatCannotPark();
    expect(alerts()).toEqual([[t('central.switch.failedTitle'), t('central.leave.switchFailedMessage', { facility: FACILITY_LABEL })]]);
    expect(alerts().flat()).not.toContain(t('central.leave.leftTitle', { facility: FACILITY_LABEL }));
  });
});

describe('§15.9 keep: false ("Update the app", the backend-too-old screen, an unreadable store): today\'s leave', () => {
  it('§15.9 answers left; everything of the facility is erased from the phone and nothing is kept', async () => {
    expect(await leaveForFacilities(store.dispatch, { keep: false })).toBe('left');
    expect(getActiveOperatorServer()).toBeNull();
    expect(fakeDatabaseNames()).toEqual([]);
    expect(secure.has(copyKeyName(FID_NORTH))).toBe(false);
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
    expect(await entryOf(FID_NORTH)).toBeUndefined();
    expect(alerts()).toEqual([]);
  });

  it('§15.9 it is local only: nothing is revoked', async () => {
    await leaveForFacilities(store.dispatch, { keep: false });
    expect(server.sent.map(sent => sent.path)).not.toContain('/rest/v1/rpc/logout_session');
  });

  it('§15.9 a leave that fails part-way is answered cleanupFailed, with the existing "Closed {{facility}}" notice', async () => {
    // The last step of today's leave, forgetting the selected server's stored record, is refused (AsyncStorage's mock is a jest.fn).
    const realRemove = jest.mocked(AsyncStorage.multiRemove).getMockImplementation()!;
    jest.mocked(AsyncStorage.multiRemove).mockImplementation(async (keys, ...rest) => {
      if (keys.includes('operator_server_v1')) throw new Error('storage failed');
      return realRemove(keys, ...rest);
    });
    let outcome: string;
    try {
      outcome = await leaveForFacilities(store.dispatch, { keep: false });
    } finally {
      jest.mocked(AsyncStorage.multiRemove).mockImplementation(realRemove);
    }
    expect(outcome).toBe('cleanupFailed');
    expect(alerts()).toEqual([[
      t('central.leave.leftTitle', { facility: FACILITY_LABEL }),
      t('central.leave.cleanupFailed', { facility: FACILITY_LABEL }),
    ]]);
  });

  it('§15.9 busy: the existing alert and the facility stays', async () => {
    jest.spyOn(queryClient, 'isMutating').mockReturnValue(1);
    expect(await leaveForFacilities(store.dispatch, { keep: false })).toBe('busy');
    expect(alerts()).toEqual([[t('auth.server.busyTitle'), t('central.leave.saveInFlight')]]);
    expect(fakeDatabaseNames()).toEqual([dbName(FID_NORTH)]);
  });
});

describe('§15.9 today\'s side effects are kept: the "Update the app" note', () => {
  it.each([true, false])('§15.9 keep: %s clears the note once the facility is left', async keep => {
    tooOld();
    expect(getAppTooOld()).not.toBeNull();
    expect(await leaveForFacilities(store.dispatch, { keep })).toBe('left');
    expect(getAppTooOld()).toBeNull();
  });

  it.each([true, false])('§15.9 keep: %s leaves the note when the leave was refused as busy', async keep => {
    tooOld();
    jest.spyOn(queryClient, 'isMutating').mockReturnValue(1);
    expect(await leaveForFacilities(store.dispatch, { keep })).toBe('busy');
    expect(getAppTooOld()).not.toBeNull();
  });
});
