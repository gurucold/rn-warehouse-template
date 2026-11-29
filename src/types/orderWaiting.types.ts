/** The two fields `get_orders_list` adds to each order row from the backend that has `ordersWaitingStock` (WH-440). */
export interface OrderWaitingFields {
  /** When the oldest pending line was added; null for a customer account or nothing pending; absent from an older server. */
  waiting_since?: string | null;
  /** Pending items whose quantity is above the live stock now; null as `waiting_since`; absent from an older server. */
  short_items?: number | null;
}
