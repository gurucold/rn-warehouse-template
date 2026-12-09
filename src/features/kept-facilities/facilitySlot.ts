/**
 * The slot id of a facility (WH-543): the first 16 hex characters of the digest of its address and instance id.
 * It names a facility's files and keys, so two facilities never share one and a replaced facility (same address, new
 * instance id) gets its own.
 */
import { digestOf } from '@/utils/tokenDigest';

export function facilitySlotId(server: { origin: string; instanceId: string }): string {
  return digestOf(`${server.origin}|${server.instanceId}`).slice(0, 16);
}
