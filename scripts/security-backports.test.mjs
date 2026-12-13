import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { generateKeyPairSync, sign, constants } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, cpSync, realpathSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { backportSource, securityBackports } from './patch-security-backports.mjs';

const require = createRequire(import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('./security-backports.json', import.meta.url)));
const forge = require('node-forge');
const braces = require('braces');
const pair = generateKeyPairSync('rsa', { modulusLength: 1024 });
const privateKey = forge.pki.privateKeyFromPem(pair.privateKey.export({ type: 'pkcs1', format: 'pem' }));
const publicKey = forge.pki.publicKeyFromPem(pair.publicKey.export({ type: 'pkcs1', format: 'pem' }));
const message = 'fictional local dependency regression';
const digest = forge.md.sha256.create().update(message).digest().getBytes();
const asn1 = forge.asn1;
const node = (type, constructed, value) => asn1.create(asn1.Class.UNIVERSAL, type, constructed, value);
const oid = () => node(asn1.Type.OID, false, asn1.oidToDer(forge.pki.oids.sha256).getBytes());
const nullNode = () => node(asn1.Type.NULL, false, '');
function signature(children) {
  const info = node(asn1.Type.SEQUENCE, true, [
    node(asn1.Type.SEQUENCE, true, children), node(asn1.Type.OCTETSTRING, false, digest),
  ]);
  return privateKey.sign(asn1.toDer(info).getBytes(), 'NONE');
}

test('RSA rejects extra nested DigestAlgorithm children with and without NULL', () => {
  for (const children of [
    [oid(), nullNode(), node(asn1.Type.OCTETSTRING, false, 'fictional extra element')],
    [oid(), node(asn1.Type.OCTETSTRING, false, 'fictional extra element')],
    [oid(), nullNode(), nullNode()],
  ]) assert.throws(() => publicKey.verify(digest, signature(children)), /DigestInfo/);
});

test('RSA still verifies valid SHA256 AlgorithmIdentifier with optional NULL', () => {
  for (const children of [[oid()], [oid(), nullNode()]]) {
    assert.equal(publicKey.verify(digest, signature(children)), true);
  }
  assert.equal(publicKey.verify('wrong digest', signature([oid(), nullNode()])), false);
});

test('RSA verification interoperates with native PKCS1 and PSS signatures', () => {
  const regular = sign('sha256', Buffer.from(message), pair.privateKey);
  assert.equal(publicKey.verify(digest, regular.toString('binary')), true);
  const pssSignature = sign('sha256', Buffer.from(message), {
    key: pair.privateKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32,
  });
  const scheme = forge.pss.create({ md: forge.md.sha256.create(), mgf: forge.mgf.mgf1.create(forge.md.sha256.create()), saltLength: 32 });
  assert.equal(publicKey.verify(digest, pssSignature.toString('binary'), scheme), true);
});

test('braces rejects deeply nested braces and parentheses before stack exhaustion', () => {
  for (const [open, close] of [['{', '}'], ['(', ')']]) {
    const input = open.repeat(4000) + 'a,b' + close.repeat(4000);
    for (const operation of [braces, braces.parse, braces.compile, braces.expand, braces.stringify]) {
      assert.throws(() => operation(input), error => error instanceof SyntaxError && /maximum nesting depth/.test(error.message));
    }
  }
});

test('braces direct AST walkers refuse excessive depth and cycles', () => {
  const root = { type: 'root', nodes: [] };
  let tail = root;
  for (let i = 0; i < 500; i++) {
    const child = { type: 'brace', nodes: [], parent: tail, commas: 0, ranges: 0 };
    tail.nodes.push(child); tail = child;
  }
  tail.nodes.push({ type: 'text', value: 'a' });
  for (const operation of [braces.compile, braces.expand, braces.stringify]) {
    assert.throws(() => operation(root), /maximum nesting depth/);
  }
  const cycle = { type: 'root', nodes: [] }; cycle.nodes.push(cycle);
  for (const operation of [braces.compile, braces.expand, braces.stringify]) {
    assert.throws(() => operation(cycle), /maximum nesting depth/);
  }
});

