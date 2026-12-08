/**
 * A screen on the native stack header must spread `headerBackOptions` for its Back; an inline
 * `headerLeft: () => <HeaderBackButton />` brings back the grey pill on iOS 26 (WH-574).
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..', '..');
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'node_modules' ? [] : sources(path);
    return /\.tsx$/.test(name) ? [path] : [];
  });
}

const files = [...sources(join(ROOT, 'app')), ...sources(join(ROOT, 'src'))].filter((f) => !f.endsWith('headerBackOptions.tsx') && !f.includes('/tests/'));
const INLINE = /headerLeft\s*:\s*\(\s*\)\s*=>\s*(<HeaderBackButton\b[^>]*\/>|\(\s*<HeaderBackButton\b[^>]*\/>\s*\))/;

describe('inline Back in a stack header', () => {
  it('scans the screens', () => {
    expect(files.some((f) => f.endsWith('app/gst-details.tsx'))).toBe(true);
    expect(files.some((f) => f.endsWith('HoldingListScreen.tsx'))).toBe(true);
  });

  it('no screen sets headerLeft to a bare HeaderBackButton outside headerBackOptions.tsx', () => {
    const offenders = files.filter((f) => INLINE.test(readFileSync(f, 'utf8'))).map((f) => f.slice(ROOT.length + 1));
    expect(offenders).toEqual([]);
  });
});
