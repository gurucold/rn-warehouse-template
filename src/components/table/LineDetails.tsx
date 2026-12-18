/**
 * The details of a line of a nested table (style guide 13.7): a packing other than the ordinary bag and a rack side by
 * side, the mark on a line beneath. Which lines have details, which are open, and the block that shows them.
 */

import React from 'react';
import { View } from 'react-native';
import { BOXED_SIDE } from '@/components/common/DetailTable';
import { matchesAnyWord } from '@/features/filters/components/HighlightedText';
import { useThemedStyles } from '@/hooks/useTheme';
import { space } from '@/theme/tokens';
import { packagingWord, packLabel } from '@/utils/packagingWord';
import { DetailPair } from './DetailPair';

/** What the details are made of. */
export interface DetailedLine {
  packaging?: string | null;
  rack?: string | null;
  package_mark?: string | null;
}

/** The line's packing word when it is not the ordinary bag (a blank packing is a bag): the word for one piece, "Katta", "Box". */
export const linePacking = (line: DetailedLine) => (packagingWord(line.packaging) === 'bag' ? null : packLabel(1, line.packaging));

/** A line opens only when that shows something: a packing other than the ordinary bag, a mark or a rack. */
export const hasDetails = (line: DetailedLine) => linePacking(line) !== null || Boolean(line.package_mark) || Boolean(line.rack);

/** A search that matches a line's mark or rack opens that line (a tap closes it); others open and close by tap. */
export const isDetailsOpen = (line: DetailedLine, words: string[], toggled: boolean) =>
  hasDetails(line) && (words.length > 0 && (matchesAnyWord(line.package_mark, words) || matchesAnyWord(line.rack, words))) !== toggled;

/** The row of an open line gives up the space below its text, so the details sit close under it. */
export const openLineRow = { minHeight: 0, paddingBottom: 0 } as const;

/** Only the details present, in the order drawn: the mark is last, on a line of its own. */
function detailsOf(line: DetailedLine) {
  const packing = linePacking(line);
  const mark = line.package_mark;
  return [
    packing ? { id: 'packing', icon: 'package-variant' as const, text: packing } : null,
    line.rack ? { id: 'rack', icon: 'view-grid-outline' as const, text: line.rack } : null,
    mark ? { id: 'mark', icon: 'tag-text-outline' as const, text: mark } : null,
  ].filter(detail => detail !== null);
}

// From the item name's left edge to the row's end; a pair that does not fit goes whole to the next line.
const makeStyles = () => ({
  block: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    columnGap: space.md,
    rowGap: space.xxs,
    paddingRight: space.sm,
    paddingTop: space.xs,
    paddingBottom: space.sm,
  },
  // Inside the framed box of an open line: even space above and below, more between the lines, and the box's own side
  // padding.
  boxed: {
    rowGap: space.xs,
    paddingTop: space.sm,
    paddingRight: BOXED_SIDE,
  },
  // Takes the whole width, so the pair in it is always on a line of its own.
  ownLine: {
    width: '100%' as const,
  },
});

interface LineDetailsProps {
  line: DetailedLine;
  /** Lower-cased search words to show in bold. */
  words: string[];
  /** The Item column's left edge. */
  indent: number;
  rowId: string;
  /** The start of the test ids, "dispatch-line" gives "dispatch-line-sub-<row>". */
  testIDPrefix: string;
  /** The line is drawn as a framed box (DataTable `rowOpenBox`); `indent` is then the padding inside the box. */
  boxed?: boolean;
}

export const LineDetails: React.FC<LineDetailsProps> = ({ line, words, indent, rowId, testIDPrefix, boxed = false }) => {
  const styles = useThemedStyles(makeStyles);
  return (
    // Not a control: touches pass through to the hit slop of the row above.
    <View style={[styles.block, boxed && styles.boxed, { paddingLeft: indent }]} pointerEvents="none" testID={`${testIDPrefix}-sub-${rowId}`}>
      {detailsOf(line).map(detail => {
        const pair = (
          <DetailPair
            key={detail.id}
            icon={detail.icon}
            text={detail.text}
            // A search does not look at the packing.
            words={detail.id === 'packing' ? undefined : words}
            testID={`${testIDPrefix}-${detail.id}-${rowId}`}
          />
        );
        return detail.id === 'mark' ? <View key={detail.id} style={styles.ownLine}>{pair}</View> : pair;
      })}
    </View>
  );
};
