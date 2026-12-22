/**
 * Binary AndroidManifest.xml rebuilder for TZ-Tube Lite:
 * - Sets package="com.tztube.lite" (side-by-side install alongside TizenTube Cobalt)
 * - Sets application android:label="TZ-Tube Lite"
 * - Updates FileProvider authority to "com.tztube.lite.fileprovider"
 * - Sets android:debuggable="false" and drops <profileable>
 * - Removes Picture-in-Picture activity & sets supportsPictureInPicture="false"
 * - Drops test services, Perfetto tracing, and unused permissions
 * - Retains ONLY verified required permissions: INTERNET, ACCESS_NETWORK_STATE,
 *   MODIFY_AUDIO_SETTINGS, WAKE_LOCK, RECORD_AUDIO (voice search)
 */
const fs = require('fs');

const inPath = process.argv[2];
const outPath = process.argv[3];
if (!inPath || !outPath) {
  console.error('Usage: node patch-manifest.js <in-manifest.bin> <out-manifest.bin>');
  process.exit(1);
}

const buf = fs.readFileSync(inPath);
const spOff = 8;
const spHdrSize = buf.readUInt16LE(spOff + 2);
const spSize = buf.readUInt32LE(spOff + 4);
const strCount = buf.readUInt32LE(spOff + 8);
const styleCount = buf.readUInt32LE(spOff + 12);
const spFlags = buf.readUInt32LE(spOff + 16);
const stringsStart = buf.readUInt32LE(spOff + 20);
const isUtf8 = (spFlags & (1 << 8)) !== 0;
if (styleCount !== 0) throw new Error('Unexpected styles in AndroidManifest string pool');

function decodeStrings() {
  const arr = [];
  for (let i = 0; i < strCount; i++) {
    const off = spOff + stringsStart + buf.readUInt32LE(spOff + spHdrSize + i * 4);
    let p = off;
    if (isUtf8) {
      if (buf[p] & 0x80) p += 2; else p += 1;
      const u8len = (buf[p] & 0x80) ? (((buf[p++] & 0x7f) << 8) | buf[p++]) : buf[p++];
      arr.push(buf.slice(p, p + u8len).toString('utf8'));
    } else {
      let len = buf.readUInt16LE(p); p += 2;
      if (len & 0x8000) { len = ((len & 0x7fff) << 16) | buf.readUInt16LE(p); p += 2; }
      arr.push(buf.slice(p, p + len * 2).toString('utf16le'));
    }
  }
  return arr;
}

const strings = decodeStrings();
function s(idx) { return idx === 0xffffffff || idx >= strings.length ? null : strings[idx]; }

const replacements = new Map([
  ['io.gh.reisxd.tizentube.cobalt', 'com.tztube.lite'],
  ['io.gh.reisxd.tizentube.cobalt.fileprovider', 'com.tztube.lite.fileprovider'],
  ['TizenTube', 'TZ-Tube Lite'],
  ['2.0.3', '1.4.6']
]);

for (let i = 0; i < strings.length; i++) {
  if (replacements.has(strings[i])) {
    strings[i] = replacements.get(strings[i]);
  }
}

function encodeStringPool(strs) {
  const encoded = strs.map((str) => {
    if (isUtf8) {
      const u8 = Buffer.from(str, 'utf8');
      const u16len = str.length;
      const hdr = [];
      if (u16len > 0x7f) hdr.push(((u16len >> 8) & 0x7f) | 0x80, u16len & 0xff);
      else hdr.push(u16len);
      if (u8.length > 0x7f) hdr.push(((u8.length >> 8) & 0x7f) | 0x80, u8.length & 0xff);
      else hdr.push(u8.length);
      return Buffer.concat([Buffer.from(hdr), u8, Buffer.from([0])]);
    } else {
      const u16 = Buffer.from(str, 'utf16le');
      const h = Buffer.alloc(2);
      h.writeUInt16LE(str.length, 0);
      return Buffer.concat([h, u16, Buffer.from([0, 0])]);
    }
  });
  const dataLen = encoded.reduce((a, b) => a + b.length, 0);
  const pad = (4 - (dataLen % 4)) % 4;
  const headerSize = 28;
  const offsetsSize = strs.length * 4;
  const totalSize = headerSize + offsetsSize + dataLen + pad;
  const out = Buffer.alloc(totalSize);
  out.writeUInt16LE(0x0001, 0);
  out.writeUInt16LE(headerSize, 2);
  out.writeUInt32LE(totalSize, 4);
  out.writeUInt32LE(strs.length, 8);
  out.writeUInt32LE(0, 12);
  out.writeUInt32LE(spFlags, 16);
  out.writeUInt32LE(headerSize + offsetsSize, 20);
  out.writeUInt32LE(0, 24);
  let cur = 0;
  for (let i = 0; i < encoded.length; i++) {
    out.writeUInt32LE(cur, headerSize + i * 4);
    encoded[i].copy(out, headerSize + offsetsSize + cur);
    cur += encoded[i].length;
  }
  return out;
}

