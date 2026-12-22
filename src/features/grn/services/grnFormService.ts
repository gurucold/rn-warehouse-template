import { parseOrderEffects } from '@/services/orderEffects';
import { normalizeVehicle } from '@/utils/vehicleNumber';
import { beginGrnEditSession, grnUpdateIdempotencyKey, submissionIdempotencyKey } from '@/utils/submissionIdempotency';
import { beginOperatorMutation, getAuthenticatedClient, getCurrentConfig } from '@/config/supabaseConfig';
import { viaCurrentPath } from '@/config/lanTransport';
import { nextDocumentNumber, type NumberOffer } from '@/services/documentNumberingService';
import {
  GRNHeaderData,
  GRNItemData,
  GRNImageData,
  GRNInvoiceRef,
  GRNLineLocks,
  RemovedGRNImage,
} from '@/store/slices/grnFormSlice';
import {
  collectDeferredGRNPhotos,
  deleteGRNImage,
  uploadGRNPhotos,
  type FailedGRNPhoto,
  type PendingGRNPhoto,
} from './imageUploadService';
import { isTemporaryGRNImageId } from './imageId';
import { backendHasFeature } from '@/config/backendFeatures';
import { hasCapability } from '@/config/facilityCapabilities';
import { readGrnEditForm } from '@/features/phone-copy/reads/grnEditForm';
import { copyRoute, readVia } from '@/features/phone-copy/readRoute';
import { WEAK_CONNECTION_WAIT_MS, isConnectionFailure } from '@/features/phone-copy/weakConnection';
import { isCopyOffline } from '@/features/phone-copy/syncEngine';
import { firstDispatchDayOf, invoiceRefOf, locksOfLines, updatedAtOf } from './grnEditState';
// M3 Fix: Import executeRPC for potential future refactoring
// Note: Current RPC methods have custom error handling (E5 fix) or extensive debug logging
// and are not migrated to executeRPC pattern to preserve their specialized behavior
import { executeRPC, createErrorResponse, handleGlobalAuthError } from '@/utils/serviceErrorHandler';
import { isLostAnswer } from '@/utils/lostAnswer';
import { isServerRefusal, reportSaveError } from '@/utils/reportOutcome';
import { forgetUnfinishedSave, rememberUnfinishedSave } from '@/services/unfinishedSaves';
import { possibleDuplicateOf, type PossibleDuplicate } from '@/utils/possibleDuplicate';
import { t } from '@/i18n';
import { REFUSAL, refusalOf, type ServerRefusal } from '@/utils/serverRefusal';
import { isNumberFormatRefusal } from '@/utils/numberFormatRefusal';
import { emptyAnswerAsError, isUnsettledFailure, serverText, withHttpStatus } from '@/utils/serverText';
import { toCalendarDay } from '@/utils/formatters';
import { createLogger, loggableError } from '@/utils/logger';
import { invalidateReportQueries } from '@/lib/queryClient';
import type { RatesPayloadEntry } from '@/features/grn/rates/types';
import { grnRatesFromDetails } from '@/features/grn/rates/grnRateModel';
import { RateRefusal, isRateRefusalCode, serverNeedsUpdateForRates } from '@/features/grn/rates/rateErrors';
import { readAllRows } from '@/utils/pagedRead';

/** A row of goodsreceived_trl as the edit load reads it. */
type GrnLineRow = Record<string, any>;

// Identifiers, counts and error codes only: a GRN's names, notes, photo
// addresses and the server's messages never reach the device log.
const log = createLogger('grn');

// Helper function to construct full image URL
// Note: This is a fallback for when signed URL generation fails
// Since grn-images bucket is private, public URLs won't work
// Return empty string to trigger error handling in the UI
const getFullImageUrl = (storagePath: string): string => {
  if (!storagePath) return '';

  // Log warning since this fallback shouldn't normally be needed
  log.warn('getFullImageUrl called as fallback; signed URL generation may have failed');

  // Return empty string since public URLs don't work for private buckets
  // The UI should handle missing imageUrl gracefully
  return '';
};

interface CreateGRNPayload {
  /**
   * `gr_no` is the number the form holds: the screen fetches it once and stores it in the form before the
   * first send, so a retry sends the same body. createGRN never asks the server for a number.
   */
  header: Omit<GRNHeaderData, 'gr_no'> & { gr_no?: string };
  items: Omit<GRNItemData, 'grn_trl_id' | 'stock'>[];
  /** `p_rates` (migration 86): the rates saved with the GRN. Absent: the old call, no rate check. */
  rates?: RatesPayloadEntry[];
  /**
   * The form's session id (grnFormSlice `submissionNonce`). Part of what the idempotency key hashes, never
   * of the RPC body: the same GRN entered again in a new form meets a new key, not the answer cached for a
   * GRN that was deleted since (contract item 11). Absent: the key is the body's alone, as before.
   */
  nonce?: string;
  /**
   * Ask the server to warn about a likely duplicate (`p_warn_duplicate`, backend migration 124): a GRN created in the last
   * 30 minutes with the same customer, date and set of items. Default true. "Save anyway" sends false, after the person
   * confirmed the warning. The flag is part of the request body, so it is part of the request code: the same form saved
   * with the warning and without it are two requests. A server without migration 124 knows no such parameter: the save
   * then goes out without it.
   */
  warnDuplicate?: boolean;
  /**
   * The answer of an earlier press of Create that got no answer, found stored on the server under this request's
   * key (`checkSubmission`): it is handled exactly as the answer that was lost, and nothing is sent.
   */
  storedAnswer?: unknown;
  /**
   * The check found nothing for a lost request: the identical request is sent again, byte for byte (`resend.args`: the
   * body and request code exactly as last sent, no new key is made and nothing is rebuilt). Any failure of it that is
   * not the server's answer leaves the attempt unsettled (`lostAnswer` again).
   */
  resend?: GRNLostAnswer;
  /**
   * Called with each new request code, and when it goes out, before that request is sent (a clash draft saved directly keeps
   * them with its lock, WH-693 rework 4, so what became of the save can be asked later). When it throws, nothing is sent.
   */
  onRequestKey?: (key: string, sentAt: number) => Promise<void>;
}

interface UpdateGRNPayload {
  header: Partial<GRNHeaderData> & { out_of_stock?: boolean; invoiced?: boolean };
  items: (Omit<GRNItemData, 'stock'> & {
    trl_images?: GRNImageData[];
    // Legacy field aliases for backwards compatibility
    // These should NOT be used - use grn_trl_id and item_table_id instead
    id?: string;       // Legacy alias for grn_trl_id
    item_id?: string;  // Legacy alias for item_table_id
    // Additional fields that may be passed from the form
    stock?: number;    // Current stock level
    note?: string;     // Item-level note
  })[];
  /** `p_rates` (migration 86): the rates saved with the GRN. Absent: the old call, no rate check. */
  rates?: RatesPayloadEntry[];
  /**
   * The GRN's version token as the form read it (`get_grn_edit_state`, backend migration 121), sent unchanged as
   * `p_expected_updated_at`: the server refuses the save (STALE_RECORD) when someone else changed the GRN since. It is
   * part of the request body, so it is part of what the request code hashes, and a resend repeats it byte for byte.
   * Absent (an older server, or the state could not be read): no token is sent and nothing is checked.
   */
  expectedUpdatedAt?: string | null;
}

/**
 * What happened to the photos of a saved GRN. The GRN itself is saved either
 * way; the screen tells the user about anything listed here and offers to try
 * the uploads again (`uploadGRNPhotos(grnId, failed)`).
 */
export interface GRNPhotoSaveReport {
  uploadedCount: number;
  /** Photos picked in the form that did not reach the server. */
  failed: FailedGRNPhoto[];
  /** Photos removed in the form that are still on the GRN. */
  removalFailures: number;
  /** Set when the server kept a photo because it is the GRN's last (GRN_PHOTO_REQUIRED): the app's sentence for it. */
  removalRefusal?: string;
}

/** A line whose quantity `update_grn` left unchanged because it already has dispatches (migration 86). */
export interface GRNSkippedStockLine {
  grn_trl_item_id: string;
  item_name: string;
  /** English server text; the app words the warning itself and does not show this. */
  reason: string;
  current_qty: number;
  current_stock: number;
  dispatched_qty: number;
}

