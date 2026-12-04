/**
 * DispatchHeroHeader Component (SAP Fiori object header)
 *
 * Object page header on the dispatch's card colour (documentTint.dispatch,
 * docs/STYLE_GUIDE.md §13.8): the status tag, then key facts (items and bags)
 * in their own chips. The number, date and customer are on the card's tab
 * above it, the screen's heading. Never brand-filled.
 */

import React from 'react';
import { View, Text, StyleSheet, useWindowDimensions } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { iconSize, layout, radius, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatPackages, packLabel } from '@/utils/packagingWord';
import { formatCount, formatNumber } from '@/utils/formatters';
import { t as tr } from '@/i18n';
import { ImportedTag } from '@/components/ui/ImportedTag';
import { StatusTag } from '@/components/ui/StatusTag';
import { getDispatchStatus } from '@/utils/dispatchStatus';
import { CARD_EDGE } from '@/components/common/DocumentCardTop';

// ============================================================================
// TYPES - Using snake_case to match backend
// ============================================================================

interface DispatchHeroHeaderProps {
  total_items: number;
  total_quantity: number;
  /** What every line is counted in (Bag, Box, Crate); omitted counts bags. */
  packaging?: string;
  /** Imported from the previous system (migration 191): an Imported tag under the status tag. */
  imported?: boolean;
}

/** From this system font scale the header tightens its spacing to leave the table room. */
export const COMPACT_FONT_SCALE = 1.5;
/** The header's texts stop growing past this system font scale (the tables keep full size). */
export const HEADER_TEXT_CAP = 1.5;

const makeStyles = (t: ThemeTokens) => ({
  surface: {
    backgroundColor: t.documentTint.dispatch.background,
    paddingHorizontal: layout.marginCompact,
    paddingTop: space.md,
    paddingBottom: space.lg,
    // The body of a card whose head, a tab in the same colour, holds the screen's title above it (DocumentCardTop).
    // Its top edge carries the card's edge line; the tab covers it where the two join.
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    borderTopWidth: CARD_EDGE,
    borderTopColor: t.border.separator,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  tag: { marginBottom: space.sm },
  statsContainer: {
    flexDirection: 'row' as const,
    gap: space.sm,
    marginTop: space.md,
  },
  statChip: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    backgroundColor: t.background.base,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.button,
  },
  statContent: {
    flex: 1,
  },
  statValue: {
    ...typography.headline,
    color: t.text.primary,
    fontVariant: ['tabular-nums' as const],
  },
  surfaceCompact: { paddingTop: space.sm, paddingBottom: space.sm },
  statsCompact: { marginTop: space.sm },
  // Right under the status tag, whose own bottom margin is the gap.
  statsUnderStatus: { marginTop: 0 },
  statLabel: {
    ...typography.caption1,
    color: t.text.secondary,
  },
});

// ============================================================================
// COMPONENT
// ============================================================================

export const DispatchHeroHeader: React.FC<DispatchHeroHeaderProps> = ({
  total_items,
  total_quantity,
  packaging,
  imported = false,
}) => {
  const styles = useThemedStyles(makeStyles);
  const t = useTokens();
  const compact = useWindowDimensions().fontScale >= COMPACT_FONT_SCALE;

  // Ensure all numeric values are valid numbers (handle null/undefined)
  const safeItems = Number(total_items) || 0;
  const safeQuantity = Number(total_quantity) || 0;
  const status = getDispatchStatus({ total_qty: safeQuantity });

  return (
    <View style={[styles.surface, compact && styles.surfaceCompact]}>
      <StatusTag status={status.kind} icon={status.icon} label={status.label} style={styles.tag} testID="dispatch-status-tag" />

      {imported ? <ImportedTag testID="dispatch-imported-tag" /> : null}

      {/* Key facts */}
      <View style={[styles.statsContainer, compact && styles.statsCompact, !imported && styles.statsUnderStatus]}>
        <View
          style={styles.statChip}
          accessible
          accessibilityLabel={formatCount(safeItems, 'item')}
        >
          <Icon name="cube-outline" size={iconSize.md} color={t.icon.secondary} />
          <View style={styles.statContent}>
            <Text style={styles.statValue} maxFontSizeMultiplier={HEADER_TEXT_CAP} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
              {formatNumber(safeItems)}
            </Text>
            <Text style={styles.statLabel} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{tr('dispatch.count.itemsLabel', { count: safeItems })}</Text>
          </View>
        </View>

        <View
          style={styles.statChip}
          accessible
          accessibilityLabel={tr('dispatch.details.bagsDispatched', { bags: formatPackages(safeQuantity, packaging) })}
        >
          <Icon name="truck-delivery-outline" size={iconSize.md} color={t.icon.secondary} />
          <View style={styles.statContent}>
            <Text style={styles.statValue} maxFontSizeMultiplier={HEADER_TEXT_CAP} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
              {formatNumber(safeQuantity)}
            </Text>
            <Text style={styles.statLabel} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{packLabel(safeQuantity, packaging)}</Text>
          </View>
        </View>
      </View>
    </View>
  );
};
