/**
 * WH-299 + WH-381 on screen: GRN details over the phone copy and Dispatch details online-only (Design Part 13.1 A & B):
 *  - DS1: GRN rates, GRN Dispatches tab (`grn-details-section-needs-connection-dispatches`), and GRN Invoices tab
 *    (`grn-details-section-needs-connection-invoices`, no `grn-invoice-state`, no `grn-create-invoice`);
 *  - GRNTabNavigator offline: no dispatch/invoice count badges; tabs remain selectable;
 *  - GRN Items tab expanded lot offline: `grn-item-dispatches-<lotId>` disabled with `", needs a connection"` label +
 *    `grn-item-dispatches-needs-connection-<lotId>`, while "Change rack or mark" stays enabled;
 *  - Dispatch details offline: whole-screen `ScreenNeedsConnection` (`dispatch-details-needs-connection`), no kept rows;
 *  - PR9: GRN details reads again after a sync that changed what it shows;
 *  - S4: GRN photos offline (not on phone vs kept on phone);
 *  - WH-477: online, the copy-read page shows the server's invoices, counts and "Create invoice" (`get_grn_details`), and
 *    never shows the copy's silence as "none": while reading, with no answer, and offline.
 *
 * ===== AGREE WITH DEVELOPMENT =====
 *  - The photo frame's testID is `photo-needs-connection-<image id>` (contract 10.2).
 *  - The bottom-bar line is `grn-details-bottom-bar-needs-connection`.
 *  - The lot's quick-change button is `grn-lot-quick-change-<lotId>`; Dispatch details drops its tab bar and every section
 *    offline (the whole screen is `dispatch-details-needs-connection`, contract 4.1).
 * ==================================
 *
 * Real: the pages and their parts, the services, the sync engine, the copy, the store. Faked at the edge: the server's
 * answers, the phone's native modules and files, the connection, the navigator.
 */
