import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { OrderEffect } from '@/services/orderEffects';

/** How long the form must stay as it is before the server is asked (WH-750): not once for each lot or digit. */
const PREVIEW_WAIT_MS = 500;

/**
 * The order effects of the save a Review step is about to make. They are read half a second after `enabled` became true
 * or `key` (a text that changes with the form) last changed; `refresh` reads them at once and answers them, so the
 * question before a save shows what the server says now. It takes the place of a read that still waits. An answer that
 * arrives after a newer read is dropped.
 */
export function useOrderEffectsPreview(enabled: boolean, key: string, fetcher: () => Promise<OrderEffect[] | null>) {
  const [effects, setEffects] = useState<OrderEffect[] | null>(null);
  const fetcherRef = useRef(fetcher);
  useLayoutEffect(() => {
    fetcherRef.current = fetcher;
  });
  const latest = useRef(0);
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Turned off, or the form changed while off: what was read before is dropped. A `refresh` while off keeps its answer.
  const [seen, setSeen] = useState({ enabled, key });
  if (seen.enabled !== enabled || seen.key !== key) {
    setSeen({ enabled, key });
    if (!enabled) setEffects(null);
  }

  const refresh = useCallback(async (): Promise<OrderEffect[] | null> => {
    clearTimeout(waiting.current);
    const mine = ++latest.current;
    let result: OrderEffect[] | null = null;
    try {
      result = await fetcherRef.current();
    } catch {
      // A preview is a courtesy: whatever goes wrong, the question is asked as it always was.
    }
    if (mine === latest.current) setEffects(result);
    return result;
  }, []);

  useEffect(() => {
    if (!enabled) {
      latest.current += 1;
      return;
    }
    let started: number | undefined;
    const timer = setTimeout(() => {
      void refresh();
      started = latest.current;
    }, PREVIEW_WAIT_MS);
    waiting.current = timer;
    return () => {
      clearTimeout(timer);
      // This read was for the form as it was: its answer is dropped. The read of a Save (a newer one) keeps its answer.
      if (started !== undefined && started === latest.current) latest.current += 1;
    };
  }, [enabled, key, refresh]);

  return { effects, refresh };
}
