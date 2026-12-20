import type { TranslationKey } from '@/i18n';
import type { IconName } from '@/types/icon.types';

/**
 * The steps of the button of a list that shows one line per item: the GRN and Dispatches lists, always (WH-650,
 * WH-673). One line per item, the same with every item's details open, and
 * the cards open with their items. Each step names what the next tap does: its icon, its spoken label on each list and
 * whether the list counts as expanded.
 */
export type ItemLinesStep = 'lines' | 'lineDetails' | 'cards';

/** The step the one-line view starts at. */
export const FIRST_ITEM_LINES_STEP: ItemLinesStep = 'lines';

/** The lists with a one-line view. */
export type ItemLinesList = 'grn' | 'dispatch';

export const ITEM_LINES_STEPS: Record<
  ItemLinesStep,
  { next: ItemLinesStep; icon: IconName; labels: Record<ItemLinesList, TranslationKey>; expanded: boolean }
> = {
  lines: {
    next: 'lineDetails',
    icon: 'chevron-double-down',
    labels: { grn: 'filters.header.showItemDetails.grn', dispatch: 'filters.header.showItemDetails.dispatch' },
    expanded: false,
  },
  lineDetails: {
    next: 'cards',
    icon: 'view-agenda-outline',
    labels: { grn: 'filters.header.showGrnCards', dispatch: 'filters.header.showDispatchCards' },
    expanded: true,
  },
  cards: {
    next: 'lines',
    icon: 'view-list-outline',
    labels: { grn: 'filters.header.showItemLines', dispatch: 'filters.header.showItemLines' },
    expanded: true,
  },
};