/** The `stats` object `update_grn` returns. */
export interface GRNUpdateStats {
  items_skipped_stock?: GRNSkippedStockLine[];
}

/** Upload a saved GRN's photos; a failure of the whole step fails every photo, never the save. */
const uploadPhotosOfSavedGRN = async (
  grnId: string,
  pending: PendingGRNPhoto[]
): Promise<{ uploadedCount: number; failed: FailedGRNPhoto[] }> => {
  if (pending.length === 0) return { uploadedCount: 0, failed: [] };
  try {
    return await uploadGRNPhotos(grnId, pending);
  } catch (uploadError) {
    log.error('Photo upload failed', loggableError(uploadError));
    return {
      uploadedCount: 0,
      failed: pending.map(photo => ({ ...photo, error: t('grn.photos.uploadFailed') })),
    };
  }
};

// ============================================================================
// CHECK GRN EXISTS
// ============================================================================

/**
 * Result from checkGrnExists.
 * E5 Fix: `error` distinguishes a failed check from "not found".
 *
 * The check only says whether the number is taken and by which GRN. It carries
 * no items and no photos, so it must never be used to fill the form: a form
 * loaded from it would list no photos, and saving that form makes `update_grn`
 * delete every photo the GRN has. Load the GRN with `loadGRNData` instead.
 */
export interface CheckGrnExistsResult {
  exists: boolean;
  grnId?: string;
  grNo?: string;
  customerName?: string;
  date?: string;
  // E5: Distinguish errors from "not found"
  error?: boolean;
  message?: string;
}

/**
 * Check if a GRN number already exists in the database
 * Uses optimized check_grn_exists RPC (18-31ms vs direct query with RLS overhead),
 * which answers `{ success, data: { exists, grn_id, gr_no, customer_name, date } }`.
 *
 * // M3 Fix: Not migrated to executeRPC - uses custom CheckGrnExistsResult return type
 * // with E5 fix error handling that distinguishes network errors from "not found"
 */
export const checkGrnExists = async (
  grNo: string
): Promise<CheckGrnExistsResult> => {
  try {
    // Minimum 5 characters to check (prevents premature checks while typing)
    if (!grNo || grNo.length < 5) {
      return { exists: false };
    }

    const authenticatedClient = await getAuthenticatedClient();

    const { data, error } = await authenticatedClient.rpc('check_grn_exists', {
      p_gr_no: grNo.toUpperCase(),
    });

    if (error) {
      log.error('check_grn_exists failed', loggableError(error));
      // E5 Fix: Return distinct error response so caller can distinguish from "not found"
      return { exists: false, error: true, message: serverText(error.message, t('grn.form.checkNumberFailed')) };
    }

    if (!data || data.success !== true) {
      log.error('check_grn_exists was refused');
      return { exists: false, error: true, message: serverText(data?.message, t('grn.form.checkNumberFailed')) };
    }

    const found = data.data;
    if (!found || found.exists !== true || !found.grn_id) {
      return { exists: false };
    }

    return {
      exists: true,
      grnId: found.grn_id,
      grNo: found.gr_no,
      customerName: found.customer_name,
      date: found.date,
    };
  } catch (error) {
    log.error('Error checking GRN exists', loggableError(error));
    // E5 Fix: Return distinct error response so caller can distinguish from "not found"
    return {
      exists: false,
      error: true,
      message: error instanceof Error ? error.message : t('grn.form.checkNumberNetwork')
    };
  }
};

// ============================================================================
// GET NEXT GRN NUMBER
// ============================================================================

// The next GRN number under the facility's numbering rule (backend migration 127; an older backend keeps
// get_next_grn_number): '' when the rule offers none (free text, a full series). Never a number the app made up.
// M3 Fix: Not migrated to executeRPC - throws errors and returns the string directly,
// different pattern from standard success/error response
export const getNextGRNNumber = async (date?: string | null, onOffer?: (offer: NumberOffer) => void): Promise<string> => {
  try {
    return await nextDocumentNumber('grn', date, onOffer);
  } catch (error) {
    log.error('Error getting next GRN number', loggableError(error));
    throw error;
  }
};

/**
 * save_grn / update_grn refused because an item of the GRN no longer exists in the catalogue (an item deleted
 * after it was put into the form): the foreign key from the line to the items table. Told apart from other
 * foreign keys by the constraint's name, so a line that cannot be removed (stock movements, orders) keeps the
 * shared "Other records depend on this one" text.
 */
const ITEM_FK = /goodsreceived_trl_item_id_fkey|not present in table "items"/i;
const isItemGone = (failure: unknown): boolean => {
  if (!failure) return false;
  if (typeof failure === 'string') return ITEM_FK.test(failure);
  if (typeof failure !== 'object') return false;
  const { message, details, error } = failure as { message?: unknown; details?: unknown; error?: unknown };
  return [message, details, error].some(text => typeof text === 'string' && ITEM_FK.test(text));
};

/** The wording of a refusal because an item was deleted; undefined for any other failure. */
const itemGoneText = (failure: unknown): string | undefined => (isItemGone(failure) ? t('grn.form.itemDeleted') : undefined);

/**
 * A request that went out and got no answer (a dropped connection, the 60 s timeout): the write may have been
 * applied. `key` is the request code it was sent under and `sentAt` when it went out; the screen locks the form and
 * asks the server about that code (`checkSubmission` in utils/lostAnswer) before it sends anything again. A 57014
 * statement timeout is not one: nothing was saved.
 */
export interface GRNLostAnswer {
  key: string;
  sentAt: number;
  /**
   * The complete arguments of the RPC as sent, request code (`p_idempotency_key`) included: the exact request a
   * resend repeats. A retry without `p_rates` (an older server) is the request that was sent last, and is what is
   * repeated, not the first attempt with its other key.
   */
  args: Record<string, unknown>;
}

/** What save_grn answers (and what is stored under its key): `data` holds the saved GRN. */
interface SaveGRNResult {
  grn_id: string;
  gr_no: string;
  items_created?: number;
  images_saved?: number;
  item_ids?: unknown;
  image_ids?: unknown;
  item_mapping?: Array<{ index: number; item_id: string }>;
}
type SaveGRNAnswer = {
  success?: boolean;
  data?: SaveGRNResult;
  message?: string;
  error?: string;
  error_code?: string;
  reason?: string;
} | null;

/** save_grn refused because another GRN holds the number (the server names the number in its sentence). */
const NUMBER_TAKEN = /GRN number already exists/i;
const isNumberTaken = (answer: unknown): boolean => {
  if (!answer || typeof answer !== 'object') return false;
  const { reason, message, error } = answer as { reason?: unknown; message?: unknown; error?: unknown };
  return reason === 'NUMBER_TAKEN' || [message, error].some(text => typeof text === 'string' && NUMBER_TAKEN.test(text));
};
class NumberTakenRefusal extends Error {
  constructor(public readonly number: string, message: string) {
    super(message);
    this.name = 'NumberTakenRefusal';
  }
}

/** save_grn warned that the GRN looks like one created a moment ago (backend migration 124): nothing was saved. */
class PossibleDuplicateRefusal extends Error {
  constructor(public readonly duplicate: PossibleDuplicate, message: string) {
    super(message);
    this.name = 'PossibleDuplicateRefusal';
  }
}

/**
 * save_grn / update_grn refused the request by one of the rules of backend migration 121 (a `reason` and its fields,
 * see utils/serverRefusal). The screen words it itself from the reason; `message` is only the server's own sentence
 * (or the app's fallback) for a screen that does not know the reason.
 */
class ServerRefusalError extends Error {
  constructor(public readonly refusal: ServerRefusal, message: string) {
    super(message);
    this.name = 'ServerRefusalError';
  }
}

