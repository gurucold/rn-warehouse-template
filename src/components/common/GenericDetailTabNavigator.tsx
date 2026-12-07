/**
 * GenericDetailTabNavigator Component - SAP Fiori Compliant
 *
 * Configurable tab navigation for detail screens
 * Replaces: GRNTabNavigator, DispatchTabNavigator, InvoiceTabNavigator
 *
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  ScrollView,
  Text,
  StyleSheet,
  Pressable,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { AA, contrastRatio, fontWeight, iconSize as iconSizes, layout, radius, space, touchTarget, typography, singleLineText } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import type { DocumentKind } from '@/components/common/DocumentCardTop';
import { formatNumber } from '@/utils/formatters';
import { localizeDigits } from '@/i18n';
import type { ScrollViewRef } from '@/types/nativeRefs';

/** Default tab glyph size. */
const DEFAULT_TAB_ICON_SIZE = iconSizes.md;
/**
 * Count badge minimum size (style guide 13.5). The tab badge is a plain count
 * (how many records the tab holds), so it uses brand.fill / brand.onFill.
 * "Needs action" counts use destructive.fill / destructive.onFill instead.
 */
const BADGE_SIZE = 18;
/** The badge's number stops growing past this system font scale; the badge grows with it up to the same point. */
const BADGE_FONT_CAP = 1.6;
/** How far a badge of BADGE_SIZE reaches past the icon's end. A larger badge reaches further, so it covers no more of the icon. */
const BADGE_OVERHANG = 10;
/** The room a badge is laid out in, in badge sides: wider than its longest number ("99+"), so the icon's width never limits it. */
const BADGE_ROOM_SIDES = 3;
/** Tab labels stop growing past this system font scale, so the bar keeps its height at large text. */
export const TAB_LABEL_FONT_CAP = 1.5;
/** Less than this many dp past an edge is layout rounding, not a tab to scroll to. */
const EDGE_SLACK = 1;

// ============================================================================
// TYPES
// ============================================================================

export interface TabIconConfig {
  filled: IconName;
  outline: IconName;
}

export interface TabConfig<T extends string = string> {
  key: T;
  label: string;
  icon: TabIconConfig;
  badgeCount?: number;
}

export interface GenericDetailTabNavigatorProps<T extends string = string> {
  /** Array of tab configurations */
  tabs: TabConfig<T>[];
  /** Currently active tab key */
  activeTab: T;
  /** Callback when tab is changed */
  onTabChange: (tab: T) => void;
  /** Optional icon size override (default: iconSize.md, 20) */
  iconSize?: number;
  /**
   * On a document's details screen the selected tab is a filled pill in the document's colour, with no underline
   * (style guide, documentTint), hanging from the card above: square at the row's top edge, rounded below (see
   * `belowStrip` for when something stands between them). The row
   * stands on the content's ground (`background.base`) with no line under it; the other tabs are `text.secondary`
   * with neutral count badges. Without it the row is on `surface.header`, the selected tab is brand-tinted and
   * underlined, and a divider closes the row.
   */
  documentKind?: DocumentKind;
  /**
   * Something is drawn between the document's card and this row (a strip): the selected pill then does not hang from
   * it, but stands inset from the row's top with all four corners rounded.
   */
  belowStrip?: boolean;
}

// ============================================================================
// PREDEFINED ICON CONFIGS
// ============================================================================

/**
 * Icons by a stable tab id, never by the tab's label (the label changes with the
 * language). Every name must be a glyph of the bundled MaterialCommunityIcons
 * font with visible detail: `receipt` is a solid silhouette there and showed as a
 * grey block, so the GRN tab uses the GRN icon of the lists (`package-down`) and
 * the invoice items tab uses `receipt-text`, like the bottom tab bar.
 * `src/tests/components/DetailTabIcons.test.tsx` checks the names.
 */
export const TAB_ICONS = {
  overview: { filled: 'information', outline: 'information-outline' },
  items: { filled: 'package-variant', outline: 'package-variant' },
  dispatches: { filled: 'truck-delivery', outline: 'truck-delivery-outline' },
  grns: { filled: 'package-down', outline: 'package-down' },
  images: { filled: 'image-multiple', outline: 'image-multiple-outline' },
  invoices: { filled: 'file-document', outline: 'file-document-outline' },
  lineItems: { filled: 'receipt-text', outline: 'receipt-text-outline' },
  breakdown: { filled: 'calculator-variant', outline: 'calculator-variant-outline' },
  pricing: { filled: 'tag', outline: 'tag-outline' },
} as const;

