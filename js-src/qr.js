/**
 * Compact, dependency-free QR Code generator (Byte mode, ECC Level M, Versions 1..9)
 * producing crisp SVG markup for local Wi-Fi URL pairing on TV screens.
 */
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const res = new Array(data.length + ecLen).fill(0);
  for (let i = 0; i < data.length; i++) res[i] = data[i];
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

// [version, totalDataBytes, ecBytesPerBlock, numBlocksGroup1, dataPerBlockG1, numBlocksGroup2, dataPerBlockG2, alignCoords]
const QR_SPECS = [
  null,
  [1, 16, 10, 1, 16, 0, 0, []],
  [2, 28, 16, 1, 28, 0, 0, [6, 18]],
  [3, 44, 26, 1, 44, 0, 0, [6, 22]],
  [4, 64, 18, 2, 32, 0, 0, [6, 26]],
  [5, 86, 24, 2, 43, 0, 0, [6, 30]],
  [6, 108, 16, 4, 27, 0, 0, [6, 34]],
  [7, 124, 18, 4, 31, 0, 0, [6, 22, 38]],
  [8, 154, 22, 2, 38, 2, 39, [6, 24, 42]],
  [9, 182, 22, 3, 36, 2, 37, [6, 26, 46]]
];

const FORMAT_INFO_M = [
  0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0
];

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  let spec = null;
  for (let v = 1; v < QR_SPECS.length; v++) {
    if (bytes.length + 2 <= QR_SPECS[v][1]) {
      spec = QR_SPECS[v];
      break;
    }
  }
  if (!spec) throw new Error('Text too long for QR v1-9');

  const [ver, totalData, ecLen, b1, d1, b2, d2, align] = spec;
  const size = ver * 4 + 17;

  // Build bit stream: Byte mode (0100) + 8-bit length + bytes + terminator + padding
  const bits = [];
  const pushBits = (val, n) => {
    for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  for (let i = 0; i < 4 && bits.length < totalData * 8; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    codewords.push(byte);
  }
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (codewords.length < totalData) {
    codewords.push(padBytes[pi++ % 2]);
  }

  // Split into blocks + compute ECC
  const dataBlocks = [];
  const ecBlocks = [];
  let off = 0;
  for (let i = 0; i < b1; i++) {
    const blk = codewords.slice(off, off + d1);
    off += d1;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecLen));
  }
  for (let i = 0; i < b2; i++) {
    const blk = codewords.slice(off, off + d2);
    off += d2;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecLen));
  }

  const finalBytes = [];
  const maxD = Math.max(d1, d2);
  for (let i = 0; i < maxD; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalBytes.push(blk[i]);
    }
  }
  for (let i = 0; i < ecLen; i++) {
    for (const ec of ecBlocks) finalBytes.push(ec[i]);
  }

  const mod = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      mod[r][c] = val ? 1 : 0;
      isFunc[r][c] = 1;
    }
  };

  const drawFinder = (tr, tc) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = tr + r, cc = tc + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const on =
          r >= 0 && r <= 6 && c >= 0 && c <= 6 &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        setFunc(rr, cc, on);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }
  setFunc(size - 8, 8, 1);

  for (const ar of align) {
    for (const ac of align) {
      if (isFunc[ar][ac]) continue;
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          const on = Math.max(Math.abs(r), Math.abs(c)) !== 1;
          setFunc(ar + r, ac + c, on);
        }
      }
    }
  }

  // Reserve format info cells
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = size - 8; i < size; i++) {
    isFunc[8][i] = 1;
    isFunc[i][8] = 1;
  }

  // Place data bits (zigzag upward/downward)
  const bitStream = [];
  for (const b of finalBytes) {
    for (let i = 7; i >= 0; i--) bitStream.push((b >>> i) & 1);
  }

  let bi = 0;
  let up = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = up ? size - 1 - step : step;
      for (let lr = 0; lr < 2; lr++) {
        const c = right - lr;
        if (!isFunc[r][c]) {
          mod[r][c] = bi < bitStream.length ? bitStream[bi++] : 0;
        }
      }
    }
    up = !up;
  }

  // Evaluate mask patterns 0..7 and pick lowest penalty
  const maskPred = [
    (r, c) => (r + c) % 2 === 0,
    (r, c) => r % 2 === 0,
    (r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
    (r, c) => (((r * c) % 2 + (r * c) % 3) % 2) === 0,
    (r, c) => (((r + c) % 2 + (r * c) % 3) % 2) === 0
  ];

  let bestGrid = null;
  let bestScore = Infinity;

  for (let m = 0; m < 8; m++) {
    const g = mod.map((row, r) =>
      row.map((v, c) => (isFunc[r][c] ? v : v ^ (maskPred[m](r, c) ? 1 : 0)))
    );
    const fmt = FORMAT_INFO_M[m];
    for (let i = 0; i < 15; i++) {
      const bit = (fmt >>> i) & 1;
      if (i < 6) g[i][8] = bit;
      else if (i < 8) g[i + 1][8] = bit;
      else g[size - 15 + i][8] = bit;

      if (i < 8) g[8][size - 1 - i] = bit;
      else if (i < 9) g[8][15 - i] = bit;
      else g[8][14 - i] = bit;
    }

    // Score run penalties (rule 1)
    let score = 0;
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 1; c < size; c++) {
        if (g[r][c] === g[r][c - 1]) run++;
        else { if (run >= 5) score += run - 2; run = 1; }
      }
      if (run >= 5) score += run - 2;
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (g[r][c] === g[r - 1][c]) run++;
        else { if (run >= 5) score += run - 2; run = 1; }
      }
      if (run >= 5) score += run - 2;
    }
    if (score < bestScore) {
      bestScore = score;
      bestGrid = g;
    }
  }
  return bestGrid;
}

export function getQrSvgData(text, px = 190) {
  const grid = encodeQrMatrix(text);
  const n = grid.length;
  const quiet = 2;
  const total = n + quiet * 2;
  let paths = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (grid[r][c]) {
        paths += `M${c + quiet},${r + quiet}h1v1h-1z`;
      }
    }
  }
  return { total, paths, px };
}

export function renderQrSvg(text, px = 190) {
  const { total, paths } = getQrSvgData(text, px);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths}" fill="#000000"/></svg>`;
}

export function createQrSvgElement(text, px = 190) {
  const { total, paths } = getQrSvgData(text, px);
  if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') {
    const fallback = document.createElement('div');
    fallback.textContent = text;
    return fallback;
  }
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(px));
  svg.setAttribute('height', String(px));
  svg.setAttribute('viewBox', `0 0 ${total} ${total}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(ns, 'rect');
  bg.setAttribute('width', String(total));
  bg.setAttribute('height', String(total));
  bg.setAttribute('fill', '#ffffff');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths);
  path.setAttribute('fill', '#000000');
  svg.appendChild(bg);
  svg.appendChild(path);
  return svg;
}