// Create new GRN using enhanced save_grn RPC with item-level image mapping
// M3 Fix: Not migrated to executeRPC - extensive debug logging for troubleshooting
// image uploads and item mapping; complex post-RPC deferred image upload logic
export const createGRN = async (payload: CreateGRNPayload) => {
  let finishMutation: (() => void) | undefined;
  // Set when save_grn was sent and no answer came back: the GRN may be saved. The screen locks the form, asks the
  // server about this request's key and either handles the stored answer or sends the identical request again.
  let lostAnswer: GRNLostAnswer | undefined;
  // The latest send (a retry without p_rates is a second one): its key and time.
  const sent: { last?: GRNLostAnswer } = {};
  // The request codes this call wrote down as unfinished (src/services/unfinishedSaves.ts). Removed once the server's
  // answer is known: it stays only while the answer is lost, so a start of the app after a crash can ask about it.
  const written = new Set<string>();
  const forgetWritten = async () => {
    await Promise.all([...written].map(key => forgetUnfinishedSave(key)));
    written.clear();
  };
  try {
    finishMutation = beginOperatorMutation();

    // The number is the form's: the screen fetched it once and stored it in the form before the first send. Asking
    // for a number here would give a retry after a lost answer the next number, and with it another key.
    const grNumber = payload.header.gr_no;
    if (!grNumber || !grNumber.trim()) throw new Error(t('errors.document.numberRequired'));

    // Prepare items for RPC (map frontend format to RPC format)
    const rpcItems = payload.items.map(item => ({
      item_id: item.item_table_id || null, // ✅ Use new field name
      item_name: item.item_name,
      packaging: item.packaging || null,
      qty: item.qty,
      weight: item.weight || 0,
      rack: item.rack || null,
      package_mark: item.package_mark || null,
      pricing_mode: payload.header.pricing_mode || 'MONTHLY'
    }));

    // No p_images on create. A photo can be stored only under the receipt's own
    // folder (headers/<grn id>/..., items/<grn id>/...), which does not exist
    // before the receipt does, and the server refuses any other path
    // (migration 43). Photos are uploaded after the save, below.

    // The answer is either the stored answer of an earlier press (found by its key: nothing is sent) or the answer
    // of save_grn.
    let data: SaveGRNAnswer;
    if (payload.storedAnswer !== undefined) {
      data = payload.storedAnswer as SaveGRNAnswer;
    } else {
      // Call the enhanced save_grn RPC function using authenticated client
      const authenticatedClient = await getAuthenticatedClient();
      const rpcPayload = {
        p_gr_no: grNumber,
        p_date: toCalendarDay(payload.header.date),
        p_customer_id: payload.header.customer_id,
        p_customer_name: payload.header.customer_name,
        p_sender_id: payload.header.sender_id || null,
        p_sender_name: payload.header.sender_name || null,
        p_supervisor_id: payload.header.supervisor_id || null,
        p_supervisor_name: payload.header.supervisor_name || null,
        p_registration: normalizeVehicle(payload.header.registration ?? '') || null,
        p_note: payload.header.note || null,
        p_leon: payload.header.leon || false,
        p_pricing_mode: payload.header.pricing_mode || 'MONTHLY',
        p_items: rpcItems,
        // Part of what the idempotency key hashes: the same form with other rates is another save.
        ...(payload.rates ? { p_rates: payload.rates } : {}),
        // Opt-in (migration 124): the server checks for a likely duplicate only when asked. False is "Save anyway".
        p_warn_duplicate: payload.warnDuplicate ?? true,
      };
      // The form's nonce is hashed with the body and never sent in it. The same body and nonce give the same key,
      // which is the request code the screen asks the server about after a lost answer.
      const callSave = async (body: typeof rpcPayload) => {
        const key = await submissionIdempotencyKey('grn', payload.nonce ? { ...body, nonce: payload.nonce } : body);
        const args = { ...body, p_idempotency_key: key };
        await payload.onRequestKey?.(key, Date.now());
        // Written down before the request goes out: if the app dies with the answer still lost, the next start asks
        // the server about this code.
        written.add(key);
        await rememberUnfinishedSave({ kind: 'grn', requestKey: key, number: grNumber, customerName: payload.header.customer_name });
        sent.last = { key, sentAt: Date.now(), args };
        return authenticatedClient.rpc('save_grn', args);
      };
      let answer: SaveGRNAnswer;
      let error: any;
      let status: number | undefined;
      if (payload.resend) {
        // The identical request, byte for byte, under the code the check was made for.
        const { key, args } = payload.resend;
        // Written down by the first send; its answer to this one settles it.
        written.add(key);
        sent.last = { key, sentAt: Date.now(), args };
        ({ data: answer, error, status } = await authenticatedClient.rpc('save_grn', args));
      } else {
        const body = rpcPayload as typeof rpcPayload & { p_rates?: unknown; p_warn_duplicate?: boolean };
        ({ data: answer, error, status } = await callSave(body));
        if (error && isUnknownFunctionSignature(error)) {
          // PostgREST found no save_grn that takes these parameters: the request was not applied. Older servers are met
          // in two stages, each a request of its own (a body of its own, so a key of its own; the earlier request's note
          // goes before the next one is written):
          // 1. A server without migration 124 knows no p_warn_duplicate (the warning is a convenience): the save goes out
          //    without it and with everything else, p_rates included.
          log.warn('save_grn does not take p_warn_duplicate on this server; sent without it');
          await forgetWritten();
          const { p_warn_duplicate: _noWarning, ...withoutWarning } = body;
          ({ data: answer, error, status } = await callSave(withoutWarning as typeof rpcPayload));
          // 2. Only if that is refused the same way, and nothing was set: a server without migration 86 knows no p_rates
          //    (the app already checked that every row has a stored rate, so the old call loses nothing).
          if (error && isUnknownFunctionSignature(error) && payload.rates && payload.rates.length === 0) {
            log.warn('save_grn does not take p_rates on this server; sent without it');
            await forgetWritten();
            const { p_rates: _noRates, ...withoutRates } = withoutWarning;
            ({ data: answer, error, status } = await callSave(withoutRates as typeof rpcPayload));
          }
        }
      }

      // An empty HTTP 200 is no answer of the server's: a lost answer (checked by the request key).
      error ??= emptyAnswerAsError({ data: answer, error, status });
      if (error) {
        log.error('save_grn failed', loggableError(error));
        // An ended session ends the sign-in here too, with its reason (the same as on a list read).
        handleGlobalAuthError(error);
        if (payload.rates && payload.rates.length > 0 && isUnknownFunctionSignature(error)) throw serverNeedsUpdateForRates();
        // Sent and not answered (a dropped connection, the 60 s timeout, a gateway's 502 / 504): the GRN may be saved.
        // A statement timeout is an answer: nothing was saved. The HTTP status goes with the error, so a gateway's
        // answer is told from the server's own refusals. A RESEND is settled only by the server's answer: any other
        // failure of it (57014 while it waits behind the original, a failure before sending, a changed session) leaves
        // the attempt unsettled, and the screen goes back to the check.
        const failure = withHttpStatus(error, status);
        if (sent.last && (isLostAnswer(failure) || (payload.resend && isUnsettledFailure(failure)))) lostAnswer = sent.last;
        throw new Error(itemGoneText(error) ?? serverText(error, t('grn.form.requestFailed'), { write: true, form: true }));
      }
      data = answer;
    }

    if (!data || !data.success) {
      // The server's own refusals (a likely duplicate, a number taken, a rate or numbering rule) are answers, not
      // faults: info, so no red banner. Anything else stays an error.
      const expected = !!data && (!!possibleDuplicateOf(data, 'grn') || isNumberTaken(data) || isRateRefusalCode(data.error_code) || !!refusalOf(data));
      (expected ? log.info : log.error).call(log, 'save_grn returned failure', { errorCode: data?.error_code });
      handleGlobalAuthError(data);
      const refusalCode = data?.error_code;
      if (isRateRefusalCode(refusalCode)) throw new RateRefusal(refusalCode, serverText(data?.message ?? data?.error, t('grn.form.creationFailed'), { write: true, form: true }), data?.data);
      // A likely duplicate (migration 124): a warning the person answers; nothing was saved. It is the server's answer to
      // this request, also when the request is a RESEND after a lost answer: the attempt is settled.
      const duplicate = possibleDuplicateOf(data, 'grn');
      if (duplicate) throw new PossibleDuplicateRefusal(duplicate, serverText(data?.message ?? data?.error, t('grn.form.creationFailed'), { write: true, form: true }));
      // The number does not follow the facility's numbering rule (migration 127): nothing was saved, and the screen words
      // it from the pattern and takes the person to the number. It comes before the number-taken check, so it is no lost answer.
      const formatRefusal = refusalOf(data);
      if (formatRefusal && [REFUSAL.NUMBER_FORMAT, REFUSAL.GRN_DATE_FUTURE, REFUSAL.GRN_NUMBER_SPACES, REFUSAL.SENDER_REQUIRED, REFUSAL.SUPERVISOR_REQUIRED].some((reason) => reason === formatRefusal.reason)) {
        // The date in the future and a number with a space (migration 130) are refused the same way: nothing was saved.
        throw new ServerRefusalError(formatRefusal, serverText(data?.message ?? data?.error, t('grn.form.creationFailed'), { write: true, form: true }));
      }
      // Another GRN holds the number (it was taken since the form got it): the screen offers the next free one. On a
      // RESEND it means the first send may have saved it: the attempt is unsettled (`lostAnswer`), the screen checks
      // again and, if that finds nothing and it is refused again, says to look in the list; no next number.
      if (isNumberTaken(data)) {
        if (payload.resend && sent.last) lostAnswer = sent.last;
        throw new NumberTakenRefusal(grNumber, serverText(data?.message, t('grn.form.creationFailed'), { write: true, form: true }));
      }
      throw new Error(itemGoneText(data) ?? serverText(data?.message, t('grn.form.creationFailed'), { write: true, form: true }));
    }
    const rpcResult = data.data as SaveGRNResult;
    // The server answered: the GRN is saved, so nothing is left in doubt.
    await forgetWritten();
    // The write changed what reports count: a report on screen asks again (SR-10).
    void invalidateReportQueries();

    // ✅ Upload the photos picked in the form now that we have a real GRN ID.
    // Each line's id comes from the mapping save_grn returns.
    const itemMapping: Array<{ index: number; item_id: string }> = rpcResult.item_mapping || [];
    const pendingPhotos = collectDeferredGRNPhotos(
      payload.header.gr_images || [],
      payload.items.map((item, index) => ({
        itemId: (itemMapping.find(mapping => mapping.index === index) ?? itemMapping[index])?.item_id,
        itemName: item.item_name,
        images: item.trl_images,
      }))
    );

    // The GRN is created whatever happens to its photos; the caller is told which ones failed.
    const photoUpload = await uploadPhotosOfSavedGRN(rpcResult.grn_id, pendingPhotos);
    if (photoUpload.failed.length > 0) {
      log.warn('Photos not uploaded', photoUpload.failed.length);
    }
    const photos: GRNPhotoSaveReport = { ...photoUpload, removalFailures: 0 };

    return {
      success: true,
      data: {
        id: rpcResult.grn_id,
        gr_no: rpcResult.gr_no,
        items_created: rpcResult.items_created,
        images_saved: rpcResult.images_saved,
        item_ids: rpcResult.item_ids,
        image_ids: rpcResult.image_ids,
        item_mapping: rpcResult.item_mapping,
        photos,
      },
    };
  } catch (error) {
    (isServerRefusal(error) ? log.info : log.error).call(log, 'Error creating GRN with enhanced RPC', loggableError(error));
    // A resend whose session client could not be got is not settled either: the lock stays.
    if (!lostAnswer && payload.resend && !(error instanceof PossibleDuplicateRefusal) && isUnsettledFailure(error)) lostAnswer = payload.resend;
    // A refusal, or a failure before the request left: the server did not apply it, so nothing is left in doubt. A lost
    // answer keeps its note.
    reportSaveError(error, { lost: !!lostAnswer, requestKey: (lostAnswer ?? sent.last)?.key });
    if (!lostAnswer) await forgetWritten();
    return {
      success: false,
      error: error instanceof Error ? error.message : t('grn.form.createFailed'),
      lostAnswer,
      duplicate: error instanceof PossibleDuplicateRefusal ? error.duplicate : undefined,
      numberTaken: error instanceof NumberTakenRefusal ? { number: error.number } : undefined,
      rateError: error instanceof RateRefusal ? { code: error.code, data: error.data } : undefined,
      refusal: error instanceof ServerRefusalError ? error.refusal : undefined,
    };
  } finally {
    finishMutation?.();
  }
};

