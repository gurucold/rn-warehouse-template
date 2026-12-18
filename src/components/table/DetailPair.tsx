/**
 * An icon and its value without a word, under a line of a nested table (style guide 13.7): a mark, a rack, a packing.
 * The row's own spoken label says the value, so the icon is hidden from a screen reader.
 */

import React from 'react';
import { View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { CUT_LINE, makeTableStyles, useTableLayout } from '@/components/common/DetailTable';
import { HighlightedText } from '@/features/filters/components/HighlightedText';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, space } from '@/theme/tokens';

const makeStyles = () => ({
  pair: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.xs,
    maxWidth: '100%' as const,
  },
  // The icon is centred on the first line of the text; its box has that line's height.
  icon: {
    justifyContent: 'center' as const,
  },
  text: {
    flexShrink: 1,
  },
});

interface DetailPairProps {
  icon: React.ComponentProps<typeof Icon>['name'];
  text: string;
  /** Lower-cased search words to show in bold. */
  words?: string[];
  /** A long value is cut with "…" and not wrapped. */
  oneLine?: boolean;
  testID?: string;
}

export const DetailPair: React.FC<DetailPairProps> = ({ icon, text, words, oneLine, testID }) => {
  const styles = useThemedStyles(makeStyles);
  const table = useThemedStyles(makeTableStyles);
  const t = useTokens();
  const { scale } = useTableLayout();
  // The line grows with the font scale.
  const lineHeight = (table.secondary.lineHeight ?? 0) * scale;
  return (
    <View style={styles.pair} testID={testID}>
      <View style={[styles.icon, { height: lineHeight }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Icon name={icon} size={iconSize.sm} color={t.icon.secondary} />
      </View>
      <HighlightedText style={[table.secondary, styles.text]} text={text} words={words} {...(oneLine ? CUT_LINE : null)} />
    </View>
  );
};
