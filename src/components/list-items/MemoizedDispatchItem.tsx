/**
 * MemoizedDispatchItem - Optimized Dispatch Card Component
 *
 * 2025 Best Practices Implementation:
 * - React.memo with custom areEqual comparison
 * - Stable callbacks via props (no inline functions)
 * - Minimal re-renders through prop comparison
 * - SAP Fiori object cell (docs/STYLE_GUIDE.md §13.6)
 *
 * @module list-items/MemoizedDispatchItem
 */

import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, useWindowDimensions } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { StatusTag } from '@/components/ui/StatusTag';
import { formatPackages, packagingWord, packLabel, packNounCapital, sharedPackaging } from '@/utils/packagingWord';
import { formatCardDate, formatSpokenDate, formatCount, formatNumber, formatWeight, formatWeightEach, shownWeight } from '@/utils/formatters';
import { t as translate, formatIdentifier, localizeDigits } from '@/i18n';
import { ImportedTag } from '@/components/ui/ImportedTag';
import { getDispatchStatus } from '@/utils/dispatchStatus';
import { getStatusColors } from '@/utils/stockStatus';
import { otherGoodsOwner } from '@/features/dispatch/utils/lotOwnership';
import type { Dispatch } from '@/services/dispatch-service';
import { PrintSwipe } from './PrintSwipe';
import { HighlightedText, matchesAnyWord } from '@/features/filters/components/HighlightedText';
import { needsConnectionLabel, useNeedsConnection } from '@/features/phone-copy/useNeedsConnection';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import {
  fontWeight,
  iconSize,
  layout,
  radius,
  singleLineText,
  space,
  touchTarget,
  typography,
} from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { animateExpand } from '@/utils/layoutMotion';
import { createAppColumnHelper, useAppTable } from '@/components/table/appTable';
import { DetailPair } from '@/components/table/DetailPair';
import { DataTable } from '@/components/table/DataTable';
import { markerText, UnsentFootnote, useUnsentOverlay } from '@/features/unsent/UnsentMarkers';
import {
  crowded,
  type FirstColumnRule,
  lastColumnAlone,
  makeTableStyles,
  nb,
  nestedRowWidth,
  numberColumnWidth,
  useTableLayout,
  type TableLayout,
} from '@/components/common/DetailTable';

// ============================================================================
// TYPES
// ============================================================================

export interface MemoizedDispatchItemProps {
  /** Dispatch data to render */
  dispatch: Dispatch;
  /** Callback when item is pressed */
  onPress: (dispatch: Dispatch) => void;
  /** Callback for view details action */
  onViewDetails?: (dispatch: Dispatch) => void;
  /** Callback for edit action */
  onEdit?: (dispatch: Dispatch) => void;
  /** Callback for print action */
  onPrint?: (dispatch: Dispatch) => void;
  /** Whether print action is available */
  canPrint?: boolean;
  /**
   * Whether the card shows its items. The list owns this (a recycled list cell must not carry it to another
   * dispatch), and so does any other screen that draws the card.
   */
  expanded?: boolean;
  /** The card's own toggle was pressed; the owner flips this dispatch's state. */
  onToggle?: (dispatchId: string) => void;
  /** Lower-cased search words to show in bold (see `searchWords`). */
  words?: string[];
  /** Open a GRN (its id) from the GRN cell of a line; without it, or for a line without a GRN id, the cell is plain text. */
  onViewGRN?: (grnId: string) => void;
  /** Whether to show the dispatch date on the card; omit under a matching day section heading (still spoken). */
  showDate?: boolean;
  /**
   * The lines whose mark and rack are open (keys of `DispatchLinesTable`: the dispatch id and the line). The list owns this,
   * as it owns `expanded`: a recycled list cell must not carry it to another line.
   */
  openLines?: ReadonlySet<string>;
  /** A line's item cell was pressed; the owner flips that key. */
  onToggleLine?: (lineKey: string) => void;
}

// ============================================================================
// STATUS HELPERS (guide §3.5)
// ============================================================================

// ============================================================================
// STYLES - SAP Fiori Object Cell
// ============================================================================

