/**
 * Stock status of a GRN or GRN item (style guide §3.5).
 *
 * Nothing left because everything was dispatched is the normal end of a GRN,
 * not an error, so it is neutral "Fully dispatched". While stock is left the
 * app-wide stock-level rule applies (style guide §3.5): under 20% of the
 * received quantity is critical "Low stock", otherwise positive "In stock".
 */
import type { StatusKind } from '@/components/ui';
import type { ThemeTokens } from '@/theme/tokens';
import type { IconName } from '@/types/icon.types';

import { LOW_STOCK_RATIO } from '@/utils/stockStatus';
import { t } from '@/i18n';

export { LOW_STOCK_RATIO };

export interface GRNStockStatus {
  status: StatusKind;
  label: string;
  icon: IconName;
}

/**
 * The `stockTint` colour behind a GRN's summary and title tab on its details screen: full while
 * nothing is dispatched, partial once some is and stock is left, empty with nothing left;
 * null when nothing was received (no tint). These are not the words of `getGRNStockStatus`.
 */
export function getGRNStockTint(qty: number, stock: number, dispatched: number): keyof ThemeTokens['stockTint'] | null {
  if ((Number(qty) || 0) <= 0) return null;
  if ((Number(stock) || 0) <= 0) return 'empty';
  return (Number(dispatched) || 0) > 0 ? 'partial' : 'full';
}

/** Status for a received quantity and what is still in stock; null when nothing was received. */
export function getGRNStockStatus(stock: number, qty: number): GRNStockStatus | null {
  const safeQty = Number(qty) || 0;
  const safeStock = Number(stock) || 0;
  if (safeQty <= 0) return null;
  if (safeStock <= 0) {
    return { status: 'neutral', label: t('grn.status.fullyDispatched'), icon: 'check-all' };
  }
  if (safeStock < safeQty * LOW_STOCK_RATIO) {
    return { status: 'critical', label: t('common.lowStock'), icon: 'alert' };
  }
  return { status: 'positive', label: t('common.inStock'), icon: 'check-circle' };
}
