/**
 * WH-543, slice 5 (contract product/tech/wh-543-keep-facility-records.md section 9 "reconcileKept", section 13 "Crash during a
 * switch or a reopen", section 14 risk "the parking is the delicate part"): after a crash at any step of a switch or a reopen,
 * `reconcileKept()` (at every start, before the session restore) leaves ONE sign-in in use and never a parked token used after
 * its live twin was renewed. The failure-injection tests of the switch itself are in switchKeepingFacility.test.ts (slice 7).
 *
 * Real: reconcileKept and the kept index, the token store, the selected-server store, the copy, the settings map.
 * Faked at the edge: the network (offlineRoleServer), secure storage and AsyncStorage's mock, SQLite and files (tests/phoneCopy).
 * Imports (section 10): `reconcileKept` from `@/features/kept-facilities/keptFacilities`.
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

import AsyncStorage from '@react-native-async-storage/async-storage';
import { reconcileKept } from '@/features/kept-facilities/keptFacilities';
import { getActiveOperatorServer } from '@/config/operatorServer';
import { resetCentralStateForTests, setCentralState } from '@/config/centralState';
import { resetFakePhone, fakeDatabaseNames } from '@/tests/phoneCopy/fakeExpoSqlite';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { leavePhone, secure, signedInPhone } from '@/tests/helpers/offlineRoleServer';
import {
  CENTRAL_USER, FID_NORTH, FID_SOUTH, LIVE_KEYS, NORTH, NOTHING_LEFT, SOUTH, dbName, entryOf, parkedKeysOf, parkedName, readIndex,
  seedParkedSouth, southLeft, writeIndex,
} from '@/tests/helpers/keptPhone';

beforeEach(async () => {
  resetFakePhone();
  files.reset();
  await signedInPhone();
  resetCentralStateForTests();
  setCentralState({ status: 'signedIn', user: { id: CENTRAL_USER, phoneNumber: '919000000001', name: null, createdAt: '' } });
  secure.set('secure_session_ends_at', String(Date.now() + 86_400_000));
});
afterEach(() => {
  leavePhone();
});

/** North's live values copied to `.<fid>` keys, with a stale refresh token, as a crashed switch leaves them. */
const parkNorthStale = () => {
  for (const key of LIVE_KEYS) {
    const value = secure.get(key);
    if (value !== undefined) secure.set(parkedName(key, FID_NORTH), key === 'secure_refresh_token' ? 'z'.repeat(64) : value);
  }
};

describe('§9 an entry that says open but whose facility is not the selected one', () => {
  it('§9 with its parked token present: it is parked (the crash between steps 3 and 4 never reached)', async () => {
    await seedParkedSouth();
    const index = (await readIndex())!;
    await writeIndex(index.entries.map(entry => ({ ...entry, state: 'open' as const })));
    await reconcileKept();
    expect((await entryOf(FID_SOUTH))?.state).toBe('parked');
    expect(secure.has(parkedName('secure_refresh_token', FID_SOUTH))).toBe(true);
  });

  it('§9 with no parked token: everything of it is erased (it cannot be opened)', async () => {
    await seedParkedSouth();
    for (const key of parkedKeysOf(FID_SOUTH)) secure.delete(key);
    const index = (await readIndex())!;
    await writeIndex(index.entries.map(entry => ({ ...entry, state: 'open' as const })));
    await reconcileKept();
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });
});

describe('§9 an entry that says parked but whose facility is selected with a live token', () => {
  beforeEach(async () => {
    parkNorthStale();
    await writeIndex([{ fid: FID_NORTH, server: NORTH, state: 'parked', lastOpenedAt: Date.now(), checkedAt: null }]);
  });

  it('§9 the live sign-in wins: its refresh token is the one still used', async () => {
    const live = secure.get('secure_refresh_token');
    await reconcileKept();
    expect(secure.get('secure_refresh_token')).toBe(live);
    expect(secure.get('secure_refresh_token')).not.toBe('z'.repeat(64));
  });

  it('§13 never a parked token used after its live twin was renewed: the parked keys are removed', async () => {
    await reconcileKept();
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
  });

  it('§9 the entry is open again', async () => {
    await reconcileKept();
    expect((await entryOf(FID_NORTH))?.state).toBe('open');
  });
});

