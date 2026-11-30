import { getAppErrorCode } from '@/utils/appError';
import { isNetworkError, isStatementTimeout, isTimeoutError, isUpgradingAnswer } from '@/utils/serverText';

/** WH-456: how long Edit GRN waits for the server, for the whole opening of the form, before it opens from the phone copy. */
export const WEAK_CONNECTION_WAIT_MS = 8_000;

/**
 * True when a read got no answer from the server: no connection, a dropped request, a gateway that gave up, or the app's
 * own wait ran out. A server answer is not one: a statement timeout (57014, the server did answer and cancelled), the
 * upgrading 503 and "Session changed" are refusals of this request, not a weak connection.
 */
export function isConnectionFailure(error: unknown): boolean {
  if (isUpgradingAnswer(error) || getAppErrorCode(error) === 'SESSION_CHANGED') return false;
  return isNetworkError(error) || (isTimeoutError(error) && !isStatementTimeout(error));
}
