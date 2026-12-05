/**
 * Measured text widths (WH-470): a hidden Text per distinct string reports its real width through `onTextLayout`, and the
 * result is kept here per font scale and language, so a column is as wide as its text and no wider. The character-width
 * estimate (`numberColumnWidth`) stays only as the fallback for a text that could not be measured.
 */
import { registerSessionScoped } from '@/config/sessionScopedRegistry';

/** Which text style a string is drawn in; the screen maps each to its real style. */
export type MeasureStyle = 'head' | 'item' | 'rack' | 'number';

export interface MeasureJob {
  key: string;
  style: MeasureStyle;
  text: string;
  /** The `measureEpoch` the job was made in: an answer for a job made before a clear is dropped. */
  epoch: number;
}

const widths = new Map<string, number>();
/** Keys given up on (no layout event came in time): their width is estimated instead. */
const gaveUp = new Set<string>();
/** Goes up with every clear. */
let epoch = 0;

export const measureEpoch = (): number => epoch;

/** The keys hold item names, marks and racks of one facility: forgotten when the session ends. */
export const clearTextWidths = (): void => {
  epoch += 1;
  widths.clear();
  gaveUp.clear();
};
registerSessionScoped('lot-text-widths', clearTextWidths);

/** The key of one measured string: the width changes with the font scale and the language's font. */
export const measureKey = (scale: number, language: string, style: MeasureStyle, text: string): string =>
  `${scale}|${language}|${style}|${text}`;

export const measuredWidth = (key: string): number | undefined => widths.get(key);
export const isSettled = (key: string): boolean => widths.has(key) || gaveUp.has(key);

/** Keeps a measured width, rounded up to a whole dp plus one so a subpixel never wraps the text. */
export const storeWidth = (job: MeasureJob, width: number): void => {
  if (job.epoch !== epoch) return;
  widths.set(job.key, Math.ceil(width) + 1);
};
export const giveUp = (jobs: readonly MeasureJob[]): void => {
  jobs.forEach((job) => {
    if (job.epoch === epoch && !widths.has(job.key)) gaveUp.add(job.key);
  });
};

/** The words of a text (a word is never broken, so the longest word sets a column's least width). */
export const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean);

/** Every way to break a rack into two lines after a "/": the text before and after the cut. None when it has no "/" inside. */
export const rackSplits = (rack: string): [string, string][] =>
  [...rack.matchAll(/\//g)]
    .map((found) => found.index + 1)
    .filter((cut) => cut < rack.length)
    .map((cut): [string, string] => [rack.slice(0, cut), rack.slice(cut)]);
