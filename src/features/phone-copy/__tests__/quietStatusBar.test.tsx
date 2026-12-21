/**
 * WH-438 (Design offline-capture.md 1.9): quiet status bar when fine, 10 s routine catch-up,
 * 4 s "Up to date" confirmation (cancelled on a new state), line 2 alone with tap to Unsent items,
 * unsentOnly / OfflineBanner inset, timer cleanup on unmount, customer account unchanged,
 * focused-field reveal when the bar comes or goes, and "Ready to work offline." on Profile and account.
 */
import React, { Profiler, useRef } from 'react';
import { Text, TextInput } from 'react-native';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { OfflineStatusBar } from '@/components/OfflineStatusBar';
import ProfileScreen from '../../../../app/profile';
import { resetBarGate } from '@/features/phone-copy/copyBarGate';
import { resetSyncSnapshot, updateSyncSnapshot, type SyncSnapshot } from '@/features/phone-copy/syncStore';
import { useCopyBarDisplay, useCopyBarGate, useCopyBarShown } from '@/features/phone-copy/useCopyBarShown';
import { useRevealFocusedField, type RevealScrollRef, type KeyboardRevealTarget } from '@/hooks/useRevealFocusedField';
import { BelowCopyBarContext } from '@/hooks/useBelowCopyBar';
import { resetFacilityCapabilities } from '@/config/facilityCapabilities';
import { setLanguage } from '@/i18n';
import { motion, space } from '@/theme/tokens';
import type { UnsentSummary } from '@/features/phone-copy/statusBarState';

let mockOffline = false;
let mockRole = 'staff';
let mockSyncCap = true;
let mockUnsent: UnsentSummary | null = null;
let mockSending = false;

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (select: (s: unknown) => unknown) =>
    select({
      theme: { preference: 'light', brand: 'orange', language: 'en' },
      auth: {
        user: { id: 'auth-1' },
        userProfile: { id: 'u1', name: 'Asha Fictional', role: mockRole, mobile: '919000000001' },
      },
    }),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() },
  useIsFocused: () => true,
  useFocusEffect: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return { ...actual, useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('@/hooks/useNetworkStatus', () => ({ useIsOffline: () => mockOffline }));
jest.mock('@/hooks/useCapability', () => ({
  useFacilityCapabilities: () => ({ printing: false, sensors: true, realtime: true, customerDocuments: false, sync: mockSyncCap }),
}));
jest.mock('@/config/envConfig', () => ({ isCentralLoginConfigured: () => false }));
jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => null,
  onOperatorServerChange: () => () => undefined,
}));
jest.mock('@/store/operatorSwitch', () => ({ leaveFacility: jest.fn() }));
jest.mock('@/store/centralSignOut', () => ({
  deleteFacilityAccount: jest.fn(),
  signOutEverywhere: jest.fn(),
  whileLeaving: (work: () => Promise<unknown>) => work(),
}));
jest.mock('@/store/slices/authSlice', () => ({
  logout: jest.fn(),
  deleteAccount: jest.fn(),
  isDeleteAccountRejection: () => false,
}));
jest.mock('@/utils/alert', () => ({ showAlert: jest.fn() }));
jest.mock('@/features/unsent/unsentStore', () => ({
  ...jest.requireActual('@/features/unsent/unsentStore'),
  useUnsentSummary: () => mockUnsent,
}));
jest.mock('@/features/unsent/useUnsentOnlyBar', () => ({
  useSendingUnsent: () => mockSending,
}));
jest.mock('@/features/phone-copy/syncEngine', () => ({
  syncNow: jest.fn(async () => 'done'),
  subscribeSyncRunEnd: jest.fn(() => () => undefined),
  isCopyReadable: jest.fn(() => false),
  resumePhoneCopyIfScheduled: jest.fn(),
}));

const AS_OF = '2026-11-25T05:12:00.000Z';
const READY_CURRENT: Partial<SyncSnapshot> = {
  feature: 'on',
  phase: 'ready',
  running: null,
  current: true,
  asOf: AS_OF,
  lastRunFailed: false,
  storageLow: false,
  copyBytes: 151 * 1024 * 1024,
  freeBytes: 2.3 * 1024 * 1024 * 1024,
  pending: false,
  openFailed: false,
};