import React from 'react';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { configureStore } from '@reduxjs/toolkit';
import GRNDetailScreen from '../../../../app/grn-details/[id]';
import DispatchDetailScreen from '../../../../app/dispatch-details/[id]';
import * as engine from '@/features/phone-copy/syncEngine';
import * as copyDb from '@/features/phone-copy/copyDb';
import { env, resetEnv, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { files } from '@/tests/phoneCopy/fakeFiles';
import { grnFeedRow, grnNamed, seedWarehouse } from '@/tests/phoneCopy/grnDataset';
import { seedDocuments } from '@/tests/phoneCopy/documentsDataset';
import { saveOperatorServer } from '@/config/operatorServer';
import { resetFacilityCapabilities, setFacilityCapabilities } from '@/config/facilityCapabilities';
import { resetFacilityRelease, setFacilityRelease } from '@/config/backendFeatures';
import { setLanguage } from '@/i18n';
import { withGestures } from '@/tests/helpers/gestureRoot';
import authReducer from '@/store/slices/authSlice';
import themeReducer from '@/store/slices/themeSlice';

jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.sqlite(), { virtual: true });
jest.mock('expo-secure-store', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.secureStore());
jest.mock('expo-file-system', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule());
jest.mock('expo-file-system/legacy', () => require('@/tests/phoneCopy/fakeFiles').fileSystemModule(), { virtual: true });
jest.mock('@/config/supabaseConfig', () => {
  const phone = require('@/tests/phoneCopy/phoneEnv');
  const supabase = phone.mockFactories.supabase();
  const lost = { data: null, error: { message: 'Network request failed' } };
  const client = async () => ({
    rpc: (name: string, args: Record<string, unknown>) => phone.env.feed.rpc(name, args ?? {}),
    from: () => { throw new TypeError('Network request failed'); },
    storage: { from: () => ({ createSignedUrl: async (path: string) => (await mockSigned.answer(path)) ?? lost }) },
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
jest.mock('@/config/lanTransport', () => {
  // A photo with a link is shown through the path hook: one unchanging status on the public path.
  const status = { path: 'public', failure: null, lan: null };
  return {
    ...require('@/tests/phoneCopy/phoneEnv').mockFactories.lan(),
    getLanStatus: () => status,
    subscribeLanStatus: () => () => undefined,
    setLanContext: () => undefined,
    viaCurrentPath: (url: string) => url,
    toCanonicalUrl: (url: string) => url,
  };
});
jest.mock('@/config/sentryConfig', () => ({ setSentryUser: jest.fn(), clearSentryUser: jest.fn(), captureException: jest.fn(), captureMessage: jest.fn() }));
/** A photo link the fake storage gives, for a test that wants one; otherwise the link is a lost connection. */
const mockSigned = { answer: async (_path: string): Promise<unknown> => undefined };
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
const NEEDS = 'This needs a connection. It will load when you reconnect.';
const NEEDS_GU = 'આ માટે કનેક્શન જોઈએ. ફરી જોડાશો ત્યારે લોડ થશે.';
const serverCalls: string[] = [];
/** What the fake server answers to a read a test names; every other read is a lost connection. */
const serverAnswers: Record<string, unknown> = {};
/** WH-477: the GRN ids `get_grn_details` was asked for, and, when a test sets it, how the server answers each ask. */
const detailsAsked: string[] = [];
let detailsReply: ((grnId: string) => Promise<unknown>) | null = null;

beforeEach(async () => {
  for (const level of ['log', 'info', 'warn', 'error', 'debug', 'time', 'timeEnd'] as const) jest.spyOn(console, level).mockImplementation(() => undefined);
  resetEnv();
  files.reset();
  seedWarehouse();
  seedDocuments();
  serverCalls.length = 0;
  for (const key of Object.keys(serverAnswers)) delete serverAnswers[key];
  mockNet.offline = false;
  detailsAsked.length = 0;
  detailsReply = null;
  mockSigned.answer = async () => undefined;
  const feedRpc = env.feed.rpc;
  env.feed.rpc = async (name: string, args: Record<string, unknown> = {}) => {
    if (name.startsWith('get_sync_')) return feedRpc(name, args);
    serverCalls.push(name);
    if (name === 'get_grn_details') {
      detailsAsked.push(String(args.p_grn_id));
      if (detailsReply) return (await detailsReply(String(args.p_grn_id))) as never;
    }
    if (name in serverAnswers) return { data: serverAnswers[name], error: null };
    return { data: null, error: { message: 'Network request failed' } };
  };
  await saveOperatorServer(SERVER);
  setFacilityCapabilities(SERVER, { sync: true });
  // The quick change of a lot's rack and mark is gated by the backend release (backendFeatures lotQuickChange, migration 226); below 233 so GRN Edit still needs a connection (S3).
  setFacilityRelease(SERVER, { schemaHead: '00000000000226_lot_rack_and_mark' });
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
  resetFacilityRelease();
  await setLanguage('en');
  jest.restoreAllMocks();
});

const wait = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
async function connection(offline: boolean) {
  await act(async () => {
    await setReachable(!offline);
    engine.setCopyOffline(offline);
    mockNet.set(offline);
  });
}
async function sync(changes: unknown[]) {
  env.feed.changeAnswers.push({ position: '1048600', as_of: env.feed.asOf, more: false, reload_all: null, reload: [], changes: changes as never });
  await act(async () => { expect(await engine.syncNow('interval')).toBe('done'); });
}
const upsert = (e: string, id: string, row: unknown) => ({ e, id, op: 'upsert', v: 'b000000000000001', row });
async function openGrn() {
  mockParams = { id: 'g-A2' };
  await render(<GRNDetailScreen />, withGestures);
  await screen.findByRole('tab', { name: /overview|સારાંશ/i });
}
async function openDispatch() {
  mockParams = { id: 'd-D2' };
  await render(<DispatchDetailScreen />);
}
const tab = (name: RegExp) => userEvent.press(screen.getByRole('tab', { name }));

describe('DS1: sections that need the server on GRN details (WH-299 + WH-381 Part 13.1 B)', () => {
  it.each([[false], [true]])('GRN rates (offline: %s): the heading, then one line, with no error and no retry', async offline => {
    await connection(offline);
    await openGrn();
    await tab(/overview/i);
    const line = await screen.findByTestId('grn-details-section-needs-connection-rates');
    expect(line).toHaveTextContent(NEEDS);
    expect(screen.getByText('RATES')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeOnTheScreen();
    expect(screen.queryByTestId('grn-item-rates-loading')).not.toBeOnTheScreen();
    // Online the Items and Dispatches tabs read a lot's dispatches from the server (WH-381) and the page asks once for the
    // invoices and dispatches summaries (WH-477); offline nothing is asked of it.
    expect(offline ? serverCalls : serverCalls.filter(name => name !== 'get_grn_dispatches')).toEqual(offline ? [] : ['get_grn_details']);
  });

  it('GRNTabNavigator offline: omits dispatch and invoice count badges while keeping both tabs selectable', async () => {
    await connection(true);
    await openGrn();
    const dispatchesTab = screen.getByRole('tab', { name: 'Dispatches' });
    const invoicesTab = screen.getByRole('tab', { name: 'Invoices' });
    expect(dispatchesTab).toBeOnTheScreen();
    expect(invoicesTab).toBeOnTheScreen();
    expect(screen.queryByRole('tab', { name: /^Dispatches, / })).not.toBeOnTheScreen();
    expect(screen.queryByRole('tab', { name: /^Invoices, / })).not.toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Items, 2' })).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Images, 3' })).toBeOnTheScreen();
    await userEvent.press(dispatchesTab);
    expect(dispatchesTab).toBeSelected();
    await userEvent.press(invoicesTab);
    expect(invoicesTab).toBeSelected();
  });

  it('GRN Dispatches tab offline: DS1 screenNeedsConnection, no rows, no Retry, no server calls', async () => {
    await connection(true);
    await openGrn();
    await tab(/^Dispatches/);
    expect(await screen.findByTestId('grn-details-section-needs-connection-dispatches')).toHaveTextContent(NEEDS);
    expect(screen.queryByTestId('grn-dispatches-table')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeOnTheScreen();
    expect(serverCalls).toEqual([]);
  });

  it('GRN Invoices tab offline: DS1 screenNeedsConnection, no grn-invoice-state, no grn-create-invoice, no rows', async () => {
    await connection(true);
    await openGrn();
    await tab(/^Invoices/);
    expect(await screen.findByTestId('grn-details-section-needs-connection-invoices')).toHaveTextContent(NEEDS);
    expect(screen.queryByTestId('grn-invoice-state')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('grn-create-invoice')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeOnTheScreen();
    expect(serverCalls).toEqual([]);
  });

  it('GRN Items tab offline: no row opens its dispatches (not pressable), and nothing offers Change or View dispatches', async () => {
    await connection(true);
    await openGrn();
    expect(await screen.findByTestId('grn-item-row-l02')).toBeDisabled();
    expect(screen.queryByText('Change')).toBeNull();
    expect(screen.queryByTestId('grn-lot-quick-change-l02')).toBeNull();
    expect(screen.queryByTestId('grn-item-dispatches-l02')).toBeNull();
  });

  it('GRN Items tab offline: a lot with dispatches says "Needs a connection" in its row hint (card WH-611 rework 1, point 6)', async () => {
    await connection(true);
    await openGrn();
    expect(await screen.findByTestId('grn-item-row-l02')).toHaveProp('accessibilityHint', 'Needs a connection');
  });

  it('Gujarati GRN details offline: Dispatches tab, Invoices tab and lot row use Design 13.3 wording', async () => {
    await setLanguage('gu');
    await connection(true);
    await openGrn();
    expect(await screen.findByTestId('grn-item-row-l02')).toBeDisabled();
    expect(screen.queryByTestId('grn-item-dispatches-l02')).toBeNull();
    await tab(/જાવક/);
    expect(await screen.findByTestId('grn-details-section-needs-connection-dispatches')).toHaveTextContent(NEEDS_GU);
    await tab(/ઇન્વૉઇસ|બિલ/);
    expect(await screen.findByTestId('grn-details-section-needs-connection-invoices')).toHaveTextContent(NEEDS_GU);
  });
});

describe('WH-381: Dispatch details offline (Design Part 13.1 A)', () => {
  it('offline: whole-screen ScreenNeedsConnection, no tabs, no kept rows, no bottom-bar line, no Retry', async () => {
    await connection(true);
    await openDispatch();
    expect(await screen.findByTestId('dispatch-details-needs-connection')).toHaveTextContent(NEEDS);
    expect(screen.queryByRole('tab', { name: /overview/i })).not.toBeOnTheScreen();
    expect(screen.queryByTestId('dispatch-details-section-needs-connection-invoice-amounts')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('dispatch-details-bottom-bar-needs-connection')).not.toBeOnTheScreen();
    expect(screen.queryByText('Fictional dispatch note')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeOnTheScreen();
    expect(serverCalls).toEqual([]);
  });

  it('Gujarati offline: dispatch-details-needs-connection shows Gujarati wording', async () => {
    await setLanguage('gu');
    await connection(true);
    await openDispatch();
    expect(await screen.findByTestId('dispatch-details-needs-connection')).toHaveTextContent(NEEDS_GU);
  });
});

describe('S3: actions that need the server on GRN details, offline', () => {
  it('GRN details: server-only actions are disabled and say why, with one line above the bar', async () => {
    await connection(true);
    await openGrn();
    await tab(/overview/i);
    for (const name of [/^Delete.*, needs a connection$/, /^Share PDF, needs a connection$/, /^Print.*, needs a connection$/, /^Edit.*, needs a connection$/]) {
      expect(await screen.findByRole('button', { name })).toBeDisabled();
    }
    expect(screen.getByTestId('grn-details-bottom-bar-needs-connection')).toHaveTextContent('Needs a connection');
  });

  it('GRN details, reachable: the actions are as today', async () => {
    await openGrn();
    await tab(/overview/i);
    expect(await screen.findByRole('button', { name: /^Delete/ })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /needs a connection/ })).not.toBeOnTheScreen();
    expect(screen.queryByTestId('grn-details-bottom-bar-needs-connection')).not.toBeOnTheScreen();
  });
});

describe('PR9: GRN details after a sync', () => {
  it('GRN: shows a change at once', async () => {
    await openGrn();
    await tab(/overview/i);
    expect(await screen.findByText('Fictional note')).toBeOnTheScreen();
    await sync([upsert('goodsreceived', 'g-A2', { ...grnFeedRow(grnNamed('A2')), note: 'Changed fictional note' })]);
    expect(await screen.findByText('Changed fictional note')).toBeOnTheScreen();
    // Online, a lot's dispatches are read from the server (WH-381), and each of the two reads of the page asks for its
    // summaries (WH-477). The page itself came from the copy: the server answers nothing here and the new note shows.
    await waitFor(() => expect(serverCalls.filter(name => name !== 'get_grn_dispatches')).toEqual(['get_grn_details', 'get_grn_details']));
  });

  // WH-299 §10.5: online, a "not found" from the copy reads the server (the GRN may have been saved a moment ago); offline it
  // is still the copy's answer. Both halves are asserted.
  it('GRN: deleted meanwhile, it says it is not found', async () => {
    serverAnswers.get_grn_details = { success: false, message: 'GRN not found or access denied' };
    await openGrn();
    await sync([{ e: 'goodsreceived', id: 'g-A2', op: 'delete' }]);
    expect(await screen.findByText('GRN not found')).toBeOnTheScreen();
    expect(serverCalls).toContain('get_grn_details');   // online: the server was asked before saying so
  });

  it('GRN: deleted meanwhile and the phone is offline, it says it is not found from the copy, with no server read', async () => {
    await sync([{ e: 'goodsreceived', id: 'g-A2', op: 'delete' }]);
    await connection(true);
    serverCalls.length = 0;
    mockParams = { id: 'g-A2' };
    await render(<GRNDetailScreen />, withGestures);
    expect(await screen.findByText('GRN not found')).toBeOnTheScreen();
    expect(serverCalls).toEqual([]);
  });

  it('GRN: not in the copy but on the server (just saved online), it opens from the server, not "GRN not found"', async () => {
    await sync([{ e: 'goodsreceived', id: 'g-A2', op: 'delete' }]);
    serverAnswers.get_grn_details = {
      success: true,
      data: { grn: { id: 'g-A2', gr_no: 'A2', date: '2026-11-27T05:00:00+00:00', customer_id: 'c1', customer_name: 'asha Traders', note: 'Saved a moment ago', items: [], header_images: [], statistics: {} } },
    };
    mockParams = { id: 'g-A2' };
    await render(<GRNDetailScreen />, withGestures);
    await screen.findByRole('tab', { name: /overview|સારાંશ/i });
    expect(screen.queryByText('GRN not found')).not.toBeOnTheScreen();
    expect(serverCalls).toContain('get_grn_details');
  });

  it('Q1: a sync that brought nothing does not read the page again', async () => {
    const read = jest.spyOn(copyDb, 'currentCopy');
    await openGrn();
    await tab(/overview/i);
    await screen.findByText('Fictional note');
    await wait(100);
    await sync([]);
    read.mockClear();
    await wait(300);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('S4: photos offline', () => {
  it('a photo never viewed shows that it needs a connection', async () => {
    await connection(true);
    await openGrn();
    await tab(/images|photos/i);
    for (const id of ['ph-first', 'ph-second', 'ph-lot']) {
      expect(await screen.findByTestId(`photo-needs-connection-${id}`)).toHaveTextContent('Photo needs a connection');
    }
  });

  it('a photo kept on the phone is shown from the phone', async () => {
    const store = require(`@/features/phone-copy/${'photoStore'}`) as {
      keepPhoto: (path: string, url: string) => Promise<unknown>; photoFile: (path: string) => Promise<string | null>;
    };
    await store.keepPhoto('fictional/ph-first.jpg', 'https://warehouse.example.test/signed/ph-first.jpg');
    const file = await store.photoFile('fictional/ph-first.jpg');
    expect(file).toMatch(/phone-copy-photos\//);
    await connection(true);
    await openGrn();
    await tab(/images|photos/i);
    await screen.findByTestId('photo-needs-connection-ph-second');
    expect(screen.queryByTestId('photo-needs-connection-ph-first')).not.toBeOnTheScreen();
    // The picture's source is the kept file (no role or text names an image's source).
    // A scroll view's `refreshControl` prop holds a React element that points back into the tree (WH-490): leave that
    // prop out when writing the tree out; every other prop, the image source included, is still searched.
    const withoutRefreshControl = (key: string, value: unknown) => (key === 'refreshControl' ? undefined : value);
    await waitFor(() => expect(JSON.stringify(screen.toJSON(), withoutRefreshControl)).toContain(file as string));
  });
});

// WH-381 gate (app/grn-details/[id].tsx: fetchAllDispatches and the invoice-rows effect wait for a connection, then run once).
describe('WH-381: GRN details asks the server for lot dispatches only with a connection', () => {
  const lotCalls = () => serverCalls.filter(name => name === 'get_grn_dispatches');
  const lotDispatches = (grn_item_id: string) => ({
    grn_item_id,
    dispatches: [{ id: 'srv-d1', disp_id: 'srv-d1', disp_no: 'D-9001', disp_date: '2026-11-26', quantity: 3, customer_name: 'asha Traders' }],
    summary: { total_dispatched: 3, dispatch_count: 1 },
  });
  const dispatchAnswer = {
    success: true,
    data: { items: [lotDispatches('l02'), lotDispatches('l03')] },
  };

  it.each([['Items'], ['Dispatches'], ['Invoices']])('offline, the %s tab: no read of lot dispatches or invoice rows, and no error state', async name => {
    await connection(true);
    await openGrn();
    await tab(new RegExp(`^${name}`));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(serverCalls).toEqual([]);
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeOnTheScreen();
    expect(screen.queryByText(/couldn.t load|failed/i)).not.toBeOnTheScreen();
  });

  it('opened offline on the Dispatches tab, then the connection returns: all lots are read once and the tab fills', async () => {
    serverAnswers.get_grn_dispatches = dispatchAnswer;
    await connection(true);
    await openGrn();
    await tab(/^Dispatches/);
    expect(await screen.findByTestId('grn-details-section-needs-connection-dispatches')).toBeOnTheScreen();
    expect(lotCalls()).toEqual([]);
    await connection(false);
    // Every lot shows its dispatches (WH-619: no lot is folded away), and both lots answer with this dispatch.
    expect(await screen.findAllByText('D-9001')).toHaveLength(2);
    expect(screen.queryByTestId('grn-details-section-needs-connection-dispatches')).not.toBeOnTheScreen();
    // GRN A2 has two lots (l02, l03): one read for the whole GRN (WH-766), no repeat.
    expect(lotCalls()).toHaveLength(1);
  });
});

// WH-477: the copy holds no invoice and no dispatch. GRN A2 is 'Partly invoiced' in the copy; what the server says differs,
// so each assertion tells which of the two the page shows.
describe('WH-477: GRN details read from the copy shows invoices and counts only as the server gave them', () => {
  type Figures = { dispatches: number; invoices: { id: string; no: number; total: number }[]; state: string; canCreate: boolean };
  const figures = (over: Partial<Figures> = {}): Figures => ({
    dispatches: 3,
    invoices: [{ id: 'srv-i1', no: 2620, total: 12450 }, { id: 'srv-i2', no: 2631, total: 3250 }],
    state: 'invoiced', canCreate: true, ...over,
  });
  const invoicesSummary = (f: Figures) => ({
    total_invoices: f.invoices.length, total_amount: f.invoices.reduce((sum, i) => sum + i.total, 0),
    invoice_numbers: f.invoices.map(i => i.no), invoice_state: f.state, can_create_invoice: f.canCreate,
  });
  const dispatchesSummary = (f: Figures) => ({ total_dispatches: f.dispatches, dispatch_numbers: [] });
  const answerOf = (grn: Record<string, unknown>) => ({ data: { success: true, data: { grn } }, error: null });
  const answer = (id: string, f: Figures = figures()) =>
    answerOf({ id, invoices_summary: invoicesSummary(f), dispatches_summary: dispatchesSummary(f) });
  const invoiceList = (grnId: string, f: Figures) => ({
    success: true,
    data: f.invoices.map(i => ({ invoice_id: i.id, invoice_number: i.no, invoice_date: '2026-11-25', total: i.total, grn: { id: grnId } })),
    pagination: { total_count: f.invoices.length, limit: 200, offset: 0, has_more: false },
  });
  const lost = { data: null, error: { message: 'Network request failed' } };
  /** An answer the test gives when it chooses. */
  function held() {
    let give!: (value: unknown) => void;
    const promise = new Promise<unknown>(resolve => { give = resolve; });
    return { promise, give: (value: unknown) => act(async () => { give(value); await new Promise(resolve => setTimeout(resolve, 20)); }) };
  }
  const settle = () => wait(50);
  const noteChange = (note: string) => sync([upsert('goodsreceived', 'g-A2', { ...grnFeedRow(grnNamed('A2')), note })]);

  const noCountBadges = () => {
    expect(screen.getByRole('tab', { name: 'Dispatches' })).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Invoices' })).toBeOnTheScreen();
    expect(screen.queryByRole('tab', { name: /^(Dispatches|Invoices), / })).not.toBeOnTheScreen();
  };
  const nothingClaimed = () => {
    expect(screen.queryByText('No invoices for this GRN.')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('grn-create-invoice')).not.toBeOnTheScreen();
    noCountBadges();
  };

  it('online: the server\'s Dispatches and Invoices counts, invoice rows, state tag and "Create invoice"; asked once for this GRN', async () => {
    detailsReply = async id => answer(id);
    serverAnswers.get_invoices_list = invoiceList('g-A2', figures());
    await openGrn();
    expect(await screen.findByRole('tab', { name: 'Dispatches, 3' })).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Invoices, 2' })).toBeOnTheScreen();
    await tab(/^Invoices/);
    expect(await screen.findByText('₹12,450.00')).toBeOnTheScreen();
    expect(screen.getByText('₹3,250.00')).toBeOnTheScreen();
    expect(screen.getByText('₹15,700.00')).toBeOnTheScreen();
    expect(screen.getByText('2620')).toBeOnTheScreen();
    expect(screen.getByTestId('grn-invoice-state')).toHaveTextContent('Invoiced', { exact: true });
    expect(screen.getByRole('button', { name: 'Create invoice' })).toBeEnabled();
    expect(screen.queryByTestId('grn-details-section-needs-connection-invoices')).not.toBeOnTheScreen();
    await tab(/overview/i);
    await tab(/^Invoices/);
    await settle();
    expect(detailsAsked).toEqual(['g-A2']);
    // The page itself is still the copy's: its note is not in the server's answer.
    await tab(/overview/i);
    expect(screen.getByText('Fictional note')).toBeOnTheScreen();
  });

  it('online, the server says there is no invoice: then, and only then, "No invoices for this GRN.", no badge, "Create invoice"', async () => {
    detailsReply = async id => answer(id, figures({ invoices: [], state: 'not_invoiced' }));
    await openGrn();
    await tab(/^Invoices/);
    expect(await screen.findByText('No invoices for this GRN.')).toBeOnTheScreen();
    expect(screen.getByTestId('grn-invoice-state')).toHaveTextContent('Not invoiced');
    expect(screen.getByRole('button', { name: 'Create invoice' })).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Invoices' })).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Dispatches, 3' })).toBeOnTheScreen();
    expect(serverCalls).not.toContain('get_invoices_list');
  });

  it('online, the server does not allow another invoice: no "Create invoice"', async () => {
    detailsReply = async id => answer(id, figures({ invoices: [], state: 'not_invoiced', canCreate: false }));
    await openGrn();
    await tab(/^Invoices/);
    expect(await screen.findByText('No invoices for this GRN.')).toBeOnTheScreen();
    expect(screen.queryByTestId('grn-create-invoice')).not.toBeOnTheScreen();
  });

  it('while the server is asked: the copy\'s state tag, no badge, no "Create invoice", no rows read; then the answer fills the page', async () => {
    const reply = held();
    detailsReply = () => reply.promise;
    serverAnswers.get_invoices_list = invoiceList('g-A2', figures());
    await openGrn();
    await tab(/^Invoices/);
    await waitFor(() => expect(detailsAsked).toEqual(['g-A2']));
    await settle();
    expect(screen.getByTestId('grn-invoice-state')).toHaveTextContent('Partly invoiced');
    expect(screen.queryByTestId('grn-details-section-needs-connection-invoices')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('grn-create-invoice')).not.toBeOnTheScreen();
    noCountBadges();
    expect(serverCalls).not.toContain('get_invoices_list');
    await reply.give(answer('g-A2'));
    expect(await screen.findByText('₹12,450.00')).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Invoices, 2' })).toBeOnTheScreen();
  });

  // Rules 2 and 3 of the card: nothing is claimed before the server answered.
  it('while the server is asked: "Loading invoices…", and never "No invoices for this GRN." under the state tag', async () => {
    const reply = held();
    detailsReply = () => reply.promise;
    await openGrn();
    await tab(/^Invoices/);
    await waitFor(() => expect(detailsAsked).toEqual(['g-A2']));
    await settle();
    expect(screen.queryByText('No invoices for this GRN.')).not.toBeOnTheScreen();
    expect(screen.getByText('Loading invoices…')).toBeOnTheScreen();
  });

  const figuresNow = figures();
  it.each<[string, unknown]>([
    ['the connection is lost', lost],
    ['the server refuses', { data: { success: false, message: 'GRN not found or access denied' }, error: null }],
    ['the answer has no summaries', answerOf({ id: 'g-A2' })],
    ['the answer has no dispatch count', answerOf({ id: 'g-A2', invoices_summary: invoicesSummary(figuresNow), dispatches_summary: {} })],
    ['the answer has no invoice count', answerOf({ id: 'g-A2', invoices_summary: {}, dispatches_summary: dispatchesSummary(figuresNow) })],
  ])('no answer (%s): the needs-connection line, no badge, no "Create invoice", no "No invoices"; reconnecting asks again', async (_why, failure) => {
    detailsReply = async () => failure;
    await openGrn();
    await tab(/^Invoices/);
    expect(await screen.findByTestId('grn-details-section-needs-connection-invoices')).toHaveTextContent(NEEDS);
    nothingClaimed();
    expect(screen.queryByTestId('grn-invoice-state')).not.toBeOnTheScreen();
    expect(screen.queryByText('Loading invoices…')).not.toBeOnTheScreen();

    await connection(true);
    await settle();
    const before = detailsAsked.length;
    detailsReply = async id => answer(id);
    serverAnswers.get_invoices_list = invoiceList('g-A2', figures());
    await connection(false);
    expect(await screen.findByRole('tab', { name: 'Invoices, 2' })).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Dispatches, 3' })).toBeOnTheScreen();
    expect(await screen.findByText('₹12,450.00')).toBeOnTheScreen();
    expect(screen.queryByTestId('grn-details-section-needs-connection-invoices')).not.toBeOnTheScreen();
    expect(detailsAsked.length).toBeGreaterThan(before);
    expect(new Set(detailsAsked)).toEqual(new Set(['g-A2']));
  });

  it('opened offline: no "No invoices", no count, no "Create invoice", and the server is not asked; reconnecting asks', async () => {
    detailsReply = async id => answer(id, figures({ invoices: [], state: 'not_invoiced' }));
    await connection(true);
    await openGrn();
    await tab(/^Invoices/);
    await settle();
    expect(screen.getByTestId('grn-details-section-needs-connection-invoices')).toHaveTextContent(NEEDS);
    nothingClaimed();
    expect(detailsAsked).toEqual([]);
    await connection(false);
    expect(await screen.findByText('No invoices for this GRN.')).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Dispatches, 3' })).toBeOnTheScreen();
    expect(detailsAsked.length).toBeGreaterThan(0);
  });

  it('the connection is lost after the server answered: its counts, rows and "Create invoice" leave the page', async () => {
    detailsReply = async id => answer(id);
    serverAnswers.get_invoices_list = invoiceList('g-A2', figures());
    await openGrn();
    await tab(/^Invoices/);
    expect(await screen.findByText('₹12,450.00')).toBeOnTheScreen();
    await connection(true);
    await settle();
    expect(screen.getByTestId('grn-details-section-needs-connection-invoices')).toHaveTextContent(NEEDS);
    expect(screen.queryByText('₹12,450.00')).not.toBeOnTheScreen();
    nothingClaimed();
  });

  it('a read again of the same GRN keeps the server\'s last answer until the new one comes', async () => {
    detailsReply = async id => answer(id);
    serverAnswers.get_invoices_list = invoiceList('g-A2', figures());
    await openGrn();
    await tab(/^Invoices/);
    expect(await screen.findByText('₹12,450.00')).toBeOnTheScreen();
    const reply = held();
    detailsReply = () => reply.promise;
    await noteChange('Changed fictional note');
    await waitFor(() => expect(detailsAsked).toEqual(['g-A2', 'g-A2']));
    await settle();
    expect(screen.getByRole('tab', { name: 'Dispatches, 3' })).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Invoices, 2' })).toBeOnTheScreen();
    expect(screen.getByText('₹12,450.00')).toBeOnTheScreen();
    expect(screen.getByTestId('grn-invoice-state')).toHaveTextContent('Invoiced', { exact: true });
    expect(screen.queryByText('Loading invoices…')).not.toBeOnTheScreen();
    await reply.give(answer('g-A2', figures({ dispatches: 5 })));
    expect(await screen.findByRole('tab', { name: 'Dispatches, 5' })).toBeOnTheScreen();
  });

  it('a read again that gets no answer: the needs-connection line, and the earlier counts go', async () => {
    detailsReply = async id => answer(id);
    serverAnswers.get_invoices_list = invoiceList('g-A2', figures());
    await openGrn();
    await tab(/^Invoices/);
    expect(await screen.findByText('₹12,450.00')).toBeOnTheScreen();
    detailsReply = async () => lost;
    await noteChange('Changed fictional note');
    expect(await screen.findByTestId('grn-details-section-needs-connection-invoices')).toHaveTextContent(NEEDS);
    nothingClaimed();
  });

  it('a late answer to an earlier read of the same GRN is dropped', async () => {
    const first = held();
    detailsReply = () => first.promise;
    await openGrn();
    await waitFor(() => expect(detailsAsked).toEqual(['g-A2']));
    detailsReply = async id => answer(id, figures({ dispatches: 5 }));
    await noteChange('Changed fictional note');
    expect(await screen.findByRole('tab', { name: 'Dispatches, 5' })).toBeOnTheScreen();
    await first.give(answer('g-A2', figures({ dispatches: 9 })));
    expect(screen.getByRole('tab', { name: 'Dispatches, 5' })).toBeOnTheScreen();
    expect(screen.queryByRole('tab', { name: 'Dispatches, 9' })).not.toBeOnTheScreen();
  });

  async function showGrn(id: string) {
    mockParams = { id };
    await screen.rerender(<GRNDetailScreen />);
  }

  it('another GRN on the page: the first one\'s counts are not shown for it while it is asked', async () => {
    detailsReply = async id => answer(id);
    serverAnswers.get_invoices_list = invoiceList('g-A2', figures());
    await openGrn();
    await tab(/^Invoices/);
    expect(await screen.findByText('₹12,450.00')).toBeOnTheScreen();
    const reply = held();
    detailsReply = () => reply.promise;
    await showGrn('g-B1');
    await waitFor(() => expect(detailsAsked).toEqual(['g-A2', 'g-B1']));
    await settle();
    await tab(/^Invoices/);
    expect(screen.getByTestId('grn-invoice-state')).toHaveTextContent('Not invoiced');
    expect(screen.queryByText('₹12,450.00')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('grn-create-invoice')).not.toBeOnTheScreen();
    noCountBadges();
  });

  it('a late answer for another GRN is dropped: the page keeps the answer for the GRN it shows', async () => {
    const late = held();
    detailsReply = () => late.promise;
    await openGrn();
    await tab(/^Invoices/);
    await waitFor(() => expect(detailsAsked).toEqual(['g-A2']));
    detailsReply = async id => answer(id, figures({ dispatches: 4, invoices: [], state: 'not_invoiced' }));
    await showGrn('g-B1');
    expect(await screen.findByRole('tab', { name: 'Dispatches, 4' })).toBeOnTheScreen();
    await tab(/^Invoices/);
    await late.give(answer('g-A2', figures({ dispatches: 9 })));
    expect(screen.getByRole('tab', { name: 'Dispatches, 4' })).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Invoices' })).toBeOnTheScreen();
    expect(screen.getByText('No invoices for this GRN.')).toBeOnTheScreen();
    expect(screen.getByTestId('grn-invoice-state')).toHaveTextContent('Not invoiced');
    expect(screen.queryByText('Loading invoices…')).not.toBeOnTheScreen();
  });

  it('a photo link that fills in later is not a new read: the server is not asked again', async () => {
    const link = held();
    mockSigned.answer = () => link.promise;
    detailsReply = async id => answer(id);
    await openGrn();
    expect(await screen.findByRole('tab', { name: 'Dispatches, 3' })).toBeOnTheScreen();
    await tab(/images|photos/i);
    expect(await screen.findByTestId('photo-needs-connection-ph-first')).toBeOnTheScreen();
    await link.give({ data: { signedUrl: 'https://warehouse.example.test/signed/photo.jpg' }, error: null });
    await waitFor(() => expect(screen.queryByTestId('photo-needs-connection-ph-first')).not.toBeOnTheScreen());
    await settle();
    expect(detailsAsked).toEqual(['g-A2']);
  });

  /** A server without the `sync` capability: no phone copy, the whole page is the server's answer. */
  async function withoutSync() {
    await engine.stopPhoneCopy();
    await copyDb.eraseCopy();
    setFacilityCapabilities(SERVER, { sync: false });
    await engine.startPhoneCopy();
  }
  const serverGrn = (extra: Record<string, unknown>) =>
    answerOf({ id: 'g-A2', gr_no: 'A2', date: '2026-11-20T05:00:00+00:00', customer_id: 'c1', customer_name: 'asha Traders', note: 'Server fictional note', items: [], header_images: [], statistics: {}, ...extra });

  it('a backend without sync, unchanged: one get_grn_details gives the page, its counts, rows and "Create invoice"', async () => {
    await withoutSync();
    detailsReply = async () => serverGrn({ invoices_summary: invoicesSummary(figures()), dispatches_summary: dispatchesSummary(figures()) });
    serverAnswers.get_invoices_list = invoiceList('g-A2', figures());
    await openGrn();
    expect(await screen.findByRole('tab', { name: 'Dispatches, 3' })).toBeOnTheScreen();
    await tab(/^Invoices/);
    expect(await screen.findByText('₹12,450.00')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Create invoice' })).toBeOnTheScreen();
    await settle();
    expect(detailsAsked).toEqual(['g-A2']);
    await tab(/overview/i);
    expect(screen.getByText('Server fictional note')).toBeOnTheScreen();
  });

  it('a backend without sync, unchanged: an answer with no summaries reads as none, and is not asked a second time', async () => {
    await withoutSync();
    detailsReply = async () => serverGrn({});
    await openGrn();
    await tab(/^Invoices/);
    expect(await screen.findByText('No invoices for this GRN.')).toBeOnTheScreen();
    expect(screen.queryByTestId('grn-details-section-needs-connection-invoices')).not.toBeOnTheScreen();
    await settle();
    expect(detailsAsked).toEqual(['g-A2']);
  });
});