/** PostgREST found no update_grn that takes the parameters sent (PGRST202). */
const isUnknownFunctionSignature = (error: { code?: string; message?: string }): boolean =>
  error.code === 'PGRST202' || /could not find the function/i.test(error.message ?? '');

/** The update_grn body for a form, and the form's lines under the ids that body uses. */
export const buildUpdateGRNRequest = (grnId: string, payload: UpdateGRNPayload, removedImages: RemovedGRNImage[] = []) => {
  // ✅ CRITICAL: Normalize field names - support both legacy and new field names
  // Legacy: id, item_id | New: grn_trl_id, item_table_id
  // Helper to check if an ID is a valid UUID (not a temporary ID)
  const isValidUUID = (id: string | undefined | null): boolean => {
    if (!id || typeof id !== 'string') return false;
    // Temp IDs start with "item-" or "temp_" - these are NOT valid UUIDs
    if (id.startsWith('item-') || isTemporaryGRNImageId(id)) return false;
    // Basic UUID format check (8-4-4-4-12 hex characters)
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    return uuidRegex.test(id);
  };

  const normalizedItems = payload.items.map((item, index) => {
    // Use new field names if available, fall back to legacy names
    // ✅ Only use IDs that are valid UUIDs (not temporary IDs)
    const normalizedGrnTrlId = isValidUUID(item.grn_trl_id) ? item.grn_trl_id : (isValidUUID(item.id) ? item.id : undefined);
    const normalizedItemTableId = item.item_table_id || item.item_id;

    return {
      ...item,
      grn_trl_id: normalizedGrnTrlId,
      item_table_id: normalizedItemTableId,
    };
  });

  // Prepare items for RPC (map frontend format to RPC format)
  const rpcItems = normalizedItems.map((item, index) => {
    // ✅ CRITICAL: Use the GRN item record ID (goodsreceived_trl.id), NOT the item master ID
    const grnItemId = item.grn_trl_id; // This is goodsreceived_trl.id - the GRN item record ID
    const itemMasterId = item.item_table_id; // This is items.id - the item master/catalog ID

    // Build the RPC item with correct field names
    // NOTE: Backend validation uses camelCase, but RPC spec shows snake_case
    // We send BOTH versions to ensure compatibility
    const rpcItem: any = {
      // Item identification (both formats)
      item_name: item.item_name, // snake_case per spec
      itemName: item.item_name, // camelCase per actual backend validation
      item_id: itemMasterId, // snake_case per spec
      itemId: itemMasterId, // camelCase per actual backend validation

      // Quantities
      qty: item.qty,
      stock: item.stock || item.qty,
      weight: item.weight || 0,

      // Package information (both formats)
      packaging: item.packaging || null,
      package_mark: item.package_mark || null, // snake_case per spec
      packageMark: item.package_mark || null, // camelCase per actual backend

      // Location and notes
      rack: item.rack || null,
      note: item.note || null
    };

    // ✅ Only add ID if we have a valid UUID (not a temp ID like "item-xxx")
    if (isValidUUID(grnItemId)) {
      rpcItem.id = grnItemId;
    }

    return rpcItem;
  });

  // Prepare images for RPC using enhanced array index mapping
  const rpcImages: any[] = [];

  // Add header images with correct RPC format
  // NOTE: Backend validation requires storage_path and image_type (not image_url as per spec)
  if (payload.header.gr_images) {
    payload.header.gr_images.forEach((img, idx) => {
      if (img.storagePath) {
        rpcImages.push({
          ...(img.id && !isTemporaryGRNImageId(img.id) && { id: img.id }), // Include real IDs for existing images
          storage_path: img.storagePath, // ✅ Required by actual backend
          image_type: 'header', // ✅ Required by actual backend
          original_filename: img.fileName || null,
          file_size: img.fileSize || 0,
          mime_type: img.mimeType || 'image/jpeg'
        });
      } else {
        log.warn(`Skipping header image ${idx} - no storagePath`);
      }
    });
  }

  // Add item images using enhanced array index mapping (supports multiple images per item)
  // NOTE: Backend validation requires storage_path and image_type (not image_url as per spec)
  // Use normalizedItems to ensure consistent field names
  normalizedItems.forEach((item, index) => {
    if (item.trl_images && item.trl_images.length > 0) {
      item.trl_images.forEach((img, imgIndex) => {
        if (img.storagePath) {
          // For item images, we need to link them to the GRN item ID
          const imagePayload: any = {
            ...(img.id && !isTemporaryGRNImageId(img.id) && { id: img.id }), // Include real IDs for existing images
            storage_path: img.storagePath, // ✅ Required by actual backend
            image_type: 'item', // ✅ Required by actual backend
            original_filename: img.fileName || null,
            file_size: img.fileSize || 0,
            mime_type: img.mimeType || 'image/jpeg'
          };

          // Link image to GRN item for proper association (uses normalized grn_trl_id)
          if (item.grn_trl_id && typeof item.grn_trl_id === 'string' && item.grn_trl_id.length > 10) {
            imagePayload.grn_item_id = item.grn_trl_id; // Link to existing GRN item record
          } else {
            imagePayload.item_index = index; // For new items, use array index
          }

          rpcImages.push(imagePayload);
        }
      });
    }
  });

  // update_grn deletes every photo row not in p_images (when p_images is not empty) and refuses a GRN left without a
  // GRN-book photo. New photos go up only after the save, so when every saved GRN-book photo was removed and new ones
  // are waiting, the removed ones stay in the list now; the loop in updateGRN deletes them once the new ones are up.
  const sendsHeader = rpcImages.some(img => img.image_type === 'header');
  const newHeaderWaiting = (payload.header.gr_images || []).some(img => !img.storagePath);
  if (rpcImages.length > 0 && !sendsHeader && newHeaderWaiting) {
    for (const removed of removedImages) {
      if (!removed.header || !removed.storagePath || isTemporaryGRNImageId(removed.id)) continue;
      rpcImages.push({
        id: removed.id,
        storage_path: removed.storagePath,
        image_type: 'header',
        original_filename: removed.header.fileName || null,
        file_size: removed.header.fileSize || 0,
        mime_type: removed.header.mimeType || 'image/jpeg'
      });
    }
  }

  // ==========================================================================
  // 🖼️ IMAGE SUMMARY - What's being sent to backend
  // ==========================================================================
  const headerImagesInPayload = payload.header.gr_images?.length || 0;
  const headerImagesSending = rpcImages.filter(img => img.image_type === 'header').length;
  const itemImagesSending = rpcImages.filter(img => img.image_type === 'item').length;

  if (headerImagesInPayload !== headerImagesSending) {
    log.warn(`IMAGE MISMATCH: ${headerImagesInPayload} in payload but only ${headerImagesSending} will be sent`);
    log.warn('This usually means some images are missing storagePath');
  }

  // Prepare the complete RPC request payload
  const rpcRequest = {
    p_grn_id: grnId, // ✅ Corrected: was p_gr_id
    p_gr_no: payload.header.gr_no || null,
    p_date: payload.header.date ? toCalendarDay(payload.header.date) : null,
    p_customer_id: payload.header.customer_id || null,
    p_customer_name: payload.header.customer_name || null,
    p_sender_id: payload.header.sender_id || null, // ✅ New: sender ID
    p_sender_name: payload.header.sender_name || null, // ✅ New: sender name
    p_supervisor_id: payload.header.supervisor_id || null, // ✅ New: supervisor ID
    p_supervisor_name: payload.header.supervisor_name || null,
    // A cleared text goes as '' (update_grn keeps the old value for null, and the
    // screens show '' and null alike); only a missing one is null.
    p_registration: payload.header.registration == null ? null : normalizeVehicle(payload.header.registration),
    p_note: payload.header.note ?? null,
    // Always a boolean: null would keep the old value, so Leon could not be switched off.
    p_leon: payload.header.leon === true,
    p_pricing_mode: payload.header.pricing_mode || null, // ✅ New: pricing mode
    p_items: rpcItems,
    p_images: rpcImages,
    // Part of what the idempotency key hashes: the same form with other rates is another save.
    ...(payload.rates ? { p_rates: payload.rates } : {}),
    // The version the form was read at; part of the body, so the same form at the same version keeps its key.
    ...(payload.expectedUpdatedAt ? { p_expected_updated_at: payload.expectedUpdatedAt } : {}),
  };

  return { normalizedItems, rpcImages, rpcRequest };
};