test('braces and micromatch retain normal nested, range, escaped and quoted patterns', () => {
  assert.deepEqual(braces.expand('src/{a,{b,c}}/{01..03}'), ['src/a/01', 'src/a/02', 'src/a/03', 'src/b/01', 'src/b/02', 'src/b/03', 'src/c/01', 'src/c/02', 'src/c/03']);
  assert.equal(braces.compile('src/{a,{b,c}}'), 'src/(a|(b|c))');
  assert.deepEqual(braces.expand('\\{literal\\}'), ['{literal}']);
  assert.deepEqual(braces.expand('"' + '{'.repeat(500) + '"'), ['{'.repeat(500)]);
  assert.deepEqual(require('micromatch')(['src/a.ts', 'src/b.tsx', 'src/c.js'], ['src/*.{ts,tsx}']), ['src/a.ts', 'src/b.tsx']);
});

// The copy of a package at the version the manifest names, wherever the lockfile puts it
// (a package can be nested under another, so look it up in the lockfile).
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
function installedDirectory(spec) {
  const paths = Object.keys(lock.packages).filter(path => (path === `node_modules/${spec.package}` || path.endsWith(`/node_modules/${spec.package}`)) && lock.packages[path].version === spec.version);
  assert.equal(paths.length, 1, `exactly one installed ${spec.package}@${spec.version}`);
  return resolve(paths[0]);
}

function originalSource(spec) {
  let source = readFileSync(resolve(installedDirectory(spec), spec.file), 'utf8');
  for (const edit of [...spec.edits].reverse()) source = source.replaceAll(edit.after, edit.before);
  return source;
}

test('backports refuse changed input/version and are exactly idempotent', () => {
  for (const spec of manifest.files) {
    const source = originalSource(spec);
    const patched = backportSource(source, spec.version, spec);
    assert.equal(backportSource(patched, spec.version, spec), patched);
    assert.throws(() => backportSource(source + '\n', spec.version, spec), /Unreviewed/);
    assert.throws(() => backportSource(source, '0.0.0', spec), /Unreviewed/);
  }
});

