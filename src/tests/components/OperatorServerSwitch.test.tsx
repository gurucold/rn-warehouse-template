import React from 'react';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { configureStore } from '@reduxjs/toolkit';
import { router } from 'expo-router';
import { OperatorServerSelection } from '@/components/OperatorServerSelection';
import { useAppDispatch } from '@/store/hooks';
import { logout } from '@/store/slices/authSlice';
import grnReducer, { updateHeader as updateGrn } from '@/store/slices/grnFormSlice';
import dispatchReducer, { updateHeader as updateDispatch, saveSnapshot, rollbackToSnapshot, resetForm, setError } from '@/store/slices/dispatchFormSlice';
import invoiceReducer, { updateHeader as updateInvoice } from '@/store/slices/invoiceFormSlice';
import ConfigService from '@/services/configService';
import { clearAutocompleteCache } from '@/services/autocomplete-service';
import { clearAllCaches } from '@/utils/cacheManager';
import { sweepSharedDocuments } from '@/utils/shareDocument';
import { queryClient } from '@/lib/queryClient';
import { beginOperatorSwitch, clearPendingEnrollment, endOperatorSwitch, getPendingEnrollmentToken, signOutPendingEnrollment } from '@/config/supabaseConfig';
import { commitStagedOperatorServer, discoverOperator, getActiveOperatorServer, stageOperatorServer } from '@/config/operatorServer';

// The theme reads the build's brand pack from expo-constants (WH-141); this test replaces react-native wholesale, so give it a plain config.
jest.mock('expo', () => ({ requireOptionalNativeModule: jest.fn(() => null) }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: {} } }));
// The phone copy (WH-298) is now reached through the session teardown; its native database module is not needed here.
// The phone copy's sync engine (loaded through the store's session state) listens to NetInfo; the native module is not here.
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: jest.fn(), addEventListener: jest.fn(() => jest.fn()) },
}));
jest.mock('@/config/sentryConfig', () => ({ setSentryUser: jest.fn(), clearSentryUser: jest.fn(), captureException: jest.fn(), captureMessage: jest.fn() }));
jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn(), deleteDatabaseAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({
  Paths: {
    cache: { uri: 'file:///phone/cache/' },
    document: { uri: 'file:///phone/documents/' },
  },
  File: class {
    exists = false;
    delete() {}
  },
  Directory: class {
    exists = false;
    list() { return []; }
    delete() {}
  },
}));
jest.mock('react-native', () => {
  const React = require('react');
  function flatten(style: unknown): unknown {
    return Array.isArray(style) ? Object.assign({}, ...style.map(entry => flatten(entry) as object)) : style ?? {};
  }
  const element = (name: string) => ({ children, ...props }: Record<string, unknown>) =>
    React.createElement(name, props, children);
  return {
    View: element('View'), Text: element('Text'), TextInput: element('TextInput'),
    Modal: element('Modal'), ActivityIndicator: element('ActivityIndicator'),
    ScrollView: element('ScrollView'), KeyboardAvoidingView: element('KeyboardAvoidingView'),
    Keyboard: { dismiss: jest.fn() },
    Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default },
    // flatten is for Testing Library, which reads styles to find what is hidden.
    Alert: { alert: jest.fn() }, StyleSheet: { create: (styles: unknown) => styles, flatten },
  };
});
// The "Update the app" screen has its own tests; it is not rendered here.
jest.mock('@/components/AppTooOldScreen', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-camera', () => ({ CameraView: () => null, useCameraPermissions: () => [{ granted: true }, jest.fn()] }));
jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  return { SafeAreaView: ({ children, ...props }: Record<string, unknown>) => React.createElement('SafeAreaView', props, children) };
});
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'MaterialCommunityIcons' }));
jest.mock('@/components/EdgeToEdgeStatusBar', () => ({ EdgeToEdgeStatusBar: () => null }));
jest.mock('@/hooks/useTheme', () => {
  const tokens = jest.requireActual('@/theme/tokens').getTokens('orange', 'light');
  return { useTokens: () => tokens, useThemedStyles: (factory: (t: unknown) => unknown) => factory(tokens) };
});
jest.mock('expo-router', () => ({ router: { back: jest.fn(), replace: jest.fn() } }));
jest.mock('@/components/ui/Button', () => {
  const React = require('react');
  // The stand-in draws what a person finds: a pressable with the button role and its label as text.
  return {
    Button: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('View', { ...props, accessible: true, accessibilityRole: 'button' }, React.createElement('Text', null, children)),
  };
});
jest.mock('@/store/hooks', () => ({ useAppDispatch: jest.fn() }));
// The language switch has its own controls and store access; it is not under test here.
jest.mock('@/components/LanguageSwitch', () => ({ LanguageSwitch: () => null }));
jest.mock('@/i18n/useAppLanguage', () => ({
  useAppLanguage: () => ({ language: 'en', preference: 'system', setPreference: jest.fn() }),
}));
jest.mock('@/store/slices/authSlice', () => ({ logout: jest.fn(() => ({ type: 'test/logout' })) }));
jest.mock('@/services/configService', () => ({ __esModule: true, default: { clearCache: jest.fn() } }));
jest.mock('@/services/autocomplete-service', () => ({ clearAutocompleteCache: jest.fn() }));
// The shared teardown (clearSessionScopedState) stays real so the form reducers
// below prove every draft is gone before the new origin commits.
jest.mock('@/utils/cacheManager', () => ({ clearAllCaches: jest.fn() }));
jest.mock('@/utils/shareDocument', () => ({ sweepSharedDocuments: jest.fn() }));
jest.mock('@/utils/imageCache', () => ({ clearImageCaches: jest.fn(async () => {}) }));
jest.mock('@/lib/queryClient', () => ({ queryClient: { isMutating: jest.fn(), cancelQueries: jest.fn(), clear: jest.fn() } }));
jest.mock('@/config/supabaseConfig', () => ({
  beginOperatorSwitch: jest.fn(), endOperatorSwitch: jest.fn(),
  clearPendingEnrollment: jest.fn(), getPendingEnrollmentToken: jest.fn(), signOutPendingEnrollment: jest.fn(),
}));
jest.mock('@/config/operatorServer', () => ({
  discoverOperator: jest.fn(), commitStagedOperatorServer: jest.fn(),
  getActiveOperatorServer: jest.fn(), loadOperatorServer: jest.fn(async () => null), parseOperatorOrigin: jest.fn(), stageOperatorServer: jest.fn(),
}));

