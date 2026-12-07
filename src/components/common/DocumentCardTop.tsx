/**
 * DocumentCardTop: the top of a loaded GRN, dispatch or invoice details page, drawn by the page itself
 * (`headerShown: false`), since the native bar cannot let the summary's shadow reach up beside the title.
 *
 * Back and the end action (Edit) stand straight on a plain `surface.header` ground, each in a room of the same size
 * (no fill); between them the title's tab, the
 * head of one raised card in the document's colour (`documentTint`) whose body is the summary. The tab keeps space.sm
 * from each square and starts space.xs under the status bar. Anything passed as `between` (a strip, a notice) sits
 * between the tab and the summary; the card's edge then stays closed under the tab.
 *
 * The summary has no top edge line of its own: it is drawn here, outside the tab only, so no line can exist where
 * the tab joins the summary, and a strip in the card's colour straddles the join, so pixel rounding cannot leave a
 * gap there that shows the ground.
 *
 * The page keeps its own Back guards (`onBack`), `gestureEnabled` and hardware Back. The tab is the screen's heading.
 *
 * Reading order: the head row, what stands between, and the summary are each kept as one native view
 * (`collapsable={false}`). Otherwise their contents are flattened into one parent beside the card's own ground, which
 * spans them all, and Android orders that one row by left edge alone: the summary's figures came before and around the
 * title. Kept apart, they read Back, the title, Edit, then the summary (each summary keeps its own contents together).
 *
 * While the page's summary is folded (`fold`, documentFold.tsx; WH-478) the summary takes no room and is not read, and
 * a band of the card's colour, `space.sm` tall, stands in its place; with `foldedTag` the band holds that tag, so a
 * state that is not the normal one is never hidden.
 */

