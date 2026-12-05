/**
 * A deleted account keeps its profile row for the history. A newer server says so on a document's `supervisor_details`
 * (`is_deleted`), to every role. An older server and an administrator's phone copy do not: there the sign is the
 * placeholder that starts 'DEL' where the mobile number was. The server's `delete_user_account` writes 'DEL' and twelve
 * hex characters of the profile id, but rows written otherwise hold other lengths, and a real number has no letters, so
 * the prefix alone is enough. Where such an answer carries no mobile number, a deleted account cannot be told from it.
 */
import { t as tr } from '@/i18n';

const DELETED_ACCOUNT_PREFIX = 'DEL';

interface DocumentParticipant {
  name: string;
  mobile?: string | null;
  is_deleted?: boolean;
}

const isDeletedAccount = ({ is_deleted, mobile }: DocumentParticipant): boolean =>
  is_deleted === true || (mobile?.trim().startsWith(DELETED_ACCOUNT_PREFIX) ?? false);

/** How a document's participant is shown: a deleted account is named as deleted, with no number and so no Call button. */
export const shownParticipant = (person: DocumentParticipant): { name: string; phone: string | null | undefined } =>
  isDeletedAccount(person) ? { name: tr('common.deletedUser'), phone: undefined } : { name: person.name, phone: person.mobile };