// Update existing GRN using update_grn RPC
// M3 Fix: Not migrated to executeRPC - extensive debug logging for troubleshooting
// field normalization, ID validation, image updates; complex stock protection handling
//
// Photo changes made in the form are applied here and nowhere earlier:
// photos picked in the form are uploaded after update_grn succeeds, and photos
// removed in the form (`options.removedImages`) are deleted after it succeeds.
// If update_grn fails, or the form is discarded, the server keeps its photos.
export const updateGRN = async (
  grnId: string,
  payload: UpdateGRNPayload,
  options: {
    removedImages?: RemovedGRNImage[];
    /**
     * The stored answer of an earlier Save that got no answer, found on the server under its request code
     * (`checkSubmission`): it is handled exactly as the answer that was lost, and nothing is sent.
     */
    storedAnswer?: unknown;
    /**
     * The check found nothing for a lost Save: the identical request is sent again, byte for byte (`resend.args`: the
     * body and request code exactly as last sent; the key is not made again, so it cannot differ from the one asked
     * about). Any failure of it that is not the server's answer leaves the attempt unsettled (`lostAnswer` again).
     */
    resend?: GRNLostAnswer;
  } = {}
) => {
  let finishMutation: (() => void) | undefined;
  // Set when update_grn was sent and no answer came back: the server may have applied it. The screen locks the
  // form and asks the server about this request's key; the same body sent again carries the same key (the edit
  // session keeps it until a save is answered), so a resend is answered from the first if that one was applied.
  let lostAnswer: GRNLostAnswer | undefined;
  // The latest send (a retry without p_rates is a second one): its key and time. No key when the server takes none.
  const sent: { last?: GRNLostAnswer } = {};
  try {
    finishMutation = beginOperatorMutation();

    const { normalizedItems, rpcImages, rpcRequest } = buildUpdateGRNRequest(grnId, payload, options.removedImages);

    const authenticatedClient = await getAuthenticatedClient();
    // The answer is either the stored answer of an earlier Save (found by its request code: nothing is sent) or
    // the answer of update_grn.
    let data: any;
    if (options.storedAnswer !== undefined) {
      data = options.storedAnswer;
    } else {
      // Call the update_grn RPC function with correct parameters using authenticated client. The request code is the
      // edit session's key for this complete body: the same Save sent again carries the same one.
      const send = async (request: typeof rpcRequest) => {
        const key = await grnUpdateIdempotencyKey(grnId, request);
        const args = { ...request, p_idempotency_key: key };
        sent.last = { key, sentAt: Date.now(), args };
        return authenticatedClient.rpc('update_grn', args);
      };
      let answer: any;
      let error: any;
      let status: number | undefined;
      if (options.resend) {
        // The identical request, byte for byte, under the code the check was made for: nothing is rebuilt, and no key
        // is made (the first attempt, a retry without p_rates, or the retry as an older server takes it, whichever
        // was sent last, is what is repeated).
        const { key, args } = options.resend;
        sent.last = { key, sentAt: Date.now(), args };
        ({ data: answer, error, status } = await authenticatedClient.rpc('update_grn', args));
      } else {
        let sentRequest: typeof rpcRequest = rpcRequest;
        ({ data: answer, error, status } = await send(sentRequest));
        if (error && isUnknownFunctionSignature(error) && 'p_expected_updated_at' in sentRequest) {
          // A server without migration 121 knows no p_expected_updated_at: the call is sent again without it, and
          // with it goes the check (there is none on that server). Everything else in the request stays.
          log.warn('update_grn does not take a version token on this server; sent without it');
          const { p_expected_updated_at: _noToken, ...withoutToken } = sentRequest as typeof rpcRequest & { p_expected_updated_at?: unknown };
          sentRequest = withoutToken as typeof rpcRequest;
          ({ data: answer, error, status } = await send(sentRequest));
        }
        if (error && isUnknownFunctionSignature(error) && payload.rates && payload.rates.length === 0) {
          // A server without migration 86 knows no p_rates. With nothing set the app already checked that every row
          // has a stored rate, so the call as it was before rates loses nothing (and its key is the old key).
          log.warn('update_grn does not take p_rates on this server; sent without it');
          const { p_rates: _noRates, ...rest } = sentRequest as typeof rpcRequest & { p_rates?: unknown };
          sentRequest = rest as typeof rpcRequest;
          ({ data: answer, error, status } = await send(sentRequest));
        }
        if (error && isUnknownFunctionSignature(error)) {
          // A server that has not applied migration 47 knows no p_idempotency_key and
          // refused the call before running it. Sent once more as that server takes it: with no request code, a
          // lost answer of this send cannot be asked about.
          log.warn('update_grn does not take an idempotency key on this server; sent without it');
          sent.last = undefined;
          ({ data: answer, error, status } = await authenticatedClient.rpc('update_grn', sentRequest));
        }
      }
      // With rates set, a server that still refuses the call has no p_rates (migration 86 missing).
      if (error && payload.rates && payload.rates.length > 0 && isUnknownFunctionSignature(error)) throw serverNeedsUpdateForRates();

      error ??= emptyAnswerAsError({ data: answer, error, status });
      if (error) {
        log.error('update_grn failed', loggableError(error));
        handleGlobalAuthError(error);
        // Sent and not answered (a dropped connection, the 60 s timeout, a gateway's 502 / 504): the save may be
        // applied. A statement timeout is an answer: nothing was saved. The HTTP status goes with the error, so a
        // gateway's answer is told from the server's own refusals. A RESEND is settled only by the server's answer:
        // any other failure of it (57014 while it waits behind the original, a failure before sending, a changed
        // session) leaves the attempt unsettled, and the screen goes back to the check.
        const failure = withHttpStatus(error, status);
        if (sent.last && (isLostAnswer(failure) || (options.resend && isUnsettledFailure(failure)))) lostAnswer = sent.last;

        // Handle stock protection errors specifically
        if (error.message?.includes('dispatches exist') || error.message?.includes('STOCK_PROTECTED')) {
          throw new Error(`Stock Protection: ${error.message}`);
        }

        throw new Error(itemGoneText(error) ?? serverText(error, t('grn.form.requestFailed'), { write: true, form: true }));
      }
      data = answer;
    }

    // RPC returns array, get first result (with safe array access)
    const rpcResult = Array.isArray(data) && data.length > 0 ? data[0] : (Array.isArray(data) ? null : data);

    if (!rpcResult || !rpcResult.success) {
      // A refusal by the server's rules is an answer, not a fault (see save_grn above).
      (rpcResult && (isRateRefusalCode(rpcResult.error_code) || refusalOf(rpcResult)) ? log.info : log.error).call(log, 'update_grn returned failure', { errorCode: rpcResult?.error_code });
      handleGlobalAuthError(rpcResult);

      // Handle stock protection from RPC response
      if (rpcResult?.error_code === 'STOCK_PROTECTED') {
        throw new Error(`Stock Protection: ${rpcResult.message}`);
      }
      // A rate refusal by its `error_code` goes first: STALE_RATES (migration 120) also carries a `reason`, and it must keep
      // the older path (the stored rates are read again and Review scrolls to Rates), not the refusals of migration 121.
      if (isRateRefusalCode(rpcResult?.error_code)) {
        throw new RateRefusal(rpcResult.error_code, serverText(rpcResult?.message ?? rpcResult?.error, t('grn.form.updateRejected'), { write: true, form: true }), rpcResult?.data);
      }
      // A refusal by one of the rules of migration 121 (stale version, a locked line, a rate that would go ...): the
      // screen reads its `reason` and words it itself. It was sent AFTER the request code was looked up, so the answer
      // to a resend of one's own lost save is never STALE_RECORD.
      const refusal = refusalOf(rpcResult);
      if (refusal) {
        throw new ServerRefusalError(refusal, serverText(rpcResult?.message ?? rpcResult?.error, t('grn.form.updateRejected'), { write: true, form: true }));
      }

      throw new Error(itemGoneText(rpcResult) ?? serverText(rpcResult?.message, t('grn.form.updateRejected'), { write: true, form: true }));
    }

    // Saved (also when this is the stored answer of an earlier attempt,
    // `idempotent: true`): whatever is saved next is a new save with a new key.
    beginGrnEditSession(grnId);
    // The write changed what reports count: a report on screen asks again (SR-10).
    void invalidateReportQueries();

    // ✅ Photos removed in the form. update_grn deletes the rows it was not sent,
    // but only when it was sent at least one image, so the answer's own image
    // list decides what is left to delete.
    const remainingImageIds: Set<string> | null = Array.isArray(rpcResult.grn?.images)
      ? new Set(rpcResult.grn.images.map((image: { id: string }) => image.id))
      : null;
    // ✅ Photos picked in the form are uploaded now that the update succeeded.
    // A line added in this edit gets its id from update_grn's item_mapping
    // (index = position in p_items); before the save it only had a local id.
    const newLineIds = new Map<number, string>(
      (rpcResult.item_mapping || []).map(
        (mapping: { index: number; grn_trl_item_id: string }) => [mapping.index, mapping.grn_trl_item_id]
      )
    );
    const pendingPhotos = collectDeferredGRNPhotos(
      payload.header.gr_images || [],
      normalizedItems.map((item, index) => ({
        itemId: item.grn_trl_id || newLineIds.get(index),
        itemName: item.item_name,
        images: item.trl_images,
      }))
    );

    // The new photos go up and are confirmed BEFORE the removed ones are deleted: the server keeps a GRN's last
    // photo (migration 130), so replacing the only photo must never pass through a moment with none.
    const photoUpload0 = await uploadPhotosOfSavedGRN(grnId, pendingPhotos);
    let removalFailures = 0;
    let removalRefusal: string | undefined;
    const orphanedPaths: string[] = [];
    for (const removed of options.removedImages || []) {
      const stillOnGrn = remainingImageIds ? remainingImageIds.has(removed.id) : rpcImages.length === 0;
      if (stillOnGrn) {
        const deletion = await deleteGRNImage(removed.id, '');
        if (!deletion.success) {
          removalFailures++;
          if (deletion.error === t('grn.refusal.lastPhoto')) removalRefusal = deletion.error;
        }
      } else if (remainingImageIds && removed.storagePath) {
        orphanedPaths.push(removed.storagePath);
      }
    }
    if (orphanedPaths.length > 0) {
      // The rows are gone; the stored files are removed on a best effort.
      try {
        await authenticatedClient.storage.from('grn-images').remove(orphanedPaths);
      } catch (removeError) {
        log.warn('Could not remove the files of deleted photos', loggableError(removeError));
      }
    }

    // The GRN is updated whatever happens to its photos; the caller is told which ones failed.
    const photoUpload = photoUpload0;
    if (photoUpload.failed.length > 0) {
      log.warn('Photos not uploaded during update', photoUpload.failed.length);
    }
    const photos: GRNPhotoSaveReport = { ...photoUpload, removalFailures, ...(removalRefusal ? { removalRefusal } : {}) };

    return {
      success: true,
      data: {
        id: rpcResult.gr_id || grnId,
        message: rpcResult.message,
        stats: rpcResult.stats as GRNUpdateStats | undefined,
        // Migration 128: the order lines this edit changed. Absent on an older server.
        orderEffects: Array.isArray(rpcResult.order_effects) ? parseOrderEffects(rpcResult.order_effects) : undefined,
        photos,
      },
    };
  } catch (error) {
    (isServerRefusal(error) ? log.info : log.error).call(log, 'Error updating GRN with RPC', loggableError(error));
    // A resend whose session client could not be got is not settled either: the lock stays.
    if (!lostAnswer && options.resend && isUnsettledFailure(error)) lostAnswer = options.resend;
    reportSaveError(error, { lost: !!lostAnswer, requestKey: (lostAnswer ?? sent.last)?.key });

    // Provide user-friendly error messages
    let errorMessage = t('grn.form.updateFailed');
    if (error instanceof Error) {
      if (error.message.includes('Stock Protection:')) {
        errorMessage = error.message; // Keep stock protection messages as-is
      } else if (error.message.includes('dispatches exist')) {
        errorMessage = t('grn.form.dispatchedQuantityLocked');
      } else {
        errorMessage = error.message;
      }
    }

    return {
      success: false,
      error: errorMessage,
      lostAnswer,
      rateError: error instanceof RateRefusal ? { code: error.code, data: error.data } : undefined,
      refusal: error instanceof ServerRefusalError ? error.refusal : undefined,
    };
  } finally {
    finishMutation?.();
  }
};

