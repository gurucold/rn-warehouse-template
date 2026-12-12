/**
 * WH-543: a phone with one facility open (North, the facility `signedInPhone` signs in at) and the means to put a second one
 * (South) on it as a KEPT facility, in the exact shapes the contract gives (product/tech/wh-543-keep-facility-records.md
 * sections 1 and 2): the seven parked secure values `<key>.<fid>`, the kept-facility index `kept_facilities_v1`, the settings map
 * `offline_start_v2`, a copy file with its key, and photos.
 *
 * Only edges are faked (the network by `offlineRoleServer`, the phone's SQLite and files by tests/phoneCopy). A test file that
 * uses this helper must declare, at its top:
 *   jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/fakeExpoSqlite').expoSqliteModule(), { virtual: true });
 *   jest.mock('expo-file-system', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule());
 *   jest.mock('expo-file-system/legacy', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule(), { virtual: true });
 * plus the mocks `OfflineStartRoleRecheck.test.ts` declares for react-redux, sentry, netinfo and expo-constants.
 * Nothing here imports a module that the build adds, so it type-checks before the build.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { digestOf } from '@/utils/tokenDigest';
import { ASHA, FACILITY, jwt, json, secure } from './offlineRoleServer';
import { DOCUMENT_DIRECTORY, files } from '@/tests/phoneCopy/fakeFiles';

export type Facility = { origin: string; instanceId: string; displayName: string; companyName: string };
export const NORTH: Facility = { ...FACILITY };
export const SOUTH: Facility = {
  origin: 'https://south-cold.example.test', instanceId: 'instance-south', displayName: 'South', companyName: 'South Cold Store',
};
export const CENTRAL_USER = 'central-user-1';
/** The first 16 hex characters of digestOf(origin + '|' + instanceId) (contract section 0); slice 1's tests prove the product's. */
export const fidOf = (facility: Pick<Facility, 'origin' | 'instanceId'>) => digestOf(`${facility.origin}|${facility.instanceId}`).slice(0, 16);
export const FID_NORTH = fidOf(NORTH);
export const FID_SOUTH = fidOf(SOUTH);

/** The seven secure values of a facility sign-in (section 1). */
export const LIVE_KEYS = [
  'secure_auth_token', 'secure_refresh_token', 'secure_token_expires', 'secure_operator_identity',
  'cached_user_profile', 'secure_session_ends_at', 'secure_lan_key',
] as const;
export const parkedName = (key: string, fid: string) => `${key}.${fid}`;
export const parkedKeysOf = (fid: string) => [...secure.keys()].filter(key => key.endsWith(`.${fid}`) && key !== `secure_phone_copy_key.${fid}`);
export const copyKeyName = (fid: string) => `secure_phone_copy_key.${fid}`;
export const dbName = (fid: string) => `phone-copy-${fid}.db`;
export const scopeOf = (facility: Facility, subject = 'user-asha') => JSON.stringify([facility.origin, facility.instanceId, subject]);

export const SOUTH_REFRESH = 'e'.repeat(64);
export const NORTH_REFRESH = 'a'.repeat(64);
export const T0 = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
export { DAY };

/** The index as the contract stores it. */
export type IndexEntry = {
  fid: string; server: Facility; state: 'open' | 'parked' | 'erasing'; legacyFiles?: true; lastOpenedAt: number; checkedAt: number | null;
};
export const writeIndex = (entries: IndexEntry[], owner: string | null = CENTRAL_USER) =>
  AsyncStorage.setItem('kept_facilities_v1', JSON.stringify({ owner, entries }));
