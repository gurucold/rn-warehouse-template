/**
 * The warehouse network fallback transport (WS-L, owner decision 2026-10-26).
 *
 * When the public address of the facility's server fails (the internet or the tunnel is down), the app
 * retries over the server's LAN address, plain http (`urls.lan`, src/config/lanAddress.ts), and goes back to
 * the public address when that works again. Only the HOST of a request changes: the supabase client URL,
 * the token store key (`origin|instanceId`), the caches and every header stay as they are, so a session,
 * its tokens and its caches do not know which path carried a request. A response's `X-Warehouse-Path`
 * header ("lan" or "public") says which path answered.
 *
 * The rewrite happens only inside the request path, at the call sites that send or follow a
 * canonical-origin URL: `gatedFetch` (supabaseConfig.ts), `discoverOperator` (operatorServer.ts),
 * `fetchConfig` (configService.ts), `shareDocument.ts` and the signed-URL builders (`viaCurrentPath`).
 * `src/config/__tests__/lanTransport.test.ts` lists them and fails when one is missing or a new one appears.
 *
 * Where the LAN path may be used (review H1, owner decision 2026-10-26): ONLY while the phone is on Wi-Fi or
 * Ethernet AND the LAN address lies inside the phone's own subnet (NetInfo's `ipAddress` and `subnet` mask,
 * fed by `noteNetworkState` from src/config/netReachability.ts). When the subnet cannot be determined the
 * LAN path is not used: nothing is probed and nothing is sent to it. On Android the Wi-Fi the phone is still joined to
 * counts when mobile data has become its default network, and requests to the LAN address go over that Wi-Fi only
 * (WH-700, spec step 11a, src/config/wifiNetwork.ts). Every change of network (type, address
 * or subnet) puts the phone back on the public path and forgets what was found, so the identity check below
 * runs again before a credential goes to the LAN address on the new network.
 *
 * The switching rule:
 *
 *  - Stay on the current path. The app starts on the public path every time.
 *  - A request fails on the current path when its fetch rejects, when no response headers arrive within
 *    `PUBLIC_HEADERS_TIMEOUT_MS` (4 s), or when the tunnel, not the facility, answers: Cloudflare's HTTP 530
 *    or a 5xx without the gateway's `X-Warehouse-Path` header. A 429 or a 5xx that carries the header is
 *    the facility's own answer and is no failure. On the LAN path it also fails when the answer is not the
 *    fallback listener's own (no `X-Warehouse-Path: lan`), is a 403 of the listener (this phone's address
 *    is outside the allowed range), or is the gateway's key rejection 401.
 *  - A slow WRITE is never sent again: it waits for its own answer. On the public path it starts a check of the
 *    other path in the background (WH-700, spec step 11d), so the next request goes the right way. A read that is
 *    slow, or a request that was rejected, asks before it goes on. While a photo upload is going out over the
 *    public path, a failed probe of NetInfo or a slow request starts no check (the upload may be what makes the
 *    probe slow).
 *  - When the failure did not prove the path down (a slow or rejected request), the app first asks the
 *    current path's own `hello`; if that answers, the request was at fault, not the path, and the app
 *    stays, having sent nothing to the other address. Otherwise it asks `GET /functions/v1/hello` of the
 *    other path (`PROBE_TIMEOUT_MS`, 3 s). For a SLOW request on the public path both are asked at the same
 *    time (WH-700, spec step 11d: the switch must not take the two probe times one after the other); the app
 *    still switches only when the public `hello` fails, and the LAN address is asked only with the challenge
 *    below, never with a credential. Before it sends any credential to the LAN address it also
 *    checks, without credentials, that the address belongs to this warehouse (`get-public-config`:
 *    header `X-Warehouse-Path: lan` and the saved `instanceId`). If the other path answers, the app
 *    switches and sticks to it for `LAN_STICK_MS` (10 min).
 *  - The phone leaves the LAN path at once, WHETHER OR NOT the public path answers, when the LAN address
 *    does not answer as the server: another device (no `X-Warehouse-Path: lan`), a 403, or a request that
 *    failed while the identity probe fails too. Requests then fail on the public path, which sends nothing
 *    anywhere unexpected, and a fresh identity probe is needed before any credential goes to the LAN again.
 *    Only the gateway's key rejection (the real server, holding old keys) may keep the phone on the LAN.
 *  - The failed READ is sent once more on the new path. A WRITE is never sent again, here or anywhere
 *    below this module: it ends as a lost answer and the screen re-asks through the lost-answer rule
 *    (src/utils/lostAnswer.ts).
 *  - A signed 403 `lan_time` (the phone's or the server's clock moved; WH-700, spec step 11e) is the server's own
 *    answer, so the phone stays on the LAN path: the answer's signed `X-Lan-Server-Time` has set the clock again, a
 *    READ is signed anew and sent once more, and a WRITE ends as a lost answer, never sent again.
 *  - On the LAN path the app returns to the public path only after the stick has expired, by asking the
 *    public `hello`, at most once per `PUBLIC_PROBE_INTERVAL_MS` (10 min).
 *  - A 401 with the gateway's key-rejection body that arrives over the LAN path never ends the session: a
 *    LAN listener that was not recreated after a key rotation answers with the old keys. It counts as a
 *    failure of the LAN path (the app goes back to the public path when that works, or reports an "old
 *    configuration" when it does not), and the 401 is never handed to the session code.
 *  - Signing (WH-133, backend docs/API_CONTRACT.md "Signing on the LAN path"; helpers in lanSigner.ts and lanKey.ts):
 *    the identity check is a challenge. The phone sends a fresh random value and its key id, and the server must
 *    answer with an HMAC of it under the session's warehouse network key (`probeLan`); no token goes to the LAN
 *    address before that proof checks out. Every request on the LAN path except the four unsigned ones (`hello`,
 *    `get-public-config`, `GET /rest/v1/`, break-glass sign-in) carries a signature, and every answer to it is
 *    checked over its whole body, in constant time, before anything uses it. An answer that is unsigned or changed
 *    is discarded, the phone leaves the LAN path and Help shows that an answer was changed (`answerChanged`).
 *    A phone with no key does not use the LAN path, except for those four requests (break-glass has no key yet).
 *    A body the app cannot hash (FormData, Blob) cannot be signed and is not sent over the LAN path; photo uploads
 *    are raw ArrayBuffer bodies, so they are signed.
 *
 * This module imports nothing from the session code, so `supabaseConfig.ts` and `operatorServer.ts` can
 * use it.
 */
import { isGatewayKeyRejection } from './gatewayRejection';
import { lanAddressInSubnet, parseIPv4, parseLanOrigin, subnetPrefixLength } from './lanAddress';
import { lanKeyFor, loadLanKey, type LanKey } from './lanKey';
import { HEX64, SECONDS, randomHex, sha256Hex, signRequest, verifyAnswerSignature, verifyProof, EMPTY_BODY_HASH, SIGNED_REQUEST_HEADERS } from './lanSigner';
import { localFetch } from './wifiNetwork';

export type ConnectionPath = 'public' | 'lan';
/** `old-configuration`: the LAN listener answered a REST call with the gateway's key-rejection 401. */
export type LanFailure = 'old-configuration' | null;

