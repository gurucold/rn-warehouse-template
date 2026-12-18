/**
 * The name of a line in the Item column of a nested table, with the chevron of its details (style guide 13.7). The
 * chevron sits at the column's right edge; its place is kept on a line without one when another line of the table has one.
 * A screen reader opens and closes the line from the row's actions, and the row says the details in its own label.
 */

import React from 'react';
import { Pressable, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { makeTableStyles, useTableLayout } from '@/components/common/DetailTable';
import { HighlightedText } from '@/features/filters/components/HighlightedText';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { t as translate } from '@/i18n';
import { iconSize, space, touchTarget } from '@/theme/tokens';

const makeStyles = () => ({
  nameLine: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.xs,
  },
  // Kept empty on a line without a chevron, so every line's text has the same width. The icon is centred on the first
  // line of the name.
  chevronPlace: {
    width: iconSize.sm,
    justifyContent: 'center' as const,
  },
  // The column less the chevron's place.
  nameText: {
    flex: 1,
  },
  // A 44 dp target (touchTarget) with the row's own padding counted in through the hit slop.
  target: {
    minHeight: touchTarget - 2 * space.sm,
  },
  openTarget: {
    minHeight: 0,
  },
  // In a row whose text is centred: a touchTarget tall target that takes no more height than one line, the row's own
  // space.md above and below counted in.
  centredTarget: {
    minHeight: touchTarget,
    marginVertical: -space.md,
    justifyContent: 'center' as const,
  },
});

interface ItemNameCellProps {
  name: string;
  /** Lower-cased search words to show in bold. */
  words: string[];
  /** Figures are under the item: the name wraps in full. In its column it is one line, open or closed. */
  stacked: boolean;
  /** Some line of the table has a chevron. */
  reservesChevron: boolean;
  /** This line has details to show. */
  hasDetails: boolean;
  open: boolean;
  /** The open line is drawn as a framed box (DataTable `rowOpenBox`): its chevron is in the accent colour. */
  accentWhenOpen?: boolean;
  /** The row's cells are one line each, centred in it (DataTable `rowCentred`). */
  centred?: boolean;
  onToggle: () => void;
  testID: string;
}

export const ItemNameCell: React.FC<ItemNameCellProps> = ({ name, words, stacked, reservesChevron, hasDetails, open, accentWhenOpen = false, centred = false, onToggle, testID }) => {
  const styles = useThemedStyles(makeStyles);
  const table = useThemedStyles(makeTableStyles);
  const t = useTokens();
  const { scale } = useTableLayout();
  // The first line of the name grows with the font scale.
  const lineHeight = table.primary.lineHeight ?? 0;
  const line = (
    <View style={styles.nameLine}>
      <HighlightedText style={[table.primary, styles.nameText]} text={name} words={words} numberOfLines={stacked ? undefined : 1} />
      {reservesChevron ? (
        <View style={[styles.chevronPlace, { height: lineHeight * scale }]}>
          {hasDetails ? <Icon name={open ? 'chevron-up' : 'chevron-down'} size={iconSize.sm} color={open && accentWhenOpen ? t.table.accent : t.icon.secondary} /> : null}
        </View>
      ) : null}
    </View>
  );
  if (!hasDetails) return line;
  return (
    <Pressable
      onPress={onToggle}
      hitSlop={centred ? undefined : { top: space.sm, bottom: open ? Math.max(0, touchTarget - lineHeight - space.sm) : space.sm }}
      style={centred ? styles.centredTarget : open ? styles.openTarget : styles.target}
      accessibilityRole="button"
      accessibilityLabel={translate(open ? 'common.showLess' : 'common.showMore')}
      accessibilityState={{ expanded: open }}
      testID={testID}
    >
      {line}
    </Pressable>
  );
};