describe('§9 a facility selected with no live token but a parked one (the crash between steps 4 and 5)', () => {
  beforeEach(async () => {
    parkNorthStale();
    for (const key of LIVE_KEYS) secure.delete(key);
    await writeIndex([{ fid: FID_NORTH, server: NORTH, state: 'parked', lastOpenedAt: Date.now(), checkedAt: null }]);
  });

  it('§9 the selection is cleared, so the person lands on My facilities', async () => {
    expect(getActiveOperatorServer()?.origin).toBe(NORTH.origin);
    await reconcileKept();
    expect(getActiveOperatorServer()).toBeNull();
  });

  it('§9 the parked sign-in and the entry are kept', async () => {
    await reconcileKept();
    expect(secure.get(parkedName('secure_refresh_token', FID_NORTH))).toBe('z'.repeat(64));
    expect((await entryOf(FID_NORTH))?.state).toBe('parked');
  });
});

describe('§9 an entry in state erasing', () => {
  it('§4 is erased again: file, key, parked values, photos, settings record and entry', async () => {
    await seedParkedSouth();
    const index = (await readIndex())!;
    await writeIndex(index.entries.map(entry => ({ ...entry, state: 'erasing' as const })));
    await reconcileKept();
    expect(await southLeft()).toEqual(NOTHING_LEFT);
  });
});

describe('§1, §13 safety', () => {
  it('§1 an unreadable index: nothing is opened and nothing is erased for it (WH-355\'s rule)', async () => {
    await seedParkedSouth();
    await AsyncStorage.setItem('kept_facilities_v1', '{ not json');
    await reconcileKept();
    expect(fakeDatabaseNames()).toContain(dbName(FID_SOUTH));
    expect(parkedKeysOf(FID_SOUTH)).toHaveLength(7);
    expect(files.photos().filter(path => path.includes(FID_SOUTH))).toHaveLength(1);
    expect(await AsyncStorage.getItem('kept_facilities_v1')).toBe('{ not json');
  });

  it('§9 a phone with nothing to reconcile is left exactly as it was', async () => {
    const before = [...secure.entries()].sort();
    await reconcileKept();
    expect([...secure.entries()].sort()).toEqual(before);
    expect(getActiveOperatorServer()?.origin).toBe(NORTH.origin);
  });

  it('§9 a parked facility that is consistent is left alone', async () => {
    await seedParkedSouth();
    const before = JSON.stringify(await readIndex());
    await reconcileKept();
    expect(JSON.stringify(await readIndex())).toBe(before);
    expect((await southLeft()).parkedKeys).toHaveLength(7);
  });

  it('§9 can be repeated: a second run changes nothing the first did not', async () => {
    parkNorthStale();
    await writeIndex([{ fid: FID_NORTH, server: NORTH, state: 'parked', lastOpenedAt: Date.now(), checkedAt: null }]);
    await reconcileKept();
    const afterFirst = { secure: [...secure.entries()].sort(), index: await readIndex() };
    await reconcileKept();
    expect({ secure: [...secure.entries()].sort(), index: await readIndex() }).toEqual(afterFirst);
  });

  it('§9 a parked South whose files are there is not touched by the repair of North', async () => {
    await seedParkedSouth();
    parkNorthStale();
    const index = (await readIndex())!;
    await writeIndex([...index.entries, { fid: FID_NORTH, server: NORTH, state: 'parked', lastOpenedAt: Date.now(), checkedAt: null }]);
    await reconcileKept();
    expect((await entryOf(FID_SOUTH))?.state).toBe('parked');
    expect((await southLeft()).parkedKeys).toHaveLength(7);
    expect(SOUTH.origin).not.toBe(NORTH.origin);
  });
});

