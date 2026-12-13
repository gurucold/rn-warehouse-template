/**
 * A screen on the native stack header gives its right-hand buttons through `headerRightOptions(...)`; any other `headerRight`
 * (a direct render function or element, or the shorthand `{ headerRight }`) brings back the grey pill on iOS 26 (WH-575).
 * Rule: a `headerRight` key (`headerRight:`, `headerRight?:` or shorthand) in app/ or src/ outside headerRightOptions.ts is an
 * offender, unless the file is on the allow-list below.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..', '..');
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'tests' || name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

// Each file here mentions `headerRight` without setting a native-header option.
const ALLOWED: Record<string, string> = {
  'src/components/form/FormStepWrapper.tsx': 'its `headerRight` is a prop of its own JavaScript header (plus a StyleSheet key), not a navigation option',
};

const files = [...sources(join(ROOT, 'app')), ...sources(join(ROOT, 'src'))].filter((f) => !f.endsWith('components/ui/headerRightOptions.ts'));
const KEY = /\bheaderRight\??\s*:/;
const SHORTHAND = /(?<![.\w])headerRight\s*[,}]/;

describe('headerRight in a stack header', () => {
  it('scans the screens', () => {
    expect(files.some((f) => f.endsWith('app/items.tsx'))).toBe(true);
    expect(files.some((f) => f.endsWith('app/customers.tsx'))).toBe(true);
    for (const allowed of Object.keys(ALLOWED)) expect(files.some((f) => f.endsWith(allowed))).toBe(true);
  });

  it('no file sets headerRight outside headerRightOptions.ts, except the allow-list', () => {
    const offenders = files
      .filter((f) => { const text = readFileSync(f, 'utf8'); return KEY.test(text) || SHORTHAND.test(text); })
      .map((f) => f.slice(ROOT.length + 1))
      .filter((f) => !(f in ALLOWED));
    expect(offenders).toEqual([]);
  });
});
