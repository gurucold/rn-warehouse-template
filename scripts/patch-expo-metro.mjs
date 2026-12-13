import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './is-main.mjs';

// Reviewed @expo/cli releases and the SHA-256 of their unpatched runServer-fork.js.
// 58.1.25 (with expo 58.1.3): runServer-fork.js changed (new SHA-256). Adds isLoopbackHost and
// requireLoopbackHost (rejects non-loopback Host headers on HTTP and upgrade requests with 403 when
// bound to 127.0.0.1 without proxy/hostname overrides) and logs rejected hmrServer.onClientMessage
// promises. The `httpServer.listen(config.server.port, host, ()=>{` line the adapter rewrites is
// unchanged and occurs once, and no other listen call in @expo/cli changed, so the USB loopback
// adapter applies as before.
// 58.1.22 (with expo 58.1.0): runServer-fork.js byte-identical to 58.1.21's (same SHA-256). The other
// changes (export/serve adapter, serverArtifacts, metroOptions, telemetry, env) leave the server `host`
// and every listen call unchanged.
// 58.1.21 (with expo 58.0.26): runServer-fork.js byte-identical to 58.1.20's (same SHA-256). Its other
// changes touch only free-port probing (utils/port.js now test-binds the port on the wildcard, 0.0.0.0,
// 127.0.0.1 and the LAN address, or only on 127.0.0.1 with --localhost, and closes each probe at once;
// 58.1.20 already probed the wildcard), a cached LAN gateway (utils/ip.js) and the printed URL
// (UrlCreator.js). The `host` given to runServer-fork.js and every lasting listen call are unchanged.
// 58.1.20 (with expo 58.0.24, SDK 58; same runServer-fork.js and SHA-256 as 58.1.19 with expo 58.0.23; its runServer-fork.js is byte-identical to 58.1.17's and 58.1.18's), reviewed against 57.0.32: the diff is build output only
// (optional chaining `a?.b` / `cb?.(err)` instead of the down-levelled `a == null ? void 0 : a.b`
// form, and a trailing newline). The `httpServer.listen(config.server.port, host, ()=>{` line the
// adapter rewrites is unchanged and occurs once, so the USB loopback adapter applies as before.
const hash58_1_20 = '97c33e706e8faf610c36be206c54d443db24dd44b20bdcbd93c458b9da3f3c5e';
const reviewedHashes = new Map([
  ['58.1.20', hash58_1_20],
  ['58.1.21', hash58_1_20],
  ['58.1.22', hash58_1_20],
  ['58.1.25', 'bdeb0fb9df42809e6d7c24fdbe4bcfee249448569f85c673704d2f4a8fc0eb67'],
]);
const oldBinding = 'httpServer.listen(config.server.port, host, ()=>{';
const usbBinding = "httpServer.listen(config.server.port, process.env.WAREHOUSE_USB_METRO === '1' ? '127.0.0.1' : host, ()=>{";
export function adaptBinding(source, version) {
  const original = source.replace(usbBinding, oldBinding);
  const expectedHash = reviewedHashes.get(version);
  if (!expectedHash || createHash('sha256').update(original).digest('hex') !== expectedHash) {
    throw new Error('Unreviewed Expo server binding; review the USB loopback adapter.');
  }
  return original.replace(oldBinding, usbBinding);
}
// verifyOnly changes nothing and fails when the adapter is not in place (an
// install that skipped the postinstall script).
export function patchExpoMetro(root, { verifyOnly = false } = {}) {
  const fromExpo = createRequire(resolve(root, 'node_modules/expo/package.json'));
  const cli = dirname(fromExpo.resolve('@expo/cli/package.json'));
  const version = JSON.parse(readFileSync(resolve(cli, 'package.json'), 'utf8')).version;
  const target = resolve(cli, 'build/src/start/server/metro/runServer-fork.js');
  const source = readFileSync(target, 'utf8');
  const patched = adaptBinding(source, version);
  if (verifyOnly) {
    if (source !== patched) throw new Error('Required Expo CLI USB loopback adapter absent');
    return;
  }
  if (source !== patched) writeFileSync(target, patched);
  console.log(`Verified Expo CLI ${version} USB loopback binding.`);
}
if (isMain(import.meta.url)) patchExpoMetro(fileURLToPath(new URL('..', import.meta.url)));
