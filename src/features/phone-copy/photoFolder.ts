/**
 * The folder of photos kept on the phone (WH-299, WH-543). Apart from `photoStore.ts` so the copy's erase can empty
 * a facility's folder without a cycle.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { legacyFid } from '@/features/kept-facilities/keptIndex';

export const PHOTO_FOLDER = 'phone-copy-photos';

export const photoDirectory = (fid: string): Directory =>
  fid === legacyFid() ? new Directory(Paths.document, PHOTO_FOLDER) : new Directory(Paths.document, PHOTO_FOLDER, fid);

/** Removes every file directly inside `phone-copy-photos/`, leaving per-facility sub-folders untouched. Never throws. */
export function eraseLegacyPhotoFiles(): Promise<void> {
  try {
    const directory = new Directory(Paths.document, PHOTO_FOLDER);
    if (!directory.exists) return Promise.resolve();
    for (const item of directory.list()) {
      if (item instanceof File) item.delete();
    }
  } catch {
    // Teardown must not fail; a photo left behind is only a file nothing lists.
  }
  return Promise.resolve();
}

/** Removes every kept photo of facility `fid`. Never throws. */
export function erasePhotoFolder(fid: string): Promise<void> {
  if (fid === legacyFid()) return eraseLegacyPhotoFiles();
  try {
    const directory = new Directory(Paths.document, PHOTO_FOLDER, fid);
    if (directory.exists) directory.delete();
  } catch {
    // Teardown must not fail; a photo left behind is only a file nothing lists.
  }
  return Promise.resolve();
}
