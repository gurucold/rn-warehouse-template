/**
 * WH-298 (spec A5, step 5; Design Part 1, 1.2, 1.4, 1.6; contract 8.3 to 8.5; T44, T45, T46): what the status bar says
 * and how a screen reader reads it. The real `OfflineStatusBar` and the real `deriveStatusBar` run; the phone copy's
 * published state and the phone's connectivity are the test's input.
 *
 * ===== AGREE WITH DEVELOPMENT (names the contract gives) =====
 *  - `@/components/OfflineStatusBar`: `OfflineStatusBar` takes no props; it reads `usePhoneCopyStatus()`
 *    (`@/hooks/usePhoneCopyStatus`, a `SyncSnapshot`) and `useIsOffline()` (`@/hooks/useNetworkStatus`).
 *  - testIDs: `offline-status-bar`, `offline-status-bar-line1`, `offline-status-bar-line2`, `offline-status-bar-icon`
 *    (its `name` prop is the icon), `offline-status-bar-retry`.
 *  - "Try again" calls `syncNow('retry')` of `@/features/phone-copy/syncEngine`; it is disabled while `snapshot.running` is set.
 *  - The bar's accessibilityLabel is line 1, then ". " and line 2 when there is a line 2.
 * =============================================================
 */
import React, { Profiler } from 'react';
import { AccessibilityInfo, Animated, StyleSheet } from 'react-native';
import { ReduceMotion } from 'react-native-reanimated';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { OfflineStatusBar } from '@/components/OfflineStatusBar';
import { syncNow } from '@/features/phone-copy/syncEngine';
import type { SyncSnapshot } from '@/features/phone-copy/syncStore';
import { getTokens, motion, space } from '@/theme/tokens';
import { setLanguage } from '@/i18n';

type TimingArgs = Parameters<typeof import('react-native-reanimated').withTiming>;
const mockWithTiming = jest.fn<ReturnType<typeof import('react-native-reanimated').withTiming>, TimingArgs>();
jest.mock('react-native-reanimated', () => {
  const actual = jest.requireActual<typeof import('react-native-reanimated')>('react-native-reanimated');
  return {
    ...actual,
    __esModule: true,
    withTiming: (...args: TimingArgs) => {
      mockWithTiming(...args);
      return actual.withTiming(...args);
    },
  };
});

let mockSnapshot: SyncSnapshot;
let mockOffline = false;
jest.mock('@/hooks/usePhoneCopyStatus', () => ({
  usePhoneCopyStatus: () => mockSnapshot,
  useCopyFeatureOn: () => true,
}));
let mockUnsent: { count: number; sendBy: number; limitReached: boolean } | undefined;
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock('@/features/unsent/unsentStore', () => {
  const actual = jest.requireActual('@/features/unsent/unsentStore');
  return { ...actual, useUnsentSummary: () => (mockUnsent === undefined ? actual.useUnsentSummary() : mockUnsent) };
});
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

// 05:12 UTC is 10:42 am in India, on the same day as the phone's clock below.
const AS_OF = '2026-11-25T05:12:00.000Z';
const tokens = getTokens('orange', 'light');
const snapshot = (patch: Partial<SyncSnapshot> = {}): SyncSnapshot => ({
  feature: 'on', phase: 'ready', running: null, current: true, asOf: AS_OF, lastRunFailed: false, storageLow: false, copyBytes: 1000, ...patch,
});

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-11-25T07:00:00Z'), advanceTimers: true });
  jest.mocked(syncNow).mockClear();
  mockOffline = false;
  mockSnapshot = snapshot();
});
afterEach(async () => { jest.useRealTimers(); await setLanguage('en'); });

async function show(patch: Partial<SyncSnapshot> = {}, offline = false) {
  mockSnapshot = snapshot(patch);
  mockOffline = offline;
  await render(<OfflineStatusBar />);
  return screen.getByTestId('offline-status-bar');
}

