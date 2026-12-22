/**
 * Opens a clash draft in the "Create GRN" form (WH-693; product/design/grn-number-offline-clash-draft.md 2.5; build plan
 * "Resend"): the draft's form, every value and photo, at step 1, with the refused number. The draft's own files in
 * `unsent-work/drafts/` are never used by the form: each is copied to the address the saved form names, so the draft stays as it
 * was until the server accepts its resend or the person deletes it (spec step 15). Discarding the form keeps the draft.
 *
 * Nothing of a draft is ever logged.
 */
import { File } from 'expo-file-system';
import { router } from 'expo-router';
import { t } from '@/i18n';
import type { GRNClashDraftLink } from '@/store/slices/grnFormSlice';
import { askAlert } from '@/utils/alert';
import { createLogger, loggableError } from '@/utils/logger';
import { markDraftOpened, ownDraftDetail, type DraftDetail } from './clashDrafts';
import { endFormDraft, loadFormDraft, saveFormDraft } from './formDrafts';
import { formTextFromStored, fromStored, ownFilesInText, toStoredOrNull } from './storedPath';
import { unsentPhotoDirectory } from './unsentDb';
import { removePhotoFile } from './unsentRows';
import { requestContinue } from './useFormDraft';

const logger = createLogger('[clash-drafts]');

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `opened`: the form is opening; `kept`: the person kept their unfinished GRN form; `unopenable`: the draft has no form;
 * `locked`: its resend is on its way or held, so it is not opened for saving (spec step 15a, Design 11).
 */
export type OpenDraftResult = 'opened' | 'kept' | 'gone' | 'unopenable' | 'locked';

/** The name the saved form gave a photo's copy: `form-<the picked file's name>` (as `insertItems` and `giveBackForm` use it). */
function pickedName(draftId: string, clientPhotoId: string, file: string): string {
  let name = file.slice(file.lastIndexOf('/') + 1);
  if (name.startsWith(`${draftId}-`)) name = name.slice(draftId.length + 1);
  if (name.startsWith(`${clientPhotoId}-`)) name = name.slice(clientPhotoId.length + 1);
  return name;
}

/** Every way the saved form's text may name a photo's first address (as it was kept, and moved to the current container). */
function namesOf(origin: string | null): string[] {
  if (origin === null || origin === '') return [];
  const stored = toStoredOrNull(origin);
  const current = stored === null ? null : fromStored(stored);
  return [...new Set([origin, ...(current ? [current] : [])])];
}

/**
 * The draft's form state with its photos copied for the form (the copies' addresses put in), the refused number in the box,
 * and the link to the draft. Throws when a copy fails; the copies made so far are given back for removal.
 */
async function formStateOf(draft: DraftDetail, copies: string[]): Promise<Fields | null> {
  const kept = draft.formRow;
  if (!isFields(kept) || typeof kept.state !== 'string') return null;
  let text = formTextFromStored(kept.state);
  const folder = unsentPhotoDirectory();
  folder.create({ intermediates: true, idempotent: true });
  for (const photo of draft.photos) {
    // A photo whose file was missing at the refusal stays named as it was: the form shows today's missing-photo note.
    if (photo.missing || photo.file === '' || !new File(photo.file).exists) continue;
    const name = pickedName(draft.id, photo.clientPhotoId, photo.file);
    let target = new File(folder, `form-${name}`);
    const usual = target.uri;
    // Never over another file: a copy of the same name gets the draft's id in its name.
    if (target.exists) target = new File(folder, `form-${draft.id}-${name}`);
    await new File(photo.file).copy(target);
    copies.push(target.uri);
    for (const address of [usual, ...namesOf(photo.origin)]) if (address !== target.uri) text = text.split(address).join(target.uri);
  }
  const state: unknown = JSON.parse(text);
  if (!isFields(state) || !isFields(state.header) || !Array.isArray(state.items)) return null;
  const link: GRNClashDraftLink = { id: draft.id, firstRequestKey: draft.firstRequestKey, number: draft.number, holder: draft.holder };
  // The refused number is the person's own (Design 8 Q11b): kept, and not checked again by "Continue" (Design 9 checks).
  return { ...state, header: { ...state.header, gr_no: draft.number }, grNoTyped: true, clashDraft: link };
}

