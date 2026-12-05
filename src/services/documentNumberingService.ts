/**
 * Document numbering (backend migration 127): the next GRN, dispatch or invoice number under the facility's rule,
 * and the rules themselves (read by administrators, changed by administrators).
 *
 * A backend older than migration 127 has none of these calls: `nextDocumentNumber` then asks the earlier
 * `get_next_*_number` function, so the same app build keeps working there (backendFeatures.ts; a backend that does not
 * say which migrations it has counts as older).
 */
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { backendHasFeature } from '@/config/backendFeatures';
import { getSessionGeneration } from '@/config/sessionLifecycle';
import { COPY_FORMAT_V3 } from '@/features/phone-copy/copySchema';
import { readVia } from '@/features/phone-copy/readRoute';
import { readDocumentNumbering } from '@/features/phone-copy/reads/settings';
import { t, type TranslationKey } from '@/i18n';
import { refusalOf, REFUSAL } from '@/utils/serverRefusal';
import { AppError, getAppErrorCode } from '@/utils/appError';
import { handleGlobalAuthError } from '@/utils/serviceErrorHandler';
import { emptyAnswerAsError, errorCodeOf, isLostAnswer, isNetworkError, isStatementTimeout, isTimeoutError, serverText, transportText, withHttpStatus } from '@/utils/serverText';
import { NumberingUnconfirmedError } from './documentNumberingUnconfirmed';

export type DocumentType = 'grn' | 'dispatch' | 'invoice';

export interface NumberSuggestion {
  /** The next number; null when there is none (see `reason`). */
  number: string | null;
  /** The pattern of the rule (`A####`, `GRN/26-27/####`), null for free text. */
  hint: string | null;
  scheme: string;
  /** An invoice's prefix (migration 175, WH-139): goes in front of the digits in `number`. '' when none or on an older backend. */
  prefix: string;
  /** `TYPE_IT`: the rule is free text. `SERIES_FULL`: no number is left. */
  reason: 'TYPE_IT' | 'SERIES_FULL' | null;
}

/** What the rule says about the number box, besides the number itself: its pattern, and why no number was offered. */
export interface NumberOffer {
  hint: string | null;
  reason: NumberSuggestion['reason'];
}

export type NumberingScheme = 'letters' | 'year' | 'sequence' | 'free';

export interface NumberingRule {
  document_type: DocumentType;
  scheme: NumberingScheme;
  prefix: string;
  width: number;
  start: number;
  first_letter: string | null;
  per_letter: number | null;
  check: boolean;
  fy_reset: boolean;
  hint: string | null;
  existing_documents: number;
  not_following: number;
  updated_at: string | null;
  updated_by: string | null;
}

/** The fields of a rule that `set_document_numbering` takes; a field that does not belong to the scheme is left out. */
export interface NumberingRuleInput {
  scheme: NumberingScheme;
  prefix?: string;
  width?: number;
  start?: number;
  first_letter?: string;
  per_letter?: number;
  check?: boolean;
}

