/**
 * The phone copy's database key (WH-298, contract 4.1): 32 random bytes, kept in secure storage readable only while
 * the phone is unlocked and never moved to a backup or another phone. A new key for every new copy. The key never
 * leaves secure storage except into `PRAGMA key`, and is never logged.
 */
import * as SecureStore from 'expo-secure-store';
import { getRandomBytesAsync } from 'expo-crypto';

export interface CopyKey {
  /** The session the copy belongs to (getSessionCacheScope). */
  scope: string;
  /** 64 lower-case hex characters. */
  keyHex: string;
}

const LEGACY_KEY_NAME = 'secure_phone_copy_key';
const KEY_PREFIX = 'secure_phone_copy_key.';

const keyNameFor = (fid: string): string => `${KEY_PREFIX}${fid}`;

const toHex = (bytes: Uint8Array): string => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');

async function loadKeyByName(keyName: string): Promise<CopyKey | null> {
  const raw = await SecureStore.getItemAsync(keyName);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CopyKey> | null;
    if (typeof parsed?.scope !== 'string' || typeof parsed.keyHex !== 'string' || !/^[0-9a-f]{64}$/.test(parsed.keyHex))
      return null;
    return { scope: parsed.scope, keyHex: parsed.keyHex };
  } catch {
    return null;
  }
}

async function forgetKeyByName(keyName: string): Promise<boolean> {
  try {
    await SecureStore.deleteItemAsync(keyName);
    return true;
  } catch {
    // A key that cannot be removed opens nothing: the file it belonged to is deleted first.
    return false;
  }
}

/**
 * The kept key of facility `fid`; null when secure storage answered and holds none that can be used. Throws when secure
 * storage could not be read: that says nothing about the key, and the copy must not be replaced for it (WH-355).
 */
export function loadCopyKey(fid: string): Promise<CopyKey | null> {
  return loadKeyByName(keyNameFor(fid));
}

/** Reads the single-slot key used by an install from before per-facility copies. */
export function loadLegacyCopyKey(): Promise<CopyKey | null> {
  return loadKeyByName(LEGACY_KEY_NAME);
}

/** Makes a new key for facility `fid` and `scope`, replacing any earlier one for `fid`. */
export async function makeCopyKey(fid: string, scope: string): Promise<CopyKey> {
  const key: CopyKey = { scope, keyHex: toHex(await getRandomBytesAsync(32)) };
  await SecureStore.setItemAsync(keyNameFor(fid), JSON.stringify(key), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  return key;
}

/** Removes facility `fid`'s copy key and reports whether secure storage succeeded. Never throws. */
export function tryForgetCopyKey(fid: string): Promise<boolean> {
  return forgetKeyByName(keyNameFor(fid));
}

/** Removes the single-slot copy key and reports whether secure storage succeeded. Never throws. */
export function tryForgetLegacyCopyKey(): Promise<boolean> {
  return forgetKeyByName(LEGACY_KEY_NAME);
}

/** Removes facility `fid`'s copy key. Never throws. */
export async function forgetCopyKey(fid: string): Promise<void> {
  await forgetKeyByName(keyNameFor(fid));
}

/** Removes the single-slot copy key. Never throws. */
export async function forgetLegacyCopyKey(): Promise<void> {
  await forgetKeyByName(LEGACY_KEY_NAME);
}
