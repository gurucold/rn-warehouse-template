/**
 * A screen on the native stack header must spread `headerBackOptions` for its Back; any other `headerLeft` (an inline
 * `() => <HeaderBackButton />`, a component reference, a render prop, a shorthand) brings back the grey pill on iOS 26 (WH-574).
 * Rule: a `headerLeft` key (`headerLeft:`, `headerLeft?:` or shorthand) in app/ or src/ outside headerBackOptions.tsx is an offender,
 * unless the file is on the allow-list below.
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

// Each file here mentions `headerLeft` without setting a native-header Back.
const ALLOWED: Record<string, string> = {
  'app/_layout.tsx': 'documentPageBar only READS options.headerLeft to draw the Back in its own JavaScript header',
  'src/components/PrintJobsBottomSheet.tsx': '`headerLeft` is a StyleSheet key of the sheet, not a navigation option',
};

const files = [...sources(join(ROOT, 'app')), ...sources(join(ROOT, 'src'))].filter((f) => !f.endsWith('components/ui/headerBackOptions.tsx'));
const KEY = /\bheaderLeft\??\s*:/;
const SHORTHAND = /(?<![.\w])headerLeft\s*[,}]/;

describe('headerLeft in a stack header', () => {
  it('scans the screens', () => {
    expect(files.some((f) => f.endsWith('app/gst-details.tsx'))).toBe(true);
    expect(files.some((f) => f.endsWith('HoldingListScreen.tsx'))).toBe(true);
    for (const allowed of Object.keys(ALLOWED)) expect(files.some((f) => f.endsWith(allowed))).toBe(true);
  });

  it('no file sets headerLeft outside headerBackOptions.tsx, except the allow-list', () => {
    const offenders = files
      .filter((f) => { const text = readFileSync(f, 'utf8'); return KEY.test(text) || SHORTHAND.test(text); })
      .map((f) => f.slice(ROOT.length + 1))
      .filter((f) => !(f in ALLOWED));
    expect(offenders).toEqual([]);
  });
});
