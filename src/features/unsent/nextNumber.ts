/**
 * The next GRN number made on the phone (WH-693, spec `grn-number-offline-clash-draft` step 2): the server's own suggestion
 * rule (`warehouse_security.document_number_suggestion` and `letter_series`, backend migration 127) applied to every GRN in the
 * phone copy, deleted ones included as on the server, plus this person's own unsent new GRNs and the numbers this phone
 * saved (`savedNumbers`). A suggestion reserves nothing:
 * the server checks the number again at send.
 */
import { readCopyOnly } from '@/features/phone-copy/readRoute';
import { getUnsentOverlay } from '@/features/phone-copy/unsentOverlay';
import { indiaDay } from '@/utils/formatters';
import { grnRule, type GrnNumberingRule } from './numberingCache';
import { savedGrnNumbers } from './savedNumbers';

export interface NextNumber {
  /** The next number; null when the rule offers none (see `reason`). */
  number: string | null;
  /** The rule's pattern (`A####`, `GRN/26-27/####`), null for free text. */
  hint: string | null;
  /** `TYPE_IT`: the rule is free text. `SERIES_FULL`: no number is left. */
  reason: 'TYPE_IT' | 'SERIES_FULL' | null;
}

/** The numbers in use: the highest number of each letter A to Z (letters), or the highest digits after the prefix. */
export type UsedNumbers = { letters: (number | null)[] } | { afterPrefix: number | null };

const MAX_DIGITS_VALUE = 9999999;
const MAX_LENGTH = 20;
const LETTER_NUMBER = /^[A-Z][0-9]{1,7}$/;

/** `pad_digits`: zeros in front up to the width; a longer number is not cut. */
const padDigits = (value: number, width: number): string => String(value).padStart(width, '0');

/** `financial_year_label`: "26-27" for a day from 1 April 2026 to 31 March 2027. */
function financialYearLabel(day: string): string {
  const [year = 0, month = 1] = day.split('-').map(Number);
  const fy = month >= 4 ? year : year - 1;
  const two = (n: number) => String(((n % 100) + 100) % 100).padStart(2, '0');
  return `${two(fy)}-${two(fy + 1)}`;
}

/** The text before the digits under a sequence or year rule, for the day of the GRN. */
export function prefixOf(rule: GrnNumberingRule, day: string): string {
  return rule.prefix + (rule.scheme === 'year' ? `${financialYearLabel(day)}/` : '');
}

/** `document_number_pattern` for a GRN rule. */
function hintOf(rule: GrnNumberingRule, day: string): string | null {
  switch (rule.scheme) {
    case 'letters':
      return rule.firstLetter + '#'.repeat(rule.width);
    case 'year':
    case 'sequence':
      return prefixOf(rule, day) + '#'.repeat(rule.width);
    case 'free':
      return null;
  }
}

/**
 * `letter_series`: where the order of the letters starts (after the longest run of unused letters, counted around the
 * alphabet; the first letter with none or all 26 in use) and the highest letter in use in that order.
 */
function letterSeries(highest: readonly (number | null)[], firstLetter: string): { start: number; letter: number | null } {
  const first = firstLetter.charCodeAt(0) - 65;
  const used = (index: number) => highest[index] !== null && highest[index] !== undefined;
  let best = 0;
  let start: number | null = null;
  for (let d = 0; d < 26; d += 1) {
    const idx = (first + d) % 26;
    if (!used(idx)) continue;
    let run = 0;
    while (run < 25 && !used((idx - run - 1 + 26) % 26)) run += 1;
    if (run > best) {
      best = run;
      start = idx;
    }
  }
  const from = start ?? first;
  for (let i = 25; i >= 0; i -= 1) {
    const at = (from + i) % 26;
    if (used(at)) return { start: from, letter: at };
  }
  return { start: from, letter: null };
}

/** The suggestion for a rule, a day ("YYYY-MM-DD") and the numbers in use: `document_number_suggestion` for a GRN. */
export function suggestGrnNumber(rule: GrnNumberingRule, day: string, used: UsedNumbers): NextNumber {
  const hint = hintOf(rule, day);
  if (rule.scheme === 'free') return { number: null, hint, reason: 'TYPE_IT' };
  if (rule.scheme === 'letters') {
    const highest = 'letters' in used ? used.letters : [];
    const { start, letter } = letterSeries(highest, rule.firstLetter);
    if (letter === null) return { number: rule.firstLetter + padDigits(1, rule.width), hint, reason: null };
    const last = (start + 25) % 26;
    const n = highest[letter] ?? 0;
    if (n >= rule.perLetter) {
      if (letter === last) return { number: null, hint, reason: 'SERIES_FULL' };
      return { number: String.fromCharCode(65 + ((letter + 1) % 26)) + padDigits(1, rule.width), hint, reason: null };
    }
    return { number: String.fromCharCode(65 + letter) + padDigits(n + 1, rule.width), hint, reason: null };
  }
  const prefix = prefixOf(rule, day);
  const n = 'afterPrefix' in used ? used.afterPrefix : null;
  const number = prefix + padDigits(Math.max(rule.start, (n ?? 0) + 1), rule.width);
  if ((n !== null && n >= MAX_DIGITS_VALUE) || number.length > MAX_LENGTH) return { number: null, hint, reason: 'SERIES_FULL' };
  return { number, hint, reason: null };
}

