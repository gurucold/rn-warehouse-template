/**
 * The parts of a list's one-line view (style guide 14.1): one line per item, the document's number on its first line.
 * The GRN list (WH-650) and the Dispatches list (WH-673) draw their lines from these, each with its own columns.
 *
 * - `ItemLinesHeading`: the one heading row above the lines, icons read by their column's name
 * - `ItemLinesGroup`: the lines of one document, the customer's name on a band above them when several are in view (with
 *   the date where the list gives one), a divider after
 * - `ItemLineNumberLink`: the document's number, a link the height of the line
 * - `ItemLine`: one line, one stop for a screen reader; a tap opens or closes the item's details
 * - `ItemLinesDivider`: the thin line between two items of one document
 * - `ItemLinesMatchedVehicle`: why a search found the document, when the word is in its vehicle number
 * - `ItemLinesTotal`: the grey strip of a document's total under its items
 * - `ItemLinesSkeleton`: first load, placeholder lines as tall as a line
 * - `useCutNames`: which names their one line cuts, as `ItemLine` measures them
 *
 * The heading row, the first-load lines and the lines go from edge to edge of the screen.
 *
 * A line keeps no state of its own: the list says which lines are open, so a reused cell never shows another line open.
 */

import React, { useState } from 'react';
import { View, Text, Pressable, type StyleProp, type ViewStyle } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { HighlightedText, matchesAnyWord } from '@/features/filters/components/HighlightedText';
import { BOXED_SIDE, makeTableStyles, TABLE_OUTLINE } from '@/components/common/DetailTable';
import { SkeletonBox } from '@/components/skeletons/SkeletonBox';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { formatIdentifier, t as translate } from '@/i18n';
import { fontWeight, iconSize, radius, space, touchTarget, typography, type ThemeTokens } from '@/theme/tokens';
import type { IconName } from '@/types/icon.types';

export const makeItemLineStyles = (t: ThemeTokens) => ({
  /** The one heading row at the top of the list, in the columns of the lines. */
  heading: {
    flexDirection: 'row' as const,
    alignItems: 'flex-end' as const,
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    backgroundColor: t.table.headerFill,
    borderBottomWidth: 1,
    borderBottomColor: t.border.separator,
  },
  headingNumber: {
    flexDirection: 'row' as const,
    justifyContent: 'flex-end' as const,
  },
  /** The lines of one document, the divider after them (thin lines between its items: `itemDivider`). */
  group: {
    backgroundColor: t.surface.card,
    borderBottomWidth: 1,
    borderBottomColor: t.border.separator,
  },
  /** Between two documents with bands: the screen's background shows above the second band (WH-679, WH-696). */
  spaceAbove: {
    height: space.sm,
    backgroundColor: t.background.base,
  },
  /** The customer's name on a band, edge to edge (WH-673, the Dispatches and GRN lists). */
  band: {
    backgroundColor: t.table.groupFill,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  /** The name takes the width left of the date. */
  bandRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
  },
  bandName: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    color: t.text.primary,
  },
  bandDate: {
    ...typography.footnote,
    color: t.text.primary,
    fontVariant: ['tabular-nums' as const],
  },
  /** The date with no name above it: on the lines' own background. */
  dateAlone: {
    ...typography.footnote,
    color: t.text.secondary,
    fontVariant: ['tabular-nums' as const],
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  /** No band: the status tag in a row above the lines, at the left; at large text the date above it. */
  statusRow: {
    alignItems: 'flex-start' as const,
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  /** The date at the left, the tag at the right. */
  statusRowBeside: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: space.sm,
  },
  /** The date beside the status tag, with no band: as the date alone. */
  dateBeside: {
    ...typography.footnote,
    color: t.text.secondary,
    fontVariant: ['tabular-nums' as const],
    flexShrink: 1,
  },
  line: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    minHeight: touchTarget,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  /** A line with figures under its name: the columns start at its top. */
  lineTop: {
    alignItems: 'flex-start' as const,
  },
  linePressed: {
    backgroundColor: t.surface.cardPressed,
  },
  /** An open line with its details: one framed box, the line highlighted as its heading (as the card's open line). */
  openBox: {
    margin: space.xs,
    borderWidth: TABLE_OUTLINE,
    borderColor: t.table.separator,
    borderRadius: radius.field,
    backgroundColor: t.background.base,
  },
  openRow: {
    paddingHorizontal: BOXED_SIDE,
    backgroundColor: t.brand.subtle,
    borderTopLeftRadius: radius.field - TABLE_OUTLINE,
    borderTopRightRadius: radius.field - TABLE_OUTLINE,
  },
  /** From font scale 1.5 the document's number has a line of its own above the first item. */
  numberAbove: {
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    alignItems: 'flex-start' as const,
  },
  numberAboveBoxed: {
    paddingHorizontal: BOXED_SIDE,
  },
  grow: {
    flex: 1,
    minWidth: 0,
  },
  nameRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.xs,
  },
  /** Lays the name out with no line limit, unseen, to tell whether its one line cuts it. */
  nameMeasure: {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    opacity: 0,
  },
  chevron: {
    width: iconSize.sm,
    alignSelf: 'center' as const,
  },
  /** The document's number: a link the height of the line. */
  numberLink: {
    minHeight: touchTarget,
    marginVertical: -space.sm,
    justifyContent: 'center' as const,
  },
  numberLinkPressed: {
    opacity: 0.6,
  },
  /** A plain number that is the line's main figure, in semibold (the Dispatches list's quantity). */
  strongNumber: {
    fontWeight: fontWeight.semibold,
  },
  /** A thin line between the items of one document, from the start of the item column to the screen's edge (WH-679, WH-696). */
  itemDivider: {
    height: 1,
    backgroundColor: t.border.divider,
  },
  /** Why a search found the document, when the word is in its vehicle number (WH-679, WH-696): above its lines. */
  matched: {
    ...typography.footnote,
    color: t.text.secondary,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  skeleton: {
    marginTop: space.sm,
    backgroundColor: t.surface.card,
  },
  /** The total under a document's items: a grey strip from edge to edge, label and figures on one baseline (WH-679, WH-695). */
  total: {
    flexDirection: 'row' as const,
    alignItems: 'baseline' as const,
    columnGap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    backgroundColor: t.table.insetFill,
  },
  /** A total's figure: a size above the lines' figures, tabular, on the strip. */
  totalNumber: {
    ...typography.headline,
    color: t.text.primary,
    fontVariant: ['tabular-nums' as const],
  },
});

