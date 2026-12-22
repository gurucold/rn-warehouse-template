/**
 * A held new GRN in the GRN form (WH-304, contract 5.2): the form is the Edit GRN wizard opened on `/grn-edit/held-<id>`, filled from
 * the held body (as an unsent GRN's edit is, without its queue), and its Save is `decide_held_item` with the corrected body.
 */
import * as Crypto from 'expo-crypto';
import type { CreateGRNPayload } from '@/features/grn/services/saveGrnArgs';
import { editedSaveGrnArgs, grnFormOfBody, type LoadedUnsentGrn } from '@/features/unsent/editUnsentGrn';
import { isNewGrnBody, type NewGrnBody, type SaveGrnArgs } from '@/features/unsent/newGrnKind';
import type { PhotoRow } from '@/features/unsent/unsentRows';
import { loadHeldPhotos } from './heldPhotoLinks';
import { getHeldItem, type HeldItemDetail } from './holdingApi';

export type LoadedHeldGrn = { kind: 'loaded'; item: HeldItemDetail; held: NewGrnBody; data: LoadedUnsentGrn } | { kind: 'unavailable' };

/** The held item and the form's values from its body. A decided item, another kind or an unreadable body is `unavailable`. */
export async function loadHeldGrn(heldId: string): Promise<LoadedHeldGrn> {
  return loadHeldGrnOf(await getHeldItem(heldId));
}

/** The same, from an item already read. */
export async function loadHeldGrnOf(item: HeldItemDetail): Promise<LoadedHeldGrn> {
  if (item.kind !== 'newGrn' || item.state !== 'held' || !isNewGrnBody(item.body)) return { kind: 'unavailable' };
  // The photos the recorder's phone uploaded show in the form as they are on the server; one storage will not sign is left out.
  const photos: PhotoRow[] = (await loadHeldPhotos(item)).flatMap(photo =>
    photo.url === null ? [] : [{ item_id: item.id, file: photo.url, client_photo_id: photo.clientPhotoId, role: photo.role, line_ref: photo.lineRef, done: 1, missing: 0 }]
  );
  return { kind: 'loaded', item, held: item.body, data: grnFormOfBody(item.body, photos) };
}

/**
 * The body "Accept with changes" sends: the held body with the form's values. The number mode, the recorded time and the lots' ids
 * stay the recorder's, and rates the form does not hold stay as recorded.
 */
export function correctedGrnBody(held: NewGrnBody, request: CreateGRNPayload, lineIds: readonly (string | undefined)[]): NewGrnBody {
  const issueNumber = held.args.p_issue_number === true;
  const typedNumber = issueNumber ? '' : (request.header.gr_no ?? '').trim();
  const existing = new Set(held.lotLocalIds);
  const lotLocalIds = request.items.map((_item, index) => {
    const id = lineIds[index];
    return id && existing.has(id) ? id : Crypto.randomUUID();
  });
  const args: SaveGrnArgs = {
    ...editedSaveGrnArgs(held.args, request, typedNumber),
    p_issue_number: issueNumber,
    p_recorded_at: held.args.p_recorded_at,
  };
  return {
    v: 1,
    localId: held.localId,
    lotLocalIds,
    args,
    show: { customerName: request.header.customer_name, lines: request.items.map(line => ({ itemName: line.item_name, packaging: line.packaging || null })) },
  };
}
