import { t as tr } from '@/i18n';
import { packNounCapital } from '@/utils/packagingWord';

/** The heading of a dispatched-quantity column, starting with a capital also for a unit of the item's own ("Katta dispatched"). */
export function dispatchedHeading(packaging: string | null | undefined): string {
  const heading = tr('dispatch.details.table.bagsDispatched', { things: packNounCapital(packaging) });
  return heading.charAt(0).toUpperCase() + heading.slice(1);
}
