/**
 * The steps of the expand button on a list whose items have details of their own (GRNs, dispatches; WH-649): cards
 * closed, cards open with their items, and every item's details open too. A tap goes to the next one.
 */
export type ListExpandStep = 'closed' | 'items' | 'details';

export const NEXT_EXPAND_STEP: Record<ListExpandStep, ListExpandStep> = { closed: 'items', items: 'details', details: 'closed' };