// ============================================================================
// COMPONENT
// ============================================================================

export function GenericDetailTabNavigator<T extends string>({
  tabs,
  activeTab,
  onTabChange,
  iconSize = DEFAULT_TAB_ICON_SIZE,
  documentKind,
  belowStrip = false,
}: GenericDetailTabNavigatorProps<T>) {
  const t = useTokens();
  const dynamicStyles = useThemedStyles(makeStyles);
  const tint = documentKind ? t.documentTint[documentKind] : undefined;
  const pillBadgeNumber = tint ? badgeNumberColor(t, tint) : undefined;
  // The count badge's height and least width follow its number's text size.
  const { fontScale } = useWindowDimensions();
  const badgeSide = BADGE_SIZE * Math.min(Math.max(1, fontScale), BADGE_FONT_CAP);
  const badgeSize = { minWidth: badgeSide, height: badgeSide };
  const badgeRoom = { right: -(BADGE_OVERHANG + badgeSide - BADGE_SIZE), width: BADGE_ROOM_SIDES * badgeSide };

  // Keep the selected tab fully visible: with many tabs or large text the row scrolls,
  // and the last tab would otherwise be clipped at the screen edge ("Invoic").
  const scrollRef = useRef<ScrollViewRef>(null);
  const tabBounds = useRef<Record<string, { x: number; width: number }>>({});
  const viewportWidth = useRef(0);
  const contentWidth = useRef(0);
  const scrollOffset = useRef(0);
  // Which edges have tabs past them: each such edge shows a fade with a chevron.
  const [moreAtStart, setMoreAtStart] = useState(false);
  const [moreAtEnd, setMoreAtEnd] = useState(false);
  // The height of the tab icons' middle, where the chevrons stand. It moves with the labels' text size; the first
  // value, an icon at the cell's top padding, holds only until an icon has been laid out.
  const [iconCentre, setIconCentre] = useState(space.sm + iconSize / 2);
  const handleIconLayout = (e: LayoutChangeEvent) => {
    const { y, height } = e.nativeEvent.layout;
    setIconCentre(y + height / 2);
  };
  const updateEdges = useCallback(() => {
    // How far the row can scroll: nothing until both widths are known, or when every tab fits.
    const max = viewportWidth.current > 0 ? Math.max(0, contentWidth.current - viewportWidth.current) : 0;
    const offset = Math.min(Math.max(0, scrollOffset.current), max);
    setMoreAtStart(offset > EDGE_SLACK);
    setMoreAtEnd(max - offset > EDGE_SLACK);
  }, []);
  const scrollActiveIntoView = useCallback(() => {
    const bounds = tabBounds.current[activeTab as string];
    if (!bounds || viewportWidth.current <= 0) return;
    const centred = Math.max(0, bounds.x + bounds.width / 2 - viewportWidth.current / 2);
    // Never past the row's end (iOS does not hold scrollTo inside the content).
    const x = contentWidth.current > 0 ? Math.min(centred, Math.max(0, contentWidth.current - viewportWidth.current)) : centred;
    scrollRef.current?.scrollTo({ x, animated: true });
  }, [activeTab]);
  useEffect(() => {
    scrollActiveIntoView();
  }, [scrollActiveIntoView]);
  const handleTabLayout = (key: string) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    tabBounds.current[key] = { x, width };
    if (key === (activeTab as string)) scrollActiveIntoView();
  };
  const handleViewportLayout = (e: LayoutChangeEvent) => {
    viewportWidth.current = e.nativeEvent.layout.width;
    scrollActiveIntoView();
    updateEdges();
  };
  // The row's width changes with the tabs, their labels, the text size and the window.
  const handleContentSizeChange = (width: number) => {
    contentWidth.current = width;
    scrollActiveIntoView();
    updateEdges();
  };
  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollOffset.current = e.nativeEvent.contentOffset.x;
    updateEdges();
  };

  // No haptic on tab change: haptics are only for saves and toggles (§9).
  const handleTabPress = (tabKey: T) => {
    if (tabKey !== activeTab) {
      onTabChange(tabKey);
    } else {
      // The selected tab may have been swiped partly off the row.
      scrollActiveIntoView();
    }
  };

  const getIconName = (icon: TabIconConfig, isActive: boolean): IconName => {
    return isActive ? icon.filled : icon.outline;
  };

  const formatBadge = (count: number): string => {
    return localizeDigits(count > 99 ? '99+' : count.toString());
  };

  return (
    <View style={[dynamicStyles.container, tint ? dynamicStyles.containerOnContent : dynamicStyles.containerDivided]} accessibilityRole="tablist">
      <ScrollView
        ref={scrollRef}
        onLayout={handleViewportLayout}
        onContentSizeChange={handleContentSizeChange}
        onScroll={handleScroll}
        onScrollEndDrag={handleScroll}
        onMomentumScrollEnd={handleScroll}
        scrollEventThrottle={16}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        bounces={false}
      >
        {tabs.map((tab) => {
          const isActive = tab.key === activeTab;
          const iconName = getIconName(tab.icon, isActive);
          const pill = isActive ? tint : undefined;

          return (
            <Pressable
              key={tab.key}
              onLayout={handleTabLayout(tab.key)}
              style={({ pressed }) => [
                styles.tab,
                // On a document's screen the press shows in the selected tab's shape instead (below).
                pressed && !isActive && !tint && dynamicStyles.tabPressed,
              ]}
              onPress={() => handleTabPress(tab.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              // The label names what the badge counts ("Images, 3"): no fixed noun.
              accessibilityLabel={`${tab.label}${
                tab.badgeCount ? `, ${formatNumber(tab.badgeCount)}` : ''
              }`}
            >
              {({ pressed }) => (
              <>
              {/* Drawn first, so it lies behind the icon, the badge and the label; it takes no room in the cell. */}
              {pill && <View style={[styles.pill, belowStrip ? styles.pillInset : styles.pillHanging, { backgroundColor: pill.background }]} />}
              {/* A pressed tab that is not selected, on a document's screen: the pressed overlay in the selected tab's shape. */}
              {tint && pressed && !isActive && (
                <View style={[styles.pill, belowStrip ? styles.pillInset : styles.pillHanging, dynamicStyles.tabPressedShape]} />
              )}
              <View style={styles.iconContainer} onLayout={handleIconLayout}>
                <Icon
                  name={iconName}
                  size={iconSize}
                  color={pill ? pill.text : isActive ? t.brand.tint : tint ? t.text.secondary : t.icon.secondary}
                />
                {tab.badgeCount !== undefined && tab.badgeCount > 0 && (
                  <View style={[styles.badgeRoom, pill && styles.pillBadgeRoom, badgeRoom]}>
                    <View style={[dynamicStyles.badge, badgeSize, tint && dynamicStyles.quietBadge, pill && { backgroundColor: pill.accent }]}>
                      <Text
                        style={[dynamicStyles.badgeText, tint && dynamicStyles.quietBadgeText, pill && { color: pillBadgeNumber }]}
                        maxFontSizeMultiplier={BADGE_FONT_CAP}
                      >
                        {formatBadge(tab.badgeCount)}
                      </Text>
                    </View>
                  </View>
                )}
              </View>

              <Text
                style={[dynamicStyles.label, isActive && dynamicStyles.labelActive, pill && { color: pill.text }]}
                numberOfLines={1}
                {...singleLineText()}
                maxFontSizeMultiplier={TAB_LABEL_FONT_CAP}
              >
                {tab.label}
              </Text>

              {isActive && !tint && <View style={dynamicStyles.activeIndicator} />}
              </>
              )}
            </Pressable>
          );
        })}
      </ScrollView>
      {/* The fade has the row's own ground: the content's on a document's screen (containerOnContent), else the header's. */}
      {moreAtStart && <EdgeCue edge="start" ground={tint ? t.background.base : t.surface.header} glyphColor={t.text.secondary} centre={iconCentre} />}
      {moreAtEnd && <EdgeCue edge="end" ground={tint ? t.background.base : t.surface.header} glyphColor={t.text.secondary} centre={iconCentre} />}
    </View>
  );
}

interface EdgeCueProps {
  edge: 'start' | 'end';
  /** The row's own ground, which the fade runs into. */
  ground: string;
  glyphColor: string;
  /** The chevron's middle, from the row's top. */
  centre: number;
}

/**
 * The cue that the row scrolls, on an edge with more tabs: a fade and a chevron. The chevron shows also where the
 * fade covers only empty ground (a row that ends exactly between two tabs). It takes no touch and is not read aloud.
 */
function EdgeCue({ edge, ground, glyphColor, centre }: EdgeCueProps) {
  // The theme's colours are six-digit hex; "00" is the same colour, fully clear.
  const clear = `${ground}00`;
  return (
    <View
      testID={`detail-tabs-fade-${edge}`}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.fade, edge === 'start' ? styles.fadeStart : styles.fadeEnd]}
    >
      <LinearGradient
        colors={edge === 'start' ? [ground, clear] : [clear, ground]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={[styles.chevron, edge === 'start' ? styles.chevronStart : styles.chevronEnd, { top: centre - iconSizes.sm / 2 }]}>
        <Icon name={edge === 'start' ? 'chevron-left' : 'chevron-right'} size={iconSizes.sm} color={glyphColor} />
      </View>
    </View>
  );
}

