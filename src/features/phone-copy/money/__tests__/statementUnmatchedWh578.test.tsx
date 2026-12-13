/**
 * WH-578 on the Statement, contract product/tech/wh-578-dues-subtract-unmatched-payments.md section 4 and cases T2, T3, T4,
 * T7 (on screen), T8, T8b and T9; the words are Design's on the card (2026-12-09, with "Design, 2026-12-09 (to dev): Q1").
 *
 *   new answer (the key unlinked_taken_off_amount is there): "Already taken off: {{amount}} paid, not matched to an invoice."
 *     when the taken-off amount is above 0, then "Paid in advance: {{amount}}" when the advance is above 0;
 *   old answer (an older server, or a copy kept before the update): today's "Paid, not matched to an invoice: {{amount}}"
 *     beside the figure as that answer holds it. Never both, and the phone subtracts nothing.
 *
 * Real: the Statement screen, DuesFigures, ReportScaffold, the statement service, the store, the sync engine, the copy.
 * Faked at the edge: the server's answers, the phone's native modules, the connection, the navigator, FlashList's native
 * drawing and `Date` (11:00 am on 27 Nov 2026 in India; timers are real). The harness is moneyScreens.test.tsx's.
 *
 * Written BEFORE the build. The testIDs are the contract's (section 6, Development's proposal): dues-figures-taken-off,
 * dues-figures-advance, dues-figures-unmatched. A figure is found by its screen-reader label, "<label>: <amount>".
 */
import React from 'react';
import { act, render, screen } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { configureStore } from '@reduxjs/toolkit';
import StatementScreen from '../../../../../app/reports/statement';
import * as engine from '@/features/phone-copy/syncEngine';
import * as copyDb from '@/features/phone-copy/copyDb';
import { writeMoneyAnswer } from '@/features/phone-copy/money/moneyStore';
import { env, resetEnv, setReachable } from '@/tests/phoneCopy/phoneEnv';
import { NOW, seedMoney } from '@/tests/phoneCopy/moneyDataset';
import { B1, B2, B4, B4_BEFORE, B9, K, N, OLD, unmatchedStatement } from '@/tests/phoneCopy/duesUnmatchedDataset';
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
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => mockParams,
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
  mockParams = {};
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
const keep = (key: string, body: { as_of: string; today: string }) =>
  writeMoneyAnswer({ kind: 'statement', key, asOf: body.as_of, today: body.today, body: JSON.parse(JSON.stringify(body)) } as never);
const statementFor = (id: string) => { mockParams = { customerId: id, customerName: id }; return <StatementScreen />; };
/** The live read of today's screens (kept answers off for this facility): the service asks the server each time. */
const liveOnly = () => setFacilityCapabilities(SERVER, { sync: false });
const signInCustomerAccount = () =>
  mockStore.dispatch(setUserProfile({ id: 'profile-2', role: 'customer', name: 'Bhavin Fictional', assignedCustomerIds: [K] } as never) as never);

const exactly = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
/** True when `first` is drawn before `second` (a text or a testID of the drawn tree). */
const order = (first: string, second: string) => {
  const tree = JSON.stringify(screen.toJSON());
  return tree.indexOf(first) !== -1 && tree.indexOf(second) !== -1 && tree.indexOf(first) < tree.indexOf(second);
};
const TAKEN_OFF = 'dues-figures-taken-off';
const ADVANCE = 'dues-figures-advance';
const UNMATCHED = 'dues-figures-unmatched';
const OLD_SENTENCE = /Paid, not matched to an invoice/;

