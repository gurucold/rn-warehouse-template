/**
 * A file that turns the native stack header on (`headerShown: true`) must also spread `...headerBackOptions` (an import alone is not enough), or the screen has a
 * header without the Back that avoids the iOS 26 grey pill (WH-574). Neither of the headerLeft scans can see this case.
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

// Each file here sets headerShown: true without headerBackOptions, for a reason checked in the source.
const ALLOWED: Record<string, string> = {
  'app/reports/holding-list.tsx': 'renders HoldingListScreen, whose own Stack.Screen sets headerShown: true with ...headerBackOptions',
};

const files = [...sources(join(ROOT, 'app')), ...sources(join(ROOT, 'src'))];
const SHOWN = /headerShown:\s*true/;

describe('headerShown: true needs headerBackOptions', () => {
  it('scans the screens', () => {
    expect(files.filter((f) => SHOWN.test(readFileSync(f, 'utf8'))).length).toBeGreaterThan(20);
    for (const allowed of Object.keys(ALLOWED)) expect(files.some((f) => f.endsWith(allowed))).toBe(true);
  });

  it('every file with headerShown: true also spreads ...headerBackOptions, except the allow-list', () => {
    const offenders = files
      .filter((f) => { const text = readFileSync(f, 'utf8'); return SHOWN.test(text) && !/\.\.\.headerBackOptions\b/.test(text); })
      .map((f) => f.slice(ROOT.length + 1))
      .filter((f) => !(f in ALLOWED));
    expect(offenders).toEqual([]);
  });
});
