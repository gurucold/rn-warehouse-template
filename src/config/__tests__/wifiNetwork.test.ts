/**
 * Tests for Android Wi-Fi socket routing and network snapshot helpers (WH-700, src/config/wifiNetwork.ts).
 */
import { Platform } from 'react-native';
import type { NetworkSnapshot } from '../lanTransport';
import type * as WifiNetworkModule from '../wifiNetwork';

interface FakeAnswer {
  status: unknown;
  headers: unknown;
  body: unknown;
}

type RequestArgs = [string, string, string, Record<string, string>, Uint8Array | null];

interface FakeNativeModule {
  current: jest.Mock;
  open: jest.Mock;
  request: jest.Mock<Promise<FakeAnswer>, RequestArgs>;
  cancel: jest.Mock;
  addListener: jest.Mock;
}

interface FakeCacheFile {
  uri: string;
  exists: boolean;
  create: jest.Mock;
  write: jest.Mock<Promise<void>, [Uint8Array]>;
  delete: jest.Mock;
}

const enc = (value: string): Uint8Array => new TextEncoder().encode(value);
const okAnswer = (body: string | Uint8Array = '', headers: [string, string][] = [], status = 200): FakeAnswer => ({
  status,
  headers: enc(JSON.stringify(headers)),
  body: typeof body === 'string' ? enc(body) : body,
});

const originalOS = Platform.OS;
const originalFetch = global.fetch;

function loadWifiModule(options: { os?: 'android' | 'ios'; nativeModule?: FakeNativeModule | null } = {}) {
  const os = options.os ?? 'android';
  const nativeModule = options.nativeModule === undefined ? null : options.nativeModule;
  const createdFiles: FakeCacheFile[] = [];
  let onChangeHandler: ((event: { network: unknown }) => void) | null = null;
  const removeSubscription = jest.fn();

  if (nativeModule && !nativeModule.addListener.getMockImplementation()) {
    nativeModule.addListener.mockImplementation((_event: string, listener: (event: { network: unknown }) => void) => {
      onChangeHandler = listener;
      return { remove: removeSubscription };
    });
  }

  const requireOptionalNativeModule = jest.fn(() => nativeModule);
  let mod!: typeof WifiNetworkModule;

  jest.isolateModules(() => {
    const rn = require('react-native') as { Platform: { OS: string } };
    rn.Platform.OS = os;
    jest.doMock('expo', () => ({ requireOptionalNativeModule }));
    jest.doMock('expo-file-system', () => ({
      Paths: { cache: 'file:///cache/' },
      File: jest.fn((dir: string, name: string) => {
        const file: FakeCacheFile = {
          uri: `${dir}${name}`,
          exists: false,
          create: jest.fn(() => {
            file.exists = true;
          }),
          write: jest.fn<Promise<void>, [Uint8Array]>(async () => {
            file.exists = true;
          }),
          delete: jest.fn(() => {
            file.exists = false;
          }),
        };
        createdFiles.push(file);
        return file;
      }),
    }));
    mod = require('../wifiNetwork') as typeof WifiNetworkModule;
  });

  return {
    mod,
    requireOptionalNativeModule,
    createdFiles,
    removeSubscription,
    emitChange: (network: unknown = null) => onChangeHandler?.({ network }),
  };
}

function makeNative(overrides: Partial<FakeNativeModule> = {}): FakeNativeModule {
  return {
    current: jest.fn(() => null),
    open: jest.fn(() => true),
    request: jest.fn<Promise<FakeAnswer>, RequestArgs>(async () => okAnswer('ok')),
    cancel: jest.fn(),
    addListener: jest.fn(),
    ...overrides,
  };
}

afterEach(() => {
  Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
  global.fetch = originalFetch;
  jest.clearAllMocks();
});