// ============================================================================
// STYLES
// ============================================================================

/**
 * The count on the selected pill's badge (filled with the document's `accent`): the document's own fill where it
 * reads as small text on the accent, else the theme's ink that does (`text.primary` in light, `text.inverse` in
 * dark, where `text.primary` is light and would vanish on a white badge).
 */
function badgeNumberColor(t: ThemeTokens, tint: ThemeTokens['documentTint'][DocumentKind]): string {
  if (contrastRatio(tint.background, tint.accent) >= AA.text) return tint.background;
  return contrastRatio(t.text.primary, tint.accent) >= contrastRatio(t.text.inverse, tint.accent)
    ? t.text.primary
    : t.text.inverse;
}

const makeStyles = (t: ThemeTokens) => ({
  container: {
    backgroundColor: t.surface.header,
  },
  // A document's row has the ground of the content under it.
  containerOnContent: {
    backgroundColor: t.background.base,
  },
  // The count of a tab that is not selected, on a document's screen: quiet, so only the selected tab has the
  // document's colour.
  quietBadge: {
    backgroundColor: t.status.neutral.text,
  },
  quietBadgeText: {
    color: t.text.inverse,
  },
  containerDivided: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  tabPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  tabPressedShape: {
    backgroundColor: t.interaction.pressedOverlay,
  },
  badge: {
    backgroundColor: t.brand.fill,
    borderRadius: radius.pill,
    paddingHorizontal: space.xs,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  badgeText: {
    ...typography.caption2,
    fontWeight: fontWeight.bold,
    color: t.brand.onFill,
    textAlign: 'center' as const,
    fontVariant: ['tabular-nums' as const],
  },
  label: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },
  labelActive: {
    color: t.brand.tint,
  },
  activeIndicator: {
    position: 'absolute' as const,
    bottom: 0,
    left: space.sm,
    right: space.sm,
    height: 2,
    backgroundColor: t.brand.tint,
  },
});

