// Draws the world. Positions are worked out in double precision relative to the camera,
// then handed to the graphics card as small numbers, so a 500 m asteroid and Neptune's orbit share one scene.
import { GL, Textures } from './gl.js';
import * as S from './shaders.js';
import { AU, DAY, C_KMS, TAU, add, sub, mul, dot, cross, len, norm, kepler, eqToEcl, eclToEq, calendarFromJd, jdUTFromD, perifocal } from './ephemeris.js';
import { fromLonLat } from './rotation.js';
import { hexToLinear } from './catalogue.js';
import { Ground, Sight, groundR } from './ground.js';
import { Atlas } from './atlas.js';

const { sqrt, abs, min, max, exp, PI } = Math, RAD = PI / 180, SUN_R = 695700, SUN_GM = 132712440041.27939 * DAY * DAY, FAR = 4e13;
const smooth = (a, b, x) => { const t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const MIN_PX = { sun: 10, jupiter: 8, saturn: 7, uranus: 6, neptune: 6, earth: 5, venus: 5, mars: 4.3, mercury: 3.8 };

/* Atmospheres. H: scale heights (km), R: molecular scattering and D: haze scattering at the surface (per km, red-green-blue), E: haze extinction. */
const AIR = {
  earth: { top: 100, H: [8, 1.2], R: [5.802e-3, 13.558e-3, 33.1e-3], D: [4e-3, 4e-3, 4e-3], E: [4.4e-3, 4.4e-3, 4.4e-3], O: [.65e-3, 1.881e-3, .085e-3], g: .8, ms: .35, gain: .72 },
  venus: { top: 60, H: [6, 5], R: [.6e-3, .9e-3, 1.0e-3], D: [.0402, .0370, .0276], E: [.0404, .0392, .0362], g: .6, ms: 1.5, gain: 1, haze: 1 },
  mars: { top: 90, H: [11, 11], R: [.0002, .0004, .0009], D: [.0098, .0083, .0062], E: [.0103, .0100, .0094], g: .62, ms: .7, gain: .9 },
  titan: { top: 420, H: [60, 45], R: [.0002, .0004, .0009], D: [.0238, .0158, .0060], E: [.0250, .0245, .0240], g: .45, ms: 2.2, gain: 1.12, haze: 1 },
  pluto: { top: 220, H: [50, 45], R: [.00002, .00005, .00011], D: [.00005, .00008, .00012], E: [.00005, .00008, .00012], g: .82, ms: .3, gain: .85 },
  triton: { top: 60, H: [14, 10], R: [.0004, .0006, .0009], D: [.0004, .0005, .0006], E: [.0004, .0005, .0006], g: .7, ms: .5, gain: 1 },
};

function icosphere(n) {
  const t = (1 + sqrt(5)) / 2, V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm);
  let F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let k = 0; k < n; k++) {
    const c = new Map(), G = [], m = (a, b) => { const key = min(a, b) * 1e6 + max(a, b); let i = c.get(key); if (i === undefined) { V.push(norm(add(V[a], V[b]))); c.set(key, i = V.length - 1); } return i; };
    for (const [a, b, d] of F) { const x = m(a, b), y = m(b, d), z = m(d, a); G.push([a, x, z], [b, y, x], [d, z, y], [x, y, z]); } F = G;
  }
  return { V, F };
}
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;
const seedOf = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; }; };

export class Renderer {
  constructor(canvas, world, data, { maxTex = 4096, budget = 5e8, small = false } = {}) {
    this.G = new GL(canvas); this.gl = this.G.gl; this.world = world; this.canvas = canvas; this.air = {}; this.ringTex = {}; this.meshes = {}; this.shapes = null; this.paths = new Map(); this.time = 0;
    this.tex = new Textures(this.G, data.textures, { max: min(maxTex, this.G.maxTex), budget }); this.ringData = data.rings; this.ground = new Ground(this.G, { small }); this.atlas = new Atlas(this.G, { small }); this.street = null;
    this.saveProfile('saturn', this.mainRings(data.rings));
    this.stars = this.makeStars(data.stars); this.figures = data.figures ? this.makeFigures(data.figures) : null; this.orbitGeom(); this.dotBuf = this.stream([[0, 3], [1, 4], [2, 4]], 11); this.pathGeom(); this.meshVao = {};
  }
  resize(w, h, dpr) { this.W = max(1, Math.round(w * dpr)); this.H = max(1, Math.round(h * dpr)); this.cssW = w; this.cssH = h; this.dpr = dpr; if (this.canvas.width !== this.W || this.canvas.height !== this.H) { this.canvas.width = this.W; this.canvas.height = this.H; } }

