/**
 * WH-576 slice 3 (contract section 5 "Test IDs"; Design Part 15.1, 15.5 with D3, D4, N2; cases A1a, A1b, A4, E12b, E14c):
 * what the status bar draws and reads out under the record limit. The real `OfflineStatusBar` and the real
 * `deriveStatusBar` run; the phone copy's published state, the connectivity and the unsent summary are the test's input,
 * as in OfflineStatusBar.test.tsx.
 */
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { OfflineStatusBar } from '@/components/OfflineStatusBar';
import { syncNow } from '@/features/phone-copy/syncEngine';
import type { SyncSnapshot } from '@/features/phone-copy/syncStore';
import { getTokens } from '@/theme/tokens';
import { setLanguage } from '@/i18n';

let mockSnapshot: SyncSnapshot;
let mockOffline = false;
jest.mock('@/hooks/usePhoneCopyStatus', () => ({
  usePhoneCopyStatus: () => mockSnapshot,
  useCopyFeatureOn: () => true,
}));
let mockUnsent: { count: number; sendBy: number; limitReached: boolean; unreadable: boolean; waitingForAdmin: number; held: number };
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock('@/features/unsent/unsentStore', () => ({
  ...jest.requireActual('@/features/unsent/unsentStore'),
  useUnsentSummary: () => mockUnsent,
}));
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => mockOffline }));
jest.mock('@/features/phone-copy/syncEngine', () => ({
  syncNow: jest.fn(async () => 'done'),
  subscribeSyncRunEnd: jest.fn(() => () => undefined),
  isCopyReadable: jest.fn(() => false),
}));
jest.mock('@/hooks/useTheme', () => {
  const { getTokens: tokensOf } = jest.requireActual('@/theme/tokens');
  const current = () => tokensOf('orange', 'light');
  return { useTokens: () => current(), useThemedStyles: (factory: (t: unknown) => unknown) => factory(current()) };
});
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }) }));

// The phone's clock is 11:00 in India; the last sync was at 10:00 (04:30 UTC), so recording stops at 12:00.
const NOW = Date.parse('2026-12-09T05:30:00Z');
const AS_OF = '2026-12-09T04:30:00.000Z';
const RECORD_BY = Date.parse('2026-12-09T06:30:00Z');
const tokens = getTokens('orange', 'light');
const open = { count: 0, sendBy: RECORD_BY, limitReached: false, unreadable: false, waitingForAdmin: 0, held: 0 };
const reached = { ...open, sendBy: 0, limitReached: true };
const snapshot = (patch: Partial<SyncSnapshot> = {}): SyncSnapshot => ({
  feature: 'on', phase: 'ready', running: null, current: false, asOf: AS_OF, lastRunFailed: false, storageLow: false, copyBytes: 1000, ...patch,
});
const bar = () => screen.getByTestId('offline-status-bar');
const press = (element: Parameters<ReturnType<typeof userEvent.setup>['press']>[0]) =>
  userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(element);

async function show(unsent: typeof open, { offline = true, patch = {} }: { offline?: boolean; patch?: Partial<SyncSnapshot> } = {}) {
  mockUnsent = unsent;
  mockSnapshot = snapshot(patch);
  mockOffline = offline;
  await render(<OfflineStatusBar />);
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, advanceTimers: true });
  jest.mocked(syncNow).mockClear();
  mockPush.mockClear();
});
afterEach(async () => { jest.useRealTimers(); await setLanguage('en'); });

