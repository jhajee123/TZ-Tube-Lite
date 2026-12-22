/**
 * Generates crisp PNG launcher icons (mipmap-*-v4/ic_app) and Android TV
 * leanback banners (drawable-*-v4/app_banner) for TZ-Tube Lite using pure Node + zlib.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..', 'res-src');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function blendPixel(buf, w, h, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= w || y >= h || a <= 0) return;
  const i = (y * w + x) * 4;
  const sa = a / 255;
  const da = buf[i + 3] / 255;
  const oa = sa + da * (1 - sa);
  if (oa <= 0) return;
  buf[i] = Math.round((r * sa + buf[i] * da * (1 - sa)) / oa);
  buf[i + 1] = Math.round((g * sa + buf[i + 1] * da * (1 - sa)) / oa);
  buf[i + 2] = Math.round((b * sa + buf[i + 2] * da * (1 - sa)) / oa);
  buf[i + 3] = Math.round(oa * 255);
}

function fillRoundedRect(buf, w, h, rx, ry, rw, rh, rad, colorFn) {
  for (let y = Math.floor(ry); y < Math.ceil(ry + rh); y++) {
    for (let x = Math.floor(rx); x < Math.ceil(rx + rw); x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const cx = Math.max(rx + rad, Math.min(rx + rw - rad, px));
      const cy = Math.max(ry + rad, Math.min(ry + rh - rad, py));
      const dist = Math.hypot(px - cx, py - cy);
      if (dist <= rad + 0.75) {
        const aa = Math.max(0, Math.min(1, rad + 0.5 - dist));
        const [r, g, b, a] = colorFn(px, py);
        blendPixel(buf, w, h, x, y, r, g, b, Math.round(a * aa));
      }
    }
  }
}

function fillTriangle(buf, w, h, x1, y1, x2, y2, x3, y3, r, g, b) {
  const minX = Math.max(0, Math.floor(Math.min(x1, x2, x3) - 1));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x1, x2, x3) + 1));
  const minY = Math.max(0, Math.floor(Math.min(y1, y2, y3) - 1));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y1, y2, y3) + 1));
  const sign = (ax, ay, bx, by, px, py) => (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const area = Math.abs(sign(x1, y1, x2, y2, x3, y3));
  if (area < 1e-3) return;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      // 4x supersampling for clean anti-aliased edges
      let hits = 0;
      for (const ox of [0.25, 0.75]) {
        for (const oy of [0.25, 0.75]) {
          const px = x + ox, py = y + oy;
          const d1 = sign(px, py, x1, y1, x2, y2);
          const d2 = sign(px, py, x2, y2, x3, y3);
          const d3 = sign(px, py, x3, y3, x1, y1);
          const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
          const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
          if (!(hasNeg && hasPos)) hits++;
        }
      }
      if (hits > 0) blendPixel(buf, w, h, x, y, r, g, b, Math.round((hits / 4) * 255));
    }
  }
}

// 5x7 crisp pixel font for "TZ-TUBE" / "LITE" badge rendering
const FONT = {
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000']
};

function drawText(buf, w, h, text, startX, startY, scale, r, g, b, a = 255) {
  let cursor = startX;
  for (const ch of text) {
    const glyph = FONT[ch];
    if (glyph) {
      for (let gy = 0; gy < 7; gy++) {
        for (let gx = 0; gx < 5; gx++) {
          if (glyph[gy][gx] === '1') {
            for (let sy = 0; sy < scale; sy++) {
              for (let sx = 0; sx < scale; sx++) {
                blendPixel(buf, w, h, Math.round(cursor + gx * scale + sx), Math.round(startY + gy * scale + sy), r, g, b, a);
              }
            }
          }
        }
      }
    }
    cursor += 6 * scale;
  }
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const pad = size * 0.08;
  const box = size - pad * 2;
  // Dark slate rounded square background with subtle gradient
  fillRoundedRect(buf, size, size, pad, pad, box, box, size * 0.2, (px, py) => {
    const t = (px + py) / (2 * size);
    return [Math.round(18 + t * 14), Math.round(20 + t * 16), Math.round(28 + t * 22), 255];
  });
  // Crimson play pill centered slightly above middle
  const pillW = size * 0.62;
  const pillH = size * 0.42;
  const pillX = (size - pillW) / 2;
  const pillY = size * 0.19;
  fillRoundedRect(buf, size, size, pillX, pillY, pillW, pillH, size * 0.11, (px, py) => {
    const t = py / size;
    return [Math.round(228 - t * 35), Math.round(24 + t * 8), Math.round(32 + t * 10), 255];
  });
  // Crisp white play triangle inside pill
  const cx = size * 0.52;
  const cy = pillY + pillH / 2;
  const triR = pillH * 0.27;
  fillTriangle(buf, size, size, cx - triR * 0.7, cy - triR, cx - triR * 0.7, cy + triR, cx + triR * 1.05, cy, 255, 255, 255);
  // Subtle "LITE" label below pill
  const scale = Math.max(1, Math.round(size / 56));
  const textW = 4 * 6 * scale - scale;
  drawText(buf, size, size, 'LITE', Math.round((size - textW) / 2), Math.round(size * 0.71), scale, 235, 238, 245, 230);
  return encodePng(size, size, buf);
}

function renderBanner(w, h) {
  const buf = Buffer.alloc(w * h * 4);
  // Deep dark TV gradient background
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tx = x / w;
      const ty = y / h;
      const i = (y * w + x) * 4;
      buf[i] = Math.round(14 + tx * 18 + (1 - ty) * 6);
      buf[i + 1] = Math.round(16 + tx * 10);
      buf[i + 2] = Math.round(24 + tx * 22);
      buf[i + 3] = 255;
    }
  }
  // Left play badge
  const pillH = h * 0.44;
  const pillW = pillH * 1.45;
  const pillX = w * 0.10;
  const pillY = (h - pillH) / 2;
  fillRoundedRect(buf, w, h, pillX, pillY, pillW, pillH, h * 0.10, () => [216, 22, 34, 255]);
  const cx = pillX + pillW * 0.52;
  const cy = h * 0.5;
  const triR = pillH * 0.28;
  fillTriangle(buf, w, h, cx - triR * 0.7, cy - triR, cx - triR * 0.7, cy + triR, cx + triR * 1.05, cy, 255, 255, 255);

  // "TZ-TUBE" + "LITE" badge on the right
  const scaleMain = Math.max(2, Math.round(h / 42));
  const textX = Math.round(pillX + pillW + w * 0.06);
  const textY = Math.round(h * 0.30);
  drawText(buf, w, h, 'TZ-TUBE', textX, textY, scaleMain, 245, 247, 252, 255);

  const badgeW = 4 * 6 * Math.max(1, Math.round(scaleMain * 0.75)) + h * 0.09;
  const badgeH = 7 * Math.max(1, Math.round(scaleMain * 0.75)) + h * 0.07;
  const badgeY = Math.round(h * 0.55);
  fillRoundedRect(buf, w, h, textX, badgeY, badgeW, badgeH, h * 0.04, () => [42, 48, 64, 255]);
  const s2 = Math.max(1, Math.round(scaleMain * 0.75));
  drawText(buf, w, h, 'LITE', Math.round(textX + h * 0.045), Math.round(badgeY + h * 0.035), s2, 255, 110, 110, 255);
  return encodePng(w, h, buf);
}

const iconTargets = [
  ['mipmap-mdpi-v4/ic_app', 80],
  ['mipmap-hdpi-v4/ic_app', 120],
  ['mipmap-xhdpi-v4/ic_app', 160],
  ['mipmap-xxhdpi-v4/ic_app', 240],
  ['mipmap-xxxhdpi-v4/ic_app', 320]
];

const bannerTargets = [
  ['drawable/app_banner', 160, 90],
  ['drawable-hdpi-v4/app_banner', 240, 135],
  ['drawable-xhdpi-v4/app_banner', 320, 180],
  ['drawable-xxhdpi-v4/app_banner', 480, 270],
  ['drawable-xxxhdpi-v4/app_banner', 640, 360]
];

for (const [rel, size] of iconTargets) {
  const out = path.join(OUT_DIR, rel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, renderIcon(size));
}

for (const [rel, w, h] of bannerTargets) {
  const out = path.join(OUT_DIR, rel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, renderBanner(w, h));
}

console.log('Generated TZ-Tube Lite icons & banners in', OUT_DIR);
