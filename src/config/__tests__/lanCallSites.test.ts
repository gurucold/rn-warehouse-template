// The warehouse network path (WS-L) rewrites the host of canonical-origin URLs at the places that send
// or follow one, and nowhere else. This file lists those places. It fails when one of them loses its
// call, and when a new place appears: a new `fetch`, native download, signed-URL builder or cleartext URL
// has to be looked at against src/config/lanTransport.ts before it is added here.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getConnectionPath, noteNetworkState, resetLanTransport, setLanContext, transportFetch } from '../lanTransport';
import { OTHER_WIFI_SAME_RANGE, onWarehouseWifi } from '@/tests/helpers/lanNetwork';
import { installLanKey, removeLanKey, signingLan } from '@/tests/helpers/lanSigning';

let mockSignedFails = false;
jest.mock('@/config/supabaseConfig', () => {
  const client = {
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string) =>
          mockSignedFails
            ? { data: null, error: new Error('no') }
            : { data: { signedUrl: `https://facility.invalid/storage/v1/object/sign/${bucket}/${path}?token=abc` }, error: null },
      }),
    },
  };
  return {
    beginOperatorMutation: () => jest.fn(),
    getCurrentConfig: () => ({ url: 'https://facility.invalid' }),
    getAuthenticatedClient: async () => client,
    getSupabaseWithJWT: async () => client,
    getSupabaseClient: () => client,
  };
});
jest.mock('expo-image-manipulator', () => ({ SaveFormat: { WEBP: 'webp' }, manipulateAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: jest.fn() }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-crypto', () => {
  const nodeCrypto = jest.requireActual('node:crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: jest.fn(),
    digest: async (_algorithm: string, data: Uint8Array) => {
      const out = nodeCrypto.createHash('sha256').update(Buffer.from(data.buffer, data.byteOffset, data.byteLength)).digest();
      return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
    },
    getRandomBytesAsync: async (count: number) => new Uint8Array(nodeCrypto.randomBytes(count)),
    randomUUID: jest.fn(),
  };
});

const root = join(__dirname, '..', '..', '..');
const sourceFiles = (directory: string): string[] =>
  readdirSync(directory).flatMap(name => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'tests' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
const sources = [...sourceFiles(join(root, 'src')), ...sourceFiles(join(root, 'app'))].map(path => ({
  file: relative(root, path),
  text: readFileSync(path, 'utf8'),
}));
/** The code of a file: block comments and whole-line or trailing `//` comments removed (`http://` is not one). */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const filesWith = (pattern: RegExp) => sources.filter(({ text }) => pattern.test(code(text))).map(({ file }) => file).sort();
/** `code` with the text of string literals emptied: what is left is what the program does, not what it says. */
const bare = (text: string) =>
  code(text).replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, "''");
/** The lines of code that match, as `file: line`: an exemption names the line, never the whole file. */
const linesWith = (pattern: RegExp, strip: (text: string) => string = code) =>
  sources
    .flatMap(({ file, text }) => strip(text).split('\n').filter(line => pattern.test(line)).map(line => `${file}: ${line.trim()}`))
    .sort();
const countIn = (file: string, pattern: RegExp) =>
  (code(sources.find(source => source.file === file)?.text ?? '').match(pattern) ?? []).length;

