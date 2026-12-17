/**
 * SheetGrid - the pieces the GRN Items and the dispatch Items tabs share (WH-611 spreadsheet, WH-621 rework 1)
 *
 * A pinned first column and sideways-scrolling columns of measured widths, wrapping bottom-aligned headings that sort,
 * and the arrow in the Total row that nudges sideways. The tabs keep their own columns, cells and totals; this holds the
 * measures, the styles and the two small components (SortHeading, SwipeArrow) so both tabs look and behave the same.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { LayoutChangeEvent, StyleProp, TextStyle } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import Animated, { cancelAnimation, Easing, useAnimatedReaction, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming, type SharedValue } from 'react-native-reanimated';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, space, touchTarget } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { t as tr } from '@/i18n';
import { TABLE_OUTLINE } from '@/components/common/DetailTable';
import type { TableScroll } from '@/features/invoice/components/items/SidewaysViewport';

/** The gap between columns of this table, and after the pinned divider (Rework 12); not the invoice table's COL_GAP. */
export const GRID_GAP = space.md;
/** The pinned Item column's greatest share of the table's width. */
export const PINNED_SHARE = 0.4;
/** The sort arrow next to a heading, with its gap. */
export const SORT_ROOM = iconSize.xs + space.xxs;
/** The pinned column's right padding and the divider on its right. */
export const PINNED_EDGE = space.sm + TABLE_OUTLINE;
export const DASH = '\u2013';

/** What a measuring text is: a value, a bold total, or a heading word (bold). */
export type SizerKind = 'value' | 'strong' | 'head';
export interface SizerText { kind: SizerKind; text: string }

/** The first line of every cell of a row: as tall as the pill at the current text size (WH-611 rework 9). */
export const sheetLineHeight = (lineHeight: number, scale: number): number => Math.ceil(lineHeight * scale) + 2 * space.xxs + 2;

export const sizerKey = (id: string, c: SizerText): string => `${id}|${c.kind}|${c.text}`;

/** Real widths of the invisible measuring texts, by key, in whole dp (Rework 15). */
export function useSizes(): { sizes: Record<string, number>; onSize: (key: string, width: number) => void } {
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const onSize = useCallback((key: string, width: number) => {
    const whole = Math.ceil(width);
    setSizes((prev) => (prev[key] === whole ? prev : { ...prev, [key]: whole }));
  }, []);
  return { sizes, onSize };
}

/** The measured width of a column, or null until every one of its texts has been measured (then the estimate stands). */
export function measuredWidth(id: string, texts: readonly SizerText[], sizes: Record<string, number>, side: number, room: number): number | null {
  const got = texts.map((c) => sizes[sizerKey(id, c)]);
  if (got.length === 0 || got.some((w) => w === undefined)) return null;
  const widest = (kinds: readonly SizerKind[]) => Math.max(0, ...texts.map((c, i) => (kinds.includes(c.kind) ? got[i] ?? 0 : 0)));
  return Math.max(side + widest(['value', 'strong']), widest(['head']) + room);
}

export interface SizerEntry { key: string; text: string; style: StyleProp<TextStyle> }

/** The invisible measuring texts: no height, no opacity, clipped, out of the flow; each text keeps its natural width. */
export function SizerHost({ entries, onSize }: { entries: readonly SizerEntry[]; onSize: (key: string, width: number) => void }) {
  const sheet = useThemedStyles(makeSheetStyles);
  return (
    <View style={sheet.sizerHost} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden aria-hidden>
      {entries.map((e) => (
        <View key={e.key} style={sheet.sizerBox} onLayout={(ev: LayoutChangeEvent) => onSize(e.key, ev.nativeEvent.layout.width)}>
          <Text style={[e.style, sheet.sizerText]} numberOfLines={1}>{e.text}</Text>
        </View>
      ))}
    </View>
  );
}

/** The spreadsheet's own styles: rows, pinned cell, heading line, sort targets, measuring texts. */
export const makeSheetStyles = (t: ThemeTokens) => ({
  // One first line for every cell of a row: a box as tall as the pill, its content centred (Rework 9); minHeight is set from lineH.
  lineBox: { flex: 1, minWidth: 0, justifyContent: 'center' as const },
  lineCell: { justifyContent: 'center' as const },
  // Holds the invisible measuring texts: no height, no opacity, clipped, out of the flow; each text keeps its natural width.
  sizerHost: { position: 'absolute' as const, top: 0, left: 0, height: 0, opacity: 0, overflow: 'hidden' as const },
  sizerBox: { flexDirection: 'row' as const, alignSelf: 'flex-start' as const, flexShrink: 0 },
  sizerText: { flexShrink: 0 },
  // A row of the spreadsheet: the pinned Item cell, then the sideways viewport to the card's edge.
  row: {
    flexDirection: 'row' as const,
    alignItems: 'stretch' as const,
    minHeight: touchTarget,
    paddingLeft: space.md,
    backgroundColor: t.surface.card,
    borderBottomWidth: 1,
    borderBottomColor: t.table.divider,
  },
  rowPressed: { backgroundColor: t.surface.cardPressed },
  totalRow: {
    flexDirection: 'row' as const,
    alignItems: 'stretch' as const,
    minHeight: touchTarget,
    paddingLeft: space.md,
    backgroundColor: t.surface.card,
    borderTopWidth: 1,
    borderTopColor: t.table.separator,
  },
  pinned: { paddingVertical: space.sm },
  cell: { paddingVertical: space.sm, alignItems: 'flex-start' as const },
  stretch: { alignSelf: 'stretch' as const },
  receivedLine: { marginTop: space.xxs },
  itemLine: { flexDirection: 'row' as const, alignItems: 'flex-start' as const },
  itemName: { flex: 1, minWidth: 0 },
  rightText: { textAlign: 'right' as const },
  receivedFigure: { flexShrink: 0, textAlign: 'right' as const },
  receivedBox: { flexShrink: 0, justifyContent: 'center' as const, marginLeft: space.sm },
  headLine: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, gap: space.sm },
  grow: { flex: 1, minWidth: 0 },
  sortable: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.xxs, minHeight: touchTarget, marginVertical: -space.sm },
  headWrap: { flexShrink: 1 },
  // Sideways headings sit on the heading row's lower line, the arrow level with the block's bottom line (Rework 14 ruling), the 44 dp target filling the cell.
  sortableBottom: { alignSelf: 'stretch' as const, alignItems: 'flex-end' as const, minHeight: touchTarget, marginVertical: 0 },
  sortableNumeric: { justifyContent: 'flex-end' as const },
});