const makeStyles = (t: ThemeTokens) => ({
  // The outline keeps each card distinct in dark mode, where the shadow does not show.
  card: {
    backgroundColor: t.surface.card,
    borderRadius: radius.card,
    marginHorizontal: layout.marginCompact,
    marginVertical: space.sm,
    borderWidth: 1,
    borderColor: t.border.separator,
    ...t.shadow[2],
    overflow: 'hidden' as const,
  },
  cardContent: {
    padding: space.lg,
    minHeight: layout.objectCellMinHeight,
    backgroundColor: t.surface.card,
  },
  cardContentPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  objectCellRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
  },
  // The card's box icon, as on the GRN list: 40 dp, coloured by the dispatch's status (colours set where drawn).
  iconContainer: {
    width: 40,
    height: 40,
    borderRadius: radius.card,
    borderWidth: 1,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginRight: space.md,
  },
  mainContent: {
    flex: 1,
    marginRight: space.md,
  },
  titleText: {
    ...typography.headline,
    color: t.text.primary,
  },
  subtitleText: {
    ...typography.subhead,
    color: t.text.secondary,
    marginBottom: space.xs,
  },
  footerRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    flexWrap: 'wrap' as const,
    columnGap: space.sm,
    rowGap: space.xxs,
  },
  // One fact (icon and text): it never shrinks, so the row wraps between facts, never inside one.
  footerItem: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
    flexShrink: 0,
  },
  footerDot: {
    width: 3,
    height: 3,
    borderRadius: radius.pill,
    backgroundColor: t.icon.secondary,
    marginHorizontal: space.xs,
  },
  footerText: {
    ...typography.footnote,
    color: t.text.secondary,
  },
  // Number pill, total kg. It never grows past 45% of the card, so a long customer name cannot push it off.
  attributeStack: {
    alignItems: 'flex-end' as const,
    gap: space.xs,
    minWidth: 72,
    maxWidth: '45%' as const,
    flexShrink: 0,
  },
  // Under the main text at large sizes: from the start, across the main text's width.
  attributeStackBelow: {
    alignItems: 'flex-start' as const,
    maxWidth: '100%' as const,
    marginTop: space.xs,
  },
  // The total dispatched in a pill in the status's colours, as the GRN list's stock pill (colours set where drawn).
  stockPill: {
    alignSelf: 'flex-end' as const,
    alignItems: 'stretch' as const,
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  stockPillBelow: {
    alignSelf: 'flex-start' as const,
  },
  stockPillText: {
    ...typography.headline,
    fontWeight: fontWeight.semibold,
    fontVariant: ['tabular-nums' as const],
    textAlign: 'right' as const,
  },
  // Sets the pill's width without showing: same text style, no height.
  stockPillSizer: {
    height: 0,
    opacity: 0,
    overflow: 'hidden' as const,
  },
  weightText: {
    ...typography.footnote,
    color: t.text.secondary,
    fontVariant: ['tabular-nums' as const],
    textAlign: 'right' as const,
  },
  attributeTags: {
    alignItems: 'flex-start' as const,
    marginTop: space.xs,
    gap: space.xs,
  },
  // The nested table's panel: the padding `nestedRowWidth` allows for (as on the GRN list).
  expandedSection: {
    paddingHorizontal: space.md,
    paddingTop: space.xs,
    paddingBottom: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.border.divider,
  },
  // The compact read-only row of the lines table (§13.7).
  lineCompact: {
    minHeight: 36,
    paddingVertical: space.sm,
  },
  // The card's own footer: tinted, with the text at the start, so it reads as
  // part of this card and not as a control for the whole list.
  expandButton: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderTopWidth: 1,
    borderTopColor: t.border.separator,
    gap: space.sm,
    minHeight: touchTarget,
    backgroundColor: t.background.base,
  },
  stackedGrn: {
    marginTop: space.xxs,
  },
  // GRN/Received in its own column: the GRN number from the left, a dash, the received number from the right, so the numbers line up.
  grnParts: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    columnGap: space.xs,
  },
  grnPart: {
    fontVariant: ['tabular-nums' as const],
  },
  // Secondary colour and regular weight tell the dash and the received number from the GRN number.
  grnReceived: {
    color: t.text.secondary,
    textAlign: 'right' as const,
  },
  // The item's name block and the chevron: the chevron sits at the column's right edge, on the first line.
  nameLine: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.xs,
  },
  // Name and packing: the column less the chevron's place, the packing right after the name; the name wraps within it.
  nameBlock: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.xs,
  },
  // Kept empty on a line without a chevron, so every line's text has the same width.
  chevronPlace: {
    width: iconSize.sm,
  },
  nameText: {
    flexShrink: 1,
  },
  // The packing after the name (13.7): the name's size in secondary colour. On a closed line with not enough room it
  // is cut first, down to a floor (`packingFloor`), and only then the name.
  packingText: {
    color: t.text.secondary,
  },
  packingBeside: {
    flexShrink: 0,
  },
  // Takes all of the shortfall beside the name's share of 1, until its floor stops it and the name takes the rest.
  packingGivesWay: {
    flexShrink: 1000000,
  },
  // Name and "Goods of": a 44 dp target (touchTarget) with the row's own padding counted in through the hit slop.
  itemTarget: {
    minHeight: touchTarget - 2 * space.sm,
  },
  // An icon centred on the first line of its text; the height is that line's.
  firstLineIcon: {
    justifyContent: 'center' as const,
  },
  // An open line with details gives up the space below its text, so the details sit close under it.
  openLine: {
    minHeight: 0,
    paddingBottom: 0,
  },
  openLineTarget: {
    minHeight: 0,
  },
  // A cut packing, the mark and the rack under a row, from the item name's left edge to the row's end; a pair that does not fit goes whole to the next line.
  subSection: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    columnGap: space.md,
    rowGap: space.xxs,
    paddingRight: space.sm,
    paddingTop: space.xs,
    paddingBottom: space.sm,
  },
  matchedText: {
    ...typography.footnote,
    color: t.text.secondary,
    marginTop: space.xs,
  },
  expandButtonPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  expandButtonText: {
    ...typography.callout,
    color: t.brand.tint,
    flexShrink: 1,
  },
  // Count badge and chevron sit together at the right edge; the label is alone on the left.
  expandTrailingGroup: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    flexShrink: 0,
  },
  // Same look as the plain count badge in ui/SectionHeader.
  itemCountBadge: {
    flexShrink: 0,
    backgroundColor: t.brand.fill,
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    borderRadius: radius.pill,
    minWidth: 24,
    alignItems: 'center' as const,
  },
  itemCountBadgeText: {
    ...typography.caption1,
    fontWeight: fontWeight.semibold,
    color: t.brand.onFill,
    fontVariant: ['tabular-nums' as const],
  },
});

/** From this font scale a card's number pill moves under its main text (same rule as the GRN list, WH-495). */
const STACK_FONT_SCALE = 1.5;
/** The widest number a pill is sized for: all pills are as wide as this needs (as the GRN list, WH-608). */
const PILL_SIZING_NUMBER = 9999;

const NO_WORDS: string[] = [];

/** Where a search matched inside a collapsed card: item, package, rack or GRN number of a line. */
function hiddenMatches(dispatch: Dispatch, words: string[]): string[] {
  if (words.length === 0) return [];
  const found = new Set<string>();
  for (const item of dispatch.items ?? []) {
    for (const text of [item.item_name, item.package_mark, item.rack, item.gr_no ? translate('lists.card.grnRef', { number: formatIdentifier(item.gr_no) }) : null]) {
      if (text && matchesAnyWord(text, words)) found.add(text);
    }
  }
  return [...found].slice(0, 3);
}

// ============================================================================
// THE LINES OF AN OPEN CARD (nested table, style guide 13.7)
// ============================================================================