/** Adds numbers (this phone's unsent GRNs) to the numbers in use, as the server's probe would read them. */
export function withNumbers(rule: GrnNumberingRule, day: string, used: UsedNumbers, numbers: readonly string[]): UsedNumbers {
  if ('letters' in used) {
    const letters = [...used.letters];
    for (const number of numbers) {
      if (!LETTER_NUMBER.test(number)) continue;
      const index = number.charCodeAt(0) - 65;
      const value = Number(number.slice(1));
      letters[index] = Math.max(letters[index] ?? value, value);
    }
    return { letters };
  }
  const prefix = prefixOf(rule, day);
  let afterPrefix = used.afterPrefix;
  for (const number of numbers) {
    if (!number.startsWith(prefix)) continue;
    const digits = number.slice(prefix.length);
    if (!/^[0-9]{1,7}$/.test(digits)) continue;
    afterPrefix = Math.max(afterPrefix ?? 0, Number(digits));
  }
  return { afterPrefix };
}

/** The numbers in use in the phone copy (every GRN row, deleted ones included); null when the copy cannot be read now. */
async function usedInCopy(rule: GrnNumberingRule, day: string): Promise<UsedNumbers | null> {
  if (rule.scheme === 'letters') {
    const found = await readCopyOnly(q =>
      q.all<{ l: string; n: number }>(
        "SELECT substr(gr_no, 1, 1) AS l, MAX(CAST(substr(gr_no, 2) AS INTEGER)) AS n FROM goodsreceived WHERE gr_no GLOB '[A-Z][0-9]*' AND length(gr_no) <= 8 AND substr(gr_no, 2) NOT GLOB '*[^0-9]*' GROUP BY substr(gr_no, 1, 1)"
      )
    );
    if (found.kind !== 'answer') return null;
    const letters: (number | null)[] = Array.from({ length: 26 }, () => null);
    for (const row of found.answer.value) {
      const index = row.l.charCodeAt(0) - 65;
      if (index >= 0 && index < 26 && Number.isFinite(row.n)) letters[index] = row.n;
    }
    return { letters };
  }
  const prefix = prefixOf(rule, day);
  const found = await readCopyOnly(q =>
    q.get<{ n: number | null }>(
      "SELECT MAX(CAST(substr(gr_no, ?) AS INTEGER)) AS n FROM goodsreceived WHERE substr(gr_no, 1, ?) = ? AND length(gr_no) BETWEEN ? AND ? AND substr(gr_no, ?) NOT GLOB '*[^0-9]*'",
      [prefix.length + 1, prefix.length, prefix, prefix.length + 1, prefix.length + 7, prefix.length + 1]
    )
  );
  if (found.kind !== 'answer') return null;
  const n = found.answer.value?.n;
  return { afterPrefix: typeof n === 'number' && Number.isFinite(n) ? n : null };
}

/**
 * The next GRN number for a GRN dated `date` (the form's date; today in India when empty). Null when the phone holds no
 * GRN rule (`grnRule`) or the copy cannot be read now: the form then makes no number.
 */
export async function nextGrnNumber(date: string | null | undefined): Promise<NextNumber | null> {
  const rule = grnRule();
  if (!rule) return null;
  const day = indiaDay(date ?? '') || indiaDay(new Date());
  if (rule.scheme === 'free') return suggestGrnNumber(rule, day, { afterPrefix: null });
  const inCopy = await usedInCopy(rule, day);
  if (!inCopy) return null;
  const own = getUnsentOverlay()
    .newDocuments('grn')
    .map(doc => doc.number)
    .filter((number): number is string => typeof number === 'string' && number !== '');
  // A GRN saved on this phone counts at once, also before the copy has it (Design's ruling on the all-paths check).
  const saved = await savedGrnNumbers();
  return suggestGrnNumber(rule, day, withNumbers(rule, day, inCopy, [...own, ...saved]));
}

/**
 * `numberForNewDate` on the phone: the number a form should hold after its date moved, only under a financial-year rule;
 * null to leave the number as it is ('' empties it: the rule offers none).
 */
export async function nextGrnNumberForNewDate(date: string, onOffer?: (offer: Pick<NextNumber, 'hint' | 'reason'>) => void): Promise<string | null> {
  if (grnRule()?.scheme !== 'year') return null;
  const next = await nextGrnNumber(date);
  if (!next) return null;
  onOffer?.({ hint: next.hint, reason: next.reason });
  return next.number ?? '';
}
