/**
 * Measured text widths (WH-470): a hidden Text per distinct string reports its real width through `onTextLayout`, and the
 * result is kept here per font scale and language, so a column is as wide as its text and no wider. The character-width
 * estimate (`numberColumnWidth`) stays only as the fallback for a text that could not be measured.
 */

/** Which text style a string is drawn in; the screen maps each to its real style. */
export type MeasureStyle = 'head' | 'item' | 'rack' | 'recd' | 'number' | 'leftPill';

export interface MeasureJob {
  key: string;
  style: MeasureStyle;
  text: string;
}

const widths = new Map<string, number>();
/** Keys given up on (no layout event came in time): their width is estimated instead. */
const gaveUp = new Set<string>();

/** The key of one measured string: the width changes with the font scale and the language's font. */
export const measureKey = (scale: number, language: string, style: MeasureStyle, text: string): string =>
  `${scale}|${language}|${style}|${text}`;

export const measuredWidth = (key: string): number | undefined => widths.get(key);
export const isSettled = (key: string): boolean => widths.has(key) || gaveUp.has(key);

/** Keeps a measured width, rounded up to a whole dp plus one so a subpixel never wraps the text. */
export const storeWidth = (key: string, width: number): void => {
  widths.set(key, Math.ceil(width) + 1);
};
export const giveUp = (keys: readonly string[]): void => {
  keys.forEach((key) => {
    if (!widths.has(key)) gaveUp.add(key);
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
