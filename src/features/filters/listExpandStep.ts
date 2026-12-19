import type { TranslationKey } from '@/i18n';
import type { IconName } from '@/types/icon.types';

/**
 * The steps of the expand button on a list whose items have details of their own (GRNs, dispatches; WH-649): cards
 * closed, cards open with their items, and every item's details open too. A tap goes to the next one.
 */
export type ListExpandStep = 'closed' | 'items' | 'details';

export const NEXT_EXPAND_STEP: Record<ListExpandStep, ListExpandStep> = { closed: 'items', items: 'details', details: 'closed' };

/**
 * The steps of the GRN list's button when it shows one line per item (WH-650: a customer account, or the Customer
 * filter set): one line per item, the same with every item's details open, and the GRN cards open with their items.
 * Each step names what the next tap does: its icon, its spoken label and whether the list counts as expanded.
 */
export type ItemLinesStep = 'lines' | 'lineDetails' | 'cards';

/** The step the one-line view starts at. */
export const FIRST_ITEM_LINES_STEP: ItemLinesStep = 'lines';

export const ITEM_LINES_STEPS: Record<ItemLinesStep, { next: ItemLinesStep; icon: IconName; label: TranslationKey; expanded: boolean }> = {
  lines: { next: 'lineDetails', icon: 'chevron-double-down', label: 'filters.header.showItemDetails.grn', expanded: false },
  lineDetails: { next: 'cards', icon: 'view-agenda-outline', label: 'filters.header.showGrnCards', expanded: true },
  cards: { next: 'lines', icon: 'view-list-outline', label: 'filters.header.showItemLines', expanded: true },
};
