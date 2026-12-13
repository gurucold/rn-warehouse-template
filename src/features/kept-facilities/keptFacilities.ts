/**
 * Kept-facility lifecycle coordination (WH-543, contract §2–§7, §9, §10, §15.4–§15.11).
 */
import type * as keptEraseModule from './keptErase';
import type * as storeModule from '@/store';
import type * as operatorSwitchModule from '@/store/operatorSwitch';
import type * as authSliceModule from '@/store/slices/authSlice';
import type * as configServiceModule from '@/services/configService';
import type * as queryClientModule from '@/lib/queryClient';
import type * as supabaseConfigModule from '@/config/supabaseConfig';
import type * as offlineStartModule from '@/config/offlineStart';
import type * as lanKeyModule from '@/config/lanKey';
import { getFacilityRelease } from '@/config/backendFeatures';
import { getCentralState, setCentralState } from '@/config/centralState';
import { getKnownCapabilitiesOf } from '@/config/facilityCapabilities';
import { CLOCK_SET_BACK_TOLERANCE_MS } from '@/config/offlineLimit';
import { clearOperatorServer, getActiveOperatorServer, loadOperatorServer, saveOperatorServer, type OperatorServer } from '@/config/operatorServer';
import { facilitySlotId } from './facilitySlot';
import { loadKept, updateKept } from './keptIndex';
import {
  beginKeptSettle,
  endKeptSettle,
  isKeptOwnerSettled,
  isKeptPurging,
  resetKeptOwnerForTests,
  subscribeKeptHold,
} from './keptOwnerHold';
import { deleteParkedValues, hasLiveToken, hasParkedToken, parkSignInValues, restoreSignInValues } from './keptPark';

/** Kept facility records expire after 30 days unopened (contract §6, WH-576 Product P5). */
export const KEPT_RECORDS_LIMIT_MS = 30 * 24 * 60 * 60 * 1000;

export { isKeptOwnerSettled, isKeptPurging, resetKeptOwnerForTests, subscribeKeptHold };

// Shared queue between `openKeptFacility` and `checkKeptFacilities` so neither races the other (contract §7).
let keptActionQueue: Promise<unknown> = Promise.resolve();
export function runInKeptQueue<T>(task: () => Promise<T>): Promise<T> {
  const next = keptActionQueue.then(task, task);
  keptActionQueue = next.catch(() => undefined);
  return next;
}

/* eslint-disable @typescript-eslint/no-require-imports -- lazy require keeps centralSession/RouteGuard tests free of SQLite/store native edges */
/** Erases one kept facility and returns true when nothing of it remains on the phone. */
export function eraseKeptFacility(fid: string, options: { revoke: boolean }): Promise<boolean> {
  const { eraseKeptFacility: run } = require('./keptErase') as typeof keptEraseModule;
  return run(fid, options);
}

/** Erases every kept facility on the phone. Returns true when every entry is gone. */
export function eraseAllKept(options: { revoke: boolean }): Promise<boolean> {
  const { eraseAllKept: run } = require('./keptErase') as typeof keptEraseModule;
  return run(options);
}
/* eslint-enable @typescript-eslint/no-require-imports */

function isExpiredEntry(lastOpenedAt: number, now: number): boolean {
  return now - lastOpenedAt > KEPT_RECORDS_LIMIT_MS || now < lastOpenedAt - CLOCK_SET_BACK_TOLERANCE_MS;
}

async function setEntryState(fid: string, state: 'open' | 'parked'): Promise<void> {
  await updateKept((current) => ({
    ...current,
    entries: current.entries.map((entry) => (entry.fid === fid ? { ...entry, state } : entry)),
  }));
}

/**
 * Reconciles the kept-facility index against the live sign-in and parked `.<fid>` keys at app start (contract §9, §15.5).
 * Safe to repeat; does nothing when the index or secure storage cannot be read.
 */
export async function reconcileKept(): Promise<void> {
  const index = await loadKept();
  if (index === 'unreadable') return;

  const live = await hasLiveToken();
  if (live === 'unreadable') return;

  const selected = await loadOperatorServer();
  const selectedFid = selected ? facilitySlotId(selected) : null;

  for (const entry of index.entries) {
    if (entry.state === 'erasing') {
      await eraseKeptFacility(entry.fid, { revoke: false });
      continue;
    }

    const isSelectedWithLive = entry.fid === selectedFid && live;

    if (entry.state === 'open') {
      if (isSelectedWithLive) {
        await deleteParkedValues(entry.fid);
        continue;
      }
      const parked = await hasParkedToken(entry.fid);
      if (parked === 'unreadable') continue;
      if (parked) {
        await setEntryState(entry.fid, 'parked');
        if (entry.fid === selectedFid) await clearOperatorServer();
      } else {
        await eraseKeptFacility(entry.fid, { revoke: false });
      }
      continue;
    }

    if (isSelectedWithLive) {
      await deleteParkedValues(entry.fid);
      await setEntryState(entry.fid, 'open');
      continue;
    }

    if (entry.fid === selectedFid && !live) {
      const parked = await hasParkedToken(entry.fid);
      if (parked === true) {
        await clearOperatorServer();
      }
    }
  }
}

