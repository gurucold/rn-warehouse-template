/**
 * The rates a GRN carries (backend migration 86): kept in the GRN form and saved together with the GRN
 * as `p_rates`. Weights are whole kg, both ends included; amounts are numbers.
 */
import type { PriceType } from '@/types/item-pricing.types';

/** A band of bag weights: both ends are included. */
export interface RateBand {
  weight_min: number;
  weight_max: number;
}

export interface RateFigures {
  unit_price: number;
  labour_rate: number;
  tax_percent: number;
}

/**
 * A rate for this GRN only (scope 'grn'); archived by the server once the GRN is invoiced. `price_type` is the
 * type it was set for: when the GRN's price type changes, the entries of the other type go (the figures of a
 * monthly rate mean nothing as a one-time charge).
 */
export interface GrnRate extends RateBand, RateFigures {
  item_id: string;
  price_type: PriceType;
  /** Read from the server (an edit of a saved GRN), not set in this form: its action reads Remove, not Undo change. */
  saved?: boolean;
}

/**
 * A change of the item's rate that waits in the form: "This customer only" or "Everyone", from the GRN's day
 * to `to` (null: no end). `ctx` names the customer, day and price type it was made for; when one of them
 * changes in the form the change no longer applies and is dropped.
 */
export interface RateChange extends GrnRate {
  scope: 'customer' | 'everyone';
  to: string | null;
  ctx: string;
  /**
   * The stored rate rows of its scope that were read when it was made in the form, or the `seen_ids` it was saved with when it is
   * read back from a GRN not on the server yet (null: saved without them). Sent when the stored rates cannot be read (WH-711).
   */
  seen_ids?: string[] | null;
}

export type RateScope = 'customer' | 'everyone' | 'grn';

/**
 * One entry of `p_rates`, exactly as the server reads it (contract-2 section 1). A customer or everyone entry
 * carries `seen_ids` (backend migration 120): the ids of the stored rate rows of its scope (the item's rates of
 * this customer, or of everyone) that the sheet read; the server answers STALE_RATES when a row of that scope
 * in force on the GRN's day is not among them. Left out, nothing is checked (an app from before).
 */
export type RatesPayloadEntry =
  | ({ scope: 'grn' } & Omit<GrnRate, 'price_type'>)
  | ({ scope: 'customer' | 'everyone'; to: string | null; seen_ids?: string[] } & Omit<GrnRate, 'price_type'>);