/** A copy's name with every `form-` and the draft's `<id>-` taken off its front: the picked file's name. */
function bareName(draftId: string, file: string): string {
  let name = file.slice(file.lastIndexOf('/') + 1);
  for (;;) {
    if (name.startsWith('form-')) name = name.slice('form-'.length);
    else if (name.startsWith(`${draftId}-`)) name = name.slice(draftId.length + 1);
    else return name;
  }
}

/**
 * The form already open from this draft names a photo copy that is not on the phone (WH-693: before the fix of `giveBackForm`
 * a refused or possibly duplicate resend put the photo back under another name): the draft's file is copied there again.
 * Never throws.
 */
async function restoreMissingCopies(draft: DraftDetail, openState: unknown): Promise<void> {
  try {
    const named = ownFilesInText(JSON.stringify(openState ?? null)).filter(file => !new File(file).exists);
    for (const file of named) {
      const name = bareName(draft.id, file);
      const photo = draft.photos.find(entry => !entry.missing && entry.file !== '' && pickedName(draft.id, entry.clientPhotoId, entry.file) === name);
      if (photo === undefined || !new File(photo.file).exists) continue;
      await new File(photo.file).copy(new File(file));
    }
  } catch (error) {
    logger.warn('A photo of the open draft could not be put back', loggableError(error));
  }
}

/** Today's discard question for the unfinished new GRN form that would be replaced (Design 4.3 words). */
async function discardUnfinishedGrn(): Promise<boolean> {
  const answer = await askAlert<'keep' | 'discard'>(
    t('components.steps.discardFor.grn'),
    t('grn.form.discardMessage'),
    [
      { text: t('common.cancel'), style: 'cancel', value: 'keep' },
      { text: t('common.discard'), style: 'destructive', value: 'discard' },
    ],
    'keep'
  );
  return answer === 'discard';
}

/**
 * Opens the draft `id` in the Create GRN form. The phone keeps one unfinished new GRN form: one that is not this draft's is
 * discarded first, only after today's question. Never throws.
 */
export async function openClashDraft(id: string): Promise<OpenDraftResult> {
  const copies: string[] = [];
  try {
    const draft = await ownDraftDetail(id);
    if (draft === null) return 'gone';
    if (draft.lock !== null) return 'locked';
    const open = await loadFormDraft('grn');
    const openState: unknown = open?.state;
    const sameDraft = isFields(openState) && isFields(openState.clashDraft) && openState.clashDraft.id === id;
    if (open !== null && !sameDraft) {
      if (!(await discardUnfinishedGrn())) return 'kept';
      if (!(await endFormDraft('grn'))) return 'kept';
    }
    if (!sameDraft) {
      const state = await formStateOf(draft, copies);
      if (state === null) return 'unopenable';
      const customer = isFields(state.header) && typeof state.header.customer_name === 'string' && state.header.customer_name !== '' ? state.header.customer_name : null;
      if (!(await saveFormDraft({ kind: 'grn', state, customer }))) throw new Error('The draft could not be put in the form');
      // The form keeps its own copies now (saveFormDraft lists them); none is removed below.
      copies.length = 0;
    } else {
      await restoreMissingCopies(draft, openState);
    }
    await markDraftOpened(id);
    requestContinue('grn', null);
    router.push('/grn-form/step1');
    return 'opened';
  } catch (error) {
    logger.warn('A draft could not be opened', loggableError(error));
    for (const uri of copies) removePhotoFile(uri);
    return 'unopenable';
  }
}
