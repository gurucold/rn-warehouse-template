/**
 * Choose goods (WH-444, product/design/dispatch-entry.md 2.4): one full-screen sheet that replaces the GRN, Item and
 * Lot pickers of the Dispatch form.
 *
 * The list is the dispatch customer's GRNs with stock, each a closed header row ("GRN A0298 · 16/11/26", what it holds and
 * how much is left). A tap on a header opens it to its lots; a tap on a lot chooses GRN, item and lot together. The search
 * field sits above a small pad (digits and the GRN prefixes narrow by GRN number; "abc" brings the phone's keyboard to
 * type an item or a mark, which shows only the matching lots under their headers, all open, the match in bold).
 *
 * From 3 typed digits of a GRN number, other customers' matching GRNs follow under "Other customers", each with its
 * owner's name (WH-537). Everything about a GRN is kept and read by its id, because two GRNs can hold the same number.
 */
import React, { useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  KeyboardAvoidingView,
  Keyboard,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type TextStyle,
  type ViewProps,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useReducedMotion } from 'react-native-reanimated';
import { useRouter, type Href } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { TextInputRef } from '@/types/nativeRefs';
import { SheetSearchField } from '@/components/common/SheetSearchField';
import { crowded, lastColumnAlone, makeTableStyles, numberColumnWidth, useTableLayout } from '@/components/common/DetailTable';
import { DataTable } from '@/components/table/DataTable';
import { createAppColumnHelper, useAppTable } from '@/components/table/appTable';
import { useWindowInsets } from '@/hooks/useBelowCopyBar';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { fontWeight, iconSize, layout, motion, radius, singleLineText, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import {
  getCustomerGRNsWithStock,
  getGRNDetailById,
  getGRNPrefixesWithStock,
  searchGRNNumbers,
  searchOtherCustomersGRNs,
  type GRNPrefixWithStock,
} from '../services/grnDetailService';
import { SectionHeader } from '@/components/ui/SectionHeader';
import type { GRNAutocompleteItem, GRNDetailHeader, GRNDetailItem } from '@/types/dispatch.types';
import { formatDate, formatNumber, formatSpokenDate, formatWeightEach, formatWeightPlain, shownWeight } from '@/utils/formatters';
import { formatPackages } from '@/utils/packagingWord';
import { getLanguage } from '@/i18n/language';
import {
  giveUp,
  isSettled,
  measureEpoch,
  measureKey,
  measuredWidth,
  rackSplits,
  storeWidth,
  wordsOf,
  type MeasureJob,
  type MeasureStyle,
} from './textMeasure';
import { formatIdentifier, t as tr } from '@/i18n';

/** How many of the customer's GRNs are listed before anything is typed. */
const LISTED_GRNS = 50;
/** GRNs whose lots are read at the same time. */
const READ_AT_ONCE = 4;
const DIGITS_FIRST = ['1', '2', '3', '4', '5'];
const DIGITS_SECOND = ['6', '7', '8', '9', '0'];

/** How many GRN letter keys the pad shows. */
const PAD_LETTERS = 3;

const SHADOW_STOPS = [1, 0.5, 0.15, 0] as const;
const DARK_SHADOW_STOPS = [0.88, 0.55, 0.22, 0] as const;

/** Appends an opacity (0..1) as two hex digits to a #RRGGBB theme token colour (e.g. `t.shadow[4].shadowColor`). */
const hexWithAlpha = (hex: string, opacity: number): string => {
  const byte = Math.round(Math.max(0, Math.min(1, opacity)) * 255);
  return `${hex}${byte.toString(16).padStart(2, '0')}`;
};

/**
 * The GRN letters the pad shows (WH-580), at most three, in the order picked: (1) the series holding the most stock by
 * quantity, (2) the series with the most GRNs with stock, (3) the next by quantity; a series already picked is skipped.
 * A tie goes to the other measure, then alphabetical. Only series with stock count. The figures may arrive as numbers,
 * numeric strings or not at all (counted as 0); an older server sends no quantity, so then the GRN count decides.
 */
export function padLetters(list: GRNPrefixWithStock[]): GRNPrefixWithStock[] {
  const num = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const counted = list
    .map((item) => ({ prefix: item.prefix, grnCount: num(item.grnCount), stockQuantity: num(item.stockQuantity) }))
    .filter((item) => item.grnCount > 0 || item.stockQuantity > 0);
  const byQuantity = [...counted].sort(
    (a, b) => b.stockQuantity - a.stockQuantity || b.grnCount - a.grnCount || a.prefix.localeCompare(b.prefix),
  );
  const byCount = [...counted].sort(
    (a, b) => b.grnCount - a.grnCount || b.stockQuantity - a.stockQuantity || a.prefix.localeCompare(b.prefix),
  );
  const picked: GRNPrefixWithStock[] = [];
  const take = (from: GRNPrefixWithStock[]): void => {
    const next = from.find((item) => !picked.some((p) => p.prefix === item.prefix));
    if (next && picked.length < PAD_LETTERS) picked.push(next);
  };
  take(byQuantity);
  take(byCount);
  take(byQuantity);
  return picked;
}

/**
 * List windowing (WH-466). A closed GRN card is about 70dp, so a phone screen shows about 10 rows: the first draw covers
 * that plus a few more. Mounting a GRN row (it holds a swipe gesture) is the heavy step; FlatList's default is 10 rows per
 * batch, which blocks the JS thread for one long frame, so rows are mounted 5 at a time. `windowSize` stays at its default
 * of 21 (ten screens ahead and behind), so rows are mounted ahead of the drag and stay mounted when scrolling back up.
 */
const INITIAL_ROWS = 12;
const ROWS_PER_BATCH = 5;

/** The box an edge arrow fills; also the rail's width (WH-465). The bar's centre line and the arrows' are both the middle of it. */
const EDGE_ARROW_BOX = 20;
/** A tap on an edge arrow moves the list by this share of its visible height (WH-465 rework). */
const EDGE_PAGE_SHARE = 0.8;
/** The scroll rail's width at the list's right edge (WH-465 second rework). */
const EDGE_RAIL = EDGE_ARROW_BOX;
/** An arrow's tap area is this wide: the rail and the rest reaching left over the card's edge. */
const EDGE_TAP_WIDTH = 36;
/** The position bar's width, and the shortest its thumb gets (WH-465 second rework). */
const EDGE_BAR = 4;
const EDGE_THUMB_MIN = 24;
/** The bar's width while a finger holds it (WH-465): it grows from `EDGE_BAR` for a grip, around the same centre line. */
const EDGE_BAR_HELD = 12;
/** An arrow box's gap from the list's top or bottom edge, and the bar's gap from it. */
const EDGE_ARROW_INSET = space.sm;
const EDGE_BAR_INSET = EDGE_ARROW_INSET + EDGE_ARROW_BOX + space.xs;
/** The list's padding around its rows (WH-465): the right side leaves room for the rail in every state; the arrows count from the rows, not the top and bottom padding. */
const listPadding = (dark: boolean) => ({
  top: dark ? space.sm : space.xs,
  bottom: dark ? space.lg : space.md,
  right: EDGE_RAIL + space.xs,
});
/** An arrow that cannot move the list any further this way (WH-465 second rework). */
const EDGE_INERT_OPACITY = 0.3;
/** The list must reach this far past the visible area before an arrow is active (WH-465). */
const EDGE_THRESHOLD = space.sm;

/**
 * A small round arrow in the rail at the list's right edge. A tap scrolls the list a page that way; at the list's end it
 * is faint and does nothing. Never read out (the screen reader has its own scroll gestures). Its tap area is the rail's
 * width by `touchTarget` high, with `space.sm` more to the left.
 */
function EdgeArrow({ edge, enabled, onPress }: { edge: 'top' | 'bottom'; enabled: boolean; onPress: (direction: 1 | -1) => void }) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  return (
    <Pressable
      style={[styles.edgeHitPress, edge === 'top' ? styles.edgeHitTop : styles.edgeHitBottom, !enabled && styles.edgeInert]}
      disabled={!enabled}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPress={() => onPress(edge === 'top' ? -1 : 1)}
    >
      {({ pressed }) => (
        <View style={styles.edgeArrowBox}>
          <Icon name={edge === 'top' ? 'arrow-up' : 'arrow-down'} size={iconSize.md} color={pressed ? t.text.primary : t.icon.secondary} />
        </View>
      )}
    </Pressable>
  );
}

/** Set by the list's scroll handlers (WH-466). */
interface EdgeArrowsHandle {
  update: (offset: number, viewport: number, content: number, padTop: number, padBottom: number) => void;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/**
 * The scroll rail (WH-465): up arrow, position bar with its thumb, down arrow. It keeps its own state (WH-466), so a
 * scroll event redraws only this small view, not the whole sheet with every mounted GRN row; the thumb's place is an
 * Animated.Value and moves without any re-render.
 */
function EdgeArrows({
  ref,
  showEdges,
  onPress,
  onHold,
  onDragTo,
}: {
  ref: React.Ref<EdgeArrowsHandle>;
  showEdges: boolean;
  onPress: (direction: 1 | -1) => void;
  /** A finger took hold of the bar. */
  onHold: () => void;
  /** The list's offset the held bar asks for (no animation). */
  onDragTo: (offset: number) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const reduceMotion = useReducedMotion();
  const [overflows, setOverflows] = useState(false);
  const [canUp, setCanUp] = useState(false);
  const [canDown, setCanDown] = useState(false);
  const [thumbLength, setThumbLength] = useState(EDGE_THUMB_MIN);
  const [held, setHeld] = useState(false);
  const [thumbY] = useState(() => new Animated.Value(0));
  const [grow] = useState(() => new Animated.Value(0));
  // Plain mutable state read by the gesture's handlers (not refs, so the responder can be created once).
  const [live] = useState(() => {
    const state = {
      held: false,
      startY: 0,
      metrics: { offset: 0, viewport: 0, content: 0, length: EDGE_THUMB_MIN },
      onHold,
      onDragTo,
      reduceMotion,
    };
    return { state, set: (patch: Partial<typeof state>) => Object.assign(state, patch) };
  });
  useEffect(() => {
    live.set({ onHold, onDragTo, reduceMotion });
  }, [live, onHold, onDragTo, reduceMotion]);

  const place = useCallback(() => {
    const m = live.state.metrics;
    const track = Math.max(0, m.viewport - 2 * EDGE_BAR_INSET);
    const scrollable = m.content - m.viewport;
    const share = scrollable > 0 ? clamp(m.offset / scrollable, 0, 1) : 0;
    thumbY.setValue((track - m.length) * share);
  }, [live, thumbY]);

  useImperativeHandle(
    ref,
    () => ({
      update: (offset, viewport, content, padTop, padBottom) => {
        const above = offset - padTop;
        const below = content - viewport - offset - padBottom;
        setOverflows(content - padTop - padBottom > viewport);
        setCanUp(above > EDGE_THRESHOLD);
        setCanDown(below > EDGE_THRESHOLD);
        const track = Math.max(0, viewport - 2 * EDGE_BAR_INSET);
        const length = content > 0 ? Math.min(track, Math.max(EDGE_THUMB_MIN, (track * viewport) / content)) : EDGE_THUMB_MIN;
        live.set({ metrics: { offset, viewport, content, length: Math.round(length) } });
        setThumbLength(Math.round(length));
        // While held the thumb follows the finger, not the list.
        if (!live.state.held) place();
      },
    }),
    [live, place]
  );

  const setGrown = useCallback(
    (on: boolean) => {
      live.set({ held: on });
      setHeld(on);
      Animated.timing(grow, {
        toValue: on ? 1 : 0,
        duration: live.state.reduceMotion ? 0 : motion.fast,
        useNativeDriver: false,
      }).start();
    },
    [live, grow]
  );

  // The touch area runs between the two arrows' tap areas (each `touchTarget` high); the track starts `EDGE_BAR_INSET` down.
  const pan = useState(() => {
    const dragTo = (areaY: number) => {
      const m = live.state.metrics;
      const track = Math.max(0, m.viewport - 2 * EDGE_BAR_INSET);
      const length = Math.min(track, Math.max(m.length, touchTarget));
      const range = track - length;
      const trackY = areaY + (touchTarget - EDGE_BAR_INSET);
      const top = clamp(trackY - length / 2, 0, Math.max(0, range));
      thumbY.setValue(top);
      live.state.onDragTo((range > 0 ? top / range : 0) * Math.max(0, m.content - m.viewport));
    };
    const end = () => {
      setGrown(false);
      place();
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        live.state.onHold();
        setGrown(true);
        live.set({ startY: e.nativeEvent.locationY });
        dragTo(live.state.startY);
      },
      onPanResponderMove: (_e, g) => dragTo(live.state.startY + g.dy),
      onPanResponderRelease: end,
      onPanResponderTerminate: end,
    });
  })[0];