function BarDriver() {
  useCopyBarGate();
  const shown = useCopyBarShown();
  const display = useCopyBarDisplay();
  return (
    <>
      <Text testID="bar-shown-flag">{String(shown)}</Text>
      {shown ? <OfflineStatusBar mode={display.mode} closing={display.closing} /> : null}
    </>
  );
}

const advance = async (ms = 0) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
};

async function mountDriver(patch: Partial<SyncSnapshot> = READY_CURRENT) {
  resetSyncSnapshot(patch);
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 24, bottom: 0, left: 0, right: 0 } }}>
      <BarDriver />
    </SafeAreaProvider>
  );
  await advance(0);
}

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-11-25T07:00:00Z') });
  jest.clearAllMocks();
  mockOffline = false;
  mockRole = 'staff';
  mockSyncCap = true;
  mockUnsent = null;
  mockSending = false;
  resetFacilityCapabilities();
  resetSyncSnapshot();
  resetBarGate();
  void setLanguage('en');
});

afterEach(async () => {
  resetBarGate();
  resetSyncSnapshot();
  await setLanguage('en');
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('Quiet status bar timing & visibility (Design 1.9)', () => {
  it('shows no bar on cold start straight to current, and no bar under 5 s launch', async () => {
    await mountDriver({ feature: 'on', phase: 'empty', pending: true, copyOpen: false });
    expect(screen.getByTestId('bar-shown-flag')).toHaveTextContent('false');
    expect(screen.queryByTestId('offline-status-bar')).not.toBeOnTheScreen();

    await advance(4_000);
    expect(screen.queryByTestId('offline-status-bar')).not.toBeOnTheScreen();

    await act(async () => {
      updateSyncSnapshot(READY_CURRENT);
    });
    await advance(0);
    expect(screen.getByTestId('bar-shown-flag')).toHaveTextContent('false');
    expect(screen.queryByTestId('offline-status-bar')).not.toBeOnTheScreen();
  });

  it('routine catch-up shows nothing before 10 s and shows at 10 s', async () => {
    await mountDriver(READY_CURRENT);
    await act(async () => {
      updateSyncSnapshot({ current: false, running: 'changes' });
    });
    await advance(9_900);
    expect(screen.queryByTestId('offline-status-bar')).not.toBeOnTheScreen();

    await advance(100);
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent('Updating… Last updated 10:42 am');
  });

  it('"Up to date" stays 4 s after a change for the better, then leaves after closing', async () => {
    await mountDriver({ ...READY_CURRENT, current: false, lastRunFailed: true });
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent("Couldn't update. Last updated 10:42 am");

    await act(async () => {
      updateSyncSnapshot({ current: true, lastRunFailed: false });
    });
    await advance(0);
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent('Up to date');

    await advance(3_900);
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent('Up to date');

    await advance(100);
    // Closing animation starts and finishes after CLOSE_MS.
    await advance(motion.standard + 50);
    expect(screen.getByTestId('bar-shown-flag')).toHaveTextContent('false');
    expect(screen.queryByTestId('offline-status-bar')).not.toBeOnTheScreen();
  });

  it('a new state during the 4 s "Up to date" wait drops the wait immediately', async () => {
    await mountDriver({ ...READY_CURRENT, current: false, lastRunFailed: true });
    await act(async () => {
      updateSyncSnapshot({ current: true, lastRunFailed: false });
    });
    await advance(1_500);
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent('Up to date');

    // Going offline drops the 4 s confirmation immediately and shows Offline.
    mockOffline = true;
    await act(async () => {
      updateSyncSnapshot({ current: false });
    });
    await advance(0);
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent('Offline. Last updated 10:42 am');

    // Advancing past what remained of the 4 s does not dismiss the Offline bar.
    await advance(5_000);
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent('Offline. Last updated 10:42 am');
  });

  it('current with unsent or held entries shows line 2 alone and taps to Unsent items', async () => {
    mockUnsent = { count: 2, sendBy: Date.parse('2026-11-25T09:00:00Z'), limitReached: false };
    // WH-693: "Sending" shows only while a send pass runs.
    mockSending = true;
    await mountDriver(READY_CURRENT);
    expect(screen.queryByTestId('offline-status-bar-line1')).not.toBeOnTheScreen();
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('Sending 2 items…');
    expect(screen.getByTestId('offline-status-bar-chevron')).toBeOnTheScreen();

    const bar = screen.getByRole('button', { name: 'Sending 2 items…' });
    await userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(bar);
    expect(router.push).toHaveBeenCalledWith('/unsent-items');

    // Held item when nothing is unsent also shows line 2 alone.
    mockUnsent = { count: 0, sendBy: 0, limitReached: false, held: 1 };
    await act(async () => {
      updateSyncSnapshot({ asOf: '2026-11-25T05:13:00.000Z' });
    });
    await advance(0);
    expect(screen.queryByTestId('offline-status-bar-line1')).not.toBeOnTheScreen();
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('1 of your items is held. Tap to see it.');
  });

  it('unsentOnly bar omits top inset while offline (below OfflineBanner) and includes it when online', async () => {
    mockUnsent = { count: 1, sendBy: 0, limitReached: false };
    mockOffline = true;
    await render(<OfflineStatusBar unsentOnly />);
    expect(screen.getByTestId('offline-status-bar')).toHaveStyle({ paddingTop: space.sm });

    await screen.unmount();
    mockOffline = false;
    await render(<OfflineStatusBar unsentOnly />);
    expect(screen.getByTestId('offline-status-bar')).toHaveStyle({ paddingTop: 24 + space.sm });
  });

  it('clears all pending timers on unmount without leaving active timers or stale gate state', async () => {
    const setSpy = jest.spyOn(global, 'setTimeout');
    const clearSpy = jest.spyOn(global, 'clearTimeout');
    await mountDriver({ ...READY_CURRENT, current: false, running: 'changes' });
    const slowIndex = setSpy.mock.calls.findIndex(([, ms]) => ms === 10_000);
    expect(slowIndex).toBeGreaterThanOrEqual(0);
    const slowHandle = setSpy.mock.results[slowIndex]?.value;

    await screen.unmount();
    expect(clearSpy).toHaveBeenCalledWith(slowHandle);

    // Advancing past 10 s must not flip slowUpdate on an unmounted driver.
    const { getBarGate } = require('@/features/phone-copy/copyBarGate');
    await advance(15_000);
    expect(getBarGate().slowUpdate).toBe(false);
    expect(getBarGate().visible).toBe(false);
  });

  it('customer account has the same quiet bar as staff (WH-593): shows during first load, goes once ready and current, comes back offline', async () => {
    mockRole = 'customer';
    await mountDriver({ ...READY_CURRENT, phase: 'stage1', running: 'first-load', current: false });
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent('Loading the warehouse onto this phone…');

    await act(async () => {
      updateSyncSnapshot({ phase: 'ready', running: null, current: true, lastRunFailed: false });
    });
    await advance(0);
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent('Up to date');
    await advance(4_000 + motion.standard + 50);
    expect(screen.queryByTestId('offline-status-bar')).not.toBeOnTheScreen();

    mockOffline = true;
    await act(async () => {
      updateSyncSnapshot({ phase: 'ready', running: null, current: false, lastRunFailed: true });
    });
    await advance(motion.standard + 50);
    expect(screen.getByTestId('offline-status-bar')).toBeOnTheScreen();
  });

  it('closing freeze (WH-438): keeps stage1 loading frozen until CLOSE_MS without flashing "not ready" or "Try again"', async () => {
    const seen: { notReady: boolean; retry: boolean }[] = [];
    let watching = false;
    const onRender = () => {
      if (!watching) return;
      seen.push({
        notReady: screen.queryByText(/This phone isn't ready yet/) !== null,
        retry: screen.queryByRole('button') !== null,
      });
    };
    resetSyncSnapshot({ ...READY_CURRENT, phase: 'stage1', running: 'first-load', current: false, copyOpen: true, pending: false });
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 24, bottom: 0, left: 0, right: 0 } }}>
        <Profiler id="bar-freeze-stage1" onRender={onRender}>
          <BarDriver />
        </Profiler>
      </SafeAreaProvider>
    );
    await advance(0);
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent('Loading the warehouse onto this phone…');
    watching = true;

    // stopPhoneCopy() during stage1 sets pending: true, running: null.
    await act(async () => {
      updateSyncSnapshot({ pending: true, running: null });
    });
    await advance(100);
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent('Loading the warehouse onto this phone…');
    expect(screen.queryByText(/This phone isn't ready yet/)).not.toBeOnTheScreen();
    expect(screen.queryByRole('button')).not.toBeOnTheScreen();

    await advance(motion.standard + 50);
    expect(screen.getByTestId('bar-shown-flag')).toHaveTextContent('false');
    expect(screen.queryByTestId('offline-status-bar')).not.toBeOnTheScreen();
    expect(seen.filter(f => f.notReady || f.retry)).toHaveLength(0);
  });

  it('closing freeze (WH-438): keeps line 2 frozen until CLOSE_MS when unsent drops to 0 without flashing "Up to date"', async () => {
    const seen: { upToDate: boolean }[] = [];
    let watching = false;
    const onRender = () => {
      if (!watching) return;
      seen.push({
        upToDate: screen.queryByText(/Up to date/) !== null,
      });
    };
    mockUnsent = { count: 1, sendBy: Date.parse('2026-11-25T09:00:00Z'), limitReached: false };
    mockSending = true;
    resetSyncSnapshot(READY_CURRENT);
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 24, bottom: 0, left: 0, right: 0 } }}>
        <Profiler id="bar-freeze-line2" onRender={onRender}>
          <BarDriver />
        </Profiler>
      </SafeAreaProvider>
    );
    await advance(0);
    expect(screen.queryByTestId('offline-status-bar-line1')).not.toBeOnTheScreen();
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('Sending 1 item…');
    watching = true;

    // Closing begins while the last unsent item clears (model.view.line2 === null, model.view.line1 === upToDate).
    mockUnsent = { count: 0, sendBy: 0, limitReached: false };
    await act(async () => {
      updateSyncSnapshot({ pending: true, running: null, asOf: '2026-11-25T05:13:00.000Z' });
    });
    await advance(100);
    expect(screen.queryByTestId('offline-status-bar-line1')).not.toBeOnTheScreen();
    expect(screen.queryByText(/Up to date/)).not.toBeOnTheScreen();
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('Sending 1 item…');

    await advance(motion.standard + 50);
    expect(screen.getByTestId('bar-shown-flag')).toHaveTextContent('false');
    expect(screen.queryByTestId('offline-status-bar')).not.toBeOnTheScreen();
    expect(seen.filter(f => f.upToDate)).toHaveLength(0);
  });

  it('closing freeze (WH-438): standalone OfflineStatusBar keeps line 2 frozen while closing when unsent drops to 0', async () => {
    mockUnsent = { count: 1, sendBy: Date.parse('2026-11-25T09:00:00Z'), limitReached: false };
    mockSending = true;
    resetSyncSnapshot(READY_CURRENT);
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 24, bottom: 0, left: 0, right: 0 } }}>
        <OfflineStatusBar mode="line2" closing={false} />
      </SafeAreaProvider>
    );
    await advance(0);
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('Sending 1 item…');

    mockUnsent = { count: 0, sendBy: 0, limitReached: false };
    await screen.rerender(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 24, bottom: 0, left: 0, right: 0 } }}>
        <OfflineStatusBar mode="line2" closing />
      </SafeAreaProvider>
    );
    await advance(100);
    expect(screen.queryByTestId('offline-status-bar-line1')).not.toBeOnTheScreen();
    expect(screen.queryByText(/Up to date/)).not.toBeOnTheScreen();
    expect(screen.getByTestId('offline-status-bar-line2')).toHaveTextContent('Sending 1 item…');
  });
});

