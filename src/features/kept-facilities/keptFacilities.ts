/**
 * Kept-facility lifecycle coordination (WH-543, contract §2–§6, §9, §10).
 * Slice 5 implements `reconcileKept` and re-exports `eraseKeptFacility` / `eraseAllKept`.
 */
import { clearOperatorServer, loadOperatorServer } from '@/config/operatorServer';
import { facilitySlotId } from './facilitySlot';
import { eraseAllKept, eraseKeptFacility } from './keptErase';
import { loadKept, updateKept } from './keptIndex';
import { deleteParkedValues, hasLiveToken, hasParkedToken } from './keptPark';

export { eraseAllKept, eraseKeptFacility };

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
        // Live wins: clear any stray `.<fid>` keys left by a failed switch rollback (§15.5).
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

    // entry.state === 'parked'
    if (isSelectedWithLive) {
      // Crash between index 'parked' and live clear: live wins, discard parked keys and mark open.
      await deleteParkedValues(entry.fid);
      await setEntryState(entry.fid, 'open');
      continue;
    }

    if (entry.fid === selectedFid && !live) {
      // Crash between live clear and clearing selected server: drop selection so user lands on My facilities.
      const parked = await hasParkedToken(entry.fid);
      if (parked === true) {
        await clearOperatorServer();
      }
    }
  }
}