test('installer verifies all targets before writes and refuses symlinks', () => {
  const root = mkdtempSync(join(tmpdir(), 'warehouse-security-backport-'));
  try {
    const packages = {};
    for (const spec of manifest.files) {
      const directory = join(root, 'node_modules', spec.package);
      mkdirSync(dirname(join(directory, spec.file)), { recursive: true });
      writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: spec.package, version: spec.version }));
      writeFileSync(join(directory, spec.file), originalSource(spec));
      packages[`node_modules/${spec.package}`] = { version: spec.version };
    }
    writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ packages }));
    const first = manifest.files[0];
    const firstPath = join(root, 'node_modules', first.package, first.file);
    const before = readFileSync(firstPath, 'utf8');
    assert.throws(() => securityBackports(root, { verifyOnly: true }), /absent/);
    assert.equal(readFileSync(firstPath, 'utf8'), before);
    const last = manifest.files.at(-1);
    const lastPath = join(root, 'node_modules', last.package, last.file);
    const original = readFileSync(lastPath, 'utf8');
    writeFileSync(lastPath, original + '\n');
    assert.throws(() => securityBackports(root), /Unreviewed/);
    assert.equal(readFileSync(firstPath, 'utf8'), before);
    writeFileSync(lastPath, original);
    assert.equal(securityBackports(root).length, manifest.files.length);
    assert.equal(securityBackports(root, { verifyOnly: true }).length, manifest.files.length);
    rmSync(lastPath); symlinkSync(firstPath, lastPath);
    assert.throws(() => securityBackports(root), /Symlink/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('sprintf precision bounds preserve valid formatting and prevent native RangeError', () => {
  const { sprintf } = require('sprintf-js');
  for (const [format, value, output] of [
    ['%.2f', 1.25, '1.25'], ['%.0f', 1.6, '2'], ['%.0e', 1.6, '2e+0'],
    ['%.3g', 12.34, '12.3'], ['%+.2f', 1.25, '+1.25'], ['%.2s', 'hello', 'he'],
    ['%s:%d', 'record', 'record:7'],
  ]) assert.equal(sprintf(format, value, 7), output);
  for (const type of ['f', 'e', 'g']) {
    const bound = sprintf(`%.100${type}`, 1.25);
    for (const digits of ['101', '99999999', '9'.repeat(400)]) {
      assert.equal(sprintf(`%.${digits}${type}`, 1.25), bound);
    }
  }
  assert.equal(sprintf('%.0g', 1.25), '1');
  assert.equal(sprintf('%.2f', NaN), '-NaN');
  assert.equal(sprintf('%.101f', NaN), '-NaN');
  assert.equal(sprintf('%.101f', Infinity), 'Infinity');
});

test('precision payload no longer terminates an asynchronous worker under the default policy', () => {
  const spec = manifest.files.find(file => file.package === 'sprintf-js');
  const root = mkdtempSync(join(tmpdir(), 'warehouse-sprintf-regression-'));
  try {
    const original = join(root, 'original.cjs');
    writeFileSync(original, originalSource(spec));
    const current = resolve('node_modules/sprintf-js/src/sprintf.js');
    for (const [file, shouldPass] of [[original, false], [current, true]]) {
      const code = `const {sprintf}=require(${JSON.stringify(file)}); setImmediate(()=>{for(const kind of ['f','e','g']) sprintf('%.101'+kind,1); sprintf('%.0g',1); console.log('worker survived');});`;
      const child = spawnSync(process.execPath, ['-e', code], { timeout: 2000, encoding: 'utf8', maxBuffer: 8192 });
      assert.equal(child.error, undefined);
      if (shouldPass) { assert.equal(child.status, 0); assert.match(child.stdout, /worker survived/); }
      else { assert.notEqual(child.status, 0); assert.match(child.stderr, /RangeError/); }
    }
  } finally { rmSync(root, {recursive: true, force: true}); }
});

test('a package with only an unaffected entry is refused below its fixed version and accepted from it', () => {
  const root = mkdtempSync(join(tmpdir(), 'warehouse-unaffected-'));
  const entry = manifest.unaffected.find(item => item.package === 'node-forge');
  const lay = version => {
    const path = 'node_modules/node-forge';
    mkdirSync(join(root, path), { recursive: true });
    writeFileSync(join(root, path, 'package.json'), JSON.stringify({ name: 'node-forge', version }));
    for (const spec of manifest.files) {
      const other = `node_modules/${spec.package}`;
      mkdirSync(dirname(join(root, other, spec.file)), { recursive: true });
      writeFileSync(join(root, other, 'package.json'), JSON.stringify({ name: spec.package, version: spec.version }));
      writeFileSync(join(root, other, spec.file), backportSource(originalSource(spec), spec.version, spec));
    }
    const packages = { [path]: { version } };
    for (const spec of manifest.files) packages[`node_modules/${spec.package}`] = { version: spec.version };
    writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ packages }));
  };
  try {
    assert.equal(entry.fromVersion, '1.4.1');
    for (const version of ['1.4.0', '1.3.9', '0.10.0']) {
      lay(version);
      assert.throws(() => securityBackports(root), new RegExp(`Unreviewed node-forge version ${version.replaceAll('.', '\\.')}`));
      assert.throws(() => securityBackports(root, { verifyOnly: true }), /Unreviewed node-forge version/);
    }
    for (const version of ['1.4.1', '1.5.0', '2.0.0']) {
      lay(version);
      assert.equal(securityBackports(root).filter(change => change.package === 'node-forge').length, 0);
      assert.equal(securityBackports(root, { verifyOnly: true }).filter(change => change.package === 'node-forge').length, 0);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});


// ---- deepmerge 4.3.1 (expo -> @expo/config, jest-config), GHSA-gcqx-w48m-w2h4 ----
const deepmergeFiles = manifest.files.filter(file => file.package === 'deepmerge');
const topDeepmerge = installedDirectory(deepmergeFiles[0]);

