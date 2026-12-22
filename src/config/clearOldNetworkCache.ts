/**
 * Deletes, once, what an earlier version of the app may have left in Android's network cache (WH-768).
 *
 * The facility's gateway marks its answers `no-store`. Before it did, the phone's HTTP client was free to keep the answer
 * of a direct read (customers, people, items, GRNs) in `http-cache` in the app's cache folder, outside the locked phone
 * copy and also after a sign-out. That folder is the one of React Native's OkHttpClientProvider, which `fetch` uses too.
 *
 * A side-effect module: app/_layout.tsx imports it before anything that can send a request. The HTTP client opens the
 * folder with the first request, not when it is made, so nothing holds its files open here; it makes the folder again.
 * Nothing else is deleted: the phone copy, unsent work, photos, settings and the sign-in are in other places.
 *
 * Android only. On an iPhone the system keeps the cache of its network part itself, in a place and with a database that
 * the app does not own, and JavaScript cannot tell whether that database is open.
 */
import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { createLogger, loggableError } from '@/utils/logger';

const log = createLogger('NetworkCache');

const CACHE_FOLDER = 'http-cache';
/** An empty file in the document folder: the delete is done on this phone. */
const DONE_MARK = 'http-cache-cleared';

export function clearOldNetworkCache(): void {
  if (Platform.OS !== 'android') return;
  try {
    const done = new File(Paths.document, DONE_MARK);
    if (done.exists) return;
    const folder = new Directory(Paths.cache, CACHE_FOLDER);
    if (folder.exists) folder.delete();
    // Only now: a delete that failed is tried again at the next start.
    done.create();
  } catch (error) {
    log.warn('The old network cache was not deleted; the next start tries again', loggableError(error));
  }
}

clearOldNetworkCache();
