/**
 * How the GRN summary writes the split of a GRN into stock and dispatched, in whole percent. Only the writing is
 * rounded; the counts are shown as they are. The two shares always add to 100, and a share above 0 that rounds to 0
 * is 'underOne' ("<1%", with 99 for the other), so goods that are there are never written as 0%.
 */
export type Share = number | 'underOne';

export interface StockSplit {
  stock: Share;
  dispatched: Share;
}

export function stockSplit(stock: number, dispatched: number): StockSplit {
  const whole = stock + dispatched;
  if (whole <= 0) return { stock: 0, dispatched: 0 };
  // The smaller share is rounded and the larger is what is left, so a half never rounds both up.
  const stockIsSmaller = stock <= dispatched;
  const smaller = stockIsSmaller ? stock : dispatched;
  const rounded = Math.round((smaller / whole) * 100);
  const underOne = smaller > 0 && rounded === 0;
  const small: Share = underOne ? 'underOne' : rounded;
  const large = underOne ? 99 : 100 - rounded;
  return stockIsSmaller ? { stock: small, dispatched: large } : { stock: large, dispatched: small };
}