/** One line of an open card's table: a dispatch of the list or a recently dispatched order (older backends send no `grn_id`/`grn_qty`). */
export interface DispatchLine {
  item_name?: string | null;
  disp_qty: number;
  weight?: number | null;
  /** Whether the item tracks weight; false hides the weight (WH-605). Absent: as before. */
  track_weight?: boolean;
  package_mark?: string | null;
  rack?: string | null;
  gr_no?: string | null;
  grn_qty?: number | null;
  /** What the lot is counted in (Bag, Box, Crate), when the server sends it; a card total counts bags without it. */
  packaging?: string | null;
  grn_item_id?: string;
  grn_id?: string | null;
  /** The customer of the line's GRN (WH-537); an older backend sends neither. */
  grn_customer_id?: string | null;
  grn_customer_name?: string | null;
  /** Whether the caller may open this GRN (WH-551); absent on an older server (treat as openable). */
  can_open_grn?: boolean;
}
const lineHelper = createAppColumnHelper<DispatchLine>();
/** Column floors at font scale 1, grown with the text (`numberColumnWidth`). Kg each has none. */
const GRN_WIDTH = 56;
const QTY_WIDTH = 36;

/** Whole kilograms of one bag, as the column shows them. */
const kgEachOf = (item: DispatchLine) => Math.round(Number(shownWeight(item.weight, item.track_weight)) || 0);
const hasReceived = (item: DispatchLine) => item.grn_qty !== null && item.grn_qty !== undefined;
/** What was received, as the column shows it; nothing when the backend sent no received quantity. */
const receivedText = (item: DispatchLine) => (hasReceived(item) ? formatNumber(item.grn_qty) : '');
/** " - 5" under the item, as the column reads; the number and its dash do not break apart. */
const dashReceivedText = (item: DispatchLine) => (hasReceived(item) ? `\u00a0- ${receivedText(item)}` : '');

/** The widths of the three parts of a card's GRN/Received column: the GRN number, the dash, the received number. */
interface GrnParts {
  prefix: number;
  dash: number;
  received: number;
}

/**
 * The GRN text. In its own column (`parts`) it is three parts on one line, the GRN number, a dash and the received number right-aligned;
 * under the item it is one text allowed to wrap, because that column is not sized for it and "WMWM8881/9,999" would
 * otherwise be cut with "…" (R6-1). Only the GR number is searched, so the searched words are bold there and the quantity stays plain (§14.6). */
const GrnLineText: React.FC<{ item: DispatchLine; words: string[]; style: React.ComponentProps<typeof Text>['style']; parts?: GrnParts }> = ({ item, words, style, parts }) => {
  const styles = useThemedStyles(makeStyles);
  const table = useThemedStyles(makeTableStyles);
  const number = matchesAnyWord(item.gr_no, words) ? <HighlightedText text={item.gr_no ?? ''} words={words} /> : null;
  if (!parts) {
    return (
      <Text style={style}>
        {number ? <>{number}{dashReceivedText(item)}</> : `${item.gr_no ?? ''}${dashReceivedText(item)}`}
      </Text>
    );
  }
  return (
    <View style={styles.grnParts}>
      <Text style={[style, styles.grnPart, hasReceived(item) ? { minWidth: parts.prefix } : null]} numberOfLines={1}>
        {number ?? item.gr_no ?? ''}
      </Text>
      {hasReceived(item) ? (
        <>
          {/* After the card's widest GRN number, so the dashes line up and never read as a minus sign. */}
          <Text style={[table.primary, styles.grnReceived, { minWidth: parts.dash }]} numberOfLines={1}>-</Text>
          <Text style={[table.primary, styles.grnPart, styles.grnReceived, { minWidth: parts.received }]} numberOfLines={1}>
            {receivedText(item)}
          </Text>
        </>
      ) : null}
    </View>
  );
};

/**
 * The GRN cell of a line. A line that knows its GRN opens it with a tap (a link, as on Dispatch -> Items); the row offers the
 * same as an "Open GRN" action, so the cell itself is hidden from a screen reader. Without a GRN id or a way to open it, plain text.
 */
const GrnLineCell: React.FC<{
  item: DispatchLine;
  words: string[];
  plain: React.ComponentProps<typeof Text>['style'];
  /** Set in the GRN column; absent under the item. */
  parts?: GrnParts;
  /** In a line with its details open: no spare height below the text, the tap target kept by the hit slop. */
  tight?: boolean;
  onViewGRN?: (grnId: string) => void;
}> = ({ item, words, plain, parts, tight, onViewGRN }) => {
  const styles = useThemedStyles(makeStyles);
  const table = useThemedStyles(makeTableStyles);
  const grnId = item.grn_id;
  if (!grnId || item.can_open_grn === false || !onViewGRN) return <GrnLineText style={plain} item={item} words={words} parts={parts} />;
  return (
    <Pressable
      onPress={() => onViewGRN(grnId)}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      hitSlop={tight ? { bottom: Math.max(0, touchTarget - (table.link.lineHeight ?? 0) - 2 * space.sm) } : undefined}
      style={({ pressed }) => [table.linkTarget, tight && styles.openLineTarget, pressed && table.linkPressed]}
      testID={`dispatch-line-grn-${grnId}`}
    >
      <GrnLineText style={[table.link, parts ? null : { marginTop: space.xxs }]} item={item} words={words} parts={parts} />
    </Pressable>
  );
};

/** What a screen reader says for one line, with the package mark in full (the card cuts it); a lot without a weight is read without one. */
function lineLabel(item: DispatchLine, owner: string | null): string {
  const goodsOf = owner ? translate('dispatch.items.goodsOfSpoken', { owner }) : null;
  const itemWithMark = [item.item_name, linePacking(item), goodsOf, item.package_mark].filter(Boolean).join(', ');
  const weightEach = formatWeightEach(kgEachOf(item));
  return weightEach === null
    ? translate(item.rack ? 'dispatch.listRow.noWeightRack' : 'dispatch.listRow.noWeight', {
      item: itemWithMark,
      rack: item.rack,
      grn: formatIdentifier(item.gr_no),
      quantity: item.disp_qty,
    })
    : translate(item.rack ? 'lists.dispatch.itemRowRack' : 'lists.dispatch.itemRow', {
      item: itemWithMark,
      rack: item.rack,
      weight: weightEach,
      grn: formatIdentifier(item.gr_no),
      quantity: item.disp_qty,
    });
}