describe('OfflineStatusBar: wording (Design 1.4, 1.5)', () => {
  it('"Up to date" when current', async () => {
    await show();
    expect(screen.getByTestId('offline-status-bar-line1')).toHaveTextContent('Up to date');
    expect(screen.queryByTestId('offline-status-bar-line2')).not.toBeOnTheScreen();
  });

  it('"Offline. Last updated 10:42 am" without a connection', async () => {
    expect(await show({ current: false }, true)).toHaveTextContent('Offline. Last updated 10:42 am');
  });

  it('"Updating… Last updated 10:42 am" for a copy past the minute while a sync runs', async () => {
    expect(await show({ current: false, running: 'changes' })).toHaveTextContent('Updating… Last updated 10:42 am');
  });

  it('"Couldn\'t update. Last updated 10:42 am" after a failed run', async () => {
    expect(await show({ current: false, lastRunFailed: true })).toHaveTextContent("Couldn't update. Last updated 10:42 am");
  });

  it('shows the date with the time for an earlier day, so it is not read as today', async () => {
    expect(await show({ current: false, asOf: '2026-11-14T05:12:00.000Z' }, true)).toHaveTextContent('Offline. Last updated 14/11/26, 10:42 am');
  });

  it('"Loading the warehouse onto this phone…" in stage one', async () => {
    const bar = await show({ phase: 'stage1', running: 'first-load', current: false, asOf: null });
    expect(bar).toHaveTextContent('Loading the warehouse onto this phone…');
  });
  // WH-381 (step 2, criterion 14a, Design 1.5 row 6 removed): there is no second stage, so the bar never says older records
  // are loading or will load. The old stage-two cases become: no such sentence, whatever the state.
  it.each<[string, Partial<SyncSnapshot>, boolean]>([
    ['"Older records are still loading." after the row\'s own line in stage two', { phase: 'ready', running: 'first-load', current: false }, false],
    ['"Older records will load when you reconnect." in stage two while offline (not "still loading")', { phase: 'ready', current: false }, true],
    ['stage two, up to date: joins the sentences with ". " and names the bar the same', { phase: 'ready' }, false],
    ['stage two, offline: joins the sentences with ". " and names the bar the same', { phase: 'ready', current: false }, true],
  ])('%s: no older-records sentence (English)', async (_name, patch, offline) => {
    const bar = await show(patch, offline);
    expect(bar).not.toHaveTextContent(/older records/i);
    expect(bar).not.toHaveAccessibleName(/older records/i);
  });

  it.each<[string, Partial<SyncSnapshot>, boolean]>([
    ['up to date', { phase: 'ready' }, false],
    ['offline', { phase: 'ready', current: false }, true],
  ])('stage two in Gujarati, %s: no older-records sentence', async (_name, patch, offline) => {
    await setLanguage('gu');
    const bar = await show(patch, offline);
    expect(bar).not.toHaveTextContent('જૂની માહિતી');
  });

  it('"This phone isn\'t ready yet. Connect to load the warehouse." with nothing loaded and no connection', async () => {
    const bar = await show({ phase: 'empty', current: false, asOf: null }, true);
    expect(bar).toHaveTextContent("This phone isn't ready yet. Connect to load the warehouse.");
  });

  it('"Phone storage is almost full. Free some space so records can be kept." replaces line 1', async () => {
    const bar = await show({ storageLow: true });
    expect(bar).toHaveTextContent('Phone storage is almost full. Free some space so records can be kept.');
    expect(bar).not.toHaveTextContent('Up to date');
  });

  it('in Gujarati the same state reads in Gujarati', async () => {
    await setLanguage('gu');
    expect(await show()).toHaveTextContent('અપડેટ છે');
  });
});

describe('OfflineStatusBar: style and icon (Design 1.2, 1.5)', () => {
  it('is neutral offline, with the cloud-off icon', async () => {
    const bar = await show({ current: false }, true);
    expect(bar).toHaveStyle({ backgroundColor: tokens.status.neutral.background });
    expect(screen.getByTestId('offline-status-bar-icon')).toHaveProp('name', 'cloud-off-outline');
  });

  it('is neutral and shows the check icon when current', async () => {
    const bar = await show();
    expect(bar).toHaveStyle({ backgroundColor: tokens.status.neutral.background });
    expect(screen.getByTestId('offline-status-bar-icon')).toHaveProp('name', 'check-circle-outline');
  });

  it('is critical, with the disk icon, when storage is low', async () => {
    const bar = await show({ storageLow: true });
    expect(bar).toHaveStyle({ backgroundColor: tokens.status.critical.background });
    expect(screen.getByTestId('offline-status-bar-icon')).toHaveProp('name', 'harddisk');
  });

  it('adds the top safe-area inset so it sits under the phone\'s own status bar', async () => {
    expect(await show()).toHaveStyle({ paddingTop: 24 + space.sm });
  });
});

describe('OfflineStatusBar: screen reader (Design 1.6, T46)', () => {
  it('is one stop whose name is the whole text', async () => {
    const bar = await show({ current: false }, true);
    expect(bar).toHaveProp('accessible', true);
    expect(bar).toHaveAccessibleName('Offline. Last updated 10:42 am');
  });

  it('is a polite live region and not an alert', async () => {
    const bar = await show();
    expect(bar).toHaveProp('accessibilityLiveRegion', 'polite');
    expect(bar).not.toHaveProp('accessibilityRole', 'alert');
  });

  it('its name does not change across a routine sync (nothing is announced)', async () => {
    const quiet = await show();
    const before = quiet.props.accessibilityLabel;
    await screen.unmount();
    const syncing = await show({ running: 'changes' });
    expect(syncing.props.accessibilityLabel).toBe(before);
  });

  it('the icon is not a screen-reader stop', async () => {
    await show();
    expect(screen.getByTestId('offline-status-bar-icon')).toHaveProp('importantForAccessibility', 'no');
  });
});

