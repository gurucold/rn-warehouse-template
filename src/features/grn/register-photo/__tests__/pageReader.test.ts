/**
 * Network reader and server error code mapping for `read-grn-page` (WH-706, criteria 7, 8, 13).
 */
const mockFetch = jest.fn();
const mockGetAuthTokenString = jest.fn();
const mockServerReachable = jest.fn();
const mockPageItemsOf = jest.fn();
const mockLogWarn = jest.fn();

jest.mock('expo-file-system', () => ({
  File: class MockFile {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    async arrayBuffer() {
      return new ArrayBuffer(8);
    }
  },
}));

jest.mock('@/config/supabaseConfig', () => ({
  createAuthenticatedFetch: () => mockFetch,
  getCurrentConfig: () => ({ url: 'https://facility.example.test' }),
}));

jest.mock('@/utils/authTokenUtils', () => ({
  getAuthTokenString: () => mockGetAuthTokenString(),
}));

jest.mock('@/utils/logger', () => ({
  createLogger: () => ({
    warn: (...args: unknown[]) => mockLogWarn(...args),
    error: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('../serverReachable', () => ({
  serverReachable: () => mockServerReachable(),
}));

jest.mock('../pageItems', () => ({
  pageItemsOf: (...args: unknown[]) => mockPageItemsOf(...args),
}));

import { pageReader } from '../pageReader';

const validReading = () => ({
  grnNumber: { value: 'Z0401', read: null, marks: [] },
  date: { value: '2026-12-22', read: null, marks: [] },
  vehicle: { value: null, read: null, marks: [] },
  remarks: { value: null, read: null, marks: [] },
  customer: { value: null, name: null, read: null, marks: [], choices: [] },
  sender: { value: null, name: null, read: null, marks: [], choices: [] },
  supervisor: { value: null, name: null, read: null, marks: [], choices: [] },
  hasThrough: false,
  headingItem: null,
  lines: [],
  pageTotal: null,
});

const jsonResponse = (status: number, body: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }) as unknown as Response;

beforeEach(() => {
  jest.clearAllMocks();
  mockGetAuthTokenString.mockResolvedValue('tok-fictional');
  mockServerReachable.mockResolvedValue(true);
  mockPageItemsOf.mockResolvedValue(new Map());
});

afterEach(() => {
  jest.useRealTimers();
});

describe('pageReader', () => {
  it.each([
    ['REGISTER_PHOTO_OFF', 503, 'failed'],
    ['NOT_ALLOWED', 403, 'notAllowed'],
    ['PHOTO_REFUSED', 413, 'photoRefused'],
    ['LIMIT_PERSON', 429, 'limitPerson'],
    ['LIMIT_FACILITY', 503, 'limitFacility'],
    ['SERVER_NO_INTERNET', 503, 'serverNoInternet'],
    ['TOOK_TOO_LONG', 504, 'tookTooLong'],
    ['UNREADABLE', 422, 'unreadable'],
    ['NOT_A_PAGE', 422, 'notAPage'],
    ['SEVERAL_GRNS', 422, 'severalGrns'],
    ['READ_FAILED', 502, 'failed'],
    ['SOME_FUTURE_CODE', 500, 'failed'],
  ])('maps server code %s (%i) to failure %s without leaking raw server text', async (code, status, expected) => {
    const secretError = 'anthropic-internal-secret-error-text';
    mockFetch.mockResolvedValueOnce(jsonResponse(status, { success: false, code, error: secretError }));

    const stop = new AbortController();
    const outcome = await pageReader('file:///page.jpg')(stop.signal);

    expect(outcome).toEqual({ kind: 'failed', failure: expected });
    expect(JSON.stringify(outcome)).not.toContain(secretError);
    expect(JSON.stringify(mockLogWarn.mock.calls)).not.toContain(secretError);
  });

  it('maps invalid JSON response to failed', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token');
      },
    } as unknown as Response);

    const outcome = await pageReader('file:///page.jpg')(new AbortController().signal);
    expect(outcome).toEqual({ kind: 'failed', failure: 'failed' });
  });

  it('maps network error to noConnection', async () => {
    mockFetch.mockRejectedValueOnce(new TypeError('Network request failed'));

    const outcome = await pageReader('file:///page.jpg')(new AbortController().signal);
    expect(outcome).toEqual({ kind: 'failed', failure: 'noConnection' });
  });

  it('maps missing auth token using serverReachable', async () => {
    mockGetAuthTokenString.mockResolvedValueOnce(null);
    mockServerReachable.mockResolvedValueOnce(false);
    expect(await pageReader('file:///page.jpg')(new AbortController().signal)).toEqual({ kind: 'failed', failure: 'noConnection' });

    mockGetAuthTokenString.mockResolvedValueOnce(null);
    mockServerReachable.mockResolvedValueOnce(true);
    expect(await pageReader('file:///page.jpg')(new AbortController().signal)).toEqual({ kind: 'failed', failure: 'failed' });
  });

  it('gives up after 65 s with tookTooLong', async () => {
    jest.useFakeTimers();
    mockFetch.mockImplementationOnce(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );

    const promise = pageReader('file:///page.jpg')(new AbortController().signal);
    await jest.advanceTimersByTimeAsync(65_000);
    await expect(promise).resolves.toEqual({ kind: 'failed', failure: 'tookTooLong' });
  });

  it('returns stopped when caller aborts before response arrives', async () => {
    let resolveFetch: (r: Response) => void = () => undefined;
    let fetchStarted: () => void = () => undefined;
    const started = new Promise<void>(r => (fetchStarted = r));
    mockFetch.mockImplementationOnce(
      () =>
        new Promise<Response>(r => {
          resolveFetch = r;
          fetchStarted();
        })
    );

    const stop = new AbortController();
    const promise = pageReader('file:///page.jpg')(stop.signal);
    await started;
    stop.abort();
    resolveFetch(jsonResponse(200, { success: true, reading: validReading() }));

    await expect(promise).resolves.toEqual({ kind: 'stopped' });
  });

  it('does not send the photo twice when retrying after pageItemsOf fails', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(200, { success: true, reading: validReading() }));
    mockPageItemsOf.mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValueOnce(new Map());

    const read = pageReader('file:///page.jpg');
    expect(await read(new AbortController().signal)).toEqual({ kind: 'failed', failure: 'noConnection' });

    const second = await read(new AbortController().signal);
    expect(second.kind).toBe('read');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('retries once with a renewed sign-in after 401 and succeeds when retry returns 200', async () => {
    mockGetAuthTokenString.mockResolvedValueOnce('tok-expired').mockResolvedValueOnce('tok-renewed');
    mockFetch
      .mockResolvedValueOnce(jsonResponse(401, { success: false, code: 'UNAUTHORIZED' }))
      .mockResolvedValueOnce(jsonResponse(200, { success: true, reading: validReading() }));

    const outcome = await pageReader('file:///page.jpg')(new AbortController().signal);

    expect(outcome.kind).toBe('read');
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[0][1].headers.Authorization).toBe('Bearer tok-expired');
    expect(mockFetch.mock.calls[1][1].headers.Authorization).toBe('Bearer tok-renewed');
  });

  it('returns failed without looping when the 401 retry also returns 401', async () => {
    mockGetAuthTokenString.mockResolvedValueOnce('tok-expired').mockResolvedValueOnce('tok-renewed');
    mockFetch
      .mockResolvedValueOnce(jsonResponse(401, { success: false, code: 'UNAUTHORIZED' }))
      .mockResolvedValueOnce(jsonResponse(401, { success: false, code: 'UNAUTHORIZED' }));

    const outcome = await pageReader('file:///page.jpg')(new AbortController().signal);

    expect(outcome).toEqual({ kind: 'failed', failure: 'failed' });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('does not retry after 401 when the abort signal fires before the retry', async () => {
    const stop = new AbortController();
    mockGetAuthTokenString.mockResolvedValueOnce('tok-expired').mockImplementationOnce(async () => {
      stop.abort();
      return 'tok-renewed';
    });
    mockFetch.mockResolvedValueOnce(jsonResponse(401, { success: false, code: 'UNAUTHORIZED' }));

    const outcome = await pageReader('file:///page.jpg')(stop.signal);

    expect(outcome).toEqual({ kind: 'stopped' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
