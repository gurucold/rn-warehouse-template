/**
 * WH-456 part 2: GRN details read from the phone copy open at once; a photo not kept on the phone is an empty frame, and its
 * link fills the frame when it arrives (`getGRNDetails` answers `photoLinks`, the details screen applies each link with
 * `withPhotoLink`). A failed or never-arriving link leaves only that frame empty, with no error. The server read still waits
 * for its links. The links are asked for outside the copy's transaction (WH-455 deadlock).
 *
 * Real: the details screen and its tabs, `getGRNDetails`, the sync engine, the copy, the photo store. Faked at the edge: the
 * server's answers, the storage's signed links (answered when a test says so), the phone's files and native modules. The
 * harness is detailsCopyScreens.test.tsx's.
 */
import React from 'react';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { configureStore } from '@reduxjs/toolkit';
import GRNDetailScreen from '../../../../app/grn-details/[id]';
import * as engine from '@/features/phone-copy/syncEngine';
import * as copyDb from '@/features/phone-copy/copyDb';
import { getGRNDetails, withPhotoLink, type RpcGrnDetails } from '@/services/grn-detail-service';
import { env, resetEnv, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { seedWarehouse } from '@/tests/phoneCopy/grnDataset';
import { seedDocuments } from '@/tests/phoneCopy/documentsDataset';
import { saveOperatorServer } from '@/config/operatorServer';
import { resetFacilityCapabilities, setFacilityCapabilities } from '@/config/facilityCapabilities';
import authReducer from '@/store/slices/authSlice';
import themeReducer from '@/store/slices/themeSlice';
import { withGestures } from '@/tests/helpers/gestureRoot';

jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.sqlite(), { virtual: true });
jest.mock('expo-secure-store', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.secureStore());
jest.mock('expo-file-system', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule());
jest.mock('expo-file-system/legacy', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule(), { virtual: true });
// The storage's signed links: each is answered by the test, so a link can be late, failed or never come.
type SignedAnswer = { data: { signedUrl: string } | null; error: { message: string } | null };
const mockLinks = new Map<string, (answer: SignedAnswer) => void>();
const mockAsked: string[] = [];
/** Every link request in the order asked, so a test can answer an old request after a newer one for the same photo. */
const mockAllLinks: Array<{ path: string; answer: (answer: SignedAnswer) => void }> = [];
const mockSign = (path: string) => {
  mockAsked.push(path);
  return new Promise<SignedAnswer>(resolve => { mockLinks.set(path, resolve); mockAllLinks.push({ path, answer: resolve }); });
};
jest.mock('@/config/supabaseConfig', () => {
  const phone = require('@/tests/phoneCopy/phoneEnv');
  const supabase = phone.mockFactories.supabase();
  const client = async () => ({
    rpc: (name: string, args: Record<string, unknown>) => phone.env.feed.rpc(name, args ?? {}),
    from: () => { throw new TypeError('Network request failed'); },
    storage: { from: () => ({ createSignedUrl: (path: string) => mockSign(path) }) },
  });
  return {
    ...supabase,
    getAuthenticatedClient: client,
    getSupabaseClient: client,
    createAuthenticatedFetch: jest.fn(),
    getCurrentConfig: () => ({ url: 'https://warehouse.example.test', anonKey: 'k' }),
    RequestTimeoutError: class RequestTimeoutError extends Error {},
  };
});
jest.mock('@react-native-community/netinfo', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.netinfo());
jest.mock('@/config/lanTransport', () => ({
  ...require('@/tests/phoneCopy/phoneEnv').mockFactories.lan(),
  setLanContext: () => undefined,
  viaCurrentPath: (url: string) => url,
  toCanonicalUrl: (url: string) => url,
}));
// The warehouse-network hook subscribes to the LAN transport, which this harness does not run: a link is shown as it is.
jest.mock('@/hooks/useLanStatus', () => ({ ...jest.requireActual('@/hooks/useLanStatus'), useViaCurrentPath: (url: string) => url }));
jest.mock('@/config/sentryConfig', () => ({ setSentryUser: jest.fn(), clearSentryUser: jest.fn(), captureException: jest.fn(), captureMessage: jest.fn() }));
let mockStore: { getState: () => unknown; subscribe: (l: () => void) => () => void; dispatch: (a: never) => unknown };
jest.mock('@/store', () => ({ get store() { return mockStore; } }));
jest.mock('@/store/hooks', () => {
  const { useSyncExternalStore } = require('react');
  return {
    useAppSelector: (select: (state: unknown) => unknown) =>
      useSyncExternalStore(mockStore.subscribe, () => select(mockStore.getState())),
    useAppDispatch: () => mockStore.dispatch,
    useAppStore: () => mockStore,
  };
});
const mockNet = {
  offline: false,
  listeners: new Set<() => void>(),
  subscribe(listener: () => void) {
    mockNet.listeners.add(listener);
    return () => { mockNet.listeners.delete(listener); };
  },
  set(offline: boolean) {
    mockNet.offline = offline;
    for (const listener of [...mockNet.listeners]) listener();
  },
};
jest.mock('@/hooks/useNetworkStatus', () => {
  const { useSyncExternalStore } = require('react');
  const useOffline = () => useSyncExternalStore(mockNet.subscribe, () => mockNet.offline);
  return { useIsOffline: useOffline, useNetworkStatus: () => ({ isConnected: !useOffline(), type: 'wifi' }) };
});
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
  useRouter: () => ({ replace: jest.fn(), back: jest.fn(), push: jest.fn() }),
  Stack: { Screen: (props: object) => { const { StackScreenMock } = require('@/tests/helpers/stackScreenMock'); return <StackScreenMock {...props} />; } },
  useFocusEffect: require('@/tests/components/focusHarness').useFocusEffect,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('react-native-paper', () => ({ Portal: ({ children }: { children?: React.ReactNode }) => children, Snackbar: () => null, ActivityIndicator: 'ActivityIndicator' }));
