/**
 * A deleted account keeps its profile row for the history, with a placeholder that starts 'DEL' where the mobile number
 * was. The server's `delete_user_account` writes 'DEL' and twelve hex characters of the profile id, but rows written
 * otherwise hold other lengths, and a real number has no letters, so the prefix alone is the sign. A document's
 * `supervisor_details` carries no `deleted_at`, so this is the signal, from the server and from an administrator's phone
 * copy alike. Where the viewer is not sent the mobile number, it cannot be told from the answer.
 */
const DELETED_ACCOUNT_PREFIX = 'DEL';

export const isDeletedAccountMobile = (mobile: string | null | undefined): boolean => mobile?.trim().startsWith(DELETED_ACCOUNT_PREFIX) ?? false;
