/**
 * A message strip at the top of the editor and the stop screen: info (blue), warning (amber) or
 * critical (red). Status background and border, an icon and the text in the status text colour;
 * announced when it appears. Feature-local: the shared InlineValidation has no info variant.
 */
import React, { useEffect, useRef } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import type { ViewRef } from '@/types/nativeRefs';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, radius, space, typography } from '@/theme/tokens';

export type StripVariant = 'info' | 'warning' | 'critical';

interface Props {
  variant: StripVariant;
  message: string;
  testID?: string;
  /** Screen-reader focus moves to the strip when it shows; the focus reads it, so it is not announced a second time. */
  takeFocus?: boolean;
}

/** The form has scrolled to the top by then. */
const FOCUS_SETTLE_MS = 400;

const ICONS: Record<StripVariant, IconName> = { info: 'information', warning: 'alert', critical: 'alert-circle' };

const makeStyles = () => ({
  strip: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.card,
    borderWidth: 1,
  },
  text: { ...typography.subhead, flex: 1 },
});

export function EditorStrip({ variant, message, testID, takeFocus }: Props) {
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const status = variant === 'info' ? t.status.informative : variant === 'warning' ? t.status.critical : t.status.negative;
  const ref = useRef<ViewRef>(null);
  useEffect(() => {
    if (!takeFocus) return undefined;
    const timer = setTimeout(() => {
      if (ref.current) AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus');
    }, FOCUS_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [takeFocus, message]);
  return (
    <View
      ref={ref}
      style={[styles.strip, { backgroundColor: status.background, borderColor: status.border }]}
      accessible
      accessibilityRole={variant === 'critical' ? 'alert' : undefined}
      accessibilityLiveRegion={takeFocus ? 'none' : 'polite'}
      accessibilityLabel={message}
      testID={testID}
    >
      <Icon name={ICONS[variant]} size={iconSize.sm} color={status.text} />
      <Text style={[styles.text, { color: status.text }]}>{message}</Text>
    </View>
  );
}

export default EditorStrip;
