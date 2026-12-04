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
 * The page keeps its own Back guards (`onBack`), `gestureEnabled` and hardware Back. The tab is the screen's heading.
 */

import React, { useState } from 'react';
import { View, Text, type BoxShadowValue, type LayoutRectangle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { HeaderBackButton } from '@/components/ui/HeaderBackButton';
import { Button } from '@/components/ui/Button';
import { fontWeight, radius, space, touchTarget, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';

/** Which document's colour the card takes. */
export type DocumentKind = keyof ThemeTokens['documentTint'];

/** Width of the card's edge line (the summary's top line is the same width, in each hero header). */
export const CARD_EDGE = 1;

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
  /** The action at the end (Edit); without one, an empty room of the same width keeps the tab centred. */
  endAction?: DocumentCardTopAction | null;
  /** Strips or notices between the tab and the summary. */
  between?: React.ReactNode;
  /** The card's body: the page's summary (hero header), in the same colour. */
  summary: React.ReactNode;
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
  // Inside the summary's own tree, over its top edge line between the tab's two side lines: head and body join with
  // no line. Taller than the line, in the summary's own colour, so pixel rounding cannot leave a sliver of it.
  joinCover: { position: 'absolute' as const, top: 0, height: space.xxs },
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

export function DocumentCardTop({ kind, onBack, titleLine, subtitle, headingLabel, endAction, between, summary }: DocumentCardTopProps) {
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();
  // The document's colour: the tab and the join are filled with it, the tab's text uses its text colours.
  const tint = useTokens().documentTint[kind];
  const tabFill = { backgroundColor: tint.background };
  // The natural width of the end action's word, which can make the two squares larger than touchTarget.
  const [endWordWidth, setEndWordWidth] = useState(0);
  // Where the card's two parts are drawn, so its shadow can be laid behind both.
  const [headRowFrame, setHeadRowFrame] = useState<LayoutRectangle | null>(null);
  const [tabFrame, setTabFrame] = useState<LayoutRectangle | null>(null);
  const [summaryFrame, setSummaryFrame] = useState<LayoutRectangle | null>(null);

  // Back and the end action stand in equal squares: touchTarget, or the word with space.xs each side where that is wider.
  const squareSide = endAction ? Math.max(touchTarget, Math.ceil(endWordWidth) + 2 * space.xs) : touchTarget;
  const squareSize = { width: squareSide, height: squareSide, minWidth: squareSide, minHeight: squareSide };
  // Where the tab stands on the summary (nothing between them), the summary's top line goes from under the tab's left
  // side line to under its right one; it stays beside the tab and meets the side lines.
  const tabLeft = headRowFrame && tabFrame ? headRowFrame.x + tabFrame.x : null;
  const tabJoinsSummary =
    headRowFrame && tabFrame && summaryFrame
      ? Math.abs(headRowFrame.y + tabFrame.y + tabFrame.height - summaryFrame.y) <= CARD_EDGE
      : false;
  const joinCover =
    tabJoinsSummary && tabFrame && summaryFrame && tabLeft !== null
      ? { left: tabLeft - summaryFrame.x + CARD_EDGE, width: Math.max(tabFrame.width - 2 * CARD_EDGE, 0) }
      : null;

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
      <View style={styles.headRow} onLayout={e => setHeadRowFrame(e.nativeEvent.layout)}>
        <HeaderBackButton style={[styles.square, squareSize]} onPress={onBack} />
        <View
          style={[styles.headerTab, tabFill]}
          onLayout={e => setTabFrame(e.nativeEvent.layout)}
          accessible
          accessibilityRole="header"
          accessibilityLabel={headingLabel}
        >
          <Text style={[styles.headerTitle, { color: tint.text }]} numberOfLines={2} maxFontSizeMultiplier={1.5}>
            {titleLine}
          </Text>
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
      {between}
      <View onLayout={e => setSummaryFrame(e.nativeEvent.layout)}>
        {summary}
        {joinCover ? (
          <View pointerEvents="none" style={[styles.joinCover, tabFill, { left: joinCover.left, width: joinCover.width }]} />
        ) : null}
      </View>
    </View>
  );
}