jest.mock('@shopify/flash-list', () => require('@/tests/helpers/flashListMock'));
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canCreate: true, canUpdate: true, canDelete: true, isCustomer: false }) }));
jest.mock('@/hooks/useRoleBasedAccess', () => ({ useRoleBasedAccess: () => ({ role: 'admin', canManageOrders: true, assignedCustomerIds: [] }) }));
jest.mock('@/hooks/useBackHandler', () => ({ useBackHandler: jest.fn() }));
jest.mock('@/hooks/useCanPrint', () => ({ useCanPrint: () => true }));
jest.mock('@/components/ImageOverlay', () => ({ ImageOverlay: () => null }));
jest.mock('@/components/PrintRangeDialog', () => ({ PrintRangeDialog: () => null }));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/config/nativeHandoff', () => ({ withNativeHandoff: (fn: () => unknown) => fn() }));
jest.mock('expo-image-picker', () => ({ requestMediaLibraryPermissionsAsync: jest.fn(), launchImageLibraryAsync: jest.fn() }));
jest.mock('expo-image', () => ({ Image: (props: object) => require('react').createElement('ExpoImage', props) }));
jest.mock('@/utils/shareDocument', () => ({ downloadAndSharePDF: jest.fn() }));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));

const SERVER = { origin: 'https://warehouse.example.test', instanceId: 'instance-a', displayName: 'Fictional Cold Store', companyName: 'Fictional Cold Store' };
const serverCalls: string[] = [];
const serverAnswers: Record<string, unknown> = {};

beforeEach(async () => {
  for (const level of ['log', 'info', 'warn', 'error', 'debug', 'time', 'timeEnd'] as const) jest.spyOn(console, level).mockImplementation(() => undefined);
  resetEnv();
  files.reset();
  seedWarehouse();
  seedDocuments();
  serverCalls.length = 0;
  mockLinks.clear();
  mockAsked.length = 0;
  mockAllLinks.length = 0;
  for (const key of Object.keys(serverAnswers)) delete serverAnswers[key];
  mockNet.offline = false;
  const feedRpc = env.feed.rpc;
  env.feed.rpc = async (name: string, args: Record<string, unknown> = {}) => {
    if (name.startsWith('get_sync_')) return feedRpc(name, args);
    serverCalls.push(name);
    if (name in serverAnswers) return { data: serverAnswers[name], error: null };
    return { data: null, error: { message: 'Network request failed' } };
  };
  await saveOperatorServer(SERVER);
  setFacilityCapabilities(SERVER, { sync: true });
  const auth = {
    ...authReducer(undefined, { type: 'test/init' }),
    user: { id: 'profile-1' }, session: {}, userProfile: { id: 'profile-1', role: 'admin', name: 'Asha Fictional' },
  };
  mockStore = configureStore({
    reducer: { auth: authReducer, theme: themeReducer },
    preloadedState: { auth: auth as never },
  }) as unknown as typeof mockStore;
  await engine.startPhoneCopy();
  expect(await engine.syncNow('open')).toBe('done');
});
afterEach(async () => {
  await engine.stopPhoneCopy();
  engine.setCopyOffline(false);
  await copyDb.eraseCopy();
  await AsyncStorage.clear();
  resetFacilityCapabilities();
  jest.restoreAllMocks();
});

