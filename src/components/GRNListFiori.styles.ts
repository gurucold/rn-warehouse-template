/**
 * GRNListFiori styles
 *
 * List report (style guide 14.1) with object cells (13.6). Built from the
 * semantic tokens for the current brand and mode; use with
 * `useThemedStyles(makeGRNListStyles)`. The factory is module-level so the
 * stylesheet is cached and shared by every card. The header, states and the
 * open card's table come from the shared parts and bring their own styles.
 */

import { StyleSheet } from 'react-native';
import { FAB_CLEARANCE } from '@/components/ui/Fab';
import { BOXED_SIDE, TABLE_OUTLINE } from '@/components/common/DetailTable';
import {
  fontWeight,
  iconSize,
  layout,
  radius,
  space,
  touchTarget,
  typography,
  type ThemeTokens,
} from '@/theme/tokens';

export const makeGRNListStyles = (t: ThemeTokens) => ({
  // =========================================================================
  // Container
  // =========================================================================
  container: {
    flex: 1,
    backgroundColor: t.background.base,
  },

  // =========================================================================
  // Section headers (ui/SectionHeader): in line with the cards' edge
  // =========================================================================
  sectionHeader: {
    paddingHorizontal: space.xs,
  },

  // =========================================================================
  // List container
  // =========================================================================
  listContent: {
    flexGrow: 1,
    paddingHorizontal: layout.marginCompact,
    paddingTop: space.sm,
    // Room for the floating create button
    paddingBottom: FAB_CLEARANCE,
  },

  // =========================================================================
  // Object cell card
  // =========================================================================
  // The outline keeps each card distinct in dark mode, where the shadow does not show.
  card: {
    marginBottom: space.md,
    backgroundColor: t.surface.card,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: t.border.separator,
    ...t.shadow[2],
  },

  cardPressed: {
    backgroundColor: t.surface.cardPressed,
  },

  cardContentWrapper: {
    overflow: 'hidden' as const,
    borderRadius: radius.card,
  },

  objectCellRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    minHeight: layout.objectCellMinHeight,
    padding: space.lg,
    gap: space.md,
  },

  mainContent: {
    flex: 1,
    gap: space.xxs,
  },

  headRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.md,
  },

  headText: {
    flex: 1,
    gap: space.xxs,
  },

  titleText: {
    ...typography.headline,
    color: t.text.primary,
  },

  subtitleText: {
    ...typography.subhead,
    color: t.text.secondary,
  },

  footerRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    marginTop: space.xs,
    gap: space.xs,
  },

  // From large text the date and vehicle may take two lines.
  footerRowWraps: {
    flexWrap: 'wrap' as const,
  },

  // One fact (icon and text): it never shrinks, so a date never breaks inside itself.
  footerItem: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xxs,
    flexShrink: 0,
  },

  // The vehicle, below large text: cut with "…" only when the full width is too small (WH-648).
  footerItemShrinks: {
    flexShrink: 1,
  },
  footerTextShrinks: {
    flexShrink: 1,
  },

  footerText: {
    ...typography.footnote,
    color: t.text.secondary,
  },

  // Says the card shows only the items that match the filters (code review 2026-10-18, R1-02).
  filteredNote: {
    ...typography.footnote,
    color: t.text.secondary,
    marginTop: space.xs,
  },

  footerDot: {
    width: 3,
    height: 3,
    borderRadius: radius.pill,
    backgroundColor: t.icon.secondary,
    marginHorizontal: space.xs,
  },

  // The collapsed card's stock box (WH-58, the old Fiori arrangement): 40 dp, tinted per level (colours set where drawn).
  statusIconBox: {
    width: 40,
    height: 40,
    borderRadius: radius.card,
    borderWidth: 1,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },

  // Number pill, total kg. It never grows past 45% of the card, so a long customer name cannot push it off.
  attributeStack: {
    alignItems: 'flex-end' as const,
    gap: space.xs,
    minWidth: 72,
    maxWidth: '45%' as const,
    flexShrink: 0,
  },

  // Under the main text at large sizes (WH-495): from the start, across the main text's width.
  attributeStackBelow: {
    alignItems: 'flex-start' as const,
    maxWidth: '100%' as const,
    marginTop: space.xs,
  },
  // The number left in a pill in the level's colours (WH-608); the fill and number colour are set per card.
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
  // Sets the pill's width without showing (WH-608): same text style, no height.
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

  // =========================================================================
  // The open card's lines (a nested DataTable, guide 13.7)
  // =========================================================================
  expandedSection: {
    padding: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.border.divider,
  },

  /** The received figure under its item: a number, starting where the name does. */
  lineReceivedUnder: {
    textAlign: 'left' as const,
  },

  /** A line's stock status under its item, when it is not In stock. */
  lineTag: {
    marginTop: space.xxs,
  },

  // =========================================================================
  // Expand / collapse button
  // =========================================================================
  // The card's own footer: tinted, with the text at the start, so it reads as
  // part of this card and not as a control for the whole list.
  expandButton: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    borderTopWidth: 1,
    borderTopColor: t.border.separator,
    backgroundColor: t.background.base,
    gap: space.sm,
    minHeight: touchTarget,
    paddingHorizontal: space.lg,
  },

  expandButtonPressed: {
    backgroundColor: t.brand.subtle,
  },

  expandButtonText: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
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

  // =========================================================================
  // Swipe actions (guide 13.6)
  // =========================================================================
  swipeActions: {
    flexDirection: 'row' as const,
    alignItems: 'stretch' as const,
    marginBottom: space.md,
    marginLeft: space.sm,
    borderRadius: radius.card,
    overflow: 'hidden' as const,
  },

  swipeButton: {
    width: 72,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    gap: space.xs,
  },

  swipeSecondary: {
    backgroundColor: t.surface.cardActive,
  },

  swipeDisabled: {
    opacity: t.interaction.disabledOpacity,
  },
  swipeSecondaryPressed: {
    backgroundColor: t.surface.cardPressed,
  },

  swipePrimary: {
    backgroundColor: t.brand.fill,
  },

  swipePrimaryPressed: {
    backgroundColor: t.brand.fillPressed,
  },

  swipeText: {
    ...typography.caption1,
    fontWeight: fontWeight.semibold,
    color: t.text.primary,
  },

  swipeTextOnFill: {
    color: t.brand.onFill,
  },

  // =========================================================================
  // Footer loading
  // =========================================================================
  listHold: { flex: 1 },
  // A lasting fact about the list, at its top (§14.9).
  listNote: {
    ...typography.footnote,
    color: t.text.secondary,
    paddingBottom: space.sm,
  },
  footerLoader: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingVertical: space.lg,
    gap: space.sm,
  },

  footerLoaderText: {
    ...typography.footnote,
    color: t.text.secondary,
  },

  // =========================================================================
  // One line per item (WH-650): a customer account, or the Customer filter set
  // =========================================================================
  /** The one heading row at the top of the list, in the columns of the lines. */
  itemLinesHeading: {
    flexDirection: 'row' as const,
    alignItems: 'flex-end' as const,
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    backgroundColor: t.table.headerFill,
    borderBottomWidth: 1,
    borderBottomColor: t.border.separator,
  },
  itemLinesHeadingNumber: {
    flexDirection: 'row' as const,
    justifyContent: 'flex-end' as const,
  },
  /** The lines of one GRN, the divider after them (none between its items). */
  itemLinesGrn: {
    backgroundColor: t.surface.card,
    borderBottomWidth: 1,
    borderBottomColor: t.border.separator,
  },
  /** Several customers in view: the GRN's customer above its lines. */
  itemLinesCustomer: {
    ...typography.footnote,
    color: t.text.secondary,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  itemLine: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    minHeight: touchTarget,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  /** A line with figures under its name: the columns start at its top. */
  itemLineTop: {
    alignItems: 'flex-start' as const,
  },
  itemLinePressed: {
    backgroundColor: t.surface.cardPressed,
  },
  /** An open line with its details: one framed box, the line highlighted as its heading (as the card's open line). */
  itemLineOpenBox: {
    margin: space.xs,
    borderWidth: TABLE_OUTLINE,
    borderColor: t.table.separator,
    borderRadius: radius.field,
    backgroundColor: t.background.base,
  },
  itemLineOpenRow: {
    paddingHorizontal: BOXED_SIDE,
    backgroundColor: t.brand.subtle,
    borderTopLeftRadius: radius.field - TABLE_OUTLINE,
    borderTopRightRadius: radius.field - TABLE_OUTLINE,
  },
  /** From font scale 1.5 the GRN number has a line of its own above the first item. */
  itemLineGrnAbove: {
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    alignItems: 'flex-start' as const,
  },
  itemLineGrnAboveBoxed: {
    paddingHorizontal: BOXED_SIDE,
  },
  itemLineGrow: {
    flex: 1,
    minWidth: 0,
  },
  itemLineNameRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: space.xs,
  },
  itemLineChevron: {
    width: iconSize.sm,
    alignSelf: 'center' as const,
  },
  /** The GRN number: a link the height of the line. */
  itemLineGrnLink: {
    minHeight: touchTarget,
    marginVertical: -space.sm,
    justifyContent: 'center' as const,
  },
  itemLineGrnLinkPressed: {
    opacity: 0.6,
  },
  itemLineStock: {
    alignItems: 'flex-end' as const,
  },
  /** The stock pill of this view: the GRN card's, a little smaller (WH-651). */
  itemLinePill: {
    alignSelf: 'flex-end' as const,
    alignItems: 'stretch' as const,
    paddingHorizontal: space.s6,
    paddingVertical: space.xxs,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  itemLinePillText: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    fontVariant: ['tabular-nums' as const],
    textAlign: 'right' as const,
  },
  itemLineStockUnder: {
    alignItems: 'flex-start' as const,
    marginTop: space.xxs,
  },
  /** "Only the items that match the filters are shown", once above the lines. */
  itemLinesNote: {
    ...typography.footnote,
    color: t.text.secondary,
    paddingHorizontal: space.xs,
    paddingBottom: space.xs,
  },
  itemLinesSkeleton: {
    marginHorizontal: layout.marginCompact,
    marginTop: space.sm,
    backgroundColor: t.surface.card,
  },
});

export type GRNListStyles = ReturnType<typeof makeGRNListStyles>;

export default makeGRNListStyles;