  /* ---------- static geometry ---------- */
  stream(attrs, stride, div = 0) {
    const gl = this.gl, vao = gl.createVertexArray(), buf = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); let o = 0;
    for (const [loc, n] of attrs) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, stride * 4, o * 4); if (div) gl.vertexAttribDivisor(loc, div); o += n; } gl.bindVertexArray(null); return { vao, buf };
  }
  fill(s, data, usage) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, s.buf); gl.bufferData(gl.ARRAY_BUFFER, data, usage ?? gl.STREAM_DRAW); }

  makeStars(csv) {
    const L = csv.trim().split('\n'), n = L.length - 1, a = new Float32Array(n * 8), names = [], M = PI / 180 / 3.6e6; let k = 0;
    for (let i = 1; i <= n; i++) {
      const [ra, dec, mag, bv, pa, pd, name] = L[i].split(','), r = +ra * RAD, d = +dec * RAD, cr = Math.cos(r), sr = Math.sin(r), cd = Math.cos(d), sd = Math.sin(d), u = eqToEcl([cd * cr, cd * sr, sd]), e = [-sr, cr, 0], nn = [-sd * cr, -sd * sr, cd], v = eqToEcl(add(mul(e, +pa * M || 0), mul(nn, +pd * M || 0)));
      a.set([...u, ...v, +mag, +bv || .6], k); k += 8; if (name) names.push({ name: name.trim(), u, v, mag: +mag });
    }
    const s = this.stream([[0, 3], [1, 3], [2, 2]], 8); this.fill(s, a, this.gl.STATIC_DRAW); this.starNames = names; return { ...s, n };
  }
  makeFigures(J) {
    const v = [], names = []; const dir = (ra, dec) => { const r = ra * RAD, d = dec * RAD; return eqToEcl([Math.cos(d) * Math.cos(r), Math.cos(d) * Math.sin(r), Math.sin(d)]); };
    for (const [name, c, lines] of J) { names.push({ name, u: dir(...c) }); for (const l of lines) for (let i = 0; i + 3 < l.length; i += 2) v.push(...dir(l[i], l[i + 1]), ...dir(l[i + 2], l[i + 3])); }
    const s = this.stream([[0, 3]], 3); this.fill(s, new Float32Array(v), this.gl.STATIC_DRAW); return { ...s, n: v.length / 3, names };
  }
  orbitGeom() {
    const gl = this.gl, N = 320, a = []; for (let i = 0; i <= N; i++) { const u = i / N * 2 - 1; a.push(u, -1, u, 1); }
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao); this.G.buffer(new Float32Array(a)); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); let o = 0; for (const [loc, n] of [[1, 3], [2, 3], [3, 3], [4, 2], [5, 4], [6, 1]]) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 64, o * 4); gl.vertexAttribDivisor(loc, 1); o += n; }
    gl.bindVertexArray(null); this.orb = { vao, buf, n: (N + 1) * 2 };
  }
  pathGeom() { this.corner = this.G.buffer(new Float32Array([0, -1, 0, 1, 1, -1, 1, 1])); }
  /** pts: flat array x,y,z,t (km relative to the path's centre). */
  makePath(pts, old) {
    const gl = this.gl, n = pts.length / 4, a = new Float32Array(n * 7); for (let i = 0; i < n; i++) { for (let j = 0; j < 3; j++) { const v = pts[i * 4 + j], h = Math.fround(v); a[i * 7 + j] = h; a[i * 7 + 4 + j] = v - h; } a[i * 7 + 3] = pts[i * 4 + 3]; }
    if (old) { gl.bindBuffer(gl.ARRAY_BUFFER, old.buf); gl.bufferData(gl.ARRAY_BUFFER, a, gl.DYNAMIC_DRAW); old.n = n - 1; return old; }
    const vao = gl.createVertexArray(), buf = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, a, gl.DYNAMIC_DRAW);
    for (const [loc, c, o] of [[0, 4, 0], [1, 3, 16], [2, 4, 28], [3, 3, 44]]) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, c, gl.FLOAT, false, 28, o); gl.vertexAttribDivisor(loc, 1); }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corner); gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null); return { vao, buf, n: n - 1 };
  }
  setBelt(rows) {
    const n = rows.length, a = new Float32Array(n * 12), CL = 'CKIMANOJT', COL = { C: '#c08a5e', K: '#9fd0e6', I: '#c9b79c', M: '#b9ab97', A: '#d29a78', N: '#e08a63', O: '#a3a09a', J: '#a9b48c', T: '#93a4c8' }; let k = 0; const cols = {}; for (const c in COL) cols[c] = hexToLinear(COL[c]).map(x => sqrt(x));
    for (const [, A, e, i, node, peri, M, , km, c] of rows) { a.set([A, e, i * RAD, node * RAD, peri * RAD, M * RAD, 0.01720209895 / (A * sqrt(A)), max(.55, min(3, .62 + .42 * Math.log10(max(1, km || 1)))), ...cols[c], CL.indexOf(c)], k); k += 12; }
    const s = this.stream([[0, 4], [1, 4], [2, 4]], 12); this.fill(s, a, this.gl.STATIC_DRAW); this.belt = { ...s, n };
  }

  /* ---------- ring profiles: float textures with hand-made mip levels ---------- */
  profile(n, a) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); let l = 0; for (;;) { gl.texImage2D(gl.TEXTURE_2D, l++, gl.RGBA16F, n, 1, 0, gl.RGBA, gl.FLOAT, a); if (n === 1) break; const m = n >> 1, b = new Float32Array(m * 4); for (let i = 0; i < m * 4; i++) { const q = (i >> 2) * 8 + (i & 3); b[i] = (a[q] + a[q + 4]) / 2; } n = m; a = b; }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t;
  }
  mainRings(J) {
    const n = J.n, a = new Float32Array(n * 4), c = new Float32Array(n * 4), lin = x => { x /= 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; };
    for (let i = 0; i < n; i++) { a.set([J.trans[i] / 255, lin(J.fwd[i]) * .9, lin(J.unlit[i]) * .55, lin(J.back[i]) * 1.02], i * 4); const q = i >> 3; c.set([lin(J.col[0][q]), lin(J.col[1][q]) * .93, lin(J.col[2][q]) * .76, 1], i * 4); }
    return { r0: J.r0, r1: J.r1, a, c, n };
  }
  faintRings(R) {
    const n = 4096, r0 = R.bands[0][0] * .995, r1 = R.bands.reduce((m, b) => max(m, b[1]), 0) * 1.005, w = (r1 - r0) / n, a = new Float32Array(n * 4), c = new Float32Array(n * 4), col = hexToLinear(R.tint), op = new Float64Array(n), br = new Float64Array(n);
    for (const [p, q, o, b] of R.bands) { const soft = q - p > 1500 ? (q - p) * .12 : 0; for (let i = max(0, Math.floor((p - r0) / w) - 1); i < min(n, Math.ceil((q - r0) / w) + 1); i++) { const x0 = r0 + i * w, cov = max(0, min(q, x0 + w) - max(p, x0)) / w; if (cov <= 0) continue; const x = x0 + w / 2, f = soft ? smooth(p, p + soft, x) * smooth(q, q - soft, x) : 1, k = o * cov * f; op[i] = 1 - (1 - op[i]) * (1 - k); br[i] = max(br[i], b); } }
    for (let i = 0; i < n; i++) { const b = br[i] || .5; a.set([1 - op[i], b * 1.4, b * .8, b], i * 4); c.set([...col, 1], i * 4); } return { r0, r1, a, c, n };
  }
  saveProfile(id, p) { return this.ringTex[id] = { r0: p.r0, r1: p.r1, T: this.profile(p.n, p.a), C: this.profile(p.n, p.c) }; }
  rings(b) { return b.rings ? this.ringTex[b.id] ?? this.saveProfile(b.id, this.faintRings(b.rings)) : null; }

  /** Sunlight left after crossing the air, by height and Sun angle. */
  atmosphere(b) {
    const A = AIR[b.id]; if (!A) return null; if (this.air[b.id]) return this.air[b.id]; const R = b.R, top = A.top / R, W = 128, H = 32, out = new Float32Array(W * H * 4), HR = A.H[0] / R, HM = A.H[1] / R, k = v => v.map(x => x * R), bR = k(A.R), bE = k(A.E), O = k(A.O ?? [0, 0, 0]);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const h = top * (j / (H - 1)) ** 2, r = 1 + h, ch = -sqrt(max(0, 1 - 1 / (r * r))), c = ch + (1 - ch) * (i / (W - 1)) ** 2, L = -r * c + sqrt(max(0, r * r * (c * c - 1) + (1 + top) ** 2)), N = 40; let dr = 0, dm = 0, oz = 0, p = 0;
      for (let s = 1; s <= N; s++) { const x = L * (s / N) ** 1.6, m = (x + p) / 2, dx = x - p; p = x; const y = max(0, sqrt(r * r + m * m + 2 * r * m * c) - 1); dr += Math.exp(-y / HR) * dx; dm += Math.exp(-y / HM) * dx; if (A.O) oz += max(0, 1 - abs(y * R - 25) / 15) * dx; }
      for (let q = 0; q < 3; q++) out[(j * W + i) * 4 + q] = Math.exp(-bR[q] * dr - bE[q] * dm - O[q] * oz); out[(j * W + i) * 4 + 3] = 1;
    }
    return this.air[b.id] = { uTrans: this.G.dataTexture(W, H, out, { float: true }), uAtm: [HR, HM, A.g, A.ms], uBR: bR, uBM: k(A.D), uBE: bE, uTop: top, uAtmGain: A.gain };
  }

  /* ---------- shapes of small bodies ---------- */
  mesh(b) {
    if (this.meshes[b.id]) return this.meshes[b.id]; const real = this.shapes?.[b.shape]; if (!real && !['lobes', 'axes', 'lump'].includes(b.shape) && !this.shapes) return null;
    let V, F, unit = 1; if (real?.k === 'm') { const q = new Int16Array(b64(real.d)), f = new Uint16Array(b64(real.f)); V = []; F = []; for (let i = 0; i < q.length; i += 3) V.push([q[i] / 32767 * real.m, q[i + 1] / 32767 * real.m, q[i + 2] / 32767 * real.m]); for (let i = 0; i < f.length; i += 3) F.push([f[i], f[i + 1], f[i + 2]]); unit = 1 / b.R; }
    else {
      const I = this.ico ??= { 5: icosphere(5) }, G = I[5]; F = G.F; let rad;
      if (real) { const q = new Uint16Array(b64(real.d)); rad = (_, i) => q[i] / 65535 * real.m; unit = 1 / b.R; }
      else {
        const rnd = seedOf(b.id), waves = []; for (let k = 0; k < 14; k++) { const f = 1.2 + k * .55, u = norm([rnd() - .5, rnd() - .5, rnd() - .5]); waves.push([u, f, rnd() * TAU, .10 / (1 + k * .28)]); } const ax = b.shape === 'axes' ? mul(b.rad, 1 / b.R) : [1.16 + rnd() * .3, 1, .82 + rnd() * .12];
        const bump = u => waves.reduce((s, [w, f, p, a]) => s + a * Math.sin(dot(u, w) * f * 2 + p), 1), amp = b.shape === 'lump' ? 1 : .45;
        if (b.shape === 'lobes') rad = u => { let m = 0; for (const [cx, cy, cz, ax, ay, az] of b.lobes) { const C = [cx / ax, cy / ay, cz / az], U = [u[0] / ax, u[1] / ay, u[2] / az], A = dot(U, U), B = dot(U, C), D = B * B - A * (dot(C, C) - 1); if (D >= 0) m = max(m, (B + sqrt(D)) / A); } return m * (1 + (bump(u) - 1) * .3); };
        else rad = u => (1 + (bump(u) - 1) * amp) / Math.hypot(u[0] / ax[0], u[1] / ax[1], u[2] / ax[2]);
        const r = G.V.map(rad), m3 = Math.cbrt(r.reduce((s, x) => s + x ** 3, 0) / r.length); rad = (_, i) => r[i] / m3;
      }
      V = G.V.map((u, i) => mul(u, rad(u, i)));
    }
    const N = V.map(() => [0, 0, 0]); for (const [i, j, k] of F) { const n = cross(sub(V[j], V[i]), sub(V[k], V[i])); for (const q of [i, j, k]) { N[q][0] += n[0]; N[q][1] += n[1]; N[q][2] += n[2]; } }
    if (F.reduce((s, [i, j, k]) => s + dot(cross(V[i], V[j]), V[k]), 0) < 0) for (const n of N) { n[0] *= -1; n[1] *= -1; n[2] *= -1; }
    const d = new Float32Array(V.length * 6); let ext = 0; V.forEach((v, i) => { const n = norm(N[i]); d.set([v[0] * unit, v[1] * unit, v[2] * unit, ...n], i * 6); ext = max(ext, len(v) * unit); });
    const gl = this.gl, s = this.stream([[0, 3], [1, 3]], 6); this.fill(s, d, gl.STATIC_DRAW); gl.bindVertexArray(s.vao); const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(F.flat()), gl.STATIC_DRAW); gl.bindVertexArray(null);
    return this.meshes[b.id] = { ...s, n: F.length * 3, real: !!real, ext, seed: seedOf(b.id)() * 40 };
  }

  /* ---------- view helpers ---------- */
  toView(v) { const [r, u, b] = this.view.R; return [dot(v, r), dot(v, u), dot(v, b)]; }
  bounds(v, r) {
    const w = -v[2], [tx, ty] = this.tan, px = 2.5 / this.W, py = 2.5 / this.H; if (w < -r) return null; if (w <= r * 1.001) return [0, 0, 1, 1];
    const q = w * w - r * r, e = c => { const s = r * sqrt(c * c + q); return [(c * w - s) / q, (c * w + s) / q]; }; let [x0, x1] = e(v[0]), [y0, y1] = e(v[1]); x0 = max(-1, x0 / tx - px); x1 = min(1, x1 / tx + px); y0 = max(-1, y0 / ty - py); y1 = min(1, y1 / ty + py);
    return x0 >= x1 || y0 >= y1 ? null : [(x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2];
  }
  /** Where the body is seen: now, or with light travel time when looking from another world. */
  seen(b) { return this.view.obs ? this.world.apparent(b, this.view.cam) : { rel: sub(this.world.pos(b), this.view.cam), d: this.world.d }; }

  /** Everything that should be drawn this frame, farthest first. */
  collect(set) {
    const W = this.world, v = this.view, f = this.H / 2 / this.tan[1], out = [], dp = new Map(), own = new Set([v.focus, set.selected].filter(Boolean)); if (v.focus?.type === 'moon') own.add(v.focus.parent); const lift = set.trueSize || v.obs ? 0 : this.dpr;
    for (const b of W.list) {
      if (b === v.obs?.body) continue; let a = 1; const mine = own.has(b);
      if (b.type === 'moon' && b.parent === v.obs?.body) { if (b.irregular && !mine && !set.smallMoons) continue; }
      else if (b.type === 'moon') { const D = dp.get(b.parent); if (!D) continue; const sep = b.a / D.dist * f; a = b.irregular ? (set.smallMoons || mine ? smooth(26, 60, sep / this.dpr) : 0) : smooth(7, 15, sep / this.dpr) * smooth(1.05, 1.5, sep / D.pr); if (b.R < 60 && !b.irregular && !mine) a *= smooth(14, 40, sep / this.dpr); if (mine && v.focus === b) a = 1; else if (W.step > 0) a *= smooth(3, 9, b.P / W.step); if (a <= 0) continue; }
      else if (b.type === 'craft') { if (!(set.craft || mine) || !W.exists(b, W.d)) continue; if (!mine && W.segment(b, W.d).c !== 'sun' && !this.near(b)) continue; }
      else if (b.type === 'small' || b.type === 'comet') { if (!mine && (b.belt !== undefined || !(set.small && b.notable))) continue; }
      const s = this.seen(b), vc = this.toView(s.rel), dist = len(s.rel), pt = b.R / dist * f, m = (MIN_PX[b.id] ?? (b.type === 'dwarf' ? 2.8 : b.type === 'moon' ? (b.R > 1000 ? 2.9 : b.R > 150 ? 2.2 : 1.5) : 1.9)) * lift; const scale = m && b.type !== 'craft' ? (1 + (m / pt) ** 4) ** .25 : 1, pr = pt * scale;
      if (!mine && !v.obs && (b.type === 'small' || b.type === 'comet' || b.type === 'craft')) { a *= 1 - smooth(250, 900, dist / v.dist); if (a <= .02) continue; } dp.set(b, { dist, pr }); out.push({ b, rel: s.rel, d: s.d, v: vc, dist, pt, pr, scale, a, mine });
    }
    return out.sort((p, q) => q.dist - p.dist);
  }

  /** A spacecraft circling a planet is only worth marking once that planet's surroundings are in view. */
  near(b) { const s = this.world.segment(b, this.world.d), P = this.world.get(s.c); return len(s.tr.state(this.world.d)[0]) / len(sub(this.world.pos(P), this.view.cam)) * this.H / 2 / this.tan[1] > 14 * this.dpr; }

  /** Bodies whose shadow may touch this one: positions relative to it, shifted back by the light's travel time. */
  occluders(it) {
    const b = it.b, W = this.world, out = []; if (it.scale > 1.03 || b.type === 'star') return out; const same = b.type === 'moon' ? [b.parent, ...(b.parent.moons ?? [])] : b.moons ?? []; if (!same.length) return out;
    const P = W.pos(b), Ds = len(P), S0 = mul(P, -1 / Ds), near = this.view.obs, at = near ? (o => W.relAt(o, it.d)) : (o => W.rel(o)), mine = b.type === 'moon' ? at(b) : [0, 0, 0];
    for (const o of same) {
      if (o === b || o.R < 60 || o.irregular) continue; let r = o === b.parent ? mul(mine, -1) : sub(at(o), mine); const al = dot(r, S0); if (al <= 0) continue; const reach = b.R + o.R + al * (SUN_R + b.R) / Ds; if (al - reach > 0 && len(sub(r, mul(S0, al))) > reach * 1.05 + 2e3) continue;
      r = sub(r, mul(W.vel(o), len(r) / C_KMS)); out.push({ o, r }); if (out.length === 6) break;
    }
    return out;
  }

  bodyUniforms(it, rad, extra = 1) {
    const { b, v: vc, rel } = it, W = this.world, F = this.view.obs ? W.frameAt(b, it.d) : W.frame(b), R = this.view.R, s = it.scale * extra, q = rad.map(r => 1 / (r * s)), M = new Float32Array(9), o = [0, 1, 2].map(i => -dot(F[i], rel) * q[i]);
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) M[j * 3 + i] = dot(F[i], R[j]) * q[i]; const w = -vc[2], k = w > 3 * rad[0] * s ? 1 : 0;
    return { F, uRay: M, uO: o, uC0: dot(o, o) - 1, uPc: k ? [vc[0] / w / this.tan[0], vc[1] / w / this.tan[1], 1] : [0, 0, 0], uW: k ? w : 0, uTan: this.tan, uLog: this.log };
  }

  /* ---------- one frame ---------- */
  draw(view, set, seconds = 0) {
    const gl = this.gl, W = this.world; this.time = seconds; this.view = view; this.home = null; this.tex.frame++; const ty = Math.tan(view.fov / 2); this.tan = [ty * this.W / this.H, ty]; const near = view.obs ? 1e3 : max(.02, view.dist ?? AU), lx = 300 / near; this.log = [lx, 1 / Math.log2(1 + FAR * lx)];
    const [r, u, b] = view.R; this.vm = new Float32Array([r[0], u[0], b[0], r[1], u[1], b[1], r[2], u[2], b[2]]);
    gl.viewport(0, 0, this.W, this.H); gl.clearColor(0.004, 0.004, 0.006, 1); gl.clearDepth(1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.CULL_FACE);
    const items = this.items = this.collect(set), sun = items.find(i => i.b.type === 'star'); this.eclipsed = this.sunHidden(items, sun);
    const full = this.covered(items, set); gl.disable(gl.DEPTH_TEST); gl.depthMask(false); if (!full) { this.drawSky(set, sun); if (sun) this.drawGlare(sun); }
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); const dots = [];
    for (const it of full ? [full] : items) {
      if (it.b.type === 'star') this.drawSun(it, set); else if (it.b.type === 'craft') continue;
      else { it.air = AIR[it.b.id] && !(set.surface && (it.b.id === 'venus' || it.b.id === 'titan')) ? AIR[it.b.id].top / it.b.R : 0; if (it.pr < 1.7 * this.dpr || (it.scale > 4 && it.pr < 4.2 * this.dpr)) dots.push(it); else if (it.b.shape) this.drawMesh(it, set); else this.drawGlobe(it, set); if (it.b.rings && it.pr > 2.5) this.drawRings(it, set); }
    }
    this.drawDots(dots, set); gl.depthMask(false);
    if (!full) { if (set.grid || set.zone) this.drawPlane(set); if (set.belt && this.belt && !view.obs) this.drawBelt(set); if (!(this.home?.flat > .6)) this.drawOrbits(items, set); this.drawTails(items, set); }
    const m = this.home; if (m && !(m.it.b === set.cut?.b)) { this.atlas.draw(m.S, this.W, this.H, this.dpr, m.per, set, m.ink * .94, this.street); this.street?.solid(set, this.ground.tex, m.range); gl.enable(gl.DEPTH_TEST); } gl.depthMask(true); return items;
  }

  /** Share of the Sun's disc covered by a body in front of it. */
  sunHidden(items, sun) { if (!sun) return 0; let h = 0; const as = SUN_R / sun.dist, us = mul(sun.rel, 1 / sun.dist); for (const it of items) { if (it.b === sun.b || it.dist > sun.dist) continue; const ab = it.pr / it.pt * it.b.R / it.dist, sep = len(cross(us, mul(it.rel, 1 / it.dist))); if (dot(us, it.rel) <= 0 || sep >= as + ab) continue; if (sep <= ab - as) return 1; const a = as, b = ab, s = sep; if (s <= a - b) { h = max(h, b * b / (a * a)); continue; } const x = (s * s + a * a - b * b) / (2 * s), y = sqrt(max(0, a * a - x * x)); h = max(h, (a * a * Math.acos(max(-1, min(1, x / a))) + b * b * Math.acos(max(-1, min(1, (s - x) / b))) - s * y) / (PI * a * a)); } return h; }

  quad(pr, box) { const gl = this.gl; pr.u.uBox(box); gl.bindVertexArray(this.G.quad); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }

  drawSky(set, sun) {
    const G = this.G, gl = this.gl, [r, u, b] = this.view.R; const day = this.world.d / 365.25;
    const wide = smooth(4 * RAD, 22 * RAD, this.view.fov); if (set.sky && wide > .01) { const e = [r, u, b].map(eclToEq), p = G.use(G.program('sky', S.boxVS, S.skyFS)); p.set({ uTan: this.tan, uPc: [0, 0, 0], uSkyM: new Float32Array([...e[0], ...e[1], ...e[2]]), uMap: this.tex.get('sky', this.W / (this.view.fov * this.W / this.H) * 2, { fallback: this.tex.black }), uGain: (set.skyGain ?? .085) * wide, uLog: this.log }); this.quad(p, [0, 0, 1, 1]); }
    gl.blendFunc(gl.ONE, gl.ONE); if (set.figures && this.figures) { const p = G.use(G.program('fig', S.figVS, S.figFS)); p.set({ uView: this.vm, uTan: this.tan, uCol: [.36, .43, .52, .55], uLog: this.log }); gl.bindVertexArray(this.figures.vao); gl.drawArrays(gl.LINES, 0, this.figures.n); }
    if (set.stars !== false) { const p = G.use(G.program('star', S.starVS, S.starFS)); p.set({ uView: this.vm, uTan: this.tan, uYears: day, uDpr: this.dpr, uGain: 1, uZoom: max(0, min(2.5, Math.log2(.75 / this.view.fov) * .55)), uLog: this.log }); gl.bindVertexArray(this.stars.vao); gl.drawArrays(gl.POINTS, 0, this.stars.n); }
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  drawGlare(it) {
    const w = -it.v[2], vis = 1 - this.eclipsed; if (w <= 0 || vis <= .001) return; const c = [it.v[0] / w / this.tan[0], it.v[1] / w / this.tan[1]], R = it.pr / (this.H / 2); if (abs(c[0]) > 3 || abs(c[1]) > 3) return; const p = this.G.use(this.G.program('glare', S.boxVS, S.glareFS)), k = smooth(3, 14, it.pr / this.dpr);
    p.set({ uTan: this.tan, uPc: [0, 0, 0], uC: c, uR: R, uAmt: vis ** .35 * (.55 + .45 * k) * (R > .25 ? .25 / R : 1), uAsp: this.W / this.H, uCol: [1, .90, .74], uLog: this.log }); this.gl.blendFunc(this.gl.ONE, this.gl.ONE); this.quad(p, [0, 0, 1, 1]); this.gl.blendFunc(this.gl.ONE, this.gl.ONE_MINUS_SRC_ALPHA);
  }
  cutFor(it, set, F) { const c = set.cut; if (!c || c.b !== it.b || !it.b.layers) return null; const L = it.b.layers, q = v => norm(F.map(a => dot(a, v))), lay = new Float32Array(32); L.forEach(([r, h], i) => lay.set([...hexToLinear(h), r], i * 4)); return { uCutA: q(c.A), uCutB: q(c.B), uNLay: L.length, uLay: lay }; }

  drawSun(it, set) {
    const u = this.bodyUniforms(it, it.b.rad), cut = this.cutFor(it, set, u.F), p = this.G.use(this.G.program(cut ? 'sunC' : 'sun', S.boxVS, S.sunFS(cut ? '#define CUT\n' : ''))), box = this.bounds(it.v, it.b.R * it.scale * 7); if (!box) return;
    p.set({ ...u, ...cut, uTime: this.time, uExp: 1.45 - .55 * smooth(12, 130, it.pr / this.dpr), uGlow: .34 - .14 * smooth(30, 160, it.pr / this.dpr) + 1.1 * this.eclipsed ** 6, uSpots: this.spots() }); this.quad(p, box);
  }
  /** A handful of sunspots, more of them near the maximum of the 11-year cycle (illustrative positions). */
  spots() {
    const d = this.world.d, out = new Float32Array(40), y = 2000 + d / 365.25, act = max(0, .5 - .5 * Math.cos(TAU * (y - 2019.96) / 11.0)); for (let i = 0; i < 10; i++) { const life = 40 + i * 7, n = Math.floor((d + i * 13.7) / life), t = ((d + i * 13.7) / life) % 1, R = seedOf(`${i}:${n}`), on = R() < act * .95 + .04; if (!on) continue; const lat = (R() < .5 ? -1 : 1) * (8 + 22 * R() * (1.2 - act * .6)) * RAD, lon = R() * TAU; out.set([Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat), (.018 + .045 * R() ** 2) * Math.sin(PI * ((t + 1) % 1))], i * 4); } return out;
  }

  /** The Earth, if it fills the whole view: then nothing else needs drawing. */
  covered(items, set) {
    const it = items.find(i => i.b.id === 'earth'); if (!it || this.view.obs || set.cut || it.dist > 9000) return null; const S = this.sight(it.rel, this.world.frame(it.b)), [r, u, b] = S.M, D2 = S.D ** 2 - 6350 ** 2;
    for (const x of [-1, 1]) for (const y of [-1, 1]) { const d = norm([0, 1, 2].map(i => r[i] * x * S.tan[0] + u[i] * y * S.tan[1] - b[i])), k = dot(d, S.cam); if (k >= 0 || k * k <= D2) return null; } return it;
  }
  /** What the camera sees of the Earth, in the Earth's own axes. */
  sight(rel, F, R = this.view.R) { return new Sight(F.map(a => -dot(a, rel)), R.map(r => F.map(a => dot(a, r))), this.tan, this.H); }
  drawGlobe(it, set) {
    const b = it.b, T = this.tex, u = this.bodyUniforms(it, b.rad), cut = this.cutFor(it, set, u.F), gas = ['jupiter', 'saturn', 'uranus', 'neptune'].includes(b.id), under = set.surface && (b.id === 'venus' || b.id === 'titan'), air = it.air ? this.atmosphere(b) : null, ring = b.id === 'saturn' ? this.rings(b) : null, home = b.id === 'earth' && !cut && !this.view.obs ? this.closeUp(it, u.F, set) : null, box = this.bounds(it.v, max(...b.rad) * it.scale * (1 + (it.air || .002))); if (!box) return;
    const defs = (air ? '#define ATMO\n' + (AIR[b.id].haze ? '#define HAZE\n' : '') : '') + (b.id === 'earth' ? '#define EARTH\n' : '') + (home ? '#define TILED\n' : '') + (home?.flat >= 1 && home.mix >= 1 ? '#define PLAIN\n' : '') + (gas ? '#define GAS\n' : '') + (ring ? '#define RINGED\n' : '') + (cut ? '#define CUT\n' : ''), p = this.G.use(this.G.program('g' + defs, S.boxVS, S.globeFS(defs)));
    const wide = home?.flat > .5 ? min(1300, it.pr * 2) : it.pr * 2, F = u.F, body = v => F.map(a => dot(a, v)), P = this.view.obs ? this.world.posAt(b, it.d) : this.world.pos(b), R0 = b.rad[0]; let map = T.solidWhite ??= T.solid(255, 255, 255), tint = b.tint, nrm = T.flat, bump = 0, lunar = 1, name = b.tex;
    if (b.id === 'earth') name = `earth${String(calendarFromJd(jdUTFromD(it.d)).m).padStart(2, '0')}`; if (b.id === 'venus') name = under ? 'venusr' : 'venus'; if (b.id === 'titan') name = under ? 'titanr' : null;
    if (name) { map = T.get(name, wide, { fallback: this.lastEarth && b.id === 'earth' ? this.lastEarth : undefined }); if (b.id === 'earth') this.lastEarth = map; tint = [1, 1, 1]; } else if (b.id === 'titan') tint = [.30, .20, .09];
    if (['moon', 'mars', 'mercury', 'earth'].includes(b.id) && wide > 90) { nrm = T.get(`${b.id}-n`, wide, { linear: true, fallback: T.flat }); bump = nrm === T.flat ? 0 : b.id === 'earth' ? .8 : 1; } if (b.id === 'earth' || b.id === 'venus' || b.id === 'titan') lunar = 0; if (b.id === 'mars') lunar = .5;
    const occ = this.occluders(it), O = new Float32Array(24), OT = new Float32Array(24); occ.forEach(({ o, r }, i) => { O.set([...body(r).map(x => x / R0), o.R / R0], i * 4); OT.set(o.id === 'earth' ? [.20, .038, .012, 0] : AIR[o.id] ? [.03, .02, .012, 0] : [0, 0, 0, 0], i * 4); });
    let shine = [0, 0, 1, 0], sc = [1, 1, 1]; if (b.type === 'moon' && !b.irregular && b.parent.type !== 'small') { const r = mul(this.world.rel(b), -1), D = len(r), pd = mul(r, 1 / D), full = .5 + .5 * dot(pd, norm(P)); shine = [...body(pd), min(.05, .9 * (b.parent.R / D) ** 1.2) * full]; sc = b.parent.id === 'earth' ? [.75, .88, 1] : hexToLinear(b.parent.color).map(sqrt); }
    p.set({ ...u, ...cut, uRad: b.rad.map(r => r / R0), uGraphic: b.id === 'earth' || b.id === 'mars' ? 1 : 0, uMap: map, uNrm: nrm, uBump: bump, uGain: 1, uFill: set.fill ? .30 : .006 + .34 * smooth(1.6, 8, it.scale), uLunar: lunar, uTint: tint, uSoft: .06, uShine: shine, uShineC: sc, uFade: it.a, uSunP: this.noon(body(mul(P, -1 / R0)), home), uSunR: SUN_R / R0, uNOcc: home?.flat ? 0 : occ.length, uOcc: O, uOccTint: OT, ...air });
    if (b.id === 'earth') p.set({ uClouds: T.get('clouds', wide, { linear: true, fallback: T.black }), uLights: T.get('lights', wide, { linear: true, fallback: T.black }), uWater: T.get('water', wide, { linear: true, fallback: T.black }), uCloudOn: set.clouds === false ? 0 : home?.clouds ?? 1, uAlb: home?.tex, uMixA: home?.mix, uFlat: home?.flat });
    if (ring) p.set({ uRing: ring.T, uRingR: [ring.r0 / R0, ring.r1 / R0] }); this.quad(p, box);
  }
  /** Close to the Earth: paints the pictures of the ground in view, ready to be lit, and asks for the map that goes with them. */
  closeUp(it, F, set) {
    const S = this.sight(it.rel, F); if (S.alt > 14000) return null; const [mix, flat, clouds] = Ground.blend(S.alt), per = S.per * this.dpr; this.home = { S, F, it, mix, flat, per, range: this.view.dist - groundR(S.dir[2]), ink: 1 - smooth(9000, 14000, S.alt) }; this.atlas.look(S, per, set); this.street?.look(S, per, this.dpr, set); if (mix <= 0) return null;
    const tex = this.ground.paint(S, this.W, this.H, this.dpr, this.next, this.street); this.gl.viewport(0, 0, this.W, this.H); this.gl.enable(this.gl.DEPTH_TEST); return { tex, mix, flat, clouds };
  }
  /** Near the ground the map is lit as at noon, whatever the hour: the Sun is moved overhead. */
  noon(s, home) { if (!home?.flat) return s; const u = this.home.S.dir, d = len(s), f = home.flat; return mul(norm(add(mul(s, (1 - f) / d), mul(u, f))), d); }
  drawRings(it, set) {
    const b = it.b, R = this.rings(b), R0 = b.rad[0], box = this.bounds(it.v, R.r1 * it.scale); if (!box) return; const u = this.bodyUniforms(it, [R0, R0, R0]), body = v => u.F.map(a => dot(a, v)), P = this.view.obs ? this.world.posAt(b, it.d) : this.world.pos(b), p = this.G.use(this.G.program('ring', S.boxVS, S.ringFS)), sh = new Float32Array(16); let n = 0;
    if (b.id === 'saturn' && it.scale < 1.03) { const s = norm(mul(P, -1)); for (const m of b.moons) { if (m.R < 150 || m.irregular || n > 3) continue; const r = body(this.world.rel(m)), S = body(s); if (abs(S[2]) < 1e-5) continue; const t = r[2] / S[2]; if (t < 0) continue; const x = Math.hypot(r[0] - S[0] * t, r[1] - S[1] * t); if (x > R.r0 * .95 && x < R.r1 * 1.05) sh.set([...r.map(q => q / R0), m.R / R0], n++ * 4); } }
    p.set({ ...u, uRad: b.rad.map(r => r / R0), uSunP: body(mul(P, -1 / R0)), uSunR: SUN_R / R0, uRingR: [R.r0 / R0, R.r1 / R0], uRing: R.T, uRingC: R.C, uGain: 1 + 2.4 * smooth(.86, .985, dot(norm(it.rel), norm(mul(P, -1)))), uFade: it.a * smooth(2.5, 5, it.pr), uFill: set.fill ? 1 : 0, uShade: sh, uNShade: n }); this.quad(p, box);
  }
  drawMesh(it, set) {
    const b = it.b, m = this.mesh(b), gl = this.gl, W = this.world; if (!m) return this.drawDots([it], set); const F = this.view.obs ? W.frameAt(b, it.d) : W.frame(b), R = this.view.R, M = new Float32Array(9), p = this.G.use(this.G.program('mesh', S.meshVS, S.meshFS)); for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) M[j * 3 + i] = dot(F[j], R[i]); if (!this.bounds(it.v, b.R * it.scale * m.ext)) return;
    const body = v => F.map(a => dot(a, v)), P = W.pos(b), occ = this.occluders(it), O = new Float32Array(24); occ.forEach(({ o, r }, i) => O.set([...body(r).map(x => x / b.R), o.R / b.R], i * 4)); const map = b.tex ? this.tex.get(b.tex, it.pr * 2) : this.tex.grey;
    p.set({ uToView: M, uRel: it.v, uScale: b.R * it.scale, uTan: this.tan, uLog: this.log, uMap: map, uHasMap: b.tex && map !== this.tex.grey ? 1 : 0, uGain: 1, uFill: set.fill ? .3 : .006 + .34 * smooth(1.6, 8, it.scale), uSeed: m.seed, uRough: b.tex ? .25 : m.real ? .45 : .8, uFade: it.a, uTint: b.tex && map !== this.tex.grey ? [1, 1, 1] : b.tint, uSunP: body(mul(P, -1 / b.R)), uSunR: SUN_R / b.R, uNOcc: occ.length, uOcc: O, uOccTint: new Float32Array(24) }); gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0);
  }
  drawDots(L, set) {
    if (!L.length) return; const gl = this.gl, a = new Float32Array(L.length * 11), p = this.G.use(this.G.program('dot', S.dotVS, S.dotFS)); L.forEach((it, i) => { const s = norm(mul(this.world.pos(it.b), -1)), z = smooth(1.3, 5, it.scale) * .62, l = norm(add(mul(this.toView(s), 1 - z), mul(it.v, -z / it.dist))), q = this.view.obs ? (it.b.R > 1000 ? 1.25 : .8) : .95; let br = it.b.tint, k = it.pr / this.dpr; const r = max(k, q), dim = this.view.obs || set.trueSize ? max(.35, min(1, .5 + .5 * k)) : 1; a.set([...it.rel, ...br.map(x => min(1, sqrt(x) * 1.05)), it.a * dim, ...l, r], i * 11); });
    p.set({ uView: this.vm, uTan: this.tan, uDpr: this.dpr, uLog: this.log }); this.fill(this.dotBuf, a); gl.bindVertexArray(this.dotBuf.vao); gl.drawArrays(gl.POINTS, 0, L.length);
  }
  drawPlane(set) {
    const p = this.G.use(this.G.program('plane', S.boxVS, S.planeFS)), R = this.view.R, M = new Float32Array(9), k = 1 / AU; for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) M[j * 3 + i] = R[j][i] * k; p.set({ uTan: this.tan, uPc: [0, 0, 0], uRay: M, uO: mul(this.view.cam, k), uZone: [.95, 1.67], uGrid: set.grid ? 1 : 0, uHab: set.zone ? 1 : 0, uLog: this.log }); this.quad(p, [0, 0, 1, 1]);
  }
  drawBelt(set) {
    const near = smooth(6e6, 1.2e8, this.view.dist); if (near < .01) return; const gl = this.gl, p = this.G.use(this.G.program('belt', S.beltVS, S.beltFS)), skip = set.selected?.belt ?? this.view.focus?.belt ?? -1; p.set({ uT: this.world.d - 9655.5, uCam: mul(this.view.cam, 1 / AU), uView: this.vm, uTan: this.tan, uDpr: this.dpr, uAlpha: .8 * near * (1 - .45 * smooth(8e8, 4e9, this.view.dist)), uSize: 1.25, uMask: set.mask ?? new Float32Array(10).fill(1), uSkip: skip, uLog: this.log }); gl.bindVertexArray(this.belt.vao); gl.drawArrays(gl.POINTS, 0, this.belt.n);
  }

  drawOrbits(items, set) {
    const W = this.world, v = this.view, gl = this.gl, L = [], f = this.H / 2 / this.tan[1], P = []; if (v.obs) return; const host = v.focus?.type === 'moon' ? v.focus.parent : v.focus, fi = items.find(i => i.b === v.focus), calm = fi && v.focus.type !== 'star' ? 1 - .8 * smooth(.08, .30, fi.pr / this.H) : 1;
    for (const it of items) {
      const b = it.b, on = it.mine && (set.selected ?? v.focus) === b; if (b.type === 'star' || b.type === 'craft') { if (b.type === 'craft') P.push([it, on]); continue; }
      if (!on && (b.type === 'moon' ? !set.moonOrbits : !set.orbits)) continue; if (!on && !b.notable && b.type === 'small') continue; const small = b.type === 'small' || b.type === 'comet'; if (small && !on && !set.smallOrbits) continue;
      const o = W.orbit(b), size = (o.e < 1 ? o.a : 5 * o.q), D = b.type === 'moon' ? len(sub(it.rel, W.rel(b))) : len(sub(v.cam, o.centre ?? [0, 0, 0])), px = size / max(D, size * .02) * f / this.dpr; let al = on ? .95 - .45 * smooth(2500, 12000, px) : b.type === 'planet' ? .62 : b.type === 'dwarf' ? .30 : b.type === 'moon' ? (b.R > 150 ? .5 : b.irregular ? .16 : .3) : .22; al *= smooth(8, 30, px) * it.a; if (!on) { al *= 1 - .75 * smooth(60, 600, it.pr / this.dpr); if (b.type !== 'moon' || b.parent !== host) al *= calm; } if (al < .01) continue;
      const c = hexToLinear(b.color).map(x => sqrt(x) * .92 + .04); if (o.e > .72) { P.push([it, on, o, al, c]); continue; }
      const E = 2 * Math.atan(sqrt((1 - o.e) / (1 + o.e)) * Math.tan(o.nu / 2)), A = mul(o.P, o.a), B = mul(o.Q, o.a * sqrt(1 - o.e * o.e)); let at = it.rel; if (b.id === 'earth') at = sub(W.P.emb, v.cam); else if (b.id === 'pluto') at = sub(W.P.plutoBary, v.cam); L.push(...at, ...A, ...B, E, (on ? 1.4 : 1) * this.dpr, ...c, al, it.pr > 26 * this.dpr ? b.R * it.scale : 0);
    }
    if (L.length) { const p = this.G.use(this.G.program('orbit', S.orbitVS, S.lineFS)); p.set({ uView: this.vm, uTan: this.tan, uHalf: [this.W / 2, this.H / 2], uLog: this.log }); gl.bindBuffer(gl.ARRAY_BUFFER, this.orb.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(L), gl.STREAM_DRAW); gl.bindVertexArray(this.orb.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, this.orb.n, L.length / 16); }
    for (const [it, on, o, al, c] of P) o ? this.drawLong(it, o, al, c, on) : this.drawFlight(it, on, set);
  }
  /** Stretched and open orbits: points spread evenly along the curve, densest near the body and the Sun. */
  drawLong(it, o, al, c, on) {
    const b = it.b, e = o.e, p = o.q * (1 + e), k = ((1 - e) / (1 + e)), n = 360, pts = [], hyper = e >= 1, lim = hyper ? Math.acos(-1 / e) * .985 : PI, q = hyper ? 1 : abs(k) ** .25, s0 = 2 * Math.atan(q * Math.tan(o.nu / 2)), here = o.r, S = hyper ? lim : PI;
    for (let i = 0; i <= n; i++) { const u = i / n * 2 - 1, w = Math.sign(u) * (.10 * abs(u) + .90 * abs(u) ** 3); let s = hyper ? (u < 0 ? s0 + (s0 + S) * w : s0 + (S - s0) * w) : s0 + PI * w; const nu = 2 * Math.atan2(Math.sin(s / 2), q * Math.cos(s / 2)), r = p / (1 + e * Math.cos(nu)), x = add(mul(o.P, r * Math.cos(nu)), mul(o.Q, r * Math.sin(nu))); if (hyper && r > 120 * AU) continue; pts.push(x[0] - here[0], x[1] - here[1], x[2] - here[2], u); }
    const g = this.paths.get(b.id), path = this.makePath(pts, g); if (!g) this.paths.set(b.id, path); this.strokePath(path, mul(it.rel, -1), c, al, on ? 1.5 : 1, [0, .45, .7, 0]);
  }
  strokePath(path, cam, col, al, wid, cut) { const gl = this.gl, hi = cam.map(Math.fround), p = this.G.use(this.G.program('path', S.pathVS, S.lineFS)); p.set({ uCHi: hi, uCLo: cam.map((x, i) => x - hi[i]), uView: this.vm, uTan: this.tan, uHalf: [this.W / 2, this.H / 2], uCol: [...col, al], uWid: wid * this.dpr, uCut: cut, uLog: this.log }); gl.bindVertexArray(path.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, path.n); }
  /** A spacecraft's whole flight, flown part bright and the rest faint. The trip around the Sun is one line; near a planet a second, finer line is drawn around that planet. */
  drawFlight(it, on, set) {
    const b = it.b, W = this.world; if (!on && !set.craftPaths) return; const alpha = on ? .95 : .34, wid = on ? 1.4 : 1, col = [.80, .85, .88], f = this.H / 2 / this.tan[1] / this.dpr; let near = 0;
    b.segs.forEach((s, i) => {
      if (s.c === 'sun') return; const P = W.get(s.c), D = len(sub(this.view.cam, W.pos(P))), reach = s.reach ??= this.reach(s), px = reach / D * f, k = smooth(30, 90, px); near = max(near, k * (W.d >= s.a && W.d <= s.b ? 1 : .0)); if (k < .01) return;
      const key = `${b.id}:${i}`, long = s.b - s.a > 90, T = long ? this.lap(s, W.d) : 0, now = max(s.a, min(s.b, W.d)); let g = this.paths.get(key);
      if (!g || long && (now - 5 * T < g.lo && g.lo > s.a || now + 4 * T > g.hi && g.hi < s.b || T > g.T * 2.5 || T < g.T * .4)) { const lo = long ? now - 9 * T : s.a, hi = long ? now + 8 * T : s.b; g = this.makePath(this.sample(s, lo, hi, T), g); g.lo = lo; g.hi = hi; g.T = T; this.paths.set(key, g); }
      this.strokePath(g, sub(this.view.cam, W.pos(P)), col, alpha * k, long ? 1.2 : wid, long ? [W.d - 9000, .4, T * 1.6, T * .9] : [W.d - 9000, .32, 0, 0]);
    });
    const key = `${b.id}:sun`; let g = this.paths.get(key); if (!g) {
      const pts = []; for (const s of b.segs) { if (s.c === 'sun') { for (const x of this.sample(s)) pts.push(x); continue; } const P = W.get(s.c), root = P.type === 'moon' ? P.parent : P, T = s.tr.T, lo = max(s.a, T[0]), hi = min(s.b, T[T.length - 1]), n = max(6, Math.ceil((hi - lo) / (s.c === 'earth' ? 2 : 4))); for (let k = 0; k <= n; k++) { const t = lo + (hi - lo) * k / n; let c = W.eph._planets(t)[root.id]; if (n < 60) c = add(W.posAt(P, t), s.tr.state(t)[0]); pts.push(c[0], c[1], c[2], t - 9000); } }
      this.paths.set(key, g = this.makePath(pts));
    }
    // with many laps behind it, only the latest stays bright
    let fade = 0; if (W.exists(b, W.d)) { const r = W.pos(b), v = W.vel(b), a = 1 / (2 / len(r) - dot(v, v) / SUN_GM), T = a > 0 ? TAU * sqrt(a ** 3 / SUN_GM) : 1e9; if (W.d - b.t0 > 2.2 * T) fade = T * .55; }
    this.strokePath(g, this.view.cam, col, alpha * (1 - .8 * near), wid, [W.d - 9000, .26, fade, 0]);
  }
  /** Days one circuit takes at this point of a long stay, so that only the loops around the present are drawn. */
  lap(s, d) { const [r, v] = s.tr.state(max(s.a, min(s.b, d))), a = 1 / (2 / len(r) - dot(v, v) / s.tr.mu); return a > 0 ? max(.02, min(60, TAU * sqrt(a ** 3 / s.tr.mu))) : 30; }
  reach(s) { let m = 0; const T = s.tr.T, lo = max(s.a, T[0]), hi = min(s.b, T[T.length - 1]); for (let k = 0; k <= 60; k++) m = max(m, len(s.tr.state(lo + (hi - lo) * k / 60)[0])); return m; }
  sample(s, from = s.a, to = s.b, lap = 0) {
    const T = s.tr.T, pts = [], lo = max(from, T[0]), hi = max(lo + 1e-3, min(to, T[T.length - 1])), span = hi - lo, cap = s.c === 'sun' ? 6 : lap ? lap / 50 : span / 300; let t = lo; const put = t => { const r = s.tr.state(t)[0]; pts.push(r[0], r[1], r[2], t - 9000); }; put(t);
    while (t < hi && pts.length < 160000) { const [r, v] = s.tr.state(t), w = len(cross(r, v)) / dot(r, r); t = min(hi, t + max(1e-4, min(cap, .045 / max(w, 1e-9)))); put(t); } return pts;
  }

  /* ---------- comets ---------- */
  drawTails(items, set) {
    if (set.tails === false) return; const gl = this.gl, W = this.world; for (const it of items) {
      const b = it.b; if (!b.comet) continue; const P = W.pos(b), r = len(P) / AU; if (r > 6) continue; const act = min(1.6, (b.R > 8 ? 2.2 : b.R > 1 ? 1.2 : .8) * (1.35 / max(.25, r)) ** 2 * .5); if (act < .02) continue;
      const v = W.vel(b), away = norm(P); let t = b.tail; if (!t || abs(W.d - t.d) > t.keep) t = b.tail = this.dust(b, P, r, act); this.strip(t.sheet, it.rel, [1, .90, .72]);
      // gas tail: straight away from the Sun, tilted a little by the comet's own motion through a 400 km/s solar wind
      const dir = norm(sub(mul(away, 400), v)), L = min(1.1, .35 * act + .12) * AU * min(1, r + .2), side = norm(cross(dir, it.rel)), ion = [], n = 22; for (let j = 0; j < n; j++) { const f = x => { const q = mul(dir, L * x), w = L * (.004 + .035 * x); return [add(q, mul(side, -w)), q, add(q, mul(side, w)), act * .36 * (1 - x) ** 1.4 * smooth(0, .03, x + .012)]; }, a = f((j / n) ** 1.3), c = f(((j + 1) / n) ** 1.3), t = (g, k) => ion.push(g[0], g[1], g[2], k); t(a[0], 0); t(a[1], a[3]); t(c[0], 0); t(c[0], 0); t(a[1], a[3]); t(c[1], c[3]); t(a[1], a[3]); t(a[2], 0); t(c[1], c[3]); t(c[1], c[3]); t(a[2], 0); t(c[2], 0); } this.strip(ion, it.rel, [.42, .68, 1]);
      const w = -it.v[2]; if (w > 0) { const R = max(5 * this.dpr, 9e4 * act / it.dist * this.H / 2 / this.tan[1]) / (this.H / 2), c = [it.v[0] / w / this.tan[0], it.v[1] / w / this.tan[1]], p = this.G.use(this.G.program('coma', S.boxVS, S.comaFS)); gl.blendFunc(gl.ONE, gl.ONE); p.set({ uTan: this.tan, uPc: [0, 0, 0], uC: c, uR: R, uAsp: this.W / this.H, uCol: mul([.62, .86, .74], min(1, act) * min(1, .5 / R) ** 1.5), uLog: this.log }); this.quad(p, [c[0], c[1], R / (this.W / this.H), R]); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
    }
  }
  /** A sheet of dust grains let go over the past weeks, each pushed outwards by sunlight according to its size. It changes slowly, so it is kept for a few frames. */
  dust(b, P, r, act) {
    const W = this.world, age = min(80, 24 * r ** 1.35 + 8), nb = 13, nt = 26, d = W.d, mu = SUN_GM, grid = [];
    for (let j = 0; j < nt; j++) { const t = age * ((j + .02) / (nt - 1)) ** 1.7, [r0, v0] = b.track ? b.track.state(d - t) : [W.posAt(b, d - t), mul(sub(W.posAt(b, d - t + .01), W.posAt(b, d - t - .01)), 50)]; const row = []; for (let i = 0; i < nb; i++) { const be = .03 + .94 * (i / (nb - 1)) ** 1.3, q = kepler(r0, v0, max(1e-6, t), mu * (1 - be))[0]; row.push(sub(q, P)); } grid.push(row); }
    const out = [], put = (g, a) => out.push(g[0], g[1], g[2], a), tone = (i, j) => { const x = j / (nt - 1), y = i / (nb - 1); return act * 2.1 * exp(-x * 1.9) * (1 - x) * smooth(0, .10, x + .03) * smooth(0, .3, y) * smooth(1, .45, y); };
    for (let j = 0; j < nt - 1; j++) for (let i = 0; i < nb - 1; i++) { const A = grid[j][i], B = grid[j][i + 1], C = grid[j + 1][i], D = grid[j + 1][i + 1], a = tone(i, j), e = tone(i + 1, j), c = tone(i, j + 1), f = tone(i + 1, j + 1); put(A, a); put(B, e); put(C, c); put(C, c); put(B, e); put(D, f); }
    return { d, keep: age * .004, sheet: new Float32Array(out) };
  }
  strip(a, rel, col) { const gl = this.gl, s = this.tail ??= this.stream([[0, 4]], 4), p = this.G.use(this.G.program('tail', S.tailVS, S.tailFS)); this.fill(s, a instanceof Float32Array ? a : new Float32Array(a)); p.set({ uRel: rel, uView: this.vm, uTan: this.tan, uCol: col, uLog: this.log }); gl.blendFunc(gl.ONE, gl.ONE); gl.bindVertexArray(s.vao); gl.drawArrays(gl.TRIANGLES, 0, a.length / 4); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
}
