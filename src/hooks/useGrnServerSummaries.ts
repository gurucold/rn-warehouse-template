/**
 * useGrnServerSummaries - the invoices and dispatches summaries GRN details shows (WH-477).
 *
 * Details the server answered carry them. Details read from the phone copy do not know them (WH-381): with a connection they
 * are asked of the server once for each read of the details, so a page read again (back from an invoice or a dispatch, after
 * a sync, on reconnecting) asks again. Each read of the copy gives a new invoices summary object, and a photo's link filling
 * in later keeps it: that object stands for the read. Until the answer comes the server's last answer for the same GRN stays,
 * as the page kept its figures before the copy existed; with none, they are being read. Offline, or with no answer, they are
 * unknown.
 *
 * An answer counts only for the read that asked for it: one that comes back after another read, another GRN, going offline
 * or leaving the page is dropped.
 *
 * A pull to refresh (WH-490) asks for the summaries itself and hands the answer in with the new read, so the page changes
 * once: that read is not asked about again.
 */
import { useEffect, useRef, useState } from 'react';
import { useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { getGRNServerSummaries, serverSummariesOf, type GrnServerSummaries } from '@/services/grn-server-summaries';
import type { RpcGrnDetails } from '@/types/rpc-canonical.types';

export type GrnSummariesRead =
  | { state: 'known'; summaries: GrnServerSummaries }
  | { state: 'reading' }
  | { state: 'unknown' };

export interface GrnSummariesAnswer {
  /** The copy's invoices summary of the read that asked. */
  read: object;
  grnId: string;
  summaries: GrnServerSummaries | null;
}

export function useGrnServerSummaries(grn: RpcGrnDetails | undefined, answered: GrnSummariesAnswer | null = null): GrnSummariesRead {
  const offline = useNeedsConnection();
  const [settled, setSettled] = useState<GrnSummariesAnswer | null>(null);
  const [adopted, setAdopted] = useState<GrnSummariesAnswer | null>(null);
  // State adjusted during render: an answer handed in is the settled one from this render on.
  if (answered !== adopted) {
    setAdopted(answered);
    if (answered) setSettled(answered);
  }
  const used = useRef<GrnSummariesAnswer | null>(null);
  const fromServer = grn ? serverSummariesOf(grn) : null;
  const grnId = grn?.id ?? null;
  const read: object | null = grn && fromServer === null && !offline ? grn.invoices_summary : null;

  useEffect(() => {
    if (read === null || grnId === null) return undefined;
    // The read a pull already asked about; the same read coming back later (after being offline) is asked again.
    if (answered?.read === read && used.current !== answered) {
      used.current = answered;
      return undefined;
    }
    let current = true;
    void getGRNServerSummaries(grnId).then(summaries => {
      if (current) setSettled({ read, grnId, summaries });
    });
    return () => {
      current = false;
    };
  }, [read, grnId, answered]);

  if (fromServer) return { state: 'known', summaries: fromServer };
  if (read === null) return { state: 'unknown' };
  if (settled?.read === read && settled.grnId === grnId) return settled.summaries ? { state: 'known', summaries: settled.summaries } : { state: 'unknown' };
  if (settled?.grnId === grnId && settled.summaries) return { state: 'known', summaries: settled.summaries };
  return { state: 'reading' };
}