  if (!showEdges || !overflows) return null;
  const barWidth = grow.interpolate({ inputRange: [0, 1], outputRange: [EDGE_BAR, EDGE_BAR_HELD] });
  const barRight = grow.interpolate({
    inputRange: [0, 1],
    outputRange: [(EDGE_RAIL - EDGE_BAR) / 2, (EDGE_RAIL - EDGE_BAR_HELD) / 2],
  });
  const thumbColor = grow.interpolate({ inputRange: [0, 1], outputRange: [t.icon.secondary, t.brand.tint] });
  return (
    <View style={styles.edgeRail} pointerEvents="box-none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View style={[styles.edgeTrack, { width: barWidth, right: barRight }]} pointerEvents="none">
        <Animated.View
          style={[
            styles.edgeThumb,
            { height: held ? Math.max(thumbLength, touchTarget) : thumbLength, backgroundColor: thumbColor, transform: [{ translateY: thumbY }] },
          ]}
        />
      </Animated.View>
      <View style={styles.edgeGrip} {...pan.panHandlers} />
      <EdgeArrow edge="top" enabled={canUp} onPress={onPress} />
      <EdgeArrow edge="bottom" enabled={canDown} onPress={onPress} />
    </View>
  );
}

/**
 * "View GRN" under an open card's last lot, inside the card (WH-467): one secondary button at the right, the look of
 * step 2's open row (brand-tint text with the `package-down` icon).
 */