describe('before the limit, offline, nothing unsent (A1a, E14c)', () => {
  it('A1a: line 2 reads "Connect by 12:00 pm to keep recording." under "Offline. Last updated 10:00 am", neutral', async () => {
    await show(open);
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent('Offline. Last updated 10:00 am');
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('Connect by 12:00 pm to keep recording.');
    expect(bar()).toHaveStyle({ backgroundColor: tokens.status.neutral.background });
    expect(screen.getByTestId('offline-status-bar-icon')).toHaveProp('name', 'cloud-off-outline');
  });

  it('A1a: the screen reader reads both lines as one stop', async () => {
    await show(open);
    expect(bar()).toHaveAccessibleName('Offline. Last updated 10:00 am. Connect by 12:00 pm to keep recording.');
  });

  it('E14c: with `recordBy` the bar is not a button: disabled, no chevron, no hint, and a press opens nothing', async () => {
    await show(open);
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('Connect by 12:00 pm to keep recording.');
    expect(bar()).toBeDisabled();
    expect(bar()).not.toHaveProp('accessibilityRole', 'button');
    expect(bar().props.accessibilityHint).toBeUndefined();
    expect(screen.queryByTestId('offline-status-bar-chevron')).not.toBeOnTheScreen();
    await press(bar());
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('A1a in Gujarati: the line is Design\'s sentence with the time in it', async () => {
    await setLanguage('gu');
    await show(open);
    const { formatLoadedAt } = jest.requireActual('@/utils/formatters') as typeof import('@/utils/formatters');
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent(
      `નોંધવાનું ચાલુ રાખવા ${formatLoadedAt(RECORD_BY)} સુધીમાં ઇન્ટરનેટ જોડો.`
    );
  });
});

describe('at the limit (A1b, A4, E12b, E14c)', () => {
  it('A1b: nothing unsent: critical, the clock icon, "Not updated for over 2 hours. Connect to record more."', async () => {
    await show(reached);
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('Not updated for over 2 hours. Connect to record more.');
    expect(bar()).toHaveStyle({ backgroundColor: tokens.status.critical.background });
    expect(screen.getByTestId('offline-status-bar-icon')).toHaveProp('name', 'clock-alert-outline');
  });

  it('E14c: with `updateLimit` the bar is not a button: disabled, no chevron, no hint, and a press opens nothing', async () => {
    await show(reached);
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('Not updated for over 2 hours. Connect to record more.');
    expect(bar()).toBeDisabled();
    expect(bar()).not.toHaveProp('accessibilityRole', 'button');
    expect(bar().props.accessibilityHint).toBeUndefined();
    expect(screen.queryByTestId('offline-status-bar-chevron')).not.toBeOnTheScreen();
    await press(bar());
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('A1b in Gujarati: "૨ કલાકથી વધુ સમયથી અપડેટ થયું નથી. વધુ નોંધવા ઇન્ટરનેટ જોડો."', async () => {
    await setLanguage('gu');
    await show(reached);
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('૨ કલાકથી વધુ સમયથી અપડેટ થયું નથી. વધુ નોંધવા ઇન્ટરનેટ જોડો.');
  });

  it('A4: something unsent: the line gives the count, has the chevron, and a press opens "Unsent items"', async () => {
    await show({ ...reached, count: 1 });
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('Not updated for over 2 hours. Connect and send 1 item to record more.');
    expect(screen.getByTestId('offline-status-bar-chevron')).toBeOnTheScreen();
    await press(bar());
    expect(mockPush).toHaveBeenCalledWith('/unsent-items');
  });

  it('E12b: connected, the last update failed (row 4): the same words, critical, and "Try again" beside them asks for a retry', async () => {
    await show(reached, { offline: false, patch: { lastRunFailed: true } });
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent("Couldn't update. Last updated 10:00 am");
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('Not updated for over 2 hours. Connect to record more.');
    expect(bar()).toHaveStyle({ backgroundColor: tokens.status.critical.background });
    expect(screen.getByTestId('offline-status-bar-icon')).toHaveProp('name', 'clock-alert-outline');
    await press(screen.getByRole('button', { name: 'Try updating again' }));
    expect(syncNow).toHaveBeenCalledWith('retry');
  });

  it('E12b: offline (row 3) and while an update runs (row 2) there is no "Try again"', async () => {
    await show(reached);
    expect(screen.queryByTestId('offline-status-bar-retry')).not.toBeOnTheScreen();
    await screen.unmount();
    await show(reached, { offline: false, patch: { running: 'changes' } });
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('Not updated for over 2 hours. Connect to record more.');
    expect(screen.queryByTestId('offline-status-bar-retry')).not.toBeOnTheScreen();
  });
});
