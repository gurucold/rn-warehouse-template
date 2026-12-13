import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { EXPECTED_ANDROID_PERMISSIONS, auditArtifact, resolveAndroidPackage, validateBackup, validateEntries, validatePermissions, validateText } from './artifact-audit.mjs';

test('artifact paths reject credentials, databases, traversal and absolute paths', () => {
  assert.deepEqual(validateEntries(['assets/index.bundle', 'assets/expo-root.pem', 'res/font/MaterialIcons.ttf']), ['assets/index.bundle', 'assets/expo-root.pem', 'res/font/MaterialIcons.ttf']);
  for (const name of ['.env', 'assets/release.keystore', 'assets/offline.db', '../secret.txt', '/tmp/file']) {
    assert.throws(() => validateEntries([name]));
  }
});

test('artifact text rejects private keys, service-role env and workstation paths', () => {
  validateText('ordinary compiled application text');
  for (const value of ['-----BEGIN PRIVATE KEY-----', 'SUPABASE_SERVICE_ROLE_KEY=value', '/Users/alice/project', '/home/alice/workspace/project']) {
    assert.throws(() => validateText(value));
  }
});

test('Android permissions require camera and reject blocked media or SMS access', () => {
  const blocked = ['android.permission.RECORD_AUDIO', 'android.permission.READ_SMS'];
  assert.deepEqual(validatePermissions("uses-permission: name='android.permission.INTERNET'\nuses-permission: name='android.permission.CAMERA'", blocked), ['android.permission.CAMERA', 'android.permission.INTERNET']);
  assert.throws(() => validatePermissions("uses-permission: name='android.permission.CAMERA'\nuses-permission: name='android.permission.READ_SMS'", blocked));
  assert.throws(() => validatePermissions("uses-permission: name='android.permission.INTERNET'", blocked));
});

// What `aapt2 dump permissions` prints for the app today (debug build).
const expectedDump = [
  'package: com.example.warehousemanager',
  "uses-permission: name='android.permission.CAMERA'",
  "uses-permission: name='android.permission.INTERNET'",
  "uses-permission: name='android.permission.SYSTEM_ALERT_WINDOW'",
  "uses-permission: name='android.permission.USE_BIOMETRIC'",
  "uses-permission: name='android.permission.USE_FINGERPRINT'",
  "uses-permission: name='android.permission.VIBRATE'",
  "uses-permission: name='android.permission.ACCESS_NETWORK_STATE'",
  "uses-permission: name='android.permission.ACCESS_WIFI_STATE'",
  'permission: com.example.warehousemanager.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
  "uses-permission: name='com.example.warehousemanager.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'",
].join('\n');
const appBlocked = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8')).expo.android.blockedPermissions;
const options = { packageName: 'com.example.warehousemanager' };

test('the permissions the app is expected to request pass', () => {
  assert.deepEqual(validatePermissions(expectedDump, appBlocked, options), [
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.ACCESS_WIFI_STATE',
    'android.permission.CAMERA',
    'android.permission.INTERNET',
    'android.permission.SYSTEM_ALERT_WINDOW',
    'android.permission.USE_BIOMETRIC',
    'android.permission.USE_FINGERPRINT',
    'android.permission.VIBRATE',
    'com.example.warehousemanager.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
  ]);
});

test('a permission nobody reviewed fails, whatever it is', () => {
  for (const added of [
    "uses-permission: name='android.permission.ACCESS_FINE_LOCATION'",
    "uses-permission: name='android.permission.READ_PHONE_STATE'",
    "uses-permission: name='android.permission.READ_CONTACTS'",
    "uses-permission: name='android.permission.POST_NOTIFICATIONS'",
    "uses-permission: name='android.permission.BLUETOOTH_CONNECT'",
    // Not in the android.permission namespace: advertising id, push, billing.
    "uses-permission: name='com.google.android.gms.permission.AD_ID'",
    "uses-permission: name='com.google.android.c2dm.permission.RECEIVE'",
    "uses-permission: name='com.android.vending.BILLING'",
    // The SDK-23 form and a permission another app's package declares.
    "uses-permission-sdk-23: name='android.permission.ACCESS_COARSE_LOCATION'",
    "uses-permission: name='com.other.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'",
  ]) {
    assert.throws(() => validatePermissions(`${expectedDump}\n${added}`, appBlocked, options), /Unexpected Android permission/, added);
  }
});