describe('module presence and network snapshot helpers', () => {
  it('reports hasWifiModule false on iOS without calling requireOptionalNativeModule', () => {
    const { mod, requireOptionalNativeModule } = loadWifiModule({ os: 'ios', nativeModule: makeNative() });
    expect(mod.hasWifiModule()).toBe(false);
    expect(requireOptionalNativeModule).not.toHaveBeenCalled();
    expect(mod.currentWifiNetwork()).toBeNull();
  });

  it('reports hasWifiModule false on Android when native module is absent (pre-A3 build)', () => {
    const { mod, requireOptionalNativeModule } = loadWifiModule({ os: 'android', nativeModule: null });
    expect(mod.hasWifiModule()).toBe(false);
    expect(requireOptionalNativeModule).toHaveBeenCalledWith('WarehouseWifi');
    expect(mod.currentWifiNetwork()).toBeNull();
    const listener = jest.fn();
    const unsub = mod.subscribeWifiNetwork(listener);
    expect(() => unsub()).not.toThrow();
    expect(listener).not.toHaveBeenCalled();
  });

  it('currentWifiNetwork validates shape and falls back to null on invalid values or thrown errors', () => {
    const native = makeNative();
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });
    expect(mod.hasWifiModule()).toBe(true);

    const valid = { type: 'wifi' as const, ipAddress: '192.168.1.25', subnet: '255.255.255.0' };
    native.current.mockReturnValueOnce(valid);
    expect(mod.currentWifiNetwork()).toEqual(valid);

    const eth = { type: 'ethernet' as const, ipAddress: '10.0.0.12', subnet: '255.255.0.0' };
    native.current.mockReturnValueOnce(eth);
    expect(mod.currentWifiNetwork()).toEqual(eth);

    for (const bad of [
      null,
      undefined,
      'wifi',
      42,
      { type: 'cellular', ipAddress: '10.0.0.1', subnet: '255.0.0.0' },
      { type: 'wifi', ipAddress: 123, subnet: '255.255.255.0' },
      { type: 'wifi', ipAddress: '192.168.1.25' },
    ]) {
      native.current.mockReturnValueOnce(bad);
      expect(mod.currentWifiNetwork()).toBeNull();
    }

    native.current.mockImplementationOnce(() => {
      throw new Error('native boom');
    });
    expect(mod.currentWifiNetwork()).toBeNull();
  });

  it('subscribeWifiNetwork forwards onChange, removes listener on unsubscribe, and tolerates native errors', () => {
    const native = makeNative();
    const { mod, emitChange, removeSubscription } = loadWifiModule({ os: 'android', nativeModule: native });
    const listener = jest.fn();
    const unsub = mod.subscribeWifiNetwork(listener);
    expect(native.addListener).toHaveBeenCalledWith('onChange', expect.any(Function));
    emitChange({ type: 'wifi', ipAddress: '192.168.1.25', subnet: '255.255.255.0' });
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
    expect(removeSubscription).toHaveBeenCalledTimes(1);

    native.addListener.mockImplementationOnce(() => {
      throw new Error('addListener failed');
    });
    const safeUnsub = mod.subscribeWifiNetwork(jest.fn());
    expect(() => safeUnsub()).not.toThrow();
  });

  it('withWifiAside preserves wifi/ethernet or missing aside, and substitutes aside for cellular/none/unknown', () => {
    const { mod } = loadWifiModule({ os: 'android', nativeModule: null });
    const aside = { type: 'wifi' as const, ipAddress: '192.168.1.25', subnet: '255.255.255.0' };
    const wifi: NetworkSnapshot = { connected: true, type: 'wifi', ipAddress: '192.168.1.99', subnet: '255.255.255.0' };
    const ethernet: NetworkSnapshot = { connected: true, type: 'ethernet', ipAddress: '10.0.0.2', subnet: '255.255.255.0' };
    const cellular: NetworkSnapshot = { connected: true, type: 'cellular', ipAddress: null, subnet: null };
    const none: NetworkSnapshot = { connected: false, type: 'none', ipAddress: null, subnet: null };
    const unknown: NetworkSnapshot = { connected: null, type: 'unknown', ipAddress: null, subnet: null };

    expect(mod.withWifiAside(wifi, aside)).toBe(wifi);
    expect(mod.withWifiAside(ethernet, aside)).toBe(ethernet);
    expect(mod.withWifiAside(cellular, null)).toBe(cellular);
    expect(mod.withWifiAside(none, null)).toBe(none);

    const expectedAside = { connected: true, type: 'wifi', ipAddress: '192.168.1.25', subnet: '255.255.255.0' };
    expect(mod.withWifiAside(cellular, aside)).toEqual(expectedAside);
    expect(mod.withWifiAside(none, aside)).toEqual(expectedAside);
    expect(mod.withWifiAside(unknown, aside)).toEqual(expectedAside);
  });
});

