/**
 * Whose goods a dispatch line holds (WH-537). A dispatch may take goods from a GRN of another customer; the screens say so.
 * Customers are compared by id, never by name. A server that sends no id for a line's GRN leaves the line unmarked.
 */

/** True when both customers are known and they are not the same. */
export function isOtherCustomersStock(
  dispatchCustomerId: string | null | undefined,
  stockCustomerId: string | null | undefined
): boolean {
  return !!dispatchCustomerId && !!stockCustomerId && dispatchCustomerId !== stockCustomerId;
}

/** The name of the GRN's customer when the line holds another customer's goods; null for the dispatch's own, or when unknown. */
export function otherGoodsOwner(
  dispatchCustomerId: string | null | undefined,
  stockCustomerId: string | null | undefined,
  stockCustomerName: string | null | undefined
): string | null {
  const name = stockCustomerName?.trim();
  return name && isOtherCustomersStock(dispatchCustomerId, stockCustomerId) ? name : null;
}
