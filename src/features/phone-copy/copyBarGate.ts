/**
 * What the phone copy's status bar remembers between renders (WH-438, Design offline-capture.md 1.9): whether it is up,
 * whether its "Up to date" confirmation is running, whether a routine update has run 10 s, whether opening has taken 5 s,
 * and whether it is closing. Read by every screen that needs to know if the bar is there (useCopyBarShown) and written
 * only by the one driver in useCopyBarShown.ts, so the root and the bar agree on what is shown and on the inset.
 */
import { registerSessionScoped } from '@/config/sessionScopedRegistry';
import { frozenBarContentEqual, type FrozenBarContent } from './barContent';
import type { BarMode } from './statusBarState';

export type { FrozenBarContent };

export interface BarGate {
  visible: boolean;
  confirming: boolean;
  /** A routine update (row 2) has run 10 s. */
  slowUpdate: boolean;
  /** The copy has not been open for 5 s. */
  openSlow: boolean;
  /** The bar has just gone: it stays in place while its height animates away. */
  closing: boolean;
  /** What the bar was drawing before it went. */
  lastMode: BarMode;
  /** What the bar was showing before it went, frozen while it closes. */
  lastContent: FrozenBarContent | null;
}

const INITIAL: BarGate = {
  visible: false,
  confirming: false,
  slowUpdate: false,
  openSlow: false,
  closing: false,
  lastMode: 'none',
  lastContent: null,
};

const state = { gate: INITIAL, listeners: new Set<() => void>() };

export function subscribeBarGate(listener: () => void): () => void {
  state.listeners.add(listener);
  return () => {
    state.listeners.delete(listener);
  };
}

export const getBarGate = (): BarGate => state.gate;

function fieldEqual<K extends keyof BarGate>(key: K, current: BarGate[K], next: BarGate[K]): boolean {
  if (key === 'lastContent') {
    return frozenBarContentEqual(current as FrozenBarContent | null, next as FrozenBarContent | null);
  }
  return current === next;
}

/** Changes the gate; listeners hear only of a real change. */
export function updateBarGate(patch: Partial<BarGate>): void {
  const keys = Object.keys(patch) as (keyof BarGate)[];
  if (
    keys.every(key => {
      const next = patch[key];
      return next === undefined ? state.gate[key] === undefined : fieldEqual(key, state.gate[key], next);
    })
  ) {
    return;
  }
  state.gate = { ...state.gate, ...patch };
  for (const listener of [...state.listeners]) listener();
}

export function resetBarGate(): void {
  updateBarGate(INITIAL);
}

registerSessionScoped('copy-bar-gate', resetBarGate);
