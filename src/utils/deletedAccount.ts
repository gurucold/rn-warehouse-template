/**
 * A deleted account keeps its profile row for the history. The server's `delete_user_account` writes 'DEL' and twelve
 * hex characters of the profile id where the mobile number was, and the server's own backfill recognises a deleted
 * account by it (migration 113). A document's `supervisor_details` carries no `deleted_at`, so this is the signal, from
 * the server and from an administrator's phone copy alike. Where the viewer is not sent the mobile number, it cannot be
 * told from the answer.
 */
const DELETED_ACCOUNT_MOBILE = /^DEL[0-9a-f]{12}$/;

export const isDeletedAccountMobile = (mobile: string | null | undefined): boolean => DELETED_ACCOUNT_MOBILE.test(mobile?.trim() ?? '');