const previous = { origin: 'https://first.example.test', instanceId: 'instance-first', displayName: 'Fictional First', companyName: 'Fictional Company' };
const next = { origin: 'https://second.example.test', instanceId: 'instance-second', displayName: 'Fictional Second', companyName: 'Fictional Company' };
const makeStore = () => configureStore({ reducer: {
  grn: grnReducer, dispatch: dispatchReducer, invoice: invoiceReducer,
} });
let store: ReturnType<typeof makeStore>;
let emptyState: ReturnType<typeof store.getState>;
let events: string[];

// A reset form is dated "now" (the default dispatch date), so the clock is held
// still: only then is a reset store exactly equal to a fresh one. Timers are
// left real; only Date is fixed.
beforeAll(() => {
  jest.useFakeTimers({
    now: new Date('2026-10-10T06:00:00Z'),
    doNotFake: [
      'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame',
      'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval',
      'setTimeout', 'clearTimeout',
    ],
  });
});
afterAll(() => jest.useRealTimers());

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(Alert.alert).mockReset();
  jest.mocked(getPendingEnrollmentToken).mockReset();
  jest.mocked(signOutPendingEnrollment).mockReset();
  jest.mocked(clearPendingEnrollment).mockReset();
  jest.mocked(endOperatorSwitch).mockReset();
  jest.mocked(stageOperatorServer).mockReset();
  jest.mocked(commitStagedOperatorServer).mockReset();
  store = makeStore();
  emptyState = store.getState();
  store.dispatch(updateGrn({ customer_name: 'Unsaved fictional GRN' }));
  store.dispatch(updateDispatch({ customer_name: 'Unsaved fictional dispatch' }));
  store.dispatch(saveSnapshot());
  store.dispatch(setError('Fictional previous warehouse error'));
  store.dispatch(updateInvoice({ customer_name: 'Unsaved fictional invoice' }));
  events = [];
  jest.mocked(logout).mockReturnValue({ type: 'test/logout' } as never);
  jest.mocked(useAppDispatch).mockReturnValue(((action: { type: string }) => {
    if (action.type === 'test/logout') return { unwrap: async () => { events.push('logout'); } };
    return store.dispatch(action);
  }) as ReturnType<typeof useAppDispatch>);
  jest.mocked(discoverOperator).mockResolvedValue({ server: next, config: {} as never });
  jest.mocked(getActiveOperatorServer).mockReturnValue(previous);
  jest.mocked(beginOperatorSwitch).mockReturnValue(true);
  jest.mocked(queryClient.isMutating).mockReturnValue(0);
  jest.mocked(stageOperatorServer).mockImplementation(async () => { events.push('stage'); });
  jest.mocked(queryClient.cancelQueries).mockImplementation(async () => { events.push('cancel queries'); });
  jest.mocked(queryClient.clear).mockImplementation(() => { events.push('clear queries'); });
  jest.mocked(clearAutocompleteCache).mockImplementation(() => { events.push('clear autocomplete'); });
  jest.mocked(clearAllCaches).mockImplementation(async () => { events.push('clear caches'); });
  jest.mocked(sweepSharedDocuments).mockImplementation(async () => { events.push('sweep documents'); });
  jest.mocked(ConfigService.clearCache).mockImplementation(async () => { events.push('clear config'); });
  jest.mocked(commitStagedOperatorServer).mockImplementation(async () => {
    // All real form reducers must have cleared old data before the new origin commits.
    // The invoice form is empty again, one session further (screens that are open see a new form begin).
    expect(store.getState()).toEqual({ ...emptyState, invoice: { ...emptyState.invoice, formSession: emptyState.invoice.formSession + 1 } });
    events.push('commit');
  });
});