// Section 15 answer 4 (a live value that is absent is skipped, and its `.<fid>` key deleted) is tested where the parking is:
// switchKeepingFacility.test.ts.
describe('§15.5 an entry that says open, its facility selected with a live token, and `.<fid>` keys a failed rollback left', () => {
  beforeEach(async () => {
    parkNorthStale();
    await writeIndex([{ fid: FID_NORTH, server: NORTH, state: 'open', lastOpenedAt: Date.now(), checkedAt: null }]);
  });

  it('§15.5 the left-over `.<fid>` keys are deleted', async () => {
    expect(parkedKeysOf(FID_NORTH).length).toBeGreaterThan(0);
    await reconcileKept();
    expect(parkedKeysOf(FID_NORTH)).toEqual([]);
  });

  it('§15.5 live wins: every live value, the selection and the entry are as they were', async () => {
    const live = Object.fromEntries(LIVE_KEYS.map(key => [key, secure.get(key)]));
    const entryBefore = await entryOf(FID_NORTH);
    await reconcileKept();
    for (const key of LIVE_KEYS) expect(secure.get(key)).toBe(live[key]);
    expect(getActiveOperatorServer()?.origin).toBe(NORTH.origin);
    expect(await entryOf(FID_NORTH)).toEqual(entryBefore);
  });

  it('§15.5 the copy key of that facility is not one of them: it stays', async () => {
    secure.set(`secure_phone_copy_key.${FID_NORTH}`, JSON.stringify({ scope: 'scope', keyHex: 'ab'.repeat(32) }));
    await reconcileKept();
    expect(secure.has(`secure_phone_copy_key.${FID_NORTH}`)).toBe(true);
  });
});

describe('§9, §15.2 a missing index with the old build\'s copy present: adoptSingleSlot, then reconcileKept (the order of the start)', () => {
  const adoptSingleSlot = (selected: ReturnType<typeof getActiveOperatorServer>) =>
    (require('@/features/kept-facilities/adoptSingleSlot') as typeof import('@/features/kept-facilities/adoptSingleSlot')).adoptSingleSlot(selected);
  const legacyKey = JSON.stringify({ scope: JSON.stringify([NORTH.origin, NORTH.instanceId, 'user-asha']), keyHex: 'ab'.repeat(32) });

  it('§15.2 the adoption writes the entry and reconcileKept leaves it: open, legacyFiles, the single key and the sign-in untouched', async () => {
    secure.set('secure_phone_copy_key', legacyKey);
    expect(await readIndex()).toBeNull();
    await adoptSingleSlot(getActiveOperatorServer());
    const adopted = await entryOf(FID_NORTH);
    expect(adopted).toMatchObject({ state: 'open', legacyFiles: true, server: { origin: NORTH.origin, instanceId: NORTH.instanceId } });
    const before = [...secure.entries()].sort();
    await reconcileKept();
    expect(await entryOf(FID_NORTH)).toEqual(adopted);
    expect([...secure.entries()].sort()).toEqual(before);
    expect(secure.get('secure_phone_copy_key')).toBe(legacyKey);
    expect(getActiveOperatorServer()?.origin).toBe(NORTH.origin);
  });

  it('§15.2 both can run again at the next start and change nothing', async () => {
    secure.set('secure_phone_copy_key', legacyKey);
    await adoptSingleSlot(getActiveOperatorServer());
    await reconcileKept();
    const first = { secure: [...secure.entries()].sort(), index: JSON.stringify(await readIndex()) };
    await adoptSingleSlot(getActiveOperatorServer());
    await reconcileKept();
    expect({ secure: [...secure.entries()].sort(), index: JSON.stringify(await readIndex()) }).toEqual(first);
  });
});