/**
 * What `get_grn_edit_state` (backend migration 121) says about the GRN being opened for editing: its version token,
 * its live invoice, the day of its first dispatch and, per line, what locks it. Read FIRST, before any row, so a
 * change made while the rows are read makes the token older and never newer.
 */
export interface GRNEditState {
  updatedAt: string | null;
  invoice: GRNInvoiceRef | null;
  firstDispatchDate: string | null;
  /** The locks of each saved line, by the line's id. */
  lines: Map<string, GRNLineLocks>;
}

/** The edit state of a GRN, or null when this server does not have the function (the form then opens as it did before). */
const readGrnEditState = async (
  authenticatedClient: Awaited<ReturnType<typeof getAuthenticatedClient>>,
  grnId: string
): Promise<GRNEditState | null> => {
  const { data: answer, error } = (await authenticatedClient.rpc('get_grn_edit_state', { p_grn_id: grnId })) as { data: any; error: any };
  if (error) {
    // PGRST202: a server without migration 121. No locks and no version token; the server's own checks still apply.
    if (isUnknownFunctionSignature(error)) {
      log.warn('get_grn_edit_state is not on this server; the GRN opens without locks and without a version token');
      return null;
    }
    log.error('Failed to read the edit state of the GRN', loggableError(error));
    throw error;
  }
  if (!answer || answer.success !== true) {
    log.error('The edit state of the GRN was not returned');
    throw new Error(serverText(answer?.message ?? answer?.error, t('grn.form.loadFailed')));
  }
  const data = answer.data && typeof answer.data === 'object' ? answer.data : {};
  return {
    updatedAt: updatedAtOf(data.updated_at),
    invoice: invoiceRefOf(data.invoice),
    firstDispatchDate: firstDispatchDayOf(data.first_dispatch_date),
    lines: locksOfLines(data.lines),
  };
};