function ViewGrnRow({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  return (
    <View style={styles.viewGrnRow}>
      <Pressable
        style={({ pressed }) => [styles.viewGrnButton, pressed && styles.viewGrnButtonPressed]}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        <Icon name="package-down" size={iconSize.sm} color={t.brand.tint} />
        <Text style={styles.viewGrnText}>{tr('dispatch.grnSheet.viewGrn')}</Text>
      </Pressable>
    </View>
  );
}

interface MemoRowProps {
  item: Row;
  /** The row's own lots read (GRN rows only): the one piece of `lotsOf` a row draws from. */
  read: GrnLots | undefined;
  addedLotIds: string[];
  currentLotId: string | undefined;
  needle: string;
  stacked: boolean;
  /** Changes when the lots tables' measuring pass has stored new text widths (WH-470). */
  measured: number;
  /** Changes with the theme and the language. */
  styles: object;
  tokens: ThemeTokens;
  onSelect: ChooseGoodsSheetProps['onSelect'];
  onClose: () => void;
  /** Draws the row; read only when one of the props above changed (a stale copy is never drawn). */
  render: (item: Row) => React.ReactElement;
}

const sameIds = (a: string[], b: string[]): boolean => a === b || (a.length === b.length && a.every((id, i) => id === b[i]));

/**
 * One list row, redrawn only when something it shows changes (WH-466): a state change elsewhere in the sheet (opening
 * another card, a lots read arriving for another GRN) no longer redraws every mounted row, and a row scrolled into view
 * is mounted once. `render` is deliberately left out of the comparison; every value it reads is a prop above or a ref.
 */
const MemoRow = React.memo(
  function MemoRow({ item, render }: MemoRowProps) {
    return render(item);
  },
  (a, b) =>
    a.item === b.item &&
    a.read === b.read &&
    sameIds(a.addedLotIds, b.addedLotIds) &&
    a.currentLotId === b.currentLotId &&
    a.needle === b.needle &&
    a.stacked === b.stacked &&
    a.measured === b.measured &&
    a.styles === b.styles &&
    a.tokens === b.tokens &&
    a.onSelect === b.onSelect &&
    a.onClose === b.onClose
);

/** A GRN of the list; `other` marks another customer's, whose `customer_name` is then shown as its owner (WH-537). */
type GrnEntry = GRNAutocompleteItem & { other?: boolean };

/** Other customers' GRNs are offered from this many typed digits of a GRN number; a tapped prefix does not count (WH-537). */
const OTHER_CUSTOMERS_FROM_DIGITS = 3;

/** The customer's GRNs whose number matches, then, from 3 typed digits, other customers'. Either read failing fails both. */
const findGrns = async (query: string, anchor: string, customerId: string): Promise<GrnEntry[]> => {
  const options = anchor ? { startsWith: anchor } : undefined;
  const digits = query.slice(anchor.length).replace(/\D/g, '').length;
  const [own, others] = await Promise.all([
    searchGRNNumbers(query, customerId, options),
    digits >= OTHER_CUSTOMERS_FROM_DIGITS ? searchOtherCustomersGRNs(query, customerId, options) : Promise.resolve([]),
  ]);
  return [...own, ...others.map((grn) => ({ ...grn, other: true }))];
};

/** The GRN that opens by itself: the only match of a search, when it is the customer's own (others stay closed). */
const soleOwnMatch = (query: string, entries: GrnEntry[]): string | null => {
  const [first] = entries;
  return query && entries.length === 1 && first && !first.other ? first.id : null;
};

/** The lots of one GRN, or that they could not be read. */
type GrnLots = { status: 'loaded'; grn: GRNDetailHeader; lots: GRNDetailItem[] } | { status: 'failed' };

type Row =
  // `alone`: a closed card, the header is the whole card (an open card always ends with its view row). `last`: the last lot of its card.
  // `afterOpen`: the card above is open, whose bottom margin already is the gap.
  | { kind: 'grn'; key: string; entry: GrnEntry; open: boolean; alone: boolean; afterOpen: boolean }
  // The "Other customers" heading above the first GRN of another customer (WH-537).
  | { kind: 'others'; key: string }
  // The lots table's heading row (WH-470), then one 'lot' row per lot; `all` is every lot of the GRN, which sizes the columns.
  | { kind: 'head'; key: string; entry: GrnEntry; all: GRNDetailItem[] }
  | { kind: 'lot'; key: string; entry: GrnEntry; grn: GRNDetailHeader; lot: GRNDetailItem; all: GRNDetailItem[]; first: boolean }
  // An open card whose lots are not read yet ('loading') or could not be read ('failed', a tap reads them again).
  | { kind: 'state'; key: string; entry: GrnEntry; status: 'loading' | 'failed' }
  // The "View GRN" row that ends every open card (WH-467).
  | { kind: 'view'; key: string; entry: GrnEntry };

/** Subpixel rounding tolerance (in dp) when deciding whether an expanded GRN card is already in view (WH-461). */
const REVEAL_EPS = 1;

/**
 * Target scroll offset to bring an expanded GRN card's lots into view, or `null` when it is already fully visible.
 * If taller than the viewport or its header sits above the top edge, scrolls the header to the top instead of chasing the last lot.
 */
export function revealExpandedCardOffset({
  cardTop,
  cardBottom,
  scrollOffset,
  viewportHeight,
}: {
  cardTop: number;
  cardBottom: number;
  scrollOffset: number;
  viewportHeight: number;
}): number | null {
  if (viewportHeight <= 0 || cardBottom <= cardTop) return null;
  const visibleTop = scrollOffset;
  const visibleBottom = scrollOffset + viewportHeight;
  if (cardTop >= visibleTop - REVEAL_EPS && cardBottom <= visibleBottom + REVEAL_EPS) return null;
  const target =
    cardBottom - cardTop >= viewportHeight || cardTop < visibleTop - REVEAL_EPS
      ? Math.max(0, cardTop)
      : Math.max(0, cardBottom - viewportHeight);
  if (Math.abs(target - scrollOffset) < REVEAL_EPS) return null;
  return target;
}

const CellLayoutContext = React.createContext<((key: string, y: number, height: number) => void) | null>(null);

type MeasuredCellProps = ViewProps & { item: Row };

function MeasuredCell({ item, onLayout, children, ...rest }: MeasuredCellProps) {
  const reportLayout = useContext(CellLayoutContext);
  const handleLayout = (event: LayoutChangeEvent) => {
    onLayout?.(event);
    const { y, height } = event.nativeEvent.layout;
    reportLayout?.(item.key, y, height);
  };
  return (
    <View {...rest} onLayout={handleLayout}>
      {children}
    </View>
  );
}

/** Width of the chosen lot's bar at the card's left edge. */
const CHOSEN_BAR = 4;
/** A tap chooses a lot only if the finger went down this long after the lot's row was first drawn (WH-459). */
const CHOOSE_GUARD_MS = 300;
/** A monotonic clock in milliseconds, for the guard (read only from events and press styles, never to render content). */
const monotonicNow = (): number => performance.now();
/** The open card's outline. */
const OUTLINE = 1;

export interface ChooseGoodsSheetProps {
  isVisible: boolean;
  onClose: () => void;
  /** A lot was chosen: the GRN it belongs to, and the lot. */
  onSelect: (grn: GRNDetailHeader, lot: GRNDetailItem) => void;
  /** The dispatch's customer: this customer's GRNs are listed; others are reached by typing a GRN number (WH-537). */
  customerId?: string;
  /** The lot of the line being changed: marked as chosen. */
  currentLotId?: string;
  /** Lots already on the dispatch (the line being changed excluded): shown as "Already added" and not chosen again. */
  addedLotIds: string[];
  /** Lots listed although their stock is 0 (an edit holds bags on them). */
  keepLotIds: string[];
  /**
   * "View GRN" closed the sheet to show a GRN (WH-469): the screen opens the sheet again when it is back in front, and the
   * sheet then shows what it showed when it was left.
   */
  onLeftForGrn?: () => void;
  /** Optional GRN id to auto-expand when the sheet loads fresh (WH-481). */
  initialOpenGrnId?: string | null;
}

/** What the sheet showed when "View GRN" left it, so the next opening shows it again as it was (WH-469). */
interface KeptPicker {
  customerId?: string;
  entries: GrnEntry[];
  defaults: GrnEntry[];
  lotsOf: Record<string, GrnLots>;
  prefixes: GRNPrefixWithStock[];
  open: Record<string, boolean>;
  query: string;
  anchor: string;
  letters: boolean;
  text: string;
  /** The list's scroll offset. */
  offset: number;
  /** The list had been read (not loading, not failed): the kept list is shown as it is, with no new read. */
  settled: boolean;
}

/** The restored scroll offset counts as reached within this many points. */
const RESTORE_EPS = 1;

const stockText = (lots: GRNDetailItem[]): string => {
  const total = lots.reduce((sum, lot) => sum + lot.stock, 0);
  const names = new Set(lots.map((lot) => lot.item_id || lot.item_name));
  return names.size === 1 ? formatPackages(total, lots[0]?.packaging) : formatNumber(total);
};

const holdsText = (lots: GRNDetailItem[]): string => {
  const names = [...new Set(lots.map((lot) => lot.item_name))];
  return tr('dispatch.items.grnHolds', {
    items: names.join(', '),
    lots: tr('dispatch.count.lots', { count: lots.length }),
    stock: stockText(lots),
  });
};

/** The text with the part that matches `query` in bold. */
function MatchText({ text, query, style, boldStyle, lines = 1 }: { text: string; query: string; style: object; boldStyle: object; lines?: number }) {
  const needle = query.trim().toLowerCase();
  const at = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (at < 0) return <Text style={style} numberOfLines={lines}>{text}</Text>;
  return (
    <Text style={style} numberOfLines={lines}>
      {text.slice(0, at)}
      <Text style={boldStyle}>{text.slice(at, at + needle.length)}</Text>
      {text.slice(at + needle.length)}
    </Text>
  );
}

const lotHelper = createAppColumnHelper<GRNDetailItem>();
const NONE = '–';
const BOLD = { fontWeight: fontWeight.bold };
/** The most of the row the Item column is held to for its longest word (beyond it names wrap between words). */
const ITEM_WORD_SHARE = 0.3;
/** How long the hidden measuring pass may take before a width is estimated instead (ms). */
const MEASURE_GIVE_UP_MS = 1000;
/** Zero-width space: lets a rack break after a "/" (the rack text itself is unchanged for the screen reader label). */
const ZWSP = '​';

const markOf = (lot: GRNDetailItem): string | null => lot.package_mark?.trim() || null;
const rackOf = (lot: GRNDetailItem): string | null => lot.rack?.trim() || null;
const rackShown = (rack: string): string => rack.replace(/\//g, `/${ZWSP}`);
const leftOf = (lot: GRNDetailItem): string => formatPackages(lot.stock, lot.packaging);
/** The stock left as a bare number ("406" of "406 katta"): the unit stays in the spoken label and the quantity panel. */
const leftNumber = (lot: GRNDetailItem): string => leftOf(lot).split(/\s+/)[0] ?? '';

/** One package's weight with its unit ("50 kg", Gujarati digits and unit in Gujarati) as the line under the item's name; null when the lot has none. */
const weightLine = (lot: GRNDetailItem): string | null => formatWeightPlain(shownWeight(lot.weight, lot.track_weight));

/** What a screen reader says for a lot's row (the received quantity and the "left" words are kept off the visible row). */
const lotLabel = (lot: GRNDetailItem, added: boolean): string =>
  [
    lot.item_name,
    formatWeightEach(shownWeight(lot.weight, lot.track_weight)),
    tr('dispatch.items.lotReceived', { quantity: formatPackages(lot.quantity, lot.packaging) }),
    markOf(lot),
    rackOf(lot) ? tr('grn.item.rackWithValue', { rack: rackOf(lot) }) : null,
    added ? tr('dispatch.lotSheet.alreadyAdded') : tr('dispatch.review.stockLeft', { stock: leftOf(lot) }),
  ]
    .filter(Boolean)
    .join(', ');

interface LotHeads {
  item: string;
  mark: string;
  rack: string;
  recd: string;
  left: string;
}
const lotHeads = (): LotHeads => ({
  item: tr('common.item'),
  mark: tr('dispatch.details.table.mark'),
  rack: tr('common.rack'),
  recd: tr('dispatch.items.lotsReceived'),
  left: tr('dispatch.items.lotsLeft'),
});

interface LotText {
  style: MeasureStyle;
  text: string;
}

/** Every string the lots table of one GRN draws, with the style it is drawn in. */
const lotTexts = (lots: GRNDetailItem[]): LotText[] => {
  const heads = lotHeads();
  const out: LotText[] = [heads.item, heads.mark, heads.rack, heads.recd, heads.left].map((text) => ({ style: 'head', text }));
  for (const lot of lots) {
    wordsOf(lot.item_name).forEach((text) => out.push({ style: 'item', text }));
    const weight = weightLine(lot);
    if (weight) out.push({ style: 'rack', text: weight });
    const mark = markOf(lot) ?? NONE;
    wordsOf(mark).forEach((text) => out.push({ style: 'item', text }));
    out.push({ style: 'item', text: mark });
    const rack = rackOf(lot) ?? NONE;
    out.push({ style: 'rack', text: rack });
    rackSplits(rack).forEach(([before, after]) => out.push({ style: 'rack', text: before }, { style: 'rack', text: after }));
    out.push({ style: 'number', text: formatNumber(lot.quantity) });
    out.push({ style: 'number', text: leftNumber(lot) });
  }
  return out;
};

/** The texts of these GRNs that the measuring pass still has to draw (not measured, not given up on). */
const jobsFor = (grns: GRNDetailItem[][], scale: number, language: string): MeasureJob[] => {
  const jobs = new Map<string, MeasureJob>();
  for (const lots of grns) {
    for (const { style, text } of lotTexts(lots)) {
      const key = measureKey(scale, language, style, text);
      if (!isSettled(key)) jobs.set(key, { key, style, text, epoch: measureEpoch() });
    }
  }
  return [...jobs.values()];
};

interface LotSizes {
  /** Some text of the GRN is not measured yet. */
  pending: boolean;
  /** Longest word of an item name (or the Item heading). */
  itemWord: number;
  markWord: number;
  /**
   * The Rack column: the widest of each rack's best two-line split after a "/" (the split whose longer line is
   * shortest, by measured widths), or of the whole rack when it has no "/", and the heading.
   */
  rackNarrow: number;
  left: number;
  recd: number;
}

/** The widths the five columns need, from measured text (a text not measured yet is estimated). */
const lotSizes = (
  lots: GRNDetailItem[],
  scale: number,
  language: string,
  estimate: (style: MeasureStyle, text: string) => number
): LotSizes => {
  let pending = false;
  const widthOf = (style: MeasureStyle, text: string): number => {
    const key = measureKey(scale, language, style, text);
    const measured = measuredWidth(key);
    if (measured !== undefined) return measured;
    if (!isSettled(key)) pending = true;
    return Math.ceil(estimate(style, text));
  };
  const widest = (style: MeasureStyle, texts: string[], least: number): number =>
    texts.reduce((max, text) => Math.max(max, widthOf(style, text)), least);
  const heads = lotHeads();
  const marks = lots.map((lot) => markOf(lot) ?? NONE);
  const racks = lots.map((lot) => rackOf(lot) ?? NONE);
  const markWord = widest('item', marks.flatMap(wordsOf), widthOf('head', heads.mark));
  const sizes: LotSizes = {
    pending: false,
    // The longest name word or weight line ("50 kg" never breaks), or the heading.
    itemWord: widest(
      'rack',
      lots.flatMap((lot) => weightLine(lot) ?? []),
      widest('item', lots.flatMap((lot) => wordsOf(lot.item_name)), widthOf('head', heads.item))
    ),
    markWord,
    rackNarrow: racks.reduce((max, rack) => {
      const splits = rackSplits(rack);
      const best = splits.reduce(
        (least, [before, after]) => Math.min(least, Math.max(widthOf('rack', before), widthOf('rack', after))),
        widthOf('rack', rack)
      );
      return Math.max(max, best);
    }, widthOf('head', heads.rack)),
    left: widest('number', lots.map(leftNumber), widthOf('head', heads.left)),
    recd: widest('number', lots.map((lot) => formatNumber(lot.quantity)), widthOf('head', heads.recd)),
  };
  sizes.pending = pending;
  return sizes;
};

interface LotMeasurerProps {
  jobs: MeasureJob[];
  /** Called once every text is measured, or given up on after `MEASURE_GIVE_UP_MS`. */
  onDone: () => void;
}

/**
 * The hidden measuring pass (WH-470): each text is drawn once, invisible and with no wrapping room, in the style the
 * table draws it, and `onTextLayout` reports its real line width. A word is its own text, so the longest word is known.
 */
function LotMeasurer({ jobs, onDone }: LotMeasurerProps) {
  const table = useThemedStyles(makeTableStyles);
  const styles = useThemedStyles(makeStyles);
  const styleOf: Record<MeasureStyle, StyleProp<TextStyle>> = {
    head: table.headerCell,
    item: table.primary,
    rack: styles.rack,
    number: table.number,
  };
  useEffect(() => {
    const timer = setTimeout(() => {
      giveUp(jobs);
      onDone();
    }, MEASURE_GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [jobs, onDone]);
  return (
    <View style={styles.measurer} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {jobs.map((job) => (
        <Text
          // Drawn anew after a clear, so the text reports its width again.
          key={`${job.epoch}|${job.key}`}
          style={styleOf[job.style]}
          onTextLayout={(event) => {
            storeWidth(job, Math.max(0, ...event.nativeEvent.lines.map((line) => line.width)));
            if (jobs.every((one) => measuredWidth(one.key) !== undefined)) onDone();
          }}
        >
          {job.text}
        </Text>
      ))}
    </View>
  );
}

interface LotTableProps {
  /** Changes when the measuring pass has stored new widths: the table reads them again. */
  measured: number;
  /** 'head': the heading row alone; 'row': one lot's row (every lot of the card is drawn as its own list row, WH-461). */
  part: 'head' | 'row';
  lot?: GRNDetailItem;
  grn?: GRNDetailHeader;
  /** Every lot of the GRN: the columns are sized to all of them, so the values line up from row to row. */
  all: GRNDetailItem[];
  needle: string;
  added?: boolean;
  chosen?: boolean;
  onPressIn?: (lotId: string) => void;
  onPressOut?: (lotId: string) => void;
  pressedLook?: (lotId: string) => boolean;
  onChoose?: (grn: GRNDetailHeader, lot: GRNDetailItem) => void;
}

/**
 * The lots of an open GRN card as a `DataTable variant="nested"` (WH-470, design 9 point 32): Item | Mark | Rack | Left,
 * or Item | Left with the mark and rack under the item when the columns crowd it or from font scale 1.5.
 */
function LotTable({ measured, part, lot, grn, all, needle, added = false, chosen = false, onPressIn, onPressOut, pressedLook, onChoose }: LotTableProps) {
  const table = useThemedStyles(makeTableStyles);
  const styles = useThemedStyles(makeStyles);
  const screen = useTableLayout();
  // The window less the card's left margin, the list's right padding (the scroll rail), the card's outline and the row's padding.
  const row = screen.width - layout.marginCompact - listPadding(false).right - 2 * OUTLINE - 2 * space.sm;
  // The widths come from the text as the phone draws it (WH-470, design 9 point 32 "How the five widths are worked out"):
  // a hidden measuring pass (`LotMeasurer`) reports each word and value, `lotSizes` reads them back; the character-width
  // estimate only stands in for a text not measured yet. Until every text of the GRN is measured the table is drawn
  // invisible (same rows, no flicker of a wrong layout).
  const estimate = useCallback(
    (style: MeasureStyle, text: string) =>
      numberColumnWidth(screen, 0, [text], [], style === 'item' || style === 'number' ? undefined : typography.footnote.fontSize),
    [screen]
  );
  const sizes = useMemo(
    () => lotSizes(all, screen.scale, getLanguage(), estimate),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `measured` signals new widths in the module's store
    [all, screen.scale, estimate, measured]
  );
  const leftWidth = sizes.left;
  const recdWidth = sizes.recd;
  // Item keeps its longest word (at most 30 % of the row); Mark (with the rack under it) takes all the rest, never less
  // than its longest mark word and its rack in two lines broken after a "/"; the table stacks when the rest is less than
  // that (step 7). Four columns have three gaps of exactly `space.sm`.
  const gaps = 3 * space.sm;
  const itemLeast = Math.min(sizes.itemWord, Math.ceil(row * ITEM_WORD_SHARE));
  const room = Math.max(0, row - gaps - leftWidth - recdWidth - itemLeast);
  const markLeast = Math.max(sizes.markWord, sizes.rackNarrow);
  const stacked = screen.stacked || room < markLeast;
  const markWidth = Math.max(markLeast, room);
  // Stacked: Item | Recd | Left stay columns if they fit beside the item, else Recd goes under the item as text.
  const recdUnder = stacked && crowded(row, [recdWidth, leftWidth], 0, screen.scale);
  const leftUnder = recdUnder && lastColumnAlone(row, leftWidth, screen.scale);

  const columns = useMemo(
    () =>
      lotHelper.columns([
        lotHelper.display({
          id: 'item',
          header: tr('common.item'),
          meta: { width: 'grow' },
          cell: ({ row: r }) => {
            const one = r.original;
            const mark = markOf(one);
            const rack = rackOf(one);
            const weight = weightLine(one);
            return (
              <>
                <MatchText text={one.item_name} query={needle} style={table.primary} boldStyle={BOLD} lines={2} />
                {weight ? <Text style={styles.rack} numberOfLines={1}>{weight}</Text> : null}
                {stacked && mark ? <MatchText text={mark} query={needle} style={table.secondary} boldStyle={BOLD} lines={2} /> : null}
                {stacked && rack ? <Text style={table.secondary}>{rackShown(rack)}</Text> : null}
                {recdUnder ? <Text style={table.secondary}>{tr('dispatch.items.grnReceived', { count: formatNumber(one.quantity) })}</Text> : null}
                {added ? <Text style={table.secondary}>{tr('dispatch.lotSheet.alreadyAdded')}</Text> : null}
                {leftUnder ? <Text style={[table.number, styles.leftUnder]} numberOfLines={1}>{leftNumber(one)}</Text> : null}
              </>
            );
          },
        }),
        ...(stacked
          ? []
          : [
              lotHelper.display({
                id: 'mark',
                header: `${tr('dispatch.details.table.mark')} · ${tr('common.rack')}`,
                meta: { width: markWidth },
                cell: ({ row: r }) => {
                  const mark = markOf(r.original);
                  const rack = rackOf(r.original);
                  // Line 1 the mark, line 2 the rack (under an empty line when there is no mark, so racks line up).
                  if (!mark && !rack) return <Text style={table.secondary}>{NONE}</Text>;
                  return (
                    <>
                      {mark ? (
                        <MatchText text={mark} query={needle} style={table.primary} boldStyle={BOLD} lines={0} />
                      ) : (
                        <Text style={table.primary}>{' '}</Text>
                      )}
                      {rack ? <Text style={styles.rack}>{rackShown(rack)}</Text> : null}
                    </>
                  );
                },
              }),
            ]),
        ...(recdUnder
          ? []
          : [
              lotHelper.display({
                id: 'recd',
                header: tr('dispatch.items.lotsReceived'),
                meta: { width: recdWidth, numeric: true },
                cell: ({ row: r }) => (
                  <Text style={table.number} numberOfLines={1}>{formatNumber(r.original.quantity)}</Text>
                ),
              }),
            ]),
        lotHelper.display({
          id: 'left',
          header: tr('dispatch.items.lotsLeft'),
          meta: { width: leftUnder ? 'auto' : leftWidth, numeric: true, headerOnly: leftUnder },
          cell: ({ row: r }) => {
            return <Text style={table.number} numberOfLines={1}>{leftNumber(r.original)}</Text>;
          },
        }),
      ]),
    [stacked, recdUnder, leftUnder, markWidth, recdWidth, leftWidth, needle, added, table, styles]
  );
  const data = useMemo(() => (part === 'row' && lot ? [lot] : []), [part, lot]);
  const grid = useAppTable({ data, columns, getRowId: (one) => one.id });

  return (
    <DataTable
      table={grid}
      variant="nested"
      style={[styles.lotTable, sizes.pending && styles.lotPending]}
      hideHeader={part === 'row'}
      rowStyle={[styles.lotTableRow, chosen && styles.lotChosen]}
      rowLabel={(r) => lotLabel(r.original, added)}
      rowPressable={() => !added}
      rowSelected={() => chosen}
      onRowPress={part === 'row' && grn ? (r) => onChoose?.(grn, r.original) : undefined}
      onRowPressIn={(r) => onPressIn?.(`lot:${r.original.id}`)}
      onRowPressOut={(r) => onPressOut?.(`lot:${r.original.id}`)}
      rowPressedLook={(r) => pressedLook?.(`lot:${r.original.id}`) ?? false}
    />
  );
}

interface GrnHeaderRowProps {
  entry: GrnEntry;
  open: boolean;
  number: string;
  title: string;
  holds: string | null;
  /** The search text, lower-cased and trimmed: a match in the number is shown bold. */
  needle: string;
  hasChevron: boolean;
  quickAdd: { grn: GRNDetailHeader; lot: GRNDetailItem } | null;
  stacked: boolean;
  onToggle: () => void;
  onViewGrn: () => void;
  onQuickAddLayout: (guardKey: string) => void;
  onQuickAddPressIn: (guardKey: string) => void;
  onQuickAddPressOut: (guardKey: string) => void;
  onQuickAddPress: (guardKey: string, grn: GRNDetailHeader, lot: GRNDetailItem) => void;
  isQuickAddPressedLook: (guardKey: string) => boolean;
}

function GrnHeaderRow({
  entry,
  open,
  number,
  title,
  holds,
  needle,
  hasChevron,
  quickAdd,
  stacked,
  onToggle,
  onViewGrn,
  onQuickAddLayout,
  onQuickAddPressIn,
  onQuickAddPressOut,
  onQuickAddPress,
  isQuickAddPressedLook,
}: GrnHeaderRowProps) {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const [rowPressed, setRowPressed] = useState(false);
  const pressIn = () => setRowPressed(true);
  const pressOut = () => setRowPressed(false);
  const handleToggle = () => {
    setRowPressed(false);
    onToggle();
  };

  // Another customer's GRN names its owner, on a line of its own and after the date in the spoken label (WH-537).
  const owner = entry.other ? entry.customer_name : null;
  const rowTestID = entry.other ? `choose-goods-other-grn-${entry.id}` : undefined;
  const headerLabel = [`${title}, ${formatSpokenDate(entry.date)}`, owner, holds].filter(Boolean).join(', ');
  const headerActions = [{ name: 'viewGRN', label: tr('dispatch.grnSheet.viewGrn') }];
  const handleAccessibilityAction = (event: { nativeEvent: { actionName: string } }) => {
    if (event.nativeEvent.actionName === 'viewGRN') onViewGrn();
  };

  // The visible line is the number and the date only (WH-468); the spoken label above keeps the item, lots and stock.
  const matchAt = needle ? number.toLowerCase().indexOf(needle) : -1;
  const renderRowText = (flex: boolean) => (
    <View style={[styles.rowText, flex && styles.rowTextFlex]}>
      <Text style={styles.grnTitle} numberOfLines={1}>
        {matchAt < 0 ? (
          number
        ) : (
          <>
            {number.slice(0, matchAt)}
            <Text style={styles.bold}>{number.slice(matchAt, matchAt + needle.length)}</Text>
            {number.slice(matchAt + needle.length)}
          </>
        )}
        {` · ${formatDate(entry.date)}`}
      </Text>
      {owner ? (
        <Text style={styles.owner} testID={`choose-goods-other-owner-${entry.id}`}>
          {owner}
        </Text>
      ) : null}
    </View>
  );

  if (!quickAdd) {
    return (
      <Pressable
        onPress={handleToggle}
        style={({ pressed }) => [styles.grnRow, open && styles.grnRowOpen, pressed && styles.rowPressed]}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={headerLabel}
        accessibilityActions={headerActions}
        onAccessibilityAction={handleAccessibilityAction}
        testID={rowTestID}
      >
        {renderRowText(true)}
        {hasChevron && (
          <Icon
            name={open ? 'chevron-up' : 'chevron-down'}
            size={iconSize.md}
            color={open ? t.brand.tint : t.icon.secondary}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        )}
      </Pressable>
    );
  }

  const guardKey = `add:${quickAdd.lot.id}`;
  const quickAddPill = (
    <Pressable
      onLayout={() => onQuickAddLayout(guardKey)}
      onPressIn={() => onQuickAddPressIn(guardKey)}
      onPressOut={() => onQuickAddPressOut(guardKey)}
      onPress={() => onQuickAddPress(guardKey, quickAdd.grn, quickAdd.lot)}
      style={[styles.quickAddTarget, stacked && styles.quickAddStacked]}
      accessibilityRole="button"
      accessibilityLabel={tr('dispatch.items.quickAdd', { item: quickAdd.lot.item_name, number })}
      testID={entry.other ? `choose-goods-quick-add-other-${entry.id}` : `choose-goods-quick-add-${entry.gr_no}`}
    >
      {({ pressed }) => (
        <View style={styles.quickAddPill}>
          {pressed && isQuickAddPressedLook(guardKey) ? (
            <View style={[StyleSheet.absoluteFill, styles.quickAddPillPressed]} pointerEvents="none" />
          ) : null}
          <Text style={styles.quickAddPillText} numberOfLines={1} {...singleLineText()}>
            {tr('dispatch.items.quickAddLabel')}
          </Text>
        </View>
      )}
    </Pressable>
  );

  if (stacked) {
    return (
      <View style={[styles.grnRowStacked, rowPressed && styles.rowPressed]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={handleToggle}
          onPressIn={pressIn}
          onPressOut={pressOut}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <Pressable
          style={styles.grnStackedTop}
          onPress={handleToggle}
          onPressIn={pressIn}
          onPressOut={pressOut}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={headerLabel}
          accessibilityActions={headerActions}
          onAccessibilityAction={handleAccessibilityAction}
          testID={rowTestID}
        >
          {renderRowText(true)}
          {hasChevron && (
            <Icon
              name="chevron-down"
              size={iconSize.md}
              color={t.icon.secondary}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
          )}
        </Pressable>
        {quickAddPill}
      </View>
    );
  }

  return (
    <View style={[styles.grnRowSplit, rowPressed && styles.rowPressed]}>
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={handleToggle}
        onPressIn={pressIn}
        onPressOut={pressOut}
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
      <Pressable
        style={styles.grnHeaderMain}
        onPress={handleToggle}
        onPressIn={pressIn}
        onPressOut={pressOut}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={headerLabel}
        accessibilityActions={headerActions}
        onAccessibilityAction={handleAccessibilityAction}
        testID={rowTestID}
      >
        {renderRowText(false)}
      </Pressable>
      {quickAddPill}
      {hasChevron && (
        <Pressable
          style={styles.chevronArea}
          onPress={handleToggle}
          onPressIn={pressIn}
          onPressOut={pressOut}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Icon name="chevron-down" size={iconSize.md} color={t.icon.secondary} />
        </Pressable>
      )}
    </View>
  );
}

export function ChooseGoodsSheet(props: ChooseGoodsSheetProps) {
  // An RN Modal is drawn above the navigation stack, so the GRN details cannot open over the sheet: "View GRN" keeps what
  // the sheet shows here, closes it, and the next opening (Back from the details) starts from it (WH-469).
  const [kept, setKept] = useState<KeptPicker | null>(null);
  const forgetKept = useCallback(() => setKept(null), []);
  return (
    <Modal visible={props.isVisible} animationType="slide" onRequestClose={props.onClose} statusBarTranslucent navigationBarTranslucent>
      {props.isVisible ? <GoodsPicker {...props} kept={kept} onKeep={setKept} onKeptUsed={forgetKept} /> : null}
    </Modal>
  );
}

interface GoodsPickerProps extends ChooseGoodsSheetProps {
  /** What the sheet showed when "View GRN" left it, or null for a fresh start. */
  kept: KeptPicker | null;
  onKeep: (kept: KeptPicker) => void;
  /** The picker has taken `kept` as its starting state: the next opening starts fresh. */
  onKeptUsed: () => void;
}

function GoodsPicker({
  onClose,
  onSelect,
  customerId,
  currentLotId,
  addedLotIds,
  keepLotIds,
  onLeftForGrn,
  initialOpenGrnId,
  kept,
  onKeep,
  onKeptUsed,
}: GoodsPickerProps) {
  // The kept state applies only to the customer it was read for, and only at mount (WH-469).
  const [back] = useState(() => (kept && kept.customerId === customerId ? kept : null));
  useEffect(() => {
    onKeptUsed();
  }, [onKeptUsed]);
  const insets = useWindowInsets();
  const router = useRouter();
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const shadowColors = useMemo(
    () =>
      (t.mode === 'dark'
        ? DARK_SHADOW_STOPS.map((opacity) => hexWithAlpha(t.shadow[4].shadowColor, opacity))
        : SHADOW_STOPS.map((factor) => hexWithAlpha(t.shadow[4].shadowColor, t.shadow[4].shadowOpacity * factor))) as [
        string,
        string,
        ...string[],
      ],
    [t]
  );
  const { stacked } = useTableLayout();
  const reduceMotion = useReducedMotion();
  const reduceMotionRef = useRef(reduceMotion);
  useEffect(() => {
    reduceMotionRef.current = reduceMotion;
  }, [reduceMotion]);

  const listRef = useRef<FlatList<Row>>(null);
  const scrollOffsetRef = useRef(0);
  const viewportHeightRef = useRef(0);
  const contentHeightRef = useRef(0);
  const edgesRef = useRef<EdgeArrowsHandle>(null);
  const padding = listPadding(t.mode === 'dark');
  const updateEdges = useCallback(() => {
    edgesRef.current?.update(
      scrollOffsetRef.current,
      viewportHeightRef.current,
      contentHeightRef.current,
      padding.top,
      padding.bottom
    );
  }, [padding.top, padding.bottom]);
  const cellLayouts = useRef(new Map<string, { y: number; height: number }>());
  const pendingReveal = useRef<{ grnId: string; committed: boolean; failedRef: GrnLots | null } | null>(null);
  const revealRafRef = useRef<number | null>(null);
  const rowsRef = useRef<Row[]>([]);
  const lotsOfRef = useRef<Record<string, GrnLots>>({});

  const [entries, setEntries] = useState<GrnEntry[]>(back?.entries ?? []);
  const [lotsOf, setLotsOf] = useState<Record<string, GrnLots>>(back?.lotsOf ?? {});
  const [loading, setLoading] = useState(back ? !back.settled : !!customerId);
  const [failed, setFailed] = useState(false);
  const [prefixes, setPrefixes] = useState<GRNPrefixWithStock[]>(back?.prefixes ?? []);
  const [open, setOpen] = useState<Record<string, boolean>>(back?.open ?? {});
  // What the pad typed (digits and a tapped prefix) and what the phone's keyboard typed.
  const [query, setQuery] = useState(back?.query ?? '');
  const [anchor, setAnchor] = useState(back?.anchor ?? '');
  const [letters, setLetters] = useState(back?.letters ?? false);
  const [text, setText] = useState(back?.text ?? '');
  const [defaults, setDefaults] = useState<GrnEntry[]>(back?.defaults ?? []);
  // The kept scroll offset still to reach once the list is drawn tall enough (WH-469); null when there is none.
  const restoreOffset = useRef<number | null>(back && back.offset > 0 ? back.offset : null);
  // Back from "View GRN" the kept lots are shown at once but may be out of date (the GRN edited, stock moved): each GRN
  // whose lots were kept is "stale" until it is read again. A stale GRN is read quietly (its kept lots stay on show, and a
  // failed read keeps them); the new lots wait in `incoming` until their texts are measured, so the table is never hidden
  // again, and then replace the kept ones (WH-469).
  const staleLots = useRef(new Set(back ? Object.keys(back.lotsOf) : []));
  // The lots waiting: the ref is what the reads and the measuring pass use, the state what the measuring pass draws.
  const incomingRef = useRef<Record<string, GrnLots>>({});
  const [incoming, setIncoming] = useState<Record<string, GrnLots>>({});
  const measureScaleRef = useRef(1);
  /** Moves the waiting lots whose texts are all measured (or given up on) to the lots on show. */
  const settleIncoming = useCallback(() => {
    const ready = Object.entries(incomingRef.current).filter(
      ([, value]) => value.status !== 'loaded' || jobsFor([value.lots], measureScaleRef.current, getLanguage()).length === 0
    );
    if (ready.length === 0) return;
    const rest = { ...incomingRef.current };
    for (const [grnId] of ready) delete rest[grnId];
    incomingRef.current = rest;
    setIncoming(rest);
    setLotsOf((prev) => ({ ...prev, ...Object.fromEntries(ready) }));
  }, []);
  const request = useRef(0);
  const initialOpenIdRef = useRef(initialOpenGrnId ?? null);
  const appliedInitialOpenRef = useRef(false);
  useEffect(() => {
    initialOpenIdRef.current = initialOpenGrnId ?? null;
    appliedInitialOpenRef.current = false;
  }, [initialOpenGrnId]);
  const keepLots = useRef(keepLotIds);
  useEffect(() => {
    keepLots.current = keepLotIds;
  }, [keepLotIds]);

  // WH-459 guard: a tap chooses a lot only if the finger went down at least CHOOSE_GUARD_MS after the control was first
  // drawn. Times are kept per guard key (`add:<lot id>` for the Quick add pill, `lot:<lot id>` for a lot row, so the two
  // forms of one lot never share a time). A row scrolled out of view keeps its time; the effect on `rows` below drops the
  // keys whose control left the list's data (GRN opened or closed, filtered out, list reloaded), so the next draw is timed afresh.
  // Finger-down time per key from onPressIn.
  const drawnAt = useRef(new Map<string, number>());
  const fingerDownAt = useRef(new Map<string, number>());
  const releases = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const drawn = drawnAt.current;
    const down = fingerDownAt.current;
    const pending = releases.current;
    return () => {
      drawn.clear();
      down.clear();
      pending.forEach(clearTimeout);
      pending.clear();
    };
  }, []);
  const markDrawn = (lotId: string) => {
    if (!drawnAt.current.has(lotId)) drawnAt.current.set(lotId, monotonicNow());
  };
  const armed = (lotId: string, at: number) => {
    const drawn = drawnAt.current.get(lotId);
    return drawn !== undefined && at - drawn >= CHOOSE_GUARD_MS;
  };
  const fingerDown = (lotId: string) => {
    fingerDownAt.current.set(lotId, monotonicNow());
  };
  /**
   * Forgets the finger-down time once its press is over, so no later activation can use it. React Native fires onPressOut
   * and then onPress in the same event, so the entry is dropped by a zero-delay timer, which runs after onPress has read it;
   * a press that is cancelled (dragged off, scroll takes over) has no onPress and is dropped the same way.
   */
  const fingerUp = (lotId: string) => {
    const timer = setTimeout(() => {
      releases.current.delete(timer);
      fingerDownAt.current.delete(lotId);
    }, 0);
    releases.current.add(timer);
  };
  /** The pressed look follows the choice: shown only when the recorded finger-down of this press is past the guard. */
  const pressedLook = (lotId: string) => {
    const down = fingerDownAt.current.get(lotId);
    return down !== undefined && armed(lotId, down);
  };
  /** Chooses the lot if the guard allows. An activation with no finger-down (a screen reader) counts from now. */
  const chooseLot = (guardKey: string, grn: GRNDetailHeader, lot: GRNDetailItem) => {
    const down = fingerDownAt.current.get(guardKey) ?? monotonicNow();
    fingerDownAt.current.delete(guardKey);
    if (armed(guardKey, down)) onSelect(grn, lot);
  };

  /**
   * Reads the lots of the GRNs not read yet, a few at a time; each answer fills its rows when it arrives. A stale GRN
   * (WH-469) is read quietly: its answer waits in `incoming` until measured, and a failed read keeps its kept lots.
   */
  const readLots = useCallback(async (list: GrnEntry[], run: number) => {
    const queue = [...list];
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const entry = next;
        const read = await getGRNDetailById(entry.id, true);
        if (run !== request.current) return;
        const quiet = staleLots.current.has(entry.id);
        if (!(read.success && read.data)) {
          if (!quiet) setLotsOf((prev) => ({ ...prev, [entry.id]: { status: 'failed' } }));
          continue;
        }
        staleLots.current.delete(entry.id);
        const value: GrnLots = {
          status: 'loaded',
          grn: read.data.grn,
          lots: read.data.items.filter((lot) => lot.stock > 0 || keepLots.current.includes(lot.id)),
        };
        if (quiet) {
          incomingRef.current = { ...incomingRef.current, [entry.id]: value };
          setIncoming(incomingRef.current);
          settleIncoming();
        } else {
          setLotsOf((prev) => ({ ...prev, [entry.id]: value }));
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, queue.length) }, worker));
  }, [settleIncoming]);

  /** Reads the customer's GRNs with stock and the prefix keys; the answer of the run that is still the latest is used. */
  const read = useCallback(async (run: number) => {
    if (!customerId) return;
    try {
      const [grns, prefixList] = await Promise.all([
        getCustomerGRNsWithStock(customerId, LISTED_GRNS, 0),
        getGRNPrefixesWithStock(customerId).catch((): GRNPrefixWithStock[] => []),
      ]);
      if (run !== request.current) return;
      const list = grns.map((grn) => ({ id: grn.grnId, gr_no: grn.grNo, date: grn.grnDate, customer_name: grn.customerName }));
      const targetId = initialOpenIdRef.current;
      const target = targetId && !appliedInitialOpenRef.current
        ? list.find((entry) => entry.id === targetId)
        : undefined;
      if (target) {
        appliedInitialOpenRef.current = true;
        setOpen((prev) => (prev[target.id] === undefined ? { ...prev, [target.id]: true } : prev));
        pendingReveal.current = { grnId: target.id, committed: false, failedRef: null };
      }
      setDefaults(list);
      setEntries(list);
      setPrefixes(padLetters(prefixList));
      setLoading(false);
      void readLots(target ? [target, ...list.filter((entry) => entry.id !== target.id)] : list, run);
    } catch {
      if (run !== request.current) return;
      setFailed(true);
      setLoading(false);
    }
  }, [customerId, readLots]);

  // "Try again" after a failed read.
  const load = useCallback(() => {
    setFailed(false);
    setLoading(true);
    void read(++request.current);
  }, [read]);

  const stopReading = useCallback(() => {
    request.current++;
  }, []);

  // The phone's keyboard going away brings the pad back, and clears the text filter so it never filters invisibly.
  // A hide only counts once the keyboard has been shown since "abc" was tapped: a hide that arrives while the
  // keyboard is still coming up (a late one from before, or focus settling) must not put the pad back.
  const lettersInputRef = useRef<TextInputRef>(null);
  useEffect(() => {
    if (!letters) return undefined;
    let keyboardSeen = false;
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      keyboardSeen = true;
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      if (!keyboardSeen) return;
      setText('');
      setLetters(false);
    });
    lettersInputRef.current?.focus();
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, [letters]);

  /** The pad narrows by GRN number: the customer's GRNs whose number matches, read from the server, then other customers'. */
  const search = useCallback(
    async (nextQuery: string, nextAnchor: string) => {
      setQuery(nextQuery);
      setAnchor(nextAnchor);
      if (!nextQuery) {
        const run = ++request.current;
        setEntries(defaults);
        setLoading(false);
        setFailed(false);
        void readLots(defaults.filter((entry) => staleLots.current.has(entry.id)), run);
        return;
      }
      if (!customerId) return;
      const run = ++request.current;
      setLoading(true);
      setFailed(false);
      try {
        const found = await findGrns(nextQuery, nextAnchor, customerId);
        if (run !== request.current) return;
        setEntries(found);
        setLoading(false);
        void readLots(found.filter((entry) => !lotsOf[entry.id] || staleLots.current.has(entry.id)), run);
      } catch {
        if (run !== request.current) return;
        setEntries([]);
        setFailed(true);
        setLoading(false);
      }
    },
    [customerId, defaults, lotsOf, readLots]
  );

  // The picker is mounted when the sheet opens, so it starts fresh (closed GRNs, nothing typed, loading) and reads now.
  // Back from "View GRN" (WH-469) it starts from the kept state instead. A list that had been read is shown as it was, then
  // read again quietly (no spinner; offline, the kept list stays): the GRN list and the search, then the lots of every GRN
  // listed or kept, the open cards first. A list still being read when it was left is read again for the kept search.
  const searchRef = useRef(search);
  useEffect(() => {
    searchRef.current = search;
  }, [search]);
  useEffect(() => {
    if (back?.settled) {
      const run = ++request.current;
      const refresh = async () => {
        const fresh: GrnEntry[] = [];
        if (customerId) {
          try {
            const [grns, prefixList, found] = await Promise.all([
              getCustomerGRNsWithStock(customerId, LISTED_GRNS, 0),
              getGRNPrefixesWithStock(customerId).catch((): GRNPrefixWithStock[] | null => null),
              back.query ? findGrns(back.query, back.anchor, customerId) : Promise.resolve(null),
            ]);
            if (run !== request.current) return;
            const list = grns.map((grn) => ({ id: grn.grnId, gr_no: grn.grNo, date: grn.grnDate, customer_name: grn.customerName }));
            setDefaults(list);
            setEntries(found ?? list);
            if (prefixList) setPrefixes(padLetters(prefixList));
            fresh.push(...(found ?? []), ...list);
          } catch {
            if (run !== request.current) return;
          }
        }
        const byId = new Map<string, GrnEntry>();
        for (const entry of [...fresh, ...back.entries, ...back.defaults]) {
          if (!byId.has(entry.id)) byId.set(entry.id, entry);
        }
        const soleMatch = soleOwnMatch(back.query, back.entries);
        const wasOpen = (entry: GrnEntry) => back.open[entry.id] ?? soleMatch === entry.id;
        const all = [...byId.values()];
        await readLots([...all.filter(wasOpen), ...all.filter((entry) => !wasOpen(entry))], run);
      };
      void refresh();
    } else if (back?.query) {
      void searchRef.current(back.query, back.anchor);
    } else {
      void read(++request.current);
    }
    return stopReading;
  }, [back, customerId, read, readLots, stopReading]);

  const typeKey = (key: string) => {
    void search(query + key, anchor && (query + key).startsWith(anchor) ? anchor : '');
  };
  const tapPrefix = (prefix: string) => void search(prefix, prefix);
  const backspace = () => {
    const next = query.slice(0, -1);
    void search(next, anchor && next.startsWith(anchor) ? anchor : '');
  };
  const clearSearch = () => {
    setText('');
    void search('', '');
  };

  // A GRN that is the only match opens by itself (until the person closes it).
  const onlyMatch = soleOwnMatch(query, entries);

  const needle = text.trim().toLowerCase();
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    let prevOpen = false;
    let othersHeaded = false;
    // The heading goes above the first GRN of another customer that is listed; it ends the gap of an open card above it.
    const headOthers = (entry: GrnEntry) => {
      if (!entry.other || othersHeaded) return;
      othersHeaded = true;
      prevOpen = false;
      out.push({ kind: 'others', key: 'other-customers' });
    };
    for (const entry of entries) {
      const read = lotsOf[entry.id];
      if (read?.status === 'loaded' && read.lots.length === 0) continue;
      if (needle) {
        if (read?.status !== 'loaded') continue;
        const matching = read.lots.filter(
          (lot) => lot.item_name.toLowerCase().includes(needle) || (lot.package_mark ?? '').toLowerCase().includes(needle)
        );
        if (matching.length === 0) continue;
        headOthers(entry);
        out.push({ kind: 'grn', key: entry.id, entry, open: true, alone: false, afterOpen: prevOpen });
        out.push({ kind: 'head', key: `${entry.id}:head`, entry, all: read.lots });
        matching.forEach((lot, at) =>
          out.push({ kind: 'lot', key: `${entry.id}:${lot.id}`, entry, grn: read.grn, lot, all: read.lots, first: at === 0 })
        );
        out.push({ kind: 'view', key: `${entry.id}:view`, entry });
        prevOpen = true;
        continue;
      }
      const isOpen = open[entry.id] ?? onlyMatch === entry.id;
      const shown = isOpen && read?.status === 'loaded' ? read.lots : [];
      headOthers(entry);
      out.push({ kind: 'grn', key: entry.id, entry, open: isOpen, alone: !isOpen, afterOpen: prevOpen });
      if (read?.status === 'loaded') {
        if (shown.length > 0) out.push({ kind: 'head', key: `${entry.id}:head`, entry, all: read.lots });
        shown.forEach((lot, at) =>
          out.push({ kind: 'lot', key: `${entry.id}:${lot.id}`, entry, grn: read.grn, lot, all: read.lots, first: at === 0 })
        );
      } else if (isOpen) {
        out.push({ kind: 'state', key: `${entry.id}:state`, entry, status: read?.status === 'failed' ? 'failed' : 'loading' });
      }
      if (isOpen) out.push({ kind: 'view', key: `${entry.id}:view`, entry });
      prevOpen = isOpen;
    }
    return out;
  }, [entries, lotsOf, open, needle, onlyMatch]);

  // The hidden measuring pass for the lots tables on show (WH-470): `measured` changes when it has stored new widths, which
  // redraws the lot rows (MemoRow compares it) once; a table stays invisible until its GRN's texts are measured.
  const { fontScale } = useWindowDimensions();
  const measureScale = Math.max(1, fontScale || 1);
  const [measured, setMeasured] = useState(0);
  useEffect(() => {
    measureScaleRef.current = measureScale;
  }, [measureScale]);
  const bumpMeasured = useCallback(() => {
    setMeasured((count) => count + 1);
    settleIncoming();
  }, [settleIncoming]);
  // Lots read again quietly (WH-469) are measured here too, before they replace the kept ones on show.
  const incomingLots = useMemo(
    () => Object.values(incoming).flatMap((value) => (value.status === 'loaded' ? [value.lots] : [])),
    [incoming]
  );
  const wanted = useMemo(
    () =>
      jobsFor(
        [...rows.flatMap((one) => (one.kind === 'head' ? [one.all] : [])), ...incomingLots],
        measureScale,
        getLanguage()
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `measured` signals new widths in the module's store, which settle open jobs
    [rows, incomingLots, measureScale, measured]
  );


  /** The one lot of a GRN that has exactly one, which the quick add can choose; none while loading, failed, several, or added. */
  const soloOf = (grnId: string): { grn: GRNDetailHeader; lot: GRNDetailItem } | null => {
    const read = lotsOf[grnId];
    if (read?.status !== 'loaded' || read.lots.length !== 1 || addedLotIds.includes(read.lots[0].id)) return null;
    return { grn: read.grn, lot: read.lots[0] };
  };

  // A row or pill that left the list's data forgets its first-drawn and finger-down times (see the guard above).
  useEffect(() => {
    const present = new Set<string>();
    for (const row of rows) {
      if (row.kind === 'lot') present.add(`lot:${row.lot.id}`);
      else if (row.kind === 'grn' && !row.open) {
        const solo = soloOf(row.entry.id);
        if (solo) present.add(`add:${solo.lot.id}`);
      }
    }
    for (const map of [drawnAt.current, fingerDownAt.current]) {
      for (const key of [...map.keys()]) if (!present.has(key)) map.delete(key);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- soloOf only reads lotsOf and addedLotIds, both listed
  }, [rows, lotsOf, addedLotIds]);

  const clearPendingReveal = useCallback(() => {
    pendingReveal.current = null;
    if (revealRafRef.current !== null) {
      cancelAnimationFrame(revealRafRef.current);
      revealRafRef.current = null;
    }
  }, []);

  const tryReveal = useCallback(() => {
    const target = pendingReveal.current;
    if (!target) return;

    const currentRows = rowsRef.current;
    const grnIndex = currentRows.findIndex((row) => row.kind === 'grn' && row.entry.id === target.grnId);
    if (grnIndex < 0) {
      if (target.committed) clearPendingReveal();
      return;
    }
    const grnRow = currentRows[grnIndex];
    if (grnRow?.kind !== 'grn' || !grnRow.open) {
      if (target.committed) clearPendingReveal();
      return;
    }

    const read = lotsOfRef.current[target.grnId];
    if (!read || read === target.failedRef) return;
    if (read.status === 'failed' || read.lots.length === 0) {
      clearPendingReveal();
      return;
    }

    const cardLots: Row[] = [];
    for (let i = grnIndex + 1; i < currentRows.length; i++) {
      const row = currentRows[i];
      if ((row?.kind === 'head' || row?.kind === 'lot' || row?.kind === 'state' || row?.kind === 'view') && row.entry.id === target.grnId) {
        cardLots.push(row);
      } else {
        break;
      }
    }
    if (cardLots.length === 0) return;

    const headerLayout = cellLayouts.current.get(grnRow.key);
    const viewportHeight = viewportHeightRef.current;
    if (!headerLayout || viewportHeight <= 0) return;

    const cardTop = grnRow.afterOpen ? Math.max(0, headerLayout.y - space.lg) : headerLayout.y;
    const lastLot = cardLots[cardLots.length - 1];
    const lastLotLayout = lastLot ? cellLayouts.current.get(lastLot.key) : undefined;

    let cardBottom: number | null = null;
    if (lastLotLayout) {
      cardBottom = lastLotLayout.y + lastLotLayout.height;
    } else {
      let maxBottom = -Infinity;
      for (const lotRow of cardLots) {
        const layoutInfo = cellLayouts.current.get(lotRow.key);
        if (layoutInfo) {
          maxBottom = Math.max(maxBottom, layoutInfo.y + layoutInfo.height);
        }
      }
      if (maxBottom - cardTop >= viewportHeight) {
        cardBottom = maxBottom;
      }
    }
    if (cardBottom === null) return;

    const offset = revealExpandedCardOffset({
      cardTop,
      cardBottom,
      scrollOffset: scrollOffsetRef.current,
      viewportHeight,
    });
    if (offset === null) {
      clearPendingReveal();
      return;
    }

    if (
      contentHeightRef.current > 0 &&
      contentHeightRef.current < Math.min(cardBottom, offset + viewportHeight) - REVEAL_EPS
    ) {
      return;
    }

    clearPendingReveal();
    listRef.current?.scrollToOffset({ offset, animated: !reduceMotionRef.current });
  }, [clearPendingReveal]);

  /** A tap on an edge arrow: one page (80 % of the visible list) down or up, stopping at the list's end or start. */
  /** The held scroll bar asks for this offset: the list follows at once, no animation. */
  const scrollListTo = useCallback((offset: number) => {
    restoreOffset.current = null;
    listRef.current?.scrollToOffset({ offset, animated: false });
  }, []);

  const scrollByPage = useCallback(
    (direction: 1 | -1) => {
      restoreOffset.current = null;
      const maxOffset = Math.max(0, contentHeightRef.current - viewportHeightRef.current);
      const target = scrollOffsetRef.current + direction * viewportHeightRef.current * EDGE_PAGE_SHARE;
      clearPendingReveal();
      listRef.current?.scrollToOffset({ offset: Math.min(maxOffset, Math.max(0, target)), animated: !reduceMotionRef.current });
    },
    [clearPendingReveal]
  );

  /**
   * Back from "View GRN" (WH-469): moves the list to its kept offset, or as near as the list drawn so far reaches; done once
   * the offset is reached, or as soon as the person scrolls or taps an edge arrow.
   */
  const continueRestore = useCallback(() => {
    const wantedOffset = restoreOffset.current;
    const viewportHeight = viewportHeightRef.current;
    if (wantedOffset === null || viewportHeight <= 0 || contentHeightRef.current <= 0) return;
    const reachable = Math.min(wantedOffset, Math.max(0, contentHeightRef.current - viewportHeight));
    if (reachable >= wantedOffset - RESTORE_EPS) restoreOffset.current = null;
    listRef.current?.scrollToOffset({ offset: reachable, animated: false });
  }, []);
  const stopRestore = useCallback(() => {
    restoreOffset.current = null;
  }, []);

  const scheduleReveal = useCallback(() => {
    if (!pendingReveal.current) return;
    if (revealRafRef.current !== null) {
      cancelAnimationFrame(revealRafRef.current);
    }
    revealRafRef.current = requestAnimationFrame(() => {
      revealRafRef.current = null;
      tryReveal();
    });
  }, [tryReveal]);

  const reportCellLayout = useCallback(
    (key: string, y: number, height: number) => {
      cellLayouts.current.set(key, { y, height });
      const target = pendingReveal.current;
      if (target && (key === target.grnId || key.startsWith(`${target.grnId}:`))) {
        scheduleReveal();
      }
    },
    [scheduleReveal]
  );

  useEffect(() => {
    lotsOfRef.current = lotsOf;
    if (pendingReveal.current) scheduleReveal();
  }, [lotsOf, scheduleReveal]);

  useEffect(() => {
    clearPendingReveal();
  }, [query, needle, letters, clearPendingReveal]);

  useEffect(() => {
    rowsRef.current = rows;
    const presentKeys = new Set(rows.map((row) => row.key));
    for (const key of [...cellLayouts.current.keys()]) {
      if (!presentKeys.has(key)) cellLayouts.current.delete(key);
    }
    const target = pendingReveal.current;
    if (target) {
      const targetRow = rows.find((row) => row.kind === 'grn' && row.entry.id === target.grnId);
      if (targetRow?.kind === 'grn' && targetRow.open) {
        target.committed = true;
      }
      scheduleReveal();
    }
  }, [rows, scheduleReveal]);

  useEffect(() => () => clearPendingReveal(), [clearPendingReveal]);

  const toggle = (entry: GrnEntry) => {
    // A tap on a GRN header never chooses a lot (WH-459). Before the lots are read it is remembered as "open"; a failed
    // read is tried again. A kept offset not reached yet is given up: the reveal of this card moves the list now.
    restoreOffset.current = null;
    const read = lotsOf[entry.id];
    const wasOpen = open[entry.id] ?? onlyMatch === entry.id;
    if (!read) {
      pendingReveal.current = { grnId: entry.id, committed: false, failedRef: null };
      setOpen((prev) => ({ ...prev, [entry.id]: true }));
      return;
    }
    if (!wasOpen) {
      pendingReveal.current = {
        grnId: entry.id,
        committed: false,
        failedRef: read.status === 'failed' ? read : null,
      };
    } else {
      clearPendingReveal();
    }
    setOpen((prev) => ({ ...prev, [entry.id]: !(prev[entry.id] ?? onlyMatch === entry.id) }));
    // A failed read is tried again; so are kept lots not read again yet (WH-469), quietly.
    if (read.status === 'failed' || staleLots.current.has(entry.id)) void readLots([entry], request.current);
  };

  const viewGrn = (entry: GrnEntry) => {
    // Kept before the sheet closes: closing hides the keyboard, which would clear the typed text (WH-469).
    onKeep({
      customerId,
      entries,
      defaults,
      lotsOf,
      prefixes,
      open,
      query,
      anchor,
      letters,
      text,
      offset: scrollOffsetRef.current,
      settled: !loading && !failed,
    });
    onLeftForGrn?.();
    onClose();
    router.push(`/grn-details/${entry.id}` as Href);
  };

  // A memoised row (WH-466) keeps the closures of the render that drew it, and `toggle` and `viewGrn` read state its
  // comparator does not watch (pad or keyboard, typed text, the search and its sole match, loading): the row calls them
  // through this ref, so a press uses the latest ones (WH-469). The other handlers a row calls read only refs and props.
  const latest = useRef({ toggle, viewGrn });
  useEffect(() => {
    latest.current = { toggle, viewGrn };
  });

  const drawRow = (item: Row): React.ReactElement => {
    if (item.kind === 'others') {
      return <SectionHeader title={tr('dispatch.items.otherCustomers')} testID="choose-goods-other-customers" />;
    }
    if (item.kind === 'grn') {
      const read = lotsOf[item.entry.id];
      const number = formatIdentifier(item.entry.gr_no);
      // A closed GRN with exactly one lot (not yet on the dispatch) carries the Quick add pill (WH-459, point 24).
      const solo = !item.open ? soloOf(item.entry.id) : null;
      const holds = read?.status === 'loaded' ? holdsText(read.lots) : null;
      const title = tr('dispatch.grnSheet.grnNumbered', { number });
      return (
        <View
          style={[
            styles.grnCard,
            item.alone && styles.cardBottom,
            item.alone && !item.open && styles.cardClosedEnd,
            item.open && styles.cardOpen,
            item.afterOpen && styles.cardAfterOpen,
            item.open && !item.afterOpen && styles.cardOpenSetApart,
          ]}
        >
          <GrnHeaderRow
            entry={item.entry}
            open={item.open}
            number={number}
            title={title}
            holds={holds}
            needle={needle}
            hasChevron={Boolean(read)}
            quickAdd={solo}
            stacked={stacked}
            onToggle={() => latest.current.toggle(item.entry)}
            onViewGrn={() => latest.current.viewGrn(item.entry)}
            onQuickAddLayout={markDrawn}
            onQuickAddPressIn={fingerDown}
            onQuickAddPressOut={fingerUp}
            onQuickAddPress={chooseLot}
            isQuickAddPressedLook={pressedLook}
          />
        </View>
      );
    }
    if (item.kind === 'state') {
      const entry = item.entry;
      return (
        <View style={styles.lotCard}>
          {item.status === 'failed' ? (
            <Pressable
              onPress={() => void readLots([entry], request.current)}
              style={({ pressed }) => [styles.lotRow, pressed && styles.rowPressed]}
              accessibilityRole="button"
              accessibilityLabel={`${tr('dispatch.grnSheet.loadFailed')}. ${tr('common.retry')}`}
            >
              <Text style={styles.secondary}>{tr('dispatch.grnSheet.loadFailed')}</Text>
            </Pressable>
          ) : (
            <View style={styles.lotRow}>
              <ActivityIndicator size="small" color={t.brand.tint} style={styles.rowSpinner} />
            </View>
          )}
        </View>
      );
    }
    if (item.kind === 'view') {
      const entry = item.entry;
      return (
        <View style={[styles.lotCard, styles.cardBottom, styles.cardOpenEnd]}>
          <ViewGrnRow
            label={tr('dispatch.grnSheet.viewGrnNumbered', { number: formatIdentifier(entry.gr_no) })}
            onPress={() => latest.current.viewGrn(entry)}
          />
        </View>
      );
    }
    if (item.kind === 'head') {
      // The heading row is not a stop for the screen reader: every lot row reads its own full sentence.
      return (
        <View style={styles.lotCard} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <LotTable part="head" measured={measured} all={item.all} needle={needle} />
        </View>
      );
    }
    const { lot, grn } = item;
    const added = addedLotIds.includes(lot.id);
    const chosen = lot.id === currentLotId;
    return (
      <View
        style={[styles.lotCard, !item.first && styles.lotRule, added && styles.disabled]}
        onLayout={() => markDrawn(`lot:${lot.id}`)}
      >
        <LotTable
          part="row"
          measured={measured}
          lot={lot}
          grn={grn}
          all={item.all}
          needle={needle}
          added={added}
          chosen={chosen}
          onPressIn={fingerDown}
          onPressOut={fingerUp}
          pressedLook={pressedLook}
          onChoose={(chosenGrn, chosenLot) => chooseLot(`lot:${chosenLot.id}`, chosenGrn, chosenLot)}
        />
        {chosen && <View style={styles.lotBar} pointerEvents="none" />}
      </View>
    );
  };

  const renderRow = ({ item }: { item: Row }) => (
    <MemoRow
      item={item}
      read={item.kind === 'grn' ? lotsOf[item.entry.id] : undefined}
      addedLotIds={addedLotIds}
      currentLotId={currentLotId}
      needle={needle}
      stacked={stacked}
      measured={measured}
      styles={styles}
      tokens={t}
      onSelect={onSelect}
      onClose={onClose}
      render={drawRow}
    />
  );

  const pad = (keys: string[]) => (
    <View style={styles.padRow}>
      {keys.map((key) => (
        <Pressable
          key={key}
          style={({ pressed }) => [styles.key, pressed && styles.keyPressed]}
          onPress={() => typeKey(key)}
          accessibilityRole="button"
          accessibilityLabel={tr('dispatch.grnSheet.enterDigit', { digit: key })}
        >
          <Text style={styles.keyText}>{key}</Text>
        </Pressable>
      ))}
    </View>
  );

  const showEdges = rows.length > 0 && !loading && !failed;

  const empty = loading ? (
    <View style={styles.emptyBox}>
      <ActivityIndicator size="large" color={t.brand.tint} />
      <Text style={styles.emptySub}>{query ? tr('dispatch.grnSheet.searching') : tr('dispatch.grnSheet.loading')}</Text>
    </View>
  ) : failed ? (
    <View style={styles.emptyBox}>
      <Icon name="alert-circle-outline" size={iconSize.hero} color={t.status.negative.text} />
      <Text style={styles.emptyTitle}>{tr('dispatch.grnSheet.loadFailed')}</Text>
      <Pressable
        onPress={() => void (query ? search(query, anchor) : load())}
        style={({ pressed }) => [styles.retry, pressed && styles.keyPressed]}
        accessibilityRole="button"
        accessibilityLabel={tr('common.retry')}
      >
        <Text style={styles.retryText}>{tr('common.retry')}</Text>
      </Pressable>
    </View>
  ) : !customerId ? (
    <View style={styles.emptyBox}>
      <Icon name="account-outline" size={iconSize.hero} color={t.icon.secondary} />
      <Text style={styles.emptyTitle}>{tr('dispatch.grnSheet.noCustomerTitle')}</Text>
      <Text style={styles.emptySub}>{tr('dispatch.grnSheet.noCustomerMessage')}</Text>
    </View>
  ) : query || needle ? (
    <View style={styles.emptyBox}>
      <Icon name="magnify" size={iconSize.hero} color={t.icon.secondary} />
      <Text style={styles.emptyTitle}>{tr('dispatch.grnSheet.noMatchTitle')}</Text>
      <Text style={styles.emptySub}>{tr('dispatch.grnSheet.noMatchMessage')}</Text>
    </View>
  ) : (
    <View style={styles.emptyBox}>
      <Icon name="package-variant-closed" size={iconSize.hero} color={t.icon.secondary} />
      <Text style={styles.emptyTitle}>{tr('dispatch.grnSheet.noStockTitle')}</Text>
      <Text style={styles.emptySub}>{tr('dispatch.grnSheet.noStockMessage')}</Text>
    </View>
  );

  return (
    <>
      <GestureHandlerRootView style={styles.root}>
        <KeyboardAvoidingView style={styles.root} behavior="padding" keyboardVerticalOffset={-insets.bottom}>
          <View style={styles.sheet} accessibilityViewIsModal>
            {wanted.length > 0 ? <LotMeasurer jobs={wanted} onDone={bumpMeasured} /> : null}
            <View style={[styles.header, { paddingTop: insets.top }]}>
              <Text style={styles.headerTitle} accessibilityRole="header">{tr('dispatch.items.chooseGoods')}</Text>
              <Pressable
                onPress={onClose}
                style={({ pressed }) => [styles.close, pressed && styles.keyPressed]}
                accessibilityRole="button"
                accessibilityLabel={tr('common.close')}
              >
                <Icon name="close" size={iconSize.lg} color={t.icon.primary} />
              </Pressable>
            </View>

            <View style={styles.listArea}>
              <CellLayoutContext.Provider value={reportCellLayout}>
                <FlatList
                  ref={listRef}
                  data={rows}
                  renderItem={renderRow}
                  keyExtractor={(row) => row.key}
                  CellRendererComponent={MeasuredCell}
                  ListEmptyComponent={empty}
                  style={styles.list}
                  contentContainerStyle={styles.listContent}
                  keyboardShouldPersistTaps="handled"
                  initialNumToRender={INITIAL_ROWS}
                  maxToRenderPerBatch={ROWS_PER_BATCH}
                  scrollEventThrottle={16}
                  onScroll={(e) => {
                    scrollOffsetRef.current = e.nativeEvent.contentOffset.y;
                    updateEdges();
                  }}
                  onScrollBeginDrag={() => {
                    stopRestore();
                    clearPendingReveal();
                  }}
                  showsVerticalScrollIndicator={false}
                  onLayout={(e) => {
                    viewportHeightRef.current = e.nativeEvent.layout.height;
                    updateEdges();
                    continueRestore();
                    if (pendingReveal.current) scheduleReveal();
                  }}
                  onContentSizeChange={(_w, h) => {
                    contentHeightRef.current = h;
                    updateEdges();
                    continueRestore();
                    if (pendingReveal.current) scheduleReveal();
                  }}
                />
              </CellLayoutContext.Provider>
              <LinearGradient
                colors={shadowColors}
                start={{ x: 0, y: 0 }}
                end={{ x: 0, y: 1 }}
                style={styles.topShadow}
                pointerEvents="none"
                accessible={false}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              />
              <LinearGradient
                colors={shadowColors}
                start={{ x: 0, y: 1 }}
                end={{ x: 0, y: 0 }}
                style={styles.bottomShadow}
                pointerEvents="none"
                accessible={false}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              />
              <EdgeArrows ref={edgesRef} showEdges={showEdges} onPress={scrollByPage} onHold={clearPendingReveal} onDragTo={scrollListTo} />
            </View>

            <View style={[styles.bottomDock, { paddingBottom: insets.bottom }]}>
              {rows.length > 0 && (
                <View style={styles.hint}>
                  <Icon name="gesture-swipe-left" size={iconSize.sm} color={t.icon.secondary} />
                  <Text style={styles.hintText}>{tr('dispatch.items.goodsHint')}</Text>
                </View>
              )}

              {letters ? (
                <View style={styles.searchRow}>
                  <SheetSearchField
                    ref={lettersInputRef}
                    style={styles.searchFlex}
                    value={text}
                    onChangeText={setText}
                    placeholder={tr('dispatch.items.searchGoods')}
                    onClear={clearSearch}
                    inputProps={{ autoFocus: true, autoCapitalize: 'none', autoCorrect: false, returnKeyType: 'search' }}
                  />
                  {/* Back to the number pad */}
                  <Pressable
                    style={({ pressed }) => [styles.key, styles.dialpadKey, pressed && styles.keyPressed]}
                    onPress={() => {
                      Keyboard.dismiss();
                      setText('');
                      setLetters(false);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={tr('dispatch.items.padNumbers')}
                    testID="choose-goods-dialpad"
                  >
                    <Icon name="dialpad" size={iconSize.md} color={t.icon.primary} />
                  </Pressable>
                </View>
              ) : (
                <>
                  <SheetSearchField
                    style={styles.search}
                    value={query}
                    placeholder={tr('dispatch.items.searchGoods')}
                    displayLabel={query ? tr('dispatch.grnSheet.searchLabel', { query }) : tr('dispatch.grnSheet.searchEmptyLabel')}
                    onClear={clearSearch}
                  />
                  <View style={styles.pad}>
                    {pad(DIGITS_FIRST)}
                    {pad(DIGITS_SECOND)}
                    <View style={styles.padRow}>
                      {prefixes.map((item) => (
                        <Pressable
                          key={item.prefix}
                          style={({ pressed }) => [styles.key, styles.prefixKey, pressed && styles.keyPressed]}
                          onPress={() => tapPrefix(item.prefix)}
                          accessibilityRole="button"
                          accessibilityLabel={tr('dispatch.grnSheet.usePrefix', { prefix: item.prefix, count: item.grnCount })}
                        >
                          <Text style={[styles.keyText, styles.prefixText]} numberOfLines={1}>{item.prefix}</Text>
                        </Pressable>
                      ))}
                      <Pressable
                        style={({ pressed }) => [styles.key, pressed && styles.keyPressed]}
                        onPress={() => {
                          if (query) void search('', '');
                          setLetters(true);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={tr('dispatch.items.padLetters')}
                        testID="choose-goods-abc"
                      >
                        <Text style={styles.keyText}>abc</Text>
                      </Pressable>
                      <Pressable
                        style={({ pressed }) => [styles.key, pressed && styles.keyPressed]}
                        onPress={backspace}
                        accessibilityRole="button"
                        accessibilityLabel={tr('dispatch.grnSheet.deleteLast')}
                      >
                        <Icon name="backspace-outline" size={iconSize.md} color={t.icon.primary} />
                      </Pressable>
                    </View>
                  </View>
                </>
              )}
            </View>
          </View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </>
  );
}

const makeStyles = (t: ThemeTokens) => {
  const dark = t.mode === 'dark';
  return {
    root: { flex: 1 },
    sheet: { flex: 1, backgroundColor: t.background.grouped },
    header: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      paddingLeft: layout.marginCompact,
      paddingRight: space.xs,
      backgroundColor: dark ? t.table.insetFill : t.surface.sheet,
      borderBottomWidth: 1,
      borderBottomColor: dark ? t.table.separator : t.border.separator,
      zIndex: 2,
      ...t.shadow[3],
    },
    headerTitle: { ...typography.headline, flex: 1, color: t.text.primary },
    close: { width: touchTarget, height: touchTarget, alignItems: 'center' as const, justifyContent: 'center' as const, borderRadius: radius.pill },
    listArea: { flex: 1, zIndex: 0, backgroundColor: t.background.grouped },
    list: { flex: 1, backgroundColor: t.background.grouped },
    listContent: {
      flexGrow: 1,
      paddingTop: listPadding(dark).top,
      paddingBottom: listPadding(dark).bottom,
      paddingRight: listPadding(dark).right,
    },
    topShadow: { position: 'absolute' as const, top: 0, left: 0, right: 0, height: dark ? space.xl : space.md },
    edgeRail: {
      position: 'absolute' as const,
      top: 0,
      bottom: 0,
      right: 0,
      width: EDGE_TAP_WIDTH,
    },
    edgeTrack: {
      position: 'absolute' as const,
      top: EDGE_BAR_INSET,
      bottom: EDGE_BAR_INSET,
      borderRadius: radius.pill,
      backgroundColor: t.border.separator,
    },
    edgeThumb: { alignSelf: 'stretch' as const, borderRadius: radius.pill },
    edgeGrip: { position: 'absolute' as const, top: touchTarget, bottom: touchTarget, right: 0, width: EDGE_TAP_WIDTH },
    edgeHitPress: {
      position: 'absolute' as const,
      right: 0,
      width: EDGE_TAP_WIDTH,
      height: touchTarget,
      paddingLeft: EDGE_TAP_WIDTH - EDGE_RAIL,
      alignItems: 'center' as const,
    },
    edgeHitTop: { top: 0, justifyContent: 'flex-start' as const, paddingTop: EDGE_ARROW_INSET },
    edgeHitBottom: { bottom: 0, justifyContent: 'flex-end' as const, paddingBottom: EDGE_ARROW_INSET },
    edgeInert: { opacity: EDGE_INERT_OPACITY },
    edgeArrowBox: {
      width: EDGE_ARROW_BOX,
      height: EDGE_ARROW_BOX,
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
    },
    bottomShadow: { position: 'absolute' as const, bottom: 0, left: 0, right: 0, height: dark ? space.xxl : space.lg },
  // One card per GRN, drawn per row of the flat list: the header row opens it (top corners round, and the bottom ones
  // too when no lots follow), the lot rows continue it, and the last lot closes it.
  // The right margin is the list's own right padding (it holds the scroll rail), so only the left one is set here.
  grnCard: {
    marginLeft: layout.marginCompact,
    marginTop: space.sm,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    // The outline's width is always reserved (in the card's own colour while closed), so opening a card moves nothing.
    borderTopWidth: OUTLINE,
    borderLeftWidth: OUTLINE,
    borderRightWidth: OUTLINE,
    borderColor: t.surface.card,
    overflow: 'hidden' as const,
    backgroundColor: t.surface.card,
  },
  lotCard: {
    marginLeft: layout.marginCompact,
    borderLeftWidth: OUTLINE,
    borderRightWidth: OUTLINE,
    borderColor: t.brand.subtleStrong,
    overflow: 'hidden' as const,
    backgroundColor: t.surface.card,
  },
  cardBottom: { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card },
  // An open card: tint outline, set apart by space.lg above and below. The next card's top margin drops to 0 (its
  // `afterOpen`), so the gap below an open card is this bottom margin alone.
  cardClosedEnd: { borderBottomWidth: OUTLINE },
  cardOpen: { borderColor: t.brand.subtleStrong },
  cardOpenEnd: { borderBottomWidth: OUTLINE, borderBottomColor: t.brand.subtleStrong, marginBottom: space.lg },
  cardOpenSetApart: { marginTop: space.lg },
  cardAfterOpen: { marginTop: 0 },
  // The lots table (WH-470): edge to edge in the card, no outline of its own (the card draws it), a hairline between lots.
  // The measuring pass: wide enough that no text wraps, invisible, out of the way of touches and the screen reader.
  measurer: { position: 'absolute' as const, top: 0, left: 0, width: 10000, opacity: 0 },
  lotTable: { borderWidth: 0, borderRadius: 0 },
  // The table of a GRN whose text is still being measured: laid out, not yet shown (no flicker of a wrong layout).
  lotPending: { opacity: 0 },
  lotTableRow: { paddingVertical: space.sm },
  lotChosen: { backgroundColor: t.surface.selected },
  lotRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.table.divider },
  leftUnder: { alignSelf: 'flex-end' as const },
  // The second lines (weight, rack): the smaller size, fixed (no auto-shrink), text.secondary.
  rack: { ...typography.footnote, color: t.text.secondary },
  // The chosen lot's bar, at the card's left edge, over the row's padding so the text stays where it is.
  lotBar: {
    position: 'absolute' as const,
    top: 0,
    bottom: 0,
    left: 0,
    width: CHOSEN_BAR,
    backgroundColor: t.brand.tint,
  },
  grnRowOpen: { backgroundColor: t.brand.subtle },
  grnRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: touchTarget + space.lg,
    paddingLeft: layout.marginCompact,
    paddingRight: space.sm,
    paddingVertical: space.sm,
    gap: space.sm,
    backgroundColor: t.surface.card,
  },
  grnRowSplit: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: touchTarget + space.lg,
    paddingLeft: layout.marginCompact,
    paddingRight: space.sm,
    gap: space.sm,
    backgroundColor: t.surface.card,
  },
  grnHeaderMain: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    alignSelf: 'stretch' as const,
    paddingVertical: space.sm,
    justifyContent: 'center' as const,
  },
  chevronArea: {
    alignSelf: 'stretch' as const,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    flexShrink: 0,
  },
  grnRowStacked: {
    paddingHorizontal: layout.marginCompact,
    paddingVertical: space.sm,
    backgroundColor: t.surface.card,
  },
  grnStackedTop: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
  },
  quickAddTarget: {
    minHeight: touchTarget,
    minWidth: touchTarget,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    flexShrink: 0,
  },
  quickAddStacked: {
    alignSelf: 'flex-start' as const,
    alignItems: 'flex-start' as const,
    marginTop: space.xs,
  },
  quickAddPill: {
    minHeight: 32,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    backgroundColor: t.brand.subtle,
    borderWidth: 1,
    borderColor: t.brand.subtleStrong,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    overflow: 'hidden' as const,
  },
  quickAddPillPressed: { backgroundColor: t.interaction.pressedOverlay },
  quickAddPillText: { ...typography.footnote, fontWeight: fontWeight.semibold, color: t.brand.tint },
  rowText: { gap: space.xxs },
  rowTextFlex: { flex: 1, minWidth: 0 },
  rowSpinner: { alignSelf: 'flex-start' as const },
  rowPressed: { backgroundColor: t.surface.cardPressed },
  grnTitle: { ...typography.headline, color: t.text.primary, fontVariant: ['tabular-nums' as const] },
  owner: { ...typography.footnote, color: t.text.secondary },
  secondary: { ...typography.subhead, color: t.text.secondary },
  lotRow: {
    minHeight: touchTarget,
    justifyContent: 'center' as const,
    gap: space.xxs,
    paddingHorizontal: layout.marginCompact,
    paddingVertical: space.sm,
    backgroundColor: t.surface.card,
  },
  bold: { fontWeight: fontWeight.bold },
  disabled: { opacity: t.interaction.disabledOpacity },
  // "View GRN" row at the bottom of an open card: `space.sm` above and below, the button at the right.
  viewGrnRow: { flexDirection: 'row' as const, justifyContent: 'flex-end' as const, paddingVertical: space.sm, paddingHorizontal: space.sm },
  viewGrnButton: {
    minHeight: touchTarget,
    minWidth: touchTarget,
    paddingHorizontal: space.md,
    borderRadius: radius.button,
    flexDirection: 'row' as const,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    gap: space.xs,
  },
  viewGrnButtonPressed: { backgroundColor: t.brand.subtle },
  viewGrnText: { ...typography.subhead, fontWeight: fontWeight.semibold, color: t.brand.tint },
  bottomDock: {
    backgroundColor: dark ? t.table.insetFill : t.surface.sheet,
    borderTopWidth: 1,
    borderTopColor: dark ? t.table.separator : t.border.separator,
    zIndex: 2,
    ...t.shadow[4],
    shadowOffset: { width: 0, height: -4 },
  },
  hint: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.s6,
    paddingHorizontal: layout.marginCompact,
    paddingVertical: space.sm,
  },
  hintText: { ...typography.footnote, flex: 1, color: t.table.headerText },
  search: { marginHorizontal: layout.marginCompact, marginVertical: space.sm },
  searchRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    marginHorizontal: layout.marginCompact,
    marginVertical: space.sm,
  },
  searchFlex: { flex: 1 },
  dialpadKey: { flex: 0, width: touchTarget },
  pad: { paddingHorizontal: layout.marginCompact, paddingBottom: space.sm, gap: space.sm },
  padRow: { flexDirection: 'row' as const, gap: space.sm },
  key: {
    flex: 1,
    minWidth: touchTarget,
    minHeight: touchTarget,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: dark ? t.table.outline : t.border.button,
    backgroundColor: dark ? t.surface.cardActive : t.surface.card,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  keyPressed: { backgroundColor: t.brand.subtle },
  keyText: { ...typography.callout, fontWeight: fontWeight.semibold, color: t.text.primary },
  prefixKey: { backgroundColor: t.brand.subtle, borderColor: t.brand.subtle },
  prefixText: { color: t.brand.tint },
  emptyBox: { flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const, padding: space.huge, gap: space.sm },
  emptyTitle: { ...typography.title3, color: t.text.primary, textAlign: 'center' as const },
  emptySub: { ...typography.subhead, color: t.text.secondary, textAlign: 'center' as const },
  retry: {
    minHeight: touchTarget,
    paddingHorizontal: space.lg,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: t.border.button,
    justifyContent: 'center' as const,
  },
  retryText: { ...typography.callout, color: t.brand.tint },
  };
};

export default ChooseGoodsSheet;
