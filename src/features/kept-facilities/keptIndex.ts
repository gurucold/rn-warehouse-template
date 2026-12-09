/**
 * The index of kept facilities (WH-543), AsyncStorage `kept_facilities_v1`; no secret in it. Slice 1 only reads it:
 * `loadKept` fills a cache that `isKept` answers from, and `subscribeKept` listeners run when that cache changes.
 * An index that cannot be read is "unreadable": nothing is opened or erased for it, and loading never rewrites it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { OperatorServer } from '@/config/operatorServer';

export const KEPT_INDEX_KEY = 'kept_facilities_v1';

export type KeptState = 'open' | 'parked' | 'erasing';

export interface KeptEntry {
  /** The facility's slot id (facilitySlot.ts). */
  fid: string;
  /** The facility's record, kept because a return with no connection cannot ask the facility for it. */
  server: OperatorServer;
  state: KeptState;
  /** This facility still uses the files of the single-slot layout. */
  legacyFiles?: true;
  lastOpenedAt: number;
  checkedAt: number | null;
}

export interface KeptIndex {
  owner: string | null;
  entries: KeptEntry[];
}

const STATES: readonly unknown[] = ['open', 'parked', 'erasing'];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function toEntry(value: unknown): KeptEntry | null {
  if (!isRecord(value) || typeof value.fid !== 'string' || !STATES.includes(value.state)) return null;
  const server = value.server;
  if (!isRecord(server) || typeof server.origin !== 'string' || typeof server.instanceId !== 'string') return null;
  if (typeof value.lastOpenedAt !== 'number') return null;
  if (value.checkedAt !== null && typeof value.checkedAt !== 'number') return null;
  return { ...value, server } as unknown as KeptEntry;
}

function parse(text: string): KeptIndex | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value) || !Array.isArray(value.entries)) return null;
  if (value.owner !== null && typeof value.owner !== 'string') return null;
  const entries: KeptEntry[] = [];
  for (const raw of value.entries) {
    const entry = toEntry(raw);
    if (!entry) return null;
    entries.push(entry);
  }
  return { owner: value.owner, entries };
}

let parked = new Set<string>();
const listeners = new Set<() => void>();

function setParked(next: Set<string>): void {
  const same = next.size === parked.size && [...next].every((origin) => parked.has(origin));
  parked = next;
  if (same) return;
  for (const listener of [...listeners]) listener();
}

/** The index as stored; `{ owner: null, entries: [] }` when none was ever written; 'unreadable' when it cannot be read. */
export async function loadKept(): Promise<KeptIndex | 'unreadable'> {
  let text: string | null;
  try {
    text = await AsyncStorage.getItem(KEPT_INDEX_KEY);
  } catch {
    setParked(new Set());
    return 'unreadable';
  }
  const index = text === null ? { owner: null, entries: [] } : parse(text);
  if (!index) {
    setParked(new Set());
    return 'unreadable';
  }
  setParked(new Set(index.entries.filter((entry) => entry.state === 'parked').map((entry) => entry.server.origin)));
  return index;
}

/** True only for a parked facility, as of the last `loadKept`; false before the first one. */
export function isKept(origin: string): boolean {
  return parked.has(origin);
}

/** Runs the listener when the set of parked facilities changes after a load. Returns the unsubscribe. */
export function subscribeKept(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