describe('Focused-field reveal on bar appearance and disappearance', () => {
  it('triggers reveal immediately and 250 ms later when the bar comes or goes', async () => {
    const scrollForExtraHeightOnAndroid = jest.fn();
    const focusedInput = {
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 720, 300, 40),
    };
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue(focusedInput as never);

    function RevealField() {
      const barRef = useRef({ measureInWindow: (cb: (x: number, y: number) => void) => cb(0, 600) } as never);
      const scrollRef = useRef<KeyboardRevealTarget>({ scrollForExtraHeightOnAndroid }) as RevealScrollRef;
      useRevealFocusedField(barRef, scrollRef, true, 0);
      return null;
    }

    function RevealHost() {
      const copyBarShown = useCopyBarShown();
      return (
        <BelowCopyBarContext.Provider value={copyBarShown ? { top: 0, bottom: 0, left: 0, right: 0 } : null}>
          <RevealField />
        </BelowCopyBarContext.Provider>
      );
    }

    resetSyncSnapshot(READY_CURRENT);
    await render(<RevealHost />);
    await advance(0);
    // Initial keyboard reveal ran once.
    scrollForExtraHeightOnAndroid.mockClear();

    // Bar appears (offline).
    mockOffline = true;
    await act(async () => {
      updateSyncSnapshot({ current: false });
    });
    await advance(0);
    expect(scrollForExtraHeightOnAndroid).toHaveBeenCalledTimes(1);
    await advance(motion.standard + 50);
    expect(scrollForExtraHeightOnAndroid).toHaveBeenCalledTimes(2);
  });

  it('triggers reveal again when bar flips from shown to hidden', async () => {
    let inputTop = 500;
    const scrollForExtraHeightOnAndroid = jest.fn(() => {
      inputTop = 500;
    });
    const focusedInput = {
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, inputTop, 300, 40),
    };
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue(focusedInput as never);

    function RevealField() {
      const barRef = useRef({ measureInWindow: (cb: (x: number, y: number) => void) => cb(0, 600) } as never);
      const scrollRef = useRef<KeyboardRevealTarget>({ scrollForExtraHeightOnAndroid }) as RevealScrollRef;
      useRevealFocusedField(barRef, scrollRef, true, 0);
      return null;
    }

    function Harness() {
      useCopyBarGate();
      const copyBarShown = useCopyBarShown();
      return (
        <BelowCopyBarContext.Provider value={copyBarShown ? { top: 0, bottom: 0, left: 0, right: 0 } : null}>
          <RevealField />
        </BelowCopyBarContext.Provider>
      );
    }

    resetSyncSnapshot({ ...READY_CURRENT, current: false, lastRunFailed: true });
    await render(<Harness />);
    await advance(0);
    scrollForExtraHeightOnAndroid.mockClear();

    // Recover -> "Up to date" (4 s) -> closes -> barShown flips true -> false.
    await act(async () => {
      updateSyncSnapshot({ current: true, lastRunFailed: false });
    });
    await advance(4_000);
    // Simulate field sitting low right before closing finishes so both immediate and delayed reveals scroll.
    inputTop = 650;
    await advance(motion.standard + 50);
    expect(scrollForExtraHeightOnAndroid).toHaveBeenCalledTimes(1);
    inputTop = 650;
    await advance(motion.standard + 50);
    expect(scrollForExtraHeightOnAndroid).toHaveBeenCalledTimes(2);
  });
});