test('the failure names the permission and says what to do', () => {
  assert.throws(
    () => validatePermissions(`${expectedDump}\nuses-permission: name='android.permission.ACCESS_FINE_LOCATION'`, appBlocked, options),
    /android\.permission\.ACCESS_FINE_LOCATION.*EXPECTED_ANDROID_PERMISSIONS/s
  );
});

test('a blocked permission still fails as blocked', () => {
  assert.throws(
    () => validatePermissions(`${expectedDump}\nuses-permission: name='android.permission.RECORD_AUDIO'`, appBlocked, options),
    /Blocked Android permission/
  );
});

test('the expected list and the blocked list of app.json do not overlap, and camera is expected', () => {
  assert.deepEqual(EXPECTED_ANDROID_PERMISSIONS.filter(permission => appBlocked.includes(permission)), []);
  assert.ok(EXPECTED_ANDROID_PERMISSIONS.includes('android.permission.CAMERA'));
  assert.deepEqual([...EXPECTED_ANDROID_PERMISSIONS].sort(), EXPECTED_ANDROID_PERMISSIONS);
});

test('a caller can pass its own expected list', () => {
  const dump = "uses-permission: name='android.permission.CAMERA'\nuses-permission: name='android.permission.NFC'";
  assert.deepEqual(validatePermissions(dump, [], { allowed: ['android.permission.CAMERA', 'android.permission.NFC'] }), ['android.permission.CAMERA', 'android.permission.NFC']);
  assert.throws(() => validatePermissions(dump, [], { allowed: ['android.permission.CAMERA'] }), /android\.permission\.NFC/);
});

// `aapt2 dump xmltree --file AndroidManifest.xml` and `aapt dump xmltree` print the attribute differently.
const manifestDump = (allowBackup) => [
  'E: manifest (line=1)',
  '    E: application (line=67)',
  '        A: http://schemas.android.com/apk/res/android:label(0x01010001)=@0x7f0f0000',
  ...(allowBackup === undefined ? [] : [`        A: ${allowBackup}`]),
  '        E: activity (line=70)',
].join('\n');

