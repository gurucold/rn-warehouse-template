/**
 * Looking for the facility's server on the phone's own Wi-Fi when its saved warehouse network address stopped
 * answering (WH-700, spec steps 9, 10 and 12): the router may have given the server another address while the internet
 * was down, so the server could not tell the phone.
 *
 * When: only while the public address does not answer (a local-only facility has none), the saved address does not
 * answer as this warehouse, the phone is on Wi-Fi with a private address, it holds the session's warehouse network key,
 * and the app is in front. Leaving any of those ends a search under way (a new network or facility, the public address
 * or the LAN path working again, the app going to the background).
 *
 * How:
 *  - only the other hosts of the phone's own /24 inside its subnet, on the saved address's port, nearest to the old host
 *    number first (`searchAddresses`, lanAddress.ts);
 *  - first a bare `GET hello` to each, `SEARCH_BATCH_SIZE` at a time, `SEARCH_HELLO_TIMEOUT_MS` each, carrying nothing
 *    of ours (`askBareHello`, lanTransport.ts: no cookie, an empty User-Agent, no Sentry headers);
 *  - only to an address that answered as a warehouse network listener do the challenge and the key id go, with the key
 *    proof of WH-133 (`proveFoundLan`); any other answer is ignored and not remembered;
 *  - the address is saved only after that proof (`recordFoundLanAddress`), and the transport then switches to it.
 *
 * Bounded: when nothing is found the next automatic search waits `SEARCH_BACKOFF_FIRST_MS`, doubling up to
 * `SEARCH_BACKOFF_MAX_MS`; a new network or facility starts the wait again from nothing. "Check now" in Help
 * (lanCheck.ts) runs the same search without the wait, on the LAN path too. A found address counts as a check of it
 * (`subscribeLanFound`). No address is logged anywhere.
 */
import { AppState, type AppStateStatus } from 'react-native';
import { lanHostOctets, lanPortOf, parseIPv4, searchAddresses } from './lanAddress';
import { loadLanKey } from './lanKey';
import {
  askBareHello,
  getConnectionPath,
  getLanContext,
  getNetworkSnapshot,
  getSearchEpoch,
  hasLanKey,
  notePublicUnreachable,
  probeLan,
  probePublic,
  proveFoundLan,
  subscribeLanSearchWanted,
  type LanContext,
} from './lanTransport';
import { recordFoundLanAddress } from './operatorServer';

/** How many bare questions are out at the same time. */
export const SEARCH_BATCH_SIZE = 24;
/** The wait before the next automatic search after one found nothing; doubled each time up to `SEARCH_BACKOFF_MAX_MS`. */
export const SEARCH_BACKOFF_FIRST_MS = 30 * 1000;
export const SEARCH_BACKOFF_MAX_MS = 5 * 60 * 1000;

/**
 * `not-wanted`: a condition of the search does not hold (nothing was asked of the phone's Wi-Fi). `nothing`: every
 * address was asked and none proved to be this warehouse's server. `cancelled`: a condition stopped holding on the way.
 */
export type LanSearchOutcome = { found: string } | { found: null; why: 'not-wanted' | 'nothing' | 'cancelled' };