test('deepmerge entries cover both loadable files (index.js is source that needs the uninstalled is-mergeable-object), cite the advisory and upstream PR 277', () => {
  assert.deepEqual(deepmergeFiles.map(file => file.file).sort(), ['dist/cjs.js', 'dist/umd.js']);
  assert.ok(deepmergeFiles.every(file => file.version === '4.3.1'));
  assert.equal(topDeepmerge, resolve('node_modules/deepmerge'));
  const pkg = JSON.parse(readFileSync(join(topDeepmerge, 'package.json'), 'utf8'));
  assert.equal(pkg.main, 'dist/cjs.js');
  assert.equal(pkg.module, undefined);
  assert.equal(pkg.exports, undefined);
  assert.match(readFileSync(join(topDeepmerge, 'index.js'), 'utf8'), /require\('is-mergeable-object'\)/);
  assert.throws(() => require.resolve('is-mergeable-object'));
  assert.equal(manifest.references.deepmerge.advisory, 'GHSA-gcqx-w48m-w2h4');
  assert.equal(manifest.references.deepmerge.upstreamReport, 'https://github.com/TehShrike/deepmerge/issues/273');
  assert.equal(manifest.references.deepmerge.upstreamPR, 'https://github.com/TehShrike/deepmerge/pull/277');
});

test('installed deepmerge files carry the repair exactly', () => {
  for (const spec of deepmergeFiles) {
    const source = readFileSync(join(topDeepmerge, spec.file), 'utf8');
    assert.match(source, /GHSA-gcqx-w48m-w2h4/);
    assert.equal(backportSource(source, spec.version, spec), source);
  }
});

