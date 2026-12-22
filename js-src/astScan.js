export function extractAssignedFunctions(fnStr) {
  const out = [];
  const re = /this\.([A-Za-z0-9_$]+)\s*=\s*(?:\(\s*(?:function\s*\([^)]*\)|\([^)]*\)\s*=>)\s*\{|function\s*\([^)]*\)\s*\{|\([^)]*\)\s*=>\s*\{)/g;
  let m;
  while ((m = re.exec(fnStr)) !== null) {
    let depth = 1;
    let i = m.index + m[0].length;
    while (i < fnStr.length && depth > 0) {
      const ch = fnStr[i];
      if (ch === '\'' || ch === '"' || ch === '`') {
        const q = ch;
        i++;
        while (i < fnStr.length && fnStr[i] !== q) {
          if (fnStr[i] === '\\') i++;
          i++;
        }
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
      }
      i++;
    }
    out.push({
      left: 'this.' + m[1],
      rhs: fnStr.slice(m.index + m[0].length, i - 1)
    });
  }
  return out;
}
