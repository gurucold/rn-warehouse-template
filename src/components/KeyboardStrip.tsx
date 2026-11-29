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
import React, { useImperativeHandle, useState, type ReactNode, type Ref } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { useKeyboardCoverLift } from '@/hooks/useKeyboardCoverLift';
import { space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';

interface KeyboardStripProps {
  /** A caption before the chips ("Floor"); read out as a header. */
  caption?: string;
  /** A small spinner at the left while the choices are being fetched. */
  loading?: boolean;
  /** The chips. */
  children?: ReactNode;
  testID?: string;
}

export function KeyboardStrip({ caption, loading = false, children, testID }: KeyboardStripProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  return (
    <View style={styles.strip} accessibilityRole="toolbar" testID={testID}>
      <ScrollView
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
    backgroundColor: t.surface.card,
    borderTopWidth: 1,
    borderTopColor: t.border.divider,
    paddingVertical: space.sm,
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
