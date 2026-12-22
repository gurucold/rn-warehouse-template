# Dependency security review — 2026-09-14

## domutils 4.1.0 — 2026-12-23

- **What failed.** `npm run audit:dependencies` reported `FAIL_UNREPAIRED_DEPENDENCIES` on five new advisories against `domutils`,
  all fixed in 4.1.0: GHSA-42h4-gpjh-8xhf (high, `>=1.3.0 <=4.0.2`, `removeSubsets()` slow on many nodes), GHSA-qx47-vpjg-465w
  (`>=3.1.0 <=4.0.2`, `find()` and `findAll()`), GHSA-pvqx-4ghw-x6gp (`>=1.5.0 <=4.0.2`, comparing positions), GHSA-5pwf-qwq7-cwxj
  (`>=1.0.0 <=4.0.2`, `findOne()` and `existsOne()`) and GHSA-f3vc-4w2g-4762 (`>=1.1.0 <=4.0.2`, reading text). `css-select` and
  `react-native-svg` failed only because they depend on it. The three `css-what` advisories in the same chain are the ones
  accepted below with a verified backport; they did not change.
- **Where it comes from.** `react-native-svg` 15.16.0 > `css-select` 5.2.2 > `domutils` 3.2.2. Only `react-native-svg/css` loads
  `css-select`. Nothing in `src/` or `app/`, and no installed package, imports `react-native-svg/css`; the app imports shapes from
  `react-native-svg`, whose entry file does not load it. The gate's `shippedPaths` looks only at `glob` and `minimatch` and says
  nothing about this package.
- **Fixed by an override, no accepted advisory.** `css-select` 5.2.2 asks for `domutils` ^3.0.1 and no 3.x release is fixed, so
  `package.json` `overrides` pins `"domutils@>=3.0.0 <4.1.0": "4.1.0"`, the first fixed one. It brings `dom-serializer` 3.2.0,
  `domhandler` 6.0.1, `domelementtype` 3.0.0 and the `entities` 9.0.0 already installed. `react-native-svg` and `css-select` stay.
- **What differs in 4.x.** It is an ES module only, which `css-select` loads with `require`; every Node version in `engines.node`
  can do that. It no longer exports `isTag`, which `css-select` 5 needs when it is called without an `adapter`.
  `react-native-svg/css` always passes its own adapter, and a sample SVG with a `<style>` block gave the same result with 3.2.2
  and 4.1.0, with no `domutils` function called. Do not call `css-select` 5 without an adapter while this override stands.
- **Not tried.** Metro and Jest loading `react-native-svg/css`: nothing here imports it.
- **When to remove it.** When `react-native-svg` asks for a `css-select` that takes a fixed `domutils` itself.

## plist 5.0.1 and parse5 8.1.1 — 2026-12-22

- **What failed.** `npm run audit:dependencies` reported `FAIL_UNREPAIRED_DEPENDENCIES` on two new high advisories:
  GHSA-rwwr-mcmf-whxp (`plist` `<5.0.1`, a crafted binary property list exhausts the memory) and GHSA-wp8c-jm64-5g84 (`parse5`
  `>=7.0.0 <8.1.1`, two low surrogates in a row throw). Every other failing entry was a package that depends on one of them.
- **Where they come from.** `plist` 3.1.1 through `@expo/config-plugins` > `xcode` > `simple-plist` (iOS prebuild tooling);
  `parse5` 7.3.0 through `jest-expo` > `jest-environment-jsdom` > `jsdom` (a Jest environment this project does not use).
  Neither is in the shipped app.
- **Fixed by overrides, no accepted advisory.** `simple-plist` asks for `plist` ^3 and `jsdom` 26 for `parse5` ^7, and neither line
  has a fixed release, so `package.json` `overrides` pins `"plist": "5.0.1"` and `"parse5@>=7.0.0 <8.1.1": "8.1.1"`, the first
  fixed ones. `parse5` brings `entities` 9.0.0 (was 6.0.1); no other version moved. `plist` is pinned without a range because npm
  10 silently leaves a range-keyed entry (`"plist@<5.0.1"`) out for this path; `npm ls plist` must say `overridden`.
- **Both are ES modules only.** `simple-plist` and `jsdom` load them with `require`, which every Node version in `engines.node`
  can do. No Jest test here loads either: the plugin tests mock `@expo/config-plugins` and none uses the jsdom environment.
  Whether Jest's own module loader takes them was not tried.
- **What was compared, before and after.** `simple-plist` writes the same text and reads the same values, except that a `<data>`
  value is a `Uint8Array` instead of a `Buffer`; `xcode` reads only a data model's version name with it. `jsdom` gives the same
  documents for the same HTML. `npx expo config --type prebuild` prints the same configuration.
- **When to remove them.** When `xcode`/`simple-plist` or `jest-expo`/`jsdom` ask for a fixed version themselves.

## Scheduled review of glob and minimatch — 2026-12-14

- **What was reviewed.** Ahead of the `2026-12-15` UTC expiry on the 5 `glob`/`minimatch` `acceptedWithoutRepair`
  entries (`GHSA-3g3m-2fjr-6pw4`, `GHSA-qxr8-q827-836c`, `GHSA-c6wh-w8c3-cv3g`, `GHSA-g3hv-75wg-m249`,
  `GHSA-c859-jr93-m5j4`), the production and dev trees were checked on `main` (`f2ad57dd`).
