/**
 * Parking and restoring the seven live sign-in values of a facility (WH-543, contract §1, §2, §3, §15.4, §15.5).
 *
 * Live keys stay the open facility's so `supabaseConfig.ts` behaves unchanged. On switch they are copied to `<key>.<fid>`
 * with the refresh token written last; on reopen they are copied back with `secure_operator_identity` written last.
 */
import * as SecureStore from 'expo-secure-store';
import { LAN_KEY_STORE_KEY } from '@/config/lanKey';
import { SESSION_ENDS_AT_KEY } from '@/config/sessionEnd';

const AUTH_TOKEN_KEY = 'secure_auth_token';
const REFRESH_TOKEN_KEY = 'secure_refresh_token';
const TOKEN_EXPIRES_KEY = 'secure_token_expires';
const OPERATOR_IDENTITY_KEY = 'secure_operator_identity';
const CACHED_PROFILE_KEY = 'cached_user_profile';
const SIGNED_OUT_KEY = 'secure_signed_out';

export const LIVE_SIGNIN_KEYS = [
  AUTH_TOKEN_KEY,
  REFRESH_TOKEN_KEY,
  TOKEN_EXPIRES_KEY,
  OPERATOR_IDENTITY_KEY,
  CACHED_PROFILE_KEY,
  SESSION_ENDS_AT_KEY,
  LAN_KEY_STORE_KEY,
] as const;

const PARK_ORDER = [
  AUTH_TOKEN_KEY,
  TOKEN_EXPIRES_KEY,
  OPERATOR_IDENTITY_KEY,
  CACHED_PROFILE_KEY,
  SESSION_ENDS_AT_KEY,
  LAN_KEY_STORE_KEY,
  REFRESH_TOKEN_KEY,
] as const;

const RESTORE_ORDER = [
  AUTH_TOKEN_KEY,
  REFRESH_TOKEN_KEY,
  TOKEN_EXPIRES_KEY,
  CACHED_PROFILE_KEY,
  SESSION_ENDS_AT_KEY,
  LAN_KEY_STORE_KEY,
  OPERATOR_IDENTITY_KEY,
] as const;

export const parkedKeyName = (liveKey: string, fid: string): string => `${liveKey}.${fid}`;

/**
 * Copies the seven live sign-in values into `.<fid>` keys (refresh token last). Absent live values delete their
 * `.<fid>` twin instead of writing. Rolls back any written `.<fid>` keys when a write fails.
 */
export async function parkSignInValues(fid: string): Promise<'ok' | 'incomplete' | 'failed'> {
  const snapshot = new Map<string, string | null>();
  try {
    for (const key of PARK_ORDER) {
      snapshot.set(key, await SecureStore.getItemAsync(key));
    }
  } catch {
    return 'failed';
  }

  if (!snapshot.get(REFRESH_TOKEN_KEY) || !snapshot.get(OPERATOR_IDENTITY_KEY)) {
    return 'incomplete';
  }

  const written: string[] = [];
  try {
    for (const key of PARK_ORDER) {
      const target = parkedKeyName(key, fid);
      const value = snapshot.get(key) ?? null;
      if (value !== null) {
        await SecureStore.setItemAsync(target, value, {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        });
        written.push(target);
      } else {
        await SecureStore.deleteItemAsync(target);
      }
    }
    return 'ok';
  } catch {
    for (const target of written) {
      await SecureStore.deleteItemAsync(target).catch(() => undefined);
    }
    return 'failed';
  }
}

/**
 * Restores a kept facility's parked `.<fid>` values into the live keys (`secure_operator_identity` last). Absent
 * parked values delete their live twin. Returns false when secure storage cannot be read or fails a write.
 */
export async function restoreSignInValues(fid: string): Promise<boolean> {
  const snapshot = new Map<string, string | null>();
  try {
    for (const key of RESTORE_ORDER) {
      snapshot.set(key, await SecureStore.getItemAsync(parkedKeyName(key, fid)));
    }
  } catch {
    return false;
  }

  if (!snapshot.get(REFRESH_TOKEN_KEY) || !snapshot.get(OPERATOR_IDENTITY_KEY)) {
    return false;
  }

  try {
    for (const key of RESTORE_ORDER) {
      if (key === OPERATOR_IDENTITY_KEY) {
        // Clear any leftover sign-out marker before committing OPERATOR_IDENTITY so readStoredToken does not wipe the restored session.
        try {
          await SecureStore.deleteItemAsync(SIGNED_OUT_KEY);
        } catch {
          await SecureStore.setItemAsync(SIGNED_OUT_KEY, '');
        }
      }
      const value = snapshot.get(key) ?? null;
      if (value !== null) {
        await SecureStore.setItemAsync(key, value);
      } else {
        await SecureStore.deleteItemAsync(key);
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Deletes all seven `.<fid>` keys of `fid` (never the copy key). Returns true iff every delete succeeded. */
export async function deleteParkedValues(fid: string): Promise<boolean> {
  let allDeleted = true;
  for (const key of LIVE_SIGNIN_KEYS) {
    try {
      await SecureStore.deleteItemAsync(parkedKeyName(key, fid));
    } catch {
      allDeleted = false;
    }
  }
  return allDeleted;
}

/** Reads the parked refresh token of `fid`, or null if missing or unreadable. */
export async function readParkedRefreshToken(fid: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(parkedKeyName(REFRESH_TOKEN_KEY, fid));
  } catch {
    return null;
  }
}

/** Whether a parked refresh token is present for `fid`. */
export async function hasParkedToken(fid: string): Promise<boolean | 'unreadable'> {
  try {
    return (await SecureStore.getItemAsync(parkedKeyName(REFRESH_TOKEN_KEY, fid))) !== null;
  } catch {
    return 'unreadable';
  }
}

/** Whether a live refresh token is present for the selected facility. */
export async function hasLiveToken(): Promise<boolean | 'unreadable'> {
  try {
    return (await SecureStore.getItemAsync(REFRESH_TOKEN_KEY)) !== null;
  } catch {
    return 'unreadable';
  }
}
