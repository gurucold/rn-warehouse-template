import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { acceptedAdvisories, acceptedWithoutRepair, assessDependencyAudit, shippedPaths, toolingParents } from './audit-dependencies.mjs';

const nodePath = 'node_modules/braces';
const verified = [{ package: 'braces', installedPath: nodePath }];
const advisory = { name: 'braces', url: 'https://github.com/advisories/GHSA-vfj7-8cjw-p6xm', range: '<=3.0.3', severity: 'high' };
function report(extra = {}) {
  const vulnerabilities = {
    'braces': { severity: 'high', nodes: [nodePath], via: [advisory] },
    'expo': { severity: 'high', nodes: ['node_modules/expo'], via: ['braces'] },
    ...extra,
  };
  const count = severity => Object.values(vulnerabilities).filter(entry => entry.severity === severity).length;
  return { auditReportVersion: 2, vulnerabilities, metadata: { vulnerabilities: { info: count('info'), low: count('low'), moderate: count('moderate'), high: count('high'), critical: count('critical') } } };
}
// Every test names the day it runs on, so none of them starts failing when a
// review date passes.
const on = today => ({ today });
const beforeReview = on('2026-10-11');
const assess = (input, proofs, options = beforeReview) => assessDependencyAudit(input, proofs, options);
const sprintf = { name: 'sprintf-js', url: 'https://github.com/advisories/GHSA-hp3w-g68c-fv3c', range: '<=1.1.3', severity: 'moderate' };
const sprintfProof = { package: 'sprintf-js', installedPath: 'node_modules/sprintf-js' };

test('audit retains raw high count while covering only verified repairs', () => {
  const result = assess(report(), verified);
  assert.equal(result.status, 'PASS_WITH_VERIFIED_BACKPORTS');
  assert.equal(result.rawHighOrCritical, 2);
  assert.equal(result.covered.length, 2);
  assert.deepEqual(result.unresolved, []);
});

test('audit propagates repaired roots through cyclic meta-vulnerability graphs', () => {
  const input = report({ cli: { severity: 'high', nodes: ['node_modules/cli'], via: ['expo'] } });
  input.vulnerabilities.expo.via.push('cli');
  assert.equal(assess(input, verified).covered.length, 3);
});

test('audit rejects new advisories and their transitive consumers', () => {
  const input = report();
  input.vulnerabilities['braces'].via.push({ ...advisory, url: 'https://github.com/advisories/GHSA-new-unknown' });
  const result = assess(input, verified);
  assert.equal(result.status, 'FAIL_UNREPAIRED_DEPENDENCIES');
  assert.equal(result.unresolved.length, 2);
});

test('audit rejects unverified installed copies, changed affected ranges and package mismatch', () => {
  assert.throws(() => assess(report(), []), /every verified/);
  const extra = report(); extra.vulnerabilities['braces'].nodes.push('node_modules/other/node_modules/braces');
  assert.throws(() => assess(extra, verified), /every verified/);
  for (const change of [{ range: '<=9.0.0' }, { name: 'other-package' }, { url: 'https://evil.invalid/GHSA-vfj7-8cjw-p6xm' }]) {
    const input = report(); input.vulnerabilities['braces'].via = [{ ...advisory, ...change }];
    assert.equal(assess(input, verified).unresolved.length, 2);
  }
});

test('audit rejects empty cycles, missing dependencies and malformed reports', () => {
  const input = report(); input.vulnerabilities['braces'].via = ['expo'];
  assert.equal(assess(input, verified).unresolved.length, 2);
  input.vulnerabilities['braces'].via = ['missing'];
  assert.throws(() => assess(input, verified), /Missing transitive/);
  assert.throws(() => assess({ error: 'network failure' }, verified), /Missing or unsupported/);
  const wrongCount = report(); wrongCount.metadata.vulnerabilities.high = 0;
  assert.throws(() => assess(wrongCount, verified), /counts do not reconcile/);
});