/**
 * This table keeps less for the item than the shared rule (a fifth of the row, 3 em): with the shared 25 % or
 * 5 em it stacked at font scale 1.3 on a 390 or 411 dp phone. Ordinary figures keep four columns at 1.3 there (long
 * GRN numbers or quantities can still stack them); every table stacks from 1.5.
 */
export const DISPATCH_LINES_FIRST_COLUMN: FirstColumnRule = { share: 0.2, em: 3 };

/**
 * The columns of an open card's lines table (§13.7): GRN/Received | Item | Kg each | Qty; when they would crowd the
 * item (or from font scale 1.5) "Kg each" and the GRN text move under it, leaving Item | Qty; and a Qty that
 * would still crowd it, or take too much of the row, goes under the item as well, right-aligned.
 */
export function dispatchLinesLayout(
  screen: Pick<TableLayout, 'stacked' | 'scale' | 'width'>,
  kgWidth: number,
  grnWidth: number,
  qtyWidth: number
): { stacked: boolean; qtyUnder: boolean } {
  const row = nestedRowWidth(screen);
  const stacked = screen.stacked || crowded(row, [kgWidth, grnWidth, qtyWidth], 0, screen.scale, DISPATCH_LINES_FIRST_COLUMN);
  return { stacked, qtyUnder: stacked && lastColumnAlone(row, qtyWidth, screen.scale, DISPATCH_LINES_FIRST_COLUMN) };
}

/** The longest run of characters from the start of `text` that fits `width`, leaving room for the "…". */
function visibleStart(screen: TableLayout, text: string, width: number): string {
  const chars = Array.from(text);
  let length = chars.length;
  while (length > 0 && numberColumnWidth(screen, 0, [`${chars.slice(0, length).join('')}…`]) > width) length -= 1;
  return chars.slice(0, length).join('');
}

/** The line's packing word when it is not the ordinary bag (a blank packing is a bag): the word for one piece, "Katta", "Box". */
const linePacking = (item: DispatchLine) => (packagingWord(item.packaging) === 'bag' ? null : packLabel(1, item.packaging));

const kgText = (item: DispatchLine) => (kgEachOf(item) > 0 ? formatNumber(kgEachOf(item)) : '—');
/** The least a cut packing keeps: room for a letter and "…" (2 em, or its own width when shorter). */
const packingFloorOf = (screen: TableLayout, packingWidth: number) => Math.min(packingWidth, 2 * (typography.subhead.fontSize ?? 15) * screen.scale);

/** The details of an open line, only the ones present. `packing` is the one that was cut on the closed line; else it stays after the item name. */
function lineDetails(item: DispatchLine, packing: string | null) {
  const mark = item.package_mark;
  return [
    packing ? { id: 'packing', icon: 'package-variant' as const, text: packing } : null,
    mark ? { id: 'mark', icon: 'tag-text-outline' as const, text: mark } : null,
    item.rack ? { id: 'rack', icon: 'view-grid-outline' as const, text: item.rack } : null,
  ].filter(detail => detail !== null);
}

/** Whether a line has a mark or a rack to show in its sub-section. */
const hasSubSection = (item: DispatchLine) => Boolean(item.package_mark) || Boolean(item.rack);

/**
 * The column widths of a card's lines table and what each line's name column cuts, estimated from the text. The table
 * draws by it, and the card asks it which searched names no line can show.
 */
function useLineFit(items: DispatchLine[], words: string[]) {
  const screen = useTableLayout();
  // Each column is as wide as its own text, so the item gets the rest of the row. Kg each: its figures or its
  // heading icon, which does not grow with the text.
  const kgWidth = Math.max(numberColumnWidth(screen, 0, items.map(kgText)), iconSize.lg);
  // GRN/Received: the widest GRN number (measured in the link's heavier weight), the dash with a gap on each side, the widest received number.
  const prefixWidth = numberColumnWidth(screen, 0, [], items.map(item => item.gr_no ?? ''));
  const receivedWidth = numberColumnWidth(screen, 0, items.map(receivedText));
  const dashWidth = numberColumnWidth(screen, 0, ['-']);
  const grnWidth = Math.max(
    numberColumnWidth(screen, GRN_WIDTH, []),
    prefixWidth + (items.some(hasReceived) ? space.xs + dashWidth + space.xs + receivedWidth : 0)
  );
  // The quantity column is drawn `space.xs` wider than the estimate, so a figure is never cut.
  const qtyWidth = numberColumnWidth(screen, QTY_WIDTH, items.map(item => formatNumber(item.disp_qty)));
  const { stacked, qtyUnder } = dispatchLinesLayout(screen, kgWidth, grnWidth, qtyWidth + space.xs);
  // What is left for the item name when the other three columns are drawn, each with its gap.
  const itemWidth = nestedRowWidth(screen) - kgWidth - grnWidth - (qtyWidth + space.xs) - 3 * space.sm;

  // The card keeps the chevron's place on every line when any line has a chevron: one with a mark or a rack, or a
  // closed one that cuts its packing.
  const chevron = iconSize.sm + space.xs;
  const reservesChevron = items.some(item => {
    if (hasSubSection(item)) return true;
    const packing = linePacking(item);
    if (stacked || packing === null) return false;
    const packingWidth = numberColumnWidth(screen, 0, [packing]);
    return packingWidth > packingFloorOf(screen, packingWidth) && numberColumnWidth(screen, 0, [item.item_name ?? '']) + packingWidth + space.xs > itemWidth;
  });
  const chevronRoom = reservesChevron ? chevron : 0;
  // What a closed line cuts (estimated on the wide side, so a doubtful line gets the chevron). The packing is cut
  // first, down to its floor; `packingFloor` is set when it may give way. `hiddenMatch`: a searched word is cut off
  // on the closed line and the open one, without that packing, shows it. `unseen`: neither shows it.
  // Under the item both wrap in full.
  const lineCut = useCallback(
    (item: DispatchLine) => {
      const whole = { hiddenMatch: false, unseen: false, packingFloor: null };
      if (stacked) return whole;
      const name = item.item_name ?? '';
      const packing = linePacking(item);
      const packingWidth = packing === null ? 0 : numberColumnWidth(screen, 0, [packing]);
      const nameWidth = numberColumnWidth(screen, 0, [name]);
      const beside = packing === null ? 0 : packingWidth + space.xs;
      if (nameWidth + beside <= itemWidth - chevronRoom) return whole;
      const floor = packingFloorOf(screen, packingWidth);
      const packingFloor = packingWidth > floor ? floor : null;
      const startIn = (room: number) => (nameWidth > room ? visibleStart(screen, name, room) : name);
      const closedRoom = itemWidth - chevronRoom - (packing === null ? 0 : floor + space.xs);
      const closed = startIn(closedRoom);
      const open = startIn(packingFloor === null ? closedRoom : itemWidth - chevronRoom);
      const missing = words.filter(word => matchesAnyWord(name, [word]) && !matchesAnyWord(closed, [word]));
      return {
        hiddenMatch: missing.some(word => matchesAnyWord(open, [word])),
        unseen: missing.some(word => !matchesAnyWord(open, [word])),
        packingFloor,
      };
    },
    [stacked, itemWidth, chevronRoom, screen, words]
  );
  return { kgWidth, prefixWidth, receivedWidth, dashWidth, grnWidth, qtyWidth, stacked, qtyUnder, reservesChevron, lineCut };
}

