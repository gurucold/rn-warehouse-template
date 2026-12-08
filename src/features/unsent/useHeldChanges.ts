import { useSyncExternalStore } from 'react';
import { currentHeldChanges, type HeldChanges } from './heldChanges';
import { subscribeUnsent } from './unsentStore';

/** The person's held changes (WH-567), drawn again when the unsent file or the copy's held rows change (the store tells both). */
export function useHeldChanges(): HeldChanges {
  return useSyncExternalStore(subscribeUnsent, currentHeldChanges, currentHeldChanges);
}
