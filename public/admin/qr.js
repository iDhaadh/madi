// Small QR code generator for the butler cards: byte mode, error correction level M, versions 1 to 10 (up to 213 bytes).
// madiQR.svg(text) returns an <svg> string; madiQR.matrix(text) returns rows of 0/1 (used by the self-test).
'use strict';
window.madiQR = (() => {
  // [EC codewords per block, group 1 blocks, data codewords, group 2 blocks, data codewords]
  const EC = [null, [10, 1, 16], [16, 1, 28], [26, 1, 44], [18, 2, 32], [24, 2, 43], [16, 4, 27], [18, 4, 31], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]];
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  const EXP = new Array(512), LOG = new Array(256);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
  function rsGen(n) {
    let g = [1];
    for (let i = 0; i < n; i++) { const ng = new Array(g.length + 1).fill(0); for (let j = 0; j < g.length; j++) { ng[j] ^= g[j]; ng[j + 1] ^= mul(g[j], EXP[i]); } g = ng; }
    return g;
  }
  function rsEnc(data, n) {
    const g = rsGen(n), r = new Array(n).fill(0);
    for (const d of data) { const f = d ^ r[0]; r.shift(); r.push(0); for (let j = 0; j < n; j++) r[j] ^= mul(g[j + 1], f); }
    return r;
  }
  const dataCount = (e) => e[1] * e[2] + (e[3] || 0) * (e[4] || 0);

  function codewords(text) {
    const bytes = [...new TextEncoder().encode(text)];
    let v = 1;
    for (; v <= 10; v++) if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= dataCount(EC[v]) * 8) break;
    if (v > 10) throw new Error('Text is too long for a QR code');
    const e = EC[v], dc = dataCount(e), bits = [];
    const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach(b => put(b, 8));
    put(0, Math.min(4, dc * 8 - bits.length)); while (bits.length % 8) bits.push(0);
    const data = []; for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => a * 2 + b, 0));
    for (let p = 0; data.length < dc; p++) data.push(p % 2 ? 0x11 : 0xec);
    const blocks = [], ecc = []; let k = 0;
    for (const [n, len] of [[e[1], e[2]], [e[3] || 0, e[4] || 0]]) for (let i = 0; i < n; i++) { const b = data.slice(k, k += len); blocks.push(b); ecc.push(rsEnc(b, e[0])); }
    const out = [], maxLen = Math.max(...blocks.map(b => b.length));
    for (let i = 0; i < maxLen; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
    for (let i = 0; i < e[0]; i++) for (const b of ecc) out.push(b[i]);
    return { v, cw: out };
  }

  const MASKS = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => (r * c) % 2 + (r * c) % 3 === 0,
    (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0];

  function build(v, cw, mask) {
    const n = v * 4 + 17;
    const m = [...Array(n)].map(() => new Array(n).fill(0)), f = [...Array(n)].map(() => new Array(n).fill(false));
    const set = (r, c, d) => { m[r][c] = d ? 1 : 0; f[r][c] = true; };
    const finder = (r0, c0) => {
      for (let i = -1; i <= 7; i++) for (let j = -1; j <= 7; j++) {
        const r = r0 + i, c = c0 + j; if (r < 0 || c < 0 || r >= n || c >= n) continue;
        const ring = Math.max(Math.abs(i - 3), Math.abs(j - 3));
        set(r, c, ring !== 2 && ring !== 4);
      }
    };
    finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
    for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    const al = ALIGN[v], last = al[al.length - 1];
    for (const r of al) for (const c of al) {
      if ((r === 6 && c === 6) || (r === 6 && c === last) || (r === last && c === 6)) continue;
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) set(r + i, c + j, Math.max(Math.abs(i), Math.abs(j)) !== 1);
    }
    // format information (level M = 00)
    const fd = mask; let rem = fd; for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const fb = ((fd << 10) | rem) ^ 0x5412, bit = (x, i) => ((x >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(i, 8, bit(fb, i));
    set(7, 8, bit(fb, 6)); set(8, 8, bit(fb, 7)); set(8, 7, bit(fb, 8));
    for (let i = 9; i < 15; i++) set(8, 14 - i, bit(fb, i));
    for (let i = 0; i < 8; i++) set(8, n - 1 - i, bit(fb, i));
    for (let i = 8; i < 15; i++) set(n - 15 + i, 8, bit(fb, i));
    set(n - 8, 8, true);
    if (v >= 7) {
      let vr = v; for (let i = 0; i < 12; i++) vr = (vr << 1) ^ ((vr >>> 11) * 0x1f25);
      const vb = (v << 12) | vr;
      for (let i = 0; i < 18; i++) { const a = n - 11 + (i % 3), b = Math.floor(i / 3); set(b, a, bit(vb, i)); set(a, b, bit(vb, i)); }
    }
    // data, in two-column zigzags from the bottom right
    let k = 0;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < n; vert++) for (let j = 0; j < 2; j++) {
        const c = right - j, up = ((right + 1) & 2) === 0, r = up ? n - 1 - vert : vert;
        if (f[r][c]) continue;
        const d = k < cw.length * 8 ? (cw[k >>> 3] >>> (7 - (k & 7))) & 1 : 0; k++;
        m[r][c] = d ^ (MASKS[mask](r, c) ? 1 : 0);
      }
    }
    return m;
  }

  function penalty(m) {
    const n = m.length; let p = 0, dark = 0;
    const lines = []; for (let i = 0; i < n; i++) { lines.push(m[i]); lines.push(m.map(row => row[i])); }
    for (const L of lines) {
      let run = 1;
      for (let i = 1; i <= n; i++) { if (i < n && L[i] === L[i - 1]) run++; else { if (run >= 5) p += run - 2; run = 1; } }
      const s = L.join('');
      for (const pat of ['10111010000', '00001011101']) { let at = s.indexOf(pat); while (at !== -1) { p += 40; at = s.indexOf(pat, at + 1); } }
    }
    for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) { const x = m[r][c]; if (x === m[r][c + 1] && x === m[r + 1][c] && x === m[r + 1][c + 1]) p += 3; }
    for (const row of m) for (const x of row) dark += x;
    return p + Math.floor(Math.abs(dark * 100 / (n * n) - 50) / 5) * 10;
  }

  function matrix(text) {
    const { v, cw } = codewords(text);
    let best = null, bestP = Infinity;
    for (let mask = 0; mask < 8; mask++) { const m = build(v, cw, mask), p = penalty(m); if (p < bestP) { bestP = p; best = m; } }
    return best;
  }
  function svg(text, color = '#0b2f36') {
    const m = matrix(text), n = m.length; let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r][c]) d += `M${c} ${r}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${n + 8} ${n + 8}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect x="-4" y="-4" width="${n + 8}" height="${n + 8}" fill="#fff"/><path fill="${color}" d="${d}"/></svg>`;
  }
  return { svg, matrix };
})();