const URL_OF = (id: string) => `https://warehouse.example.test/signed/${id}.jpg?token=fictional`;
const PATH_OF = (id: string) => `fictional/${id}.jpg`;
/** The storage answers the link of a photo. */
const link = (id: string) => act(async () => { mockLinks.get(PATH_OF(id))?.({ data: { signedUrl: URL_OF(id) }, error: null }); });
/** The storage cannot give the link of a photo. */
const failLink = (id: string) => act(async () => { mockLinks.get(PATH_OF(id))?.({ data: null, error: { message: 'Object not found' } }); });
const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await new Promise(resolve => setImmediate(resolve)); });
async function connection(offline: boolean) {
  await act(async () => {
    await setReachable(!offline);
    engine.setCopyOffline(offline);
    mockNet.set(offline);
  });
}
const tab = (name: RegExp) => userEvent.press(screen.getByRole('tab', { name }));
const frame = (id: string) => screen.queryByTestId(`photo-needs-connection-${id}`);
const spinners = () => screen.root?.queryAll(node => node.type === 'ActivityIndicator', { includeSelf: true }) ?? [];
// The picture's source is on the image itself (no role or text names an image's source).
type Rendered = { props?: { source?: { uri?: unknown } }; children?: Array<Rendered | string> | null };
const sourcesIn = (node: Rendered | Rendered[] | string | null): string[] => {
  if (!node || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap(sourcesIn);
  const own = typeof node.props?.source?.uri === 'string' ? [node.props.source.uri] : [];
  return [...own, ...(node.children ?? []).flatMap(child => sourcesIn(child as Rendered))];
};
const shownUrls = () => JSON.stringify(sourcesIn(screen.toJSON() as Rendered | Rendered[] | null));
async function openGrn(id = 'g-A2') {
  mockParams = { id };
  await render(<GRNDetailScreen />, withGestures);
  await screen.findByRole('tab', { name: /overview/i });
}
/** Rejects when the read has not answered in two seconds: a deadlock or a wait on a link fails the test and does not hang it. */
const answered = <T,>(read: Promise<T>) =>
  Promise.race([read, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('getGRNDetails did not answer')), 2000))]);
type Image = { id: string; image_url: string; needs_connection?: boolean };
type Details = { processed_header_images?: Image[]; items: Array<{ id: string; processed_images?: Image[] }> };
const detailsOf = (answer: Awaited<ReturnType<typeof getGRNDetails>>) => answer.data?.grn as unknown as Details;
const photoStore = () => require(`@/features/phone-copy/${'photoStore'}`) as { keepPhoto(p: string, u: string): Promise<unknown>; photoFile(p: string): Promise<string | null> };