describe('localFetch routing', () => {
  it.each([
    'http://192.168.1.40:8080/functions/v1/hello',
    'http://10.0.0.5:8080/rest/v1/items',
    'http://172.16.0.1:8080/functions/v1/pairing-redeem',
  ])('routes RFC 1918 private HTTP URL %s only through WarehouseWifi, never global fetch', async url => {
    const native = makeNative();
    const fetchSpy = jest.fn(async () => new Response('wrong'));
    global.fetch = fetchSpy as unknown as typeof fetch;
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });

    const res = await mod.localFetch(url);
    expect(await res.text()).toBe('ok');
    expect(native.open).toHaveBeenCalledTimes(1);
    const id = native.open.mock.calls[0][0] as string;
    expect(native.request).toHaveBeenCalledWith(id, url, 'GET', {}, null);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    'https://temp1-api.gurucold.in/functions/v1/hello',
    'http://8.8.8.8:8080/functions/v1/hello',
    'https://192.168.1.40:8080/functions/v1/hello',
  ])('routes non-LAN URL %s through global fetch, never WarehouseWifi', async url => {
    const native = makeNative();
    const fetchSpy = jest.fn(async () => new Response('public'));
    global.fetch = fetchSpy as unknown as typeof fetch;
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });

    const res = await mod.localFetch(url);
    expect(await res.text()).toBe('public');
    expect(fetchSpy).toHaveBeenCalledWith(url, undefined);
    expect(native.open).not.toHaveBeenCalled();
    expect(native.request).not.toHaveBeenCalled();
  });

  it('routes LAN URLs through global fetch when the native module is absent', async () => {
    const fetchSpy = jest.fn(async () => new Response('fallback'));
    global.fetch = fetchSpy as unknown as typeof fetch;
    const { mod } = loadWifiModule({ os: 'android', nativeModule: null });

    const res = await mod.localFetch('http://192.168.1.40:8080/functions/v1/hello');
    expect(await res.text()).toBe('fallback');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects FormData and Blob bodies with Network request failed without falling back to global fetch', async () => {
    const native = makeNative();
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });

    await expect(
      mod.localFetch('http://192.168.1.40:8080/upload', { method: 'POST', body: new FormData() })
    ).rejects.toThrow(new TypeError('Network request failed'));
    await expect(
      mod.localFetch('http://192.168.1.40:8080/upload', { method: 'POST', body: new Blob(['data']) })
    ).rejects.toThrow(new TypeError('Network request failed'));

    expect(native.open).not.toHaveBeenCalled();
    expect(native.request).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects with Network request failed when module.open returns false', async () => {
    const native = makeNative({ open: jest.fn(() => false) });
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });

    await expect(mod.localFetch('http://192.168.1.40:8080/hello')).rejects.toThrow(new TypeError('Network request failed'));
    expect(native.open).toHaveBeenCalledTimes(1);
    expect(native.request).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('localFetch request marshalling and abort handling', () => {
  it('sets default content-type for string body when absent and keeps explicit Content-Type when provided', async () => {
    const native = makeNative();
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });

    await mod.localFetch('http://192.168.1.40:8080/a', { method: 'POST', body: 'hello' });
    expect(native.request.mock.calls[0][3]).toEqual({ 'content-type': 'text/plain;charset=UTF-8' });
    expect(new TextDecoder().decode(native.request.mock.calls[0][4] as Uint8Array)).toBe('hello');

    await mod.localFetch('http://192.168.1.40:8080/b', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"ok":true}',
    });
    expect(native.request.mock.calls[1][3]).toEqual({ 'content-type': 'application/json' });
  });

  it('preserves exact bytes for ArrayBuffer and non-zero-offset Uint8Array subarray', async () => {
    const native = makeNative();
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });

    const ab = new Uint8Array([1, 2, 3, 4]).buffer;
    await mod.localFetch('http://192.168.1.40:8080/ab', { method: 'POST', body: ab });
    expect(Array.from(native.request.mock.calls[0][4] as Uint8Array)).toEqual([1, 2, 3, 4]);

    const backing = new Uint8Array([9, 10, 20, 30, 99]);
    const slice = backing.subarray(1, 4);
    await mod.localFetch('http://192.168.1.40:8080/slice', { method: 'POST', body: slice });
    expect(Array.from(native.request.mock.calls[1][4] as Uint8Array)).toEqual([10, 20, 30]);
  });

  it('normalizes Headers, tuple array, and plain object headers while preserving empty User-Agent', async () => {
    const native = makeNative();
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });

    await mod.localFetch('http://192.168.1.40:8080/h1', { headers: new Headers({ 'X-One': '1', 'User-Agent': '' }) });
    expect(native.request.mock.calls[0][3]).toEqual({ 'x-one': '1', 'user-agent': '' });

    await mod.localFetch('http://192.168.1.40:8080/h2', { headers: [['X-Two', '2'], ['User-Agent', '']] });
    expect(native.request.mock.calls[1][3]).toEqual({ 'x-two': '2', 'user-agent': '' });

    await mod.localFetch('http://192.168.1.40:8080/h3', { headers: { 'X-Three': '3', 'User-Agent': '' } });
    expect(native.request.mock.calls[2][3]).toEqual({ 'x-three': '3', 'user-agent': '' });
  });

  it('rejects already-aborted signal with AbortError before opening or requesting', async () => {
    const native = makeNative();
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });
    const controller = new AbortController();
    controller.abort();

    await expect(mod.localFetch('http://192.168.1.40:8080/hello', { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(native.open).not.toHaveBeenCalled();
    expect(native.request).not.toHaveBeenCalled();
  });

  it('cancels the native request and rejects AbortError on mid-flight abort', async () => {
    const native = makeNative({
      request: jest.fn<Promise<FakeAnswer>, RequestArgs>(() => new Promise<FakeAnswer>(() => undefined)),
    });
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });
    const controller = new AbortController();

    const promise = mod.localFetch('http://192.168.1.40:8080/slow', { signal: controller.signal });
    // Yield so viaModule runs module.open and attaches the abort listener before aborting.
    await Promise.resolve();
    const id = native.open.mock.calls[0][0] as string;
    controller.abort();

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(native.cancel).toHaveBeenCalledWith(id);
  });
});

