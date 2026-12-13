/**
 * Revocation check for kept facilities when "My facilities" is focused (WH-543, contract §7, §15.12, §15.13).
 * Sends one `refresh_jwt_token` call per online parked facility (at most every 10 minutes; skips local-only
 * facilities per Product Q12), updates the parked session on acceptance, and erases it on definitive refusal.
 */
import NetInfo from '@react-native-community/netinfo';
import * as SecureStore from 'expo-secure-store';
import { httpOrigin, validatePublicConfig } from '@/config/bootstrapValidation';
import { isGatewayKeyRejection } from '@/config/gatewayRejection';
import { readOfflineStart, rememberOfflineStart } from '@/config/offlineStart';
import type { OperatorServer } from '@/config/operatorServer';
import { isDefinitiveRefreshException, isDefinitiveRefreshRejection } from '@/config/supabaseConfig';
import type { PublicConfig } from '@/services/configService';
import { eraseKeptFacility, runInKeptQueue } from './keptFacilities';
import { loadKept, updateKept, type KeptEntry } from './keptIndex';
import { parkedKeyName, readParkedRefreshToken } from './keptPark';

/** Minimum gap between checks of the same kept facility (10 minutes; Product Q2). */
export const KEPT_CHECK_MIN_GAP_MS = 600_000;

const CHECK_TIMEOUT_MS = 15_000;
const REFRESH_TOKEN_KEY = 'secure_refresh_token';
const AUTH_TOKEN_KEY = 'secure_auth_token';
const TOKEN_EXPIRES_KEY = 'secure_token_expires';
const CACHED_PROFILE_KEY = 'cached_user_profile';

type RefreshAttempt =
  | { kind: 'ok'; accessToken: string; refreshToken: string; expiresIn: number }
  | { kind: 'rejected' }
  | { kind: 'key_rejected' }
  | { kind: 'no_answer' }
  | { kind: 'transient' };

async function fetchJsonWithTimeout(url: string, init: RequestInit): Promise<{ status: number; ok: boolean; url: string; body: unknown } | 'no_answer'> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  if (typeof (timer as { unref?: () => void }).unref === 'function') {
    (timer as { unref: () => void }).unref();
  }
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return { status: response.status, ok: response.ok, url: response.url ?? '', body };
  } catch {
    return 'no_answer';
  } finally {
    clearTimeout(timer);
  }
}

async function sendRefresh(supabaseUrl: string, anonKey: string, refreshToken: string): Promise<RefreshAttempt> {
  const url = `${supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/refresh_jwt_token`;
  const result = await fetchJsonWithTimeout(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
    },
    body: JSON.stringify({ p_refresh_token: refreshToken }),
  });
  if (result === 'no_answer') return { kind: 'no_answer' };

  const { status, ok, body } = result;
  if (status === 401 && isGatewayKeyRejection(body)) return { kind: 'key_rejected' };
  if (isDefinitiveRefreshException(body) || isDefinitiveRefreshRejection(body)) return { kind: 'rejected' };

  if (ok && typeof body === 'object' && body !== null && !Array.isArray(body)) {
    const record = body as Record<string, unknown>;
    if (
      record.success === true &&
      typeof record.access_token === 'string' &&
      typeof record.refresh_token === 'string' &&
      typeof record.expires_in === 'number'
    ) {
      return {
        kind: 'ok',
        accessToken: record.access_token,
        refreshToken: record.refresh_token,
        expiresIn: record.expires_in,
      };
    }
  }
  return { kind: 'transient' };
}