/**
 * Removes parked entries that have not been opened for more than 30 days (or whose clock was set back past tolerance),
 * and retries any entry left in state `erasing`. Open entries are never swept (contract §6, §15.11). Never throws.
 */
export function sweepKept(now: number = Date.now()): Promise<void> {
  return runInKeptQueue(async () => {
    try {
      const index = await loadKept();
      if (index === 'unreadable') return;

      for (const entry of index.entries) {
        if (entry.state === 'erasing') {
          await eraseKeptFacility(entry.fid, { revoke: false });
          continue;
        }
        if (entry.state !== 'parked') continue;
        if (isExpiredEntry(entry.lastOpenedAt, now)) {
          await eraseKeptFacility(entry.fid, { revoke: true });
        }
      }
    } catch {
      // Sweep runs at start and focus; a storage hiccup leaves entries untouched for the next run.
    }
  });
}

let settleQueue: Promise<void> = Promise.resolve();

/**
 * Ensures any kept records on the phone belong to `centralUserId` (contract §5, §15.10). When a different person
 * owns them, leaves any selected facility and erases all kept records (with revocation) before updating `owner`.
 * Sets `isKeptPurging()` synchronously before the first await and updates `isKeptOwnerSettled()` on completion.
 */
export function settleKeptOwner(centralUserId: string): Promise<void> {
  beginKeptSettle();
  const run = settleQueue.then(async () => {
    try {
      const index = await loadKept();
      if (index === 'unreadable') return;
      if (index.owner === null || index.owner === centralUserId) return;

      let leftSelected = true;
      const active = getActiveOperatorServer() ?? (await loadOperatorServer());
      if (active) {
        /* eslint-disable @typescript-eslint/no-require-imports -- lazy require avoids loading Redux store until another owner actually purges */
        const { store } = require('@/store') as typeof storeModule;
        const { leaveFacility } = require('@/store/operatorSwitch') as typeof operatorSwitchModule;
        /* eslint-enable @typescript-eslint/no-require-imports */
        leftSelected = (await leaveFacility(store.dispatch)) === 'left';
      }

      const erasedAll = await eraseAllKept({ revoke: true });
      if (leftSelected && erasedAll) {
        await updateKept((current) => ({ ...current, owner: centralUserId }));
      }
    } catch {
      // A failed purge leaves the old owner and `erasing` entries in place so the next start retries.
    } finally {
      endKeptSettle();
    }
  });
  settleQueue = run.catch(() => undefined);
  return run;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches Dispatch in operatorSwitch.ts
type Dispatch = (action: any) => any;

async function leaveWithoutKeeping(
  dispatch: Dispatch,
  options?: { localOnly?: boolean }
): Promise<'left' | 'busy' | 'cleanupFailed'> {
  /* eslint-disable @typescript-eslint/no-require-imports -- lazy require keeps keptFacilities lightweight for centralSession tests */
  const { leaveFacility } = require('@/store/operatorSwitch') as typeof operatorSwitchModule;
  /* eslint-enable @typescript-eslint/no-require-imports */
  const outcome = options?.localOnly
    ? await leaveFacility(dispatch, { localOnly: true })
    : await leaveFacility(dispatch);
  return outcome === 'failed' ? 'cleanupFailed' : outcome;
}

/**
 * Switches away from the open facility while keeping its copy, photos, settings and session on the phone
 * (contract §2, §15.4, §15.5, §15.7). Falls back to `leaveFacility` when the facility has no kept copy.
 */
export async function switchKeepingFacility(
  dispatch: Dispatch,
  options?: { localOnly?: boolean }
): Promise<'left' | 'busy' | 'failed' | 'cleanupFailed'> {
  /* eslint-disable @typescript-eslint/no-require-imports -- lazy require keeps keptFacilities lightweight for centralSession tests */
  const { queryClient } = require('@/lib/queryClient') as typeof queryClientModule;
  const { beginOperatorSwitch, endOperatorSwitch, getPendingEnrollmentToken, resetSupabaseClient } = require('@/config/supabaseConfig') as typeof supabaseConfigModule;
  const { opensOffline, readOfflineStart } = require('@/config/offlineStart') as typeof offlineStartModule;
  const { store } = require('@/store') as typeof storeModule;
  const { logout } = require('@/store/slices/authSlice') as typeof authSliceModule;
  const ConfigService = (require('@/services/configService') as typeof configServiceModule).default;
  /* eslint-enable @typescript-eslint/no-require-imports */

  if (queryClient.isMutating() > 0) return 'busy';
  if (!beginOperatorSwitch()) return 'busy';

  let result: 'left' | 'failed' | 'fallback' = 'fallback';
  try {
    const server = getActiveOperatorServer() ?? (await loadOperatorServer());
    if (server) {
      const knownSync = getKnownCapabilitiesOf(server)?.sync;
      const syncOn = knownSync ?? (await readOfflineStart(server))?.capabilities.sync === true;
      const role = store.getState().auth.userProfile?.role;
      const roleHasCopy = role === undefined || opensOffline(role, getFacilityRelease().schemaHead);
      const pending = await getPendingEnrollmentToken();
      if (syncOn && roleHasCopy && !pending) {
        const fid = facilitySlotId(server);
        const centralUserId = getCentralState().user?.id ?? null;

        // Step 1: ensure index entry exists as 'open'.
        let step1Ok = false;
        try {
          const step1 = await updateKept((current) => {
            const owner = current.owner ?? centralUserId;
            const existing = current.entries.find((entry) => entry.fid === fid);
            const nextEntry = {
              fid,
              server,
              state: 'open' as const,
              ...(existing?.legacyFiles ? { legacyFiles: true as const } : {}),
              lastOpenedAt: existing?.lastOpenedAt ?? Date.now(),
              checkedAt: existing?.checkedAt ?? null,
            };
            return {
              owner,
              entries: existing
                ? current.entries.map((entry) => (entry.fid === fid ? nextEntry : entry))
                : [...current.entries, nextEntry],
            };
          });
          step1Ok = step1 !== 'unreadable';
        } catch {
          step1Ok = false;
        }
        if (!step1Ok) {
          result = 'failed';
        } else {
          // Step 2: park the seven live sign-in values (refresh token last).
          const parkOutcome = await parkSignInValues(fid);
          if (parkOutcome === 'incomplete') {
            result = 'fallback';
          } else if (parkOutcome === 'failed') {
            result = 'failed';
          } else {
            // Step 3 (commit point): mark entry 'parked' with current time.
            const now = Date.now();
            let committed = false;
            try {
              const step3 = await updateKept((current) => ({
                owner: current.owner ?? centralUserId,
                entries: current.entries.map((entry) =>
                  entry.fid === fid ? { ...entry, server, state: 'parked', lastOpenedAt: now } : entry
                ),
              }));
              committed = step3 !== 'unreadable';
            } catch {
              committed = false;
            }
            if (!committed) {
              await deleteParkedValues(fid);
              result = 'failed';
            } else {
              // Steps 4 & 5 (post-commit): clear live session keeping the facility's copy and settings; always answer 'left'.
              try {
                setCentralState({ autoOpenSpent: true, facilitySmsOrigin: null, pendingLink: null });
                const ending = dispatch(logout({ localOnly: true, keepFacility: true })) as { unwrap: () => Promise<unknown> };
                await ending.unwrap().catch(() => undefined);
                await ConfigService.clearCache();
                resetSupabaseClient?.();
                await clearOperatorServer();
              } catch {
                // Committed as parked; `reconcileKept` settles any incomplete teardown on next start.
              }
              result = 'left';
            }
          }
        }
      }
    }
  } finally {
    endOperatorSwitch();
  }

  if (result === 'fallback') return leaveWithoutKeeping(dispatch, options);
  return result;
}

/**
 * Prepares a kept facility to open from its kept copy and parked sign-in (contract §3, §15.8).
 * Returns `'opened'` when ready for the root's normal start, `'busy'` when held, or `null` when not kept.
 */
export function openKeptFacility(origin: string): Promise<'opened' | 'busy' | null> {
  return runInKeptQueue(async () => {
    /* eslint-disable @typescript-eslint/no-require-imports -- lazy require keeps keptFacilities lightweight for centralSession tests */
    const {
      beginOperatorSwitch,
      clearPendingEnrollment,
      endOperatorSwitch,
      invalidateStoredTokenCache,
      resetSupabaseClient,
    } = require('@/config/supabaseConfig') as typeof supabaseConfigModule;
    const { invalidateLanKeyCache } = require('@/config/lanKey') as typeof lanKeyModule;
    /* eslint-enable @typescript-eslint/no-require-imports */

    if (isKeptPurging()) return 'busy';
    if (!beginOperatorSwitch()) return 'busy';

    let notifyServer: OperatorServer | null = null;
    try {
      const index = await loadKept();
      if (index !== 'unreadable') {
        const entry = index.entries.find((item) => item.server.origin === origin);
        if (entry?.state === 'parked') {
          const centralUserId = getCentralState().user?.id ?? null;
          const now = Date.now();
          if (centralUserId === null || index.owner !== centralUserId || isExpiredEntry(entry.lastOpenedAt, now)) {
            await eraseKeptFacility(entry.fid, { revoke: true });
          } else {
            setCentralState({ facilitySmsOrigin: null, pendingLink: null });
            await clearPendingEnrollment?.().catch(() => undefined);
            resetSupabaseClient?.();
            if (await restoreSignInValues(entry.fid)) {
              invalidateStoredTokenCache();
              invalidateLanKeyCache();
              await saveOperatorServer(entry.server, false);
              await updateKept((current) => ({
                ...current,
                entries: current.entries.map((item) =>
                  item.fid === entry.fid ? { ...item, state: 'open', lastOpenedAt: now } : item
                ),
              }));
              await deleteParkedValues(entry.fid);
              notifyServer = entry.server;
            }
          }
        }
      }
    } finally {
      endOperatorSwitch();
    }

    if (!notifyServer) return null;
    await saveOperatorServer(notifyServer);
    return 'opened';
  });
}
