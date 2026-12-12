/**
 * What the 2-hour record limit and unsent work stop (WH-301, updated WH-576): new recording at the 2-hour limit from
 * the last finished sync (or with no copy and no connection), and sign-out, leaving or switching the facility and removing
 * the account while anything is unsent. Reading and search are never asked. With the offline feature off the 2-hour limit
 * stops no work, but the account actions are still refused while anything is unsent.
 */
import { isWarehouseCopyRole } from '@/config/copyRoles';
import { hasCapability } from '@/config/facilityCapabilities';
import { isCopyOffline } from '@/features/phone-copy/syncEngine';
import { getSyncSnapshot } from '@/features/phone-copy/syncStore';
import { currentPersonRole } from './unsentRole';
import { getUnsentSummary, ownUnsentCount } from './unsentStore';

export type WorkGate = { ok: true } | { ok: false; count: number; unreadable: boolean };
export type AccountGate = { ok: true } | { ok: false; count: number | null };
export type RefusedAction = 'signOut' | 'leaveFacility' | 'removeFromPhone' | 'switchFacility' | 'deleteAccount';

/** May a new record, change or edit be started (or saved)? */
export function canStartWork(): WorkGate {
  if (!hasCapability('sync')) return { ok: true };
  const summary = getUnsentSummary();
  if (summary.unreadable) return { ok: false, count: 0, unreadable: true };
  if (summary.limitReached) return { ok: false, count: summary.count, unreadable: false };
  const sync = getSyncSnapshot();
  const copyReady = sync.phase === 'ready' && sync.feature !== 'off';
  if (
    isWarehouseCopyRole(currentPersonRole()) &&
    (sync.syncedTick ?? null) === null &&
    !copyReady &&
    isCopyOffline()
  ) {
    return { ok: false, count: summary.count, unreadable: false };
  }
  return { ok: true };
}

/** May the person sign out, leave or switch the facility, or remove the account? Unfinished forms never refuse (Product PQ1). */
export function accountActionAllowed(action?: RefusedAction): AccountGate {
  const summary = getUnsentSummary();
  if (summary.unreadable) {
    // With sync on, an unreadable file always refuses (WH-301). With sync off, deleting the account could destroy the file,
    // while sign-out/leaving/switching only refuse when waiting items were last known for this person (WH-396).
    if (hasCapability('sync')) return { ok: false, count: null };
    if (action === 'deleteAccount') return summary.fileExists === false ? { ok: true } : { ok: false, count: null };
    return summary.knownWaiting ? { ok: false, count: null } : { ok: true };
  }
  const count = ownUnsentCount();
  return count === 0 ? { ok: true } : { ok: false, count };
}