const user = userEvent.setup({ delay: 0 });
// react-native is replaced wholesale: the server field is a plain host TextInput.
const input = () => screen.getByLabelText('Server address');
async function choose(initial = false) {
  await render(<OperatorServerSelection initial={initial} />);
  await fireEvent.changeText(input(), next.origin);
  await user.press(screen.getByRole('button', { name: 'Check server' }));
  await user.press(await screen.findByRole('button', { name: 'Use this server' }));
}
function confirmation() {
  const call = jest.mocked(Alert.alert).mock.calls.find(([title]) => title === 'Change warehouse server?');
  expect(call).toBeDefined();
  expect(call![1]).toMatch(/sign.*out/i);
  expect(call![1]).toMatch(/unsaved forms/i);
  return call![2]!;
}
async function confirm() {
  const change = confirmation().find(action => action.text === 'Change server');
  expect(change?.onPress).toBeDefined();
  await act(async () => { change!.onPress!(); });
}

it('keeps every unsaved form and session when changing warehouses is cancelled', async () => {
  const drafts = store.getState();
  await choose();
  const cancel = confirmation().find(action => action.text === 'Cancel');
  expect(cancel?.style).toBe('cancel');
  await act(async () => { cancel?.onPress?.(); });
  expect(store.getState()).toEqual(drafts);
  expect(beginOperatorSwitch).not.toHaveBeenCalled();
  expect(logout).not.toHaveBeenCalled();
  expect(stageOperatorServer).not.toHaveBeenCalled();
  expect(commitStagedOperatorServer).not.toHaveBeenCalled();
});