describe('OfflineStatusBar: Try again (T45)', () => {
  it('is offered after a failed update, named "Try updating again", visible as "Try again"', async () => {
    await show({ current: false, lastRunFailed: true });
    const button = screen.getByRole('button', { name: 'Try updating again' });
    expect(button).toHaveTextContent('Try again');
    expect(screen.getByTestId('offline-status-bar-retry')).toBeOnTheScreen();
  });

  it('is offered when the phone is not ready', async () => {
    await show({ phase: 'empty', current: false, asOf: null }, true);
    expect(screen.getByRole('button', { name: 'Try updating again' })).toBeOnTheScreen();
  });

  it('is not offered offline with a copy, when current, while loading, or when storage is low', async () => {
    const cases: Array<[Partial<SyncSnapshot>, boolean]> = [
      [{ current: false }, true], [{}, false], [{ phase: 'stage1', running: 'first-load', current: false, asOf: null }, false], [{ storageLow: true }, false],
    ];
    for (const [patch, offline] of cases) {
      await show(patch, offline);
      expect(screen.queryByTestId('offline-status-bar-retry')).not.toBeOnTheScreen();
      await screen.unmount();
    }
  });

  it('a tap asks the engine for a retry, once', async () => {
    await show({ current: false, lastRunFailed: true });
    await userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(screen.getByRole('button', { name: 'Try updating again' }));
    expect(syncNow).toHaveBeenCalledTimes(1);
    expect(syncNow).toHaveBeenCalledWith('retry');
  });

  it('is disabled while a run is going, and a tap on it starts nothing', async () => {
    await show({ current: false, lastRunFailed: true, running: 'changes' });
    const button = screen.getByRole('button', { name: 'Try updating again' });
    expect(button).toBeDisabled();
    await userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(button);
    expect(syncNow).not.toHaveBeenCalled();
  });
});

