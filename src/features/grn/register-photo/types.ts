/**
 * What the server read from one photographed register page (WH-706, product/tech/WH-706-read-page-contract.md), as the app uses
 * it once `parseReading` has checked it.
 */

/** Why a value is marked; each has its text under `grn.pagePhoto.reason`. */
export const SCAN_REASONS = [
  'hardToRead',
  'cutOff',
  'notExact',
  'date',
  'vehicle',
  'numberUsed',
  'noWeight',
  'wholeKg',
  'rackParts',
  'struckOut',
  'severalMatches',
  'notInList',
  'twoNames',
  'fromNotes',
] as const;
export type ScanReason = (typeof SCAN_REASONS)[number];

export interface ScanMark {
  reason: ScanReason;
  /** `twoNames`: both readings under the word printed on the paper, which stays English in every language. */
  readings: { label: 'From' | 'Name'; text: string }[];
}

export interface ReadValue<T> {
  /** Null: nothing is filled. */
  value: T | null;
  /** What is written on the page, when it differs from what is filled or nothing could be filled. */
  read: string | null;
  marks: ScanMark[];
}

export interface ReadChoice {
  id: string;
  name: string;
}

/** A name matched with the facility's list: `value` is the id. */
export interface ReadName extends ReadValue<string> {
  name: string | null;
  choices: ReadChoice[];
}

export interface ReadLine {
  item: ReadName;
  quantity: ReadValue<number>;
  weight: ReadValue<number>;
  rack: ReadValue<string>;
  floor: ReadValue<string>;
  chamber: ReadValue<string>;
  mark: ReadValue<string>;
  /** Marks of the line as a whole. */
  marks: ScanMark[];
}

export interface PageReading {
  grnNumber: ReadValue<string>;
  /** YYYY-MM-DD */
  date: ReadValue<string>;
  vehicle: ReadValue<string>;
  remarks: ReadValue<string>;
  customer: ReadName;
  sender: ReadName;
  supervisor: ReadName;
  /** The page has something in "Through": the sender does not follow the customer. */
  hasThrough: boolean;
  /** An item written once at the top of the page, with the places in `lines` it is used for. */
  headingItem: (ReadName & { lines: number[] }) | null;
  lines: ReadLine[];
  /** The total written on the page. */
  pageTotal: number | null;
}

/** An item of the facility's list, as a line of the form needs it. */
export interface PageItem {
  id: string;
  name: string;
  packaging: string;
  trackWeight: boolean;
}
