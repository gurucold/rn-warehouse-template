/**
 * Requests to the warehouse server's private address go over the Wi-Fi network on Android (WH-700, spec step 11a).
 *
 * With the Wi-Fi joined but without internet and mobile data on, Android makes mobile data the default network: NetInfo
 * then reports `cellular` and a plain `fetch` to the private address leaves over mobile data and fails. The local Expo
 * module `WarehouseWifi` (modules/warehouse-wifi, Android only) finds the Wi-Fi network and sends only the requests to the
 * private address through that network's sockets; the rest of the app follows the phone.
 *
 *  - `localFetch` is `fetch`, except that a request to a warehouse network address (`parseLanOrigin`: http, an RFC 1918
 *    IPv4 literal and a port) goes through the module. The module refuses anything else, follows no redirect and keeps or
 *    sends no cookie; headers, body, abort and the error of a request that got no answer are those of `fetch`. Nothing
 *    meant for the private address falls back to the default network.
 *  - `withWifiAside` gives the transport the Wi-Fi network when NetInfo reports mobile data as the phone's network, so
 *    `lanUsableHere` and the search see the Wi-Fi the phone is still joined to (src/config/netReachability.ts).
 *
 * On iOS, on the web, and in a build made before the module (or in tests), there is no module: `localFetch` is exactly
 * `fetch` and `withWifiAside` changes nothing, as before.
 */
import { Platform } from 'react-native';
import { requireOptionalNativeModule, type EventSubscription } from 'expo';
import { File, Paths } from 'expo-file-system';
import { parseLanOrigin } from './lanAddress';
import type { NetworkSnapshot } from './lanTransport';

/** The Wi-Fi or Ethernet network the module sees, with its private IPv4 address and subnet mask. */
export interface WifiNetwork {
  type: 'wifi' | 'ethernet';
  ipAddress: string;
  subnet: string;
}

/**
 * What the module answers. Nothing of the server's answer comes as a string or an object key: the headers are the UTF-8
 * bytes of a JSON array of [name, value] pairs and the body is bytes (see the module). Checked before use.
 */
interface NativeAnswer {
  status: unknown;
  headers: unknown;
  body: unknown;
}

interface WarehouseWifiModule {
  current(): WifiNetwork | null;
  /** Announces a request before `request`, so a `cancel` that comes first is never lost. False when the module is gone. */
  open(id: string): boolean;
  request(id: string, url: string, method: string, headers: Record<string, string>, body: Uint8Array | null): Promise<NativeAnswer>;
  cancel(id: string): void;
  addListener(event: 'onChange', listener: (event: { network: WifiNetwork | null }) => void): EventSubscription;
}

const native: WarehouseWifiModule | null =
  Platform.OS === 'android' ? requireOptionalNativeModule<WarehouseWifiModule>('WarehouseWifi') : null;

/** True when this build carries the module (Android builds from WH-700 on). */
export const hasWifiModule = (): boolean => native !== null;

const isWifiNetwork = (value: unknown): value is WifiNetwork => {
  const candidate = value as Partial<WifiNetwork> | null;
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    (candidate.type === 'wifi' || candidate.type === 'ethernet') &&
    typeof candidate.ipAddress === 'string' &&
    typeof candidate.subnet === 'string'
  );
};

/** The Wi-Fi or Ethernet network the phone is joined to, whatever its default network is; null without the module. */
export function currentWifiNetwork(): WifiNetwork | null {
  if (!native) return null;
  try {
    const value = native.current();
    return isWifiNetwork(value) ? value : null;
  } catch {
    return null;
  }
}

/** Called when the Wi-Fi or Ethernet network the module sees changes. Without the module it is never called. */
export function subscribeWifiNetwork(listener: () => void): () => void {
  if (!native) return () => undefined;
  try {
    const subscription = native.addListener('onChange', () => listener());
    return () => subscription.remove();
  } catch {
    return () => undefined;
  }
}

/**
 * The network the transport should judge the warehouse address by: NetInfo's when it reports Wi-Fi or Ethernet (or the
 * module sees no such network), otherwise the Wi-Fi or Ethernet network the phone is still joined to.
 */
export function withWifiAside(reported: NetworkSnapshot, aside: WifiNetwork | null = currentWifiNetwork()): NetworkSnapshot {
  if (reported.type === 'wifi' || reported.type === 'ethernet' || !aside) return reported;
  return { connected: true, type: aside.type, ipAddress: aside.ipAddress, subnet: aside.subnet };
}

// -----------------------------------------------------------------------------
// The request
// -----------------------------------------------------------------------------

let nextId = 0;

const requestFailed = (): TypeError => new TypeError('Network request failed');

function abortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (typeof input === 'object' && input !== null && 'url' in input && typeof input.url === 'string') return input.url;
  if (typeof input === 'object' && input !== null && 'href' in input && typeof input.href === 'string') return input.href;
  return '';
}

function headersOf(input: RequestInfo | URL, init: RequestInit | undefined): Record<string, string> {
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
  if (init?.headers === undefined && typeof input === 'object' && input !== null && 'headers' in input) add(input.headers);
  add(init?.headers);
  return out;
}