it.each(['different origin', 'replacement at the same origin'])('clears old forms and caches before committing a %s', async kind => {
  const target = kind === 'different origin' ? next : { ...next, origin: previous.origin };
  jest.mocked(discoverOperator).mockResolvedValue({ server: target, config: {} as never });
  jest.mocked(getPendingEnrollmentToken).mockResolvedValue('fictional-pending-token');
  jest.mocked(signOutPendingEnrollment).mockImplementation(async () => { events.push('pending signout'); });
  jest.mocked(clearPendingEnrollment).mockImplementation(async () => { events.push('pending clear'); });
  await choose();
  expect(events).toEqual([]);
  await confirm();
  expect(events).toEqual(['stage', 'logout', kind === 'different origin' ? 'pending signout' : 'pending clear', 'cancel queries', 'clear queries', 'clear autocomplete', 'clear caches', 'sweep documents', 'clear config', 'commit']);
  expect(logout).toHaveBeenCalledWith(kind === 'different origin' ? undefined : { localOnly: true });
  if (kind === 'replacement at the same origin') expect(signOutPendingEnrollment).not.toHaveBeenCalled();
  expect(commitStagedOperatorServer).toHaveBeenCalledWith(target);
  expect(router.replace).toHaveBeenCalledWith('/login');
  expect(endOperatorSwitch).toHaveBeenCalledTimes(1);
  store.dispatch(rollbackToSnapshot());
  expect(store.getState()).toEqual({ ...emptyState, invoice: { ...emptyState.invoice, formSession: emptyState.invoice.formSession + 1 } });
});

it('keeps the same instance and its drafts without a confirmation or logout', async () => {
  jest.mocked(discoverOperator).mockResolvedValue({ server: previous, config: {} as never });
  const drafts = store.getState();
  await choose();
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(store.getState()).toEqual(drafts);
  expect(logout).not.toHaveBeenCalled();
  expect(stageOperatorServer).not.toHaveBeenCalled();
  expect(router.back).toHaveBeenCalledTimes(1);
});

it('allows first selection without an old-warehouse warning', async () => {
  jest.mocked(getActiveOperatorServer).mockReturnValue(null);
  await choose(true);
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(commitStagedOperatorServer).toHaveBeenCalledWith(next);
  expect(events).toContain('commit');
});

it.each(['query mutation', 'tracked mutation'])('checks for a new %s again after confirmation', async kind => {
  const drafts = store.getState();
  await choose();
  if (kind === 'query mutation') jest.mocked(queryClient.isMutating).mockReturnValue(1);
  else jest.mocked(beginOperatorSwitch).mockReturnValue(false);
  await confirm();
  expect(Alert.alert).toHaveBeenLastCalledWith('Operation in progress', expect.any(String));
  expect(store.getState()).toEqual(drafts);
  expect(stageOperatorServer).not.toHaveBeenCalled();
  expect(logout).not.toHaveBeenCalled();
});

it('ignores an old confirmation after the server input changes', async () => {
  const drafts = store.getState();
  await choose();
  const change = confirmation().find(action => action.text === 'Change server')!;
  await fireEvent.changeText(input(), 'https://third.example.test');
  await act(async () => { change.onPress!(); });
  expect(store.getState()).toEqual(drafts);
  expect(beginOperatorSwitch).not.toHaveBeenCalled();
  expect(logout).not.toHaveBeenCalled();
});

it('does not activate an old confirmation after the selection screen unmounts', async () => {
  await choose();
  const change = confirmation().find(action => action.text === 'Change server')!;
  await screen.unmount();
  await act(async () => { change.onPress!(); });
  expect(beginOperatorSwitch).not.toHaveBeenCalled();
  expect(logout).not.toHaveBeenCalled();
});

it('does not log out or discard forms when staging the destination fails', async () => {
  jest.mocked(stageOperatorServer).mockRejectedValue(new Error('fictional storage failure'));
  const drafts = store.getState();
  await choose();
  await confirm();
  expect(Alert.alert).toHaveBeenLastCalledWith("Couldn't change server", 'The current server was kept. Try again.');
  expect(store.getState()).toEqual(drafts);
  expect(logout).not.toHaveBeenCalled();
  expect(commitStagedOperatorServer).not.toHaveBeenCalled();
  expect(endOperatorSwitch).toHaveBeenCalledTimes(1);
});

it('prevents a full form reset from retaining a previous warehouse snapshot or error', () => {
  store.dispatch(resetForm());
  expect(store.getState().dispatch).toEqual(emptyState.dispatch);
  store.dispatch(rollbackToSnapshot());
  expect(store.getState().dispatch).toEqual(emptyState.dispatch);
});