describe('localFetch response decoding', () => {
  it('decodes non-ASCII UTF-8 Gujarati text faithfully across text(), json(), clone().text(), and clone().json()', async () => {
    const label = 'ગુરુ કોલ્ડ સ્ટોરેજ ₹500 — આલુ';
    const payload = JSON.stringify({ label });
    const native = makeNative({
      request: jest.fn<Promise<FakeAnswer>, RequestArgs>(async () => okAnswer(payload, [['content-type', 'application/json']])),
    });
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });

    const res1 = await mod.localFetch('http://192.168.1.40:8080/gu');
    const c1 = res1.clone();
    expect(await res1.text()).toBe(payload);
    expect(await c1.text()).toBe(payload);

    const res2 = await mod.localFetch('http://192.168.1.40:8080/gu');
    const c2 = res2.clone();
    expect(await res2.json()).toEqual({ label });
    expect(await c2.json()).toEqual({ label });
  });

  it('strips UTF-8 BOM from text(), json(), and clone().json()', async () => {
    const jsonBytes = enc('{"ok":true}');
    const bomBytes = new Uint8Array([0xef, 0xbb, 0xbf, ...jsonBytes]);
    const native = makeNative({
      request: jest.fn<Promise<FakeAnswer>, RequestArgs>(async () => okAnswer(bomBytes, [['content-type', 'application/json']])),
    });
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });

    const res1 = await mod.localFetch('http://192.168.1.40:8080/bom');
    expect(await res1.text()).toBe('{"ok":true}');

    const res2 = await mod.localFetch('http://192.168.1.40:8080/bom');
    const c2 = res2.clone();
    expect(await res2.json()).toEqual({ ok: true });
    expect(await c2.json()).toEqual({ ok: true });
  });

  it.each([204, 205, 304])('returns a valid Response for bodiless status %i without throwing', async status => {
    const native = makeNative({
      request: jest.fn<Promise<FakeAnswer>, RequestArgs>(async () => okAnswer('', [], status)),
    });
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });

    const res = await mod.localFetch('http://192.168.1.40:8080/empty');
    expect(res.status).toBe(status);
    expect(await res.text()).toBe('');
  });

  it.each<[string, FakeAnswer]>([
    ['status 199', okAnswer('', [], 199)],
    ['status 600', okAnswer('', [], 600)],
    ['non-number status', { status: '200', headers: enc('[]'), body: new Uint8Array() }],
    ['non-Uint8Array headers', { status: 200, headers: '[]', body: new Uint8Array() }],
    ['non-Uint8Array body', { status: 200, headers: enc('[]'), body: 'hi' }],
    ['malformed headers JSON', { status: 200, headers: enc('{bad'), body: new Uint8Array() }],
    ['non-array headers JSON', { status: 200, headers: enc('{}'), body: new Uint8Array() }],
    ['non-pair header entry', { status: 200, headers: enc('[["x-a"]]'), body: new Uint8Array() }],
    ['non-string header value', { status: 200, headers: enc('[["x-a", 1]]'), body: new Uint8Array() }],
  ])('rejects invalid native answer (%s) with Network request failed', async (_label, answer) => {
    const native = makeNative({ request: jest.fn<Promise<FakeAnswer>, RequestArgs>(async () => answer) });
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });

    await expect(mod.localFetch('http://192.168.1.40:8080/bad')).rejects.toThrow(new TypeError('Network request failed'));
  });

  it('preserves multi-value header pairs in response.headers', async () => {
    const native = makeNative({
      request: jest.fn<Promise<FakeAnswer>, RequestArgs>(async () => okAnswer('', [['x-a', '1'], ['x-a', '2']])),
    });
    const { mod } = loadWifiModule({ os: 'android', nativeModule: native });

    const res = await mod.localFetch('http://192.168.1.40:8080/headers');
    expect(res.headers.get('x-a')).toBe('1, 2');
  });

  it('blob() writes bytes to cache File, fetches file.uri, returns Blob, and deletes temp file on success and failure', async () => {
    const body = new Uint8Array([1, 2, 3, 4]);
    const native = makeNative({ request: jest.fn<Promise<FakeAnswer>, RequestArgs>(async () => okAnswer(body)) });
    const { mod, createdFiles } = loadWifiModule({ os: 'android', nativeModule: native });
    const fakeBlob = new Blob([body], { type: 'application/octet-stream' });
    const fetchSpy = jest.fn(async () => ({ blob: async () => fakeBlob }));
    global.fetch = fetchSpy as unknown as typeof fetch;

    const okRes = await mod.localFetch('http://192.168.1.40:8080/file');
    const resultBlob = await okRes.blob();
    expect(resultBlob).toBe(fakeBlob);
    expect(createdFiles).toHaveLength(1);
    expect(createdFiles[0].create).toHaveBeenCalledTimes(1);
    expect(Array.from(createdFiles[0].write.mock.calls[0][0])).toEqual([1, 2, 3, 4]);
    expect(fetchSpy).toHaveBeenCalledWith(createdFiles[0].uri);
    expect(createdFiles[0].delete).toHaveBeenCalledTimes(1);

    fetchSpy.mockRejectedValueOnce(new Error('disk read failed'));
    const failRes = await mod.localFetch('http://192.168.1.40:8080/file-fail');
    await expect(failRes.blob()).rejects.toThrow('disk read failed');
    expect(createdFiles).toHaveLength(2);
    expect(createdFiles[1].delete).toHaveBeenCalledTimes(1);
  });
});