/** T2 on the screen as drawn: B1's figures. */
function expectB1() {
  expect(screen.getByLabelText('Due on invoices: ₹4,000.00')).toBeOnTheScreen();
  expect(screen.getByTestId(TAKEN_OFF)).toHaveTextContent(exactly('Already taken off: ₹1,000.00 paid, not matched to an invoice.'));
  expect(screen.queryByTestId(ADVANCE)).not.toBeOnTheScreen();
  expect(screen.queryByText(/Paid in advance/)).not.toBeOnTheScreen();
  expect(screen.queryByTestId(UNMATCHED)).not.toBeOnTheScreen();
  expect(screen.queryByText(OLD_SENTENCE)).not.toBeOnTheScreen();
}
/** T3 on the screen as drawn: B2's figures, the two lines in Design's order under the figures. */
function expectB2() {
  expect(screen.getByLabelText('Due on invoices: ₹0.00')).toBeOnTheScreen();
  expect(screen.getByTestId(TAKEN_OFF)).toHaveTextContent(exactly('Already taken off: ₹5,000.00 paid, not matched to an invoice.'));
  expect(screen.getByTestId(ADVANCE)).toHaveTextContent(exactly('Paid in advance: ₹1,000.00'));
  expect(order('Not yet invoiced: goods in store (estimate)', TAKEN_OFF)).toBe(true);
  expect(order(TAKEN_OFF, ADVANCE)).toBe(true);
  expect(order(ADVANCE, 'Estimate if the goods left today. The invoice may differ.')).toBe(true);
  expect(screen.queryByTestId(UNMATCHED)).not.toBeOnTheScreen();
  expect(screen.queryByText(OLD_SENTENCE)).not.toBeOnTheScreen();
}
/** An old answer on the screen as drawn: the figure as held, today's sentence, neither new line. */
function expectOld() {
  expect(screen.getByLabelText('Due on invoices: ₹5,000.00')).toBeOnTheScreen();
  expect(screen.getByTestId(UNMATCHED)).toHaveTextContent(exactly('Paid, not matched to an invoice: ₹1,000.00'));
  expect(screen.queryByTestId(TAKEN_OFF)).not.toBeOnTheScreen();
  expect(screen.queryByText(/Already taken off/)).not.toBeOnTheScreen();
  expect(screen.queryByTestId(ADVANCE)).not.toBeOnTheScreen();
  expect(screen.queryByText(/Paid in advance/)).not.toBeOnTheScreen();
}

describe('Statement from a new server (live read)', () => {
  it('T2 5000.00 unpaid, 1000.00 unmatched: "Due on invoices" ₹4,000.00 and the "Already taken off" line, no advance line, no old sentence', async () => {
    liveOnly();
    serverAnswers.get_customer_statement = unmatchedStatement(K, B1);
    await render(statementFor(K));
    await screen.findByText('Due on invoices');
    expectB1();
    // The invoice itself is not changed: its row still reads the full amount due.
    expect(screen.getByText('Due ₹5,000.00')).toBeOnTheScreen();
  });

  it('T3 5000.00 unpaid, 6000.00 unmatched: ₹0.00, "Already taken off: ₹5,000.00 …", then "Paid in advance: ₹1,000.00"', async () => {
    liveOnly();
    serverAnswers.get_customer_statement = unmatchedStatement(K, B2);
    await render(statementFor(K));
    await screen.findByText('Due on invoices');
    expectB2();
  });

  it('T4 no unmatched payment: neither line, and the screen is drawn as for the same answer before the new keys', async () => {
    liveOnly();
    serverAnswers.get_customer_statement = unmatchedStatement(N, B4_BEFORE, { unpaid: 3000 });
    const before = await render(statementFor(N));
    await screen.findByText('Due on invoices');
    expect(screen.getByLabelText('Due on invoices: ₹3,000.00')).toBeOnTheScreen();
    const drawnBefore = JSON.stringify(screen.toJSON());
    await before.unmount();
    forgetQueries();

    serverAnswers.get_customer_statement = unmatchedStatement(N, B4);
    await render(statementFor(N));
    await screen.findByText('Due on invoices');
    expect(screen.getByLabelText('Due on invoices: ₹3,000.00')).toBeOnTheScreen();
    for (const id of [TAKEN_OFF, ADVANCE, UNMATCHED]) expect(screen.queryByTestId(id)).not.toBeOnTheScreen();
    expect(screen.queryByText(/Already taken off|Paid in advance|Paid, not matched/)).not.toBeOnTheScreen();
    expect(JSON.stringify(screen.toJSON())).toBe(drawnBefore);
  });

  it('T8b the new keys present and null (Record payments off): the invoiced total as sent and no line of either kind', async () => {
    liveOnly();
    serverAnswers.get_customer_statement = unmatchedStatement(K, B9);
    await render(statementFor(K));
    await screen.findByText('Invoiced');
    expect(screen.getByLabelText('Invoiced: ₹5,000.00')).toBeOnTheScreen();
    for (const id of [TAKEN_OFF, ADVANCE, UNMATCHED]) expect(screen.queryByTestId(id)).not.toBeOnTheScreen();
    expect(screen.queryByText(/Already taken off|Paid in advance|Paid, not matched/)).not.toBeOnTheScreen();
  });

  it('T8b the new keys present and null are a new answer, not an old one: no line even beside an unmatched amount', async () => {
    liveOnly();
    // Never a real answer (with Record payments off the server sends unlinked_paid_amount null too): an app that took
    // null keys for an old answer would draw today's sentence with this 1000.00.
    serverAnswers.get_customer_statement = unmatchedStatement(K, { ...B9, unmatched: 1000 });
    await render(statementFor(K));
    await screen.findByText('Invoiced');
    expect(screen.getByLabelText('Invoiced: ₹5,000.00')).toBeOnTheScreen();
    for (const id of [TAKEN_OFF, ADVANCE, UNMATCHED]) expect(screen.queryByTestId(id)).not.toBeOnTheScreen();
    expect(screen.queryByText(/Already taken off|Paid in advance|Paid, not matched/)).not.toBeOnTheScreen();
  });
});

