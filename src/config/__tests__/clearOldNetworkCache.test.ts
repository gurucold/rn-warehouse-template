/**
 * WH-768: one-time cleanup of Android's old OkHttp network cache (`<cache>/http-cache`).
 *
 * Verifies:
 *  - Android deletes ONLY `<cache>/http-cache` (never parent cache, document dir, offline DB, unsent queue or photos)
 *  - Done marker (`<document>/http-cache-cleared`) is written strictly after deletion succeeds, so a second start skips it
 *  - When deletion fails/throws, startup does not crash, the marker is NOT written, and the next start retries and succeeds
 *  - Non-Android (iOS) does not delete anything and does not write the marker
 */

const MOCK_CACHE_URI = 'file:///data/user/0/app.fictional/cache';
const MOCK_DOCUMENT_URI = 'file:///data/user/0/app.fictional/files';

const mockOps: string[] = [];
const mockCreatedFiles: string[] = [];
const mockDeletedDirs: string[] = [];
const mockExistingDirs = new Set<string>();
const mockExistingFiles = new Set<string>();
const mockWarn = jest.fn();
let mockDeleteError: Error | null = null;

jest.mock('expo-file-system', () => ({
  Paths: {
    cache: 'file:///data/user/0/app.fictional/cache',
    document: 'file:///data/user/0/app.fictional/files',
  },
  Directory: class MockDirectory {
    readonly uri: string;
    constructor(parent: string, name: string) {
      this.uri = `${parent}/${name}`;
      mockOps.push(`dir:${this.uri}`);
    }
    get exists(): boolean {
      return mockExistingDirs.has(this.uri);
    }
    delete(): void {
      mockOps.push(`delete:${this.uri}`);
      if (mockDeleteError) throw mockDeleteError;
      mockDeletedDirs.push(this.uri);
      mockExistingDirs.delete(this.uri);
    }
  },
  File: class MockFile {
    readonly uri: string;
    constructor(parent: string, name: string) {
      this.uri = `${parent}/${name}`;
      mockOps.push(`file:${this.uri}`);
    }
    get exists(): boolean {
      return mockExistingFiles.has(this.uri);
    }
    create(): void {
      mockOps.push(`create:${this.uri}`);
      mockCreatedFiles.push(this.uri);
      mockExistingFiles.add(this.uri);
    }
  },
}));

jest.mock('@/utils/logger', () => ({
  createLogger: () => ({ warn: (...args: unknown[]) => mockWarn(...args) }),
  loggableError: (error: unknown) => (error instanceof Error ? { name: error.name, message: error.message } : error),
}));

let mockPlatformOs: 'android' | 'ios' = 'android';

function setPlatform(os: 'android' | 'ios'): void {
  mockPlatformOs = os;
}

function runFreshImport(): void {
  jest.isolateModules(() => {
    const rn = require('react-native') as { Platform: { OS: string } };
    Object.defineProperty(rn.Platform, 'OS', { configurable: true, value: mockPlatformOs });
    require('../clearOldNetworkCache');
  });
}

beforeEach(() => {
  mockOps.length = 0;
  mockCreatedFiles.length = 0;
  mockDeletedDirs.length = 0;
  mockExistingDirs.clear();
  mockExistingFiles.clear();
  mockDeleteError = null;
  mockWarn.mockClear();
  setPlatform('android');
});

