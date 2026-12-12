/**
 * The slot id of a facility (WH-543): the first 16 hex characters of the digest of its address and instance id.
 * It names a facility's files and keys, so two facilities never share one and a replaced facility (same address, new
 * instance id) gets its own.
 */
import { digestOf } from '@/utils/tokenDigest';

export function facilitySlotId(server: { origin: string; instanceId: string }): string {
  return digestOf(`${server.origin}|${server.instanceId}`).slice(0, 16);
}

/**
 * The facility slot id of a session cache scope (`JSON.stringify([origin, instanceId, subject])`), or null when the
 * scope does not parse.
 */
export function fidOfScope(scope: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(scope);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length < 2) return null;
  const origin: unknown = parsed[0];
  const instanceId: unknown = parsed[1];
  if (typeof origin !== 'string' || typeof instanceId !== 'string' || !origin || !instanceId) return null;
  return facilitySlotId({ origin, instanceId });
}