test('installer patches deepmerge 4.3.1, exempts only the exact 3.3.0 copy and refuses any other version', () => {
  const root = mkdtempSync(join(tmpdir(), 'warehouse-deepmerge-backport-'));
  const nested = 'node_modules/@callstack/react-theme-provider/node_modules/deepmerge';
  const packages = {};
  const place = (path, name, version, files) => {
    packages[path] = { version };
    mkdirSync(join(root, path), { recursive: true });
    writeFileSync(join(root, path, 'package.json'), JSON.stringify({ name, version }));
    for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path, file)), { recursive: true }); writeFileSync(join(root, path, file), text); }
  };
  const lay = (version, nestedVersion = '3.3.0') => {
    for (const spec of manifest.files) {
      place(`node_modules/${spec.package}`, spec.package, spec.package === 'deepmerge' ? version : spec.version, { [spec.file]: originalSource(spec) });
    }
    place(nested, 'deepmerge', nestedVersion, { 'dist/umd.js': 'older copy, unchanged' });
    writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ packages }));
  };
  try {
    lay('4.3.1');
    const done = securityBackports(root).filter(change => change.package === 'deepmerge');
    assert.deepEqual(done.map(change => change.installedPath), ['node_modules/deepmerge', 'node_modules/deepmerge']);
    assert.equal(readFileSync(join(root, nested, 'dist/umd.js'), 'utf8'), 'older copy, unchanged');
    assert.equal(securityBackports(root, { verifyOnly: true }).filter(change => change.package === 'deepmerge').length, 2);
    for (const version of ['4.2.0', '4.3.0', '4.3.2', '5.0.0']) {
      lay(version);
      assert.throws(() => securityBackports(root), /Unreviewed deepmerge version/);
    }
    for (const nestedVersion of ['2.2.1', '4.1.2', '3.3.1', '4.2.0', '4.3.2']) {
      lay('4.3.1', nestedVersion);
      assert.throws(() => securityBackports(root), /Unreviewed deepmerge version/);
    }
    for (const nestedVersion of ['3.3.0']) {
      lay('4.3.1', nestedVersion);
      assert.equal(securityBackports(root).filter(change => change.package === 'deepmerge').length, 2);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// The advisory's proof cases: the object returned by merge() must keep Object.prototype.
const proof = merge => {
  const results = {
    nullPrototypeTarget: merge(Object.create(null), JSON.parse('{"__proto__":{"isAdmin":true}}')),
    nullPlaceholder: merge({ session: null }, JSON.parse('{"session":{"__proto__":{"isAdmin":true}}}')),
    ownProtoOnTarget: merge(JSON.parse('{"__proto__":{"isAdmin":true}}'), {}),
  };
  const sourceWithProto = JSON.parse('{"__proto__":{"isAdmin":true}}');
  results.nullPrototypeTargetDirect = merge(Object.assign(Object.create(null), { a: 1 }), sourceWithProto);
  return results;
};
// The branch that merges a key present on both sides (the second setProperty call site). The target is not mergeable, so its
// keys are not copied first, and the merged value of the source's own __proto__ key is stored by that branch alone.
const throughMergeFunction = merge => {
  const target = JSON.parse('{"__proto__":{"a":1}}');
  const source = JSON.parse('{"__proto__":{"isAdmin":true}}');
  return merge(target, source, { isMergeableObject: value => value !== target && typeof value === 'object' && value !== null });
};
const deepmergeVariants = [
  ['dist/cjs.js (main)', () => require('deepmerge')],
  ['dist/umd.js', () => require(join(topDeepmerge, 'dist/umd.js'))],
];
for (const [name, load] of deepmergeVariants) {
  test(`patched deepmerge (${name}): a __proto__ key never changes the prototype of the returned object`, () => {
    const merge = load();
    for (const [shape, result] of Object.entries(proof(merge))) {
      assert.equal(Object.getPrototypeOf(result), Object.prototype, shape);
      assert.equal(result.isAdmin, undefined, shape);
    }
    const nested = proof(merge).nullPlaceholder.session;
    assert.equal(Object.getPrototypeOf(nested), Object.prototype);
    assert.equal(nested.isAdmin, undefined);
    assert.equal(({}).isAdmin, undefined, 'Object.prototype is untouched');
  });

  test(`patched deepmerge (${name}): a __proto__ key reached through the merge function (the second setProperty call site) never changes the prototype`, () => {
    const merge = load();
    const result = throughMergeFunction(merge);
    assert.equal(Object.getPrototypeOf(result), Object.prototype);
    assert.equal(result.isAdmin, undefined);
    assert.deepEqual(Object.getOwnPropertyDescriptor(result, '__proto__'), {
      value: { a: 1, isAdmin: true },
      writable: true,
      enumerable: true,
      configurable: true,
    });
    assert.equal(({}).isAdmin, undefined, 'Object.prototype is untouched');
  });

  test(`patched deepmerge (${name}): an own __proto__ key is kept as an own data property, not dropped`, () => {
    const merge = load();
    const ownData = (object, expected) =>
      assert.deepEqual(Object.getOwnPropertyDescriptor(object, '__proto__'), { value: expected, writable: true, enumerable: true, configurable: true });
    ownData(merge(Object.create(null), JSON.parse('{"__proto__":{"isAdmin":true}}')), { isAdmin: true });
    ownData(merge(JSON.parse('{"__proto__":{"isAdmin":true}}'), {}), { isAdmin: true });
    ownData(merge({ session: null }, JSON.parse('{"session":{"__proto__":{"isAdmin":true}}}')).session, { isAdmin: true });
  });

  test(`patched deepmerge (${name}): ordinary merges are unchanged`, () => {
    const merge = load();
    assert.deepEqual(merge({ a: 1, b: { c: 1, d: [1] } }, { b: { c: 2, d: [2] }, e: 3 }), { a: 1, b: { c: 2, d: [1, 2] }, e: 3 });
    assert.deepEqual(merge([1, { a: 1 }], [{ b: 2 }]), [1, { a: 1 }, { b: 2 }]);
    assert.deepEqual(merge({ a: [1, 2] }, { a: [3] }, { arrayMerge: (target, source) => source }), { a: [3] });
    assert.deepEqual(merge({ a: { b: 1 } }, { a: { c: 2 } }, { customMerge: key => (key === 'a' ? (x, y) => ({ ...x, ...y, custom: true }) : undefined) }), { a: { b: 1, c: 2, custom: true } });
    assert.deepEqual(merge({ a: 1 }, { a: 2 }, { isMergeableObject: () => false }), { a: 2 });
    assert.deepEqual(merge.all([{ a: 1 }, { b: 2 }, { a: 3 }]), { a: 3, b: 2 });
    const shared = { x: 1 };
    assert.notEqual(merge({}, { s: shared }).s, shared, 'clones by default');
    assert.equal(merge({}, { s: shared }, { clone: false }).s, shared);
    const symbol = Symbol('k');
    assert.equal(merge({}, { [symbol]: 1 })[symbol], 1);
    assert.deepEqual(merge({ constructor: 1, prototype: 2 }, { constructor: 3 }), { constructor: 3, prototype: 2 });
    assert.throws(() => merge.all('not an array'), /first argument should be an array/);
    const own = Object.getOwnPropertyDescriptor(merge({}, JSON.parse('{"__proto__":{"a":1}}')), '__proto__');
    assert.equal(own, undefined, 'an inherited-guarded __proto__ on a plain target is still skipped, as before');
  });
}

test('the same proof cases on the unpatched deepmerge 4.3.1 poison the returned object (both loadable files)', () => {
  const root = mkdtempSync(join(tmpdir(), 'warehouse-deepmerge-regression-'));
  try {
    cpSync(topDeepmerge, join(root, 'deepmerge'), { recursive: true });
    for (const spec of deepmergeFiles) writeFileSync(join(root, 'deepmerge', spec.file), originalSource(spec));
    for (const file of ['dist/cjs.js', 'dist/umd.js']) {
      const merge = createRequire(join(root, 'x.cjs'))(`./deepmerge/${file}`);
      const results = proof(merge);
      assert.equal(results.nullPrototypeTarget.isAdmin, true, file);
      assert.equal(results.ownProtoOnTarget.isAdmin, true, file);
      assert.equal(results.nullPlaceholder.session.isAdmin, true, file);
      assert.equal(throughMergeFunction(merge).isAdmin, true, `${file} (merge function call site)`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---- css-what 6.2.2 (react-native-svg -> css-select), GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff ----
const cssWhatFiles = manifest.files.filter(file => file.package === 'css-what');
const topCssWhat = realpathSync(installedDirectory(cssWhatFiles[0]));

function buildDeepSelectorAst(depth) {
  let current = [[{ type: 'tag', name: 'a', namespace: null }]];
  for (let i = 0; i < depth; i++) {
    current = [[{ type: 'pseudo', name: 'is', data: current }]];
  }
  return current;
}

async function loadCssWhatEsm(cssWhatDir, scratchDir) {
  mkdirSync(scratchDir, { recursive: true });
  for (const file of ['types.js', 'parse.js', 'stringify.js', 'index.js']) {
    const text = readFileSync(join(cssWhatDir, 'lib/es', file), 'utf8')
      .replaceAll('from "./types"', 'from "./types.mjs"')
      .replaceAll('from "./parse"', 'from "./parse.mjs"')
      .replaceAll('from "./stringify"', 'from "./stringify.mjs"');
    writeFileSync(join(scratchDir, file.replace(/\.js$/, '.mjs')), text);
  }
  return import(pathToFileURL(join(scratchDir, 'index.mjs')).href);
}

function setupCssWhatRoot(root, version = '6.2.2') {
  const packages = {};
  for (const spec of manifest.files) {
    if (spec.package === 'css-what') continue;
    const path = `node_modules/${spec.package}`;
    packages[path] = { version: spec.version };
    mkdirSync(dirname(join(root, path, spec.file)), { recursive: true });
    writeFileSync(join(root, path, 'package.json'), JSON.stringify({ name: spec.package, version: spec.version }));
    writeFileSync(join(root, path, spec.file), originalSource(spec));
  }
  const cssWhatPath = 'node_modules/css-what';
  const cssWhatDir = join(root, cssWhatPath);
  cpSync(topCssWhat, cssWhatDir, { recursive: true });
  const pkg = JSON.parse(readFileSync(join(cssWhatDir, 'package.json'), 'utf8'));
  pkg.version = version;
  writeFileSync(join(cssWhatDir, 'package.json'), JSON.stringify(pkg, null, 2));
  for (const spec of cssWhatFiles) writeFileSync(join(cssWhatDir, spec.file), originalSource(spec));
  packages[cssWhatPath] = { version };
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ packages }));
  return cssWhatDir;
}

test('css-what entries cover all 4 loadable CJS and ESM files, cite the 3 advisories and exempt >=8.1.0', () => {
  assert.deepEqual(cssWhatFiles.map(file => file.file).sort(), [
    'lib/commonjs/parse.js',
    'lib/commonjs/stringify.js',
    'lib/es/parse.js',
    'lib/es/stringify.js',
  ]);
  assert.ok(cssWhatFiles.every(file => file.version === '6.2.2'));
  const pkg = JSON.parse(readFileSync(join(topCssWhat, 'package.json'), 'utf8'));
  assert.equal(pkg.main, 'lib/commonjs/index.js');
  assert.equal(pkg.module, 'lib/es/index.js');
  assert.deepEqual(manifest.references['css-what'].advisories, [
    'GHSA-4x64-245j-54h4',
    'GHSA-2xp8-p559-r942',
    'GHSA-9j36-46c5-8qff',
  ]);
  const unaffected = manifest.unaffected.find(entry => entry.package === 'css-what');
  assert.equal(unaffected.fromVersion, '8.1.0');
});

test('installer patches css-what 6.2.2 idempotently, verifies all 4 files, accepts >=8.1.0 and refuses other versions', () => {
  const root = mkdtempSync(join(tmpdir(), 'warehouse-css-what-install-'));
  try {
    setupCssWhatRoot(root, '6.2.2');
    const patched = securityBackports(root).filter(change => change.package === 'css-what');
    assert.deepEqual(patched.map(change => change.file).sort(), [
      'lib/commonjs/parse.js',
      'lib/commonjs/stringify.js',
      'lib/es/parse.js',
      'lib/es/stringify.js',
    ]);
    assert.ok(patched.every(change => change.installedPath === 'node_modules/css-what'));
    const verified = securityBackports(root, { verifyOnly: true }).filter(change => change.package === 'css-what');
    assert.deepEqual(verified, patched);
    // Idempotent second pass produces identical hashes.
    assert.deepEqual(securityBackports(root).filter(change => change.package === 'css-what'), patched);

    for (const badVersion of ['6.2.1', '6.2.3', '7.0.0', '8.0.0']) {
      setupCssWhatRoot(root, badVersion);
      assert.throws(() => securityBackports(root), /Unreviewed css-what version/);
    }
    for (const fixedVersion of ['8.1.0', '8.1.1', '9.0.0']) {
      setupCssWhatRoot(root, fixedVersion);
      assert.equal(securityBackports(root).filter(change => change.package === 'css-what').length, 0);
      assert.equal(securityBackports(root, { verifyOnly: true }).filter(change => change.package === 'css-what').length, 0);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('unpatched css-what 6.2.2 reproduces all 3 flaws in both CJS and ESM', async () => {
  const root = mkdtempSync(join(tmpdir(), 'warehouse-css-what-unpatched-'));
  try {
    const cssWhatDir = setupCssWhatRoot(root, '6.2.2');
    const cjs = createRequire(join(root, 'cjs.cjs'))(join(cssWhatDir, 'lib/commonjs/index.js'));
    const esm = await loadCssWhatEsm(cssWhatDir, join(root, 'es-unpatched'));
    const deepInput = ':is('.repeat(50000) + 'a' + ')'.repeat(50000);
    const deepAst = buildDeepSelectorAst(50000);

    for (const [variant, mod] of [['lib/commonjs', cjs], ['lib/es', esm]]) {
      // GHSA-4x64-245j-54h4: accepts raw delimiters in parse and leaves delimiters/leading digits/NUL unescaped in stringify
      for (const dangerous of ['{x', '.sandbox }body{background:red}x', '@media', 'div(x', 'ns|(x']) {
        assert.ok(Array.isArray(mod.parse(dangerous)), `${variant} unpatched accepts ${dangerous}`);
      }
      assert.equal(mod.stringify([[{ type: 'tag', name: 'a{color:red}', namespace: null }]]), 'a{color\\:red}', variant);
      assert.equal(mod.stringify([[{ type: 'tag', name: '-1foo', namespace: null }]]), '-1foo', variant);
      assert.equal(mod.stringify([[{ type: 'tag', name: '1foo', namespace: null }]]), '1foo', variant);
      assert.equal(mod.stringify([[{ type: 'tag', name: 'a\0b', namespace: null }]]), 'a\0b', variant);

      // GHSA-2xp8-p559-r942: stack overflow parsing 50,000-deep :is(
      assert.throws(() => mod.parse(deepInput), RangeError, variant);

      // GHSA-9j36-46c5-8qff: stack overflow stringifying 50,000-deep AST
      assert.throws(() => mod.stringify(deepAst), RangeError, variant);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('patched css-what 6.2.2 blocks all 3 flaws in both CJS and ESM while preserving valid selectors', async () => {
  const root = mkdtempSync(join(tmpdir(), 'warehouse-css-what-patched-'));
  try {
    const cssWhatDir = setupCssWhatRoot(root, '6.2.2');
    assert.equal(securityBackports(root).filter(change => change.package === 'css-what').length, 4);
    assert.equal(securityBackports(root, { verifyOnly: true }).filter(change => change.package === 'css-what').length, 4);

    const cjs = createRequire(join(root, 'cjs.cjs'))(join(cssWhatDir, 'lib/commonjs/index.js'));
    const esm = await loadCssWhatEsm(cssWhatDir, join(root, 'es-patched'));

    for (const [variant, mod] of [['lib/commonjs', cjs], ['lib/es', esm]]) {
      // GHSA-4x64-245j-54h4: parse rejects raw {, }, @, ( and accepts escaped equivalents
      for (const bad of ['{x', '}x', '.sandbox }body{background:red}x', '@media', 'div(x', 'ns|(x', 'a{b', 'a}b', 'a@b', 'a(b']) {
        assert.throws(() => mod.parse(bad), Error, `${variant} rejects ${bad}`);
      }
      assert.deepEqual(mod.parse('\\@media'), [[{ type: 'tag', name: '@media', namespace: null }]], variant);
      assert.deepEqual(mod.parse('div\\(x'), [[{ type: 'tag', name: 'div(x', namespace: null }]], variant);
      assert.deepEqual(mod.parse('ns|\\(x'), [[{ type: 'tag', name: '(x', namespace: 'ns' }]], variant);

      // GHSA-4x64-245j-54h4: stringify escapes delimiters, leading digits, lone hyphen, NUL and control/DEL chars
      assert.equal(mod.stringify([[{ type: 'tag', name: 'a{color:red}', namespace: null }]]), 'a\\{color\\:red\\}', variant);
      assert.equal(mod.stringify([[{ type: 'tag', name: '1foo', namespace: null }]]), '\\31 foo', variant);
      assert.equal(mod.stringify([[{ type: 'tag', name: '-1foo', namespace: null }]]), '-\\31 foo', variant);
      assert.equal(mod.stringify([[{ type: 'tag', name: '-', namespace: null }]]), '\\2d ', variant);
      assert.equal(mod.stringify([[{ type: 'tag', name: 'a\0b', namespace: null }]]), 'a\\fffd b', variant);
      assert.equal(mod.stringify([[{ type: 'tag', name: 'a\x01b', namespace: null }]]), 'a\\1 b', variant);
      assert.equal(mod.stringify([[{ type: 'tag', name: 'a\x7fb', namespace: null }]]), 'a\\7f b', variant);

      // Numeric nth-* arguments and normal CSS selectors are preserved
      assert.equal(mod.stringify(mod.parse(':nth-child(-1)')), ':nth-child(-1)', variant);
      assert.equal(mod.stringify(mod.parse(':nth-last-of-type(2n+1)')), ':nth-last-of-type(2n+1)', variant);
      const normal = 'div.card#main > ul li[data-kind="cold"] + li:not(.muted, :is(span, a))';
      assert.equal(mod.stringify(mod.parse(normal)), normal, variant);

      // GHSA-2xp8-p559-r942 & GHSA-9j36-46c5-8qff: 50,000-deep :is(, :not(, and 50,000x :has( parse & stringify without RangeError
      for (const pseudo of [':is(', ':not(']) {
        const deep = pseudo.repeat(50000) + 'a' + ')'.repeat(50000);
        const parsed = mod.parse(deep);
        assert.equal(mod.stringify(parsed), deep, `${variant} ${pseudo} round-trip`);
      }
      const deepHas = ':has('.repeat(50000) + 'a' + ')'.repeat(50000);
      assert.equal(mod.stringify(mod.parse(deepHas)), deepHas, `${variant} deep :has(`);
      const wideHas = `div${':has(a)'.repeat(50000)}`;
      assert.equal(mod.stringify(mod.parse(wideHas)), wideHas, `${variant} 50,000x :has(`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
