/**
 * What the phone copy's status bar remembers between renders (WH-438, Design offline-capture.md 1.9): whether it is up,
 * whether its "Up to date" confirmation is running, whether a routine update has run 10 s, whether opening has taken 5 s,
 * and whether it is closing. Read by every screen that needs to know if the bar is there (useCopyBarShown) and written
 * only by the one driver in useCopyBarShown.ts, so the root and the bar agree on what is shown and on the inset.
 */
import { registerSessionScoped } from '@/config/sessionScopedRegistry';
import type { BarMode } from './statusBarState';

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
}

const INITIAL: BarGate = { visible: false, confirming: false, slowUpdate: false, openSlow: false, closing: false, lastMode: 'none' };

const state = { gate: INITIAL, listeners: new Set<() => void>() };

export function subscribeBarGate(listener: () => void): () => void {
  state.listeners.add(listener);
  return () => {
    state.listeners.delete(listener);
  };
}

export const getBarGate = (): BarGate => state.gate;

/** Changes the gate; listeners hear only of a real change. */
export function updateBarGate(patch: Partial<BarGate>): void {
  const keys = Object.keys(patch) as (keyof BarGate)[];
  if (keys.every(key => state.gate[key] === patch[key])) return;
  state.gate = { ...state.gate, ...patch };
  for (const listener of [...state.listeners]) listener();
}

export function resetBarGate(): void {
  updateBarGate(INITIAL);
}

registerSessionScoped('copy-bar-gate', resetBarGate);
