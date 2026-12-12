/**
 * ToastHost: draws showToast() messages (style guide §13.9). Mounted once in
 * app/_layout.tsx after AlertHost.
 *
 * The toast is a `surface.inverse` bar with `text.inverse` text in `subhead`,
 * `shadow[3]`, `radius.button` and the compact side margins. On a tab screen it
 * sits `space.md` above the tab bar; on other screens `space.xl` above the
 * bottom inset; with the keyboard open, `space.md` above the keyboard on every
 * screen. It fades in and out
 * (`motion.standard`; a fade is also what Reduce Motion asks for) and stays 4
 * seconds, or 10 with an action. With a screen reader on, a toast with an action
 * does not time out: it goes when its action or its close button is used, or the
 * screen changes. A newer toast replaces the one shown. Screen readers hear the
 * message when it appears. Touches around the toast reach the screen under it.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Keyboard, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { usePathname, useSegments } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useScreenReader } from '@/hooks/useScreenReader';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as tr } from '@/i18n';
import { fontWeight, iconSize, layout, motion, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import { tabBarTotalHeight } from '@/utils/tabBarMetrics';
import { registerToastHost, type ToastRequest } from '@/utils/toast';

// The host draws no colour of its own; only a shown toast reads the theme.
const hostStyles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: layout.marginCompact,
    right: layout.marginCompact,
    alignItems: 'center',
  },
});

const makeStyles = (t: ThemeTokens) => ({
  toast: {
    width: '100%' as const,
    maxWidth: layout.maxFormWidth,
    backgroundColor: t.surface.inverse,
    borderRadius: radius.button,
    ...t.shadow[3],
  },
  text: {
    ...typography.subhead,
    color: t.text.inverse,
  },
  plainMessage: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.md,
    paddingStart: space.lg,
    paddingEnd: space.lg,
  },
  rowWithClose: {
    paddingEnd: space.xs,
  },
  message: {
    flex: 1,
    paddingVertical: space.md,
  },
  action: {
    minHeight: touchTarget,
    minWidth: touchTarget,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  actionText: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    color: t.text.inverse,
  },
  close: {
    width: touchTarget,
    height: touchTarget,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
});

const ease = (value: number): number => Easing.ease(value);

interface ToastProps {
  toast: ToastRequest;
  /** No time limit: a toast with an action while a screen reader is on. */
  held: boolean;
  /** The screen shown now; a held toast goes when it changes. */
  pathname: string;
  onGone: (id: number) => void;
}

/** The toast on screen: fades in when drawn, and out when its time is up. */
function Toast({ toast, held, pathname, onGone }: ToastProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const [opacity] = useState(() => new Animated.Value(0));
  /** The screen a held toast belongs to: the one shown when it became held. */
  const heldOnRef = useRef<string | null>(null);

  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(toast.message);
    const fadeIn = Animated.timing(opacity, {
      toValue: 1,
      duration: motion.standard,
      easing: Easing.out(ease),
      useNativeDriver: true,
    });
    fadeIn.start();
    return () => fadeIn.stop();
  }, [toast, opacity]);

  useEffect(() => {
    if (!held) {
      heldOnRef.current = null;
      return;
    }
    heldOnRef.current ??= pathname;
    if (heldOnRef.current !== pathname) onGone(toast.id);
  }, [held, pathname, toast, onGone]);

  // The clock. A screen reader switched on stops it; switched off, it starts again in full.
  useEffect(() => {
    if (held) return undefined;
    let fadeOut: Animated.CompositeAnimation | undefined;
    const hide = setTimeout(() => {
      fadeOut = Animated.timing(opacity, {
        toValue: 0,
        duration: motion.standard,
        easing: Easing.in(ease),
        useNativeDriver: true,
      });
      fadeOut.start();
    }, toast.durationMs);
    // Taken away by the clock, not by the end of the animation, so it always goes.
    const remove = setTimeout(() => onGone(toast.id), toast.durationMs + motion.standard);
    return () => {
      clearTimeout(hide);
      clearTimeout(remove);
      if (!fadeOut) return;
      // Stopped while fading out: drawn in full again.
      fadeOut.stop();
      opacity.setValue(1);
    };
  }, [toast, held, opacity, onGone]);

  return (
    // Read once, by announceForAccessibility above; a live region as well would read it twice.
    <Animated.View style={[styles.toast, { opacity }]}>
      {toast.action ? (
        <View style={[styles.row, held && styles.rowWithClose]}>
          <Text style={[styles.text, styles.message]}>{toast.message}</Text>
          <Pressable
            style={styles.action}
            accessibilityRole="button"
            accessibilityLabel={toast.action.label}
            onPress={() => { toast.action?.onPress(); onGone(toast.id); }}
            testID="toast-action"
          >
            <Text style={styles.actionText}>{toast.action.label}</Text>
          </Pressable>
          {held ? (
            <Pressable
              style={styles.close}
              accessibilityRole="button"
              accessibilityLabel={tr('common.close')}
              onPress={() => onGone(toast.id)}
              testID="toast-close"
            >
              <Icon name="close" size={iconSize.md} color={t.text.inverse} />
            </Pressable>
          ) : null}
        </View>
      ) : (
        <Text style={[styles.text, styles.plainMessage]}>{toast.message}</Text>
      )}
    </Animated.View>
  );
}

interface PlacedToastProps {
  toast: ToastRequest;
  screenReader: boolean;
  keyboardHeight: number;
  onGone: (id: number) => void;
}

/** Where the toast sits on the screen shown now. The router is read only while there is a toast. */
function PlacedToast({ toast, screenReader, keyboardHeight, onGone }: PlacedToastProps) {
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const segments: readonly string[] = useSegments();

  // Android reports the keyboard's height without the system bar under it.
  const keyboardTop = Platform.OS === 'android' && keyboardHeight > 0 ? keyboardHeight + insets.bottom : keyboardHeight;
  const onTabScreen = segments[0] === '(tabs)';
  // What is under the toast with the keyboard down: the tab bar, or the bottom inset.
  const floor = onTabScreen ? tabBarTotalHeight(insets.bottom) : insets.bottom;
  const bottom = keyboardTop > floor ? keyboardTop + space.md : floor + (onTabScreen ? space.md : space.xl);

  return (
    <View pointerEvents="box-none" style={[hostStyles.wrapper, { bottom }]}>
      {/* A new key for each toast: a replacement is drawn afresh, read once and timed anew. */}
      <Toast key={toast.id} toast={toast} held={screenReader && !!toast.action} pathname={pathname} onGone={onGone} />
    </View>
  );
}

export function ToastHost() {
  const [toast, setToast] = useState<ToastRequest | null>(null);
  // Above the keyboard while it is up: a toast from a form sheet would otherwise be drawn under it.
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  // Followed here, so the answer is known before the first toast.
  const screenReader = useScreenReader();

  useEffect(() => registerToastHost(request => setToast(request)), []);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', e => setKeyboardHeight(e.endCoordinates.height));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0));
    return () => { shown.remove(); hidden.remove(); };
  }, []);

  const onGone = useCallback((id: number) => {
    setToast(current => (current?.id === id ? null : current));
  }, []);

  if (!toast) return null;

  return <PlacedToast toast={toast} screenReader={screenReader} keyboardHeight={keyboardHeight} onGone={onGone} />;
}

export default ToastHost;