test('a moderate formatter root is covered only with every verified copy, including high consumers', () => {
  const input = report({ 'sprintf-js': { severity: 'moderate', nodes: ['node_modules/sprintf-js'], via: [sprintf] } });
  input.vulnerabilities.expo.via.push('sprintf-js');
  const proofs = [...verified, sprintfProof];
  assert.equal(assess(input, proofs).status, 'PASS_WITH_VERIFIED_BACKPORTS');
  assert.throws(() => assess(input, verified), /every verified/);
  input.vulnerabilities['sprintf-js'].via.push({ name: 'sprintf-js', url: 'https://github.com/advisories/GHSA-new-unknown', range: '<=1.1.3' });
  // The moderate package itself is unresolved too, not only its high consumer.
  assert.deepEqual(assess(input, proofs).unresolved.map(entry => entry.package).sort(), ['expo', 'sprintf-js']);
});

// Review 2026-10-10, X5-9 / M9-3: the gate skipped every entry below high, so a
// new moderate advisory in a shipped package could not fail a build.
test('a new moderate advisory fails the gate, alone or beside accepted ones', () => {
  const fresh = { name: 'yup', url: 'https://github.com/advisories/GHSA-fict-ional-0001', range: '<1.9.9', severity: 'moderate' };
  const input = report({ yup: { severity: 'moderate', nodes: ['node_modules/yup'], via: [fresh] } });
  const result = assess(input, verified);
  assert.equal(result.status, 'FAIL_UNREPAIRED_DEPENDENCIES');
  assert.deepEqual(result.unresolved, [{ package: 'yup', reasons: [`UNREPAIRED:${fresh.url}`] }]);
  assert.equal(result.rawModerate, 1);
  assert.equal(result.rawHighOrCritical, 2);
  assert.equal(result.covered.length, 2);
});

test('a moderate package that only depends on a new moderate advisory fails too', () => {
  const fresh = { name: 'property-expr', url: 'https://github.com/advisories/GHSA-fict-ional-0002', range: '<9.9.9', severity: 'moderate' };
  const input = report({
    'property-expr': { severity: 'moderate', nodes: ['node_modules/property-expr'], via: [fresh] },
    yup: { severity: 'moderate', nodes: ['node_modules/yup'], via: ['property-expr'] },
  });
  assert.deepEqual(assess(input, verified).unresolved.map(entry => entry.package).sort(), ['property-expr', 'yup']);
});

test('moderate counts are reconciled like high ones', () => {
  const input = report({ 'sprintf-js': { severity: 'moderate', nodes: ['node_modules/sprintf-js'], via: [sprintf] } });
  input.metadata.vulnerabilities.moderate = 2;
  assert.throws(() => assess(input, [...verified, sprintfProof]), /counts do not reconcile/);
  delete input.metadata.vulnerabilities.moderate;
  assert.throws(() => assess(input, [...verified, sprintfProof]), /counts do not reconcile/);
});

test('a low advisory does not fail the gate but is listed', () => {
  const minor = { name: 'tiny', url: 'https://github.com/advisories/GHSA-fict-ional-0003', range: '<0.0.2', severity: 'low' };
  const result = assess(report({ tiny: { severity: 'low', nodes: ['node_modules/tiny'], via: [minor] } }), verified);
  assert.equal(result.status, 'PASS_WITH_VERIFIED_BACKPORTS');
  assert.deepEqual(result.belowThreshold, [{ package: 'tiny', severity: 'low', reasons: [`UNREPAIRED:${minor.url}`] }]);
  const wrongCount = report({ tiny: { severity: 'low', nodes: ['node_modules/tiny'], via: [minor] } });
  wrongCount.metadata.vulnerabilities.low = 0;
  assert.throws(() => assess(wrongCount, verified), /counts do not reconcile/);
});

test('an accepted advisory stops being accepted after its review date', () => {
  const reviewBy = acceptedAdvisories['GHSA-vfj7-8cjw-p6xm'].reviewBy;
  assert.equal(assess(report(), verified, on(reviewBy)).status, 'PASS_WITH_VERIFIED_BACKPORTS');
  const [year, month, day] = reviewBy.split('-').map(Number);
  const nextDay = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  const late = assess(report(), verified, on(nextDay));
  assert.equal(late.status, 'FAIL_UNREPAIRED_DEPENDENCIES');
  assert.deepEqual(late.unresolved.map(entry => entry.reasons), [['REVIEW_OVERDUE:GHSA-vfj7-8cjw-p6xm'], ['REVIEW_OVERDUE:GHSA-vfj7-8cjw-p6xm']]);
  // The installed repair is still required of an overdue entry.
  assert.throws(() => assess(report(), [], on(nextDay)), /every verified/);
  assert.throws(() => assess(report(), verified, on('11 October 2026')), /date/);
  assert.equal(assess(report(), verified).reviewBy, reviewBy);
});