export async function readIndex(): Promise<{ owner: string | null; entries: IndexEntry[] } | null> {
  const raw = await AsyncStorage.getItem('kept_facilities_v1');
  if (!raw) return null;
  try {
    return JSON.parse(raw) as { owner: string | null; entries: IndexEntry[] };
  } catch {
    return null;
  }
}
export const entryOf = async (fid: string) => (await readIndex())?.entries.find(entry => entry.fid === fid);
export const readSettingsMap = async () => JSON.parse((await AsyncStorage.getItem('offline_start_v2')) ?? '{}') as Record<string, { origin: string; instanceId: string; config: { anonKey: string; supabaseUrl: string } }>;

const base64Url = (value: unknown) => btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
/** Structurally valid non-expired test anon JWT (passes classifyAnonKey without embedding a real secret). */
export const testAnonKey = (tag: string) =>
  `${base64Url({ alg: 'HS256', typ: 'JWT' })}.${base64Url({ role: 'anon', iss: tag, exp: 9999999999 })}.test-anon-signature`;

export const publicConfigOf = (facility: Facility, anonKey = testAnonKey(facility.instanceId)) => ({
  supabaseUrl: facility.origin, anonKey, environment: 'production', version: '0.1.0', maintenanceMode: false,
  instanceId: facility.instanceId, displayName: facility.displayName, companyName: facility.companyName,
  canonicalOrigin: facility.origin, supportedApiVersions: ['1'], minimumClientVersion: '0.1.0', capabilities: { sync: true },
  urls: { publicConfig: `${facility.origin}/functions/v1/get-public-config`, fullConfig: `${facility.origin}/functions/v1/get-config` },
});

/**
 * Parks South as the product does after a switch: the seven values under `.<fid>`, the settings record, the index entry and
 * a copy file with its own key and some photos. Needs the build's copyDb (slice 2) to make the file with its key.
 */
export async function seedParked(facility: Facility, over: {
  lastOpenedAt?: number; checkedAt?: number | null; owner?: string | null; confirmedAt?: number; refresh?: string; expiresAt?: number;
} = {}): Promise<void> {
  const fid = fidOf(facility);
  const now = over.lastOpenedAt ?? Date.now();
  const confirmedAt = over.confirmedAt ?? now;
  const session = `session-${facility.instanceId}`;
  secure.set(parkedName('secure_auth_token', fid), jwt('user-asha', session));
  secure.set(parkedName('secure_refresh_token', fid), over.refresh ?? SOUTH_REFRESH);
  secure.set(parkedName('secure_token_expires', fid), String(over.expiresAt ?? Date.now() + 3600_000));
  secure.set(parkedName('secure_operator_identity', fid), `${facility.origin}|${facility.instanceId}`);
  secure.set(parkedName('cached_user_profile', fid), JSON.stringify({
    profile: { ...ASHA }, cachedAt: confirmedAt, confirmedAt, seenAt: confirmedAt, scope: JSON.stringify([facility.origin, 'user-asha', session]),
  }));
  secure.set(parkedName('secure_session_ends_at', fid), String(Date.now() + DAY));
  secure.set(parkedName('secure_lan_key', fid), JSON.stringify({ id: session, key: 'c'.repeat(64), facility: `${facility.origin}|${facility.instanceId}` }));
  await AsyncStorage.setItem('offline_start_v2', JSON.stringify({
    ...(await readSettingsMap()),
    [fid]: { origin: facility.origin, instanceId: facility.instanceId, config: publicConfigOf(facility), savedAt: now },
  }));
  const copyDb = require('@/features/phone-copy/copyDb') as typeof import('@/features/phone-copy/copyDb');
  const db = await copyDb.openCopy(scopeOf(facility));
  await db.run("INSERT OR REPLACE INTO meta(k, v) VALUES ('marker', 'south-record')");
  await copyDb.closeCopy();
  files.held.set(`${DOCUMENT_DIRECTORY}phone-copy-photos/${fid}/photo-1`, 1200);
  const previous = (await readIndex())?.entries.filter(entry => entry.fid !== fid) ?? [];
  await writeIndex(
    [...previous, { fid, server: facility, state: 'parked', lastOpenedAt: now, checkedAt: over.checkedAt ?? null }],
    over.owner === undefined ? CENTRAL_USER : over.owner
  );
}
export const seedParkedSouth = (over: Parameters<typeof seedParked>[1] = {}) => seedParked(SOUTH, over);

