/**
 * WH-578, contract product/tech/wh-578-dues-subtract-unmatched-payments.md decision 5 and case T10 (static): the phone
 * subtracts nothing. The server lowers the due; the app shows what it sends. And the new texts are drawn only by code that
 * tells a new answer from an old one (`subtracted`), as are today's two texts, which belong to an old answer only.
 *
 * Read from the source text of `src` and `app` (test files and the text tables left out). What each screen draws for a new
 * and an old answer is tested on the screens (statementUnmatchedWh578, duesUnmatchedWh578); this file is the guard that no
 * other place starts working a figure out.
 *
 * Written BEFORE the build: `subtracted`, `takenOff`, `advancePaid`, `taken_off_amount` and the text keys are the contract's names.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = join(__dirname, '..', '..', '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(entry => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      return entry === '__tests__' || entry === 'tests' || entry === 'node_modules' || entry === 'locales' ? [] : sourceFiles(path);
    }
    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [path] : [];
  });
}
const files = [...sourceFiles(join(ROOT, 'src')), ...sourceFiles(join(ROOT, 'app'))].map(path => ({
  rel: relative(ROOT, path).split(sep).join('/'),
  text: readFileSync(path, 'utf8'),
}));
/** The code of a file without its comments, so a sentence about subtracting is not read as code. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
/** The code of one read file by its path, or a failure that names the path that was not read. */
function codeOf(rel: string): string {
  const file = files.find(candidate => candidate.rel === rel);
  if (file === undefined) throw new Error(`${rel} is not among the source files read`);
  return code(file.text);
}
const reading = (pattern: RegExp) => files.filter(file => pattern.test(code(file.text))).map(file => file.rel);

/** Every name the unmatched money, the part taken off and the advance go by: the server's keys, the mapped fields, the props. */
const AMOUNT = '(?:unlinked_paid_amount|unlinked_taken_off_amount|taken_off_amount|advance_paid_amount|invoices_unpaid_amount|unlinkedPaid|takenOff|advancePaid)';
/** One of those names on either side of a minus on one line, or taken away with `-=`. */
const SUBTRACTS = new RegExp(`${AMOUNT}\\b[^;\\n]*\\s-=?\\s|\\s-=?\\s[^;\\n]*\\b${AMOUNT}\\b`);

describe('T10: the phone subtracts nothing', () => {
  it('T10 the source is read (the check below is not empty)', () => {
    expect(files.length).toBeGreaterThan(200);
    expect(reading(/unlinked_paid_amount/)).toEqual(
      expect.arrayContaining(['src/services/reporting/statement-service.ts', 'app/reports/customer-dues.tsx', 'app/reports/statement.tsx'])
    );
  });

  it('T10 no line under src or app takes the unmatched money, the taken-off amount or the advance away from a figure', () => {
    const found = files.flatMap(file =>
      code(file.text).split('\n').filter(line => SUBTRACTS.test(line)).map(line => `${file.rel}: ${line.trim()}`)
    );
    expect(found).toEqual([]);
  });
});

describe('T10: which answer draws which text', () => {
  it('T10 "Already taken off" and "Paid in advance" are read only by code that looks at `subtracted`', () => {
    const readers = reading(/reports\.statement\.(?:unlinkedTakenOff|advancePaid|advancePaidLabel)\b/);
    // The Statement's two lines (DuesFigures) and the row's figure (Customer dues): contract section 4.
    expect(readers).toEqual(expect.arrayContaining(['src/features/reports/DuesFigures.tsx', 'app/reports/customer-dues.tsx']));
    const blind = readers.filter(rel => !/\bsubtracted\b/.test(codeOf(rel)));
    expect(blind).toEqual([]);
  });

  it('T10 today\'s "Paid, not matched to an invoice" texts are read only by code that looks at `subtracted`', () => {
    const readers = reading(/reports\.statement\.(?:unlinkedPaid|unlinkedPaidLabel)\b/);
    expect(readers).toEqual(expect.arrayContaining(['src/features/reports/DuesFigures.tsx', 'app/reports/customer-dues.tsx']));
    const blind = readers.filter(rel => !/\bsubtracted\b/.test(codeOf(rel)));
    expect(blind).toEqual([]);
  });
});
