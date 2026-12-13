/**
 * Pure 2-hour record limit rule (WH-576, contract section 1): recording stops 2 hours on the work clock after the last
 * finished sync (`syncedTick`). No clock and no store are read here.
 */
import { RECORD_LIMIT_MS } from './workClock';

export type RecordLimit =
  | { state: 'none' }
  | { state: 'open'; recordBy: number }
  | { state: 'reached' };

export interface RecordLimitInput {
  syncedTick: number | null;
  copyReady: boolean;
  workNow: number;
  wallNow: number;
}

/** Evaluates the record limit from the last synced tick, whether the copy is ready, and both clocks. */
export function recordLimit({ syncedTick, copyReady, workNow, wallNow }: RecordLimitInput): RecordLimit {
  if (syncedTick === null) {
    return copyReady ? { state: 'reached' } : { state: 'none' };
  }
  const elapsed = workNow - syncedTick;
  if (elapsed < 0 || elapsed >= RECORD_LIMIT_MS) {
    return { state: 'reached' };
  }
  return { state: 'open', recordBy: wallNow + (RECORD_LIMIT_MS - elapsed) };
}