/** The "Edit GRN" form's data from the phone copy; the failure envelope when the copy is not ready or has no such GRN. */
const loadGRNDataFromCopy = async (grnId: string) => {
  const failure = { success: false as const, error: t('components.offlineRead.screenNeedsConnection') };
  try {
    const copy = await readVia('all', q => readGrnEditForm(q, grnId));
    const form = copy?.value;
    if (!form) return failure;
    return {
      success: true as const,
      data: {
        header: form.header,
        items: form.items,
        grnRates: grnRatesFromDetails(form.rates),
        grnInvoiced: form.grnInvoiced,
        grnImported: form.grnImported,
        updatedAt: form.updatedAt,
        invoice: form.invoice,
        firstDispatchDate: form.firstDispatchDate,
        source: 'copy' as const,
        ratesNeedServer: true as const,
      },
    };
  } catch (error) {
    log.error('The GRN could not be read from the phone copy', loggableError(error));
    return failure;
  }
};

// Load GRN data for editing
export const loadGRNData = async (grnId: string) => {
  // WH-303: with no connection (and a server that takes the edit as field changes) the form reads the phone copy; while the
  // server is reachable the code below runs as it always did, so its version token is never a minute old.
  if (hasCapability('sync') && backendHasFeature('grnFieldChanges') && isCopyOffline()) return loadGRNDataFromCopy(grnId);
  return loadGRNDataFromServer(grnId, true);
};

/**
 * WH-456: the Edit route's read. With the feature on and the copy ready, the server read gets `WEAK_CONNECTION_WAIT_MS` for
 * the whole opening (one timer, not one per read). A connection failure or the timer opens the form from the phone copy;
 * the server's answer after that is dropped (it begins no edit session). A server refusal, an imported GRN and a copy that
 * cannot answer keep today's wait and result. Everything else is `loadGRNData` unchanged.
 */
