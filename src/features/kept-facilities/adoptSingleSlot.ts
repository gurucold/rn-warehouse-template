/**
 * Upgrade adoption for an install that already has a single-slot copy (`phone-copy.db`, `secure_phone_copy_key`,
 * `phone-copy-photos/` directly) from before WH-543. Called at every start before session restore (contract §9, §15.2).
 * Never throws; safe to repeat.
 */
import { moveOfflineStartV1 } from '@/config/offlineStart';
import type { OperatorServer } from '@/config/operatorServer';
import { loadLegacyCopyKey, type CopyKey } from '@/features/phone-copy/copyKey';
import { eraseLegacyCopy } from '@/features/phone-copy/copyDb';
import { facilitySlotId, fidOfScope } from './facilitySlot';
import { loadKept, updateKept } from './keptIndex';

export async function adoptSingleSlot(selected: OperatorServer | null): Promise<void> {
  await moveOfflineStartV1();
  try {
    const index = await loadKept();
    if (index === 'unreadable') return;

    let legacyKey: CopyKey | null;
    try {
      legacyKey = await loadLegacyCopyKey();
    } catch {
      return;
    }

    if (index.entries.some((entry) => entry.legacyFiles === true)) return;

    if (selected && legacyKey) {
      const selectedFid = facilitySlotId(selected);
      if (fidOfScope(legacyKey.scope) === selectedFid && !index.entries.some((entry) => entry.fid === selectedFid)) {
        await updateKept((current) => {
          if (current.entries.some((entry) => entry.legacyFiles === true || entry.fid === selectedFid)) return null;
          return {
            ...current,
            entries: [
              ...current.entries,
              {
                fid: selectedFid,
                server: selected,
                state: 'open',
                legacyFiles: true,
                lastOpenedAt: Date.now(),
                checkedAt: null,
              },
            ],
          };
        });
        return;
      }
    }

    await eraseLegacyCopy();
  } catch {
    // Adoption must never block app start; a failed index write leaves the files intact for the next start.
  }
}
