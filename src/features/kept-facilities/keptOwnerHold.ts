/**
 * In-memory hold flags for the kept-facility owner check (WH-543, contract §5, §15.10).
 * Separated from `keptFacilities.ts` so `RouteGuard.tsx` never pulls SQLite or store modules at import time.
 */

let purging = false;
let ownerSettled = false;
let activeCount = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/** True while `settleKeptOwner` is running (including its synchronous start before the first await). */
export function isKeptPurging(): boolean {
  return purging;
}

/** False from app start until the first `settleKeptOwner` of this run has finished, then true. */
export function isKeptOwnerSettled(): boolean {
  return ownerSettled;
}

/** Notifies `listener` whenever `isKeptPurging()` or `isKeptOwnerSettled()` changes. Returns unsubscribe. */
export function subscribeKeptHold(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function beginKeptSettle(): void {
  activeCount += 1;
  if (!purging) {
    purging = true;
    notify();
  }
}

export function endKeptSettle(): void {
  activeCount = Math.max(0, activeCount - 1);
  if (activeCount > 0) return;
  const changed = purging || !ownerSettled;
  purging = false;
  ownerSettled = true;
  if (changed) notify();
}

/** Resets both hold flags to app-start state (tests only). */
export function resetKeptOwnerForTests(): void {
  activeCount = 0;
  const changed = purging || ownerSettled;
  purging = false;
  ownerSettled = false;
  if (changed) notify();
}
