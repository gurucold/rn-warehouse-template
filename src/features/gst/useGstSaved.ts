/**
 * Whether an administrator has saved the facility's GST details (WH-151): the Home strip "Add your GST details. New bills
 * can't be made until then." shows until then (WH-205: until the server says bills are allowed: details saved,
 * with a GSTIN). Read from the server (`get_gst_details`) each time the screen comes into focus, for administrators on a backend with migration 173 only; nothing else asks. A failed read shows no strip.
 *
 * The strip never moves a screen that is already drawn (WH-497): until the first answer the state is `pending` and the
 * screen waits with what is below the strip (at most GST_STRIP_WAIT_MS, then it is drawn without the strip). A later
 * answer is shown when the screen is next left; only the one after the GST details screen saved applies at once.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { backendHasFeature } from '@/config/backendFeatures';
import { canOpenScreen } from '@/config/roles';
import { waitForSyncAfterWrite } from '@/features/phone-copy/syncEngine';
import { useAppSelector } from '@/store/hooks';
import { getGstDetails } from '@/services/gstService';

/** The longest a screen waits for the first answer before it is drawn without the strip. */
export const GST_STRIP_WAIT_MS = 3000;

export type GstStripState = 'pending' | 'shown' | 'none';

const listeners = new Set<() => void>();

/** The GST details screen saved: the strip asks again. */
export function invalidateGstSaved(): void {
  for (const listener of [...listeners]) listener();
}

const stateOf = (notSaved: boolean): GstStripState => (notSaved ? 'shown' : 'none');

/** `shown` only when the server answered that bills can't be made yet. `active` false asks nothing. */
export function useGstStripState(active = true): GstStripState {
  const role = useAppSelector((state) => state.auth.userProfile?.role);
  const enabled = active && canOpenScreen(role, 'gstDetails') && backendHasFeature('gstDocuments');
  const [state, setState] = useState<GstStripState>(() => (enabled ? 'pending' : 'none'));
  const [tick, setTick] = useState(0);
  const focusedRef = useRef(false);
  // The newest answer, for the moment the screen is left.
  const latestRef = useRef<boolean | null>(null);
  // The GST details screen saved: the next answer is the user's own change.
  const applyNextRef = useRef(false);

  useEffect(() => {
    const listener = () => {
      applyNextRef.current = true;
      setTick((n) => n + 1);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const [focusTick, setFocusTick] = useState(0);
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      setFocusTick((n) => n + 1);
      return () => {
        focusedRef.current = false;
        const latest = latestRef.current;
        if (latest !== null) setState(stateOf(latest));
      };
    }, []),
  );

  useEffect(() => {
    if (!enabled) return undefined;
    let current = true;
    const receive = (notSaved: boolean) => {
      if (!current) return;
      latestRef.current = notSaved;
      const applyNow = applyNextRef.current || !focusedRef.current;
      applyNextRef.current = false;
      setState((shownNow) => (applyNow || shownNow === 'pending' ? stateOf(notSaved) : shownNow));
    };
    // Just after the GST details screen saved, the phone copy still holds the old row: let the sync bring the new one.
    const ready = applyNextRef.current ? waitForSyncAfterWrite() : Promise.resolve();
    ready
      .then(getGstDetails)
      .then((details) => {
        receive(backendHasFeature('billsNeedGst') && details.billsAllowed !== null ? !details.billsAllowed : !details.saved);
      })
      .catch(() => receive(false));
    return () => {
      current = false;
    };
  }, [enabled, tick, focusTick]);

  const waiting = enabled && state === 'pending';
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setState((shownNow) => (shownNow === 'pending' ? 'none' : shownNow)), GST_STRIP_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  return enabled ? state : 'none';
}