export interface SetNumberingResult {
  changed: boolean;
  document_type: DocumentType;
  existing_documents: number;
  not_following: number;
  next_number: string | null;
  hint: string | null;
  reason: NumberSuggestion['reason'];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

function unchanged(generation: number): void {
  if (generation !== getSessionGeneration()) throw new AppError('SESSION_CHANGED', t('errors.auth.sessionChanged'));
}

/**
 * The error a failed number request throws, in the app's words. A failure to reach the server (no connection, no answer)
 * keeps its class as an AppError code, so a form can tell it from a refusal by the server (WH-454); a refusal is a plain Error.
 */
function numberFailure(error: { message?: unknown }, type: DocumentType): Error {
  const message = serverText(error.message, t(NEXT_FAILED[type]));
  // Classified here on the raw error. A statement timeout (57014) is the server answering, so it stays a plain Error.
  if (isNetworkError(error)) return new AppError('NETWORK', message);
  if (isTimeoutError(error) && !isStatementTimeout(error)) return new AppError('TIMEOUT', message);
  return new Error(message);
}

/**
 * Awaits a call that can throw (the client, the request) and classifies a thrown connection failure like a returned one (WH-454).
 * An error that already has an app code (SESSION_CHANGED, NETWORK, an auth error) or is no connection failure is rethrown as it was.
 */
async function guarded<T>(work: PromiseLike<T>, type: DocumentType): Promise<T> {
  try {
    return await work;
  } catch (thrown) {
    if (getAppErrorCode(thrown) !== undefined || !(thrown instanceof Error)) throw thrown;
    const classified = numberFailure(thrown, type);
    throw classified instanceof AppError ? classified : thrown;
  }
}

/**
 * The next number of a document type. `date` (YYYY-MM-DD) matters only under a financial-year rule. Throws when the
 * call fails (the screen then says the number could not be loaded); a type without a number is a normal answer.
 */
export async function suggestDocumentNumber(type: DocumentType, date?: string): Promise<NumberSuggestion> {
  const generation = getSessionGeneration();
  const client = await guarded(getAuthenticatedClient(), type);
  const { data, error } = await guarded(
    client.rpc('suggest_document_number', {
      p_document_type: type,
      ...(date ? { p_date: date } : {}),
    }),
    type
  );
  unchanged(generation);
  if (error) {
    handleGlobalAuthError(error);
    throw numberFailure(error, type);
  }
  // The server read the request and refused the switch of the invoice scheme mid-year; the text is the app's own.
  if (refusalOf(data)?.reason === REFUSAL.NUMBERING_SWITCH_MID_YEAR) throw new Error(t('numbering.edit.switchMidYear'));
  if (!isRecord(data) || data.success === false) throw new Error(t(NEXT_FAILED[type]));
  const reason = data.reason === 'TYPE_IT' || data.reason === 'SERIES_FULL' ? data.reason : null;
  return {
    number: textOrNull(data.number),
    hint: textOrNull(data.hint),
    scheme: typeof data.scheme === 'string' ? data.scheme : '',
    prefix: typeof data.prefix === 'string' ? data.prefix : '',
    reason,
  };
}

/** The text for a number that could not be read, per document type (the texts the forms always had). */
const NEXT_FAILED: Record<DocumentType, TranslationKey> = {
  grn: 'grn.form.nextNumberFailed',
  dispatch: 'dispatch.service.nextNumberFailed',
  invoice: 'invoice.service.nextNumberFailed',
};

const OLD_RPC: Record<'grn' | 'dispatch', string> = { grn: 'get_next_grn_number', dispatch: 'get_next_dispatch_number' };

/** The day of a form's date as YYYY-MM-DD (the form keeps a plain day or a timestamp); undefined when it holds none. */
const dayOf = (date: string | null | undefined): string | undefined => /^\d{4}-\d{2}-\d{2}/.exec(date ?? '')?.[0];

/**
 * The next GRN or dispatch number as text, or '' when the rule offers none (free text, a full series) or an older
 * backend answered with nothing. Never a number the app made up: an empty box is typed by the person.
 * `date` is the form's date: under a financial-year rule the number belongs to the year of that date.
 */
export async function nextDocumentNumber(
  type: 'grn' | 'dispatch',
  date?: string | null,
  onOffer?: (offer: NumberOffer) => void
): Promise<string> {
  if (backendHasFeature('documentNumbering')) {
    const suggestion = await suggestDocumentNumber(type, dayOf(date));
    onOffer?.({ hint: suggestion.hint, reason: suggestion.reason });
    return suggestion.number ?? '';
  }
  const generation = getSessionGeneration();
  const client = await guarded(getAuthenticatedClient(), type);
  const { data, error } = await guarded(client.rpc(OLD_RPC[type]), type);
  unchanged(generation);
  if (error) {
    handleGlobalAuthError(error);
    throw numberFailure(error, type);
  }
  return typeof data === 'string' ? data : '';
}

/**
 * The number a form should hold after its date moved to another financial year: only under a financial-year rule (the
 * number then belonged to the year before), and only on a backend that has the rule. null: leave the number as it is.
 * Throws like `nextDocumentNumber`.
 */
export async function numberForNewDate(
  type: 'grn' | 'dispatch',
  date: string | null | undefined,
  onOffer?: (offer: NumberOffer) => void
): Promise<string | null> {
  if (!backendHasFeature('documentNumbering')) return null;
  const suggestion = await suggestDocumentNumber(type, dayOf(date));
  onOffer?.({ hint: suggestion.hint, reason: suggestion.reason });
  return suggestion.scheme === 'year' ? suggestion.number ?? '' : null;
}

const asRule = (row: unknown): NumberingRule | null => {
  if (!isRecord(row)) return null;
  const type = row.document_type;
  const scheme = row.scheme;
  if (type !== 'grn' && type !== 'dispatch' && type !== 'invoice') return null;
  if (scheme !== 'letters' && scheme !== 'year' && scheme !== 'sequence' && scheme !== 'free') return null;
  const whole = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
  return {
    document_type: type,
    scheme,
    prefix: typeof row.prefix === 'string' ? row.prefix : '',
    width: whole(row.width, 4),
    start: whole(row.start, 1),
    first_letter: textOrNull(row.first_letter),
    per_letter: typeof row.per_letter === 'number' ? row.per_letter : null,
    // A rule without the flag is checked, as the backend's own default.
    check: row.check !== false,
    fy_reset: row.fy_reset === true,
    hint: textOrNull(row.hint),
    existing_documents: whole(row.existing_documents, 0),
    not_following: whole(row.not_following, 0),
    updated_at: textOrNull(row.updated_at),
    updated_by: textOrNull(row.updated_by),
  };
};

/** The three rules in the order GRN, dispatch, invoice. */
export async function getDocumentNumbering(): Promise<NumberingRule[]> {
  // The phone copy answers when it can (WH-348); a copy with no such row, or a role the server refuses, asks the server.
  const copy = await readVia({ stage: 'all', format: COPY_FORMAT_V3 }, q => readDocumentNumbering(q));
  const copied = copy?.value && isRecord(copy.value) && Array.isArray(copy.value.rules)
    ? copy.value.rules.map(asRule).filter((rule): rule is NumberingRule => rule !== null)
    : [];
  if (copied.length > 0) return copied;
  const generation = getSessionGeneration();
  const client = await getAuthenticatedClient();
  const { data, error } = await client.rpc('get_document_numbering');
  unchanged(generation);
  if (error) {
    handleGlobalAuthError(error);
    // The app's own words, never the server's sentence.
    throw new Error(transportText(error) ?? t('numbering.screen.loadFailed'));
  }
  const rules = isRecord(data) && Array.isArray(data.rules) ? data.rules.map(asRule).filter((rule): rule is NumberingRule => rule !== null) : [];
  if (rules.length === 0) throw new Error(t('numbering.screen.loadFailed'));
  return rules;
}

/** Changes the rule of one document type. A refusal (SQLSTATE 22023, "Administrator required") is thrown in the app's own words. */
export async function setDocumentNumbering(type: DocumentType, rule: NumberingRuleInput): Promise<SetNumberingResult> {
  const generation = getSessionGeneration();
  const client = await getAuthenticatedClient();
  const answered = await client.rpc('set_document_numbering', { p_document_type: type, p_rule: rule });
  const { data, status } = answered;
  // An empty HTTP 200 is no answer of the server's.
  const error = answered.error ?? emptyAnswerAsError(answered);
  unchanged(generation);
  if (error) {
    // Sent and not answered (a dropped connection, a timeout, a gateway's 5xx, an empty or unreadable 200): the server may
    // hold the new rule. Nothing is worded as a failure; the screen offers to read what the server holds.
    if (isLostAnswer(withHttpStatus(error, status)) || (typeof status === 'number' && status >= 500)) {
      throw new NumberingUnconfirmedError(t('numbering.edit.unconfirmed'));
    }
    handleGlobalAuthError(error);
    // 22023: the server read the request and refused the values; the fallback must not blame the connection, which worked.
    // The text is always the app's own, in the app's language.
    const refused = errorCodeOf(error) === '22023';
    throw new Error(transportText(error, { write: true, form: true }) ?? t(refused ? 'numbering.edit.refused' : 'numbering.edit.saveFailed'));
  }
  // The server read the request and refused a change of the invoice scheme or prefix mid-year; nothing changed. The sheet
  // shows the app's own text and stays open.
  const midYear = refusalOf(data)?.reason;
  if (midYear === REFUSAL.NUMBERING_PREFIX_MID_YEAR) throw new Error(t('numbering.edit.prefixLockedMidYear'));
  if (midYear === REFUSAL.NUMBERING_SWITCH_MID_YEAR) throw new Error(t('numbering.edit.switchMidYear'));
  if (!isRecord(data) || data.success === false) throw new Error(t('numbering.edit.saveFailed'));
  const whole = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  return {
    changed: data.changed === true,
    document_type: type,
    existing_documents: whole(data.existing_documents),
    not_following: whole(data.not_following),
    next_number: textOrNull(data.next_number),
    hint: textOrNull(data.hint),
    reason: data.reason === 'TYPE_IT' || data.reason === 'SERIES_FULL' ? data.reason : null,
  };
}