/** What is left of one kept facility on the phone, in one object, so a test can say "nothing is left". */
export async function facilityLeft(facility: Facility) {
  const fid = fidOf(facility);
  const { fakeDatabaseNames } = require('@/tests/phoneCopy/fakeExpoSqlite') as typeof import('@/tests/phoneCopy/fakeExpoSqlite');
  return {
    parkedKeys: parkedKeysOf(fid),
    copyKey: secure.has(copyKeyName(fid)),
    database: fakeDatabaseNames().includes(dbName(fid)),
    photos: files.photos().filter(path => path.includes(fid)),
    settings: Boolean((await readSettingsMap())[fid]),
    indexEntry: Boolean(await entryOf(fid)),
  };
}
export const southLeft = () => facilityLeft(SOUTH);
/** A third facility, for tests that keep two. */
export const EAST: Facility = {
  origin: 'https://east-cold.example.test', instanceId: 'instance-east', displayName: 'East', companyName: 'East Cold Store',
};
export const FID_EAST = fidOf(EAST);
export const NOTHING_LEFT = { parkedKeys: [], copyKey: false, database: false, photos: [], settings: false, indexEntry: false };

/**
 * Wraps the current `global.fetch`: South's discovery and its refresh RPC are answered here and logged with the token sent;
 * everything else goes on to the facility fake. `refresh.answer` is what South's `refresh_jwt_token` says.
 */
export const southCalls: { url: string; body: unknown; apikey: string | null; bearer: string | null }[] = [];
export const refresh = {
  /** 'ok' renews; 'rejected' is { success: false }; 'down' has no answer; 5xx is a server error; 'limit' is 429. */
  answer: 'ok' as 'ok' | 'rejected' | 'down' | '500' | 'upgrading' | 'limit' | 'keyRejected',
  /** The answers used one after the other before `answer` (for the repeat on no answer). */
  queue: [] as Array<'ok' | 'rejected' | 'down' | '500' | 'upgrading' | 'limit' | 'keyRejected'>,
  newRefresh: 'f'.repeat(64),
};
export function routeSouth(): void {
  const base = global.fetch;
  southCalls.length = 0;
  refresh.answer = 'ok';
  refresh.queue = [];
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(typeof input === 'object' && 'url' in input ? input.url : input);
    if (!url.startsWith(SOUTH.origin)) return base(input, init);
    const headers = new Headers(init?.headers);
    southCalls.push({
      url, body: init?.body ? JSON.parse(String(init.body)) : null, apikey: headers.get('apikey'), bearer: headers.get('Authorization'),
    });
    if (url.endsWith('/functions/v1/get-public-config')) return json({ success: true, data: publicConfigOf(SOUTH, testAnonKey('south-rotated')) });
    if (url.endsWith('/rest/v1/rpc/refresh_jwt_token')) {
      const mode = refresh.queue.shift() ?? refresh.answer;
      if (mode === 'down') throw new Error('fetch failed: java.net.UnknownHostException: Unable to resolve host "south-cold.example.test"');
      if (mode === '500') return json({ message: 'database unavailable' }, 500);
      if (mode === 'upgrading') return json({ message: 'being upgraded', code: 'UPGRADING' }, 503);
      if (mode === 'limit') return json({ message: 'rate limited' }, 429);
      if (mode === 'keyRejected') return json({ message: 'Invalid authentication credentials' }, 401);
      if (mode === 'rejected') return json({ success: false, message: 'Invalid refresh token' });
      return json({ success: true, access_token: jwt('user-asha', 'session-south'), refresh_token: refresh.newRefresh, expires_in: 3600 });
    }
    return json({ success: true });
  }) as unknown as typeof fetch;
}
