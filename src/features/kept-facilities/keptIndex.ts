/**
 * The index of kept facilities (WH-543), AsyncStorage `kept_facilities_v1`; no secret in it.
 * `loadKept` and writer updates fill a cache that `isKept` and `legacyFid` answer from, and `subscribeKept` listeners
 * run when the parked set changes. An index that cannot be read is "unreadable": nothing is opened or erased for it,
 * and loading or updating never rewrites it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { OperatorServer } from '@/config/operatorServer';

export const KEPT_INDEX_KEY = 'kept_facilities_v1'; // gitleaks:allow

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

let legacy: string | null = null;
let parked = new Set<string>();
const listeners = new Set<() => void>();

function applyCache(index: KeptIndex | null): void {
  legacy = index?.entries.find((entry) => entry.legacyFiles === true)?.fid ?? null;
  const next = index
    ? new Set(index.entries.filter((entry) => entry.state === 'parked').map((entry) => entry.server.origin))
    : new Set<string>();
  const same = next.size === parked.size && [...next].every((origin) => parked.has(origin));
  if (same) return;
  parked = next;
  for (const listener of [...listeners]) listener();
}

async function readRaw(): Promise<KeptIndex | 'unreadable'> {
  let text: string | null;
  try {
    text = await AsyncStorage.getItem(KEPT_INDEX_KEY);
  } catch {
    applyCache(null);
    return 'unreadable';
  }
  const index = text === null ? { owner: null, entries: [] } : parse(text);
  if (!index) {
    applyCache(null);
    return 'unreadable';
  }
  applyCache(index);
  return index;
}

// One change at a time: a read-modify-write of the index must not interleave with another.
let writeQueue: Promise<unknown> = Promise.resolve();
function serializeWrite<T>(operation: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(operation, operation);
  writeQueue = result.catch(() => undefined);
  return result;
}

/** The index as stored; `{ owner: null, entries: [] }` when none was ever written; 'unreadable' when it cannot be read. */
export function loadKept(): Promise<KeptIndex | 'unreadable'> {
  return readRaw();
}

/**
 * Runs `transform` on the latest index through the single writer queue. Does nothing when the index is unreadable or
 * `transform` returns `null`. Propagates storage write errors so callers (such as parking) can treat a failed write
 * as a failed switch.
 */
export function updateKept(transform: (current: KeptIndex) => KeptIndex | null): Promise<KeptIndex | 'unreadable'> {
  return serializeWrite(async () => {
    const current = await readRaw();
    if (current === 'unreadable') return 'unreadable';
    const next = transform(current);
    if (!next) return current;
    await AsyncStorage.setItem(KEPT_INDEX_KEY, JSON.stringify(next));
    applyCache(next);
    return next;
  });
}

/** Removes the `legacyFiles` flag from `fid`'s entry without removing the entry. Never throws. */
export async function clearLegacyFiles(fid: string): Promise<void> {
  try {
    await updateKept((current) => {
      if (!current.entries.some((entry) => entry.fid === fid && entry.legacyFiles === true)) return null;
      return {
        ...current,
        entries: current.entries.map((entry) => {
          if (entry.fid !== fid || entry.legacyFiles !== true) return entry;
          const nextEntry: KeptEntry = { ...entry };
          delete nextEntry.legacyFiles;
          return nextEntry;
        }),
      };
    });
  } catch {
    // Clearing the legacy marker must not break copy cleanup; the next load or reload ignores the absent files.
  }
}

/** Sets `owner` to `null` when no kept facilities remain (used after association sign-out / account deletion). */
export async function clearKeptOwner(): Promise<void> {
  try {
    await updateKept((current) => {
      if (current.owner === null) return null;
      return { ...current, owner: null };
    });
  } catch {
    // Clearing owner on sign-out is best-effort; if entries were already removed, next sign-in sees none.
  }
}

/** The fid of the entry using the single-slot layout, as of the last load or write; null before the first load or when unreadable. */
export function legacyFid(): string | null {
  return legacy;
}

/** Snapshot of parked facility origins as of the last load or write; stable while the set is unchanged. */
export function getKeptOrigins(): ReadonlySet<string> {
  return parked;
}

/** True only for a parked facility, as of the last `loadKept`; false before the first one. */
export function isKept(origin: string): boolean {
  return parked.has(origin);
}

/** Runs the listener when the set of parked facilities changes after a load or write. Returns the unsubscribe. */
export function subscribeKept(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
