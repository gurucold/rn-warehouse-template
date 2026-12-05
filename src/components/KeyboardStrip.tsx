/**
 * The keyboard strip (docs/STYLE_GUIDE.md §5.2): the choices that belong to the focused field, on one row fixed to the
 * keyboard's top edge, so the keyboard can never cover them.
 *
 * `KeyboardStrip` is the row itself: an optional caption (or a spinner), then chips, scrolling sideways, never
 * wrapping. A tap on it never closes the keyboard (`keyboardShouldPersistTaps="always"`).
 * `KeyboardStripSlot` is where a screen puts the row: over the keyboard's top edge while the keyboard is up
 * (`useKeyboardCoverLift`, as the wizard bar is lifted), in the screen's column above its bottom bar while it is not
 * (a hardware keyboard). A form hands its row to the slot with `show`.
 */
import React, { useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { useKeyboardCoverLift } from '@/hooks/useKeyboardCoverLift';
import { space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import type { ScrollViewRef } from '@/types/nativeRefs';

interface KeyboardStripProps {
  /** A caption before the chips ("Floor"); read out as a header. */
  caption?: string;
  /** A small spinner at the left while the choices are being fetched. */
  loading?: boolean;
  /** The chips. */
  children?: ReactNode;
  /** The chips are one single-choice group (the row's accessibility role becomes a radio group). */
  singleChoice?: boolean;
  /** `revealX` scrolls the row so the chosen chip, which starts at that x, is in view. */
  ref?: Ref<KeyboardStripHandle>;
  /** One fixed control at the right end, outside the scrolling chips (a primary "Add" button). */
  trailing?: ReactNode;
  testID?: string;
}

export interface KeyboardStripHandle {
  /** Scrolls the row so a chip that starts at `x` is in view; the same `x` again does nothing. */
  revealX: (x: number) => void;
}

export function KeyboardStrip({ caption, loading = false, children, singleChoice = false, ref, trailing, testID }: KeyboardStripProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const scrollRef = useRef<ScrollViewRef>(null);
  const revealedX = useRef<number | null>(null);
  useImperativeHandle(
    ref,
    () => ({
      revealX: (x: number) => {
        if (revealedX.current === x) return;
        revealedX.current = x;
        scrollRef.current?.scrollTo({ x: Math.max(0, x - space.lg), animated: false });
      },
    }),
    []
  );
  return (
    <View style={styles.strip} accessibilityRole="toolbar" testID={testID}>
      <ScrollView
        style={styles.scroll}
        ref={scrollRef}
        accessibilityRole={singleChoice ? 'radiogroup' : undefined}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        contentContainerStyle={styles.content}
      >
        {loading && <ActivityIndicator size="small" color={t.brand.tint} style={styles.spinner} />}
        {!!caption && (
          <Text style={styles.caption} accessibilityRole="header">
            {caption}
          </Text>
        )}
        {children}
      </ScrollView>
      {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
    </View>
  );
}

export interface KeyboardStripSlotHandle {
  /** The row to draw, or null for none. */
  show: (content: ReactNode) => void;
}

interface KeyboardStripSlotProps {
  ref?: Ref<KeyboardStripSlotHandle>;
}

export function KeyboardStripSlot({ ref }: KeyboardStripSlotProps) {
  const [content, setContent] = useState<ReactNode>(null);
  useImperativeHandle(ref, () => ({ show: setContent }), []);
  const { ref: viewRef, lift, keyboardShown, onLayout } = useKeyboardCoverLift();
  return (
    <View
      ref={viewRef}
      onLayout={onLayout}
      pointerEvents="box-none"
      style={keyboardShown ? [slotStyles.floating, { marginBottom: lift }] : undefined}
    >
      {content}
    </View>
  );
}

const slotStyles = StyleSheet.create({
  floating: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
    elevation: 10,
  },
});

const makeStyles = (t: ThemeTokens) => ({
  strip: {
    alignSelf: 'stretch' as const,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    backgroundColor: t.surface.card,
    borderTopWidth: 1,
    borderTopColor: t.border.divider,
    paddingVertical: space.sm,
  },
  scroll: {
    flex: 1,
  },
  trailing: {
    paddingRight: space.lg,
    paddingLeft: space.sm,
  },
  content: {
    alignItems: 'center' as const,
    columnGap: space.sm,
    paddingHorizontal: space.lg,
    minHeight: touchTarget,
  },
  caption: {
    ...typography.footnote,
    color: t.text.secondary,
  },
  spinner: {
    marginRight: space.xs,
  },
});

export default KeyboardStrip;
