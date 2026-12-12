/**
 * Kept-facility lifecycle coordination (WH-543, contract §2–§6, §9, §10, §15.10, §15.11).
 */
import type * as keptEraseModule from './keptErase';
import type * as storeModule from '@/store';
import type * as operatorSwitchModule from '@/store/operatorSwitch';
import { CLOCK_SET_BACK_TOLERANCE_MS } from '@/config/offlineLimit';
import { clearOperatorServer, getActiveOperatorServer, loadOperatorServer } from '@/config/operatorServer';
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
import { deleteParkedValues, hasLiveToken, hasParkedToken } from './keptPark';

/** Kept facility records expire after 30 days unopened (contract §6, WH-576 Product P5). */
export const KEPT_RECORDS_LIMIT_MS = 30 * 24 * 60 * 60 * 1000;

export { isKeptOwnerSettled, isKeptPurging, resetKeptOwnerForTests, subscribeKeptHold };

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
export async function sweepKept(now: number = Date.now()): Promise<void> {
  try {
    const index = await loadKept();
    if (index === 'unreadable') return;

    for (const entry of index.entries) {
      if (entry.state === 'erasing') {
        await eraseKeptFacility(entry.fid, { revoke: false });
        continue;
      }
      if (entry.state !== 'parked') continue;
      const expired =
        now - entry.lastOpenedAt > KEPT_RECORDS_LIMIT_MS ||
        now < entry.lastOpenedAt - CLOCK_SET_BACK_TOLERANCE_MS;
      if (expired) {
        await eraseKeptFacility(entry.fid, { revoke: true });
      }
    }
  } catch {
    // Sweep runs at start and focus; a storage hiccup leaves entries untouched for the next run.
  }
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