describe('the places the host is rewritten', () => {
  it('the gated fetch, discovery and the configuration fetch send through the transport, and no one else does', () => {
    expect(filesWith(/\btransportFetch\(/)).toEqual(
      [
        'src/config/lanPhotos.ts', // a photo on the warehouse network: fetched signed, verified, shown from a cache file (WH-133)
        'src/config/lanTransport.ts',
        'src/config/operatorServer.ts',
        'src/config/supabaseConfig.ts',
        'src/services/configService.ts',
        'src/utils/shareDocument.ts', // a document on the warehouse network: fetched signed, verified, then written to the file (WH-133)
      ].sort()
    );
  });

  it('the share download and the signed-URL builders rewrite, and no one else does', () => {
    expect(filesWith(/\bviaCurrentPath\(/)).toEqual(
      [
        'src/config/lanTransport.ts',
        'src/features/dispatch/services/dispatchImageService.ts',
        'src/features/grn/services/grnFormService.ts',
        'src/features/grn/services/imageUploadService.ts',
        'src/hooks/useLanStatus.ts', // a photo already on screen follows the path
        'src/components/CachedImage.tsx', // the links preloadImages prefetches
        'src/components/ImageOverlay.tsx', // the full-screen viewer
        'src/services/dispatch-detail-service.ts',
        'src/services/grn-detail-service.ts',
      ].sort()
    );
  });

  it('the eight signed-URL sites are the only createSignedUrl calls, and each hands its URL to viaCurrentPath', () => {
    const expected: Record<string, number> = {
      'src/features/dispatch/services/dispatchImageService.ts': 2,
      'src/features/grn/services/imageUploadService.ts': 2,
      'src/features/grn/services/grnFormService.ts': 2,
      'src/services/dispatch-detail-service.ts': 1,
      'src/services/grn-detail-service.ts': 1,
    };
    expect(filesWith(/\.createSignedUrl\(/)).toEqual(Object.keys(expected).sort());
    for (const [file, sites] of Object.entries(expected)) {
      expect(countIn(file, /\.createSignedUrl\(/g)).toBe(sites);
      // Each call is followed, in the same function, by the rewrite of what it returned.
      const lines = code(sources.find(source => source.file === file)?.text ?? '').split('\n');
      lines.forEach((line, index) => {
        if (line.includes('.createSignedUrl(')) expect(lines.slice(index, index + 40).join('\n')).toContain('viaCurrentPath(');
      });
    }
    // Direct storage URLs built from the client URL (the fallbacks of the two photo services) are rewritten too.
    for (const file of ['src/features/dispatch/services/dispatchImageService.ts', 'src/features/grn/services/imageUploadService.ts'])
      expect(countIn(file, /viaCurrentPath\(`\$\{getCurrentConfig\(\)\.url\}\/storage/g)).toBe(2);
  });

  it('the share download is the only native download', () => {
    // photoStore keeps a viewed photo from a link its two callers got from viaCurrentPath (grn- and dispatch-detail-service).
    expect(filesWith(/\.downloadFileAsync\(/)).toEqual(['src/features/phone-copy/photoStore.ts', 'src/utils/shareDocument.ts']);
    expect(filesWith(/\bnoteNativeReadFailed\(/)).toEqual([]);
  });

  it('no other module calls fetch by itself: the central service, local photo files and the transport are the only ones', () => {
    // Exempt by line. A new `fetch(` anywhere else, in a file that already has one included, fails here.
    expect(linesWith(/(^|[^.\w])fetch\(/)).toEqual(
      [
        // the association service, not a facility
        'src/config/centralSession.ts: const response = await fetch(`${config.origin}${path}`, {',
        // the transport itself
        "src/config/lanTransport.ts: fetch(`${lan}${HELLO_PATH}`, { method: 'GET', credentials: 'omit', redirect: 'manual', headers: { 'User-Agent': '' }, signal: controller.signal }),", // WH-700 bare search hello (no cookie, empty User-Agent, no redirect)
        "src/config/lanTransport.ts: fetch(url, { method: 'GET', signal: controller.signal, ...(headers ? { headers } : {}) }),",
        'src/config/lanTransport.ts: const request = fetch(sending.input, { ...sending.init, signal: own.signal });',
        'src/config/lanTransport.ts: return fetch(input, init);',
        // the pairing code of a local-only facility is redeemed at the address in the scanned code (WH-146)
        'src/config/localPairing.ts: const response = await fetch(`${payload.addr}/functions/v1/pairing-redeem`, {',
        // `fetch(uri)` of a photo file on the phone
        'src/features/dispatch/services/dispatchImageService.ts: const response = await fetch(uri);',
        'src/features/grn/services/imageUploadService.ts: const response = await fetch(uri);',
        // WH-543 Q12 / erase: cross-facility kept-session checks and parked-token revocation target each kept facility's own URL, not the active transport
        'src/features/kept-facilities/keptCheck.ts: const response = await fetch(url, { ...init, signal: controller.signal });',
        "src/features/kept-facilities/keptErase.ts: await fetch(`${baseUrl.replace(/\\/$/, '')}/rest/v1/rpc/logout_session`, {",
        // a callback named fetch, not the network
        'src/features/reports/useReportQuery.ts: const result = await fetch();',
      ].sort()
    );
  });

  it('no other way to reach the network: no alias of fetch, global fetch, XMLHttpRequest, expo/fetch, upload task or image prefetch', () => {
    // An alias or a reference to fetch (`const f = fetch`, `fetch.bind`, a parameter named fetch), string text not counted.
    const aliases = linesWith(/(^|[^.\w])fetch\b(?!\s*[(:])/, bare).filter(
      line => !line.startsWith('src/utils/serverText.ts: ') // patterns that read an error message
    );
    expect(aliases).toEqual(
      [
        'app/reports/statement.tsx: const fetch = useCallback(() => getCustomerStatement(customerId), [customerId]);', // a callback named fetch
        "app/reports/statement.tsx: const query = useLiveReport('', fetch, tr(''));",
        'app/reports/temperature-report.tsx: const fetch = useCallback(', // a callback named fetch (calls getReportSensors, or resolves empty while offline)
        'app/reports/temperature-report.tsx: fetch,',
        // a pattern that recognises a network library's user agent ("node-fetch"), not a call (WH-304)
        'src/features/holding/holdingApi.ts: const LOOKS_LIKE_USER_AGENT = /^(okhttp|Dalvik|Mozilla|CFNetwork|Darwin|Expo|axios|node-fetch|undici)\\b/i;',
        'src/features/reports/useLiveReport.ts: const fetchRef = useRef(fetch);',
        'src/features/reports/useLiveReport.ts: fetchRef.current = fetch;',
        'src/features/reports/useReportQuery.ts: fetch,', // the callback named fetch, destructured
        'src/services/configService.ts: private static readonly viaTransport: typeof fetch = (input, init) =>', // a type
        'src/services/configService.ts: fetchImpl: typeof fetch = ConfigService.viaTransport,', // a type
      ].sort()
    );
    expect(linesWith(/\b(?:globalThis|global|window|self)\.fetch\b/, bare)).toEqual([]);
    expect(linesWith(/\bXMLHttpRequest\b/, bare)).toEqual([]);
    expect(linesWith(/\bfrom\s*'expo\/fetch'|require\('expo\/fetch'\)/)).toEqual([]);
    expect(linesWith(/\b(?:uploadAsync|createUploadTask|createDownloadResumable|downloadAsync|downloadFileAsync)\b/, bare)).toEqual([
      'src/features/phone-copy/photoStore.ts: const file = await File.downloadFileAsync(signedUrl, target);', // a link both callers took from viaCurrentPath
      'src/utils/shareDocument.ts: File.downloadFileAsync(url, file, {', // rewritten by viaCurrentPath above
    ]);
    // expo-image downloads what it is given: only the preload helper calls prefetch, with links moved to the path in use.
    expect(linesWith(/\.prefetch\(/, bare)).toEqual(['src/components/CachedImage.tsx: await Image.prefetch(links);']);
  });

  it('the one cleartext URL the app builds comes from lanAddress.ts', () => {
    expect(filesWith(/['"`]http:\/\//)).toEqual(
      [
        'src/config/envConfig.ts', // the development-only http://localhost default and its validation
        'src/config/lanAddress.ts',
        'src/config/sentryConfig.ts', // a base for parsing a relative URL, never requested
      ].sort()
    );
  });
});

describe('the signed-URL helpers on the warehouse network path', () => {
  const PUBLIC = 'https://facility.invalid';
  const LAN = 'http://192.168.1.20:8080';
  const originalFetch = global.fetch;
  const mockSigned = (path: string) => `${PUBLIC}/storage/v1/object/sign/${path}?token=abc`;

  beforeEach(async () => {
    mockSignedFails = false;
    resetLanTransport();
    setLanContext({ canonical: PUBLIC, lan: LAN, instanceId: 'instance-0001' });
    onWarehouseWifi();
    await installLanKey(PUBLIC, 'instance-0001');
    global.fetch = jest.fn(
      signingLan(async (input: RequestInfo | URL) => {
        const url = String(input);
        const answer = (path: 'lan' | 'public', body: unknown) =>
          ({ ok: true, status: 200, headers: { get: (name: string) => (name.toLowerCase() === 'x-warehouse-path' ? path : null) }, json: async () => body, clone: () => answer(path, body) }) as unknown as Response;
        if (url.startsWith(PUBLIC)) throw new TypeError('Network request failed');
        return answer('lan', url.endsWith('/get-public-config') ? { success: true, data: { instanceId: 'instance-0001' } } : 'Hello');
      }, LAN)
    ) as unknown as typeof fetch;
  });
  afterEach(() => {
    removeLanKey();
    global.fetch = originalFetch;
    resetLanTransport();
  });

  it('always give a link on the public address, also on the warehouse network path (WH-133: a native loader cannot sign)', async () => {
    const { getImageSignedUrl } = require('@/features/grn/services/imageUploadService');
    const { getDispatchImageSignedUrl } = require('@/features/dispatch/services/dispatchImageService');
    expect(await getImageSignedUrl('a/b.jpg')).toBe(mockSigned('grn-images/a/b.jpg'));
    await transportFetch(`${PUBLIC}/rest/v1/items`, undefined, { read: true });
    expect(getConnectionPath()).toBe('lan');
    const lan = (path: string) => mockSigned(path).replace(PUBLIC, LAN);
    expect(await getImageSignedUrl('a/b.jpg')).toBe(mockSigned('grn-images/a/b.jpg'));
    expect(await getDispatchImageSignedUrl('c/d.jpg')).toBe(mockSigned('dispatch-images/c/d.jpg'));
    // A link already on the public address is left as it is, and one on the LAN address (saved by an older app) comes back on the public one.
    expect(await getImageSignedUrl(mockSigned('grn-images/x.jpg'))).toBe(mockSigned('grn-images/x.jpg'));
    expect(await getImageSignedUrl(lan('grn-images/x.jpg'))).toBe(mockSigned('grn-images/x.jpg'));
    // Back on the public path (a change of network), a link that was signed on the LAN address comes back on the public one (review L6).
    noteNetworkState(OTHER_WIFI_SAME_RANGE);
    expect(getConnectionPath()).toBe('public');
    expect(await getImageSignedUrl(lan('grn-images/x.jpg'))).toBe(mockSigned('grn-images/x.jpg'));
    expect(await getDispatchImageSignedUrl(lan('dispatch-images/y.jpg'))).toBe(mockSigned('dispatch-images/y.jpg'));
    await transportFetch(`${PUBLIC}/rest/v1/items`, undefined, { read: true });
    expect(getConnectionPath()).toBe('lan');
    // The fallbacks that build a storage URL from the client URL stay on the public address too.
    mockSignedFails = true;
    const quiet = ['log', 'warn', 'error'].map(method => jest.spyOn(console, method as 'log').mockImplementation(() => {}));
    jest.useFakeTimers();
    try {
      const grn = getImageSignedUrl('a/b.jpg'); // three attempts, half a second and one second apart
      await jest.advanceTimersByTimeAsync(2000);
      expect(await grn).toBe(`${PUBLIC}/storage/v1/object/grn-images/a/b.jpg`);
      expect(await getDispatchImageSignedUrl('c/d.jpg')).toBe(`${PUBLIC}/storage/v1/object/dispatch-images/c/d.jpg`);
    } finally {
      jest.useRealTimers();
      quiet.forEach(spy => spy.mockRestore());
    }
  });
});