/** One column of the heading row. `lead`: the number's column, at the start; 'grow': the item's; 'auto': a heading alone at the row's end. */
export interface ItemLinesHeadingColumn {
  id: string;
  icon: IconName;
  label: string;
  width: number | 'grow' | 'auto';
  lead?: boolean;
}

/** The one heading row at the top of the one-line view: icons, each read by its column's name. */
export const ItemLinesHeading = React.memo<{
  columns: readonly ItemLinesHeadingColumn[];
  testID: string;
}>(({ columns, testID }) => {
  const t = useTokens();
  const styles = useThemedStyles(makeItemLineStyles);
  return (
    <View style={styles.heading} testID={testID}>
      {columns.map(column => (
        <View
          key={column.id}
          accessible
          accessibilityLabel={column.label}
          style={
            column.width === 'grow'
              ? styles.grow
              : column.width === 'auto'
                ? styles.headingNumber
                : column.lead
                  ? { width: column.width }
                  : [styles.headingNumber, { width: column.width }]
          }
          testID={`${testID}-${column.id}`}
        >
          <Icon name={column.icon} size={iconSize.lg} color={t.icon.secondary} allowFontScaling={false} importantForAccessibility="no" accessibilityElementsHidden />
        </View>
      ))}
    </View>
  );
});

ItemLinesHeading.displayName = 'ItemLinesHeading';

/** The document's date above its lines, on screen and spoken; `under`: at large text it goes under the name. */
export interface ItemLinesDate {
  text: string;
  spoken: string;
  under: boolean;
}

/**
 * The document's status tag above its lines (the Dispatches list, WH-679): `tag` as drawn, `spoken` its word, `under`:
 * at large text it goes under the name.
 */
export interface ItemLinesStatus {
  tag: React.ReactNode;
  spoken: string;
  under: boolean;
}

/**
 * The lines of one document: the customer's name above them when several customers are in view (null: none), on a
 * band, the status where the list gives one, and the date where the list gives one. Name, status and date are one stop.
 */
