import { needsConnectionLabel } from '@/features/phone-copy/useNeedsConnection';

/**
 * The screen-reader label of an Overview action that waits for the server: "Share PDF, needs a connection", or with the
 * page's own reason when it is not the connection ("Delete GRN, available once this is sent", WH-161).
 */
export function waitingActionLabel(label: string, note?: string): string {
  if (!note) return needsConnectionLabel(label);
  return `${label}, ${note.charAt(0).toLowerCase()}${note.slice(1)}`;
}
