/**
 * DispatchHeroHeader Component (SAP Fiori object header)
 *
 * Object page header on the dispatch's card colour (documentTint.dispatch,
 * docs/STYLE_GUIDE.md §13.8): a status tag only while the dispatch is not
 * complete (WH-488), then the key facts (items and bags) straight on the card
 * as label over figure, in the GRN card's type and the tint's own colours. The
 * number, date and customer are on the card's tab above it, the screen's
 * heading. Never brand-filled.
 */

import React from 'react';
import { View, Text, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import { useThemedStyles } from '@/hooks/useTheme';
import { fontWeight, layout, radius, space, typography } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { formatPackages, packLabel } from '@/utils/packagingWord';
import { formatCount, formatNumber } from '@/utils/formatters';
import { t as tr } from '@/i18n';
import { ImportedTag } from '@/components/ui/ImportedTag';
import { StatusTag } from '@/components/ui/StatusTag';
import { getDispatchStatus } from '@/utils/dispatchStatus';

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
    // No top edge line here (DocumentCardTop draws it outside the tab) and none at the bottom, where the card meets
    // the tab row.
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
  },
  tag: { marginBottom: space.sm },
  statsContainer: {
    flexDirection: 'row' as const,
    gap: space.sm,
    marginTop: space.md,
  },
  stat: { flex: 1 },
  // The GRN card's type (GRNHeroHeader): labels semibold subhead, figures title3, label over figure.
  statLabel: { ...typography.subhead, fontWeight: fontWeight.semibold, color: t.documentTint.dispatch.textSecondary },
  statValue: {
    ...typography.title3,
    color: t.documentTint.dispatch.text,
    fontVariant: ['tabular-nums' as const],
  },
  surfaceCompact: { paddingTop: space.sm, paddingBottom: space.sm },
  statsCompact: { marginTop: space.sm },
  // With no Imported tag above them: the status tag's bottom margin, or the surface's top padding, is the gap.
  statsUnderStatus: { marginTop: 0 },
});

/** The summary's status tag; null for a complete dispatch, the normal state. Also the folded summary's band (WH-478). */
export function dispatchStateTag(totalQuantity: number, style?: StyleProp<ViewStyle>): React.ReactElement | null {
  const status = getDispatchStatus({ total_qty: Number(totalQuantity) || 0 });
  if (status.kind === 'positive') return null;
  return <StatusTag status={status.kind} icon={status.icon} label={status.label} style={style} testID="dispatch-status-tag" />;
}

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
  const compact = useWindowDimensions().fontScale >= COMPACT_FONT_SCALE;

  // Ensure all numeric values are valid numbers (handle null/undefined)
  const safeItems = Number(total_items) || 0;
  const safeQuantity = Number(total_quantity) || 0;

  return (
    // One native view, so its rows read top to bottom (see DocumentCardTop's reading order).
    <View style={[styles.surface, compact && styles.surfaceCompact]} collapsable={false}>
      {/* Complete is the normal state and is not said; every other state keeps its tag. */}
      {dispatchStateTag(safeQuantity, styles.tag)}

      {imported ? <ImportedTag testID="dispatch-imported-tag" /> : null}

      {/* Key facts */}
      <View style={[styles.statsContainer, compact && styles.statsCompact, !imported && styles.statsUnderStatus]}>
        <View
          style={styles.stat}
          accessible
          accessibilityLabel={formatCount(safeItems, 'item')}
        >
          <Text style={styles.statLabel} numberOfLines={1} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{tr('dispatch.count.itemsLabel', { count: safeItems })}</Text>
          <Text style={styles.statValue} maxFontSizeMultiplier={HEADER_TEXT_CAP} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
            {formatNumber(safeItems)}
          </Text>
        </View>

        <View
          style={styles.stat}
          accessible
          accessibilityLabel={tr('dispatch.details.bagsDispatched', { bags: formatPackages(safeQuantity, packaging) })}
        >
          <Text style={styles.statLabel} numberOfLines={1} maxFontSizeMultiplier={HEADER_TEXT_CAP}>{packLabel(safeQuantity, packaging)}</Text>
          <Text style={styles.statValue} maxFontSizeMultiplier={HEADER_TEXT_CAP} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
            {formatNumber(safeQuantity)}
          </Text>
        </View>
      </View>
    </View>
  );
};