export const ItemLinesGroup: React.FC<{
  customerName: string | null;
  date?: ItemLinesDate | null;
  status?: ItemLinesStatus | null;
  /** A gap of the screen's background above the band (only with a band). */
  spaceAbove?: boolean;
  words: string[];
  testID: string;
  customerTestID: string;
  children: React.ReactNode;
}> = ({ customerName, date = null, status = null, spaceAbove = false, words, testID, customerTestID, children }) => {
  const styles = useThemedStyles(makeItemLineStyles);
  // Part of the stop of the name and date: the tag itself is not a stop of its own then.
  const groupedTag = status ? (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden testID={`${testID}-status`}>
      {status.tag}
    </View>
  ) : null;
  let above: React.ReactNode = null;
  if (customerName !== null) {
    const inRow = (date !== null && !date.under) || (status !== null && !status.under);
    const name = (
      <HighlightedText
        style={[styles.bandName, inRow && styles.grow]}
        text={customerName}
        words={words}
        testID={customerTestID}
      />
    );
    const asOne = date !== null || status !== null;
    above = (
      <View
        style={[styles.band, inRow && styles.bandRow]}
        accessible={asOne}
        accessibilityLabel={asOne ? [customerName, status?.spoken, date?.spoken].filter(Boolean).join(', ') : undefined}
      >
        {name}
        {groupedTag}
        {date ? <Text style={styles.bandDate} testID={`${testID}-date`}>{date.text}</Text> : null}
      </View>
    );
  } else if (status) {
    // No band: the tag in a row above the lines, at the left when alone, at the right of the date.
    above = date ? (
      <View
        style={[styles.statusRow, !status.under && styles.statusRowBeside]}
        accessible
        accessibilityLabel={[date.spoken, status.spoken].join(', ')}
      >
        <Text style={styles.dateBeside} testID={`${testID}-date`}>{date.text}</Text>
        {groupedTag}
      </View>
    ) : (
      <View style={styles.statusRow} testID={`${testID}-status`}>
        {status.tag}
      </View>
    );
  } else if (date) {
    above = (
      <Text style={styles.dateAlone} accessibilityLabel={date.spoken} testID={`${testID}-date`}>
        {date.text}
      </Text>
    );
  }
  return (
    <View style={styles.group} testID={testID}>
      {spaceAbove && customerName !== null ? <View style={styles.spaceAbove} testID={`${testID}-space`} /> : null}
      {above}
      {children}
    </View>
  );
};

/** The thin line above every item of a document but its first, from `indent` (the item column's start) to the screen's edge. */
export const ItemLinesDivider: React.FC<{ indent: number }> = ({ indent }) => {
  const styles = useThemedStyles(makeItemLineStyles);
  return <View style={[styles.itemDivider, { marginLeft: indent }]} />;
};

/**
 * "Matched" with the vehicle number, when a searched word is in it: the lines do not show the vehicle, so this says
 * why the document was found. Nothing otherwise.
 */
export const ItemLinesMatchedVehicle: React.FC<{ registration: string | null | undefined; words: string[]; testID: string }> = ({ registration, words, testID }) => {
  const styles = useThemedStyles(makeItemLineStyles);
  const vehicle = registration?.trim() ? formatIdentifier(registration) : null;
  if (vehicle === null || !matchesAnyWord(vehicle, words)) return null;
  return <HighlightedText style={styles.matched} text={translate('lists.card.matched', { matches: vehicle })} words={words} testID={testID} />;
};

/** The document's number on its first line: a link the height of the line. */
export const ItemLineNumberLink: React.FC<{ text: string; words: string[]; label: string; onPress: () => void; testID: string }> = ({
  text,
  words,
  label,
  onPress,
  testID,
}) => {
  const styles = useThemedStyles(makeItemLineStyles);
  const table = useThemedStyles(makeTableStyles);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.numberLink, pressed && styles.numberLinkPressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
    >
      <HighlightedText style={table.link} text={text} words={words} numberOfLines={1} />
    </Pressable>
  );
};

export interface ItemLineAction {
  name: string;
  label: string;
}

/**
 * Which names their one line cuts, as measured. `key` names the line and all that the answer depends on. `cut` is
 * undefined until the line is measured; a name that wraps (`nameWraps`) is never cut.
 */
export function useCutNames(nameWraps: boolean) {
  const [cutNames, setCutNames] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  return (key: string) => ({
    cut: nameWraps ? false : cutNames.get(key),
    nameCut: {
      key,
      onMeasure: (isCut: boolean) => setCutNames(previous => (previous.get(key) === isCut ? previous : new Map(previous).set(key, isCut))),
    },
  });
}

export interface ItemLineProps {
  /** What a screen reader says for the line, which is one stop. */
  accessibilityLabel: string;
  actions: ItemLineAction[];
  onAction: (name: string) => void;
  /** The line shows its details. */
  open: boolean;
  /** The line has details to open; without them a tap does nothing. */
  opens: boolean;
  onToggle: () => void;
  /** The document's number link on the first line; null on the others. */
  lead: React.ReactNode;
  /** The number column's width, with its gap; unused while the number is above. */
  leadWidth: number;
  /** From font scale 1.5 the number has a line of its own above the first item. */
  leadAbove: boolean;
  name: string;
  /** Lower-cased search words to show in bold. */
  words: string[];
  /** The item column's width, when the list fixes it; without it the item takes the rest of the row. */
  itemWidth?: number;
  /** Figures go under the name: it is never cut. Otherwise it is one line, cut with "…", while closed. */
  nameWraps: boolean;
  /**
   * The name stays on one line when the line is open (the list's details give it in full), and this is told whether
   * that line cuts it. `key` changes with anything that can change the answer, so it is measured again.
   */
  nameCut?: { key: string; onMeasure: (cut: boolean) => void };
  /** Some line in view has a chevron: every line keeps its place. */
  reservesChevron: boolean;
  /** Something is under the name: the columns start at the line's top. */
  somethingUnder: boolean;
  /** What goes under the name, in the item's column. */
  under?: React.ReactNode;
  /** The figure columns after the item. */
  columns?: React.ReactNode;
  /** The open line's details, drawn only while it is open. */
  renderDetails?: () => React.ReactNode;
  testID: string;
  toggleTestID: string;
}