// WH-449: while the bar closes it is announced disabled and a press does nothing.
describe('OfflineStatusBar: closing (WH-449)', () => {
  const unsentOne = { count: 1, sendBy: Date.parse('2026-11-25T09:00:00Z'), limitReached: false };
  const bar = () => screen.getByTestId('offline-status-bar');

  beforeEach(() => {
    mockPush.mockClear();
    mockUnsent = unsentOne;
  });
  afterEach(() => { mockUnsent = undefined; });

  it('when not closing and it opens Unsent items, it is enabled and a press opens them', async () => {
    mockSnapshot = snapshot();
    await render(<OfflineStatusBar unsentOnly />);
    expect(bar()).toBeEnabled();
    expect(bar().props.accessibilityState).toEqual({ disabled: false });
    await userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(bar());
    expect(mockPush).toHaveBeenCalledWith('/unsent-items');
  });

  it('while closing it is announced disabled and a press does nothing', async () => {
    mockSnapshot = snapshot();
    await render(<OfflineStatusBar unsentOnly />);
    await screen.rerender(<OfflineStatusBar unsentOnly closing />);
    expect(bar()).toBeDisabled();
    expect(bar().props.accessibilityState).toEqual({ disabled: true });
    await userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(bar());
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('while closing (copy bar) it freezes the last active content instead of flashing live fallback text', async () => {
    mockUnsent = undefined;
    mockSnapshot = snapshot({ current: false });
    mockOffline = true;
    await render(<OfflineStatusBar />);
    expect(bar()).toHaveTextContent('Offline. Last updated 10:42 am');

    mockSnapshot = snapshot({ current: true });
    mockOffline = false;
    await screen.rerender(<OfflineStatusBar closing />);
    expect(bar()).toHaveTextContent('Offline. Last updated 10:42 am');
    expect(bar()).not.toHaveTextContent('Up to date');
  });
});

// WH-483: the content is measured out of flow, so the opening starts once, when first measured.
describe('OfflineStatusBar: opening movement (WH-483)', () => {
  const bar = () => screen.getByTestId('offline-status-bar');
  const frame = () => bar().parent!;
  // The clipping container is the nearest ancestor of the bar that clips.
  const outer = () => {
    let node = bar().parent;
    while (node && StyleSheet.flatten(node.props.style)?.overflow !== 'hidden') node = node.parent;
    if (!node) throw new Error('clipping container not found');
    return node;
  };
  const outerStyle = () => ({
    ...(StyleSheet.flatten(outer().props.style) as Record<string, unknown>),
    ...((outer().props.jestAnimatedStyle as { value?: Record<string, unknown> } | undefined)?.value ?? {}),
  }) as { height?: number; opacity?: number } & Record<string, unknown>;
  // onLayout is on the bar's content frame, the bar's parent; layout events do not bubble.
  const layout = (height: number) => fireEvent(frame(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height } } });
  const settle = () => act(async () => { jest.advanceTimersByTime(1000); });

  beforeEach(() => { mockWithTiming.mockClear(); });
  afterEach(() => { jest.restoreAllMocks(); });

  it('before the first measurement it holds the status-area height, is invisible and has not started moving', async () => {
    await show();
    expect(StyleSheet.flatten(frame().props.style)).toMatchObject({ position: 'absolute', top: 0, left: 0, right: 0 });
    expect(outerStyle()).toMatchObject({ height: 24, opacity: 0 });
    expect(mockWithTiming).not.toHaveBeenCalled();
  });

  it('opens once when first measured, ending at the measured height', async () => {
    await show();
    await layout(60);
    expect(mockWithTiming).toHaveBeenCalledTimes(1);
    expect(mockWithTiming).toHaveBeenCalledWith(1, { duration: motion.standard, reduceMotion: ReduceMotion.Never });
    await act(async () => { jest.advanceTimersByTime(motion.standard / 2); });
    const mid = outerStyle();
    expect(mid.opacity).toBe(1);
    expect(mid.height).toBeGreaterThan(24);
    expect(mid.height).toBeLessThan(60);
    await settle();
    expect(outerStyle()).toMatchObject({ height: 60, opacity: 1 });
  });

  it('a second, smaller measurement does not restart the opening and the bar ends at the new height', async () => {
    await show();
    await layout(60);
    await act(async () => { jest.advanceTimersByTime(100); });
    const midBefore = outerStyle().height as number;
    await layout(40);
    expect(mockWithTiming).toHaveBeenCalledTimes(1);
    expect(outerStyle().height).toBeLessThan(midBefore);
    await settle();
    expect(outerStyle().height).toBe(40);
  });

  it('closing after it opened runs the movement back to zero, ending at the status-area height', async () => {
    mockUnsent = { count: 1, sendBy: Date.parse('2026-11-25T09:00:00Z'), limitReached: false };
    try {
      await render(<OfflineStatusBar unsentOnly />);
      await layout(60);
      await settle();
      await screen.rerender(<OfflineStatusBar unsentOnly closing />);
      const closeCalls = mockWithTiming.mock.calls.filter(([toValue]) => toValue === 0);
      expect(closeCalls).toHaveLength(1);
      expect(closeCalls[0][1]).toEqual({ duration: motion.standard, reduceMotion: ReduceMotion.Never });
      await settle();
      expect(outerStyle().height).toBe(24);
    } finally {
      mockUnsent = undefined;
    }
  });

  it('with Reduce Motion on it holds the measured height and fades in', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await show();
    await act(async () => { await Promise.resolve(); });
    await act(async () => { jest.advanceTimersByTime(20); });
    await layout(60);
    expect(mockWithTiming).toHaveBeenCalledWith(1, { duration: motion.standard, reduceMotion: ReduceMotion.Never });
    expect(outerStyle()).toMatchObject({ height: 60, opacity: 0 });
    await act(async () => { jest.advanceTimersByTime(motion.standard / 2); });
    const mid = outerStyle();
    expect(mid.height).toBe(60);
    expect(mid.opacity).toBeGreaterThan(0);
    expect(mid.opacity).toBeLessThan(1);
    await settle();
    expect(outerStyle()).toMatchObject({ height: 60, opacity: 1 });
  });

  it('does not use react-native Animated and triggers zero React re-renders on layout (WH-453, CG-44, CG-50)', async () => {
    const rnTiming = jest.spyOn(Animated, 'timing');
    const onRender = jest.fn();
    mockSnapshot = snapshot();
    await render(<Profiler id="status-bar" onRender={onRender}><OfflineStatusBar /></Profiler>);
    onRender.mockClear();

    await layout(60);
    expect(onRender).not.toHaveBeenCalled();

    await act(async () => { jest.advanceTimersByTime(100); });
    await layout(48);
    expect(onRender).not.toHaveBeenCalled();

    await settle();
    expect(onRender).not.toHaveBeenCalled();
    expect(outerStyle().height).toBe(48);

    await screen.rerender(<Profiler id="status-bar" onRender={onRender}><OfflineStatusBar closing /></Profiler>);
    await settle();

    expect(rnTiming).not.toHaveBeenCalled();
    expect(outer().props.jestAnimatedStyle).toBeDefined();
    expect(mockWithTiming).toHaveBeenCalledTimes(2);
  });
});