describe('clearOldNetworkCache (WH-768)', () => {
  it('deletes only <cache>/http-cache on Android, writes the marker after success, and skips on second start', () => {
    const httpCache = `${MOCK_CACHE_URI}/http-cache`;
    const phoneCopy = `${MOCK_DOCUMENT_URI}/SQLite/phone-copy.db`;
    const unsentQueue = `${MOCK_DOCUMENT_URI}/unsent-queue.json`;
    const photos = `${MOCK_DOCUMENT_URI}/phone-copy-photos`;
    const marker = `${MOCK_DOCUMENT_URI}/http-cache-cleared`;

    mockExistingDirs.add(MOCK_CACHE_URI);
    mockExistingDirs.add(httpCache);
    mockExistingDirs.add(MOCK_DOCUMENT_URI);
    mockExistingDirs.add(photos);
    mockExistingFiles.add(phoneCopy);
    mockExistingFiles.add(unsentQueue);

    runFreshImport();

    // Only the exact http-cache directory is deleted — nothing else touched.
    expect(mockDeletedDirs).toEqual([httpCache]);
    expect(mockExistingDirs.has(httpCache)).toBe(false);
    expect(mockExistingDirs.has(MOCK_CACHE_URI)).toBe(true);
    expect(mockExistingDirs.has(MOCK_DOCUMENT_URI)).toBe(true);
    expect(mockExistingDirs.has(photos)).toBe(true);
    expect(mockExistingFiles.has(phoneCopy)).toBe(true);
    expect(mockExistingFiles.has(unsentQueue)).toBe(true);

    // Marker is written strictly AFTER delete succeeds.
    expect(mockCreatedFiles).toEqual([marker]);
    expect(mockOps.indexOf(`delete:${httpCache}`)).toBeGreaterThanOrEqual(0);
    expect(mockOps.indexOf(`create:${marker}`)).toBeGreaterThan(mockOps.indexOf(`delete:${httpCache}`));

    // Second startup sees the marker and does nothing.
    mockOps.length = 0;
    mockDeletedDirs.length = 0;
    mockCreatedFiles.length = 0;
    mockExistingDirs.add(httpCache);

    runFreshImport();

    expect(mockDeletedDirs).toEqual([]);
    expect(mockCreatedFiles).toEqual([]);
    expect(mockExistingDirs.has(httpCache)).toBe(true);
  });

  it('writes the done marker when <cache>/http-cache is already absent on Android', () => {
    const marker = `${MOCK_DOCUMENT_URI}/http-cache-cleared`;

    runFreshImport();

    expect(mockDeletedDirs).toEqual([]);
    expect(mockCreatedFiles).toEqual([marker]);
  });

  it('does not write the marker or crash when deletion fails, and retries successfully on the next start', () => {
    const httpCache = `${MOCK_CACHE_URI}/http-cache`;
    const marker = `${MOCK_DOCUMENT_URI}/http-cache-cleared`;

    mockExistingDirs.add(httpCache);
    mockDeleteError = new Error('Permission denied');

    expect(() => runFreshImport()).not.toThrow();

    expect(mockDeletedDirs).toEqual([]);
    expect(mockCreatedFiles).toEqual([]);
    expect(mockExistingFiles.has(marker)).toBe(false);
    expect(mockExistingDirs.has(httpCache)).toBe(true);
    expect(mockWarn).toHaveBeenCalledTimes(1);

    // Next start succeeds and writes the marker.
    mockDeleteError = null;
    mockOps.length = 0;

    runFreshImport();

    expect(mockDeletedDirs).toEqual([httpCache]);
    expect(mockCreatedFiles).toEqual([marker]);
    expect(mockExistingFiles.has(marker)).toBe(true);
    expect(mockExistingDirs.has(httpCache)).toBe(false);
  });

  it('does nothing on iOS: never deletes the cache folder and never writes the marker', () => {
    setPlatform('ios');
    const httpCache = `${MOCK_CACHE_URI}/http-cache`;
    const marker = `${MOCK_DOCUMENT_URI}/http-cache-cleared`;
    mockExistingDirs.add(httpCache);

    runFreshImport();

    expect(mockOps).toEqual([]);
    expect(mockDeletedDirs).toEqual([]);
    expect(mockCreatedFiles).toEqual([]);
    expect(mockExistingDirs.has(httpCache)).toBe(true);
    expect(mockExistingFiles.has(marker)).toBe(false);
  });
});
