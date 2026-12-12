/**
 * Toasts with an action (WH-496): 10 seconds, no time limit while a screen reader is on (Close or a
 * screen change ends it), and the position above the tab bar or the keyboard on tab screens.
 */
import React from 'react';
import { AccessibilityInfo, Keyboard, Platform, StyleSheet } from 'react-native';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastHost } from '../ToastHost';
import { showToast } from '@/utils/toast';
import { resetScreenReaderKnown } from '@/hooks/useScreenReader';
import { layout, motion, space, touchTarget } from '@/theme/tokens';

let mockPathname = '/grn';
let mockSegments: string[] = ['(tabs)', 'grn'];
jest.mock('expo-router', () => ({
  usePathname: () => mockPathname,
  useSegments: () => mockSegments,
}));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (sel: (s: unknown) => unknown) => sel({ theme: { preference: 'light', brand: 'orange' } }),
}));

const BOTTOM_INSET = 24;
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: BOTTOM_INSET },
};

let readerChanged: ((on: boolean) => void) | undefined;
let keyboard: Record<string, (e?: unknown) => void>;

const setReader = (on: boolean) => {
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(on);
};

const mount = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastHost />
    </SafeAreaProvider>
  );

type JsonNode = { props: Record<string, unknown>; children?: unknown[] | null };

/** The host's wrapper (the only element that lets touches through); its position is not queryable any other way. */
const bottom = (): number => {
  let found: JsonNode | undefined;
  const walk = (node: unknown) => {
    if (!node || typeof node === 'string' || found) return;
    if (Array.isArray(node)) return node.forEach(walk);
    const n = node as JsonNode;
    if (n.props.pointerEvents === 'box-none') found = n;
    (n.children ?? []).forEach(walk);
  };
  walk(screen.toJSON());
  return (StyleSheet.flatten(found!.props.style as object) as { bottom: number }).bottom;
};

const advance = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
const show = (message: string, withAction = true) =>
  act(() => showToast(message, withAction ? { action: { label: 'Retry', onPress: jest.fn() } } : undefined));

beforeEach(() => {
  jest.useFakeTimers();
  mockPathname = '/grn';
  mockSegments = ['(tabs)', 'grn'];
  readerChanged = undefined;
  keyboard = {};
  resetScreenReaderKnown();
  setReader(false);
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((name: string, fn: (on: boolean) => void) => {
    if (name === 'screenReaderChanged') readerChanged = fn;
    return { remove: jest.fn() };
  }) as never);
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, fn: (e?: unknown) => void) => {
    keyboard[name] = fn;
    return { remove: jest.fn() };
  }) as never);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('how long a toast stays', () => {
  it('keeps a toast with an action for 10 seconds, not 4', async () => {
    await mount();
    await show('Could not load.');
    await advance(4000 + motion.standard + 1);
    expect(screen.getByText('Could not load.')).toBeOnTheScreen();
    await advance(10000 - 4000 - motion.standard - 2);
    expect(screen.getByText('Could not load.')).toBeOnTheScreen();
    await advance(1 + motion.standard + 1);
    expect(screen.queryByText('Could not load.')).not.toBeOnTheScreen();
  });

  it('keeps a toast without an action for 4 seconds', async () => {
    await mount();
    await show('Garlic saved.', false);
    await advance(3999);
    expect(screen.getByText('Garlic saved.')).toBeOnTheScreen();
    await advance(1 + motion.standard);
    expect(screen.queryByText('Garlic saved.')).not.toBeOnTheScreen();
  });

  it('shows no Close button when no screen reader is on', async () => {
    await mount();
    await show('Could not load.');
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeOnTheScreen();
  });
});

describe('with a screen reader on', () => {
  it('does not time out a toast with an action, and shows Close', async () => {
    setReader(true);
    await mount();
    await show('Could not load.');
    expect(screen.getByRole('button', { name: 'Close' })).toBeOnTheScreen();
    await advance(60000);
    expect(screen.getByText('Could not load.')).toBeOnTheScreen();
  });

  it('still times out a toast without an action after 4 seconds, with no Close', async () => {
    setReader(true);
    await mount();
    await show('Garlic saved.', false);
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeOnTheScreen();
    await advance(4000 + motion.standard);
    expect(screen.queryByText('Garlic saved.')).not.toBeOnTheScreen();
  });

  it('ends the toast with Close, without running the action', async () => {
    setReader(true);
    const user = userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
    const onPress = jest.fn();
    await mount();
    await act(() => showToast('Could not load.', { action: { label: 'Retry', onPress } }));
    await user.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Could not load.')).not.toBeOnTheScreen();
    expect(onPress).not.toHaveBeenCalled();
  });

  it('ends the toast when the action is used', async () => {
    setReader(true);
    const user = userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
    const onPress = jest.fn();
    await mount();
    await act(() => showToast('Could not load.', { action: { label: 'Retry', onPress } }));
    await user.press(screen.getByRole('button', { name: 'Retry' }));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Could not load.')).not.toBeOnTheScreen();
  });

  it('ends the toast when the screen changes, but not before', async () => {
    setReader(true);
    const view = await mount();
    await show('Could not load.');
    await advance(20000);
    expect(screen.getByText('Could not load.')).toBeOnTheScreen();
    mockPathname = '/dispatch';
    await view.rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <ToastHost />
      </SafeAreaProvider>
    );
    await advance(1);
    expect(screen.queryByText('Could not load.')).not.toBeOnTheScreen();
  });
});

