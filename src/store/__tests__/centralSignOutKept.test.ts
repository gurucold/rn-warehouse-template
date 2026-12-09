/**
 * WH-543, slice 6 (contract product/tech/wh-543-keep-facility-records.md section 4; card point 4 "Sign out of this phone"):
 * "Sign out of this phone", "Sign out on all phones" and "Delete my account" (centralSignOut.ts) call `eraseAllKept({ revoke: true })`
 * after `leaveSelectedFacility` and before the association sign-out; an entry left 'erasing' answers `facilityCleanup: 'failed'`;
 * it works offline; `owner` becomes null.
 *
 * Real: centralSignOut, leaveFacility, the app's store, eraseAllKept, the copy, the token store. Faked at the edge: the network
 * (offlineRoleServer), the central service (`@/config/centralSession`: it is another service), secure storage, SQLite, files.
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
const mockCentralEvents: Array<{ event: string; southLeft: boolean }> = [];
jest.mock('@/config/centralSession', () => ({
  signOutCentral: jest.fn(async () => { await mockNote('central sign-out'); return true; }),
  signOutAllCentralSessions: jest.fn(async () => { await mockNote('central sign-out all'); return { ok: true, cleared: true }; }),
  deleteCentralAccount: jest.fn(async () => { await mockNote('central delete'); return { ok: true, userId: 'central-user-1' }; }),
}));
async function mockNote(event: string) {
  const { southLeft: left, NOTHING_LEFT: nothing } = require('@/tests/helpers/keptPhone') as typeof import('@/tests/helpers/keptPhone');
  mockCentralEvents.push({ event, southLeft: JSON.stringify(await left()) === JSON.stringify(nothing) });
}

import * as SecureStore from 'expo-secure-store';
import { deleteAccountEverywhere, signOutAllDevices, signOutEverywhere } from '../centralSignOut';
import { store } from '@/store';
import { queryClient } from '@/lib/queryClient';
import { signOutAllCentralSessions } from '@/config/centralSession';
import { getActiveOperatorServer } from '@/config/operatorServer';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { resetFakePhone } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { leavePhone, signedInPhone } from '@/tests/helpers/offlineRoleServer';
import {
  CENTRAL_USER, EAST, FID_SOUTH, NOTHING_LEFT, SOUTH, SOUTH_REFRESH, entryOf, facilityLeft, readIndex, routeSouth, seedParked,
  seedParkedSouth, southCalls, southLeft,
} from '@/tests/helpers/keptPhone';

beforeEach(async () => {
  mockCentralEvents.length = 0;
  resetFakePhone();
  files.reset();
  await signedInPhone();
  routeSouth();
  resetCentralStateForTests();
  setCentralState({ status: 'signedIn', user: { id: CENTRAL_USER, phoneNumber: '919000000001', name: null, createdAt: '' } });
  await seedParkedSouth({ refresh: SOUTH_REFRESH });
  await seedParked(EAST);
});
afterEach(() => {
  jest.restoreAllMocks();
  leavePhone();
});

const ACTIONS = [
  ['Sign out of this phone', () => signOutEverywhere(store.dispatch)],
  ['Sign out on all phones', () => signOutAllDevices(store.dispatch)],
  ['Delete my account', () => deleteAccountEverywhere(store.dispatch)],
] as const;

describe.each(ACTIONS)('§4 %s', (_name, run) => {
  it('§4 removes every kept facility\'s records and the open one\'s, and answers ok', async () => {
    await expect(run()).resolves.toEqual({ ok: true });
    expect(await facilityLeft(SOUTH)).toEqual(NOTHING_LEFT);
    expect(await facilityLeft(EAST)).toEqual(NOTHING_LEFT);
    expect(getActiveOperatorServer()).toBeNull();
  });

  it('§4 the kept records are gone before the association sign-out runs', async () => {
    await run();
    expect(mockCentralEvents).toHaveLength(1);
    expect(mockCentralEvents[0]!.southLeft).toBe(true);
  });

  it('§4 each kept facility\'s session is revoked at its facility', async () => {
    await run();
    await new Promise(resolve => setImmediate(resolve));
    expect(southCalls.filter(call => call.url.endsWith('/logout_session')).map(call => call.body)).toEqual([{ p_refresh_token: SOUTH_REFRESH }]);
  });

  it('§4 the owner is null afterwards (no person owns anything on this phone)', async () => {
    await run();
    expect((await readIndex())?.owner ?? null).toBeNull();
  });

  it('§4 it works with no connection: the records go and the answer is ok', async () => {
    const base = global.fetch;
    global.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).startsWith(SOUTH.origin) ? Promise.reject(new Error('fetch failed: no route')) : base(input, init)) as typeof fetch;
    await expect(run()).resolves.toEqual({ ok: true });
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });

  it('§4 an entry left "erasing" answers facilityCleanup: failed (the existing notice), and the sign-out still finished', async () => {
    const real = jest.mocked(SecureStore.deleteItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
      if (key === `secure_refresh_token.${FID_SOUTH}`) throw new Error('keystore locked');
      return real(key);
    });
    await expect(run()).resolves.toEqual({ ok: true, facilityCleanup: 'failed' });
    expect((await entryOf(FID_SOUTH))?.state).toBe('erasing');
    expect(mockCentralEvents).toHaveLength(1);
  });

  it('§4 a write in flight refuses the whole action and nothing kept is erased', async () => {
    jest.spyOn(queryClient, 'isMutating').mockReturnValue(1);
    await expect(run()).resolves.toMatchObject({ ok: false, reason: 'busy' });
    expect((await southLeft()).database).toBe(true);
    expect(mockCentralEvents).toEqual([]);
  });
});

describe('§4 Sign out on all phones when the service refuses', () => {
  it('§4 the facility was left first and the kept records are erased, as the facility is: the person can try again', async () => {
    jest.mocked(signOutAllCentralSessions).mockResolvedValueOnce({ ok: false, error: 'network' } as never);
    await expect(signOutAllDevices(store.dispatch)).resolves.toMatchObject({ ok: false, reason: 'central' });
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });
});

describe('§4 open questions', () => {
  it.todo('QUESTION for Development (§4): "Delete my account at {{facility}}" (deleteFacilityAccount, centralSignOut.ts:168) removes the open facility\'s index entry and leaves the kept ones. Is its removal inside deleteFacilityAccount or inside leaveFacility? The test needs the delete endpoint faked and waits for the answer.');
  it.todo('QUESTION for Development (§4): when the central sign-out itself fails (local_clear_failed) after the kept records were erased, is that still the right order (erase first)? Section 4 says "before the association sign-out"; the tests assume so.');
});
