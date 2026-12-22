/**
 * What a photos item is, in words (WH-781): how many photos it adds to its GRN and how many it takes off. One function for the list
 * of unsent work, "Sent today" and the holding list. Only an edit of a sent GRN stores photos to take off.
 */
import { formatIdentifier, t } from '@/i18n';

/** How many photos an item takes off its GRN, from its body as stored (JSON text); 0 when it names none. */
export function photosRemovedBy(body: string): number {
  try {
    const value: unknown = JSON.parse(body);
    const remove = typeof value === 'object' && value !== null ? (value as { remove?: unknown }).remove : undefined;
    return Array.isArray(remove) ? remove.length : 0;
  } catch {
    return 0;
  }
}

/** The words, with both numbers when photos are added and removed. With neither known they name the GRN alone: never "0 photos". */
export function photosWhat(added: number, removed: number, grnNumber: string): string {
  // An identifier keeps 0-9 in Gujarati too; the counts are given as numbers, so `t` writes them in the language's digits.
  const number = formatIdentifier(grnNumber);
  if (removed > 0) return added > 0 ? t('offline.unsent.whatPhotosBoth', { number, added, removed }) : t('offline.unsent.whatPhotosRemoved', { count: removed, number });
  return added > 0 ? t('offline.unsent.whatPhotos', { count: added, number }) : t('offline.unsent.whatPhotosChanged', { number });
}
