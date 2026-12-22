/**
 * `items.form_row` after an edit of the waiting item (WH-693, spec criterion 16a): the unfinished form it was saved from,
 * brought up to the item as the person last left it. A refused GRN's draft, and a form given back, are read from it.
 *
 * The photos are named `form-<the picked file's name>`, as a saved form names its copies, and `taken` leads from each name to
 * the item's own file (`insertItems`). No such copy exists: there is one file per photo, the item's.
 */
import { File } from 'expo-file-system';
import { formTextFromStored, formTextToStored, toStored } from './storedPath';
import { unsentPhotoDirectory } from './unsentDb';

type Fields = Record<string, unknown>;

/** Gives the form's whole state after the edit from the one that was kept ({} when the item has none that can be read). */
export type EditFormState = (kept: Readonly<Fields>) => Fields;

export interface EditedForm {
  itemId: string;
  scope: string;
  kind: string;
  recordedAt: number;
  customer: string | null;
  state: EditFormState;
  /** The item's photos: `named` is the address the edited form names, `file` the item's own file. */
  photos: readonly { named: string; file: string; clientPhotoId: string }[];
}

function fieldsOf(text: unknown): Fields {
  if (typeof text !== 'string') return {};
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {};
  } catch {
    return {};
  }
}

/** The address the kept form gives a photo of the item. */
function formAddressOf(file: string, clientPhotoId: string): string {
  const name = file.slice(file.lastIndexOf('/') + 1);
  const prefix = `${clientPhotoId}-`;
  return new File(unsentPhotoDirectory(), `form-${name.startsWith(prefix) ? name.slice(prefix.length) : name}`).uri;
}

/**
 * The new `form_row` text. An item saved by an older version, or from a form that was not kept, has none that can be read: it
 * gets one, so that a refusal can open it too. `hadForm` is true from now on: the text is the only form that holds the edit.
 */
export function editedFormRow(kept: string | null | undefined, edited: EditedForm): string {
  const row = fieldsOf(kept);
  const photos = edited.photos.map(photo => ({ ...photo, address: formAddressOf(photo.file, photo.clientPhotoId) }));
  const addressOf = new Map(photos.map(photo => [photo.named, photo.address]));
  const before = typeof row.state === 'string' ? fieldsOf(formTextFromStored(row.state)) : {};
  const state = JSON.stringify(edited.state(before), (_key, value: unknown) => (typeof value === 'string' ? addressOf.get(value) ?? value : value));
  return JSON.stringify({
    ...row,
    id: typeof row.id === 'string' ? row.id : edited.itemId,
    scope: edited.scope,
    kind: edited.kind,
    grn_id: '',
    state: formTextToStored(state),
    photos: JSON.stringify(photos.map(photo => toStored(photo.address))),
    customer: edited.customer,
    started_at: typeof row.started_at === 'number' ? row.started_at : edited.recordedAt,
    updated_at: Date.now(),
    hadForm: true,
    taken: photos.map(photo => ({ from: photo.address, to: toStored(photo.file) })),
  });
}
