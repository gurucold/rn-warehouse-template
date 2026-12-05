/**
 * Whether the person has swiped a read-only line table sideways since the app was started (WH-487). The swipe hint is
 * then not drawn again, also after leaving the tab or the invoice. Kept in memory only, never stored.
 */
import { useSyncExternalStore } from 'react';

let swiped = false;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const hasSwiped = () => swiped;

export function markLineTableSwiped(): void {
  if (swiped) return;
  swiped = true;
  listeners.forEach((listener) => listener());
}

export const useLineTableSwiped = (): boolean => useSyncExternalStore(subscribe, hasSwiped);
