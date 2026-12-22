/**
 * What the phone copy's status bar would say for the live state (WH-438): the row of Design 1.5, the bar's memory and
 * how far the copy has opened. No store of the app's own is read here, so the bar component stays free of it; whether
 * the bar is drawn at all is decided in useCopyBarShown.ts.
 */
import { useSyncExternalStore } from 'react';
import { usePhoneCopyStatus } from '@/hooks/usePhoneCopyStatus';
import { useIsOffline } from '@/hooks/useNetworkStatus';
import { useUnsentSummary } from '@/features/unsent/unsentStore';
import { useSendingUnsent } from '@/features/unsent/useUnsentOnlyBar';
import { getBarGate, subscribeBarGate } from './copyBarGate';
import { deriveStatusBar } from './statusBarState';

/** What the bar would say for the live state, whatever decides whether it is drawn. */
export function useCopyBarView() {
  const snapshot = usePhoneCopyStatus();
  const offline = useIsOffline();
  const unsent = useUnsentSummary();
  const sending = useSendingUnsent();
  const gate = useSyncExternalStore(subscribeBarGate, getBarGate, getBarGate);
  const asOf = snapshot.asOf ? Date.parse(snapshot.asOf) : NaN;
  const view = deriveStatusBar({
    phase: snapshot.phase,
    loading: snapshot.running !== null,
    offline,
    current: snapshot.current && !offline,
    lastRunFailed: snapshot.lastRunFailed,
    asOf: Number.isFinite(asOf) ? asOf : null,
    storageLow: snapshot.storageLow,
    unsent,
    running: snapshot.running !== null,
    sending,
  });
  const pending = snapshot.pending === true;
  const awaitingOpen = pending && snapshot.copyOpen !== true;
  const openFailed = pending && snapshot.openFailed === true;
  return { snapshot, view, gate, pending, awaitingOpen, openFailed, openShown: openFailed || (awaitingOpen && gate.openSlow) };
}
