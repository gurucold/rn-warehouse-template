import type { ItemStoragePrice } from '@/types/item-pricing.types';

/**
 * True when an item's active or future rates still use weight bands (more than one band
 * in any scope/day period, or a single band with `weight_min > 0`). Switching such an item
 * to flat per-unit pricing prompts a confirmation before saving (WH-605).
 */
export function needsSwitchToFlatWarning(rows: readonly ItemStoragePrice[], today: string): boolean {
  const activeOrFuture = rows.filter(row => !row.effective_to || row.effective_to.slice(0, 10) >= today);
  const groups = new Map<string, number>();
  for (const row of activeOrFuture) {
    if (row.weight_min > 0) return true;
    const key = `${row.customer_id ?? 'default'}|${row.price_type}|${row.effective_from.slice(0, 10)}`;
    const count = (groups.get(key) ?? 0) + 1;
    if (count > 1) return true;
    groups.set(key, count);
  }
  return false;
}