test('the accepted list is exactly the advisories with a local backport, each with a review date', () => {
  const manifest = JSON.parse(readFileSync(new URL('./security-backports.json', import.meta.url), 'utf8'));
  const backported = Object.entries(manifest.references).flatMap(([name, reference]) => {
    const ids = reference.advisories ?? (reference.advisory ? [reference.advisory] : []);
    assert.ok(ids.length > 0, `${name} must list at least one advisory`);
    return ids.map(id => `${id} ${name}`);
  }).sort();
  assert.equal(new Set(backported).size, backported.length, 'no duplicate advisory entries in references');
  assert.deepEqual(Object.entries(acceptedAdvisories).map(([id, entry]) => `${id} ${entry.package}`).sort(), backported);
  for (const entry of Object.values(acceptedAdvisories)) {
    assert.match(entry.reviewBy, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(new Date(`${entry.reviewBy}T00:00:00Z`).toISOString().slice(0, 10), entry.reviewBy);
    assert.ok(entry.range && entry.reason);
  }
});

const deepmerge = { name: 'deepmerge', url: 'https://github.com/advisories/GHSA-gcqx-w48m-w2h4', range: '>=4.2.0 <=4.3.1', severity: 'low' };
const deepmergeProof = ['node_modules/deepmerge'].map(installedPath => ({ package: 'deepmerge', installedPath }));
const withDeepmerge = (advisoryEntry = deepmerge) => {
  const input = report({ deepmerge: { severity: 'low', nodes: ['node_modules/deepmerge'], via: [advisoryEntry] } });
  input.vulnerabilities.expo.via.push('deepmerge');
  return input;
};

test('audit accepts the deepmerge advisory (low, via expo) only with the installed repair verified', () => {
  const result = assess(withDeepmerge(), [...verified, ...deepmergeProof]);
  assert.equal(result.status, 'PASS_WITH_VERIFIED_BACKPORTS');
  assert.deepEqual(result.covered.find(entry => entry.package === 'expo').advisories, ['GHSA-gcqx-w48m-w2h4', 'GHSA-vfj7-8cjw-p6xm']);
  assert.equal(result.belowThreshold.find(entry => entry.package === 'deepmerge').severity, 'low');
  assert.throws(() => assess(withDeepmerge(), verified), /every verified/);
  assert.equal(acceptedAdvisories['GHSA-gcqx-w48m-w2h4'].reviewBy, '2027-01-28');
});

test('audit refuses a changed deepmerge range and an overdue review', () => {
  const widened = assess(withDeepmerge({ ...deepmerge, range: '>=4.2.0 <=4.3.2' }), [...verified, ...deepmergeProof]);
  assert.equal(widened.status, 'FAIL_UNREPAIRED_DEPENDENCIES');
  assert.ok(widened.unresolved.some(entry => entry.package === 'expo' && entry.reasons.includes(`UNREPAIRED:${deepmerge.url}`)));
  const late = assess(withDeepmerge(), [...verified, ...deepmergeProof], on('2027-01-29'));
  assert.equal(late.status, 'FAIL_UNREPAIRED_DEPENDENCIES');
  assert.ok(late.unresolved.some(entry => entry.reasons.includes('REVIEW_OVERDUE:GHSA-gcqx-w48m-w2h4')));
});

const cssWhatAdvisories = [
  { name: 'css-what', url: 'https://github.com/advisories/GHSA-4x64-245j-54h4', range: '>=3.0.0 <8.1.0', severity: 'moderate' },
  { name: 'css-what', url: 'https://github.com/advisories/GHSA-2xp8-p559-r942', range: '>=2.0.0 <8.1.0', severity: 'moderate' },
  { name: 'css-what', url: 'https://github.com/advisories/GHSA-9j36-46c5-8qff', range: '>=3.0.0 <8.1.0', severity: 'moderate' },
];
const cssWhatIds = ['GHSA-2xp8-p559-r942', 'GHSA-4x64-245j-54h4', 'GHSA-9j36-46c5-8qff'];
const cssWhatProof = [{ package: 'css-what', installedPath: 'node_modules/css-what' }];
const cssWhatVulnerabilities = (advisories = cssWhatAdvisories) => ({
  'css-what': { severity: 'moderate', nodes: ['node_modules/css-what'], via: advisories },
  'css-select': { severity: 'moderate', nodes: ['node_modules/css-select'], via: ['css-what'] },
  'react-native-svg': { severity: 'moderate', nodes: ['node_modules/react-native-svg'], via: ['css-select'] },
});
const withCssWhat = (advisories = cssWhatAdvisories) => report(cssWhatVulnerabilities(advisories));
const cssWhatOnly = (advisories = cssWhatAdvisories) => ({
  auditReportVersion: 2,
  vulnerabilities: cssWhatVulnerabilities(advisories),
  metadata: { vulnerabilities: { info: 0, low: 0, moderate: 3, high: 0, critical: 0 } },
});

test('audit accepts the 3 css-what advisories and downstream css-select / react-native-svg only when css-what is verified', () => {
  const result = assess(withCssWhat(), [...verified, ...cssWhatProof]);
  assert.equal(result.status, 'PASS_WITH_VERIFIED_BACKPORTS');
  assert.equal(result.rawModerate, 3);
  assert.deepEqual(result.unresolved, []);
  for (const pkg of ['css-what', 'css-select', 'react-native-svg']) {
    assert.deepEqual(result.covered.find(entry => entry.package === pkg).advisories, cssWhatIds);
  }
  assert.equal(assess(cssWhatOnly(), cssWhatProof, on('2027-02-13')).status, 'PASS_WITH_VERIFIED_BACKPORTS');
  assert.throws(() => assess(withCssWhat(), verified), /every verified/);
  const extraNode = withCssWhat();
  extraNode.vulnerabilities['css-what'].nodes.push('node_modules/css-select/node_modules/css-what');
  assert.throws(() => assess(extraNode, [...verified, ...cssWhatProof]), /every verified/);
  for (const id of cssWhatIds) assert.equal(acceptedAdvisories[id].reviewBy, '2027-02-13');
});

test('audit refuses a changed css-what range and an overdue review', () => {
  const reasons = (result, pkg) => result.unresolved.find(entry => entry.package === pkg)?.reasons ?? [];
  for (const [index, advisoryEntry] of cssWhatAdvisories.entries()) {
    const changed = cssWhatAdvisories.map((entry, i) => (i === index ? { ...entry, range: '>=2.0.0 <=8.1.0' } : entry));
    const result = assess(withCssWhat(changed), [...verified, ...cssWhatProof]);
    assert.equal(result.status, 'FAIL_UNREPAIRED_DEPENDENCIES');
    for (const pkg of ['css-what', 'css-select', 'react-native-svg']) {
      assert.ok(reasons(result, pkg).includes(`UNREPAIRED:${advisoryEntry.url}`), `${pkg} ${advisoryEntry.url}`);
    }
  }
  const late = assess(cssWhatOnly(), cssWhatProof, on('2027-02-14'));
  assert.equal(late.status, 'FAIL_UNREPAIRED_DEPENDENCIES');
  for (const pkg of ['css-what', 'css-select', 'react-native-svg']) {
    for (const id of cssWhatIds) {
      assert.ok(reasons(late, pkg).includes(`REVIEW_OVERDUE:${id}`), `${pkg} ${id}`);
    }
  }
});

// Accepted without a local repair: build and dev tooling only, never in the shipped dependency tree.
// The ranges are written as npm reports them.
const tooling = (name, id, range) => ({ name, url: `https://github.com/advisories/${id}`, range, severity: 'moderate' });
const globAdvisories = [
  tooling('glob', 'GHSA-3g3m-2fjr-6pw4', '>=9.0.0 <13.0.7'),
  tooling('glob', 'GHSA-qxr8-q827-836c', '>=13.0.5 <=14.0.5'),
  tooling('glob', 'GHSA-c6wh-w8c3-cv3g', '<=14.0.5'),
];
const minimatchAdvisories = [
  tooling('minimatch', 'GHSA-g3hv-75wg-m249', '>=7.0.0 <11.0.1'),
  tooling('minimatch', 'GHSA-c859-jr93-m5j4', '>=7.4.0 <=11.0.7'),
];
const toolingAdvisories = [...globAdvisories, ...minimatchAdvisories];
const idOf = entry => entry.url.split('/').pop();
const toolingIds = toolingAdvisories.map(idOf).sort();
const withTooling = () => {
  const input = report({
    glob: { severity: 'moderate', nodes: ['node_modules/glob', 'node_modules/foo/node_modules/glob'], via: [...globAdvisories, 'minimatch'] },
    minimatch: { severity: 'moderate', nodes: ['node_modules/glob/node_modules/minimatch', 'node_modules/foo/node_modules/glob/node_modules/minimatch'], via: [...minimatchAdvisories] },
    '@expo/cli': { severity: 'moderate', nodes: ['node_modules/@expo/cli'], via: ['glob'] },
  });
  return input;
};
const toolingOnly = () => {
  const only = withTooling();
  delete only.vulnerabilities.braces; delete only.vulnerabilities.expo;
  only.metadata.vulnerabilities = { info: 0, low: 0, moderate: 3, high: 0, critical: 0 };
  return only;
};
const reasonsFor = (result, name) => result.unresolved.find(entry => entry.package === name)?.reasons ?? [];
const noShipped = { shipped: [] };

test('glob and minimatch are accepted without a repair while nothing shipped declares them', () => {
  const result = assess(withTooling(), verified, { ...beforeReview, ...noShipped });
  assert.equal(result.status, 'PASS_WITH_VERIFIED_BACKPORTS');
  assert.deepEqual(result.unresolved, []);
  const cli = result.covered.find(entry => entry.package === '@expo/cli');
  assert.deepEqual(cli.advisories, toolingIds);
  assert.equal(result.reviewByWithoutRepair, '2027-02-12');
  // Alone, without a backported advisory, the status says what was accepted.
  assert.equal(assess(toolingOnly(), [], { ...beforeReview, ...noShipped }).status, 'PASS_WITH_ACCEPTED_TOOLING_ADVISORIES');
});

test('the gate fails when an accepted-without-repair package is in the shipped dependency tree', () => {
  const shipped = [{ package: 'minimatch', path: 'rn-warehouse-template > some-runtime-lib > minimatch' }];
  const result = assess(withTooling(), verified, { ...beforeReview, shipped });
  assert.equal(result.status, 'FAIL_UNREPAIRED_DEPENDENCIES');
  for (const entry of minimatchAdvisories) assert.ok(reasonsFor(result, 'minimatch').includes(`SHIPPED:${idOf(entry)}`), idOf(entry));
  const globShipped = assess(withTooling(), verified, { ...beforeReview, shipped: [{ package: 'glob', path: 'rn-warehouse-template > some-runtime-lib > glob' }] });
  assert.equal(globShipped.status, 'FAIL_UNREPAIRED_DEPENDENCIES');
  for (const entry of globAdvisories) assert.ok(reasonsFor(globShipped, 'glob').includes(`SHIPPED:${idOf(entry)}`), idOf(entry));
  // Its consumers carry the refusal with it.
  for (const entry of minimatchAdvisories) assert.ok(reasonsFor(result, 'glob').includes(`SHIPPED:${idOf(entry)}`), idOf(entry));
});

test('a minimatch copy outside glob is refused, alone or mixed with glob-nested copies', () => {
  for (const nodes of [['node_modules/minimatch'], ['node_modules/glob/node_modules/minimatch', 'node_modules/other/node_modules/minimatch']]) {
    const input = withTooling();
    input.vulnerabilities.minimatch.nodes = nodes;
    const result = assess(input, verified, { ...beforeReview, ...noShipped });
    assert.equal(result.status, 'FAIL_UNREPAIRED_DEPENDENCIES');
    for (const entry of minimatchAdvisories) assert.ok(reasonsFor(result, 'minimatch').includes(`UNREPAIRED:${entry.url}`), `${idOf(entry)} ${nodes}`);
  }
});

test('the production dependency paths are required, never assumed empty', () => {
  assert.throws(() => assess(withTooling(), verified), /production dependency paths are required/);
});

test('accepting without a repair ends on the review date, and only for the named package and range', () => {
  const reviewBy = '2027-02-12';
  assert.equal(assess(toolingOnly(), [], { ...on(reviewBy), ...noShipped }).status, 'PASS_WITH_ACCEPTED_TOOLING_ADVISORIES');
  const late = assess(toolingOnly(), [], { ...on('2027-02-13'), ...noShipped });
  assert.equal(late.status, 'FAIL_UNREPAIRED_DEPENDENCIES');
  for (const entry of toolingAdvisories) assert.ok(reasonsFor(late, entry.name).includes(`REVIEW_OVERDUE:${idOf(entry)}`), idOf(entry));
  for (const accepted of toolingAdvisories) {
    for (const change of [{ range: '<=99.0.0' }, { name: 'other-package' }, { url: `https://evil.invalid/${idOf(accepted)}` }, { url: idOf(accepted) }, { url: 'https://github.com/advisories/GHSA-fict-ional-0004' }]) {
      const changed = { ...accepted, ...change };
      const input = withTooling();
      const via = input.vulnerabilities[accepted.name].via;
      via[via.findIndex(entry => entry.url === accepted.url)] = changed;
      const result = assess(input, verified, { ...beforeReview, ...noShipped });
      assert.equal(result.status, 'FAIL_UNREPAIRED_DEPENDENCIES');
      assert.ok(reasonsFor(result, accepted.name).includes(`UNREPAIRED:${changed.url}`), `${idOf(accepted)} ${JSON.stringify(change)}`);
    }
  }
  // The range GHSA-3g3m-2fjr-6pw4 had before it was republished is no longer accepted.
  const old = withTooling();
  old.vulnerabilities.glob.via[0] = { ...globAdvisories[0], range: '>=9.0.0 <=14.0.1' };
  assert.ok(reasonsFor(assess(old, verified, { ...beforeReview, ...noShipped }), 'glob').includes(`UNREPAIRED:${globAdvisories[0].url}`));
});

test('shippedPaths allows tooling parents only', () => {
  const tree = {
    name: 'rn-warehouse-template',
    dependencies: {
      expo: { dependencies: { '@expo/cli': { dependencies: { glob: { dependencies: { minimatch: {} } } } }, '@expo/fingerprint': { dependencies: { minimatch: {} } } } },
      '@sentry/bundler-plugins': { dependencies: { glob: {} } },
    },
  };
  const names = ['glob', 'minimatch'];
  assert.deepEqual(shippedPaths(tree, names), []);
  // expo-updates is no longer a tooling parent: it is not part of the app (WH-27, WH-105), so a copy under it counts as shipped.
  assert.ok(!toolingParents.includes('expo-updates'));
  assert.deepEqual(shippedPaths({ name: 'rn-warehouse-template', dependencies: { 'expo-updates': { dependencies: { glob: {} } } } }, names),
    [{ package: 'glob', path: 'rn-warehouse-template > expo-updates > glob' }]);
  // A runtime library, or the app itself, starts to declare one of them.
  tree.dependencies.expo.dependencies['some-runtime-lib'] = { dependencies: { minimatch: {} } };
  assert.deepEqual(shippedPaths(tree, names), [{ package: 'minimatch', path: 'rn-warehouse-template > expo > some-runtime-lib > minimatch' }]);
  tree.dependencies.glob = {};
  assert.deepEqual(shippedPaths(tree, names).map(found => found.path), [
    'rn-warehouse-template > expo > some-runtime-lib > minimatch',
    'rn-warehouse-template > glob',
  ]);
  assert.throws(() => shippedPaths({}, names), /npm ls/);
  assert.ok(toolingParents.includes('@expo/cli') && !toolingParents.includes('expo'));
});

test('the accepted-without-repair list is separate from the backported one and fully dated', () => {
  for (const [id, entry] of Object.entries(acceptedWithoutRepair)) {
    assert.ok(!Object.hasOwn(acceptedAdvisories, id));
    assert.match(entry.reviewBy, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(new Date(`${entry.reviewBy}T00:00:00Z`).toISOString().slice(0, 10), entry.reviewBy);
    assert.ok(entry.package && entry.range && entry.reason);
  }
  // The whole list, so that adding, widening or re-dating an acceptance is a deliberate change here too.
  const underGlob = '/glob/node_modules/minimatch';
  const withoutReason = entry => Object.fromEntries(Object.entries(entry).filter(([key]) => key !== 'reason'));
  assert.deepEqual(Object.fromEntries(Object.entries(acceptedWithoutRepair).map(([id, entry]) => [id, withoutReason(entry)])), {
    'GHSA-3g3m-2fjr-6pw4': { package: 'glob', range: '>=9.0.0<13.0.7', reviewBy: '2027-02-12' },
    'GHSA-qxr8-q827-836c': { package: 'glob', range: '>=13.0.5<=14.0.5', reviewBy: '2027-02-12' },
    'GHSA-c6wh-w8c3-cv3g': { package: 'glob', range: '<=14.0.5', reviewBy: '2027-02-12' },
    'GHSA-g3hv-75wg-m249': { package: 'minimatch', range: '>=7.0.0<11.0.1', nodesEndWith: underGlob, reviewBy: '2027-02-12' },
    'GHSA-c859-jr93-m5j4': { package: 'minimatch', range: '>=7.4.0<=11.0.7', nodesEndWith: underGlob, reviewBy: '2027-02-12' },
  });
});

// WH-273: @testing-library/react-native is an optional peer of expo-router and a root devDependency. npm keeps it in
// `npm ls --omit=dev` (lockfile `devOptional`), but the app does not ship it, so the glob/minimatch under it are not shipped.
const rntl = '@testing-library/react-native';
const devOnlyPeerTree = (change = {}) => ({
  name: 'rn-warehouse-template',
  devDependencies: { [rntl]: '^14.1.0' },
  dependencies: {
    'expo-router': {
      peerDependencies: { [rntl]: '*' },
      peerDependenciesMeta: { [rntl]: { optional: true } },
      dependencies: { [rntl]: { path: '/r/rntl', devOptional: true, dependencies: { glob: { path: '/r/glob' } } } },
    },
  },
  ...change,
});

test('an optional peer that only a root devDependency installs is not followed, so its glob is not shipped', () => {
  assert.deepEqual(shippedPaths(devOnlyPeerTree(), ['glob', 'minimatch']), []);
});

test('the same edge is followed when the peer is required, not devOptional, or not a root devDependency', () => {
  const names = ['glob', 'minimatch'];
  const shipped = [{ package: 'glob', path: `rn-warehouse-template > expo-router > ${rntl} > glob` }];
  const required = devOnlyPeerTree();
  required.dependencies['expo-router'].peerDependenciesMeta = {};
  assert.deepEqual(shippedPaths(required, names), shipped);
  const notDevOptional = devOnlyPeerTree();
  delete notDevOptional.dependencies['expo-router'].dependencies[rntl].devOptional;
  assert.deepEqual(shippedPaths(notDevOptional, names), shipped);
  assert.deepEqual(shippedPaths(devOnlyPeerTree({ devDependencies: {} }), names), shipped);
  const optionalDependency = devOnlyPeerTree();
  delete optionalDependency.dependencies['expo-router'].peerDependencies;
  assert.deepEqual(shippedPaths(optionalDependency, names), shipped);
});

test('a package that npm prints again without its dependencies is still read, so a production path to glob is reported', () => {
  // npm lists `helper`'s dependencies once, here under the skipped edge, and prints its other occurrences bare.
  const tree = devOnlyPeerTree();
  tree.dependencies['expo-router'].dependencies[rntl].dependencies = { helper: { path: '/r/helper', dependencies: { glob: { path: '/r/glob' } } } };
  tree.dependencies['some-runtime-lib'] = { dependencies: { helper: { path: '/r/helper' } } };
  assert.deepEqual(shippedPaths(tree, ['glob', 'minimatch']), [{ package: 'glob', path: 'rn-warehouse-template > some-runtime-lib > helper > glob' }]);
});