describe('Statement from an old answer', () => {
  it('T8 an older server (no new key): "Due on invoices" ₹5,000.00 as sent, today\'s sentence with ₹1,000.00, neither new line', async () => {
    liveOnly();
    serverAnswers.get_customer_statement = unmatchedStatement(K, OLD);
    await render(statementFor(K));
    await screen.findByText('Due on invoices');
    expectOld();
  });

  it('T8 an older server with more unmatched money than is due: the figure is not lowered by the phone and nothing reads "in advance"', async () => {
    liveOnly();
    serverAnswers.get_customer_statement = unmatchedStatement(K, { due: 5000, unmatched: 6000 });
    await render(statementFor(K));
    await screen.findByText('Due on invoices');
    expect(screen.getByLabelText('Due on invoices: ₹5,000.00')).toBeOnTheScreen();
    expect(screen.getByTestId(UNMATCHED)).toHaveTextContent(exactly('Paid, not matched to an invoice: ₹6,000.00'));
    expect(screen.queryByTestId(TAKEN_OFF)).not.toBeOnTheScreen();
    expect(screen.queryByTestId(ADVANCE)).not.toBeOnTheScreen();
  });

  it('T8 a copy kept before the update, offline: ₹5,000.00, today\'s sentence, neither new line, and the server is not asked', async () => {
    await loadCopy();
    await keep(K, unmatchedStatement(K, OLD));
    await connection(true);
    await render(statementFor(K));
    await screen.findByTestId('money-age-line');
    expectOld();
    expect(serverCalls).toEqual([]);
  });

  it('T8 a copy kept before the update is replaced when the Statement is opened online: the new answer\'s lines, the old sentence gone', async () => {
    await loadCopy();
    await keep(K, unmatchedStatement(K, OLD));
    serverAnswers.get_customer_statement = unmatchedStatement(K, B1, { asOf: NOW });
    await render(statementFor(K));
    expect(await screen.findByLabelText('Due on invoices: ₹4,000.00')).toBeOnTheScreen();
    expectB1();
  });
});

describe('Statement from a kept answer of a new server', () => {
  it('T8 a copy stored from B2\'s answer draws offline as T3', async () => {
    await loadCopy();
    await keep(K, unmatchedStatement(K, B2));
    await connection(true);
    await render(statementFor(K));
    await screen.findByTestId('money-age-line');
    expectB2();
    expect(serverCalls).toEqual([]);
  });

  it('T8 a new answer read online is kept with its new keys and draws the same offline', async () => {
    await loadCopy();
    serverAnswers.get_customer_statement = unmatchedStatement(K, B2, { asOf: NOW });
    const online = await render(statementFor(K));
    expect(await screen.findByLabelText('Due on invoices: ₹0.00')).toBeOnTheScreen();
    await online.unmount();
    forgetQueries();
    serverCalls.length = 0;
    await connection(true);
    await render(statementFor(K));
    await screen.findByTestId('money-age-line');
    expectB2();
    expect(serverCalls).toEqual([]);
  });
});