/**
 * One line: the number (first line only), the item and the figures. A tap on the number opens the document; a tap
 * anywhere else opens or closes the item's details. The line is one stop for a screen reader, its actions offered.
 */
export const ItemLine: React.FC<ItemLineProps> = ({
  accessibilityLabel,
  actions,
  onAction,
  open,
  opens,
  onToggle,
  lead,
  leadWidth,
  leadAbove,
  name,
  words,
  itemWidth,
  nameWraps,
  nameCut,
  reservesChevron,
  somethingUnder,
  under,
  columns,
  renderDetails,
  testID,
  toggleTestID,
}) => {
  const t = useTokens();
  const styles = useThemedStyles(makeItemLineStyles);
  const table = useThemedStyles(makeTableStyles);
  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel}
      accessibilityActions={actions}
      onAccessibilityAction={event => onAction(event.nativeEvent.actionName)}
      style={open ? styles.openBox : undefined}
      testID={testID}
    >
      {leadAbove && lead ? <View style={[styles.numberAbove, open && styles.numberAboveBoxed]}>{lead}</View> : null}
      <Pressable
        onPress={opens ? onToggle : undefined}
        disabled={!opens}
        style={({ pressed }) => [styles.line, somethingUnder && styles.lineTop, open && styles.openRow, pressed && opens && styles.linePressed]}
        accessibilityRole="button"
        accessibilityLabel={translate(open ? 'common.showLess' : 'common.showMore')}
        accessibilityState={{ expanded: open, disabled: !opens }}
        testID={toggleTestID}
      >
        {leadAbove ? null : <View style={{ width: leadWidth }}>{lead}</View>}
        <View style={itemWidth === undefined ? styles.grow : { width: itemWidth }}>
          <View style={styles.nameRow}>
            {/* One line, cut with "…", while closed; in full when figures go under it, or when open unless the details give it. */}
            <HighlightedText style={[table.primary, styles.grow]} text={name} words={words} numberOfLines={nameWraps || (open && !nameCut) ? undefined : 1} />
            {reservesChevron ? (
              <View style={styles.chevron}>
                {opens ? <Icon name={open ? 'chevron-up' : 'chevron-down'} size={iconSize.sm} color={open ? t.table.accent : t.icon.secondary} /> : null}
              </View>
            ) : null}
          </View>
          {under}
          {nameCut && !nameWraps ? (
            // With no line limit every platform reports each line: more than one means the line above cuts the name.
            <View
              key={nameCut.key}
              style={[styles.nameMeasure, { right: reservesChevron ? iconSize.sm + space.xs : 0 }]}
              pointerEvents="none"
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
            >
              <HighlightedText style={table.primary} text={name} words={words} onTextLayout={event => nameCut.onMeasure(event.nativeEvent.lines.length > 1)} />
            </View>
          ) : null}
        </View>
        {columns}
      </Pressable>
      {open && renderDetails ? renderDetails() : null}
    </View>
  );
};

/**
 * The total under a document's items (WH-679, WH-695): the grey strip, one stop for a screen reader that says
 * `accessibilityLabel`. No control: a tap does nothing. The list lays out the label and figures inside it; `style` adds
 * to the strip's row.
 */
export const ItemLinesTotal: React.FC<{ accessibilityLabel: string; style?: StyleProp<ViewStyle>; children: React.ReactNode; testID: string }> = ({
  accessibilityLabel,
  style,
  children,
  testID,
}) => {
  const styles = useThemedStyles(makeItemLineStyles);
  return (
    <View style={[styles.total, style]} accessible accessibilityLabel={accessibilityLabel} testID={testID}>
      {children}
    </View>
  );
};

const SKELETON_ROWS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

/** First load in the one-line view: placeholder lines as tall as a line. */
export const ItemLinesSkeleton: React.FC<{ testID: string }> = ({ testID }) => {
  const styles = useThemedStyles(makeItemLineStyles);
  return (
    <View
      style={styles.skeleton}
      accessible
      accessibilityLabel={translate('components.skeleton.loadingList')}
      accessibilityState={{ busy: true }}
      testID={testID}
    >
      {SKELETON_ROWS.map(row => (
        <View key={row} style={styles.line}>
          <SkeletonBox width="100%" height={typography.subhead.lineHeight} />
        </View>
      ))}
    </View>
  );
};