/** The body as bytes, as `fetch` would send it, or null when there is none; undefined for a body only the platform can build. */
async function bodyOf(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  method: string,
  headers: Record<string, string>
): Promise<Uint8Array | null | undefined> {
  const body: unknown = init?.body;
  if (body === undefined || body === null) {
    // A Request handed over with its own body (only one the app built itself, never in practice on this path).
    if (init?.body === undefined && typeof input === 'object' && input !== null && 'arrayBuffer' in input && method !== 'GET' && method !== 'HEAD')
      return new Uint8Array(await input.arrayBuffer());
    return null;
  }
  if (typeof body === 'string') {
    headers['content-type'] ??= 'text/plain;charset=UTF-8';
    return new TextEncoder().encode(body);
  }
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  return undefined;
}

function methodOf(input: RequestInfo | URL, init: RequestInit | undefined): string {
  const own = init?.method ?? (typeof input === 'object' && input !== null && 'method' in input ? input.method : undefined);
  return (own === undefined || own === '' ? 'GET' : own).toUpperCase();
}

/** The header pairs of an answer, or null when they are not a JSON array of [string, string]. */
function headerPairsOf(bytes: Uint8Array): [string, string][] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const pairs: [string, string][] = [];
  for (const pair of parsed as unknown[]) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [name, value] = pair as unknown[];
    if (typeof name !== 'string' || typeof value !== 'string') return null;
    pairs.push([name, value]);
  }
  return pairs;
}

/**
 * The body as a Blob, as `fetch` gives it. React Native cannot make a Blob from bytes in JavaScript, so the bytes go
 * through a file in the cache directory that `fetch` reads back (as a photo is read for an upload); the file is removed
 * at once.
 */
async function blobOf(bytes: ArrayBuffer): Promise<Blob> {
  nextId += 1;
  const file = new File(Paths.cache, `wifi-body-${nextId}-${Date.now()}`);
  try {
    if (!file.exists) file.create();
    await file.write(new Uint8Array(bytes));
    const read = await fetch(file.uri);
    return await read.blob();
  } finally {
    try {
      if (file.exists) file.delete();
    } catch {
      // Removed with the cache directory at the latest.
    }
  }
}

/**
 * The Response `fetch` would give for the module's answer. React Native's `Response` made from bytes reads `text()` and
 * `json()` as Latin-1 and cannot make `blob()` (whatwg-fetch 3.6 and React Native's Blob): here `text()` and `json()`
 * read the bytes as UTF-8, as `fetch` does (its FileReader reads a body as UTF-8), `blob()` gives a real Blob, and
 * `clone()` another Response like this one. `arrayBuffer()`, `bodyUsed`, the status and the headers are `Response`'s own.
 */
function wifiResponse(base: Response): Response {
  const arrayBuffer = base.arrayBuffer.bind(base);
  const clone = base.clone.bind(base);
  const text = async (): Promise<string> => new TextDecoder('utf-8').decode(await arrayBuffer());
  return Object.assign(base, {
    text,
    json: async (): Promise<unknown> => JSON.parse(await text()) as unknown,
    blob: async (): Promise<Blob> => blobOf(await arrayBuffer()),
    clone: (): Response => wifiResponse(clone()),
  });
}

/** A Response like the one `fetch` gives (status, headers, body, url), so every caller reads it as before. */
function responseOf(answer: NativeAnswer, url: string): Response {
  const { status, headers, body } = answer;
  if (typeof status !== 'number' || !(headers instanceof Uint8Array) || !(body instanceof Uint8Array)) throw requestFailed();
  const pairs = headerPairsOf(headers);
  if (pairs === null) throw requestFailed();
  // As React Native's fetch reads the headers of an answer: a header it cannot hold is left out.
  const received = new Headers();
  for (const [name, value] of pairs) {
    try {
      received.append(name, value);
    } catch {
      // Left out.
    }
  }
  try {
    const init: ResponseInit & { url: string } = { status, headers: received, url };
    // A status that never has a body takes none, or `Response` may refuse it.
    const content = status === 204 || status === 205 || status === 304 ? null : body.slice().buffer;
    return wifiResponse(new Response(content, init));
  } catch {
    // A status a Response cannot carry (below 200 or above 599): as if no answer came.
    throw requestFailed();
  }
}

async function viaModule(module: WarehouseWifiModule, url: string, input: RequestInfo | URL, init: RequestInit | undefined): Promise<Response> {
  const signal = init?.signal ?? undefined;
  if (signal?.aborted) throw abortError();
  const method = methodOf(input, init);
  const headers = headersOf(input, init);
  const body = await bodyOf(input, init, method, headers);
  // A FormData or Blob body: the platform builds it and it cannot go this way. No other network is tried.
  if (body === undefined) throw requestFailed();
  if (signal?.aborted) throw abortError();
  nextId += 1;
  const id = `wifi-${nextId}`;
  if (!module.open(id)) throw requestFailed();
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => {
      try {
        module.cancel(id);
      } catch {
        // The request ends here either way.
      }
      reject(abortError());
    };
  });
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const answer = await Promise.race([
      module.request(id, url, method, headers, body).catch(() => {
        throw signal?.aborted ? abortError() : requestFailed();
      }),
      aborted,
    ]);
    return responseOf(answer, url);
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * `fetch`, except that a request to a warehouse network address goes over the Wi-Fi network on Android (see above). Any
 * other address, and every request without the module, is exactly `fetch(input, init)`.
 */
export function localFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = urlOf(input);
  const module = native;
  if (!module || parseLanOrigin(url.replace(/^(http:\/\/[^/?#]+).*$/s, '$1')) === null) return fetch(input, init);
  return viaModule(module, url, input, init);
}
