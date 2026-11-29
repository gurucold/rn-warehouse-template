import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adaptBinding } from './patch-expo-metro.mjs';
const folder = '../node_modules/expo/node_modules/@expo/cli/build/src/start/server/metro/';

test('USB Metro binding adapter is explicit loopback, idempotent, and version checked', () => {
  const source = readFileSync(new URL(folder + 'runServer-fork.js', import.meta.url), 'utf8');
  assert.equal(adaptBinding(source, '58.1.20'), source);
  assert.equal(adaptBinding(source, '58.1.21'), source); // WH-20: reviewed with expo 58.0.26
  assert.ok(source.includes("process.env.WAREHOUSE_USB_METRO === '1' ? '127.0.0.1' : host"));
  assert.throws(() => adaptBinding(source, '59.0.0'), /Unreviewed/);
  assert.equal(adaptBinding(source, '58.1.22'), source); // WH-416: reviewed with expo 58.1.0 (same runServer-fork hash)
  assert.throws(() => adaptBinding(source, '58.1.23'), /Unreviewed/); // the next release is not reviewed yet
  assert.throws(() => adaptBinding(source + '\n', '58.1.20'), /Unreviewed/);
  assert.throws(() => adaptBinding(source + '\n', '58.1.21'), /Unreviewed/);
});