const styles = StyleSheet.create({
  // Tabs share the width when they fit and otherwise size to their label and scroll; the row has
  // marginCompact at both ends, so at large text part of the next tab shows past the edge.
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: layout.marginCompact,
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  tab: {
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: touchTarget + space.lg,
    flexGrow: 1,
    minWidth: 64,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    position: 'relative',
  },
  iconContainer: {
    position: 'relative',
    marginBottom: space.xs,
  },
  pill: {
    position: 'absolute',
    bottom: space.xs,
    left: space.xs,
    right: space.xs,
    borderBottomLeftRadius: radius.field,
    borderBottomRightRadius: radius.field,
  },
  // From the cell's top, which is the row's top (no padding or margin above the cells), so the card's colour runs
  // straight down into the selected tab.
  pillHanging: { top: 0 },
  // Under a strip there is no card to hang from.
  pillInset: {
    top: space.xs,
    borderTopLeftRadius: radius.field,
    borderTopRightRadius: radius.field,
  },
  fade: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: space.xl,
  },
  fadeStart: { left: 0 },
  fadeEnd: { right: 0 },
  chevron: { position: 'absolute' },
  chevronStart: { left: space.xs },
  chevronEnd: { right: space.xs },
  // Holds the badge at its end, over the icon's top corner; it takes no room in the cell.
  badgeRoom: {
    position: 'absolute',
    top: -6,
    alignItems: 'flex-end',
  },
  // The icon stands space.sm below the cell's top at its closest (large text): the selected badge rises no
  // higher than space.xs below that top, so it stays well on the fill.
  pillBadgeRoom: {
    top: space.xs - space.sm,
  },
});

export default GenericDetailTabNavigator;
