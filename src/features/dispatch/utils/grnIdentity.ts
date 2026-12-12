/**
 * Identifies a GRN on a dispatch line by its database id (`grns_id`), falling back to its
 * number (`grns_gr_no`) only when `grns_id` is absent (for older saved lines). Distinct GRN ids
 * that share a GRN number are never merged (WH-542).
 */
import type { DispatchItemData } from '@/types/dispatch.types';

export type DispatchGrnRef = Pick<DispatchItemData, 'grns_gr_no'> & Partial<Pick<DispatchItemData, 'grns_id'>>;

export function dispatchGrnKey(item: DispatchGrnRef): string {
  const id = item.grns_id?.trim();
  if (id) return `id:${encodeURIComponent(id)}`;
  const number = item.grns_gr_no.trim();
  if (number) return `no:${encodeURIComponent(number)}`;
  return '';
}

export function countUniqueDispatchGrns(items: readonly DispatchGrnRef[]): number {
  const keys = new Set<string>();
  for (const item of items) {
    const key = dispatchGrnKey(item);
    if (key !== '') keys.add(key);
  }
  return keys.size;
}
