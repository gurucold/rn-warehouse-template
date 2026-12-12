/**
 * Erasing kept facilities (WH-543, contract §4, §15.6). Kept separate from `keptFacilities.ts` so `operatorSwitch.ts`
 * can call `eraseKeptFacility` without an import cycle; `keptFacilities.ts` re-exports both functions.
 *
 * Order in `eraseKeptFacility`:
 * index 'erasing' -> forgetCopyKey -> read parked refresh token & delete `.<fid>` keys -> delete copy file ->
 * erase photo folder -> remove settings record -> remove index entry -> (if revoke) fire-and-forget logout_session.
 */
import { forgetOfflineStartByFid, readOfflineStart } from '@/config/offlineStart';
import { LEGACY_COPY_FILE, copyFileOf, deleteCopyFile } from '@/features/phone-copy/copyDriver';
import { tryForgetCopyKey, tryForgetLegacyCopyKey } from '@/features/phone-copy/copyKey';
import { eraseLegacyPhotoFiles, erasePhotoFolder } from '@/features/phone-copy/photoFolder';
import { loadKept, updateKept } from './keptIndex';
import { deleteParkedValues, readParkedRefreshToken } from './keptPark';

const REVOKE_TIMEOUT_MS = 10_000;

async function revokeParkedSession(baseUrl: string, anonKey: string | undefined, refreshToken: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REVOKE_TIMEOUT_MS);
  if (typeof (timer as { unref?: () => void }).unref === 'function') {
    (timer as { unref: () => void }).unref();
  }
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (anonKey) {
      headers.apikey = anonKey;
      headers.Authorization = `Bearer ${anonKey}`;
    }
    await fetch(`${baseUrl.replace(/\/$/, '')}/rest/v1/rpc/logout_session`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ p_refresh_token: refreshToken }),
      signal: controller.signal,
    });
  } catch {
    // Offline or timed out: the facility ends the session itself after 30 idle days.
  } finally {
    clearTimeout(timer);
  }
}

/** Erases one kept facility and returns true when nothing of it remains on the phone. */
export async function eraseKeptFacility(fid: string, options: { revoke: boolean }): Promise<boolean> {
  const index = await loadKept();
  if (index === 'unreadable') return false;
  const entry = index.entries.find((item) => item.fid === fid);
  if (!entry) return true;

  try {
    const marked = await updateKept((current) => {
      if (!current.entries.some((item) => item.fid === fid)) return null;
      return {
        ...current,
        entries: current.entries.map((item) => (item.fid === fid ? { ...item, state: 'erasing' } : item)),
      };
    });
    if (marked === 'unreadable') return false;
  } catch {
    return false;
  }

  const parkedRefresh = options.revoke ? await readParkedRefreshToken(fid) : null;
  const keptConfig = options.revoke ? await readOfflineStart(entry.server) : null;

  // Key goes first so any file left behind after a crash is unreadable.
  const keyCleared = entry.legacyFiles ? await tryForgetLegacyCopyKey() : await tryForgetCopyKey(fid);

  const parkedCleared = await deleteParkedValues(fid);
  await deleteCopyFile(entry.legacyFiles ? LEGACY_COPY_FILE : copyFileOf(fid));
  if (entry.legacyFiles) {
    await eraseLegacyPhotoFiles();
  } else {
    await erasePhotoFolder(fid);
  }
  await forgetOfflineStartByFid(fid);

  if (!keyCleared || !parkedCleared) return false;

  try {
    const removed = await updateKept((current) => ({
      ...current,
      entries: current.entries.filter((item) => item.fid !== fid),
    }));
    if (removed === 'unreadable') return false;
  } catch {
    return false;
  }

  if (options.revoke && parkedRefresh) {
    const baseUrl = entry.server.kind === 'local' ? entry.server.lan : entry.server.origin;
    if (baseUrl) {
      void revokeParkedSession(baseUrl, keptConfig?.anonKey, parkedRefresh);
    }
  }
  return true;
}

/** Erases every kept facility on the phone. Returns true when every entry is gone. */
export async function eraseAllKept(options: { revoke: boolean }): Promise<boolean> {
  const index = await loadKept();
  if (index === 'unreadable') return false;
  let allErased = true;
  for (const entry of index.entries) {
    if (!(await eraseKeptFacility(entry.fid, options))) {
      allErased = false;
    }
  }
  return allErased;
}