- **What is already clean.** `expo@58.1.3` and `eslint@10.15.0` no longer pull vulnerable `glob`/`minimatch`
  (resolved to `minimatch@11.0.10` / `3.1.5`).
- **Remaining dev/build-tooling paths.** `jest@30.5.2`, `jest-expo@58.0.16` (`babel-jest@29.7.0` →
  `test-exclude@6.0.0` → `glob@7.2.3`), `babel-plugin-module-resolver@5.0.3` (`glob@9.3.5` → `minimatch@8.0.7`),
  `test-exclude@7.0.2` (`glob@10.5.0` → `minimatch@9.0.9`), and `@sentry/bundler-plugins@10.75.2` (`glob@13.0.6`).
  Upstream fixes live in `glob@14.0.6+` (major not accepted by Jest/Babel/Sentry) and `minimatch@11` (breaks
  `glob@9`/`10`).
- **Shipped tree and decision.** `shippedPaths: []` (none of the 5 advisories reach the shipped Android/iOS
  bundle). Owner renewed all 5 `acceptedWithoutRepair` entries to **2027-02-12** (`+60 days`); `acceptedAdvisories`
  and `toolingParents` remain unchanged.

## css-what 6.2.2 — 2026-12-13

- **What failed.** `npm run audit:dependencies` failed (`FAIL_UNREPAIRED_DEPENDENCIES`) on three new moderate advisories
  against `css-what` published after 2026-12-08: `GHSA-4x64-245j-54h4` (`>=3.0.0 <8.1.0`, raw CSS structural delimiters
  accepted/re-emitted in selectors), `GHSA-2xp8-p559-r942` (`>=2.0.0 <8.1.0`, deeply nested selectors overflow parser call
  stack), and `GHSA-9j36-46c5-8qff` (`>=3.0.0 <8.1.0`, serializing deeply nested selector ASTs exhausts call stack).
  `css-what@6.2.2` enters through `react-native-svg@15.16.0` (latest `15.16.2` still declares `css-select: ^5.1.0`) →
  `css-select@5.2.2` (CommonJS `require("css-what")`) → `css-what@6.2.2`. Upstream fixed release `css-what@8.1.0` is
  ESM-only (`"type": "module"`) and requires `css-select@7.0.0`, so no compatible upstream CJS release is reachable through
  `react-native-svg`.