async function fetchPublicConfigForRotation(
  server: Pick<OperatorServer, 'origin' | 'instanceId'>
): Promise<PublicConfig | null> {
  let origin: string;
  try {
    origin = httpOrigin(server.origin);
  } catch {
    return null;
  }
  const url = `${origin}/functions/v1/get-public-config`;
  const result = await fetchJsonWithTimeout(url, { method: 'GET', redirect: 'error' });
  if (result === 'no_answer' || !result.ok) return null;
  if (result.url && !result.url.startsWith(`${origin}/`)) return null;
  try {
    const validated = validatePublicConfig(result.body, origin);
    if (validated.instanceId !== server.instanceId) return null;
    if (validated.canonicalOrigin !== origin) return null;
    if (!validated.capabilities || typeof validated.capabilities !== 'object' || Array.isArray(validated.capabilities)) {
      return null;
    }
    return validated;
  } catch {
    return null;
  }
}

async function saveAcceptedCheck(fid: string, outcome: Extract<RefreshAttempt, { kind: 'ok' }>, now: number): Promise<boolean> {
  try {
    const opts = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
    // Refresh token first: a crash afterwards never leaves the replaced old token as the only one.
    await SecureStore.setItemAsync(parkedKeyName(REFRESH_TOKEN_KEY, fid), outcome.refreshToken, opts);
    await SecureStore.setItemAsync(parkedKeyName(AUTH_TOKEN_KEY, fid), outcome.accessToken, opts);
    await SecureStore.setItemAsync(parkedKeyName(TOKEN_EXPIRES_KEY, fid), String(now + outcome.expiresIn * 1000), opts);

    const profileKey = parkedKeyName(CACHED_PROFILE_KEY, fid);
    const rawProfile = await SecureStore.getItemAsync(profileKey);
    if (rawProfile) {
      try {
        const parsed = JSON.parse(rawProfile) as Record<string, unknown>;
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          await SecureStore.setItemAsync(profileKey, JSON.stringify({ ...parsed, confirmedAt: now, seenAt: now }), opts);
        }
      } catch {
        // Leave an unreadable parked profile untouched.
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function checkOneEntry(entry: KeptEntry, now: number): Promise<void> {
  const parkedRefresh = await readParkedRefreshToken(entry.fid);
  if (!parkedRefresh) return;

  const keptConfig = await readOfflineStart(entry.server);
  if (!keptConfig) return;

  let attempt = await sendRefresh(keptConfig.supabaseUrl, keptConfig.anonKey, parkedRefresh);
  if (attempt.kind === 'no_answer') {
    attempt = await sendRefresh(keptConfig.supabaseUrl, keptConfig.anonKey, parkedRefresh);
  } else if (attempt.kind === 'key_rejected') {
    const rotated = await fetchPublicConfigForRotation(entry.server);
    if (rotated) {
      await rememberOfflineStart(entry.server, rotated);
      attempt = await sendRefresh(rotated.supabaseUrl, rotated.anonKey, parkedRefresh);
    }
  }

  if (attempt.kind === 'rejected') {
    await eraseKeptFacility(entry.fid, { revoke: false });
    return;
  }

  if (attempt.kind !== 'ok') return;

  const saved = await saveAcceptedCheck(entry.fid, attempt, now);
  if (!saved) return;

  await updateKept((current) => ({
    ...current,
    entries: current.entries.map((item) => (item.fid === entry.fid ? { ...item, checkedAt: now } : item)),
  })).catch(() => undefined);
}

/**
 * Checks each parked kept facility one after another when the phone is connected (contract §7, §15.12, §15.13).
 * Never throws; shares a queue with `openKeptFacility`.
 */
export function checkKeptFacilities(now: number = Date.now()): Promise<void> {
  return runInKeptQueue(async () => {
    try {
      const net = await NetInfo.fetch();
      if (net?.isConnected === false) return;

      const index = await loadKept();
      if (index === 'unreadable') return;

      for (const entry of index.entries) {
        if (entry.state !== 'parked') continue;
        if (entry.server.kind === 'local') continue;
        if (entry.checkedAt !== null) {
          const gap = now - entry.checkedAt;
          if (gap >= 0 && gap < KEPT_CHECK_MIN_GAP_MS) continue;
        }
        await checkOneEntry(entry, now);
      }
    } catch {
      // A check that fails leaves records untouched until the next showing or open.
    }
  });
}