describe('getGRNDetails over the phone copy', () => {
  it('answers at once with an empty frame for each photo not kept on the phone, and asks no link before the screen calls photoLinks', async () => {
    const answer = await answered(getGRNDetails('g-A2'));

    expect(answer.success).toBe(true);
    expect(answer.source?.kind).toBe('copy');
    const grn = detailsOf(answer);
    expect(grn.processed_header_images).toEqual([
      expect.objectContaining({ id: 'ph-first', image_url: '', needs_connection: true }),
      expect.objectContaining({ id: 'ph-second', image_url: '', needs_connection: true }),
    ]);
    expect(grn.items.find(item => item.id === 'l03')?.processed_images).toEqual([expect.objectContaining({ id: 'ph-lot', image_url: '', needs_connection: true })]);
    expect(typeof answer.photoLinks).toBe('function');
    expect(mockAsked).toEqual([]);
  });

  it('photoLinks reports each link as it arrives, and a link that failed or never comes is never reported', async () => {
    const answer = await answered(getGRNDetails('g-A2'));
    const reported: Array<[string, string]> = [];
    answer.photoLinks?.((id, url) => reported.push([id, url]));
    await settle();
    expect(mockAsked.sort()).toEqual([PATH_OF('ph-first'), PATH_OF('ph-lot'), PATH_OF('ph-second')]);
    expect(reported).toEqual([]);

    mockLinks.get(PATH_OF('ph-lot'))?.({ data: { signedUrl: URL_OF('ph-lot') }, error: null });
    mockLinks.get(PATH_OF('ph-second'))?.({ data: null, error: { message: 'Object not found' } });
    await settle();

    expect(reported).toEqual([['ph-lot', URL_OF('ph-lot')]]);
  });

  it('a link request that throws is dropped quietly and the other links still arrive', async () => {
    const answer = await answered(getGRNDetails('g-A2'));
    const reported: string[] = [];
    answer.photoLinks?.(id => reported.push(id));
    await settle();

    mockLinks.get(PATH_OF('ph-first'))?.(Promise.reject(new Error('Network request failed')) as never);
    mockLinks.get(PATH_OF('ph-second'))?.({ data: { signedUrl: URL_OF('ph-second') }, error: null });
    await settle();

    expect(reported).toEqual(['ph-second']);
  });

  it('keeps a link it received on the phone, so the next opening shows the photo from the phone at once', async () => {
    const answer = await answered(getGRNDetails('g-A2'));
    answer.photoLinks?.(() => undefined);
    await settle();
    expect(await photoStore().photoFile(PATH_OF('ph-first'))).toBeNull();

    mockLinks.get(PATH_OF('ph-first'))?.({ data: { signedUrl: URL_OF('ph-first') }, error: null });
    await settle();

    expect(await photoStore().photoFile(PATH_OF('ph-first'))).toMatch(/phone-copy-photos\//);
  });

  it('shows a photo kept on the phone from its file with no link asked, and asks links only for the others', async () => {
    await photoStore().keepPhoto(PATH_OF('ph-first'), URL_OF('ph-first'));
    const kept = await photoStore().photoFile(PATH_OF('ph-first'));

    const answer = await answered(getGRNDetails('g-A2'));
    answer.photoLinks?.(() => undefined);
    await settle();

    const header = detailsOf(answer).processed_header_images;
    expect(header?.find(img => img.id === 'ph-first')).toMatchObject({ image_url: kept });
    expect(header?.find(img => img.id === 'ph-first')?.needs_connection).toBeUndefined();
    expect(mockAsked).not.toContain(PATH_OF('ph-first'));
    expect(mockAsked).toContain(PATH_OF('ph-second'));
  });

  it('has no photoLinks when every photo is kept on the phone', async () => {
    for (const id of ['ph-first', 'ph-second', 'ph-lot']) await photoStore().keepPhoto(PATH_OF(id), URL_OF(id));

    const answer = await answered(getGRNDetails('g-A2'));

    expect(answer.photoLinks).toBeUndefined();
    expect(mockAsked).toEqual([]);
  });

  it('has no photoLinks while the phone is offline, and asks no link', async () => {
    await connection(true);

    const answer = await answered(getGRNDetails('g-A2'));

    expect(answer.success).toBe(true);
    expect(answer.photoLinks).toBeUndefined();
    expect(detailsOf(answer).processed_header_images?.every(img => img.needs_connection === true)).toBe(true);
    expect(mockAsked).toEqual([]);
  });

  it('does not deadlock on the copy\'s one connection: a kept photo and unkept photos answer in time (WH-455)', async () => {
    await photoStore().keepPhoto(PATH_OF('ph-first'), URL_OF('ph-first'));

    const answer = await answered(getGRNDetails('g-A2'));
    answer.photoLinks?.(() => undefined);
    await settle();

    expect(answer.success).toBe(true);
    // The copy still answers another read while the links are out.
    expect((await answered(getGRNDetails('g-B1'))).success).toBe(true);
  });
});

describe('getGRNDetails over the server (feature off)', () => {
  const photo = (id: string) => ({ id, storage_path: PATH_OF(id), original_filename: `${id}.jpg`, file_size: 1200, mime_type: 'image/jpeg', created_at: '2026-11-20T06:00:00+00:00' });
  beforeEach(() => {
    setFacilityCapabilities(SERVER, { sync: false });
    serverAnswers.get_grn_details = { success: true, data: { grn: { id: 'g-A2', header_images: [photo('ph-first'), photo('ph-second')], items: [] } } };
  });

  it('waits for its links as before: the details come with the photos in place and there is no photoLinks', async () => {
    let result: Awaited<ReturnType<typeof getGRNDetails>> | undefined;
    getGRNDetails('g-A2').then(value => { result = value; });
    await settle();
    expect(result).toBeUndefined();

    mockLinks.get(PATH_OF('ph-first'))?.({ data: { signedUrl: URL_OF('ph-first') }, error: null });
    mockLinks.get(PATH_OF('ph-second'))?.({ data: { signedUrl: URL_OF('ph-second') }, error: null });
    await settle();

    expect(result?.success).toBe(true);
    expect(result?.source).toBeUndefined();
    expect(result?.photoLinks).toBeUndefined();
    expect(detailsOf(result!).processed_header_images?.map(img => img.image_url)).toEqual([URL_OF('ph-first'), URL_OF('ph-second')]);
  });

  it('leaves out a photo whose link failed, as before (no frame)', async () => {
    let result: Awaited<ReturnType<typeof getGRNDetails>> | undefined;
    getGRNDetails('g-A2').then(value => { result = value; });
    await settle();

    mockLinks.get(PATH_OF('ph-first'))?.({ data: { signedUrl: URL_OF('ph-first') }, error: null });
    mockLinks.get(PATH_OF('ph-second'))?.({ data: null, error: { message: 'Object not found' } });
    await settle();

    expect(detailsOf(result!).processed_header_images?.map(img => img.id)).toEqual(['ph-first']);
  });
});

describe('withPhotoLink', () => {
  const grn = {
    processed_header_images: [{ id: 'h1', image_url: '', needs_connection: true }, { id: 'h2', image_url: 'file:///kept.jpg' }],
    items: [{ id: 'l1', processed_images: [{ id: 'i1', image_url: '', needs_connection: true }] }, { id: 'l2', processed_images: [] }],
  } as unknown as RpcGrnDetails;
  const asDetails = (value: RpcGrnDetails) => value as unknown as Details;

  it('fills a header photo and clears its frame mark, leaving the others as they were', () => {
    const out = asDetails(withPhotoLink(grn, 'h1', 'https://link/h1'));
    expect(out.processed_header_images).toEqual([{ id: 'h1', image_url: 'https://link/h1' }, { id: 'h2', image_url: 'file:///kept.jpg' }]);
    expect(out.items).toEqual(asDetails(grn).items);
  });

  it('fills an item photo, and keeps the frame mark of the header photo still waiting', () => {
    const out = asDetails(withPhotoLink(grn, 'i1', 'https://link/i1'));
    expect(out.items[0].processed_images).toEqual([{ id: 'i1', image_url: 'https://link/i1' }]);
    expect(out.processed_header_images?.[0]).toEqual({ id: 'h1', image_url: '', needs_connection: true });
  });

  it('answers the same details when no photo matches, and does not change the details it was given', () => {
    expect(withPhotoLink(grn, 'other', 'https://link/x')).toBe(grn);
    withPhotoLink(grn, 'h1', 'https://link/h1');
    expect(asDetails(grn).processed_header_images?.[0]).toEqual({ id: 'h1', image_url: '', needs_connection: true });
  });
});

describe('the GRN details screen', () => {
  it('shows the details at once, before any photo link, with a frame for each photo', async () => {
    await openGrn();
    await tab(/images|photos/i);

    for (const id of ['ph-first', 'ph-second', 'ph-lot']) expect(await screen.findByTestId(`photo-needs-connection-${id}`)).toHaveTextContent('Photo needs a connection');
    expect(screen.queryByText(/couldn't load|could not load/i)).not.toBeOnTheScreen();
    expect(spinners()).toHaveLength(0);
  });

  it('fills a frame when its link arrives, and only that frame', async () => {
    await openGrn();
    await tab(/images|photos/i);
    await screen.findByTestId('photo-needs-connection-ph-first');
    await waitFor(() => expect(mockAsked).toContain(PATH_OF('ph-first')));

    await link('ph-first');

    await waitFor(() => expect(frame('ph-first')).not.toBeOnTheScreen());
    expect(shownUrls()).toContain(URL_OF('ph-first'));
    expect(frame('ph-second')).toBeOnTheScreen();
    expect(frame('ph-lot')).toBeOnTheScreen();
    expect(shownUrls()).not.toContain(URL_OF('ph-second'));
  });

  it('a link that fails leaves its frame empty with no error and no spinner, and the others still fill', async () => {
    await openGrn();
    await tab(/images|photos/i);
    await waitFor(() => expect(mockAsked).toHaveLength(3));

    await failLink('ph-second');
    await link('ph-lot');

    await waitFor(() => expect(frame('ph-lot')).not.toBeOnTheScreen());
    expect(frame('ph-second')).toBeOnTheScreen();
    expect(frame('ph-first')).toBeOnTheScreen();
    expect(screen.queryByText(/couldn't load|could not load/i)).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeOnTheScreen();
    expect(spinners()).toHaveLength(0);
  });

  it('a link that never arrives leaves the frame, with the details shown and nothing waiting', async () => {
    await openGrn();
    await tab(/overview/i);
    await screen.findByText('Fictional note');
    await settle();

    expect(spinners()).toHaveLength(0);
    await tab(/images|photos/i);
    expect(await screen.findByTestId('photo-needs-connection-ph-first')).toBeOnTheScreen();
  });

  it('a link that arrives after the screen moved to another GRN changes nothing on it', async () => {
    await openGrn();
    await waitFor(() => expect(mockAsked).toContain(PATH_OF('ph-first')));

    mockParams = { id: 'g-B1' };
    await act(async () => { screen.rerender(<GRNDetailScreen />); });
    await screen.findByRole('tab', { name: /overview/i });
    await settle();
    await link('ph-first');
    await settle();

    expect(shownUrls()).not.toContain(URL_OF('ph-first'));
    expect(screen.queryByText(/couldn't load|could not load/i)).not.toBeOnTheScreen();
  });

  it('an old link request answering after the page was read again does not fill the new frame', async () => {
    await openGrn();
    await waitFor(() => expect(mockAllLinks.filter(asked => asked.path === PATH_OF('ph-first'))).toHaveLength(1));
    // Away and back: the page reads the GRN again, and the first read's page is given up.
    mockParams = { id: 'g-B1' };
    await act(async () => { screen.rerender(<GRNDetailScreen />); });
    await screen.findByRole('tab', { name: /overview/i });
    mockParams = { id: 'g-A2' };
    await act(async () => { screen.rerender(<GRNDetailScreen />); });
    await waitFor(() => expect(mockAllLinks.filter(asked => asked.path === PATH_OF('ph-first'))).toHaveLength(2));
    await tab(/images|photos/i);

    await act(async () => { mockAllLinks.filter(asked => asked.path === PATH_OF('ph-first'))[0].answer({ data: { signedUrl: 'https://warehouse.example.test/signed/old-read.jpg' }, error: null }); });
    await settle();

    expect(shownUrls()).not.toContain('old-read');
    expect(await screen.findByTestId('photo-needs-connection-ph-first')).toBeOnTheScreen();
    // The new read's own link still fills it.
    await act(async () => { mockAllLinks.filter(asked => asked.path === PATH_OF('ph-first'))[1].answer({ data: { signedUrl: URL_OF('ph-first') }, error: null }); });
    await waitFor(() => expect(frame('ph-first')).not.toBeOnTheScreen());
    expect(shownUrls()).toContain(URL_OF('ph-first'));
  });

  it('a link that arrives after the screen was left changes nothing and raises no error', async () => {
    const errors = jest.spyOn(console, 'error');
    await openGrn();
    await waitFor(() => expect(mockAsked).toContain(PATH_OF('ph-first')));

    await screen.unmount();
    await link('ph-first');
    await settle();

    // The page's own reads that the offline-less server cannot answer log through ServiceErrorHandler; anything else would be a late update.
    expect(errors.mock.calls.filter(call => !String(call[0]).includes('ServiceErrorHandler'))).toEqual([]);
  });

  it('with the phone offline no link is asked, and the frames stay', async () => {
    await connection(true);
    await openGrn();
    await tab(/images|photos/i);

    expect(await screen.findByTestId('photo-needs-connection-ph-first')).toBeOnTheScreen();
    await settle();
    expect(mockAsked).toEqual([]);
  });
});
