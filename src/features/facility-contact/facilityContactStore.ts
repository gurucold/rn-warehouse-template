/**
 * Session-scoped read-only cache for the facility's admin contact (WH-595).
 * Cleared immediately on sign-out, session change, or facility switch so Facility A's
 * contact is never shown under Facility B.
 */
import {
  parseFacilityContact,
  type FacilityContact,
} from '@/config/facilityContact';
import {
  getActiveOperatorServer,
  onOperatorServerChange,
} from '@/config/operatorServer';
import {
  getSessionGeneration,
  onSessionChange,
} from '@/config/sessionLifecycle';
import { registerSessionScoped } from '@/config/sessionScopedRegistry';
import ConfigService from '@/services/configService';

let cached: FacilityContact | null = null;
let loadedScopeKey: string | null = null;
let inFlight: Promise<void> | null = null;
let inFlightScopeKey: string | null = null;
let inFlightId = 0;
let nextRequestId = 0;
const listeners = new Set<() => void>();

function activeScopeKey(): string {
  const gen =
    typeof getSessionGeneration === 'function' ? getSessionGeneration() : 0;
  const server =
    typeof getActiveOperatorServer === 'function'
      ? getActiveOperatorServer()
      : null;
  return `${gen}|${server?.origin ?? ''}|${server?.instanceId ?? ''}`;
}

function sameContact(
  a: FacilityContact | null,
  b: FacilityContact | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.name === b.name && a.phone === b.phone;
}

function notify(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      /* Subscribers never break store updates. */
    }
  }
}

export function getCachedFacilityContact(): FacilityContact | null {
  return cached;
}

export function subscribeFacilityContact(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setFacilityContactFromConfig(value: unknown): void {
  const next = parseFacilityContact(value) ?? null;
  loadedScopeKey = activeScopeKey();
  if (sameContact(cached, next)) return;
  cached = next;
  notify();
}

export function clearFacilityContact(): void {
  loadedScopeKey = null;
  inFlight = null;
  inFlightScopeKey = null;
  inFlightId = 0;
  if (cached === null) return;
  cached = null;
  notify();
}

export async function ensureFacilityContactLoaded(): Promise<void> {
  const scopeKey = activeScopeKey();
  if (loadedScopeKey === scopeKey) return;
  if (inFlight && inFlightScopeKey === scopeKey) return inFlight;

  const requestId = ++nextRequestId;
  const run = (async () => {
    try {
      if (typeof ConfigService?.getFullConfig !== 'function') return;
      const config = await ConfigService.getFullConfig();
      if (activeScopeKey() !== scopeKey) return;
      if (config) {
        loadedScopeKey = scopeKey;
        const next = parseFacilityContact(config.contact) ?? null;
        if (!sameContact(cached, next)) {
          cached = next;
          notify();
        }
      }
    } catch {
      /* Offline, older backend, or partial test mocks keep fallback text with zero errors. */
    } finally {
      if (inFlightId === requestId) {
        inFlight = null;
        inFlightScopeKey = null;
        inFlightId = 0;
      }
    }
  })();

  inFlight = run;
  inFlightScopeKey = scopeKey;
  inFlightId = requestId;
  return run;
}

if (typeof registerSessionScoped === 'function') {
  registerSessionScoped('facility-contact', clearFacilityContact, {
    onGenerationChange: true,
  });
}
if (typeof onSessionChange === 'function') {
  onSessionChange(clearFacilityContact);
}
if (typeof onOperatorServerChange === 'function') {
  onOperatorServerChange(clearFacilityContact);
}
if (typeof ConfigService?.onFullConfigChange === 'function') {
  ConfigService.onFullConfigChange(config => {
    if (!config) clearFacilityContact();
    else setFacilityContactFromConfig(config.contact);
  });
}