export const DispatchLinesTable = React.memo<{
  items: DispatchLine[];
  words: string[];
  rowKey: string;
  testID?: string;
  onViewGRN?: (grnId: string) => void;
  /** The dispatch's customer: a line from another customer's GRN says whose goods it holds, in its spoken label (WH-537). */
  customerId?: string | null;
  /** The lines that show their mark and rack, by row id (`rowKey` and the line); the list keeps these. Without them the table keeps its own. */
  openLines?: ReadonlySet<string>;
  onToggleLine?: (lineKey: string) => void;
}>(
  ({ items, words, rowKey, testID, onViewGRN, customerId, openLines, onToggleLine }) => {
    const table = useThemedStyles(makeTableStyles);
    const styles = useThemedStyles(makeStyles);
    const t = useTokens();
    const { scale } = useTableLayout();
    const ownerOf = useCallback(
      (item: DispatchLine) => otherGoodsOwner(customerId, item.grn_customer_id, item.grn_customer_name),
      [customerId]
    );
    const [ownOpen, setOwnOpen] = useState<ReadonlySet<string>>(() => new Set());
    const shownOpen = openLines ?? ownOpen;
    const toggleLine = useCallback(
      (lineKey: string) => {
        if (onToggleLine) {
          onToggleLine(lineKey);
          return;
        }
        setOwnOpen(previous => {
          const next = new Set(previous);
          if (next.has(lineKey)) next.delete(lineKey);
          else next.add(lineKey);
          return next;
        });
      },
      [onToggleLine]
    );
    const { kgWidth, prefixWidth, receivedWidth, dashWidth, grnWidth, qtyWidth, stacked, qtyUnder, reservesChevron, lineCut } = useLineFit(items, words);
    // The packing the closed line cuts: an open line shows it in its details and not beside the name.
    const cutPacking = useCallback((item: DispatchLine) => (lineCut(item).packingFloor === null ? null : linePacking(item)), [lineCut]);
    // A line opens only when that shows something: a mark, a rack or the packing the closed line cuts.
    const canOpen = useCallback((item: DispatchLine) => hasSubSection(item) || cutPacking(item) !== null, [cutPacking]);
    // A search that matches a line's mark or rack, or a part of its name that only the open line shows, opens that line (a tap closes it); others open and close by tap.
    const isLineOpen = useCallback(
      (item: DispatchLine, lineKey: string) =>
        canOpen(item) &&
        ((words.length > 0 && (matchesAnyWord(item.package_mark, words) || matchesAnyWord(item.rack, words))) || lineCut(item).hiddenMatch) !==
          shownOpen.has(lineKey),
      [words, shownOpen, canOpen, lineCut]
    );

    // The chevron sits centred on the first line of the name, which grows with the font scale.
    const nameLineHeight = (table.primary.lineHeight ?? 0) * scale;

    const columns = useMemo(
      () =>
        lineHelper.columns([
          // GRN / Received first, as a text column; under the item when the columns crowd it.
          ...(stacked
            ? []
            : [
                lineHelper.display({
                  id: 'grn',
                  header: translate('lists.card.colGrnReceived'),
                  meta: { width: grnWidth, headerIcon: 'package-down' },
                  cell: ({ row }) => (
                    <GrnLineCell
                      plain={table.primary}
                      item={row.original}
                      words={words}
                      parts={{ prefix: prefixWidth, dash: dashWidth, received: receivedWidth }}
                      tight={isLineOpen(row.original, row.id)}
                      onViewGRN={onViewGRN}
                    />
                  ),
                }),
              ]),
          lineHelper.display({
            id: 'item',
            header: translate('common.item'),
            meta: { width: 'grow', headerIcon: 'package-variant-closed' },
            cell: ({ row }) => {
              const item = row.original;
              const weight = stacked ? formatWeightEach(kgEachOf(item)) : null;
              const sub = canOpen(item);
              const open = isLineOpen(item, row.id);
              // Beside or after the name, unless the line is open and the closed line cuts it: then it is in the details.
              const packing = open && cutPacking(item) !== null ? null : linePacking(item);
              // Under the item: the packing follows the name's last word and wraps with it. In its column, open or
              // closed: one line, the packing beside the name, cut before it.
              const { packingFloor } = lineCut(item);
              const itemName = item.item_name ?? '';
              const name = (
                <View style={styles.nameLine}>
                  <View style={styles.nameBlock}>
                    {packing !== null && stacked ? (
                      <Text style={[table.primary, styles.nameText]}>
                        <HighlightedText text={itemName} words={words} />
                        {' '}
                        <Text style={styles.packingText}>{packing}</Text>
                      </Text>
                    ) : (
                      <>
                        <HighlightedText style={[table.primary, styles.nameText]} text={itemName} words={words} numberOfLines={stacked ? undefined : 1} />
                        {packing !== null ? (
                          <Text
                            style={[table.primary, styles.packingText, styles.packingBeside, packingFloor !== null && [styles.packingGivesWay, { minWidth: packingFloor }]]}
                            numberOfLines={1}
                          >
                            {packing}
                          </Text>
                        ) : null}
                      </>
                    )}
                  </View>
                  {reservesChevron ? (
                    <View style={[styles.firstLineIcon, styles.chevronPlace, { height: nameLineHeight }]}>
                      {sub ? <Icon name={open ? 'chevron-up' : 'chevron-down'} size={iconSize.sm} color={t.icon.secondary} /> : null}
                    </View>
                  ) : null}
                </View>
              );
              return (
                <>
                  {sub ? (
                    <Pressable
                      onPress={() => toggleLine(row.id)}
                      // The row says its mark and rack in its own label; a screen reader opens and closes the line from the row's actions.
                      hitSlop={{ top: space.sm, bottom: open ? Math.max(0, touchTarget - (table.primary.lineHeight ?? 0) - space.sm) : space.sm }}
                      style={open ? styles.openLineTarget : styles.itemTarget}
                      accessibilityRole="button"
                      accessibilityLabel={translate(open ? 'common.showLess' : 'common.showMore')}
                      accessibilityState={{ expanded: open }}
                      testID={`dispatch-line-toggle-${row.id}`}
                    >
                      {name}
                    </Pressable>
                  ) : (
                    name
                  )}
                  {weight ? <Text style={table.secondary}>{nb(weight)}</Text> : null}
                  {stacked ? <GrnLineCell plain={[table.secondary, styles.stackedGrn]} item={item} words={words} tight={open} onViewGRN={onViewGRN} /> : null}
                  {qtyUnder ? <Text style={table.number} numberOfLines={1}>{formatNumber(item.disp_qty)}</Text> : null}
                </>
              );
            },
          }),
          ...(stacked
            ? []
            : [
                lineHelper.display({
                  id: 'kgEach',
                  header: translate('lists.card.colKgEach'),
                  meta: { width: kgWidth, numeric: true, headerIcon: 'weight-kilogram' },
                  cell: ({ row }) => <Text style={table.number} numberOfLines={1}>{kgText(row.original)}</Text>,
                }),
              ]),
          lineHelper.display({
            id: 'qty',
            // The packing word of these lines, as the GRN card's column ("Bags", "Boxes", or the mixed word).
            header: packNounCapital(sharedPackaging(items.map((item) => item.packaging))),
            // Under the item the quantity has no column of its own, only its heading over the end of the row.
            meta: { width: qtyUnder ? 'auto' : qtyWidth + space.xs, numeric: true, headerOnly: qtyUnder, headerIcon: 'truck-fast-outline' },
            cell: ({ row }) => <Text style={table.number} numberOfLines={1}>{formatNumber(row.original.disp_qty)}</Text>,
          }),
        ]),
      [stacked, qtyUnder, kgWidth, grnWidth, prefixWidth, dashWidth, receivedWidth, qtyWidth, table, styles, t, words, onViewGRN, canOpen, lineCut, cutPacking, items, isLineOpen, toggleLine, nameLineHeight, reservesChevron]
    );
    const grid = useAppTable({ data: items, columns, getRowId: (item, index) => `${rowKey}-item-${item.grn_item_id ?? item.gr_no ?? 'line'}-${index}` });
    // The details start at the Item column's left edge: after the row's padding, and the GRN column and its gap when that column is drawn.
    const subIndent = space.sm + (stacked ? 0 : grnWidth + space.sm);

    return (
      <DataTable
        table={grid}
        variant="nested"
        rowStyle={styles.lineCompact}
        rowLabel={(row) => lineLabel(row.original, ownerOf(row.original))}
        rowActions={(row) => {
          const actions: { name: string; label: string }[] = [];
          if (row.original.grn_id && row.original.can_open_grn !== false && onViewGRN) {
            actions.push({ name: 'openGrn', label: translate('dispatch.details.table.openGrnAction', { number: formatIdentifier(row.original.gr_no ?? '') }) });
          }
          if (hasSubSection(row.original)) {
            actions.push({ name: 'toggleLine', label: translate(isLineOpen(row.original, row.id) ? 'common.showLess' : 'common.showMore') });
          }
          return actions.length > 0 ? actions : undefined;
        }}
        onRowAction={(row, actionName) => {
          if (actionName === 'openGrn' && row.original.grn_id && row.original.can_open_grn !== false) onViewGRN?.(row.original.grn_id);
          if (actionName === 'toggleLine' && hasSubSection(row.original)) toggleLine(row.id);
        }}
        footedRowStyle={styles.openLine}
        rowFooter={(row) => {
          const item = row.original;
          if (!isLineOpen(item, row.id)) return null;
          return (
            // Not a control: touches pass through to the hit slop of the row above.
            <View style={[styles.subSection, { paddingLeft: subIndent }]} pointerEvents="none" testID={`dispatch-line-sub-${row.id}`}>
              {lineDetails(item, cutPacking(item)).map(detail => (
                <DetailPair
                  key={detail.id}
                  icon={detail.icon}
                  text={detail.text}
                  // A search does not look at the packing.
                  words={detail.id === 'packing' ? undefined : words}
                  testID={`dispatch-line-${detail.id}-${row.id}`}
                />
              ))}
            </View>
          );
        }}
        rowTestID={(row) => row.id}
        testID={testID}
      />
    );
  }
);

