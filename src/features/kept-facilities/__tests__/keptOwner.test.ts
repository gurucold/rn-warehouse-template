/**
 * WH-543, slice 6 (contract product/tech/wh-543-keep-facility-records.md section 5, section 14 Q5; card point 4 "a different person
 * signs in"): `settleKeptOwner(centralUserId)` and `isKeptPurging()`. The kept records of one person are erased, with revocation,
 * before a different person's first screen, and a crash at any step is followed by the same erase at the next start.
 *
 * Real: settleKeptOwner, eraseAllKept, leaveFacility with the app's store, the token store, the copy, the settings map. Faked at the
 * edge: the network, secure storage, SQLite, files.
 * Imports (section 10): `settleKeptOwner`, `isKeptPurging` from `@/features/kept-facilities/keptFacilities`.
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
import { isKeptPurging, settleKeptOwner } from '@/features/kept-facilities/keptFacilities';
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

describe('§5 open questions', () => {
  it.todo('QUESTION for Development (§5): "before the first screen, RouteGuard shows the start splash and openFacility answers busy while purging is true or the owner check has not yet run in this run of the app": which names do the route-guard test and the openFacility test use for "the owner check has not run yet" (a second export next to isKeptPurging, or isKeptPurging true until the first settleKeptOwner)? The RouteGuard and openFacility wiring tests (slice 6/7) wait for it.');
  it.todo('QUESTION for Development (§14 Q6): the first person\'s unfinished GRN forms stay in unsent-work.db and are never shown to a second person (card, Product Q6). Existing unsentStore.test.ts proves another person\'s rows are never listed or deleted; confirm that is enough for the card, or a settleKeptOwner case is wanted.');
});