describe('switching the screen reader while a toast is shown', () => {
  it('on: the clock stops and Close appears', async () => {
    await mount();
    await show('Could not load.');
    await advance(5000);
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeOnTheScreen();
    await act(async () => { readerChanged!(true); });
    expect(screen.getByRole('button', { name: 'Close' })).toBeOnTheScreen();
    await advance(60000);
    expect(screen.getByText('Could not load.')).toBeOnTheScreen();
  });

  it('off: Close goes and the toast gets its full 10 seconds again', async () => {
    setReader(true);
    await mount();
    await show('Could not load.');
    await advance(30000);
    await act(async () => { readerChanged!(false); });
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeOnTheScreen();
    await advance(9999);
    expect(screen.getByText('Could not load.')).toBeOnTheScreen();
    await advance(1 + motion.standard);
    expect(screen.queryByText('Could not load.')).not.toBeOnTheScreen();
  });
});

describe('where the toast sits', () => {
  it('on a tab screen, space.md above the tab bar', async () => {
    await mount();
    await show('Could not load.');
    expect(bottom()).toBe(layout.tabBarHeight + BOTTOM_INSET + space.md);
  });

  it('on a tab screen with the keyboard open, space.md above the keyboard, and back after it hides', async () => {
    await mount();
    await show('Could not load.');
    await act(() => keyboard.keyboardDidShow({ endCoordinates: { height: 400 } }));
    expect(bottom()).toBe(400 + space.md);
    await act(() => keyboard.keyboardDidHide());
    expect(bottom()).toBe(layout.tabBarHeight + BOTTOM_INSET + space.md);
  });

  it('on a tab screen, a keyboard lower than the tab bar leaves the toast above the bar', async () => {
    await mount();
    await show('Could not load.');
    await act(() => keyboard.keyboardDidShow({ endCoordinates: { height: 20 } }));
    expect(bottom()).toBe(layout.tabBarHeight + BOTTOM_INSET + space.md);
  });

  it('on a screen without tabs, space.xl above the bottom inset, and above the keyboard', async () => {
    mockSegments = ['grn', '[id]'];
    mockPathname = '/grn/1';
    await mount();
    await show('Could not load.');
    expect(bottom()).toBe(BOTTOM_INSET + space.xl);
    await act(() => keyboard.keyboardDidShow({ endCoordinates: { height: 400 } }));
    expect(bottom()).toBe(400 + space.md);
  });

  describe.each([
    ['without tabs', ['grn', '[id]'], '/grn/1'],
    ['on a tab screen', ['(tabs)', 'grn'], '/grn'],
  ])('with the keyboard open, %s', (_name, segments, path) => {
    const originalOS = Platform.OS;
    afterEach(() => {
      Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
    });

    it('on Android, sits space.md above the keyboard plus the navigation bar inset', async () => {
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
      mockSegments = segments;
      mockPathname = path;
      await mount();
      await show('Could not load.');
      await act(() => keyboard.keyboardDidShow({ endCoordinates: { height: 400 } }));
      expect(bottom()).toBe(400 + BOTTOM_INSET + space.md);
    });

    it('on iOS, sits space.md above the keyboard height alone', async () => {
      Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
      mockSegments = segments;
      mockPathname = path;
      await mount();
      await show('Could not load.');
      await act(() => keyboard.keyboardDidShow({ endCoordinates: { height: 400 } }));
      expect(bottom()).toBe(400 + space.md);
    });
  });
});

const MARGIN_KEYS = [
  'margin',
  'marginTop',
  'marginBottom',
  'marginLeft',
  'marginRight',
  'marginStart',
  'marginEnd',
  'marginVertical',
  'marginHorizontal',
] as const;

function expectNoNegativeMargins(style: unknown) {
  const flat = StyleSheet.flatten(style as never) as Record<string, unknown>;
  for (const key of MARGIN_KEYS) {
    const value = flat[key];
    if (value !== undefined) {
      expect(value).toBeGreaterThanOrEqual(0);
    }
  }
}

describe('the action button', () => {
  it('is at least touchTarget high, and its label is not underlined', async () => {
    await mount();
    await show('Could not load.');
    const button = screen.getByRole('button', { name: 'Retry' });
    expect(StyleSheet.flatten(button.props.style).minHeight).toBeGreaterThanOrEqual(touchTarget);
    const label = screen.getByText('Retry');
    expect(StyleSheet.flatten(label.props.style).textDecorationLine).not.toBe('underline');
  });

  it('action and close buttons meet touch-target size and have no negative margins (WH-530)', async () => {
    setReader(true);
    const user = userEvent.setup({ delay: 0, advanceTimers: jest.advanceTimersByTime });
    const onPress = jest.fn();
    await mount();
    await act(() => showToast('Could not load.', { action: { label: 'Retry', onPress } }));

    const actionBtn = screen.getByRole('button', { name: 'Retry' });
    const actionStyle = StyleSheet.flatten(actionBtn.props.style);
    expect(actionStyle.minHeight).toBeGreaterThanOrEqual(touchTarget);
    expect(actionStyle.minWidth).toBeGreaterThanOrEqual(touchTarget);
    expectNoNegativeMargins(actionBtn.props.style);

    const closeBtn = screen.getByRole('button', { name: 'Close' });
    const closeStyle = StyleSheet.flatten(closeBtn.props.style);
    expect(closeStyle.width).toBeGreaterThanOrEqual(touchTarget);
    expect(closeStyle.height).toBeGreaterThanOrEqual(touchTarget);
    expectNoNegativeMargins(closeBtn.props.style);

    await user.press(closeBtn);
    expect(screen.queryByText('Could not load.')).not.toBeOnTheScreen();
    expect(onPress).not.toHaveBeenCalled();
  });
});
