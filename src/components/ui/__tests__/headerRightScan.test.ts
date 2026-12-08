/**
 * A screen on the native stack header gives its right-hand buttons through `headerRightOptions(...)`; a direct
 * `headerRight: <render function>` in its options brings back the grey pill on iOS 26 (WH-575).
 * The pattern is a `headerRight:` key whose value is a function or element, so it does not match a style object
 * (`headerRight: {`) or a prop type (`headerRight?:`) such as FormStepWrapper's, which draws its own JavaScript header.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..', '..');
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const files = [...sources(join(ROOT, 'app')), ...sources(join(ROOT, 'src'))].filter((f) => !f.endsWith('headerRightOptions.ts') && !f.includes('/tests/'));
const DIRECT = /\bheaderRight\s*:\s*[^{\s]/;

describe('direct headerRight in a stack header', () => {
  it('scans the screens', () => {
    expect(files.some((f) => f.endsWith('app/items.tsx'))).toBe(true);
    expect(files.some((f) => f.endsWith('app/customers.tsx'))).toBe(true);
  });

  it('no screen sets headerRight directly outside headerRightOptions.ts', () => {
    const offenders = files.filter((f) => DIRECT.test(readFileSync(f, 'utf8'))).map((f) => f.slice(ROOT.length + 1));
    expect(offenders).toEqual([]);
  });
});
