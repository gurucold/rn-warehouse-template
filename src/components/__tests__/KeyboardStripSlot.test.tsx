/**
 * WH-557: KeyboardStripSlot floats (`position: 'absolute'`) by default while the keyboard is up, stays in-flow
 * (`marginBottom: lift`, no `position: 'absolute'`) when `docked={true}`, and wires `useRevealFocusedField` when
 * `scrollRef` is passed.
 */
import React from 'react';
import { Keyboard, PixelRatio, StyleSheet, Text, TextInput, View } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { KeyboardStripSlot, type KeyboardStripSlotHandle } from '@/components/KeyboardStrip';
import { roomUnderFocusedField, type KeyboardRevealTarget, type RevealScrollRef } from '@/hooks/useRevealFocusedField';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' } }),
}));

let listeners: Record<string, (event?: unknown) => void> = {};

function setupKeyboard(slotBottom = 1500) {
  listeners = {};
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: (event?: unknown) => void) => {
    listeners[name] = handler;
    return { remove: jest.fn() };
  }) as never);
  jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
  jest
    .spyOn(View.prototype as unknown as { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void }, 'measureInWindow')
    .mockImplementation(function (this: { props?: { pointerEvents?: string } }, cb) {
      if (this.props?.pointerEvents === 'box-none') {
        cb(0, slotBottom - 100, 1080, 100);
      }
    });
}

function slotView() {
  if (!screen.root) throw new Error('Expected rendered root');
  return screen.root.queryAll((n) => n.type === 'View' && n.props.pointerEvents === 'box-none', { includeSelf: true })[0];
}

function slotStyle() {
  return (StyleSheet.flatten(slotView().props.style) ?? {}) as Record<string, unknown>;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('KeyboardStripSlot (WH-557)', () => {
  it('floats with position: "absolute" and marginBottom: lift by default (docked={false}) when keyboard is up', async () => {
    setupKeyboard(1500);
    const ref = React.createRef<KeyboardStripSlotHandle>();
    await render(<KeyboardStripSlot ref={ref} />);
    await act(async () => {
      ref.current?.show(<Text>Strip item</Text>);
    });
    expect(screen.getByText('Strip item')).toBeOnTheScreen();
    expect(slotStyle().position).toBeUndefined();
    expect(slotStyle().marginBottom).toBeUndefined();

    await act(async () => {
      listeners.keyboardDidShow({ endCoordinates: { screenY: 1350, height: 800 } });
    });
    expect(slotStyle().position).toBe('absolute');
    expect(slotStyle().marginBottom).toBe(150);

    await act(async () => {
      listeners.keyboardDidHide();
    });
    expect(slotStyle().position).toBeUndefined();
    expect(slotStyle().marginBottom).toBeUndefined();
  });

  it('stays in-flow with marginBottom: lift and no position: "absolute" when docked={true}', async () => {
    setupKeyboard(1500);
    await render(<KeyboardStripSlot docked />);
    expect(slotStyle().position).toBeUndefined();
    expect(slotStyle().marginBottom).toBeUndefined();

    await act(async () => {
      listeners.keyboardDidShow({ endCoordinates: { screenY: 1350, height: 800 } });
    });
    expect(slotStyle().position).toBeUndefined();
    expect(slotStyle().marginBottom).toBe(150);

    await act(async () => {
      listeners.keyboardDidHide();
    });
    expect(slotStyle().position).toBeUndefined();
    expect(slotStyle().marginBottom).toBeUndefined();
  });

  it('wires useRevealFocusedField when scrollRef is passed and scrolls the covered focused field above the slot', async () => {
    setupKeyboard(1300); // barTop = 1200 after layout
    const scroll = jest.fn();
    const target: KeyboardRevealTarget = { scrollForExtraHeightOnAndroid: scroll };
    const scrollRef: RevealScrollRef = {
      current: target,
      userScrolled: false,
      onScrollBeginDrag: () => {
        scrollRef.userScrolled = true;
      },
    };
    const focusedInput = {
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 1150, 900, 60), // bottom 1210
    };
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue(focusedInput as never);

    await render(<KeyboardStripSlot docked scrollRef={scrollRef} />);
    await act(async () => {
      listeners.keyboardDidShow({ endCoordinates: { screenY: 1350, height: 800 } });
    });

    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenCalledWith(Math.ceil(1210 + roomUnderFocusedField() - 1200));
  });
});
