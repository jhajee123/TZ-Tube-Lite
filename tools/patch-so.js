const fs = require('fs');

const inPath = process.argv[2];
const outPath = process.argv[3];
if (!inPath || !outPath) {
  console.error('Usage: node patch-so.js <in-libchrobalt.so> <out-libchrobalt.so>');
  process.exit(1);
}

const buf = fs.readFileSync(inPath);

// 1. Disable remote jsDelivr TizenTube userscript fetch; TZ-Tube Lite bundles u.js locally.
const targetUrl = 'https://cdn.jsdelivr.net/npm/@foxreis/tizentube/dist/userScript.js?v=';
const off1 = buf.indexOf(targetUrl);
if (off1 !== -1) {
  buf.fill(0, off1, off1 + targetUrl.length);
  buf.write('about:blank#', off1, 'utf8');
  console.log('Patched remote userScript URL @0x' + off1.toString(16));
} else {
  console.warn('WARN: jsDelivr userScript URL not found in libchrobalt.so');
}

// 2. Disable the remote jsDelivr reachability check script and alert dialog.
const checkMarker = 'JSDelivr is not reachable';
const off2 = buf.indexOf(checkMarker);
if (off2 !== -1) {
  let strStart = off2;
  while (strStart > 0 && buf[strStart - 1] !== 0) strStart--;
  let strEnd = off2;
  while (strEnd < buf.length && buf[strEnd] !== 0) strEnd++;
  buf.fill(0, strStart, strEnd);
  console.log('Patched jsDelivr reachability check @0x' + strStart.toString(16) + '..0x' + strEnd.toString(16));
} else {
  console.warn('WARN: jsDelivr check marker not found in libchrobalt.so');
}

fs.writeFileSync(outPath, buf);