test('app.json turns Android backup off', () => {
  assert.equal(JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8')).expo.android.allowBackup, false);
});

test('a build with Android backup off passes, in the output of aapt2 and of aapt', () => {
  assert.equal(validateBackup(manifestDump('http://schemas.android.com/apk/res/android:allowBackup(0x01010280)=false')), false);
  assert.equal(validateBackup(manifestDump('android:allowBackup(0x01010280)=(type 0x12)0x0')), false);
});

test('a build with Android backup on fails', () => {
  assert.throws(() => validateBackup(manifestDump('http://schemas.android.com/apk/res/android:allowBackup(0x01010280)=true')), /allowBackup/);
  assert.throws(() => validateBackup(manifestDump('android:allowBackup(0x01010280)=(type 0x12)0xffffffff')), /allowBackup/);
});

test('a build that does not say fails: Android then backs the app up', () => {
  assert.throws(() => validateBackup(manifestDump(undefined)), /allowBackup/);
});

// Review 2026-10-17, M10: the directory audit skipped every file over 10 MiB without
// a word, and the exported Hermes bundle (about 12 MB) is above that.
const MIB = 1024 * 1024;
const OLD_CAP = 10 * MIB;
const marker = '/home/alice/workspace/project'; // fictional workstation path
const script = new URL('./artifact-audit.mjs', import.meta.url).pathname;

/** A temporary export directory holding the given files ({ path: Buffer | string }), removed afterwards. */
function withExport(files, check) {
  const directory = mkdtempSync(join(tmpdir(), 'artifact-audit-test-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const path = join(directory, name);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, content);
    }
    return check(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
/** `size` bytes of harmless filler with `text` written at `offset`. */
const filler = (size, text = '', offset = 0) => {
  const buffer = Buffer.alloc(size, 'a');
  buffer.write(text, offset, 'latin1');
  return buffer;
};

test('a forbidden marker at the end of a file over 10 MiB fails the directory audit', () => {
  const size = 11 * MIB;
  withExport({ 'bundle.hbc': filler(size, marker, size - marker.length) }, directory => {
    assert.throws(() => auditArtifact(directory), /forbidden secret or workstation-path pattern/);
  });
});

test('a marker that straddles the former 10 MiB limit fails the directory audit', () => {
  withExport({ 'bundle.hbc': filler(11 * MIB, marker, OLD_CAP - 10) }, directory => {
    assert.throws(() => auditArtifact(directory), /forbidden secret or workstation-path pattern/);
  });
});

test('a clean file over 10 MiB passes and the report counts it as scanned, with nothing skipped', () => {
  withExport({ 'bundle.hbc': filler(11 * MIB), 'metadata.json': '{}' }, directory => {
    const report = auditArtifact(directory);
    assert.equal(report.entries, 2);
    assert.equal(report.scanned, 2);
    assert.equal(report.skipped, 0);
  });
  withExport({ 'bundle.hbc': filler(11 * MIB) }, directory => {
    assert.equal(auditArtifact(directory).scanned, 1);
  });
});

test('a file above the audit size limit fails instead of being skipped', () => {
  withExport({ 'small.json': '{}', 'big.hbc': filler(2048) }, directory => {
    assert.throws(() => auditArtifact(directory, undefined, { maxFileBytes: 1024 }), /Artifact file too large to audit: .*big\.hbc/);
    assert.equal(auditArtifact(directory, undefined, { maxFileBytes: 2048 }).scanned, 2);
  });
});

test('the command prints the counts as JSON, exits 0 when clean and non-zero on a marker', () => {
  withExport({ 'a/one.js': 'ordinary', 'two.hbc': filler(11 * MIB) }, directory => {
    const clean = spawnSync(process.execPath, [script, directory], { encoding: 'utf8' });
    assert.equal(clean.status, 0, clean.stderr);
    const report = JSON.parse(clean.stdout);
    assert.deepEqual([report.entries, report.scanned, report.skipped], [2, 2, 0]);
  });
  withExport({ 'one.js': 'ordinary', 'two.hbc': filler(11 * MIB, marker, 11 * MIB - marker.length) }, directory => {
    const dirty = spawnSync(process.execPath, [script, directory], { encoding: 'utf8' });
    assert.notEqual(dirty.status, 0);
    assert.match(dirty.stderr, /forbidden secret or workstation-path pattern/);
  });
});

function withEnv(overrides, check) {
  const previous = new Map();
  for (const [key, value] of Object.entries(overrides)) {
    previous.set(key, Object.hasOwn(process.env, key) ? process.env[key] : undefined);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return check();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('WH-588: resolveAndroidPackage honours valid WAREHOUSE_ANDROID_PACKAGE overrides and rejects invalid IDs', () => {
  assert.equal(resolveAndroidPackage('com.example.warehousemanager', undefined), 'com.example.warehousemanager');
  assert.equal(resolveAndroidPackage('com.example.warehousemanager', ''), 'com.example.warehousemanager');
  assert.equal(resolveAndroidPackage('com.example.warehousemanager', 'in.gurucold.coldstorage'), 'in.gurucold.coldstorage');

  withEnv({ WAREHOUSE_ANDROID_PACKAGE: undefined }, () => {
    assert.equal(resolveAndroidPackage('com.example.warehousemanager'), 'com.example.warehousemanager');
  });
  withEnv({ WAREHOUSE_ANDROID_PACKAGE: '' }, () => {
    assert.equal(resolveAndroidPackage('com.example.warehousemanager'), 'com.example.warehousemanager');
  });
  withEnv({ WAREHOUSE_ANDROID_PACKAGE: 'in.gurucold.coldstorage' }, () => {
    assert.equal(resolveAndroidPackage('com.example.warehousemanager'), 'in.gurucold.coldstorage');
  });

  for (const badEnv of ['IN.GURUCOLD.COLDSTORAGE', 'com.onlytwo', '../bad.pkg', 'in.gurucold.cold storage']) {
    assert.throws(
      () => resolveAndroidPackage('com.example.warehousemanager', badEnv),
      /WAREHOUSE_ANDROID_PACKAGE must be a lowercase reverse-domain/
    );
  }
  for (const badApp of ['IN.GURUCOLD.COLDSTORAGE', 'com.onlytwo', '', undefined]) {
    assert.throws(
      () => resolveAndroidPackage(badApp, undefined),
      /Android package name must be a lowercase reverse-domain/
    );
  }
});

const neutralDump = [
  'package: in.gurucold.coldstorage',
  "uses-permission: name='android.permission.CAMERA'",
  "uses-permission: name='android.permission.INTERNET'",
  'permission: in.gurucold.coldstorage.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
  "uses-permission: name='in.gurucold.coldstorage.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'",
].join('\n');

test('WH-588: validatePermissions allows the neutral package self-permission and rejects mismatched or invalid packages', () => {
  assert.deepEqual(
    validatePermissions(neutralDump, appBlocked, { packageName: 'in.gurucold.coldstorage' }),
    [
      'android.permission.CAMERA',
      'android.permission.INTERNET',
      'in.gurucold.coldstorage.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
    ]
  );

  assert.throws(
    () => validatePermissions(
      `${neutralDump}\nuses-permission: name='com.example.warehousemanager.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'`,
      appBlocked,
      { packageName: 'in.gurucold.coldstorage' }
    ),
    /Unexpected Android permission.*com\.example\.warehousemanager\.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION/
  );

  assert.throws(
    () => validatePermissions(expectedDump, appBlocked, { packageName: 'in.gurucold.coldstorage' }),
    /APK package name mismatch: expected in\.gurucold\.coldstorage, found com\.example\.warehousemanager/
  );

  const mismatchedWithoutOwnPerm = [
    'package: com.example.warehousemanager',
    "uses-permission: name='android.permission.CAMERA'",
    "uses-permission: name='android.permission.INTERNET'",
  ].join('\n');
  assert.throws(
    () => validatePermissions(mismatchedWithoutOwnPerm, appBlocked, { packageName: 'in.gurucold.coldstorage' }),
    /APK package name mismatch: expected in\.gurucold\.coldstorage, found com\.example\.warehousemanager/
  );

  assert.throws(
    () => validatePermissions(`${neutralDump}\npackage: in.gurucold.other`, appBlocked, { packageName: 'in.gurucold.coldstorage' }),
    /APK package name mismatch: expected in\.gurucold\.coldstorage, found in\.gurucold\.coldstorage, in\.gurucold\.other/
  );

  for (const badPackage of ['IN.GURUCOLD.COLDSTORAGE', 'com.onlytwo', '../bad.pkg', '']) {
    assert.throws(
      () => validatePermissions(neutralDump, appBlocked, { packageName: badPackage }),
      /lowercase reverse-domain/
    );
  }
});

function withNeutralApkAndFakeAapt2(check) {
  const dir = mkdtempSync(join(tmpdir(), 'artifact-audit-apk-'));
  try {
    const assetsDir = join(dir, 'payload', 'assets');
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(join(assetsDir, 'app.json'), '{"neutral":true}\n');
    const apkPath = join(dir, 'app-release.apk');
    const zipped = spawnSync('zip', ['-q', '-r', apkPath, 'assets'], { cwd: join(dir, 'payload'), encoding: 'utf8' });
    assert.equal(zipped.status, 0, zipped.stderr);

    const aapt2Path = join(dir, 'aapt2');
    writeFileSync(aapt2Path, `#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = "dump" ] && [ "$2" = "permissions" ]; then
  cat <<'DUMP'
package: in.gurucold.coldstorage
uses-permission: name='android.permission.CAMERA'
uses-permission: name='android.permission.INTERNET'
permission: in.gurucold.coldstorage.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION
uses-permission: name='in.gurucold.coldstorage.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'
DUMP
  exit 0
fi
if [ "$1" = "dump" ] && [ "$2" = "xmltree" ] && [ "$3" = "--file" ] && [ "$4" = "AndroidManifest.xml" ]; then
  cat <<'XML'
E: manifest (line=1)
    E: application (line=67)
        A: http://schemas.android.com/apk/res/android:allowBackup(0x01010280)=false
XML
  exit 0
fi
echo "Unexpected aapt2 args: $*" >&2
exit 2
`);
    chmodSync(aapt2Path, 0o755);
    return check({ apkPath, aapt2Path });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('WH-588: auditArtifact and CLI audit a neutral APK when WAREHOUSE_ANDROID_PACKAGE is set and fail closed otherwise', () => {
  withNeutralApkAndFakeAapt2(({ apkPath, aapt2Path }) => {
    withEnv({ AAPT: aapt2Path, WAREHOUSE_ANDROID_PACKAGE: 'in.gurucold.coldstorage' }, () => {
      const report = auditArtifact(apkPath);
      assert.equal(report.packageName, 'in.gurucold.coldstorage');
      assert.match(report.sha256, /^[0-9a-f]{64}$/);
      assert.deepEqual(report.permissions, [
        'android.permission.CAMERA',
        'android.permission.INTERNET',
        'in.gurucold.coldstorage.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
      ]);
    });

    const cliOk = spawnSync(process.execPath, [script, apkPath], {
      encoding: 'utf8',
      env: { ...process.env, AAPT: aapt2Path, WAREHOUSE_ANDROID_PACKAGE: 'in.gurucold.coldstorage' },
    });
    assert.equal(cliOk.status, 0, cliOk.stderr);
    const cliReport = JSON.parse(cliOk.stdout);
    assert.equal(cliReport.packageName, 'in.gurucold.coldstorage');
    assert.ok(cliReport.permissions.includes('in.gurucold.coldstorage.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'));

    withEnv({ AAPT: aapt2Path, WAREHOUSE_ANDROID_PACKAGE: undefined }, () => {
      assert.throws(() => auditArtifact(apkPath), /APK package name mismatch/);
    });
    const unsetEnv = { ...process.env, AAPT: aapt2Path };
    delete unsetEnv.WAREHOUSE_ANDROID_PACKAGE;
    const cliUnset = spawnSync(process.execPath, [script, apkPath], { encoding: 'utf8', env: unsetEnv });
    assert.notEqual(cliUnset.status, 0);
    assert.match(cliUnset.stderr, /APK package name mismatch/);

    withEnv({ AAPT: aapt2Path, WAREHOUSE_ANDROID_PACKAGE: 'BAD_PKG' }, () => {
      assert.throws(() => auditArtifact(apkPath), /WAREHOUSE_ANDROID_PACKAGE must be a lowercase reverse-domain/);
    });
    const cliBad = spawnSync(process.execPath, [script, apkPath], {
      encoding: 'utf8',
      env: { ...process.env, AAPT: aapt2Path, WAREHOUSE_ANDROID_PACKAGE: 'BAD_PKG' },
    });
    assert.notEqual(cliBad.status, 0);
    assert.match(cliBad.stderr, /WAREHOUSE_ANDROID_PACKAGE must be a lowercase reverse-domain/);
  });
});
