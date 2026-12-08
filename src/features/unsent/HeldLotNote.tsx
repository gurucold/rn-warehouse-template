/**
 * A lot row's held footnote in Part 2's footnote slot (WH-567, Design 7.11h): one `alert-circle-outline` icon in
 * `status.critical.text`, the words wrapping when they must; the row's own label says them. The words come from `useHeldLotNote`.
 */
import React from 'react';
import { Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';

export interface HeldLotNoteProps {
  lotId: string;
  /** The footnote's words, or null for a lot with nothing held (nothing is drawn). */
  note: string | null;
}

const makeStyles = (t: ThemeTokens) => ({
  footnote: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.xs },
  footnoteText: { ...typography.footnote, color: t.text.secondary, flexShrink: 1 },
});

export function HeldLotNote({ lotId, note }: HeldLotNoteProps) {
  const styles = useThemedStyles(makeStyles);
  const tokens = useTokens();
  if (note === null) return null;
  return (
    <View style={styles.footnote} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden testID={`grn-lot-held-change-${lotId}`}>
      <Icon name="alert-circle-outline" size={iconSize.sm} color={tokens.status.critical.text} importantForAccessibility="no" />
      <Text style={styles.footnoteText}>{note}</Text>
    </View>
  );
}
