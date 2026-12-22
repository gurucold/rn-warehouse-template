/**
 * What a facility offers beyond the core screens, as its public config names it
 * (`capabilities` in get-public-config; src/config/facilityCapabilities.ts reads it).
 *
 * The type lives here, not in facilityCapabilities.ts, so this file imports nothing.
 */
export interface FacilityCapabilities {
  /** Label printing through the facility's print service. */
  printing: boolean;
  /** Temperature and humidity sensors: the Sensors screens and the Settings row. */
  sensors: boolean;
  /** Live updates of orders and carts. */
  realtime: boolean;
  customerDocuments: boolean;
  /**
   * The facility records payments: the Paid and Pending figures, tags and filters of the invoice reports are shown only
   * when it does (backend migration 139; the app has no payment entry). Off unless the config says true.
   */
  payments: boolean;
  /**
   * The facility keeps a copy of its data on the phone and the app opens with no connection (WH-298, the change-log
   * feed of the backend). Off unless the config says true.
   */
  sync: boolean;
  /**
   * The facility's server reads a photo of a page of the paper GRN register (`read-grn-page`, WH-706): the camera button of
   * the GRN list. Off unless the config says true.
   */
  registerPhoto: boolean;
}

/**
 * The capabilities assumed for a facility whose public config has not been read in this
 * run, and for each key its config leaves out or does not give as true or false. The
 * values are those of the local demo backend (docs/HISTORY.md): printing and sensors off,
 * live order updates on.
 */
export const DEMO_CAPABILITIES: FacilityCapabilities = {
  printing: false,
  sensors: false,
  realtime: true,
  customerDocuments: false,
  payments: false,
  sync: false,
  registerPhoto: false,
};