/** No response headers within this long counts as a failure of the path. */
export const PUBLIC_HEADERS_TIMEOUT_MS = 4000;
/** A `hello` probe is given this long. */
export const PROBE_TIMEOUT_MS = 3000;
/** After a switch to the LAN path the app stays on it at least this long. */
export const LAN_STICK_MS = 10 * 60 * 1000;
/** On the LAN path the public `hello` is asked at most this often. */
export const PUBLIC_PROBE_INTERVAL_MS = 10 * 60 * 1000;
/**
 * Not part of the owner's rule: a probe that failed (or a path that was found working) is not repeated
 * for this long, so a phone with both paths down, or a slow server, does not probe on every request.
 */
export const PROBE_BACKOFF_MS = 15 * 1000;
/**
 * When NetInfo finds the public address down and the LAN address is usable here, the offline bar waits this long at
 * most while the LAN address is tried (WH-700, design §8), so it does not flash before the switch.
 */
export const LAN_TRY_GRACE_MS = 5000;
/**
 * After a slow request (`PUBLIC_HEADERS_TIMEOUT_MS`) asked both addresses and the LAN one answered as this warehouse, the
 * public `hello` is given this long; the rest of `LAN_TRY_GRACE_MS` is left for sending the read again over the LAN
 * address (spec step 11d, criterion 17: working over the local address within 5 s).
 */
export const SLOW_PUBLIC_WAIT_MS = LAN_TRY_GRACE_MS - PUBLIC_HEADERS_TIMEOUT_MS - 250;
/**
 * A cold start asks the server before NetInfo has said where the phone is (its first reading takes a moment). A
 * failure of that first request waits this long for the reading before it decides there is no LAN path to try.
 */
export const NETWORK_KNOWN_WAIT_MS = 1500;
/** The search's bare `hello` to one address of the phone's own block is given this long (WH-700, spec step 10). */
export const SEARCH_HELLO_TIMEOUT_MS = 1500;