interface SearchState {
  running: Promise<LanSearchOutcome> | null;
  backoffMs: number;
  nextAt: number;
  /** The search epoch the wait belongs to: a new network or facility starts the wait again. */
  backoffEpoch: number;
  /** The last automatic search found nothing or was cut short: the outage may still be on. */
  pending: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const state: SearchState = { running: null, backoffMs: 0, nextAt: 0, backoffEpoch: -1, pending: false, timer: undefined };

interface Plan {
  ctx: LanContext;
  addresses: string[];
}

/**
 * What to ask, or null when a condition of the search does not hold. `manual` ("Check now") searches on the LAN path too:
 * the saved address has just failed to answer there, so the server may have moved (design section 12, ruling 2).
 */
function plan(manual: boolean): Plan | null {
  const ctx = getLanContext();
  if (!ctx?.lan || AppState.currentState !== 'active' || !hasLanKey()) return null;
  if (!manual && !ctx.localOnly && getConnectionPath() === 'lan') return null;
  const network = getNetworkSnapshot();
  if (network?.connected !== true || network.type !== 'wifi') return null;
  const phone = parseIPv4(network.ipAddress);
  const port = lanPortOf(ctx.lan);
  const saved = lanHostOctets(ctx.lan);
  if (!phone || port === null) return null;
  const sameBlock = saved !== null && saved[0] === phone[0] && saved[1] === phone[1] && saved[2] === phone[2];
  const addresses = searchAddresses(network.ipAddress, network.subnet, port, sameBlock && saved ? saved[3] : null);
  return addresses.length > 0 ? { ctx, addresses } : null;
}

const NOT_WANTED: LanSearchOutcome = { found: null, why: 'not-wanted' };
const CANCELLED: LanSearchOutcome = { found: null, why: 'cancelled' };

async function search(savedFailed: boolean, manual: boolean): Promise<LanSearchOutcome> {
  await loadLanKey();
  const first = plan(manual);
  if (!first) return NOT_WANTED;
  const { ctx } = first;
  const epoch = getSearchEpoch();
  const wanted = () => getSearchEpoch() === epoch && getLanContext() === ctx && AppState.currentState === 'active' && hasLanKey();
  // The public address must still be down (a local-only facility has none) ...
  if (!ctx.localOnly && (await probePublic())) return NOT_WANTED;
  if (!wanted()) return CANCELLED;
  // ... and the saved address must still fail to answer as this warehouse.
  if (!savedFailed) {
    const saved = await probeLan();
    if (!wanted()) return CANCELLED;
    if (saved.ok) {
      if (!ctx.localOnly) notePublicUnreachable();
      return NOT_WANTED;
    }
    if (saved.reason !== 'unreachable' && saved.reason !== 'wrong-server') return NOT_WANTED;
  }
  // The network may have been told again meanwhile: ask the addresses of the network the phone is on now.
  const now = plan(manual);
  if (now?.ctx !== ctx) return CANCELLED;
  const controller = new AbortController();
  const appState = AppState.addEventListener('change', next => {
    if (next !== 'active') controller.abort();
  });
  try {
    for (let start = 0; start < now.addresses.length; start += SEARCH_BATCH_SIZE) {
      if (!wanted()) return CANCELLED;
      const batch = now.addresses.slice(start, start + SEARCH_BATCH_SIZE);
      const answered = await Promise.all(batch.map(address => askBareHello(address, controller.signal)));
      for (let index = 0; index < batch.length; index += 1) {
        if (!answered[index]) continue;
        if (!wanted()) return CANCELLED;
        const proof = await proveFoundLan(batch[index]);
        if (!proof.ok || !wanted()) continue;
        if (!(await recordFoundLanAddress(ctx.canonical, ctx.instanceId, batch[index]))) return CANCELLED;
        // The proof is a check of the new address (design section 12, ruling 1): Help shows it as the last check.
        for (const listener of [...foundListeners]) listener({ canonical: ctx.canonical, address: batch[index], ms: proof.ms });
        // The transport now holds the new address on the public path: it asks it again and switches (a local-only
        // facility is on it already).
        if (!ctx.localOnly) notePublicUnreachable();
        return { found: batch[index] };
      }
    }
    return wanted() ? { found: null, why: 'nothing' } : CANCELLED;
  } finally {
    controller.abort();
    appState.remove();
  }
}

/** An address the search proved and saved: the facility, the address and how long its `hello` took. */
export interface LanFound {
  canonical: string;
  address: string;
  ms: number;
}

const foundListeners = new Set<(found: LanFound) => void>();

/** Told each time the search proves and saves an address (src/config/lanCheck.ts keeps it as the last check). */
export function subscribeLanFound(listener: (found: LanFound) => void): () => void {
  foundListeners.add(listener);
  return () => {
    foundListeners.delete(listener);
  };
}

/**
 * Searches now, sharing a search already under way. `savedFailed`: the caller has just found the saved address not
 * answering as this warehouse, so it is not asked again. `manual`: "Check now", which searches on the LAN path too.
 */
export function searchLanNow(savedFailed: boolean, manual = false): Promise<LanSearchOutcome> {
  if (state.running) return state.running;
  const run = search(savedFailed, manual)
    .catch((): LanSearchOutcome => CANCELLED)
    .finally(() => {
      if (state.running === run) state.running = null;
    });
  state.running = run;
  return run;
}

function stopTimer(): void {
  if (state.timer) clearTimeout(state.timer);
  state.timer = undefined;
}

function scheduleRetry(): void {
  stopTimer();
  state.timer = setTimeout(() => {
    state.timer = undefined;
    void runAutomatic(false);
  }, Math.max(0, state.nextAt - Date.now()));
  (state.timer as { unref?: () => void }).unref?.();
}

async function runAutomatic(savedFailed: boolean): Promise<void> {
  const outcome = await searchLanNow(savedFailed);
  if (outcome.found !== null || outcome.why === 'not-wanted') {
    // Found, or no longer in an outage on this Wi-Fi: the next outage starts without a wait.
    state.pending = false;
    state.backoffMs = 0;
    state.nextAt = 0;
    stopTimer();
    return;
  }
  state.pending = true;
  if (outcome.why === 'cancelled') return; // a new network, the background: the next failure or return asks again
  state.backoffMs = state.backoffMs === 0 ? SEARCH_BACKOFF_FIRST_MS : Math.min(state.backoffMs * 2, SEARCH_BACKOFF_MAX_MS);
  state.nextAt = Date.now() + state.backoffMs;
  state.backoffEpoch = getSearchEpoch();
  // Still in front: try again after the wait. In the background nothing runs; the return to the front asks.
  if (AppState.currentState === 'active') scheduleRetry();
}

function onSearchWanted(): void {
  if (state.backoffEpoch !== getSearchEpoch()) {
    state.backoffMs = 0;
    state.nextAt = 0;
  }
  if (state.running || Date.now() < state.nextAt) return;
  stopTimer();
  void runAutomatic(true);
}

let running: (() => void) | undefined;

/**
 * The app went to the background or came back (told by lanCheck.ts's own listener): nothing waits in the background, and
 * a search cut short or still waiting is taken up again in front.
 */
export function noteLanSearchAppState(next: AppStateStatus): void {
  if (!running) return;
  if (next !== 'active') {
    stopTimer();
    return;
  }
  if (state.pending && !state.running) scheduleRetry();
}

/**
 * Starts the automatic search for as long as the app runs; returns the function that stops it. Safe to call again.
 * The caller passes the app's foreground changes to `noteLanSearchAppState`.
 */
export function startLanSearch(): () => void {
  if (running) return running;
  const wanted = subscribeLanSearchWanted(onSearchWanted);
  const stop = () => {
    wanted();
    stopTimer();
    state.pending = false;
    state.backoffMs = 0;
    state.nextAt = 0;
    running = undefined;
  };
  running = stop;
  return stop;
}