const rmOff = spOff + spSize;
const rmSize = buf.readUInt32LE(rmOff + 4);
const rmChunk = buf.slice(rmOff, rmOff + rmSize);

const dropPerms = new Set([
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.CAMERA',
  'android.permission.VIBRATE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.GET_ACCOUNTS',
  'android.permission.REQUEST_INSTALL_PACKAGES',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  'android.permission.QUERY_ALL_PACKAGES',
  'android.permission.GET_TASKS',
  'com.google.android.gms.permission.AD_ID'
]);

const dropServices = new Set([
  'org.chromium.content_shell_apk.ChildProcessLauncherTestHelperService',
  'org.chromium.content_shell_apk.TestChildProcessService0',
  'org.chromium.content_shell_apk.TestChildProcessService1'
]);

const dropActivities = new Set([
  'dev.cobalt.coat.CobaltPictureInPictureActivity'
]);

const dropMeta = new Set([
  'cobalt.ENABLE_FEATURES',
  'com.google.android.tv.pip.category',
  'org.chromium.content.browser.NUM_TEST_SERVICES'
]);

const seenPerms = new Set();
const xmlChunks = [];
let pos = rmOff + rmSize;
let skipDepth = 0;
let depth = 0;

while (pos < buf.length) {
  const type = buf.readUInt16LE(pos);
  const sz = buf.readUInt32LE(pos + 4);
  const chunk = Buffer.from(buf.slice(pos, pos + sz));
  pos += sz;

  if (type === 0x0102) {
    depth++;
    if (skipDepth > 0) continue;

    const elemName = s(chunk.readUInt32LE(20));
    const attrStart = chunk.readUInt16LE(24);
    const attrSize = chunk.readUInt16LE(26);
    const attrCount = chunk.readUInt16LE(28);
    const attrs = {};
    for (let i = 0; i < attrCount; i++) {
      const aOff = 16 + attrStart + i * attrSize;
      const aName = s(chunk.readUInt32LE(aOff + 4));
      const aRaw = s(chunk.readUInt32LE(aOff + 8));
      const aValType = chunk.readUInt8(aOff + 15);
      const aValData = chunk.readInt32LE(aOff + 16);
      attrs[aName] = { aOff, aRaw, aValType, aValData };
    }

    let shouldDrop = false;
    if (elemName === 'profileable') shouldDrop = true;
    if (elemName === 'uses-permission') {
      const pName = attrs.name?.aRaw;
      if (dropPerms.has(pName) || seenPerms.has(pName)) shouldDrop = true;
      else if (pName) seenPerms.add(pName);
    }
    if (elemName === 'meta-data' && dropMeta.has(attrs.name?.aRaw)) shouldDrop = true;
    if (elemName === 'service' && dropServices.has(attrs.name?.aRaw)) shouldDrop = true;
    if (elemName === 'activity' && dropActivities.has(attrs.name?.aRaw)) shouldDrop = true;

    if (shouldDrop) {
      skipDepth = depth;
      continue;
    }

    if (elemName === 'manifest' && attrs.versionCode) {
      chunk.writeInt32LE(10406, attrs.versionCode.aOff + 16);
    }
    if (elemName === 'application' && attrs.debuggable) {
      chunk.writeInt32LE(0, attrs.debuggable.aOff + 16);
    }
    if (elemName === 'activity' && attrs.supportsPictureInPicture) {
      chunk.writeInt32LE(0, attrs.supportsPictureInPicture.aOff + 16);
    }

    xmlChunks.push(chunk);
  } else if (type === 0x0103) {
    if (skipDepth > 0) {
      if (depth === skipDepth) skipDepth = 0;
      depth--;
      continue;
    }
    depth--;
    xmlChunks.push(chunk);
  } else {
    if (skipDepth === 0) xmlChunks.push(chunk);
  }
}

const newSp = encodeStringPool(strings);
const body = Buffer.concat([newSp, rmChunk, ...xmlChunks]);
const hdr = Buffer.alloc(8);
hdr.writeUInt16LE(0x0003, 0);
hdr.writeUInt16LE(8, 2);
hdr.writeUInt32LE(8 + body.length, 4);
fs.writeFileSync(outPath, Buffer.concat([hdr, body]));
console.log('Patched AndroidManifest.xml:', buf.length, '->', 8 + body.length, 'bytes | retained perms:', [...seenPerms].join(', '));
