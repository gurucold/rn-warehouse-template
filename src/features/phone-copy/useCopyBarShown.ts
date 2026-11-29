/**
 * Whether the phone copy's status bar is drawn, and so what top inset the screens below it get (WH-438, Design
 * offline-capture.md 1.9; before it WH-306, 9.1). The bar is quiet when all is well: it shows only for what the person
 * should know (offline, a failed or slow update, a first load, an unsent or held entry, the critical states), says
 * "Up to date" for 4 s after a change for the better, and then goes. A customer account's bar is drawn only before its
 * first load is done.
 *
 * The decision is made here and nowhere else: `useCopyBarShown` is what the root reads for the screens' inset and for
 * mounting the bar; `useCopyBarDisplay` is what the bar reads for what to draw. `useCopyBarGate` is the one driver
 * (called once, by the root) that runs the timers: opening for 5 s, a routine update for 10 s, the confirmation for 4 s
 * and the closing animation. The state lives in copyBarGate.ts, so every reader agrees.
 */
import { useEffect, useRef } from 'react';
import { useIsOffline } from '@/hooks/useNetworkStatus';
import { useCopyFeatureOn } from '@/hooks/usePhoneCopyStatus';
import { useUnsentSummary } from '@/features/unsent/unsentStore';
import { useAppSelector } from '@/store/hooks';
import { motion } from '@/theme/tokens';
import { resolveBarContent } from './barContent';
import { resetBarGate, updateBarGate, type BarGate } from './copyBarGate';
import { deriveBarMode, deriveBarNeed, deriveOpeningBar, type BarMode, type BarNeed, type StatusBarView } from './statusBarState';
import { useCopyBarView } from './useCopyBarView';

/** How long the bar stays empty while the copy is not open (it then says it is still opening). */
const OPENING_QUIET_MS = 5_000;
/** A routine update shows nothing unless it runs this long. */
const SLOW_UPDATE_MS = 10_000;
/** "Up to date" stays this long after a change for the better. */
const CONFIRM_MS = 4_000;
/** A little more than the closing animation. */
const CLOSE_MS = motion.standard + 20;

export interface CopyBarModel {
  on: boolean;
  /** The row of Design 1.5 for the live state. */
  view: StatusBarView;
  need: BarNeed;
  mode: BarMode;
  gate: BarGate;
  /** The copy is not open yet, with nothing usable on the phone. */
  pending: boolean;
  /** While pending: the copy has not been opened. */
  awaitingOpen: boolean;
  /** While pending: an attempt to open it failed. */
  openFailed: boolean;
  /** A run is trying again after an open failure. */
  openRetrying: boolean;
}

export function useCopyBarModel(): CopyBarModel {
  const on = useCopyFeatureOn();
  const customer = useAppSelector(state => state.auth.userProfile?.role === 'customer');
  const { snapshot, view, gate, pending, awaitingOpen, openFailed, openShown } = useCopyBarView();
  const need = deriveBarNeed({ customer, pending, openShown, phase: snapshot.phase, view, slowUpdate: gate.slowUpdate });
  const mode = on ? deriveBarMode(need, gate) : 'none';
  return { on, view, need, mode, gate, pending, awaitingOpen, openFailed, openRetrying: snapshot.openRetrying === true };
}

/** The bar is in the layout: drawn, or still closing. The screens below get a zero top inset exactly then. */
export function useCopyBarShown(): boolean {
  const { on, mode, gate } = useCopyBarModel();
  return on && (mode !== 'none' || gate.closing || gate.visible);
}

/** What the bar draws: `mode`, or while it closes what it drew (`closing`). */
export function useCopyBarDisplay(): { mode: BarMode; closing: boolean } {
  const { on, mode, gate } = useCopyBarModel();
  const closing = on && mode === 'none' && (gate.closing || gate.visible);
  return { mode: closing ? gate.lastMode : mode, closing };
}

/** The driver: call it once, from the root. Timers are cleared when it unmounts. */
export function useCopyBarGate(): void {
  const { on, view, need, mode, gate, pending, awaitingOpen, openFailed, openRetrying } = useCopyBarModel();
  const offline = useIsOffline();
  const unsent = useUnsentSummary();
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previousMode = useRef<BarMode>('none');

  const opening =
    openFailed || (awaitingOpen && gate.openSlow)
      ? deriveOpeningBar({ failed: openFailed, retrying: openRetrying })
      : null;
  const activeContent =
    on && mode !== 'none'
      ? resolveBarContent({ mode, unsentOnly: false, view, opening, unsent, offline, sending: false })
      : null;

  // Opening for 5 s: until then nothing is drawn.
  const openingQuiet = on && awaitingOpen;
  useEffect(() => {
    if (!openingQuiet) return undefined;
    const timer = setTimeout(() => updateBarGate({ openSlow: true }), OPENING_QUIET_MS);
    return () => {
      clearTimeout(timer);
      updateBarGate({ openSlow: false });
    };
  }, [openingQuiet]);

  // A routine update runs 10 s before it is drawn.
  const updating = on && !pending && view.row === 2;
  useEffect(() => {
    if (!updating) return undefined;
    const timer = setTimeout(() => updateBarGate({ slowUpdate: true }), SLOW_UPDATE_MS);
    return () => {
      clearTimeout(timer);
      updateBarGate({ slowUpdate: false });
    };
  }, [updating]);

  useEffect(() => {
    if (!on) {
      if (confirmTimer.current !== null) {
        clearTimeout(confirmTimer.current);
        confirmTimer.current = null;
      }
      if (closeTimer.current !== null) {
        clearTimeout(closeTimer.current);
        closeTimer.current = null;
      }
      updateBarGate({ confirming: false, visible: false, closing: false, lastMode: 'none', lastContent: null });
      previousMode.current = 'none';
      return;
    }

    const patch: Partial<BarGate> = {};

    // "Up to date" for 4 s once a shown bar has nothing left to say; any other state ends the wait.
    if (need !== 'quiet') {
      if (confirmTimer.current !== null) {
        clearTimeout(confirmTimer.current);
        confirmTimer.current = null;
      }
      if (gate.confirming) patch.confirming = false;
    } else if (mode === 'full' && !gate.confirming) {
      patch.confirming = true;
      confirmTimer.current = setTimeout(() => {
        confirmTimer.current = null;
        updateBarGate({ confirming: false, visible: false, closing: true });
      }, CONFIRM_MS);
    }

    if (activeContent !== null) {
      patch.visible = true;
      patch.lastMode = mode;
      patch.lastContent = activeContent;
      if (gate.closing) {
        if (closeTimer.current !== null) clearTimeout(closeTimer.current);
        closeTimer.current = null;
        patch.closing = false;
      }
    } else {
      if (gate.visible) patch.visible = false;
      // The bar goes: it stays in the layout while it closes, then the screens get their inset back.
      if (previousMode.current !== 'none') {
        patch.closing = true;
        patch.lastMode = previousMode.current;
        if (closeTimer.current !== null) clearTimeout(closeTimer.current);
        closeTimer.current = setTimeout(() => {
          closeTimer.current = null;
          updateBarGate({ closing: false });
        }, CLOSE_MS);
      }
    }

    if (Object.keys(patch).length > 0) updateBarGate(patch);
    previousMode.current = mode;
  }, [on, need, mode, gate.confirming, gate.visible, gate.closing, activeContent]);

  useEffect(
    () => () => {
      if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
      if (closeTimer.current !== null) clearTimeout(closeTimer.current);
      resetBarGate();
    },
    []
  );
}
