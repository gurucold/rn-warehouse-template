/**
 * WH-578 on "Customer dues", contract product/tech/wh-578-dues-subtract-unmatched-payments.md section 4 and cases T5, T6,
 * T7 (on the row), T8a and T8b; the words are Design's on the card (2026-12-09, with "Design, 2026-12-09 (to dev): Q1").
 *
 *   new answer (the row has the key unlinked_taken_off_amount): the lowered "Due on invoices" and, when the advance is
 *     above 0, a fourth figure "Paid in advance"; nothing extra otherwise;
 *   old answer (an older server, or a copy kept before the update): today's fourth figure "Paid, not matched to an invoice"
 *     with all the unmatched money, beside the figure as that answer holds it.
 * The total card shows the server's totals; the phone adds and subtracts nothing.
 *
 * Real: the Customer dues screen, its rows, DuesFigures, ReportScaffold, the filter config and view, the statement service,
 * the store, the sync engine, the copy. Faked at the edge: the server's answers, the phone's native modules, the connection,
 * the navigator, FlashList's native drawing and `Date` (11:00 am on 27 Nov 2026 in India; timers are real). The harness is
 * moneyScreens.test.tsx's.
 *
 * Written BEFORE the build. The testIDs are the contract's (section 6, Development's proposal): dues-row-advance-<customer_id>
 * and dues-row-unmatched-<customer_id>. A row is the button whose screen-reader label starts with the customer's name.
 */