export const loadGRNDataForEdit = async (grnId: string) => {
  if (!hasCapability('sync') || !backendHasFeature('grnFieldChanges') || isCopyOffline() || copyRoute('all') !== 'copy') {
    return loadGRNData(grnId);
  }
  // The edit session begins only for the answer that is returned (below), never for a load that was given up on.
  const server = loadGRNDataFromServer(grnId, false);
  server.catch(() => undefined);
  const settled = async () => {
    const result = await server;
    if (result.success === true) beginGrnEditSession(grnId);
    return result;
  };
  const timedOut = Symbol('timedOut');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const wait = new Promise<typeof timedOut>(resolve => {
      timer = setTimeout(() => resolve(timedOut), WEAK_CONNECTION_WAIT_MS);
    });
    const first = await Promise.race([server, wait]);
    if (first !== timedOut) {
      if (first.success === true) beginGrnEditSession(grnId);
      if (first.success === true || !('connection' in first) || first.connection !== true) return first;
    }
    const copy = await loadGRNDataFromCopy(grnId);
    if (copy.success === true && copy.data.grnImported !== true) return copy;
    // An imported GRN, a copy that is not ready or has no such GRN: today's wait and answer.
    return await settled();
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

/**
 * What the form reads of the GRN and of its photos, by name and never `*`, which also gives the internal numbers of the staff
 * who made or changed them (WH-764). `supervisor_id` stays: the form shows the supervisor and Save sends the id back. A name a
 * table does not have refuses the whole read, so every one of these is in the oldest schema (the backend's baseline).
 */
const GRN_HEADER_COLUMNS =
  'gr_no, registration, date, sender_id, sender_name, customer_id, customer_name, supervisor_id, supervisor_name, note, leon, pricing_mode';
const GRN_IMAGE_COLUMNS = 'id, grn_item_id, storage_path, original_filename, file_size, mime_type, created_at';

const loadGRNDataFromServer = async (grnId: string, beginSession: boolean) => {
  try {

    // Use authenticated client to ensure RLS policies are satisfied
    const authenticatedClient = await getAuthenticatedClient();

    // The version token and the locks come first (see readGrnEditState). Null on a server that does not have it.
    const editState = await readGrnEditState(authenticatedClient, grnId);

    // ✅ FETCH FRESH DATA: Always get latest data from database without any caching
    const { data: headerData, error: headerError } = await authenticatedClient
      .from('goodsreceived')
      .select(GRN_HEADER_COLUMNS)
      .eq('id', grnId)
      .single();

    if (headerError) throw headerError;

    // Fetch items with explicit field selection to ensure ID is returned
    // Paged (a direct read is cut at 2,000 rows) and counted: a GRN with more lines than were read must not open, because
    // Save sends back the lines on the form and the server removes the ones it does not get.
    const { rows: itemsData } = await readAllRows<GrnLineRow>((from, to, ordered) => {
      const query = authenticatedClient
        .from('goodsreceived_trl')
        .select(`
        id,
        gr_id,
        item_id,
        item_name,
        packaging,
        qty,
        stock,
        weight,
        rack,
        package_mark,
        trl_img_url
      `, { count: 'exact' })
        .eq('gr_id', grnId);
      return (ordered ? query.order('id') : query).range(from, to);
    });

    // ✅ CRITICAL: Verify each item has required ID
    if (itemsData && itemsData.length > 0) {
      const missingIds = itemsData.filter(item => !item.id);
      if (missingIds.length > 0) {
        log.error(`CRITICAL: ${missingIds.length} items missing ID field!`);
      }
    }

    // Fetch GRN images. Only confirmed rows are photos: a row left 'pending' by
    // an upload that could not be cancelled has no file behind it.
    // A photo list that could not be read, or read only in part, is not the whole one: the next Save
    // would tell update_grn to delete every photo this form did not load.
    let imagesData: any[];
    try {
      ({ rows: imagesData } = await readAllRows<any>((from, to, ordered) => {
        const query = authenticatedClient
          .from('grn_images')
          .select(GRN_IMAGE_COLUMNS, { count: 'exact' })
          .eq('grn_id', grnId)
          .eq('image_type', 'header')
          .eq('status', 'confirmed')
          .order('display_order', { ascending: true });
        return (ordered ? query.order('id') : query).range(from, to);
      }));
    } catch (imagesError) {
      log.error('Failed to fetch images', loggableError(imagesError));
      throw imagesError;
    }

    // Get signed URLs for images
    const imagesWithUrls = await Promise.all((imagesData || []).map(async (img) => {
      if (img.storage_path) {
        const { data: urlData, error: urlError } = await authenticatedClient.storage
          .from('grn-images')
          .createSignedUrl(img.storage_path, 3600); // 1 hour expiry

        if (urlError) {
          log.error('Failed to create signed URL for image', img.id, loggableError(urlError));
        }

        return {
          ...img,
          signedUrl: urlData?.signedUrl ? viaCurrentPath(urlData.signedUrl) : urlData?.signedUrl
        };
      }
      log.warn('Image has no storage_path', img.id);
      return img;
    }));

    // Transform to form data format
    const header: GRNHeaderData = {
      gr_no: headerData.gr_no,
      registration: headerData.registration || '',
      date: headerData.date,
      sender_id: headerData.sender_id,
      sender_name: headerData.sender_name || '',
      customer_id: headerData.customer_id,
      customer_name: headerData.customer_name || '',
      supervisor_id: headerData.supervisor_id,
      supervisor_name: headerData.supervisor_name || '',
      note: headerData.note || '',
      leon: headerData.leon || false,
      pricing_mode: headerData.pricing_mode || 'MONTHLY',
      gr_images: imagesWithUrls ? imagesWithUrls.map(img => ({
        id: img.id,
        fileName: img.original_filename || 'image.jpg',
        imageUrl: img.signedUrl || (img.storage_path ? getFullImageUrl(img.storage_path) : ''),
        uploadStatus: 'completed' as const,
        uploadProgress: 100,
        storagePath: img.storage_path,
        fileSize: img.file_size || 0,
        mimeType: img.mime_type || 'image/jpeg',
        uploadTimestamp: img.created_at,
      })) : [],
    };

    // Fetch item images
    const itemIds = itemsData.map((item: any) => item.id).filter(Boolean);
    let itemImagesData: any[] = [];

    if (itemIds.length > 0) {
      // As for the header photos: a list that is not whole fails the load.
      try {
        ({ rows: itemImagesData } = await readAllRows<any>((from, to, ordered) => {
          const query = authenticatedClient
            .from('grn_images')
            .select(GRN_IMAGE_COLUMNS, { count: 'exact' })
            .in('grn_item_id', itemIds)
            .eq('image_type', 'item')
            .eq('status', 'confirmed')
            .order('display_order', { ascending: true });
          return (ordered ? query.order('id') : query).range(from, to);
        }));
      } catch (itemImagesError) {
        log.error('Failed to fetch item images', loggableError(itemImagesError));
        throw itemImagesError;
      }
    }

    // Get signed URLs for item images
    const itemImagesWithUrls = await Promise.all(itemImagesData.map(async (img) => {
      if (img.storage_path) {
        const { data: urlData } = await authenticatedClient.storage
          .from('grn-images')
          .createSignedUrl(img.storage_path, 3600); // 1 hour expiry

        return {
          ...img,
          signedUrl: urlData?.signedUrl ? viaCurrentPath(urlData.signedUrl) : urlData?.signedUrl
        };
      }
      return img;
    }));

    // Group item images by item ID (using the URLs with signed URLs)
    const itemImagesByItemId = itemImagesWithUrls.reduce((acc: any, img: any) => {
      if (!acc[img.grn_item_id]) {
        acc[img.grn_item_id] = [];
      }
      acc[img.grn_item_id].push(img);
      return acc;
    }, {});

    const items: GRNItemData[] = itemsData.map((item: any, index: number) => {
      // ✅ CRITICAL: Ensure we ALWAYS use the database ID, never fall back to generated ID
      if (!item.id) {
        log.error(`CRITICAL ERROR: Database item ${index} missing ID field!`);
        throw new Error(`Database item at index ${index} is missing the required 'id' field. This indicates a database schema or query issue.`);
      }

      // Map all images for this item to GRNImageData array
      const itemImages = itemImagesByItemId[item.id] || [];
      const trl_images: GRNImageData[] = itemImages.map((img: any) => ({
        id: img.id,
        fileName: img.original_filename || 'image.jpg',
        imageUrl: img.signedUrl || (img.storage_path ? getFullImageUrl(img.storage_path) : ''),
        uploadStatus: 'completed' as const,
        uploadProgress: 100,
        storagePath: img.storage_path,
        fileSize: img.file_size || 0,
        mimeType: img.mime_type || 'image/jpeg',
        uploadTimestamp: img.created_at,
      }));

      return {
        grn_trl_id: item.id, // ✅ MUST be the database UUID from goodsreceived_trl
        item_table_id: item.item_id, // Reference to items table
        item_name: item.item_name || '',
        packaging: item.packaging || '',
        qty: item.qty || 0,
        stock: item.stock || 0,
        weight: item.weight || 0,
        rack: item.rack || '',
        package_mark: item.package_mark || '',
        trl_images, // ✅ Now an array of images
        ...(editState?.lines.has(item.id) ? { locks: editState.lines.get(item.id) } : {}),
      };
    });

    // The rates for this GRN only (migration 86). Saving sends the complete set back, so a set that
    // could not be read fails the load, like the photo lists: it must not look empty.
    const { data: details, error: detailsError } = await authenticatedClient.rpc('get_grn_details', { p_grn_id: grnId });
    if (detailsError) {
      log.error('Failed to read the rates of the GRN', loggableError(detailsError));
      throw detailsError;
    }
    // A failed read ({success:false, data:null}) is not "no rates": Save would delete the GRN's own rates.
    const rawGrn: unknown = details?.success === true ? details?.data?.grn : null;
    if (!rawGrn || typeof rawGrn !== 'object') {
      log.error('The rates of the GRN were not returned', { message: details?.message });
      throw new Error(serverText(details?.message, t('grn.form.loadFailed')));
    }
    const grn = rawGrn as {
      items?: { id?: unknown; item_details?: { id?: unknown; track_weight?: unknown } | null }[];
      rates?: unknown;
      invoiced?: unknown;
      imported?: unknown;
      customer_locked?: unknown;
      invoices_summary?: { cancelled_count?: unknown } | null;
    };
    const trackWeightByLotId = new Map<string, boolean>();
    const trackWeightByItemId = new Map<string, boolean>();
    if (Array.isArray(grn.items)) {
      for (const entry of grn.items) {
        if (!entry || typeof entry !== 'object') continue;
        const tw = entry.item_details?.track_weight;
        if (typeof tw === 'boolean') {
          if (typeof entry.id === 'string') trackWeightByLotId.set(entry.id, tw);
          if (typeof entry.item_details?.id === 'string') trackWeightByItemId.set(entry.item_details.id, tw);
        }
      }
    }
    const itemsWithTrackWeight: GRNItemData[] = items.map(line => {
      const tw = trackWeightByLotId.get(line.grn_trl_id) ?? trackWeightByItemId.get(line.item_table_id);
      return { ...line, track_weight: tw !== false };
    });
    const grnRates = grnRatesFromDetails(grn.rates);
    const grnInvoiced = grn.invoiced === true || (Array.isArray(grn.rates) && grn.rates.some((r: { archived?: unknown }) => r?.archived === true));
    const cancelledCount = Number(grn.invoices_summary?.cancelled_count);
    const customerLocked =
      typeof grn.customer_locked === 'boolean'
        ? grn.customer_locked
        : Number.isFinite(cancelledCount) && cancelledCount > 0;

    // The form now shows what the server holds: saves from here on are new saves.
    if (beginSession) beginGrnEditSession(grnId);

    return {
      success: true,
      data: {
        header,
        items: itemsWithTrackWeight,
        grnRates,
        grnInvoiced,
        grnImported: grn.imported === true,
        customerLocked,
        ...(Number.isFinite(cancelledCount) ? { cancelledInvoiceCount: cancelledCount } : {}),
        // From get_grn_edit_state; absent on an older server.
        ...(editState
          ? { updatedAt: editState.updatedAt, invoice: editState.invoice, firstDispatchDate: editState.firstDispatchDate }
          : {}),
      },
    };
  } catch (error) {
    log.error('Error loading GRN', loggableError(error));
    return {
      success: false,
      error: error instanceof Error ? error.message : t('grn.form.loadFailed'),
      // WH-456: the error text above tells a connection failure from a refusal no more; Edit's race reads this.
      connection: isConnectionFailure(error),
    };
  }
};