describe('"Ready to work offline." on Profile and account (app/profile.tsx)', () => {
  it('shows "Ready to work offline." in English and Gujarati only when copy is loaded and usable', async () => {
    resetSyncSnapshot(READY_CURRENT);
    await render(<ProfileScreen />);
    expect(screen.getByText(/Ready to work offline\./)).toBeOnTheScreen();
    expect(screen.getByText(/Data on this phone:/)).toBeOnTheScreen();

    await screen.unmount();
    await setLanguage('gu');
    await render(<ProfileScreen />);
    expect(screen.getByText(/ઑફલાઇન કામ માટે તૈયાર\./)).toBeOnTheScreen();
  });

  it.each<[string, Partial<SyncSnapshot>, boolean]>([
    ['during first load', { ...READY_CURRENT, phase: 'stage1', running: 'first-load', copyBytes: null, freeBytes: null }, true],
    ['when copy is not ready', { ...READY_CURRENT, phase: 'empty', copyBytes: null, freeBytes: null }, true],
    ['while opening (pending)', { ...READY_CURRENT, pending: true }, true],
    ['when opening failed', { ...READY_CURRENT, openFailed: true }, true],
    ['when feature is off in snapshot', { ...READY_CURRENT, feature: 'off' }, true],
    ['when facility sync capability is off', READY_CURRENT, false],
  ])('is absent %s', async (_label, patch, syncCap) => {
    mockSyncCap = syncCap;
    resetSyncSnapshot(patch);
    await render(<ProfileScreen />);
    expect(screen.queryByText(/Ready to work offline\./)).not.toBeOnTheScreen();
  });
});