DispatchLinesTable.displayName = 'DispatchLinesTable';

// ============================================================================
// COMPONENT
// ============================================================================

const DispatchItemContent: React.FC<MemoizedDispatchItemProps> = ({
  dispatch,
  onPress,
  onPrint,
  canPrint = false,
  expanded = false,
  onToggle,
  words = NO_WORDS,
  onViewGRN,
  showDate = true,
  openLines,
  onToggleLine,
}) => {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const reduceMotion = useReducedMotion();
  const isExpanded = expanded;
  const dispatchId = dispatch.dispatch_id || dispatch.id;
  const statusConfig = getDispatchStatus(dispatch);

  const stackedPill = useWindowDimensions().fontScale >= STACK_FONT_SCALE;

  // Calculate totals (using snake_case properties).
  const totalQty = dispatch.total_qty ?? 0;
  // A total of 0 or none is counted from the lines.
  const totalItems = Number(dispatch.total_items) || (dispatch.items?.length ?? 0);
  const lines = dispatch.items ?? [];
  const hasItems = lines.length > 0;
  const itemsLabel = formatCount(totalItems, 'item');
  const bagsLabel = formatPackages(totalQty, sharedPackaging((dispatch.items ?? []).map((item) => item.packaging)));
  const dateLabel = formatCardDate(dispatch.disp_date);
  // Total kg of the card: each line's bags times the weight of one bag (unrounded, as the GRN list); none when no line has a weight.
  const totalWeight = lines.reduce((sum, item) => sum + item.disp_qty * (shownWeight(item.weight, item.track_weight) ?? 0), 0);
  const weightText = totalWeight > 0 ? formatWeight(Math.round(totalWeight), 0) : null;
  const matched = hiddenMatches(dispatch, words);
  // On an open card the lines show their own matches; only a name cut off that no line can show is named above them.
  const { lineCut } = useLineFit(isExpanded && words.length > 0 ? lines : [], words);
  const shownMatches = isExpanded
    ? [...new Set(lines.filter((item) => lineCut(item).unseen).map((item) => item.item_name ?? ''))].slice(0, 3)
    : matched;

  const handleToggleExpand = useCallback(() => {
    // One card opens with the shared 200 ms motion, skipped under Reduce Motion (§9).
    animateExpand(reduceMotion);
    onToggle?.(dispatchId);
  }, [reduceMotion, onToggle, dispatchId]);

  // A change of this dispatch that this phone has not sent (WH-301, Design 2.2).
  const unsentMarker = useUnsentOverlay().marker('dispatch', String(dispatchId));

  // One combined label for the row (guide §11.3): tags shown on the card are spoken here (WH-518); the status is spoken too, as its colour is not read (WH-609).
  const statusColors = getStatusColors(statusConfig.kind, t);
  // Only a dispatch that is not Complete shows its status tag (WH-609).
  const showStatusTag = statusConfig.kind !== 'positive';
  const accessibilityDescription = [
    translate('lists.dispatch.cardTitle', { number: formatIdentifier(dispatch.disp_no) }),
    dispatch.customer_name,
    itemsLabel,
    bagsLabel,
    weightText,
    dispatch.registration ? translate('lists.card.vehicle', { number: formatIdentifier(dispatch.registration) }) : null,
    formatSpokenDate(dispatch.disp_date),
    dispatch.imported ? translate('common.importedTag') : null,
    statusConfig.label,
    matched.length > 0 ? translate('lists.card.matched', { matches: matched.join(', ') }) : null,
    unsentMarker === null ? null : markerText(unsentMarker),
  ].filter(Boolean).join(', ');

  const printable = canPrint && !!onPrint;
  // Print goes to the server's printer: with no connection it is disabled and says why (WH-299, Design 2.5).
  const needsConnection = useNeedsConnection();
  const printTitle = translate('lists.dispatch.cardTitle', { number: formatIdentifier(dispatch.disp_no) });
  const printLabel = translate('lists.dispatch.printLabel', { title: printTitle });

  // The total dispatched in a pill in the status's colours, then total kg. The card's own label says both, so neither adds a stop for a screen reader.
  const pillColumn = (
    <View style={[styles.attributeStack, stackedPill && styles.attributeStackBelow]}>
      <View
        style={[styles.stockPill, stackedPill && styles.stockPillBelow, { backgroundColor: t.status[statusConfig.kind].background, borderColor: statusColors.border }]}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <Text style={[styles.stockPillText, { color: t.status[statusConfig.kind].text }]} {...singleLineText()}>
          {formatNumber(totalQty)}
        </Text>
        {/* Invisible sizing text: every pill is as wide as 9,999 needs at this font scale; a larger number widens only its own pill. */}
        <Text
          style={[styles.stockPillText, styles.stockPillSizer]}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          aria-hidden
        >
          {formatNumber(PILL_SIZING_NUMBER)}
        </Text>
      </View>
      {weightText ? (
        <Text style={styles.weightText} {...singleLineText()} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>{weightText}</Text>
      ) : null}
    </View>
  );

  const card = (
    <View style={styles.card} testID={`dispatch-card-${dispatchId}`}>
      <Pressable
        onPress={() => onPress(dispatch)}
        style={({ pressed }) => [styles.cardContent, pressed && styles.cardContentPressed]}
        accessibilityRole="button"
        accessibilityLabel={accessibilityDescription}
        accessibilityHint={translate(printable ? 'lists.dispatch.openHintActions' : 'lists.dispatch.openHint')}
        accessibilityActions={
          printable ? [{ name: 'print', label: needsConnection ? needsConnectionLabel(printLabel) : printLabel }] : undefined
        }
        onAccessibilityAction={printable ? () => { if (!needsConnection) onPrint?.(dispatch); } : undefined}
      >
        <View style={styles.objectCellRow}>
          {/* Object icon (left) */}
          <View style={[styles.iconContainer, { backgroundColor: statusColors.light, borderColor: statusColors.border }]} accessible={false} importantForAccessibility="no-hide-descendants">
            <Icon name={statusConfig.icon} size={iconSize.lg} color={statusColors.main} />
          </View>

          {/* Main content */}
          <View style={styles.mainContent}>
            <HighlightedText style={styles.titleText} numberOfLines={2} text={translate('lists.dispatch.cardTitle', { number: formatIdentifier(dispatch.disp_no) })} words={words} />
            <HighlightedText style={styles.subtitleText} numberOfLines={2} text={dispatch.customer_name ?? ''} words={words} />

            {/* Footnote: date (when not under a day heading) and vehicle; the item count is the badge in the toggle */}
            {showDate || dispatch.registration ? (
              <View style={styles.footerRow}>
                {showDate ? (
                  <View style={styles.footerItem}>
                    <Icon name="calendar-outline" size={iconSize.sm} color={t.icon.secondary} />
                    <Text style={styles.footerText} {...singleLineText()}>{dateLabel}</Text>
                  </View>
                ) : null}
                {showDate && dispatch.registration ? <View style={styles.footerDot} /> : null}
                {dispatch.registration ? (
                  <View style={styles.footerItem}>
                    <Icon name="truck-outline" size={iconSize.sm} color={t.icon.secondary} />
                    <HighlightedText style={styles.footerText} text={dispatch.registration} words={words} />
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Why this dispatch matched, when the match is inside the collapsed items or in a name its open line cuts off */}
            {shownMatches.length > 0 ? (
              <HighlightedText style={styles.matchedText} numberOfLines={2} text={shownMatches.join(' · ')} words={words} />
            ) : null}
            {/* The card's own label says every tag, so the tags add no stops for a screen reader. */}
            {dispatch.imported || showStatusTag ? (
              <View style={styles.attributeTags} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                {dispatch.imported ? <ImportedTag /> : null}
                {showStatusTag ? (
                  <StatusTag status={statusConfig.kind} icon={statusConfig.icon} label={statusConfig.label} />
                ) : null}
              </View>
            ) : null}
            {stackedPill ? pillColumn : null}
          </View>

          {/* Right of the main text; from large text it is the end of the main text instead */}
          {stackedPill ? null : pillColumn}
        </View>
      </Pressable>

      {/* Expanded Items Table - SAP Fiori Data Table */}
      {isExpanded && hasItems && (
        // No `entering` animation here: `animateExpand` already fades the section in, and a second opacity animation
        // on a recycled list cell left the first expand blank (device re-test 2026-11-01).
        <View style={styles.expandedSection}>
          <DispatchLinesTable items={lines} words={words} rowKey={String(dispatchId)} testID={`dispatch-lines-${dispatchId}`} onViewGRN={onViewGRN} customerId={dispatch.customer_id} openLines={openLines} onToggleLine={onToggleLine} />
        </View>
      )}

      <UnsentFootnote saidByRow marker={unsentMarker} testID={`dispatch-row-unsent-${dispatchId}`} />

      {/* Expand/Collapse Button */}
      {hasItems && (
        <Pressable
          onPress={handleToggleExpand}
          testID={`dispatch-card-toggle-${dispatchId}`}
          style={({ pressed }) => [styles.expandButton, pressed && styles.expandButtonPressed]}
          accessibilityRole="button"
          accessibilityLabel={isExpanded ? translate('lists.dispatch.hideDetailsOf', { number: formatIdentifier(dispatch.disp_no) }) : translate('lists.dispatch.showDetailsOf', { items: itemsLabel })}
          accessibilityState={{ expanded: isExpanded }}
        >
          <Text style={styles.expandButtonText}>
            {isExpanded ? translate('lists.order.hideItems') : translate('lists.order.showItems')}
          </Text>
          <View style={styles.expandTrailingGroup}>
            <View
              style={styles.itemCountBadge}
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
            >
              <Text style={styles.itemCountBadgeText} maxFontSizeMultiplier={1.6}>
                {localizeDigits(String(totalItems))}
              </Text>
            </View>
            <Icon
              name={isExpanded ? 'chevron-up' : 'chevron-down'}
              size={iconSize.md}
              color={t.brand.tint}
            />
          </View>
        </Pressable>
      )}
    </View>
  );

  if (!printable) return card;
  return (
    // One swipe state per dispatch: FlashList reuses this cell for another dispatch, which must not appear already swiped open.
    <PrintSwipe key={String(dispatchId)} onPrint={() => onPrint?.(dispatch)} label={printLabel} cardMargin={space.sm} needsConnection={needsConnection}>
      {card}
    </PrintSwipe>
  );
};

// Custom comparison function for React.memo
const areEqual = (
  prevProps: MemoizedDispatchItemProps,
  nextProps: MemoizedDispatchItemProps
): boolean => {
  // Compare dispatch by ID and key fields that affect rendering
  const prevDispatch = prevProps.dispatch;
  const nextDispatch = nextProps.dispatch;

  return (
    prevDispatch.dispatch_id === nextDispatch.dispatch_id &&
    prevDispatch.disp_no === nextDispatch.disp_no &&
    prevDispatch.customer_name === nextDispatch.customer_name &&
    prevDispatch.total_qty === nextDispatch.total_qty &&
    prevDispatch.total_items === nextDispatch.total_items &&
    prevDispatch.registration === nextDispatch.registration &&
    prevDispatch.disp_date === nextDispatch.disp_date &&
    prevDispatch.imported === nextDispatch.imported &&
    // The lines are drawn when the card is expanded. A refetch gives a new
    // array, so an edit that keeps every total above is still drawn again.
    prevDispatch.items === nextDispatch.items &&
    // Compare callback references
    prevProps.onPress === nextProps.onPress &&
    prevProps.canPrint === nextProps.canPrint &&
    prevProps.onPrint === nextProps.onPrint &&

    // Open or closed, and who is told when it is toggled
    prevProps.expanded === nextProps.expanded &&
    prevProps.onToggle === nextProps.onToggle &&
    prevProps.words === nextProps.words &&
    prevProps.onViewGRN === nextProps.onViewGRN &&
    prevProps.showDate === nextProps.showDate &&
    // The open lines matter only while the card shows its lines, so one line opening does not draw every card again.
    (!nextProps.expanded || (prevProps.openLines === nextProps.openLines && prevProps.onToggleLine === nextProps.onToggleLine))
  );
};

/**
 * Memoized Dispatch Item Component
 *
 * Uses React.memo with custom comparison to prevent unnecessary re-renders.
 * Only re-renders when dispatch data or callbacks actually change.
 */
export const MemoizedDispatchItem = React.memo(DispatchItemContent, areEqual);

MemoizedDispatchItem.displayName = 'MemoizedDispatchItem';

export default MemoizedDispatchItem;
