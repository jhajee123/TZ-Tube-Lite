import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('PASS:', name);
}

test('Bundled work/u.js is compact and excludes DeArrow, jsDelivr, auto-updater, and innerHTML', () => {
  const ujsPath = path.join(root, 'work', 'u.js');
  assert.ok(fs.existsSync(ujsPath), 'Missing work/u.js — run tools/build-apks.ps1 first');
  const ujs = fs.readFileSync(ujsPath, 'utf8');
  assert.ok(ujs.length < 140 * 1024, `u.js should be compact (<140KB), got ${ujs.length}`);
  assert.equal(ujs.toLowerCase().includes('dearrow'), false, 'DeArrow must not be bundled');
  assert.equal(ujs.includes('jsdelivr'), false, 'jsDelivr remote fetch must not exist');
  assert.equal(ujs.includes('InstallAppFromURL'), false, 'Auto-updater must not exist');
  assert.equal(/\.(innerHTML|outerHTML)\s*=/.test(ujs), false, 'u.js must never assign innerHTML/outerHTML');
});

test('Built APKs satisfy identity, single-ABI, non-debuggable, 5-permission, and bundled licence invariants', () => {
  const sdkRoot = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
  const btRoot = path.join(sdkRoot, 'build-tools');
  const btDirs = fs.existsSync(btRoot) ? fs.readdirSync(btRoot).sort().reverse() : [];
  assert.ok(btDirs.length > 0, 'Android SDK build-tools must exist');
  const aapt2 = path.join(btRoot, btDirs[0], process.platform === 'win32' ? 'aapt2.exe' : 'aapt2');

  const expectedApks = [
    { file: 'TZ-Tube-Lite-v1.4.7-arm.apk', abi: 'armeabi-v7a', baseline: 'cobalt-arm.apk' },
    { file: 'TZ-Tube-Lite-v1.4.7-arm64.apk', abi: 'arm64-v8a', baseline: 'cobalt-arm64.apk' },
    { file: 'TZ-Tube-Lite-v1.4.7-tablet-arm64.apk', abi: 'arm64-v8a', baseline: 'cobalt-arm64.apk' }
  ];

  const expectedPerms = [
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.INTERNET',
    'android.permission.MODIFY_AUDIO_SETTINGS',
    'android.permission.RECORD_AUDIO',
    'android.permission.WAKE_LOCK'
  ];

  const requiredAssets = [
    'assets/u.js',
    'assets/LICENSE',
    'assets/APACHE-2.0.txt',
    'assets/THIRD_PARTY_LICENSES.md'
  ];

  for (const spec of expectedApks) {
    const apkPath = path.join(root, 'dist', spec.file);
    assert.ok(fs.existsSync(apkPath), `Missing APK: ${spec.file}`);
    const baseSize = fs.statSync(path.join(root, 'baseline', spec.baseline)).size;
    const outSize = fs.statSync(apkPath).size;
    assert.ok(outSize < baseSize, `${spec.file} (${outSize}) must be smaller than baseline (${baseSize})`);

    const badging = execFileSync(aapt2, ['dump', 'badging', apkPath], { encoding: 'utf8' });
    assert.ok(badging.includes("package: name='com.tztube.lite' versionCode='10407' versionName='1.4.7'"), `Bad package metadata in ${spec.file}`);
    assert.ok(badging.includes("application-label:'TZ-Tube Lite'"), `Missing TZ-Tube Lite label in ${spec.file}`);
    assert.equal(badging.includes('application-debuggable'), false, `${spec.file} must not be debuggable`);
    assert.ok(badging.includes(`native-code: '${spec.abi}'`), `${spec.file} must contain only ${spec.abi}`);

    const perms = [...badging.matchAll(/uses-permission: name='([^']+)'/g)].map((m) => m[1]).sort();
    assert.deepEqual(perms, expectedPerms, `Unexpected permissions in ${spec.file}`);

    const list = execFileSync(process.platform === 'win32' ? 'tar.exe' : 'unzip', process.platform === 'win32' ? ['-tf', apkPath] : ['-Z1', apkPath], { encoding: 'utf8' });
    for (const reqAsset of requiredAssets) {
      assert.ok(list.includes(reqAsset), `${reqAsset} missing in ${spec.file}`);
    }
    assert.equal(list.includes('assets/default_backup.json'), false, `${spec.file} must not ship preloaded channel data`);
  }
});

console.log(`\nALL ${passed} BUILT-APK TESTS PASSED!`);
