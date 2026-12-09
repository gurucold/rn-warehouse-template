/**
 * WH-543, slice 6 (contract product/tech/wh-543-keep-facility-records.md section 5, section 14 Q5; card point 4 "a different person
 * signs in"): `settleKeptOwner(centralUserId)` and `isKeptPurging()`. The kept records of one person are erased, with revocation,
 * before a different person's first screen, and a crash at any step is followed by the same erase at the next start.
 *
 * Real: settleKeptOwner, eraseAllKept, leaveFacility with the app's store, the token store, the copy, the settings map. Faked at the
 * edge: the network, secure storage, SQLite, files.
 * Imports (section 10, section 15 answer 10): `settleKeptOwner`, `isKeptPurging`, `isKeptOwnerSettled`, `subscribeKeptHold`,
 * `resetKeptOwnerForTests` from `@/features/kept-facilities/keptFacilities`.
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

import * as SecureStore from 'expo-secure-store';
import {
  isKeptOwnerSettled, isKeptPurging, resetKeptOwnerForTests, settleKeptOwner, subscribeKeptHold,
} from '@/features/kept-facilities/keptFacilities';
import { getActiveOperatorServer } from '@/config/operatorServer';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { resetFakePhone } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { leavePhone, secure, signedInPhone } from '@/tests/helpers/offlineRoleServer';
import {
  CENTRAL_USER, EAST, FID_SOUTH, NOTHING_LEFT, SOUTH, SOUTH_REFRESH, entryOf, facilityLeft, readIndex, routeSouth, seedParked,
  seedParkedSouth, southCalls, southLeft,
} from '@/tests/helpers/keptPhone';

const OTHER_PERSON = 'central-user-2';

beforeEach(async () => {
  resetFakePhone();
  files.reset();
  await signedInPhone();
  routeSouth();
  resetCentralStateForTests();
  setCentralState({ status: 'signedIn', user: { id: CENTRAL_USER, phoneNumber: '919000000001', name: null, createdAt: '' } });
});
afterEach(() => {
  jest.restoreAllMocks();
  leavePhone();
});

describe('§5 the same person, or nobody yet', () => {
  it('§5 the same person signing in again erases nothing', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER });
    await settleKeptOwner(CENTRAL_USER);
    expect((await southLeft()).database).toBe(true);
    expect((await readIndex())?.owner).toBe(CENTRAL_USER);
  });

  it('§5 an owner of null (no facility was ever kept) erases nothing', async () => {
    await seedParkedSouth({ owner: null });
    await settleKeptOwner(OTHER_PERSON);
    expect((await southLeft()).database).toBe(true);
  });

  it('§14 Q5 an association sign-in that ended on its own and returned for the same person keeps the records', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER });
    setCentralState({ status: 'signedOut', user: null });
    setCentralState({ status: 'signedIn', user: { id: CENTRAL_USER, phoneNumber: '919000000001', name: null, createdAt: '' } });
    await settleKeptOwner(CENTRAL_USER);
    expect(await entryOf(FID_SOUTH)).toMatchObject({ state: 'parked' });
    expect((await southLeft()).copyKey).toBe(true);
  });
});

describe('§5 a different person signs in', () => {
  it('§5 every kept facility is erased: parked sign-ins, copies, photos, settings records and entries', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER });
    await seedParked(EAST, { owner: CENTRAL_USER });
    await settleKeptOwner(OTHER_PERSON);
    expect(await facilityLeft(SOUTH)).toEqual(NOTHING_LEFT);
    expect(await facilityLeft(EAST)).toEqual(NOTHING_LEFT);
  });

  it('§5 each facility\'s session is revoked (the phone was offered no way to keep it)', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER, refresh: SOUTH_REFRESH });
    await settleKeptOwner(OTHER_PERSON);
    await new Promise(resolve => setImmediate(resolve));
    expect(southCalls.filter(call => call.url.endsWith('/logout_session')).map(call => call.body)).toEqual([{ p_refresh_token: SOUTH_REFRESH }]);
  });

  it('§5 a facility still selected is left too: no live sign-in and no selected server remain', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER });
    expect(getActiveOperatorServer()).not.toBeNull();
    await settleKeptOwner(OTHER_PERSON);
    expect(getActiveOperatorServer()).toBeNull();
    expect(secure.get('secure_auth_token')).toBeUndefined();
    expect(secure.get('secure_refresh_token')).toBeUndefined();
  });

  it('§5 the owner becomes the new person only after every entry is gone', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER });
    const ownerWhileErasing: Array<string | null | undefined> = [];
    const real = jest.mocked(SecureStore.deleteItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
      if (key.endsWith(`.${FID_SOUTH}`)) ownerWhileErasing.push((await readIndex())?.owner);
      return real(key);
    });
    await settleKeptOwner(OTHER_PERSON);
    expect(ownerWhileErasing.length).toBeGreaterThan(0);
    expect(ownerWhileErasing.every(owner => owner === CENTRAL_USER)).toBe(true);
    expect((await readIndex())?.owner).toBe(OTHER_PERSON);
  });

  it('§5 purging is true from the moment of the call (same tick) and false when it is done', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER });
    expect(isKeptPurging()).toBe(false);
    const settling = settleKeptOwner(OTHER_PERSON);
    expect(isKeptPurging()).toBe(true);
    await settling;
    expect(isKeptPurging()).toBe(false);
  });

  it('§5 purging stays true while an erase is still running', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER });
    const purgingSeen: boolean[] = [];
    const real = jest.mocked(SecureStore.deleteItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
      purgingSeen.push(isKeptPurging());
      return real(key);
    });
    await settleKeptOwner(OTHER_PERSON);
    expect(purgingSeen.length).toBeGreaterThan(0);
    expect(purgingSeen.every(Boolean)).toBe(true);
  });
});

describe('§5 crash-safe', () => {
  it('§5 a step that fails leaves the old owner on disk and the entry "erasing"; the next start erases the rest', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER });
    const real = jest.mocked(SecureStore.deleteItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
      if (key === `secure_refresh_token.${FID_SOUTH}`) throw new Error('keystore locked');
      return real(key);
    });
    await settleKeptOwner(OTHER_PERSON);
    expect((await readIndex())?.owner).toBe(CENTRAL_USER);
    expect((await entryOf(FID_SOUTH))?.state).toBe('erasing');
    expect(isKeptPurging()).toBe(false);
    // The mismatch between the owner on disk and the person signed in is the mark: the next start repeats the erase.
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(real);
    await settleKeptOwner(OTHER_PERSON);
    expect(await southLeft()).toEqual(NOTHING_LEFT);
    expect((await readIndex())?.owner).toBe(OTHER_PERSON);
  });

  it('§5 keys go first: what a crash leaves is a file nothing can open', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER });
    const fileSeenWithKey: boolean[] = [];
    const real = jest.mocked(SecureStore.deleteItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
      if (key === `secure_refresh_token.${FID_SOUTH}`) throw new Error('crash here');
      return real(key);
    });
    await settleKeptOwner(OTHER_PERSON);
    fileSeenWithKey.push(secure.has(`secure_phone_copy_key.${FID_SOUTH}`));
    expect(fileSeenWithKey).toEqual([false]);
  });

  it('§5 the second person never finds the first person\'s records: opening a copy for them makes an empty one', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER });
    await settleKeptOwner(OTHER_PERSON);
    const copyDb = require('@/features/phone-copy/copyDb') as typeof import('@/features/phone-copy/copyDb');
    const db = await copyDb.openCopy(JSON.stringify([SOUTH.origin, SOUTH.instanceId, 'user-other']));
    expect(await db.all('SELECT v FROM meta WHERE k = ?', ['marker'])).toEqual([]);
  });
});

describe('§15.10 the owner check of this run: isKeptOwnerSettled, subscribeKeptHold, resetKeptOwnerForTests', () => {
  beforeEach(() => resetKeptOwnerForTests());

  it('§15.10 from the start of the app neither flag is set: not settled, not purging', () => {
    expect(isKeptOwnerSettled()).toBe(false);
    expect(isKeptPurging()).toBe(false);
  });

  it('§15.10 settled is false until the first settleKeptOwner of this run has FINISHED, then true', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER });
    const settling = settleKeptOwner(CENTRAL_USER);
    expect(isKeptOwnerSettled()).toBe(false);
    await settling;
    expect(isKeptOwnerSettled()).toBe(true);
  });

  it('§15.10 it stays false while a different person\'s erase is still running', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER });
    const settledSeen: boolean[] = [];
    const real = jest.mocked(SecureStore.deleteItemAsync).getMockImplementation()!;
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
      settledSeen.push(isKeptOwnerSettled());
      return real(key);
    });
    await settleKeptOwner(OTHER_PERSON);
    expect(settledSeen.length).toBeGreaterThan(0);
    expect(settledSeen.every(seen => seen === false)).toBe(true);
    expect(isKeptOwnerSettled()).toBe(true);
  });

  it('§15.10 purging is true before the first await of EVERY call, the same person\'s too, and false when done', async () => {
    await seedParkedSouth({ owner: CENTRAL_USER });
    const settling = settleKeptOwner(CENTRAL_USER);
    expect(isKeptPurging()).toBe(true);
    await settling;
    expect(isKeptPurging()).toBe(false);
    expect((await southLeft()).database).toBe(true);
  });

  it('§15.10 a later settle of the same run keeps settled true while it runs', async () => {
    await settleKeptOwner(CENTRAL_USER);
    const again = settleKeptOwner(CENTRAL_USER);
    expect(isKeptOwnerSettled()).toBe(true);
    expect(isKeptPurging()).toBe(true);
    await again;
    expect(isKeptOwnerSettled()).toBe(true);
  });

  it('§15.10 resetKeptOwnerForTests puts both back to the start of the app', async () => {
    await settleKeptOwner(CENTRAL_USER);
    expect(isKeptOwnerSettled()).toBe(true);
    resetKeptOwnerForTests();
    expect(isKeptOwnerSettled()).toBe(false);
    expect(isKeptPurging()).toBe(false);
  });

  it('§15.10 subscribeKeptHold tells its listener when either flag changes, and no more after it is removed', async () => {
    const listener = jest.fn();
    const remove = subscribeKeptHold(listener);
    const seen: Array<{ purging: boolean; settled: boolean }> = [];
    listener.mockImplementation(() => { seen.push({ purging: isKeptPurging(), settled: isKeptOwnerSettled() }); });
    await settleKeptOwner(CENTRAL_USER);
    // Purging went up, and at the end purging went down and settled went up (in one notice or two).
    expect(seen[0]).toEqual({ purging: true, settled: false });
    expect(seen.at(-1)).toEqual({ purging: false, settled: true });
    remove();
    const calls = listener.mock.calls.length;
    await settleKeptOwner(CENTRAL_USER);
    expect(listener).toHaveBeenCalledTimes(calls);
  });
});
// The route guard's hold on these two flags is in src/navigation/__tests__/RouteGuardKeptHold.test.tsx, and openFacility's in
// src/config/__tests__/openFacilityKept.test.ts. Section 15 confirms that unsentStore.test.ts is enough for Product's Q6:
// settleKeptOwner never touches unsent-work.db.