describe('T9: a customer account sees the same lines on its own Statement', () => {
  it('T9 live read (no copy for the account): B1 draws as T2', async () => {
    signInCustomerAccount();
    await engine.startPhoneCopy();
    expect(await engine.syncNow('open')).toBe('off');
    serverAnswers.get_customer_statement = unmatchedStatement(K, B1);
    await render(statementFor(K));
    await screen.findByText('Due on invoices');
    expectB1();
  });

  it('T9 live read: B2 draws as T3', async () => {
    signInCustomerAccount();
    await engine.startPhoneCopy();
    expect(await engine.syncNow('open')).toBe('off');
    serverAnswers.get_customer_statement = unmatchedStatement(K, B2);
    await render(statementFor(K));
    await screen.findByText('Due on invoices');
    expectB2();
  });

  it('T9 kept answer, offline (feed format 7): B2 draws as T3', async () => {
    env.feed.format = 7;
    signInCustomerAccount();
    await loadCopy();
    await keep(K, unmatchedStatement(K, B2));
    await connection(true);
    await render(statementFor(K));
    await screen.findByTestId('money-age-strip');
    expectB2();
    expect(serverCalls).toEqual([]);
  });

  it('T9 a copy kept before the update, offline: the account sees today\'s sentence', async () => {
    env.feed.format = 7;
    signInCustomerAccount();
    await loadCopy();
    await keep(K, unmatchedStatement(K, OLD));
    await connection(true);
    await render(statementFor(K));
    await screen.findByTestId('money-age-strip');
    expectOld();
  });
});

describe('T7: Gujarati on the Statement', () => {
  it('T7 a new answer: Design\'s two sentences with the amounts in Gujarati digits', async () => {
    await setLanguage('gu');
    liveOnly();
    serverAnswers.get_customer_statement = unmatchedStatement(K, B2);
    await render(statementFor(K));
    await screen.findByText('ઇન્વૉઇસની બાકી રકમ');
    expect(screen.getByLabelText('ઇન્વૉઇસની બાકી રકમ: ₹૦.૦૦')).toBeOnTheScreen();
    const takenOff = screen.getByTestId(TAKEN_OFF);
    expect(takenOff).toHaveTextContent(exactly('બાદ કરેલી રકમ: ₹૫,૦૦૦.૦૦, જે ચૂકવાઈ છે પણ કોઈ ઇન્વૉઇસ સાથે જોડાયેલી નથી.'));
    expect(takenOff).not.toHaveTextContent(/[0-9]/);
    const advance = screen.getByTestId(ADVANCE);
    expect(advance).toHaveTextContent(exactly('ઍડવાન્સ જમા: ₹૧,૦૦૦.૦૦'));
    expect(advance).not.toHaveTextContent(/[0-9]/);
    expect(screen.queryByTestId(UNMATCHED)).not.toBeOnTheScreen();
    expect(screen.queryByText(/ચૂકવેલી રકમ, કોઈ ઇન્વૉઇસ સાથે જોડાયેલી નથી/)).not.toBeOnTheScreen();
  });

  it('T7 an old answer: today\'s Gujarati sentence, as built, with the amount in Gujarati digits', async () => {
    await setLanguage('gu');
    liveOnly();
    serverAnswers.get_customer_statement = unmatchedStatement(K, OLD);
    await render(statementFor(K));
    await screen.findByText('ઇન્વૉઇસની બાકી રકમ');
    expect(screen.getByLabelText('ઇન્વૉઇસની બાકી રકમ: ₹૫,૦૦૦.૦૦')).toBeOnTheScreen();
    expect(screen.getByTestId(UNMATCHED)).toHaveTextContent(exactly('ચૂકવેલી રકમ, કોઈ ઇન્વૉઇસ સાથે જોડાયેલી નથી: ₹૧,૦૦૦.૦૦'));
    expect(screen.queryByTestId(TAKEN_OFF)).not.toBeOnTheScreen();
    expect(screen.queryByTestId(ADVANCE)).not.toBeOnTheScreen();
  });
});