- **The repair is a local backport of the upstream `css-what@8.1.0` fixes into all four loadable files of `css-what@6.2.2`**
  (`lib/commonjs/parse.js` for package `main`, `lib/es/parse.js` for package `module`, `lib/commonjs/stringify.js`, and
  `lib/es/stringify.js`). In `parse.js`, `reName` now excludes `{`, `}`, `@`, and `(` from unescaped leading name characters
  (`GHSA-4x64-245j-54h4`), and `parseSelector` uses an explicit heap stack for nested functional pseudos (`:is`, `:not`,
  `:has`, `:where`, `:matches`, `:host`, `:host-context`) instead of recursion (`GHSA-2xp8-p559-r942`). In `stringify.js`,
  `charsToEscapeInName` adds the remaining CSS structural delimiters (`%`, `'`, `#`, `>`, `<`, `/`, `,`, `;`, `=`, `&`,
  `?`, `@`, `` ` ``, `{`, `}`) and `escapeName` hex-escapes NUL (`\fffd `), control/DEL characters, lone hyphens, and
  leading digits (preserving numeric arguments on `nth-child`, `nth-last-child`, `nth-of-type`, `nth-last-of-type`,
  `GHSA-4x64-245j-54h4`), while `stringify` replaces recursion with an explicit stack (`GHSA-9j36-46c5-8qff`).
- `scripts/security-backports.json` verifies exact `6.2.2` checksums, exempts `>=8.1.0` (`fromVersion: "8.1.0"`), and refuses
  any other unreviewed `css-what` version. `acceptedAdvisories` lists all three GHSAs with their exact `npm audit` ranges
  and review date **2027-02-13**. At that date check whether `react-native-svg` / `css-select` has adopted an ESM-compatible
  or CJS-fixed `css-what` release; if so, upgrade and remove the entries and backport.
- `npm run audit:dependencies` reports `PASS_WITH_VERIFIED_BACKPORTS` again (`css-what`, `css-select`, and `react-native-svg`
  covered).

## New advisories on cross-spawn, ws, terser, minimatch and glob — 2026-12-05

- **What failed.** `npm run audit:dependencies` reported `FAIL_UNREPAIRED_DEPENDENCIES` (7 high or critical, 22 moderate) on
  advisories published after 2026-11-30: cross-spawn (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f), ws
  (GHSA-37g9-w4hg-h9qr), terser (GHSA-6jpm-p5cq-9q44), minimatch (GHSA-cf2h-pxjq-68xw, GHSA-c859-jr93-m5j4, GHSA-3924-r96c-gp9w),
  glob (GHSA-qxr8-q827-836c, GHSA-c6wh-w8c3-cv3g, and GHSA-3g3m-2fjr-6pw4 republished with the range `>=9.0.0 <13.0.7`) and
  node-forge (GHSA-w73w-hhm4-q25p, low).
- **Fixed by updates in range.** cross-spawn 7.1.2, ws 7.5.14 and 8.23.1, terser 5.51.4 (lockfile only). The `overrides` now
  pin `"minimatch@>=7.0.0 <11.0.10": "11.0.10"` and `"test-exclude@^7.0.0": { "minimatch": "11.0.10" }`, so every minimatch 11
  copy (including ESLint's, which were 11.0.9) is 11.0.10, and `node-forge` 1.4.4. The glob 9 and glob 10 copies keep minimatch
  8.0.7 and 9.0.9 as before. No Expo, React Native, Jest or ESLint version moved.
- **Accepted without a repair, build and dev tooling only (owner decision 2026-12-05, review by 2026-12-15).** Four entries in
  `acceptedWithoutRepair`, in the same way as the 2026-10-31 acceptance below: glob GHSA-3g3m-2fjr-6pw4 with its new range,
  GHSA-qxr8-q827-836c (`>=13.0.5 <=14.0.5`) and GHSA-c6wh-w8c3-cv3g (`<=14.0.5`), fixed only from glob 14.0.6 while the
  dependents ask for ^7, ^9, ^10 and ^13 (Jest 30.5.2, `test-exclude` 7.0.2, `babel-plugin-module-resolver` 5.0.3,
  `@sentry/bundler-plugins` 10.78.0); and minimatch GHSA-c859-jr93-m5j4 (`>=7.4.0 <=11.0.7`), limited like GHSA-g3hv-75wg-m249
  to copies installed under a glob (`nodesEndWith`), since 8.x and 9.x have no fixed release and 11 breaks glob 9 and 10. The
  shipped-tree guard and `toolingParents` are unchanged; on 2026-12-05 it found no shipped path. The gate reports
  `PASS_WITH_ACCEPTED_TOOLING_ADVISORIES`. At the 2026-12-15 review, check all four with the two older entries.

## Expo SDK 58 — 2026-10-31

- **What moved.** Expo SDK 57 to 58 (React Native 0.86.3 to 0.88.1, React 19.2.3 to 19.3.0, Expo Router 58 with React
  Navigation 8 inside it, Jest 30 with jest-expo 58). No advisory was accepted
  or suppressed by this step.
- **One postinstall patch less.** Expo Router 58 no longer depends on `query-string`, so the query-string decoder adapter
  (`scripts/patch-navigation-decoder.mjs`) was removed. `decode-uri-component` is no longer installed either, so its
  `overrides` pin, its `transformIgnorePatterns` entry and the Dependabot ignore for `query-string` were removed. Postinstall now
  runs the USB loopback patch of `@expo/cli` and the security backports. The sections below that speak of two adapters,
  query-string or decode-uri-component describe SDK 57.
- **zod backport removed.** See the section after this one.
- **Node range.** `engines.node` is `^22.18.0 || ^24.3.0 || >=26.0.0`: the repository's own minimum of 22.18 intersected with what
  React Native 0.88, Metro and Expo 58 support (`^22.13 || ^24.3 || >=26`). Node 23 and 25 are no longer admitted.
- **Android toolchain.** React Native 0.88 builds with compile SDK 37, build tools 37.0.0, NDK 27.1.12297006 and Android Gradle
  Plugin 9.2.1. Google publishes API 37 as `platforms;android-37.0`; there is no `platforms;android-37`. Target SDK stays 36.
- **glob and minimatch (the copies under glob 9 and 10): accepted without a repair, build and dev tooling only (owner decision 2026-10-31, review by 2026-12-15).**
  `npm run audit:dependencies` failed with `FAIL_UNREPAIRED_DEPENDENCIES` on two moderate advisories published on 2026-10-30:
  GHSA-3g3m-2fjr-6pw4 (`glob` `>=9.0.0 <=14.0.1`, fixed in 14.0.2) and GHSA-g3hv-75wg-m249 (`minimatch` `>=7.0.0 <11.0.1`, denial of
  service, fixed in 11.0.1). A fix needs `glob` 14 and `minimatch` 11, but the dependents ask for `glob` ^7, ^9, ^10 and ^13
  and `minimatch` ^3, ^8, ^9 and ^10, so no lockfile update reaches them, and an `overrides` pin across those majors would
  break callers that use the old APIs. They are accepted for as long as nothing the app ships contains them.
  - **minimatch 11.0.1 override (2026-11-06).** `package.json` `overrides` carries `"minimatch@>=7.0.0 <11.0.1": "11.0.1"`,
    `"test-exclude@^7.0.0": { "minimatch": "11.0.1" }`, `"glob@^9.0.0": { "minimatch": "8.0.7" }` and
    `"glob@^10.0.0": { "minimatch": "9.0.9" }`. The minimatch copies of `eslint`, `@eslint/config-array`,
    `@typescript-eslint/typescript-estree`, `@expo/fingerprint`, Jest's own packages and `glob` 13 resolve to 11.0.1.
    `glob` 9.3.5 (under `babel-plugin-module-resolver`) and `glob` 10.5.0 (under Jest, `jest-expo` and `test-exclude` 7) keep their
    own `minimatch` (8.0.7 and 9.0.9, the versions they had before): they test `p instanceof RegExp` on what `Minimatch#parse`
    returns, and 11 returns a matcher object instead, so with 11 a magic pattern such as `src/*/*.ts` returns nothing and
    `**/*.ts` throws. Those two copies are still inside GHSA-g3hv-75wg-m249 (`>=7.0.0 <11.0.1`). They are covered by an
    `acceptedWithoutRepair` entry for that advisory (the gate accepts by package and the advisory's range, so it cannot be limited
    to the glob parents; the shipped-tree check still fails if a runtime package declares `minimatch` outside `toolingParents`),
    review by 2026-12-15 with `glob`. `minimatch` 3.1.5 (`test-exclude` 6, `@eslint/eslintrc`, `glob` 7) is outside the advisory
    and unchanged. `glob` 13.0.6 is not fixed by this: its main entry bundles its own older `minimatch`, so the advisory code
    still runs in Expo CLI's `glob` calls. `glob` stays accepted. Checked with `glob.sync` on `src/*/*.ts` and `**/*.ts` through
    the glob 9, glob 10 and glob 13 copies: all return the files.
  - **What reaches the bundle: nothing.** On 2026-10-31 a static trace of every `require` and `import` (relative, aliased and
    package, with the packages' `react-native`, `browser` and `exports` entries) from the app entry and every `app/` route found
    4195 files in 130 packages. Neither `glob` nor `minimatch` is among them, and neither are `@expo/cli`, `@expo/config`,
    `@expo/config-plugins`, `@expo/fingerprint`, `@expo/metro-config` or `@sentry/bundler-plugins`. It over-approximates (a
    `require` inside a function counts), and it is not a Metro build: no bundle was made on this host in this step. `expo-updates` is no longer
    installed (WH-105), so it is not in the graph. The last full bundle check was 2026-10-24 (see the section on the Expo 57 line below).
  - **Who declares them in the production tree** (`npm ls --omit=dev --all`): `@expo/cli`, `@expo/fingerprint` and
    `@expo/metro-config` (through `expo`), `@expo/config-plugins` (through `expo-sharing`), `@expo/config` and
    `@sentry/bundler-plugins` (through `@sentry/react-native`). All are Expo or Sentry command-line,
    prebuild or bundler code. Everything else that carries the advisories (Jest, ESLint, typescript-eslint, Babel's
    istanbul plugin and `test-exclude`) is a dev dependency.
  - **How the gate stays safe.** `scripts/audit-dependencies.mjs` has a second list, `acceptedWithoutRepair` (advisory, package,
    range, reason, `reviewBy`), apart from `acceptedAdvisories`, which keeps its rule that every entry has a verified local
    backport. The gate also reads `npm ls --omit=dev --all --long --json` and fails (`SHIPPED:`) when `glob` or `minimatch` is
    declared by anything outside `toolingParents` (the list above), including the app itself. That tree keeps an optional
    peer that a dev dependency installs (lockfile `devOptional`), such as `expo-router > @testing-library/react-native >
    jest` since WH-273; the gate does not follow an edge that is an optional peer of its parent, `devOptional` and in the
    app's devDependencies, because the app does not ship it (an Android export on 2026-11-21 had no `@testing-library` or
    `test-renderer` in the bundle). A required peer, an optional peer that production also needs, and an
    `optionalDependencies` edge are still followed. From the day after `reviewBy`
    the entries are `REVIEW_OVERDUE` and the gate fails, as for the backported ones. Tests are in
    `scripts/audit-dependencies.test.mjs`. The result carries `reviewByWithoutRepair` and `shippedPaths`.
  - **At 2026-12-15:** check whether `@expo/*`, Jest and ESLint have moved to `glob` 14 and `minimatch` 11 (`npm outdated`,
    the advisories' pages). If so, upgrade and delete the entries; if not, move the date in the same pull request as a note
    here. A new Expo or Sentry release that makes a runtime package declare either one makes the gate fail by itself.
  - The gate now reports `PASS_WITH_VERIFIED_BACKPORTS` (deepmerge and braces are still backported); the two tooling
    advisories appear under `covered` for the 44 packages that depend on them.

## deepmerge 4.3.1 — 2026-10-28

- **What failed.** `npm run audit:dependencies` reported `FAIL_UNREPAIRED_DEPENDENCIES`: `expo` and `@expo/cli` also carried
  GHSA-gcqx-w48m-w2h4 (deepmerge `>=4.2.0 <=4.3.1`, low, CVSS 5.3, "mergeObject() allows prototype poisoning of returned
  objects"), which has no patched release. deepmerge 4.3.1 comes in through `expo` > `@expo/config` and `jest-config` (one
  copy at `node_modules/deepmerge`); `react-native-paper` brings a separate 3.3.0 copy (see below).
- **The repair is a local copy of the upstream approach (PR 277, open, unmerged).** `mergeObject` copied keys into a new
  object with plain assignment, so an own `__proto__` key (what `JSON.parse` produces) invoked the legacy setter and made the
  returned object inherit an attacker-chosen prototype whenever the target was a null-prototype object, held a `null`
  placeholder, or carried its own `__proto__`. `scripts/security-backports.json` patches `dist/cjs.js` (the package `main`)
  and `dist/umd.js` with a `setProperty` helper that defines the `__proto__` key as an ordinary own data property and assigns
  every other key as before; both copy loops use it. No key is dropped, so every other merge result is identical.
  (`index.js` is source that requires `is-mergeable-object`, which is not installed; nothing loads it.)
- The installer repairs exactly 4.3.1, exempts exactly 3.3.0 (the copy under `react-native-paper`) and refuses any other
  deepmerge version it has no entry for.
- **deepmerge 3.3.0 is exempted, not repaired.** It is outside the advisory's range (`>=4.2.0 <=4.3.1`), but only because 4.2.0
  introduced the guard the advisory bypasses: the 3.3.0 `mergeObject` has no prototype guard at all and is open to the same
  kind of poisoning. It ships in the app through `react-native-paper`'s theme provider
  (`@callstack/react-theme-provider`), which merges only app-defined theme objects, never untrusted input. The manifest
  names it by exact version (`unaffected` entry with `version`); a different old copy is refused until reviewed. Whether to
  patch it too is an owner decision.
- `acceptedAdvisories` lists GHSA-gcqx-w48m-w2h4 with the advisory's own range (`>=4.2.0 <=4.3.1`), review date
  **2027-01-28**. At that date check whether deepmerge has released a fix (and whether `expo`/`jest-config` take it), and if
  so delete the entry and its backport. The 4.3.1 copy runs in the Expo CLI and in tests; the 3.3.0 copy is in the app
  bundle (see above).
- `npm run audit:dependencies` is `PASS_WITH_VERIFIED_BACKPORTS` again.

## zod backport removed — Expo SDK 58

`@expo/cli` 58.1.18 (and 58.1.19) no longer depends on `zod`, so the nested `node_modules/expo/node_modules/zod` 3.25.76 that the local size
gate patched is gone from the lockfile. The only zod left is the dev-only 4.6.7 that `eslint-plugin-react-hooks` and
`zod-validation-error` use, which is past the fix (GHSA-mrhx-c7xc-m3w5 is fixed in 4.6.6). The zod entries were therefore removed
from `scripts/security-backports.json`, its tests and `acceptedAdvisories`; the accepted set is braces, sprintf-js and deepmerge.
Wherever the sections below describe the zod repair, they are superseded by this one.

## node-forge 1.4.1 — 2026-10-27

- **What moved.** `package.json` `overrides` pinned `node-forge` to 1.4.1 on 2026-10-27; it now pins 1.4.4 (2026-12-05). Both consumers then (`@expo/cli` through `expo`, and
  `@expo/code-signing-certificates` through `expo-updates`, since removed from the app, WH-105) resolved the one copy. Today only `@expo/cli` through `expo` reaches `@expo/code-signing-certificates` and `node-forge` (`npm ls`). 1.4.1 was published on 2026-10-27 with fixes
  for about ten high advisories, so the audit would otherwise have listed them as `UNREPAIRED`.
- **The local GHSA-86w9-cpqp-85rv repair is retired.** It copied upstream PR 1152, which was closed unmerged. 1.4.1 instead
  re-encodes the DigestInfo canonically and compares the bytes (`lib/rsa.js`), which rejects the same forgery and more.
  `scripts/security-backports.json` now declares node-forge `unaffected` from 1.4.1 (the same mechanism the zod entry used, since removed) and no
  longer patches it; the patch script refuses any other node-forge version. The regression test in
  `scripts/security-backports.test.mjs` is unchanged and now runs against the installed, unpatched copy (1.4.4 today): a signature whose
  DigestInfo carries an extra nested DigestAlgorithm element must fail `verify`.
- **Accepted set now.** Three advisories, each repaired locally: braces (GHSA-vfj7-8cjw-p6xm, review by 2027-01-10), sprintf-js
  (GHSA-hp3w-g68c-fv3c, 2027-01-10) and zod (GHSA-mrhx-c7xc-m3w5, 2027-01-24; removed again, see the SDK 58 section). `npm run audit:dependencies` reports
  `PASS_WITH_VERIFIED_BACKPORTS`. The Dependabot ignore for node-forge is removed, so Dependabot proposes node-forge updates again.
- The tables and notes below describe the state before this change; where they say node-forge is repaired locally or has no fixed
  release, they are superseded by this section.

## Operator install: what `npm audit` still reports — 24 October 2026

`npm audit` still reports 6 high entries on the Expo 57 line; the gate accepts them all, because each resolves to a
verified local repair (`PASS_WITH_VERIFIED_BACKPORTS`). The lockfile resolves the dev-only `zod` that
`eslint-plugin-react-hooks` and `zod-validation-error` use to 4.6.7 (it was 4.6.5, inside the advisory range
GHSA-mrhx-c7xc-m3w5 `<4.6.6`, and the ranges allow `^4`). The other copies have no fix in this line:

| Package | Advisory | Pulled in by | Fixed version |
| ------- | -------- | ------------ | ------------- |
| `node-forge` (history) | GHSA-86w9-cpqp-85rv | `@expo/cli`; the 2026-10-27 finding also named `expo-updates` through `@expo/code-signing-certificates`, since removed from the app | 1.4.1 (2026-10-27); no longer accepted, see the section above |
| `@expo/cli`, `expo`, `@expo/code-signing-certificates` (and `expo-updates` until WH-105) | the node-forge row above, as dependents | | follow the row above |

- These are build and development tools: the Expo CLI (Metro, prebuild, export) and the code-signing of over-the-air updates
  (off in this template, see below). They run on the developer's machine, not in the app. On 2026-10-24 `npx expo export
  --platform android --source-maps` produced a bundle whose source map lists 3666 modules, none from `node-forge`,
  `@expo/code-signing-certificates`, `@expo/cli` or `zod` (the only name match is Sentry's unrelated `zoderrors.js`);
  `expo-updates` was not installed from WH-105 on (before that, its runtime JavaScript only).
- No fixed version exists in the Expo 57 line. **Do not run `npm audit fix --force`**: it proposes `expo@54.0.38`, a downgrade
  by three SDKs, and breaks the project.

## The audit gate, install check and update channels — 11 October 2026

From the 2026-10-10 review. No dependency version changed.

**What `npm run audit:dependencies` accepts.** The gate replaces
`npm audit --audit-level`, and it used to judge only high and critical
entries: the 53 high entries passed because each one resolves to a backported
advisory, and the 5 moderate ones were not looked at, so a new moderate
advisory in a shipped package could not fail a build. It now works from one
list, `acceptedAdvisories` in `scripts/audit-dependencies.mjs`:

| Advisory            | Package and range           | Why it is accepted                                                                        | Review by  |
| ------------------- | --------------------------- | ----------------------------------------------------------------------------------------- | ---------- |
| GHSA-vfj7-8cjw-p6xm | braces `<=3.0.3`            | Repaired locally (depth bound); no patched release                                        | 2027-01-10 |
| GHSA-hp3w-g68c-fv3c | sprintf-js `<=1.1.3`        | Repaired locally (precision bound); no patched release                                    | 2027-01-10 |
| GHSA-gcqx-w48m-w2h4 | deepmerge `>=4.2.0 <=4.3.1` | Repaired locally in 4.3.1 (own `__proto__` key defined, not assigned); no patched release | 2027-01-28 |

Since 2026-10-31 a second list, `acceptedWithoutRepair`, holds advisories accepted for build and dev tooling only, with no local
repair (a package of the shipped tree makes the gate fail):

| Advisory            | Package and range             | Why it is accepted                                                          | Review by  |
| ------------------- | ----------------------------- | --------------------------------------------------------------------------- | ---------- |
| GHSA-3g3m-2fjr-6pw4 | glob `>=9.0.0 <13.0.7`        | Build and dev tooling only; not in the app bundle; no fixed release in the majors the dependents accept | 2026-12-15 |
| GHSA-qxr8-q827-836c | glob `>=13.0.5 <=14.0.5`      | Build and dev tooling only; fixed only from glob 14.0.6 (2026-12-05)        | 2026-12-15 |
| GHSA-c6wh-w8c3-cv3g | glob `<=14.0.5`               | Build and dev tooling only; fixed only from glob 14.0.6 (2026-12-05)        | 2026-12-15 |
| GHSA-g3hv-75wg-m249 | minimatch `>=7.0.0 <11.0.1`   | Only the copies under glob 9 and 10 (8.0.7, 9.0.9); build and test tooling; 11 breaks their RegExp check | 2026-12-15 |
| GHSA-c859-jr93-m5j4 | minimatch `>=7.4.0 <=11.0.7`  | Only the copies under glob 9 and 10 (8.0.7, 9.0.9); no fixed 8.x or 9.x; build and test tooling (2026-12-05) | 2026-12-15 |

- Every entry of the npm report at **moderate, high or critical** must resolve
  to advisories on this list, with the same package and affected range, and
  every installed copy must carry the repair
  (`scripts/security-backports.json`). Anything else is `UNREPAIRED` and the
  command exits 1.
- Low and info entries do not fail the command. They are listed under
  `belowThreshold` in its output and in the CI report artifact.
- npm's totals are reconciled against the judged entries at every severity, so
  an entry cannot be passed over.
- **The acceptance ends on the review date.** From the day after `reviewBy`
  the entry is reported as `REVIEW_OVERDUE` and the command exits 1, on every
  branch, until someone does the review: check the advisory and the package
  for a fixed release; if there is one, upgrade and delete the entry and its
  backport; if not, move the date (three months is the habit) in the same pull
  request as a note here. A test keeps this list equal to the advisories in the
  backport manifest.
- Review the `overrides` in `package.json` on the same date. They are exact
  pins that Dependabot does not edit, so a later fix release of `postcss`,
  `compression`, `source-map-js` or
  `shell-quote` is adopted only by hand. (The `uuid` pin under `xcode` was
  removed with expo 57.0.31: xcode 4 no longer depends on `uuid`.) A new
  advisory against a pinned version at moderate or above now fails this gate.

**Installs with scripts turned off.** The USB loopback binding and the backports are
applied by the npm `postinstall` script and by nothing else. `npm ci
--ignore-scripts`, or `ignore-scripts=true` in a developer's own `.npmrc`,
leaves `node_modules` as published and prints nothing. `npm start`, `npm run
android`, `npm run ios`, `npm run web` and `npm test` now run
`scripts/check-install.mjs` first; it reads the installed files, writes
nothing, and stops with the command to run (`npm run postinstall`) when a
patch is missing. Commands started with `npx` or Gradle directly (`npx expo
export`, `npx expo prebuild`, `./gradlew`) are not covered: run
`node scripts/check-install.mjs` or `npm run verify:backports` before them, as
the build runbooks do.

**Dependabot.** Every `ignore` entry in `.github/dependabot.yml` now names the
update types it ignores. Version updates are held back exactly as before. An
entry with a name alone can also hold back the security pull request for that
package; an entry with `update-types` does not. A security pull request for a
package that a backport or adapter pins will fail CI until the patch is
reviewed; that failure is the notice.

**Workflows.** Actions are referenced by commit with the release in a comment
(`actions/checkout` v7.0.1, `actions/setup-node` v6.5.0, `actions/setup-java`
v6.0.1, `actions/upload-artifact` v6.0.0, read with `git ls-remote` on
2026-10-11); Dependabot's monthly `github-actions` update moves the hash and
the comment together. Every checkout sets `persist-credentials: false`.
`scripts/workflows.test.mjs` checks all three points.

**Over-the-air updates are removed (WH-27).** Every change ships through the store, so `expo-updates`, the runtime version, the `updates` block of
`app.json` and the in-app update prompt are gone. Remote JavaScript cannot run with the user's session; the version gate ("Update the app") is unchanged.
`scripts/ota-updates.test.mjs` is the guard for this: it fails if `app.json` gets an `updates` block or a runtime version back, if `package.json`
lists `expo-updates`, or if `package-lock.json` has an entry for it or its own packages. Do not delete it. `@sentry/react-native` lists `expo-updates`
as an optional peer, and `npm ci` installs an optional peer left in the lockfile, so since WH-105 the lockfile carries no such entry; the app also
leaves Sentry's `ExpoUpdatesListener` integration out (`src/config/sentryConfig.ts`).

## Expo SDK 57 upgrade — 10 October 2026

The app moves from Expo SDK 54 / React Native 0.81.5 to **Expo SDK 57 / React
Native 0.86.3** (React 19.2.3, TypeScript 6.0). Every Expo-managed package is at
the version `expo install --check` expects. SDK 58 was still a pre-release.
Jest stays on 29 and Babel on 7 because SDK 57's `jest-expo` and
`babel-preset-expo` still use them.

- **Metro pin removed.** SDK 57 ships Metro 0.84.5, which is newer than the
  0.83.8 pin and still has no `image-size` dependency. The dependency test now
  checks for a Metro release at or above 0.83.8 without `image-size`.
- **Watcher adapter removed.** `scripts/patch-expo-metro.mjs` only bridged SDK
  54's watcher and the pinned Metro. It now applies just the USB loopback binding
  to `@expo/cli` 57.0.28, hash-checked the same way as before.
- **React Navigation lives inside Expo Router.** Expo Router 57 includes React
  Navigation, so `@react-navigation/*` is no longer installed. The query-string
  decoder adapter still applies, and its test drives Expo Router's copy of
  `getStateFromPath`/`getPathFromState`.
- **Splash screen through its plugin.** SDK 57 builds the native splash only
  from the `expo-splash-screen` config plugin, so the `app.json` splash
  settings moved there unchanged.
- **Audit.** The raw npm report still names only the three locally backported
  advisories (node-forge, braces, sprintf-js). There are more paths to them
  (58 entries, 53 high), and `npm run audit:dependencies` reports no unresolved
  findings.

The remaining overrides (PostCSS, UUID under `xcode`, decode-uri-component (removed in the SDK 58 step),
compression, source-map-js, shell-quote) are unchanged; each pins a version at
or above what SDK 57 resolves.

## Verified security backports and extended campaign — 3 October 2026

The user explicitly extended the campaign beyond its original 48-hour deadline
until blockers are removed and the full eight-hour soak starts. The separate
native attempt limits and fixture protections remain in force.

Mobile source now applies two local dependency repairs during npm postinstall.
The node-forge 1.4.0 RSA parser change is byte-identical to upstream PR #1152,
commit ceba34402e329f0365134f23fe19898756527d65 (still open/unmerged). The local
braces 3.0.3 correction bounds parser and direct AST walker depth, including
parentheses and cycles. Original package versions and lockfile identities stay
visible. Every installed copy must match reviewed original/patched checksums;
unexpected versions, source changes and symlink targets are refused before any
patch writes.

The user specifically approved replacing the raw-only npm audit CI gate with
source-verified backport evaluation. `npm run audit:dependencies` retains the
raw npm report: 50 high findings remain in published-package metadata. The
approved gate reports PASS_WITH_VERIFIED_BACKPORTS only when all high/critical
paths resolve to the two repaired advisories and every affected installed copy
is verified. It rejects unknown advisories, changed ranges, missing patches,
unverified copies, unresolved graph cycles, inconsistent counts and audit errors.
CI retains both raw report and source-verification artifacts. This is local
backport acceptance, not a claim that upstream published patched releases.

Security regressions reproduce the original defects and pass after patching.
Valid native PKCS1/PSS signatures and normal brace/micromatch behavior pass.
Clean installation, 360 setup tests, 323 application tests, SDK compatibility,
typecheck, lint, source/history scan and standalone Android JS export PASS.
The first malformed RSA fixture used the wrong padding API; its failed baseline
is preserved beside the corrected baseline and passing patched regression.
No new fixture APK or native result is claimed by these source checks.

Backend staff/cache source 75a6fb1 has all seven exact CI jobs PASS. Mobile 5218899
(the prior removal of unused tunnel tooling) finished CI with Android debug
artifact audit, lint/types/tests and scans PASS, dependencies FAIL. That earlier
result remains historical and does not establish CI for these new backports.
Current private evidence is extension-20261003-01 under the campaign root.

**Follow-up status — 2026-09-15:** The dated verification ledger for that
checkpoint's local checks and open native/review gates is archived (see
[HISTORY.md](HISTORY.md)). Evidence below dated
2026-09-14 or earlier describes the historical release checkpoint. The
pending mobile authentication/privacy fixes and backend follow-up commits
are outside the immutable `v0.2.1-demo` tags. Local follow-up results do
not establish merged-main CI or physical-device acceptance.

## VM campaign follow-up — 2026-10-03

The current SDK54 review candidate removes the unused `@expo/ngrok` development
dependency and its scoped UUID override. Repository scripts, the standalone
Expo/Gradle workflow and owned emulator routes do not use Expo tunnel mode.
The lockfile therefore no longer includes `http-cache-semantics`,
`cacheable-request`, or the ngrok binaries. This does not change any external
network route or Test1 service. The existing Xcode UUID compatibility regression
remains in place.

A clean `npm ci` passes. The full `npm audit --json` changes from **54 to 50 high
findings**; `npm audit --omit=dev --json` still reports **26 high findings**.
The dependency gate remains **BLOCKED**. Official npm registry and GitHub
advisory metadata rechecked on 2026-10-03 still list node-forge 1.4.0 and
braces 3.0.3 as the latest releases, with no patched version for
[GHSA-86w9-cpqp-85rv](https://github.com/advisories/GHSA-86w9-cpqp-85rv) or
[GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm).
Expo CLI/code-signing and Metro/Jest keep these packages in the supported tree.
The proposed forced Expo44 downgrade is not a compatible security fix.
No audit threshold, waiver or cryptographic implementation changed.

SDK compatibility, setup regressions, all 323 application tests and typecheck
pass for this removal. Lint, source/history scan and Android JavaScript export also pass. Exact source
CI results are recorded in the dated VM acceptance ledger. No replacement APK is built or
installed for this change; previous artifact/native results remain scoped to
those original bytes. The zero-vulnerability result below is historical.

## Current result

Native follow-up: explicitly depend on SDK 54's `expo-font ~14.0.12` so the
unrestricted icon-font peer does not autolink SDK 57's font module. Pin NetInfo
to Expo's expected `11.4.1`. CI also runs `expo install --check` (a warning on pull requests, a failure on the weekly run; see
`DEVELOPER_HANDOFF.md`, "CI and releases"); a dependency
regression test checks the selected font against Expo's bundled SDK range.

Both locked npm dependency trees report **zero vulnerabilities** on 2026-09-14.
This audit does not cover Docker images, Edge imports, operating systems or
native SDKs. Expo SDK 54 / React Native 0.81.5 are preserved.

## Changes and rationale

| Dependency                              | Selected version | Reason and compatibility boundary                                                                                                                                                                                                                                                                                                   |
| --------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Metro package family                    | (no pin)         | Pin removed with SDK 57 (Metro 0.84.5). Was 0.83.8 under SDK 54: the first release without vulnerable `image-size`.                                                                                                                                                                                                                 |
| PostCSS                                 | 8.5.28           | Patched 8.x release; replaces Expo's older 8.4 pin.                                                                                                                                                                                                                                                                                 |
| shell-quote under `react-devtools-core` | 1.11.0           | First patched release for [GHSA-pqg4-j6r4-53mv](https://github.com/advisories/GHSA-pqg4-j6r4-53mv) (critical, published 2026-10-06; `quote()` injection via a line terminator after a comment token, vulnerable >=1.8.4 <1.11.0). Same-major exact override of 1.10.0; only consumer is the development-only React DevTools bridge. |

These overrides are deliberate compatibility exceptions. Review them when Expo
updates its own dependencies; do not remove them without re-running audit and
regression checks. Expo SDK 54 and React Native 0.81.5 are unchanged.

## Decoder and Metro compatibility

The upstream [decoder advisory](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr)
identifies `decode-uri-component` 0.5.0 as patched. Up to SDK 57 the lockfile overrode it to that version; SDK 58 no
longer installs the package, so the override was removed.
Up to SDK 57, `query-string` 7.1.3 (pulled in by expo-router) expected a callable
CommonJS export, and a postinstall adapter selected the upstream default export.
SDK 58's expo-router no longer depends on `query-string`, so that adapter was
removed in the SDK 58 step. No advisory is suppressed.

Under SDK 54, `scripts/patch-expo-metro.mjs` also adapted Expo's watcher to the
pinned Metro 0.83.8. SDK 57 ships a matching Metro, so the script now applies
only the USB loopback binding. That patch and the backports run on postinstall; keep package.json CommonJS because
Babel/Jest rely on it. ESLint's own configuration is `eslint.config.mjs`.

## Verification

- Released mobile: 100 Jest tests across nine suites, including actual navigation
  consumers, malformed input, logout/refresh races and configuration TTLs.
- Setup regressions cover bootstrap, dependency consumers, the checked patches
  and safe environment-file creation.
- Online SDK compatibility passes in mobile main CI 34825877719; offline local
  compatibility checks are weaker evidence and are recorded as such.
- TypeScript and full ESLint error checks pass.
- `npm run test:setup` passes bootstrap and dependency-security test files.
- Dependency tests cover PNG dimensions in patched Metro, blocked external
  PostCSS source-map loading with synthetic fixtures.
- Android JavaScript export passes: 2,934 modules, 45 assets; review output is
  outside Git. Environment-file loading and Expo telemetry were disabled for
  this export. This is not a native build or physical-device test.
- Re-run `npm audit` for current advisories. Native acceptance, container scanning
  and full release-artifact inspection remain in the shared release checklist.
- Android ARM64 debug compilation passes at `96d92a2`; this is not device/iOS
  acceptance. The native evidence and runbook are archived (see
  [HISTORY.md](HISTORY.md)).

## Primary references

- [Metro 0.83.8 security patch](https://github.com/react/metro/releases/tag/v0.83.8)
- [PostCSS source-map disclosure advisory](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp)
- [Expo upgrade procedure](https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/)
