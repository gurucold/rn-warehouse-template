/**
 * DispatchHeroHeader Component (SAP Fiori object header)
 *
 * Object page header on the dispatch's card colour (documentTint.dispatch,
 * docs/STYLE_GUIDE.md §13.8): a status tag only while the dispatch is not
 * complete (WH-488), and the Imported tag. No figures (WH-622): the Items tab's
 * bottom line says the counts. With no tag the body keeps only its corner shape
 * and a bottom space.sm, so the title tab above meets the tab row cleanly. The
 * number, date and customer are on the card's tab above it, the screen's
 * heading. Never brand-filled.
 */

import React from 'react';
import { View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import { useThemedStyles } from '@/hooks/useTheme';
import { layout, radius, space } from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { ImportedTag } from '@/components/ui/ImportedTag';
import { StatusTag } from '@/components/ui/StatusTag';
import { getDispatchStatus } from '@/utils/dispatchStatus';

// ============================================================================
// TYPES - Using snake_case to match backend
// ============================================================================

interface DispatchHeroHeaderProps {
  total_quantity: number;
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
  // Between the status tag and the Imported tag only; nothing follows the last tag.
  tag: { marginBottom: space.sm },
  surfaceCompact: { paddingTop: space.sm, paddingBottom: space.sm },
  // No tag: only the corner shape and a bottom space.sm, no top padding and no empty coloured block.
  surfaceBare: { paddingTop: 0, paddingBottom: space.sm },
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
  total_quantity,
  imported = false,
}) => {
  const styles = useThemedStyles(makeStyles);
  const compact = useWindowDimensions().fontScale >= COMPACT_FONT_SCALE;

  // Ensure the value is a valid number (handle null/undefined)
  const safeQuantity = Number(total_quantity) || 0;
  // Complete is the normal state and is not said; every other state keeps its tag.
  const stateTag = dispatchStateTag(safeQuantity, imported ? styles.tag : undefined);
  const bare = stateTag === null && !imported;

  return (
    // One native view, so its rows read top to bottom (see DocumentCardTop's reading order).
    <View style={[styles.surface, bare ? styles.surfaceBare : compact && styles.surfaceCompact]} collapsable={false}>
      {stateTag}
      {imported ? <ImportedTag testID="dispatch-imported-tag" /> : null}
    </View>
  );
};