import React from 'react';
import { act, render, screen, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { configureStore } from '@reduxjs/toolkit';
import DuesScreen from '../../../../../app/reports/customer-dues';
import * as engine from '@/features/phone-copy/syncEngine';
import * as copyDb from '@/features/phone-copy/copyDb';
import { writeMoneyAnswer } from '@/features/phone-copy/money/moneyStore';
import { customerDuesConfig, customerDuesView } from '@/features/filters/configs/reports/customerDues';
import type { FilterContext } from '@/features/filters/types';
import { mapKeptDues } from '@/services/reporting/statement-service';
import { env, resetEnv, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { NOW, seedMoney } from '@/tests/phoneCopy/moneyDataset';
import { B2, B9, K, L, M, N, OLD, P, Q, R, UNMATCHED_NAMES, duesB5, duesB6, duesOld, unmatchedDues, unmatchedRow } from '@/tests/phoneCopy/duesUnmatchedDataset';
import { resetScreenFocus } from '@/tests/components/focusHarness';
import { forgetQueries, makeQueryUpdatesImmediate } from '@/tests/helpers/reportQueries';
import { saveOperatorServer } from '@/config/operatorServer';
import { resetFacilityCapabilities, setFacilityCapabilities } from '@/config/facilityCapabilities';
import { runSessionScopedClears } from '@/config/sessionScopedRegistry';
import authReducer, { setUserProfile } from '@/store/slices/authSlice';
import listFilterReducer from '@/store/slices/listFilterSlice';
import reportPrefsReducer from '@/store/slices/reportPrefsSlice';
import themeReducer from '@/store/slices/themeSlice';
import { setLanguage } from '@/i18n';

jest.mock('expo-sqlite', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.sqlite(), { virtual: true });
jest.mock('expo-secure-store', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.secureStore());
jest.mock('expo-file-system', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.fileSystem());
jest.mock('@/config/supabaseConfig', () => ({
  ...require('@/tests/phoneCopy/phoneEnv').mockFactories.supabase(),
  RequestTimeoutError: class RequestTimeoutError extends Error {},
}));
jest.mock('@react-native-community/netinfo', () => require('@/tests/phoneCopy/phoneEnv').mockFactories.netinfo());
jest.mock('@/config/lanTransport', () => ({
  ...require('@/tests/phoneCopy/phoneEnv').mockFactories.lan(),
  setLanContext: () => undefined,
}));
jest.mock('@/config/sentryConfig', () => ({ setSentryUser: jest.fn(), clearSentryUser: jest.fn(), captureException: jest.fn(), captureMessage: jest.fn() }));
let mockStore: { getState: () => unknown; subscribe: (l: () => void) => () => void; dispatch: (a: never) => unknown };
jest.mock('@/store', () => ({ get store() { return mockStore; } }));
jest.mock('@/store/hooks', () => {
  const { useRef, useSyncExternalStore } = require('react');
  return {
    useAppSelector: (selector: (state: unknown) => unknown) => {
      const last = useRef(null);
      const read = () => {
        const state = mockStore.getState();
        if (!last.current || last.current.state !== state || last.current.selector !== selector) {
          last.current = { state, selector, value: selector(state) };
        }
        return last.current.value;
      };
      return useSyncExternalStore(mockStore.subscribe, read);
    },
    useAppDispatch: () => mockStore.dispatch,
  };
});
const mockNet = {
  offline: false,
  listeners: new Set<() => void>(),
  subscribe(listener: () => void) { mockNet.listeners.add(listener); return () => { mockNet.listeners.delete(listener); }; },
  set(offline: boolean) { mockNet.offline = offline; for (const listener of [...mockNet.listeners]) listener(); },
};
jest.mock('@/hooks/useNetworkStatus', () => {
  const { useSyncExternalStore } = require('react');
  const useOffline = () => useSyncExternalStore(mockNet.subscribe, () => mockNet.offline);
  return { useIsOffline: useOffline, useNetworkStatus: () => ({ isConnected: !useOffline(), type: 'wifi' }) };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({}),
  useFocusEffect: require('@/tests/components/focusHarness').useFocusEffect,
  Redirect: () => null,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-paper', () => ({ ActivityIndicator: 'ActivityIndicator' }));
jest.mock('@/hooks/useCanPrint', () => ({ useCanPrint: () => false }));
jest.mock('@/hooks/useHaptics', () => ({ triggerLightTap: jest.fn(), triggerSelection: jest.fn(), triggerMediumTap: jest.fn() }));
jest.mock('@shopify/flash-list', () => {
  const React = require('react');
  const draw = (part: unknown) => (typeof part === 'function' ? React.createElement(part) : part ?? null);
  return {
    FlashList: React.forwardRef((props: any, ref: unknown) => {
      React.useImperativeHandle(ref, () => ({ scrollToOffset: () => {}, scrollToIndex: () => {} }));
      return React.createElement(React.Fragment, null, draw(props.ListHeaderComponent),
        props.data.map((item: any, index: number) =>
          React.createElement(React.Fragment, { key: props.keyExtractor(item, index) }, props.renderItem({ item, index }))),
        props.data.length ? null : draw(props.ListEmptyComponent), draw(props.ListFooterComponent));
    }),
  };
});

const SERVER = { origin: 'https://warehouse.example.test', instanceId: 'instance-a', displayName: 'Fictional Cold Store', companyName: 'Fictional Cold Store' };
const serverCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
let serverAnswers: Record<string, unknown> = {};
const LOST = { data: null, error: { message: 'Network request failed' } };
jest.setTimeout(30_000);
let restoreQueries: () => void;
beforeAll(() => { restoreQueries = makeQueryUpdatesImmediate(); });
afterAll(() => restoreQueries());

beforeEach(async () => {
  jest.useFakeTimers({ now: Date.parse(NOW), doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'performance'] });
  for (const level of ['log', 'info', 'warn', 'error', 'debug', 'time', 'timeEnd'] as const) jest.spyOn(console, level).mockImplementation(() => undefined);
  resetEnv();
  seedMoney();
  forgetQueries();
  serverCalls.length = 0;
  serverAnswers = {};
  mockNet.offline = false;
  resetScreenFocus();
  const feedRpc = env.feed.rpc;
  env.feed.rpc = async (name: string, args: Record<string, unknown> = {}) => {
    if (name.startsWith('get_sync_')) return feedRpc(name, args);
    serverCalls.push({ name, args });
    return name in serverAnswers ? { data: serverAnswers[name], error: null } : LOST;
  };
  await saveOperatorServer(SERVER);
  setFacilityCapabilities(SERVER, { sync: true });
  const store = configureStore({ reducer: { auth: authReducer, listFilters: listFilterReducer, reportPrefs: reportPrefsReducer, theme: themeReducer } });
  mockStore = store as unknown as typeof mockStore;
  mockStore.dispatch(setUserProfile({ id: 'profile-1', role: 'admin', name: 'Asha Fictional' } as never) as never);
});
afterEach(async () => {
  forgetQueries();
  await runSessionScopedClears({ dispatch: () => undefined });
  await engine.stopPhoneCopy();
  engine.setCopyOffline(false);
  await copyDb.eraseCopy();
  await AsyncStorage.clear();
  resetFacilityCapabilities();
  await setLanguage('en');
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function loadCopy() {
  await engine.startPhoneCopy();
  expect(await engine.syncNow('open')).toBe('done');
}
async function connection(offline: boolean) {
  await act(async () => { await setReachable(!offline); engine.setCopyOffline(offline); mockNet.set(offline); });
}
/** A kept answer as the phone stores one: the server's body whole, as JSON. */
const keep = (body: { as_of: string; today: string }) =>
  writeMoneyAnswer({ kind: 'dues', key: '', asOf: body.as_of, today: body.today, body: JSON.parse(JSON.stringify(body)) } as never);
/** The live read of today's screens (kept answers off for this facility): the service asks the server each time. */
const liveOnly = () => setFacilityCapabilities(SERVER, { sync: false });

const name = (id: string) => UNMATCHED_NAMES[id];
/** A customer's row: the button whose screen-reader label starts with the name. */
const row = (id: string) => screen.getByRole('button', { name: new RegExp(`^${name(id)}, `) });
const rowLabel = (id: string): string => row(id).props.accessibilityLabel;
/** The amounts a row draws, top to bottom. */
const rowAmounts = (id: string) => within(row(id)).getAllByText(/^₹/).map(node => String(node.props.children));
const rupeesDrawn = (text: string) => Number(text.replace(/[₹,]/g, ''));
/** The customers in the order they are drawn. */
const drawnOrder = (ids: string[]) => {
  const tree = JSON.stringify(screen.toJSON());
  return [...ids].sort((a, b) => tree.indexOf(`${name(a)}, `) - tree.indexOf(`${name(b)}, `));
};
const THREE = 'Due on invoices: ₹4,000.00, Not yet invoiced: goods that have left: ₹0.00, Not yet invoiced: goods in store (estimate): ₹0.00';

/** T5 on the screen as drawn (duesB5): K's row of B1 and M's row of B8. */
function expectNewRows() {
  // K: the lowered due first, three figures, nothing extra (the Statement explains what was taken off).
  expect(rowLabel(K)).toBe(`Bhavin Foods, ${THREE}`);
  expect(rowAmounts(K)).toEqual(['₹4,000.00', '₹0.00', '₹0.00']);
  expect(screen.queryByTestId(`dues-row-advance-${K}`)).not.toBeOnTheScreen();
  // M: due 0 with goods in store, and the left-over as the fourth figure, also read out.
  expect(rowAmounts(M)).toEqual(['₹0.00', '₹0.00', '₹350.00', '₹1,000.00']);
  expect(within(row(M)).getByText('Paid in advance')).toBeOnTheScreen();
  expect(screen.getByTestId(`dues-row-advance-${M}`)).toHaveTextContent(/₹1,000\.00/);
  expect(rowLabel(M)).toBe(
    'Dhruv Fictional, Due on invoices: ₹0.00, Not yet invoiced: goods that have left: ₹0.00, Not yet invoiced: goods in store (estimate): ₹350.00, Paid in advance: ₹1,000.00'
  );
  // Neither row carries today's figure: not K's 1000.00 unmatched, not M's 6000.00.
  for (const id of [K, M, N, L]) expect(screen.queryByTestId(`dues-row-unmatched-${id}`)).not.toBeOnTheScreen();
  expect(screen.queryByText('Paid, not matched to an invoice')).not.toBeOnTheScreen();
  expect(screen.queryByText('₹6,000.00')).not.toBeOnTheScreen();
}
/** T8a on the screen as drawn (duesOld): K's row as built before this card. */
function expectOldRow() {
  expect(rowAmounts(K)).toEqual(['₹5,000.00', '₹0.00', '₹0.00', '₹1,000.00']);
  expect(within(row(K)).getByText('Paid, not matched to an invoice')).toBeOnTheScreen();
  expect(screen.getByTestId(`dues-row-unmatched-${K}`)).toHaveTextContent(/₹1,000\.00/);
  expect(rowLabel(K)).toBe(
    'Bhavin Foods, Due on invoices: ₹5,000.00, Not yet invoiced: goods that have left: ₹0.00, Not yet invoiced: goods in store (estimate): ₹0.00, Paid, not matched to an invoice: ₹1,000.00'
  );
  expect(screen.queryByTestId(`dues-row-advance-${K}`)).not.toBeOnTheScreen();
  expect(screen.queryByText('Paid in advance')).not.toBeOnTheScreen();
  // N has no unmatched money: three figures, as today.
  expect(rowAmounts(N)).toEqual(['₹3,000.00', '₹0.00', '₹0.00']);
  expect(screen.queryByTestId(`dues-row-unmatched-${N}`)).not.toBeOnTheScreen();
}

describe('"Customer dues" rows from a new server', () => {
  it('T5 live read: B1\'s row shows ₹4,000.00 first and no fourth figure; M\'s row (B8) shows "Paid in advance" ₹1,000.00, read out too; no "Paid, not matched" figure', async () => {
    liveOnly();
    serverAnswers.get_customer_dues = duesB5();
    await render(<DuesScreen />);
    await screen.findByText('Bhavin Foods');
    expectNewRows();
  });

  it('T5 kept answer, offline: the same rows', async () => {
    await loadCopy();
    await keep(duesB5());
    await connection(true);
    await render(<DuesScreen />);
    await screen.findByTestId('money-age-line');
    expectNewRows();
    expect(serverCalls).toEqual([]);
  });

  it('T5 a covered customer listed for its goods with exactly 0.00 advance shows no fourth figure', async () => {
    liveOnly();
    // 5000.00 unpaid and 5000.00 unmatched: due 0.00, taken off 5000.00, advance 0.00; listed for its goods in store.
    const covered = { due: 0, unmatched: 5000, added: { invoices_unpaid_amount: 5000, unlinked_taken_off_amount: 5000, advance_paid_amount: 0 } };
    serverAnswers.get_customer_dues = unmatchedDues([unmatchedRow(M, covered, 350)], 0);
    await render(<DuesScreen />);
    await screen.findByText('Dhruv Fictional');
    expect(rowAmounts(M)).toEqual(['₹0.00', '₹0.00', '₹350.00']);
    expect(screen.queryByTestId(`dues-row-advance-${M}`)).not.toBeOnTheScreen();
    expect(screen.queryByTestId(`dues-row-unmatched-${M}`)).not.toBeOnTheScreen();
    expect(screen.queryByText(/Paid in advance|Paid, not matched/)).not.toBeOnTheScreen();
  });

  it('T8b the new keys present and null (Record payments off): three figures with the invoiced total, no fourth of either kind', async () => {
    liveOnly();
    serverAnswers.get_customer_dues = unmatchedDues([unmatchedRow(K, B9)], 5000, { basis: 'invoiced' });
    await render(<DuesScreen />);
    await screen.findByText('Bhavin Foods');
    expect(rowLabel(K)).toBe('Bhavin Foods, Invoiced: ₹5,000.00, Not yet invoiced: goods that have left: ₹0.00, Not yet invoiced: goods in store (estimate): ₹0.00');
    expect(rowAmounts(K)).toEqual(['₹5,000.00', '₹0.00', '₹0.00']);
    expect(screen.queryByTestId(`dues-row-advance-${K}`)).not.toBeOnTheScreen();
    expect(screen.queryByTestId(`dues-row-unmatched-${K}`)).not.toBeOnTheScreen();
  });

  it('T8b the new keys present and null are a new answer, not an old one: no fourth figure even beside an unmatched amount', async () => {
    liveOnly();
    // Never a real answer (with Record payments off the server sends unlinked_paid_amount null too): an app that took
    // null keys for an old answer would draw today's fourth figure with this 1000.00.
    serverAnswers.get_customer_dues = unmatchedDues([unmatchedRow(K, { ...B9, unmatched: 1000 })], 5000, { basis: 'invoiced' });
    await render(<DuesScreen />);
    await screen.findByText('Bhavin Foods');
    expect(rowAmounts(K)).toEqual(['₹5,000.00', '₹0.00', '₹0.00']);
    expect(screen.queryByTestId(`dues-row-advance-${K}`)).not.toBeOnTheScreen();
    expect(screen.queryByTestId(`dues-row-unmatched-${K}`)).not.toBeOnTheScreen();
    expect(screen.queryByText(/Paid in advance|Paid, not matched/)).not.toBeOnTheScreen();
  });
});

describe('T6: the total card, the order and the sort', () => {
  it('T6 the total card shows the totals as sent (₹9,500.00 for B5), which is the sum of the rows drawn; M\'s advance is not taken off it', async () => {
    liveOnly();
    serverAnswers.get_customer_dues = duesB5();
    await render(<DuesScreen />);
    await screen.findByText('Bhavin Foods');
    expect(screen.getByLabelText('Due on invoices: ₹9,500.00')).toBeOnTheScreen();
    const firstFigures = [K, N, L, M].map(id => rowAmounts(id)[0]);
    expect(firstFigures).toEqual(['₹4,000.00', '₹3,000.00', '₹2,500.00', '₹0.00']);
    expect(firstFigures.map(rupeesDrawn).reduce((sum, amount) => sum + amount, 0)).toBe(9500);
    // No total of the advance, and no total of all unmatched money.
    expect(screen.getAllByText('Paid in advance')).toHaveLength(1);
    expect(screen.queryByTestId('dues-figures-advance')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('dues-figures-taken-off')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('dues-figures-unmatched')).not.toBeOnTheScreen();
  });

  it('T6 the total is the server\'s, not a sum the phone makes', async () => {
    liveOnly();
    // Never a real answer (the server's total is the sum of its rows): a phone that added the rows would show 9,500.00.
    serverAnswers.get_customer_dues = { ...duesB5(), totals: { invoices_amount: 9507, not_invoiced_left: 0, not_invoiced_in_store: 350 } };
    await render(<DuesScreen />);
    await screen.findByText('Bhavin Foods');
    expect(screen.getByLabelText('Due on invoices: ₹9,507.00')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Due on invoices: ₹9,500.00')).not.toBeOnTheScreen();
  });

  it('T6 "Most due" keeps the answer\'s order: Q (3000.00), R (1000.00), P (500.00 after 4500.00 is taken off 5000.00)', async () => {
    liveOnly();
    serverAnswers.get_customer_dues = duesB6();
    await render(<DuesScreen />);
    await screen.findByText('Pallav Fictional');
    expect(screen.getByRole('button', { name: /Sorted by Most due/ })).toBeOnTheScreen();
    expect(drawnOrder([P, Q, R])).toEqual([Q, R, P]);
    expect(rowAmounts(P)).toEqual(['₹500.00', '₹0.00', '₹0.00']);
  });

  it('T6 the sort "Due on invoices" orders by the lowered figure, not by what was unpaid before', () => {
    const staff: FilterContext = { role: 'staff', isWarehouseRole: true, assignedCustomers: [] };
    const config = customerDuesConfig('due', false);
    // Given to the sort in another order than the answer's, so the order is the sort's own.
    const rows = mapKeptDues(unmatchedDues([unmatchedRow(P, { due: 500, unmatched: 4500, added: { invoices_unpaid_amount: 5000, unlinked_taken_off_amount: 4500, advance_paid_amount: 0 } }),
      unmatchedRow(R, { due: 1000, unmatched: 0, added: { invoices_unpaid_amount: 1000, unlinked_taken_off_amount: 0, advance_paid_amount: 0 } }),
      unmatchedRow(Q, { due: 3000, unmatched: 0, added: { invoices_unpaid_amount: 3000, unlinked_taken_off_amount: 0, advance_paid_amount: 0 } })], 4500)).customers;
    const sorted = (order: 'asc' | 'desc') => customerDuesView(rows, config.toRequest({}, { field: 'invoices', order }, staff).view).map(r => r.customer_id);
    expect(config.sort?.options.find(option => option.field === 'invoices')?.label).toBe('Due on invoices');
    expect(sorted('desc')).toEqual([Q, R, P]);
    expect(sorted('asc')).toEqual([P, R, Q]);
  });
});

describe('T8a: an old answer on "Customer dues"', () => {
  it('T8a live from an older server: the row shows ₹5,000.00 and the fourth figure "Paid, not matched to an invoice" ₹1,000.00, no "Paid in advance"', async () => {
    liveOnly();
    serverAnswers.get_customer_dues = duesOld();
    await render(<DuesScreen />);
    await screen.findByText('Bhavin Foods');
    expectOldRow();
  });

  it('T8a a copy kept before the update, offline: the same row, and the server is not asked', async () => {
    await loadCopy();
    await keep(duesOld());
    await connection(true);
    await render(<DuesScreen />);
    await screen.findByTestId('money-age-line');
    expectOldRow();
    expect(serverCalls).toEqual([]);
  });

  it('T8a an older server with more unmatched money than is due: the figure is not lowered by the phone and nothing reads "Paid in advance"', async () => {
    liveOnly();
    serverAnswers.get_customer_dues = unmatchedDues([unmatchedRow(K, { due: 5000, unmatched: 6000 })], 5000);
    await render(<DuesScreen />);
    await screen.findByText('Bhavin Foods');
    expect(rowAmounts(K)).toEqual(['₹5,000.00', '₹0.00', '₹0.00', '₹6,000.00']);
    expect(screen.getByTestId(`dues-row-unmatched-${K}`)).toHaveTextContent(/₹6,000\.00/);
    expect(screen.queryByTestId(`dues-row-advance-${K}`)).not.toBeOnTheScreen();
    expect(screen.queryByText('Paid in advance')).not.toBeOnTheScreen();
  });

  it('T8a a copy kept before the update is replaced when the list is opened online: the new answer\'s rows', async () => {
    await loadCopy();
    await keep(duesOld());
    serverAnswers.get_customer_dues = duesB5({ asOf: NOW });
    await render(<DuesScreen />);
    expect(await screen.findByText('Dhruv Fictional')).toBeOnTheScreen();
    expectNewRows();
  });
});

describe('T7: Gujarati on a "Customer dues" row', () => {
  it('T7 a new answer: "ઍડવાન્સ જમા" with the amount in Gujarati digits, on the row and in its screen-reader label', async () => {
    await setLanguage('gu');
    liveOnly();
    serverAnswers.get_customer_dues = unmatchedDues([unmatchedRow(M, B2, 350)], 0);
    await render(<DuesScreen />);
    await screen.findByText('Dhruv Fictional');
    expect(within(row(M)).getByText('ઍડવાન્સ જમા')).toBeOnTheScreen();
    expect(screen.getByTestId(`dues-row-advance-${M}`)).toHaveTextContent(/₹૧,૦૦૦\.૦૦/);
    expect(rowLabel(M)).toMatch(/, ઍડવાન્સ જમા: ₹૧,૦૦૦\.૦૦$/);
    expect(rowLabel(M)).not.toMatch(/[0-9]/);
    expect(screen.queryByText('ચૂકવેલી રકમ, કોઈ ઇન્વૉઇસ સાથે જોડાયેલી નથી')).not.toBeOnTheScreen();
  });

  it('T7 an old answer: today\'s Gujarati label, as built, with the amount in Gujarati digits', async () => {
    await setLanguage('gu');
    liveOnly();
    serverAnswers.get_customer_dues = duesOld();
    await render(<DuesScreen />);
    await screen.findByText('Bhavin Foods');
    expect(within(row(K)).getByText('ચૂકવેલી રકમ, કોઈ ઇન્વૉઇસ સાથે જોડાયેલી નથી')).toBeOnTheScreen();
    expect(screen.getByTestId(`dues-row-unmatched-${K}`)).toHaveTextContent(/₹૧,૦૦૦\.૦૦/);
    expect(rowLabel(K)).toMatch(/, ચૂકવેલી રકમ, કોઈ ઇન્વૉઇસ સાથે જોડાયેલી નથી: ₹૧,૦૦૦\.૦૦$/);
    expect(screen.queryByText('ઍડવાન્સ જમા')).not.toBeOnTheScreen();
  });
});
