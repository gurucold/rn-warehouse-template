import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adaptBinding } from './patch-expo-metro.mjs';
const folder = '../node_modules/expo/node_modules/@expo/cli/build/src/start/server/metro/';

test('USB Metro binding adapter is explicit loopback, idempotent, and version checked', () => {
  const source = readFileSync(new URL(folder + 'runServer-fork.js', import.meta.url), 'utf8');
  const unpatched = source.replace("process.env.WAREHOUSE_USB_METRO === '1' ? '127.0.0.1' : host", 'host');
  assert.equal(adaptBinding(unpatched, '58.1.25'), source);
  assert.equal(adaptBinding(source, '58.1.25'), source); // WH-587: reviewed with expo 58.1.3
  assert.ok(source.includes("process.env.WAREHOUSE_USB_METRO === '1' ? '127.0.0.1' : host"));
  assert.throws(() => adaptBinding(source, '59.0.0'), /Unreviewed/);
  assert.throws(() => adaptBinding(source, '58.1.23'), /Unreviewed/); // unreviewed version
  assert.throws(() => adaptBinding(source, '58.1.26'), /Unreviewed/); // the next release is not reviewed yet
  assert.throws(() => adaptBinding(source + '\n', '58.1.25'), /Unreviewed/);
});

test('per-version hash pinning rejects 58.1.25 source paired with older reviewed versions', () => {
  const source = readFileSync(new URL(folder + 'runServer-fork.js', import.meta.url), 'utf8');
  assert.throws(() => adaptBinding(source, '58.1.20'), /Unreviewed/);
  assert.throws(() => adaptBinding(source, '58.1.21'), /Unreviewed/);
  assert.throws(() => adaptBinding(source, '58.1.22'), /Unreviewed/);
});