import React, { useState } from 'react';
import { View, Text, type BoxShadowValue, type LayoutRectangle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { DotLine } from '@/components/common/DetailTable';
import type { DocumentCardFold } from '@/components/common/documentFold';
import { HeaderBackButton } from '@/components/ui/HeaderBackButton';
import { Button } from '@/components/ui/Button';
import { listRefreshAccessibility } from '@/components/lists/listRefreshAccessibility';
import { fontWeight, layout, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';

/** Which document's colour the card takes. */
export type DocumentKind = keyof ThemeTokens['documentTint'];

/** Width of the card's edge line: the tab's top and sides, and the summary's top outside the tab. */
const CARD_EDGE = 1;

/** A theme shadow level as a box shadow: the token's offset, blur and colour at the token's opacity. */
export function boxShadowOf(level: ThemeTokens['shadow'][number]): BoxShadowValue {
  const alpha = Math.round(Math.max(0, Math.min(1, level.shadowOpacity)) * 255).toString(16).padStart(2, '0');
  return {
    offsetX: level.shadowOffset.width,
    offsetY: level.shadowOffset.height,
    blurRadius: level.shadowRadius,
    color: `${level.shadowColor}${alpha}`,
  };
}

export interface DocumentCardTopAction {
  /** The visible word (already translated). */
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}

export interface DocumentCardTopProps {
  kind: DocumentKind;
  /** Back's own press (a page's guards); omitted, Back goes back. */
  onBack?: () => void;
  /** The title's first line (title and date). */
  titleLine: string;
  /** The line under it (the customer); empty for none. */
  subtitle: string;
  /** What the heading says to a screen reader. */
  headingLabel: string;
  /** The page's refresh, offered as the heading's "Refresh" action to screen readers, which cannot pull (WH-515). */
  onRefresh?: () => void;
  /** The action at the end (Edit); without one, an empty room of the same width keeps the tab centred. */
  endAction?: DocumentCardTopAction | null;
  /** Strips or notices between the tab and the summary. */
  between?: React.ReactNode;
  /** The card's body: the page's summary (hero header), in the same colour. */
  summary: React.ReactNode;
  /** The page's folding summary (documentFold.tsx); without it the summary is always open. */
  fold?: DocumentCardFold;
  /** What the band holds while the summary is folded: the summary's status tag, where it is not the normal one. */
  foldedTag?: React.ReactElement | null;
}

const makeStyles = (t: ThemeTokens) => ({
  // A plain ground from the top of the screen, the status bar's strip included.
  cardTop: { backgroundColor: t.surface.header },
  headRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingHorizontal: space.sm,
    paddingTop: space.xs,
  },
  // The room of each control, with no fill: the arrow and the word stand straight on the ground. The side of both is
  // set where they are drawn (see squareSide).
  square: {
    paddingRight: 0,
    paddingHorizontal: 0,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    borderRadius: radius.field,
  },
  emptySquareRoom: { width: touchTarget },
  endSquareButton: {
    paddingHorizontal: space.xs,
    borderRadius: radius.field,
  },
  // An unseen copy of the end action's word in the button's own text style, free to take its natural width.
  endWordProbe: {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row' as const,
    opacity: 0,
  },
  endWord: { ...typography.callout, fontWeight: fontWeight.medium },
  headerTab: {
    flex: 1,
    alignSelf: 'stretch' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginHorizontal: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    // Where a shadow cannot show (dark theme), this edge line still raises the card off the ground.
    borderTopWidth: CARD_EDGE,
    borderLeftWidth: CARD_EDGE,
    borderRightWidth: CARD_EDGE,
    borderColor: t.border.separator,
  },
  // The tab's width and side lines, in the card's colour, reaching space.xxs into the tab and into the summary while
  // taking no room: whatever the pixel rounding of those two, the ground never shows between them.
  join: {
    height: 2 * space.xxs,
    marginVertical: -space.xxs,
    borderLeftWidth: CARD_EDGE,
    borderRightWidth: CARD_EDGE,
    borderColor: t.border.separator,
  },
  // The summary's top edge line, laid over its top; each end follows the card's rounded corner there.
  summaryEdge: {
    position: 'absolute' as const,
    top: 0,
    height: radius.card,
    borderTopWidth: CARD_EDGE,
    borderTopColor: t.border.separator,
  },
  summaryEdgeStart: { left: 0, borderTopLeftRadius: radius.card },
  summaryEdgeEnd: { right: 0, borderTopRightRadius: radius.card },
  // Over a band with no tag the edge is only as tall as the band, so both round their corners alike.
  summaryEdgeBand: { height: space.sm },
  // The folded summary keeps its own height inside (it is measured there) and takes no room.
  foldedAway: { height: 0, overflow: 'hidden' as const },
  band: {
    minHeight: space.sm,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
  },
  bandTagged: { paddingVertical: space.sm, paddingHorizontal: layout.marginCompact, alignItems: 'flex-start' as const },
  headerTitle: {
    fontSize: typography.headline.fontSize,
    fontWeight: typography.headline.fontWeight,
    textAlign: 'center' as const,
  },
  // The card's shadow, drawn behind both its parts so that neither part's shadow falls on the other.
  cardShadow: {
    position: 'absolute' as const,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    boxShadow: [boxShadowOf(t.shadow[3])],
  },
  headerSubtitle: {
    ...typography.caption1,
    textAlign: 'center' as const,
  },
});

export function DocumentCardTop({ kind, onBack, titleLine, subtitle, headingLabel, onRefresh, endAction, between, summary, fold, foldedTag }: DocumentCardTopProps) {
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();
  // The document's colour: the tab and its join with the summary are filled with it, the tab's text uses its text colours.
  const tint = useTokens().documentTint[kind];
  const tabFill = { backgroundColor: tint.background };
  // The natural width of the end action's word, which can make the two squares larger than touchTarget.
  const [endWordWidth, setEndWordWidth] = useState(0);
  // Where the card's two parts are drawn, so its shadow can be laid behind both.
  const [headRowFrame, setHeadRowFrame] = useState<LayoutRectangle | null>(null);
  const [tabFrame, setTabFrame] = useState<LayoutRectangle | null>(null);
  const [summaryFrame, setSummaryFrame] = useState<LayoutRectangle | null>(null);
  // The height of what stands between the tab and the summary; a strip that shows nothing has none.
  const [betweenHeight, setBetweenHeight] = useState(0);

  // Back and the end action stand in equal squares: touchTarget, or the word with space.xs each side where that is wider.
  const squareSide = endAction ? Math.max(touchTarget, Math.ceil(endWordWidth) + 2 * space.xs) : touchTarget;
  const squareSize = { width: squareSide, height: squareSide, minWidth: squareSide, minHeight: squareSide };
  const separated = Boolean(between) && betweenHeight > 0;
  const folded = fold?.folded === true;
  const edgeOfBand = folded && !foldedTag ? styles.summaryEdgeBand : null;
  // Where the tab stands on the summary: the summary's top line stops at the tab's side lines and meets them. Until
  // the tab is measured the summary has no top line, so there is never one under the tab.
  const tabSpan = !separated && headRowFrame && tabFrame ? { left: headRowFrame.x + tabFrame.x, width: tabFrame.width } : null;

  return (
    <View style={[styles.cardTop, { paddingTop: insets.top }]}>
      {/* The card's shadow, behind both of its parts. */}
      {headRowFrame && tabFrame ? (
        <View
          pointerEvents="none"
          style={[styles.cardShadow, { left: headRowFrame.x + tabFrame.x, top: headRowFrame.y + tabFrame.y, width: tabFrame.width, height: tabFrame.height }]}
        />
      ) : null}
      {summaryFrame ? (
        <View
          pointerEvents="none"
          style={[styles.cardShadow, { left: summaryFrame.x, top: summaryFrame.y, width: summaryFrame.width, height: summaryFrame.height }]}
        />
      ) : null}
      <View style={styles.headRow} collapsable={false} onLayout={e => setHeadRowFrame(e.nativeEvent.layout)}>
        <HeaderBackButton style={[styles.square, squareSize]} onPress={onBack} />
        <View
          style={[styles.headerTab, tabFill]}
          onLayout={e => setTabFrame(e.nativeEvent.layout)}
          accessible
          accessibilityRole="header"
          accessibilityLabel={headingLabel}
          {...(onRefresh ? listRefreshAccessibility(onRefresh) : null)}
        >
          {/* Where the title and date do not share a line, the " · " is dropped and the date alone goes below. */}
          <DotLine style={[styles.headerTitle, { color: tint.text }]} numberOfLines={2} maxFontSizeMultiplier={1.5} text={titleLine} />
          {subtitle ? (
            <Text style={[styles.headerSubtitle, { color: tint.textSecondary }]} numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={1.5}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {/* The end action is at the end of the top, so it can be reached from any tab. Without it, an empty square's room keeps the tab centred. */}
        {endAction ? (
          <View style={[styles.square, squareSize]}>
            <Button
              type="tertiary"
              testID={endAction.testID}
              onPress={endAction.onPress}
              disabled={endAction.disabled}
              accessibilityLabel={endAction.accessibilityLabel}
              style={{ ...styles.endSquareButton, ...squareSize }}
            >
              {endAction.label}
            </Button>
          </View>
        ) : (
          <View style={styles.emptySquareRoom} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden />
        )}
      </View>
      {/* Measured apart from the squares, so their side never feeds back into the measure. */}
      {endAction ? (
        <View style={styles.endWordProbe} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Text style={styles.endWord} numberOfLines={1} onLayout={e => setEndWordWidth(e.nativeEvent.layout.width)}>
            {endAction.label}
          </Text>
        </View>
      ) : null}
      {between ? <View collapsable={false} onLayout={e => setBetweenHeight(e.nativeEvent.layout.height)}>{between}</View> : null}
      {/* After the head row, so it is drawn over the tab's foot. */}
      {tabSpan ? <View pointerEvents="none" style={[styles.join, tabFill, { marginLeft: tabSpan.left, width: tabSpan.width }]} /> : null}
      <View collapsable={false} onLayout={e => setSummaryFrame(e.nativeEvent.layout)}>
        {/* Folded, the summary stays mounted and out of sight and of the screen-reader tree. */}
        <View
          collapsable={false}
          style={folded ? styles.foldedAway : null}
          pointerEvents={folded ? 'none' : 'auto'}
          accessibilityElementsHidden={folded}
          importantForAccessibility={folded ? 'no-hide-descendants' : 'auto'}
        >
          <View collapsable={false} onLayout={e => fold?.onSummaryHeight(e.nativeEvent.layout.height)}>{summary}</View>
        </View>
        {folded ? (
          <View collapsable={false} style={[styles.band, tabFill, foldedTag ? styles.bandTagged : null]} testID="document-fold-band">
            {foldedTag}
          </View>
        ) : null}
        {separated ? <View pointerEvents="none" style={[styles.summaryEdge, styles.summaryEdgeStart, styles.summaryEdgeEnd, edgeOfBand]} /> : null}
        {tabSpan ? (
          <>
            <View pointerEvents="none" style={[styles.summaryEdge, styles.summaryEdgeStart, edgeOfBand, { width: tabSpan.left + CARD_EDGE }]} />
            <View pointerEvents="none" style={[styles.summaryEdge, styles.summaryEdgeEnd, edgeOfBand, { left: tabSpan.left + tabSpan.width - CARD_EDGE }]} />
          </>
        ) : null}
      </View>
    </View>
  );
}