export type SortedState = false | 'asc' | 'desc';

/** The spoken state of a heading: "Sorted ascending" and so on. */
export const sortStateLabel = (sorted: SortedState): string =>
  sorted === 'asc' ? tr('common.table.sortedAsc') : sorted === 'desc' ? tr('common.table.sortedDesc') : tr('common.table.notSorted');

interface SortHeadingProps {
  /** The heading text, already drawn (the caller sets its style and lines). */
  children: React.ReactNode;
  /** The heading's name for the spoken label. */
  name: string;
  sorted: SortedState;
  onToggle: () => void;
  testID: string;
  /** Figures sit on the right. */
  right?: boolean;
  /** The pinned Item heading fills its cell. */
  stretch?: boolean;
  /** A sideways column's heading sits on the heading row's lower line. */
  bottom?: boolean;
}

/** A heading that sorts: a 44 dp button with the sort arrow (TalkBack says the column and its state). */
export function SortHeading({ children, name, sorted, onToggle, testID, right, stretch, bottom }: SortHeadingProps) {
  const t = useTokens();
  const sheet = useThemedStyles(makeSheetStyles);
  return (
    <Pressable
      style={[sheet.sortable, right && sheet.sortableNumeric, stretch && sheet.stretch, bottom && sheet.sortableBottom]}
      onPress={onToggle}
      accessibilityRole="button"
      accessibilityLabel={tr('common.table.sortBy', { column: name, state: sortStateLabel(sorted) })}
      testID={testID}
    >
      {children}
      <Icon name={sorted === 'asc' ? 'arrow-up' : sorted === 'desc' ? 'arrow-down' : 'swap-vertical'} size={iconSize.xs} color={sorted ? t.brand.tint : t.icon.secondary} />
    </Pressable>
  );
}

/** The heading's arrow: three nudges of 700 ms with 300 ms between, the first 400 ms after the table appears (Rework 17). */
const NUDGE_MS = 700;
const NUDGE_PAUSE_MS = 300;
const NUDGE_START_MS = 400;
const NUDGE_COUNT = 3;
const ARROW_FADE_MS = 150;

const arrowStyles = StyleSheet.create({
  box: { position: 'absolute', top: 0, bottom: 0, right: 0, justifyContent: 'center', paddingRight: space.sm },
});

function startNudging(nudge: SharedValue<number>): void {
  const ease = Easing.inOut(Easing.ease);
  nudge.value = withDelay(
    NUDGE_START_MS,
    withRepeat(
      withSequence(withTiming(space.sm, { duration: NUDGE_MS, easing: ease }), withTiming(0, { duration: NUDGE_MS, easing: ease }), withTiming(0, { duration: NUDGE_PAUSE_MS })),
      NUDGE_COUNT
    )
  );
}

function stopNudging(nudge: SharedValue<number>): void {
  'worklet';
  cancelAnimation(nudge);
  nudge.value = 0;
}

interface SwipeArrowProps { scroll: TableScroll; content: number; /** Where the first scrolling column's total ends, in the scrolling columns; the arrow hides while that figure would sit under it. */ firstEnd: number }

/** A decorative chevron at the right of the Total row: nudges right, stops at the first pan, fades out at the right end. */
export function SwipeArrow({ scroll, content, firstEnd }: SwipeArrowProps) {
  const t = useTokens();
  const reduceMotion = useReducedMotion();
  const nudge = useSharedValue(0);
  const atEnd = useSharedValue(false);
  const stopped = useSharedValue(false);
  const { offset, viewport } = scroll;
  useEffect(() => {
    if (reduceMotion) return;
    startNudging(nudge);
    return () => cancelAnimation(nudge);
  }, [reduceMotion, nudge]);
  // The first sideways move (a pan) ends the nudging for good; the arrow stays where it rests.
  useAnimatedReaction(
    () => offset.value,
    (now, before) => {
      if (before !== null && now !== before && !stopped.value) {
        stopped.value = true;
        stopNudging(nudge);
      }
    }
  );
  useAnimatedReaction(
    () => viewport.value > 0 && offset.value >= content - viewport.value - 1,
    (end) => {
      atEnd.value = end;
    }
  );
  const style = useAnimatedStyle(() => ({
    opacity: withTiming(atEnd.value || viewport.value <= 0 || firstEnd - offset.value > viewport.value - space.sm - iconSize.md ? 0 : 1, { duration: ARROW_FADE_MS }),
    transform: [{ translateX: nudge.value }],
  }));
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={arrowStyles.box}>
      <Animated.View style={style}>
        <Icon name="chevron-right" size={iconSize.md} color={t.brand.tint} />
      </Animated.View>
    </View>
  );
}