export const WAREHOUSE_PATH_HEADER = 'x-warehouse-path';
const HELLO_PATH = '/functions/v1/hello';
const IDENTITY_PATH = '/functions/v1/get-public-config';
/** The association sign-in exchange is never sent over the LAN (the central service needs the internet anyway). */
const PUBLIC_ONLY = /^\/functions\/v1\/central-exchange(?:[/?#]|$)/;
/** Storage requests (a WRITE here is an upload, a copy or a delete). */
const STORAGE_REQUEST = /^\/storage\/v1(?:[/?#]|$)/;
/** The gateway checks the key on REST only. */
const REST_PATH = /^\/rest\/v1(?:[/?#]|$)/;

export interface LanContext {
  /** The facility's public origin: identity, token store key and caches use it. */
  canonical: string;
  /** The LAN address to fall back to (`http://192.168.1.20:8080`), or null when the server offers none. */
  lan: string | null;
  /** The facility's `instanceId`: the LAN address must answer with it before a credential is sent. */
  instanceId: string;
  /**
   * A facility on its local network only (WH-146): `canonical` is a placeholder that never resolves, so the warehouse
   * network is the only path: every request goes there, signed, with no public probe and no switching.
   */
  localOnly?: boolean;
}

export interface LanStatus {
  /** The path requests go over now. */
  path: ConnectionPath;
  failure: LanFailure;
  /** The LAN address in use, or null. */
  lan: string | null;
  /** An answer on the warehouse network was unsigned or changed on the way and was discarded; kept until a check succeeds. */
  answerChanged: boolean;
  /**
   * The public address stopped answering and the LAN address is being tried: the offline bar waits (design §8). Absent
   * when not, so a status without it reads as before.
   */
  trying?: true;
}

/**
 * `other-network`: the phone is not on Wi-Fi or Ethernet, or the address is outside its subnet. `network-unknown`:
 * NetInfo has not said where the phone is, or could not read its Wi-Fi address or subnet. Nothing was asked in
 * either case.
 */
export type LanProbeResult =
  | { ok: true; ms: number }
  | { ok: false; reason: 'not-set' | 'other-network' | 'network-unknown' | 'no-key' | 'unreachable' | 'refused' | 'wrong-server' };

/** What the app knows of the phone's network (NetInfo, src/config/netReachability.ts). */
export interface NetworkSnapshot {
  connected: boolean | null;
  type: string | null;
  ipAddress: string | null;
  subnet: string | null;
}

/** `tunnel`: Cloudflare or the tunnel answered (a 530, or a 5xx without the gateway's header), not the facility. */
type FailureReason =
  | 'rejected'
  | 'slow'
  | 'tunnel'
  | 'lan-key'
  | 'lan-refused'
  /** The server's own signed refusal for the request's time (`lan_time`): the clock is read again, not the path left. */
  | 'lan-time'
  | 'lan-other-device'
  | 'lan-changed'
  | 'unsignable'
  | 'netinfo';
type Attempt =
  | { ok: true; response: Response }
  | { ok: false; why: FailureReason; response?: Response; error?: unknown; switched?: boolean };

// -----------------------------------------------------------------------------
// State
// -----------------------------------------------------------------------------

let context: LanContext | null = null;
/** The phone's network as last reported; null until NetInfo has said (then the LAN path is not used). */
let network: NetworkSnapshot | null = null;
let networkKey: string | null = null;
let networkWaiters: (() => void)[] = [];
/** Bumped by every change of facility, address or network: a question asked before it is about something else. */
let generation = 0;
/** Photo uploads going out over the public path now. */
let uploadsInFlight = 0;
/** A failed NetInfo probe was ignored because an upload was in flight: ask once the upload is over. */
let netInfoCheckSkipped = false;
let path: ConnectionPath = 'public';
let failure: LanFailure = null;
let stickUntil = 0;
let lastPublicProbeAt = 0;
let returnTimer: ReturnType<typeof setTimeout> | undefined;
let returning = false;
let decision: Promise<boolean> | null = null;
const lastProbeFailureAt: Record<ConnectionPath, number> = { public: 0, lan: 0 };
const lastFoundWorkingAt: Record<ConnectionPath, number> = { public: 0, lan: 0 };

/** The server's clock minus this phone's, in whole seconds, from the last proof or verified answer; null until one. */
let clockOffsetSec: number | null = null;
let clockOffsetAt = 0;
let answerChanged = false;
/** The LAN address is being tried after NetInfo found the public one down; at most `LAN_TRY_GRACE_MS`. */
let trying = false;
let tryTimer: ReturnType<typeof setTimeout> | undefined;
/** The wait was given for this stretch without the public address: one per stretch, so the bar does follow. */
let graceSpent = false;
/** NetInfo's last word was that the public address does not answer (it tells only a change, never the same word again). */
let publicDownSeen = false;
/**
 * Bumped whenever what a search on the warehouse Wi-Fi was started for stops holding (src/config/lanSearch.ts): a new
 * network or facility, the public address answering again, or the phone working over the LAN path.
 */
let searchEpoch = 0;
const searchListeners = new Set<() => void>();

let status: LanStatus = { path: 'public', failure: null, lan: null, answerChanged: false };
const listeners = new Set<() => void>();

function publish(): void {
  const next: LanStatus = { path, failure, lan: context?.lan ?? null, answerChanged, ...(trying ? { trying: true } : {}) };
  if (
    next.path === status.path &&
    next.failure === status.failure &&
    next.lan === status.lan &&
    next.answerChanged === status.answerChanged &&
    next.trying === status.trying
  )
    return;
  status = next;
  for (const listener of [...listeners]) listener();
}

/** The path requests go over now, whether the LAN fallback has a problem, and the address in use. Stable between changes. */
export const getLanStatus = (): LanStatus => status;
export const getConnectionPath = (): ConnectionPath => path;
export const getLanContext = (): LanContext | null => context;
/** The phone's network as NetInfo last told it, or null before it has. */
export const getNetworkSnapshot = (): NetworkSnapshot | null => network;
/** Changes whenever a search started now would no longer be wanted (see `searchEpoch`). */
export const getSearchEpoch = (): number => searchEpoch;

/**
 * Called when the saved LAN address did not answer as this warehouse's server while the phone needed it (WH-700, spec
 * step 9): the public address had failed, or the LAN path in use stopped answering. src/config/lanSearch.ts decides
 * whether to look for the server on the phone's Wi-Fi.
 */
export function subscribeLanSearchWanted(listener: () => void): () => void {
  searchListeners.add(listener);
  return () => {
    searchListeners.delete(listener);
  };
}

function wantSearch(): void {
  for (const listener of [...searchListeners]) listener();
}

export function subscribeLanStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function stopReturnTimer(): void {
  if (returnTimer) clearTimeout(returnTimer);
  returnTimer = undefined;
}

/** Back on the public path with nothing remembered about either path; a question still out is made void. */
function resetPath(): void {
  generation += 1;
  searchEpoch += 1;
  path = 'public';
  failure = null;
  stickUntil = 0;
  lastPublicProbeAt = 0;
  lastProbeFailureAt.public = lastProbeFailureAt.lan = 0;
  lastFoundWorkingAt.public = lastFoundWorkingAt.lan = 0;
  decision = null;
  stopReturnTimer();
  // A new network or facility is a new stretch: its first failure may wait for the LAN address again.
  stopTrying();
  graceSpent = false;
  // What NetInfo said was about the previous facility or network; it says it again when it still holds.
  publicDownSeen = false;
}

function stopTrying(): void {
  if (tryTimer) clearTimeout(tryTimer);
  tryTimer = undefined;
  trying = false;
}

function setTrying(next: boolean): void {
  const was = trying;
  if (next) trying = true;
  else stopTrying();
  if (was !== next) publish();
}

/**
 * Tells the transport which facility is selected and which LAN address it offers (called by
 * operatorServer.ts whenever the selected server or its address changes). A change resets the path to
 * public: a new facility, a new address or a removed one never inherits a stick.
 */
export function setLanContext(next: LanContext | null): void {
  const same =
    context === next ||
    (context !== null &&
      next !== null &&
      context.canonical === next.canonical &&
      context.lan === next.lan &&
      context.localOnly === next.localOnly &&
      context.instanceId === next.instanceId);
  if (same) return;
  context = next;
  // Nothing learned about one facility's server is true of another's.
  answerChanged = false;
  clockOffsetSec = null;
  resetPath();
  if (next?.localOnly && next.lan) path = 'lan';
  if (next?.lan) void loadLanKey();
  publish();
}

/**
 * The phone's network, from NetInfo (src/config/netReachability.ts calls this for every event). A change of
 * type, address or subnet, or of whether there is a connection, puts the phone back on the public path and
 * forgets what was found, so the identity check of the LAN address runs again before any credential goes
 * there on the new network (review H1). An event that repeats the same network changes nothing.
 */
export function noteNetworkState(next: NetworkSnapshot): void {
  const key = [next.connected, next.type, next.ipAddress, next.subnet].join('|');
  if (key === networkKey) return;
  const first = networkKey === null;
  network = next;
  networkKey = key;
  // The first reading only says where the phone has been all along: nothing was remembered about another network.
  if (!first) {
    resetPath();
    if (context?.localOnly && context.lan) path = 'lan';
  }
  for (const waiter of [...networkWaiters]) waiter();
  publish();
}

/** Resolves when NetInfo has told the phone's network, or after `ms`. */
function whenNetworkKnown(ms: number): Promise<void> {
  if (network) return Promise.resolve();
  return new Promise<void>(resolve => {
    const done = () => {
      clearTimeout(timer);
      networkWaiters = networkWaiters.filter(waiter => waiter !== done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    (timer as { unref?: () => void }).unref?.();
    networkWaiters.push(done);
  });
}

/**
 * True when the LAN address may be used from where the phone is now: Wi-Fi or Ethernet, and the address lies in
 * the phone's own subnet. False when the network or its subnet is unknown. Nothing is probed or sent to the LAN
 * address otherwise.
 */
export function lanUsableHere(): boolean {
  return lanUnusableReason() === null;
}

/** Why the LAN address cannot be used from where the phone is (null when it can), for Help's "Check now". */
export function lanUnusableReason(): 'other-network' | 'network-unknown' | null {
  const lan = context?.lan;
  if (!lan) return 'other-network'; // no address to use: nothing to say about the network
  if (network?.connected == null) return 'network-unknown'; // not told yet, or not classified
  if (network.connected !== true || (network.type !== 'wifi' && network.type !== 'ethernet')) return 'other-network';
  // On Wi-Fi or Ethernet but the platform did not tell the address or the mask (a mask of /32 or 0.0.0.0 is "unknown" too).
  if (parseIPv4(network.ipAddress) === null || subnetPrefixLength(network.subnet) === null) return 'network-unknown';
  return lanAddressInSubnet(lan, network.ipAddress, network.subnet) ? null : 'other-network';
}

/** Back to the start: no facility, no network known, public path, nothing remembered. For tests. */
export function resetLanTransport(): void {
  context = null;
  network = null;
  networkKey = null;
  for (const waiter of [...networkWaiters]) waiter();
  uploadsInFlight = 0;
  netInfoCheckSkipped = false;
  resetPath();
  returning = false;
  answerChanged = false;
  clockOffsetSec = null;
  clockOffsetAt = 0;
  listeners.clear();
  searchListeners.clear();
  status = { path: 'public', failure: null, lan: null, answerChanged: false };
}

function setFailure(next: LanFailure): void {
  if (failure === next) return;
  failure = next;
  publish();
}

function switchTo(next: ConnectionPath): void {
  const now = Date.now();
  if (next === 'lan') {
    searchEpoch += 1;
    stickUntil = now + LAN_STICK_MS;
    lastPublicProbeAt = now;
    if (path !== 'lan') {
      path = 'lan';
      failure = null;
    }
    scheduleReturn();
  } else {
    // The warning about the LAN listener belongs to the LAN path (review L3).
    path = 'public';
    failure = null;
    stickUntil = 0;
    stopReturnTimer();
  }
  publish();
}

/** The LAN address did not answer as this warehouse's server: stop sending anything there until it is asked again. */
function leaveLan(): void {
  lastProbeFailureAt.lan = Date.now();
  switchTo('public');
}

// -----------------------------------------------------------------------------
// URLs
// -----------------------------------------------------------------------------

function startsWithOrigin(url: string, origin: string): boolean {
  if (!origin || url.length < origin.length) return false;
  if (url.slice(0, origin.length).toLowerCase() !== origin.toLowerCase()) return false;
  const next = url.charAt(origin.length);
  return next === '' || next === '/' || next === '?' || next === '#';
}

function swapOrigin(url: string, from: string, to: string): string | null {
  return startsWithOrigin(url, from) ? `${to}${url.slice(from.length)}` : null;
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (typeof input === 'object' && input !== null && 'url' in input && typeof input.url === 'string') return input.url;
  // A URL object; anything else names no facility address.
  if (typeof input === 'object' && 'href' in input && typeof input.href === 'string') return input.href;
  return '';
}

function retarget(input: RequestInfo | URL, target: string): RequestInfo | URL {
  if (typeof input === 'string' || typeof input !== 'object' || input === null || !('url' in input)) return target;
  try {
    return new Request(target, input);
  } catch {
    return target;
  }
}

/**
 * A URL of the facility's canonical origin, as a native loader (an image view) should open it. Since WH-133 every
 * request on the warehouse network must be signed, and a native loader cannot sign (each request needs its own
 * signature and the answer must be checked), so a link is NEVER turned into a warehouse network link: it is
 * returned as it is, and a photo loads only over the internet. A document is fetched on the warehouse network by
 * `transportFetch`, which signs and checks it (src/utils/shareDocument.ts).
 */
export function viaCurrentPath(url: string): string {
  return url;
}

/** True for a URL of the selected facility's server (its canonical origin). */
export function isFacilityUrl(url: string): boolean {
  return !!context && startsWithOrigin(url, context.canonical);
}

/** The canonical form of a URL that may carry the LAN address (a response's `url`); other URLs come back unchanged. */
export function toCanonicalUrl(url: string): string {
  const ctx = context;
  if (!ctx?.lan || typeof url !== 'string') return url;
  return swapOrigin(url, ctx.lan, ctx.canonical) ?? url;
}

const pathOf = (response: Response): 'lan' | 'public' | null => {
  const value = typeof response.headers?.get === 'function' ? response.headers.get(WAREHOUSE_PATH_HEADER) : null;
  return value === 'lan' || value === 'public' ? value : null;
};

/** Which path answered a response, by its `X-Warehouse-Path` header; a server that does not send it is the public path. */
export const answeredPath = (response: Response): ConnectionPath => (pathOf(response) === 'lan' ? 'lan' : 'public');

type StatusAndHeaders = Pick<Response, 'status' | 'headers'>;

/**
 * Cloudflare or the tunnel answered, not the facility's gateway: HTTP 530, or any 5xx WITHOUT the gateway's
 * `X-Warehouse-Path` header (the gateway sets it on every answer it makes, a 502/503/504 included; contract item 5).
 * A 429 or a 5xx that carries the header is the facility's own answer (contract item 8).
 */
export const isTunnelFailure = (response: StatusAndHeaders): boolean =>
  response.status === 530 || (response.status >= 500 && pathOf(response as Response) === null);

/**
 * True when the facility's public address answered a `hello`: a 200, a 429 (the functions limit, shared by every
 * phone behind the facility's address), or any answer that carries the gateway's header. Only a rejected fetch, no
 * headers in time, a 530 or a 5xx without the header (the tunnel) count as down.
 */
export const publicAnswered = (response: StatusAndHeaders): boolean =>
  !isTunnelFailure(response) &&
  (response.status === 200 || response.status === 429 || pathOf(response as Response) === 'public');

function dropBody(response: Response): void {
  try {
    void Promise.resolve(response.body?.cancel?.()).catch(() => undefined);
  } catch {
    // Nothing to release.
  }
}

// -----------------------------------------------------------------------------
// Probes
// -----------------------------------------------------------------------------

async function timedFetch(url: string, ms: number, headers?: Record<string, string>): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // The race ends the wait even when the platform's fetch does not settle on abort.
    return await Promise.race([
      localFetch(url, { method: 'GET', signal: controller.signal, ...(headers ? { headers } : {}) }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('probe timed out'));
        }, ms);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The search's first question to an address (WH-700, spec step 10, criterion 15): a bare `GET hello` that carries
 * nothing of ours. No cookie (`credentials: 'omit'`), an empty User-Agent in place of the one the platform would add
 * (on iOS it names the app), no other header and no redirect followed; Sentry adds no trace headers to a private
 * address (src/config/sentryConfig.ts). True when the fallback listener answered (200 with `X-Warehouse-Path: lan`);
 * nothing else of the answer is read. `signal` ends the question early.
 */
export async function askBareHello(address: string, signal: AbortSignal): Promise<boolean> {
  const lan = parseLanOrigin(address);
  if (!lan || signal.aborted) return false;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: () => void = () => undefined;
  const ended = new Promise<never>((_, reject) => {
    stop = () => {
      controller.abort();
      reject(new Error('search question ended'));
    };
    timer = setTimeout(stop, SEARCH_HELLO_TIMEOUT_MS);
    (timer as { unref?: () => void }).unref?.();
  });
  signal.addEventListener('abort', stop, { once: true });
  try {
    const response = await Promise.race([
      localFetch(`${lan}${HELLO_PATH}`, { method: 'GET', credentials: 'omit', redirect: 'manual', headers: { 'User-Agent': '' }, signal: controller.signal }),
      ended,
    ]);
    dropBody(response);
    return response.status === 200 && pathOf(response) === 'lan';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

/** True when the facility's public `hello` answers within the probe time (`publicAnswered`: a 429 or a 5xx of the gateway counts). */
export async function probePublic(): Promise<boolean> {
  const canonical = context?.canonical;
  if (!canonical) return false;
  try {
    const response = await timedFetch(`${canonical}${HELLO_PATH}`, PROBE_TIMEOUT_MS);
    dropBody(response);
    return publicAnswered(response);
  } catch {
    return false;
  }
}

const currentKey = (): LanKey | null => (context ? lanKeyFor(context.canonical, context.instanceId) : null);

/** True when this phone holds the warehouse network key of the selected facility's session. */
export const hasLanKey = (): boolean => currentKey() !== null;

function noteServerTime(serverTime: string, receivedMs: number = Date.now()): void {
  clockOffsetSec = Number(serverTime) - Math.floor(receivedMs / 1000);
  clockOffsetAt = receivedMs;
}

function setAnswerChanged(next: boolean): void {
  if (answerChanged === next) return;
  answerChanged = next;
  publish();
}

/**
 * Asks the LAN address, without any credential, whether it is there and is this warehouse: `hello` for
 * liveness (and the time it took), and `get-public-config` for who answers, at the same time. A 403 of the
 * listener means this phone's address is outside the range the operator allowed.
 *
 * Who answers is a challenge (WH-133): the phone sends a fresh random value and its key id, and the answer must carry
 * an HMAC of it under the session's warehouse network key, with `X-Warehouse-Path: lan`, status 200 and the saved
 * `instanceId`. A phone with no key answers `no-key` and asks nothing. Only `keyless` (a request that needs no
 * signature: break-glass sign-in, discovery) falls back to the `instanceId` alone, because no key exists then.
 */
export async function probeLan(options?: { keyless?: boolean }): Promise<LanProbeResult> {
  const ctx = context;
  if (!ctx?.lan) return { ok: false, reason: 'not-set' };
  // Mobile data, another Wi-Fi, no subnet known: nothing is sent to a private address there.
  const unusable = lanUnusableReason();
  if (unusable) return { ok: false, reason: unusable };
  return proveAt(ctx, ctx.lan, options?.keyless === true);
}

/**
 * The key proof of `probeLan` at an address the search found answering as a warehouse network listener (WH-700, spec
 * step 10): only now do the challenge and the key id go to it. Only on Wi-Fi, inside the phone's subnet, and only with
 * the session's key: the address is used and saved only when the proof checks out.
 */
export async function proveFoundLan(address: string): Promise<LanProbeResult> {
  const ctx = context;
  const lan = parseLanOrigin(address);
  if (!ctx?.lan || !lan) return { ok: false, reason: 'not-set' };
  if (network?.connected !== true || network.type !== 'wifi' || !lanAddressInSubnet(lan, network.ipAddress, network.subnet))
    return { ok: false, reason: 'other-network' };
  return proveAt(ctx, lan, false);
}

async function proveAt(ctx: LanContext, lan: string, keyless: boolean): Promise<LanProbeResult> {
  await loadLanKey();
  if (context !== ctx) return { ok: false, reason: 'not-set' };
  const key = currentKey();
  if (!key && !keyless) return { ok: false, reason: 'no-key' };
  const challenge = key ? await randomHex(32) : null;
  const started = Date.now();
  const hello = timedFetch(`${lan}${HELLO_PATH}`, PROBE_TIMEOUT_MS).then(
    response => ({ response, ms: Date.now() - started }),
    () => null
  );
  const identity = timedFetch(
    `${lan}${IDENTITY_PATH}`,
    PROBE_TIMEOUT_MS,
    key && challenge ? { 'x-lan-key-id': key.id, 'x-lan-challenge': challenge } : undefined
  ).then(
    response => response,
    () => null
  );
  const [helloAnswer, identityAnswer] = await Promise.all([hello, identity]);
  if (helloAnswer) dropBody(helloAnswer.response);
  if (!helloAnswer || !identityAnswer) {
    if (identityAnswer) dropBody(identityAnswer);
    return { ok: false, reason: 'unreachable' };
  }
  const { response, ms } = helloAnswer;
  if (response.status === 403 && pathOf(response) === 'lan') {
    dropBody(identityAnswer);
    return { ok: false, reason: 'refused' };
  }
  if (response.status !== 200) {
    dropBody(identityAnswer);
    return { ok: false, reason: 'unreachable' };
  }
  if (pathOf(response) !== 'lan' || identityAnswer.status !== 200 || pathOf(identityAnswer) !== 'lan') {
    dropBody(identityAnswer);
    return { ok: false, reason: 'wrong-server' };
  }
  try {
    const bytes = new Uint8Array(await identityAnswer.arrayBuffer());
    if (key && challenge) {
      const received = Date.now();
      const proof = identityAnswer.headers.get('x-lan-proof') ?? '';
      const serverTime = identityAnswer.headers.get('x-lan-server-time') ?? '';
      if (!HEX64.test(proof) || !SECONDS.test(serverTime)) return { ok: false, reason: 'wrong-server' };
      const valid = await verifyProof(
        key.key,
        { keyId: key.id, challenge, serverTime, status: identityAnswer.status, bodyHash: await sha256Hex(bytes) },
        proof
      );
      if (!valid) return { ok: false, reason: 'wrong-server' };
      // The key may have ended or changed while the question was out: a proof under another key is about something else.
      if (currentKey()?.id !== key.id || context !== ctx) return { ok: false, reason: 'wrong-server' };
      noteServerTime(serverTime, received);
    }
    const body = JSON.parse(new TextDecoder().decode(bytes)) as { data?: { instanceId?: unknown } } | null;
    if (body?.data?.instanceId !== ctx.instanceId) return { ok: false, reason: 'wrong-server' };
  } catch {
    return { ok: false, reason: 'wrong-server' };
  }
  if (key) setAnswerChanged(false);
  return { ok: true, ms };
}

// -----------------------------------------------------------------------------
// Switching
// -----------------------------------------------------------------------------

/**
 * A path failed. Decides, once for everyone who asks at the same time, whether to move to the other
 * path. True: the path has changed (or had already changed). False: stay.
 */
function failOver(from: ConnectionPath, why: FailureReason, keylessOk: boolean): Promise<boolean> {
  if (path !== from) return Promise.resolve(true);
  if (decision) return decision;
  // A 530, the gateway's own refusals on the LAN path and the like prove the path down; a rejected or slow
  // request, or NetInfo's probe having failed once, may be the request's or the moment's fault.
  const definitive = why !== 'rejected' && why !== 'slow' && why !== 'netinfo';
  const started = generation;
  const run =
    from === 'public' ? decideFromPublic(why, definitive, started, keylessOk) : decideFromLan(why, started);
  decision = run;
  // Registered first, so the decision is forgotten before anyone who waits on it goes on.
  const forget = () => {
    if (decision === run) decision = null;
  };
  void run.then(forget, forget);
  return run;
}

/**
 * The public `hello`'s verdict when both addresses were asked for a slow request. While the LAN address has not answered
 * as this warehouse, the public answer is waited for in full. Once it has, the public `hello` gets only
 * `SLOW_PUBLIC_WAIT_MS` from the start of the probes and counts as not answering after that, so the phone works over the
 * LAN address within `LAN_TRY_GRACE_MS` of the request (spec step 11d, criterion 17).
 */
async function publicWithinBudget(publicAsk: Promise<boolean>, lanAsk: Promise<LanProbeResult>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<false>(resolve => {
    timer = setTimeout(() => resolve(false), SLOW_PUBLIC_WAIT_MS);
    (timer as { unref?: () => void }).unref?.();
  });
  try {
    return await Promise.race([publicAsk, lanAsk.then(lan => (lan.ok ? budget : publicAsk))]);
  } finally {
    clearTimeout(timer);
  }
}

/** The public path failed: move to the LAN path when it is usable here, answers and is this warehouse. */
async function decideFromPublic(
  why: FailureReason,
  definitive: boolean,
  started: number,
  keylessOk: boolean
): Promise<boolean> {
  // Nothing to fall back to: no address, or a network that cannot hold it (mobile data, another Wi-Fi, an unknown
  // subnet). Nothing is probed, so a phone on mobile data pays no 3 s for a question that cannot help.
  if (!context?.lan) return false;
  if (!network) {
    await whenNetworkKnown(NETWORK_KNOWN_WAIT_MS);
    if (generation !== started) return false;
  }
  if (!lanUsableHere()) return false;
  // A phone with no key does not use the warehouse network, except for a request that needs no signature (WH-133).
  await loadLanKey();
  if (generation !== started) return false;
  if (!currentKey() && !keylessOk) return false;
  if (!definitive && uploadsInFlight > 0) {
    // Our own upload may be what makes the public path slow: it is no evidence that the path is down.
    if (why === 'netinfo') netInfoCheckSkipped = true;
    return false;
  }
  const now = Date.now();
  if (now - lastProbeFailureAt.lan < PROBE_BACKOFF_MS) return false;
  if (!definitive && now - lastFoundWorkingAt.public < PROBE_BACKOFF_MS) return false;
  // The path in use is asked first, unless the failure already proved it down; while it works the phone stays. A
  // slow request asks both at the same time (spec step 11d), the LAN address with the challenge only, no credential.
  const askedTogether =
    why === 'slow'
      ? probeLan({ keyless: !currentKey() }).catch((): LanProbeResult => ({ ok: false, reason: 'unreachable' }))
      : null;
  if (!definitive) {
    const publicAsk = probePublic();
    const publicWorks = askedTogether ? await publicWithinBudget(publicAsk, askedTogether) : await publicAsk;
    // The network or the selected facility changed while the probe was out: its answer is about something else.
    if (generation !== started) return false;
    if (publicWorks) {
      lastFoundWorkingAt.public = Date.now();
      return false;
    }
  }
  const lan = await (askedTogether ?? probeLan({ keyless: !currentKey() }));
  if (generation !== started) return false;
  if (!lan.ok) {
    lastProbeFailureAt.lan = Date.now();
    // Nothing answers as this warehouse at the saved address: the server may have moved (spec step 9).
    if (lan.reason === 'unreachable' || lan.reason === 'wrong-server') wantSearch();
    return false;
  }
  switchTo('lan');
  return true;
}

/**
 * A request on the LAN path failed. The phone leaves the LAN path unless the failure is the real server's own
 * key rejection, whether or not the public path answers: a wrong device, a refusal, or a failure the identity
 * probe cannot explain must not keep receiving credentials (review H1).
 */
async function decideFromLan(why: FailureReason, started: number): Promise<boolean> {
  // A request this phone could not sign says nothing about the address.
  if (why === 'unsignable') return false;
  if (why === 'lan-changed') {
    // An answer that is not the server's own (WH-133): nothing of it is used, and Help says so until a check succeeds.
    setAnswerChanged(true);
    leaveLan();
    return true;
  }
  if (why === 'lan-other-device' || why === 'lan-refused') {
    leaveLan();
    // Another device has the address now: the server may have moved (spec step 9).
    if (why === 'lan-other-device') wantSearch();
    return true;
  }
  if (why === 'lan-key') {
    // The real server, holding old keys: the public path is used when it answers; otherwise the phone stays,
    // with the warning that the banner and Help show.
    const publicWorks = await probePublic();
    if (generation !== started || !publicWorks) return false;
    switchTo('public');
    return true;
  }
  // Rejected or slow: the LAN's own identity probe is asked first. While it answers as this warehouse the
  // request was at fault, not the address.
  if (Date.now() - lastFoundWorkingAt.lan < PROBE_BACKOFF_MS) return false;
  const lan = await probeLan({ keyless: !currentKey() });
  if (generation !== started) return false;
  if (lan.ok) {
    lastFoundWorkingAt.lan = Date.now();
    return false;
  }
  leaveLan();
  if (lan.reason === 'unreachable' || lan.reason === 'wrong-server') wantSearch();
  return true;
}

function scheduleReturn(): void {
  stopReturnTimer();
  const due = Math.max(stickUntil, lastPublicProbeAt + PUBLIC_PROBE_INTERVAL_MS);
  returnTimer = setTimeout(() => {
    void returnToPublicIfDue();
  }, Math.max(0, due - Date.now()));
  (returnTimer as { unref?: () => void }).unref?.();
}

/** On the LAN path, after the stick, at most once per interval: ask the public `hello`, and go back when it answers. */
async function returnToPublicIfDue(): Promise<void> {
  if (path !== 'lan' || returning) return;
  const now = Date.now();
  if (now < stickUntil || now - lastPublicProbeAt < PUBLIC_PROBE_INTERVAL_MS) return;
  returning = true;
  lastPublicProbeAt = now;
  const started = generation;
  try {
    const works = await probePublic();
    if (generation !== started || path !== 'lan') return;
    if (works) {
      searchEpoch += 1;
      switchTo('public');
    }
    else scheduleReturn();
  } finally {
    returning = false;
  }
}

/**
 * NetInfo's own probe of the public `hello` found the internet unreachable (src/config/netReachability.ts).
 * That is a failure of the public path as good as a request's: the app asks the public `hello` once more
 * (a single lost probe must not move the phone), then the LAN address, and uses it when it answers.
 */
export function notePublicUnreachable(): void {
  publicDownSeen = true;
  if (!context?.lan || path !== 'public') return;
  const run = failOver('public', 'netinfo', false);
  // Design §8: with a LAN address usable here, the offline bar waits until it was tried, `LAN_TRY_GRACE_MS` at most.
  // Once per stretch without the public address, so a NetInfo that keeps reporting "unreachable" does not hold it off.
  if (graceSpent || !lanUsableHere()) return;
  graceSpent = true;
  const started = generation;
  setTrying(true);
  // A resume may start the wait again while the last one still runs: its timer must not end this one early.
  if (tryTimer) clearTimeout(tryTimer);
  tryTimer = setTimeout(() => setTrying(false), LAN_TRY_GRACE_MS);
  (tryTimer as { unref?: () => void }).unref?.();
  const done = () => {
    if (generation === started) setTrying(false);
  };
  void run.then(done, done);
}

/** NetInfo found the public address answering again: the next stretch without it may wait for the LAN address again. */
export function notePublicReachable(): void {
  publicDownSeen = false;
  searchEpoch += 1;
  graceSpent = false;
  setTrying(false);
}

/**
 * The app came back to the front (src/config/lanCheck.ts). NetInfo tells only a change, so when its last word was that the
 * public address does not answer, nothing asks again by itself: a LAN probe that failed while the app was away (Android may
 * freeze a background app with the question out) left the phone on the public path behind the offline bar until a tap
 * (WH-700, criterion 17). It is asked again now, as at the start of an outage: the failure from the background does not
 * hold it back, and the offline bar waits for it (`LAN_TRY_GRACE_MS`).
 */
export function noteAppForeground(): void {
  if (!publicDownSeen || path !== 'public' || !context?.lan || context.localOnly) return;
  lastProbeFailureAt.lan = 0;
  graceSpent = false;
  notePublicUnreachable();
}

function endUpload(): void {
  uploadsInFlight = Math.max(0, uploadsInFlight - 1);
  if (uploadsInFlight === 0 && netInfoCheckSkipped) {
    // NetInfo's probe failed while our own upload was going out: ask now that the uplink is free again.
    netInfoCheckSkipped = false;
    notePublicUnreachable();
  }
}

// -----------------------------------------------------------------------------
// The fetch
// -----------------------------------------------------------------------------

const networkFailure = (why: FailureReason): Error => {
  // The words of a fetch that got no answer, so every screen treats it like one.
  const error = new TypeError('Network request failed');
  (error as { lanReason?: FailureReason }).lanReason = why;
  return error;
};

/** The `code` of a refusal's JSON body (`{"message", "code"}`), or null. */
async function refusalCode(response: Response): Promise<string | null> {
  try {
    const body = (await response.clone().json()) as { code?: unknown } | null;
    return typeof body?.code === 'string' ? body.code : null;
  } catch {
    return null;
  }
}

async function refusesKey(response: Response): Promise<boolean> {
  try {
    return isGatewayKeyRejection(await response.clone().json());
  } catch {
    return false;
  }
}

// -----------------------------------------------------------------------------
// Signing (WH-133)
// -----------------------------------------------------------------------------

interface SignedRequest {
  keyId: string;
  key: string;
  requestId: string;
}

/** Requests the listener takes without a signature: method and target exactly, no query (backend contract item 7). */
const UNSIGNED_REQUESTS = new Set([
  'GET /functions/v1/hello',
  'GET /functions/v1/get-public-config',
  'GET /rest/v1/',
  'POST /functions/v1/operator-otp/break-glass',
]);
/** After this long without a proof or a verified answer the phone asks the challenge again before it signs (spec edge cases). */
const CLOCK_FRESH_MS = 10 * 60 * 1000;
/** What a URL parser leaves alone in a request target: no space, quote, angle bracket, backtick, brace, bar, backslash, caret, apostrophe or non-ASCII. */
const CANONICAL_TARGET = /^\/[A-Za-z0-9\-._~!$&()*+,;=:@/?]*(?:%[0-9A-Fa-f]{2}[A-Za-z0-9\-._~!$&()*+,;=:@/?]*)*$/;

function methodOf(input: RequestInfo | URL, init: RequestInit | undefined): string {
  const own = init?.method ?? (typeof input === 'object' && input !== null && 'method' in input ? input.method : undefined);
  const method = own ?? '';
  return (method === '' ? 'GET' : method).toUpperCase();
}

/** The part of a URL after the origin, without a fragment. */
const targetOf = (url: string, origin: string): string => url.slice(origin.length).replace(/#.*$/s, '');

function isUnsignedRequest(input: RequestInfo | URL, init: RequestInit | undefined, url: string, canonical: string): boolean {
  return UNSIGNED_REQUESTS.has(`${methodOf(input, init)} ${targetOf(url, canonical)}`);
}

/** The bytes of a body the app knows, or null for one the platform builds (FormData, Blob, a stream) that cannot be signed. */
function bodyBytes(body: unknown): Uint8Array | null {
  if (body === undefined || body === null) return new Uint8Array(0);
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  return null;
}

function headerMap(input: RequestInfo | URL, init: RequestInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (headers: HeadersInit | undefined) => {
    if (!headers) return;
    if (Array.isArray(headers)) for (const [name, value] of headers) out[name.toLowerCase()] = String(value);
    else if (typeof (headers as Headers).forEach === 'function' && typeof (headers as Headers).get === 'function')
      (headers as Headers).forEach((value, name) => {
        out[name.toLowerCase()] = value;
      });
    else for (const [name, value] of Object.entries(headers as Record<string, string>)) out[name.toLowerCase()] = String(value);
  };
  if (typeof input === 'object' && input !== null && 'headers' in input) add(input.headers);
  add(init?.headers);
  return out;
}

type Prepared =
  | { ok: true; input: RequestInfo | URL; init: RequestInit | undefined; signed: SignedRequest | null }
  | { ok: false; why: FailureReason };

/**
 * What goes out on the LAN path: the request as it is for the four unsigned ones, otherwise the same request with only
 * the ten signed headers and the four `X-Lan-*` headers. Nothing is sent when the request cannot be signed.
 */
async function prepareLanRequest(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  url: string,
  ctx: LanContext
): Promise<Prepared> {
  const lan = ctx.lan;
  if (!lan) return { ok: false, why: 'unsignable' };
  const target = targetOf(url, ctx.canonical);
  if (isUnsignedRequest(input, init, url, ctx.canonical)) {
    return { ok: true, input: retarget(input, `${lan}${target}`), init, signed: null };
  }
  await loadLanKey();
  const key = currentKey();
  if (!key) return { ok: false, why: 'unsignable' };
  const method = methodOf(input, init);
  const bytes = bodyBytes(init?.body);
  const hasRequestBody = typeof input === 'object' && input !== null && 'body' in input && input.body != null;
  if (!bytes || hasRequestBody || !CANONICAL_TARGET.test(target) || target.split(/[/?]/).includes('..')) {
    return { ok: false, why: 'unsignable' };
  }
  // The server's clock is learned from the proof; it is asked again when it is old, before anything is signed.
  if (clockOffsetSec === null || Date.now() - clockOffsetAt > CLOCK_FRESH_MS) {
    const proof = await probeLan();
    if (context !== ctx) return { ok: false, why: 'unsignable' };
    if (!proof.ok) {
      const why: FailureReason =
        proof.reason === 'wrong-server' || proof.reason === 'no-key'
          ? 'lan-other-device'
          : proof.reason === 'refused'
            ? 'lan-refused'
            : 'rejected';
      return { ok: false, why };
    }
  }
  if (clockOffsetSec === null || currentKey()?.id !== key.id) return { ok: false, why: 'unsignable' };
  const given = headerMap(input, init);
  const headers: Record<string, string> = {};
  for (const name of SIGNED_REQUEST_HEADERS) if (given[name] !== undefined) headers[name] = given[name];
  // Set what a platform would add itself, so the signature covers what is sent.
  headers.accept ??= '*/*';
  if (bytes.length > 0 && headers['content-type'] === undefined)
    headers['content-type'] = typeof init?.body === 'string' ? 'text/plain;charset=UTF-8' : 'application/octet-stream';
  const requestId = await randomHex(16);
  const time = String(Math.floor(Date.now() / 1000) + clockOffsetSec);
  const bodyHash = bytes.length === 0 ? EMPTY_BODY_HASH : await sha256Hex(bytes);
  const signature = await signRequest(key.key, {
    method,
    target,
    keyId: key.id,
    time,
    requestId,
    bodyHash,
    header: name => headers[name],
  });
  headers['x-lan-key-id'] = key.id;
  headers['x-lan-time'] = time;
  headers['x-lan-request-id'] = requestId;
  headers['x-lan-signature'] = signature;
  return {
    ok: true,
    input: `${lan}${target}`,
    init: { ...init, method, headers },
    signed: { keyId: key.id, key: key.key, requestId },
  };
}

/**
 * True when the answer to a signed request is the server's own: it carries the id the phone sent, the server's time and
 * a signature that matches under this session's key over the whole body (compared in constant time).
 */
async function answerIsServers(response: Response, signed: SignedRequest): Promise<boolean> {
  try {
    const signature = response.headers.get('x-lan-signature') ?? '';
    const serverTime = response.headers.get('x-lan-server-time') ?? '';
    if (response.headers.get('x-lan-request-id') !== signed.requestId || !SECONDS.test(serverTime) || !HEX64.test(signature))
      return false;
    const received = Date.now();
    const bytes = new Uint8Array(await response.clone().arrayBuffer());
    const valid = await verifyAnswerSignature(
      signed.key,
      {
        keyId: signed.keyId,
        requestId: signed.requestId,
        serverTime,
        status: response.status,
        bodyHash: bytes.length === 0 ? EMPTY_BODY_HASH : await sha256Hex(bytes),
        header: name => response.headers.get(name),
      },
      signature
    );
    // The session may have ended while the answer was coming: a key that is gone vouches for nothing.
    if (!valid || currentKey()?.id !== signed.keyId) return false;
    noteServerTime(serverTime, received);
    return true;
  } catch {
    return false;
  }
}

async function classify(
  on: ConnectionPath,
  response: Response,
  url: string,
  ctx: LanContext,
  signed: SignedRequest | null
): Promise<Attempt> {
  if (on === 'public') return isTunnelFailure(response) ? { ok: false, why: 'tunnel', response } : { ok: true, response };
  if (pathOf(response) !== 'lan') {
    // Not the fallback listener: the address belongs to another device now.
    dropBody(response);
    return { ok: false, why: 'lan-other-device' };
  }
  if (signed && !(await answerIsServers(response, signed))) {
    // Unsigned, wrongly signed, or for another request: not the server's own answer (WH-133). Nothing of it is used.
    dropBody(response);
    // The listener's own unsigned refusals are 403s; a 403 is no proof of tampering and never a sign-out.
    return { ok: false, why: response.status === 403 ? 'lan-refused' : 'lan-changed' };
  }
  if (response.status === 403) {
    // A signed `lan_time` refusal is the server's own and has told the phone its time (`answerIsServers`).
    const why: FailureReason = signed && (await refusalCode(response)) === 'lan_time' ? 'lan-time' : 'lan-refused';
    dropBody(response);
    return { ok: false, why };
  }
  if (response.status === 401 && (await refusesKey(response))) {
    // H1: the listener still holds the old keys. This is NOT a reason to end the session.
    dropBody(response);
    setFailure('old-configuration');
    return { ok: false, why: 'lan-key' };
  }
  if (failure && REST_PATH.test(url.slice(ctx.canonical.length)) && response.status !== 401) setFailure(null);
  return { ok: true, response };
}

async function send(
  on: ConnectionPath,
  input: RequestInfo | URL,
  url: string,
  init: RequestInit | undefined,
  ctx: LanContext,
  read: boolean,
  mayFailOver: boolean
): Promise<Attempt> {
  // On the LAN path the request is signed first (and the clock asked for when it is old): nothing is sent unsigned.
  let sending: { input: RequestInfo | URL; init: RequestInit | undefined; signed: SignedRequest | null } = {
    input,
    init,
    signed: null,
  };
  if (on === 'lan') {
    const prepared = await prepareLanRequest(input, init, url, ctx);
    if (!prepared.ok) return { ok: false, why: prepared.why, error: networkFailure(prepared.why) };
    sending = prepared;
  }
  const outer = init?.signal ?? undefined;
  const own = new AbortController();
  const forward = () => own.abort();
  if (outer?.aborted) own.abort();
  else outer?.addEventListener('abort', forward, { once: true });
  // On Android a request to the warehouse network address goes over the Wi-Fi network, also when mobile data is the
  // phone's default network (WH-700, spec step 11a; src/config/wifiNetwork.ts). Any other address is a plain `fetch`.
  const request = localFetch(sending.input, { ...sending.init, signal: own.signal });
  const outcome = request.then(
    response => ({ response }),
    (error: unknown) => ({ error })
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<'slow'>(resolve => {
    timer = setTimeout(() => resolve('slow'), PUBLIC_HEADERS_TIMEOUT_MS);
    (timer as { unref?: () => void }).unref?.();
  });
  const exemptRequest = isUnsignedRequest(input, init, url, ctx.canonical);
  try {
    let result = await Promise.race([outcome, slow]);
    if (result === 'slow') {
      // A slow WRITE is no evidence that the path is down (a photo on a slow tunnel takes longer than 4 s): it
      // waits for its own answer, and only a rejected write or a tunnel failure judges the path.
      if (!mayFailOver) result = await outcome;
      else if (!read) {
        // Never sent again (spec step 11d): on the public path the other one is checked in the background, so the
        // next request goes the right way, and this one ends by its own answer or as a lost answer.
        if (on === 'public') void failOver(on, 'slow', exemptRequest);
        result = await outcome;
      } else {
        // No headers yet. The path is judged in the background; this read is not given up until the verdict is in.
        const winner = await Promise.race([
          outcome.then(value => ({ value }) as const),
          failOver(on, 'slow', exemptRequest).then(switched => ({ switched }) as const),
        ]);
        if ('value' in winner) result = winner.value;
        else if (winner.switched) {
          // The other path answers and this one does not: stop this read and let the caller send it there.
          own.abort();
          return { ok: false, why: 'slow', switched: true };
        } else result = await outcome;
      }
    }
    if ('error' in result) {
      if (outer?.aborted) throw result.error; // the caller stopped it: not a failure of the path
      return { ok: false, why: 'rejected', error: result.error };
    }
    return await classify(on, result.response, url, ctx, sending.signed);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', forward);
  }
}

function giveUp(attempt: Extract<Attempt, { ok: false }>): Response {
  if (attempt.response) return attempt.response; // Cloudflare's 530 reaches the callers as it always did
  if ('error' in attempt) throw attempt.error;
  throw networkFailure(attempt.why);
}

/**
 * A request of a facility on its local network only (WH-146): always the warehouse network, signed like any request on it
 * (`send` signs, and checks the answer). No public attempt, no probe and no switching: when the network is not the
 * facility's, or the key is missing, the request fails as one that got no answer.
 */
async function localOnlyFetch(
  ctx: LanContext,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  url: string,
  read: boolean
): Promise<Response> {
  if (!ctx.lan) throw networkFailure('unsignable');
  if (path !== 'lan') {
    path = 'lan';
    failure = null;
    publish();
  }
  await whenNetworkKnown(NETWORK_KNOWN_WAIT_MS);
  if (context !== ctx) throw networkFailure('unsignable');
  // Nothing is sent to a private address from a network that cannot hold it.
  if (!lanUsableHere()) throw networkFailure('netinfo');
  await loadLanKey();
  if (!isUnsignedRequest(input, init, url, ctx.canonical) && !currentKey()) throw networkFailure('lan-key');
  const attempt = await send('lan', input, url, init, ctx, read, false);
  if (attempt.ok) return attempt.response;
  // No answer, or another device at the address: a local facility's server may have moved (WH-700, spec edge cases).
  if (attempt.why === 'rejected' || attempt.why === 'lan-other-device') wantSearch();
  // The server's clock refusal has told the phone its time: a read is signed anew and sent once more (spec step 11e).
  if (attempt.why === 'lan-time' && read && context === ctx) {
    const again = await send('lan', input, url, init, ctx, read, false);
    if (again.ok) return again.response;
    return giveUp(again);
  }
  return giveUp(attempt);
}

/**
 * `fetch` for a request to the facility's canonical origin, with the fallback rule above. With no LAN
 * address known (the server offers none, or nobody is signed in) this is exactly `fetch(input, init)`.
 * `read` is true for a request that changes nothing on the server and may be sent again.
 */
export async function transportFetch(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  options: { read: boolean }
): Promise<Response> {
  const ctx = context;
  const url = urlOf(input);
  if (ctx?.localOnly && startsWithOrigin(url, ctx.canonical)) return localOnlyFetch(ctx, input, init, url, options.read);
  if (!ctx?.lan || !startsWithOrigin(url, ctx.canonical) || PUBLIC_ONLY.test(url.slice(ctx.canonical.length)))
    return fetch(input, init);
  // On the LAN path but no longer on a network that can hold the address (NetInfo has not said so yet, or the
  // subnet is unknown): no credential goes there.
  if (path === 'lan' && !lanUsableHere()) switchTo('public');
  // A phone with no key uses the warehouse network only for the requests that need no signature (WH-133).
  await loadLanKey();
  const exempt = isUnsignedRequest(input, init, url, ctx.canonical);
  if (path === 'lan' && !exempt && !currentKey()) switchTo('public');
  void returnToPublicIfDue();
  const started = path;
  // A photo going out over the public path: the uplink is busy with it, so a slow probe proves nothing.
  const upload = started === 'public' && !options.read && STORAGE_REQUEST.test(url.slice(ctx.canonical.length));
  if (upload) uploadsInFlight += 1;
  try {
    const first = await send(started, input, url, init, ctx, options.read, true);
    if (first.ok) return first.response;
    if (first.why === 'lan-time') {
      // The server's own refusal for the time (spec step 11e): the phone stays on the LAN path. Its signed time is
      // known now, so a READ is signed anew and sent once more; a WRITE is never sent again.
      if (!options.read || context !== ctx || path !== 'lan') return giveUp(first);
      const again = await send('lan', input, url, init, ctx, true, false);
      if (again.ok) return again.response;
      // Refused for its time once more: the clock cannot be agreed, so the LAN path is left like any refusal.
      if (again.why === 'lan-time') leaveLan();
      else await failOver('lan', again.why, exempt);
      return giveUp(again);
    }
    const switched = first.switched ?? (await failOver(started, first.why, exempt));
    if (switched && options.read && context === ctx) {
      const second = await send(path, input, url, init, ctx, options.read, false);
      if (second.ok) return second.response;
      return giveUp(second);
    }
    return giveUp(first);
  } finally {
    if (upload) endUpload();
  }
}
