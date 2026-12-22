// Borders, roads and names for the close-up map of the Earth, fetched region by region.
import { load } from './gl.js';
import { ecef, hull } from './ground.js';

const { min, max, abs, PI, log2, atan, sinh, ceil, floor, hypot } = Math;
const V = new Uint8Array(128); { let n = 0; for (let c = 32; c < 127; c++) if (c !== 34 && c !== 92) V[c] = n++; }
const far = (s, j) => { let v = 0; for (let k = 0; k < 4; k++) v = v * 90 + V[s.charCodeAt(j + k)]; return v % 2 ? -(v + 1) / 2 : v / 2; };
/** Reads packed lines: two characters for a step, a longer form for a big step, and a mark where the pen lifts. */
const unpack = (s, put) => { let x = 0, y = 0, i = 0, first = true; while (i < s.length) { const c = V[s.charCodeAt(i)]; if (c === 91) { x = y = 0; first = true; i++; continue; } if (c === 90) { x += far(s, i + 1); y += far(s, i + 5); i += 9; } else { x += c - 44; y += V[s.charCodeAt(i + 1)] - 44; i += 2; } put(x, y, first); first = false; } };

/** Kinds of line in the order they are stored: first letter, zoom from which it shows, widths at zoom 4, 8, 12 and 16, colour, strength. */
const KINDS = [
  ['B', -9, [1.2, 1.9, 2.5, 3], '#ffe08a', 1], ['D', -9, [1, 1.6, 2.1, 2.6], '#ffe08a', 1], ['S', 3.7, [.8, 1.2, 1.6, 2], '#fffaf0', .62],
  ['m', 5, [.7, 1.6, 3.2, 6], '#ffb74a', 1], ['t', 6.95, [.5, 1.2, 2.5, 5], '#ffd683', .95], ['p', 8.4, [.4, 1, 2, 4.4], '#ffedc2', .92], ['s', 10.1, [.3, .7, 1.5, 3.6], '#ffffff', .8], ['k', 11, [.3, .5, 1.5, 3.4], '#ffcf80', .9], ['r', 11.7, [.3, .5, 1.1, 3], '#ffffff', .62], ['u', 13.2, [.3, .4, .9, 2.6], '#ffffff', .55]];
const ORDER = Object.fromEntries(KINDS.map((k, i) => [k[0], i]));
/** From which zoom each set of files is used. A lighter copy of the map has the sharp lines (l3) around cities only, and sets l5 (primary roads) and l6 (coarser borders and roads) for the land between. */
const FROM = { l0: -9, l1: 5.2, l2: 6.6, l3: 9, l4: 11.6, l5: 8.2, l6: 9, n0: -9, n1: 5.4, n2: 10 }, MAIN = ['l0', 'l1', 'l2', 'l3'], EXTRA = ['l4', 'l5'];
/** Each file is cut into this many squares a side, so that only the parts in view are drawn. */
const CUT = 4;

const VS = `#version 300 es
precision highp float; precision highp int; layout(location=0) in vec4 a; layout(location=1) in vec4 b; uniform mat3 uM; uniform vec3 uC,uE; uniform vec2 uTan,uHalf,uRange; uniform float uPer,uDpr,uEnd; uniform vec4 uW[10]; uniform float uK[10];
out vec2 vP; flat out vec3 vL; flat out int vK; out float vA;
void main(){
  int k=int(a.w+.5)-1; gl_Position=vec4(2.,2.,2.,1.); vP=vec2(0.); vL=vec3(0.); vK=0; vA=0.; if(k<0) return;
  vec3 p=uM*a.xyz+uC, q=uM*b.xyz+uC; const float N=-.002; if(p.z>N&&q.z>N) return; if(p.z>N) p=mix(q,p,(N-q.z)/(p.z-q.z)); if(q.z>N) q=mix(p,q,(N-p.z)/(q.z-p.z));
  vec3 m=(p+q)*.5; float d=length(m), z=log2(78.2715/(d*uPer)); if(z<uRange.x||z>=uRange.y) return; vA=smoothstep(uK[k]-.35,uK[k]+.25,z)*smoothstep(.0,.05,dot(normalize(m-uE),-m/d))*(k>2?1.-smoothstep(uEnd-.25,uEnd,z):1.); if(vA<=0.) return;
  float t=clamp((z-4.)/4.,0.,2.9999); int i=int(t); float w=mix(uW[k][i],uW[k][i+1],fract(t))*uDpr*.5, h=w+1.1*uDpr*min(1.,.45+w*.3); vec2 P=p.xy/(-p.z*uTan)*uHalf, Q=q.xy/(-q.z*uTan)*uHalf, D=Q-P; float L=length(D); D=L>1e-4?D/L:vec2(1.,0.);
  float s=(gl_VertexID&1)==0?-1.:1., g=h+1.; bool e=gl_VertexID>1; vP=vec2(e?L+g:-g,s*g); vL=vec3(L,w,h); vK=k; gl_Position=vec4(((e?Q:P)+D*(e?g:-g)+vec2(-D.y,D.x)*s*g)/uHalf,0.,1.);
}`;
// The colour of the line on a thin dark edge. The brightest colour and the densest cover win where lines cross, so crossings stay clean.
const FS = `#version 300 es
precision highp float; precision highp int; in vec2 vP; flat in vec3 vL; flat in int vK; in float vA; uniform vec4 uCol[10]; out vec4 o;
void main(){ float r=length(vP-vec2(clamp(vP.x,0.,vL.x),0.)), c=clamp(vL.y-r+.5,0.,1.)*min(1.,vL.y*2.), e=clamp(vL.z-r+.5,0.,1.)*.5; if(vK==1&&mod(gl_FragCoord.x+gl_FragCoord.y,14.)>8.) c=e=0.; vec4 q=uCol[vK]; c*=vA*q.a; e*=vA*q.a; float a=c+e*(1.-c); if(a<=.004) discard; o=vec4(q.rgb*c,a); }`;
const FULL = `#version 300 es
void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(p*2.-1.,0.,1.); }`;
const LAY = `#version 300 es
precision highp float; uniform sampler2D uInk; uniform float uA; out vec4 o; void main(){ o=texelFetch(uInk,ivec2(gl_FragCoord.xy),0)*uA; }`;
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

export class Atlas {
  constructor(G, { small = false } = {}) { this.G = G; this.gl = G.gl; this.small = small; this.sets = {}; this.ready = false; this.active = 0; this.frame = 0; this.points = 0; this.room = small ? 1.3e6 : 4e6; this.onload = () => {}; this.live = false; }
  async start() {
    if (this.ready || this.starting) return; this.starting = true;
    try {
      for (const [name, z, u, L] of await load('m/atlas.json', 'json')) { const n = 2 ** z, lat = y => atan(sinh(PI * (1 - 2 * y / n))) * 180 / PI; this.sets[name] = L.map(([x0, y0, x1, y1], i) => ({ set: name, name: `m/${name}-${i}.json`, u, state: 0, seen: 0, after: 0, tries: 0, ...hull(x0 / n * 360 - 180, lat(y0), (x1 - x0) / n * 360, lat(y0) - lat(y1)) })); }
      this.ready = true; this.onload();
    } catch { setTimeout(() => { this.starting = false; }, 5000); }
  }
  /** Zoom number at a distance: 0 when the whole Earth is 512 pixels wide, one more each time it doubles. */
  static zoom(dist, per) { return log2(78.2715 / (dist * per)); }

  /** Asks for the regions in view. per: kilometres in one CSS pixel at a distance of 1 km. */
  look(S, per, set) {
    this.frame++; if (!this.ready) { this.start(); return; } const now = performance.now(), ask = [], lines = set.borders !== false || set.roads !== false; this.full = {}; this.open = {};
    for (const s in this.sets) {
      const names = s[0] === 'n'; this.open[s] = []; this.full[s] = true; if (names ? set.places === false : !lines || set.roads === false && EXTRA.includes(s)) continue;
      for (const f of this.sets[s]) { const d = S.see(f.c, f.r); if (!d) continue; const z = Atlas.zoom(d, per); if (z < FROM[s] - (f.data ? .3 : 0)) continue; f.seen = this.frame; if (f.data) this.open[s].push(f); else { this.full[s] = false; ask.push([(names ? 0 : 1) + (EXTRA.includes(s) ? 2 : 0) + d / S.alt * .3, f]); } }
    }
    ask.sort((a, b) => a[0] - b[0]); for (const [, f] of ask) { if (this.active >= (this.small ? 2 : 4)) break; if (!f.state && now > f.after) this.fetch(f); }
    if (this.points > this.room) { const L = Object.values(this.sets).flat().filter(f => f.data?.buf && this.frame - f.seen > 60).sort((a, b) => a.seen - b.seen); for (const f of L) { if (this.points < this.room * .8) break; this.gl.deleteBuffer(f.data.buf); this.gl.deleteVertexArray(f.data.vao); this.points -= f.data.n; f.data = null; } }
  }
  async fetch(f) {
    f.state = 1; this.active++; try { const rows = await load(f.name, 'json'); f.data = f.set[0] === 'n' ? this.names(f, rows) : await this.lines(f, rows); f.tries = 0; } catch { f.tries++; f.after = performance.now() + min(60, 2 ** f.tries) * 1000; } f.state = 0; this.active--; this.onload();
  }

  /* ---------- lines ---------- */
  async lines(f, rows) {
    let t = performance.now(), P = new Float32Array(65536), m = 0; const runs = [], refs = [], c = f.c, U = f.u, dw = (f.e - f.w) / CUT, dh = (f.n - f.s) / CUT, at = (v, d) => max(0, min(CUT - 1, floor(v / d))), rest = async () => { if (performance.now() - t > 6) { await new Promise(r => setTimeout(r)); t = performance.now(); } };
    for (const [kind, ref, s] of rows) {
      const k = ORDER[kind]; if (k === undefined) continue; let px = 0, py = 0, run = null; const add = (x, y) => { if (m * 2 + 2 > P.length) { const b = new Float32Array(P.length * 2); b.set(P); P = b; } P[m * 2] = x; P[m * 2 + 1] = y; m++; }; // steps from the file's own corner, so that single precision is enough
      const done = () => { if (!run) return; run.n = m - run.i; if (run.n < 2) { runs.pop(); return; } const q = run.i + (run.n >> 1), x = P[q * 2], y = P[q * 2 + 1]; run.cell = at(-y, dh) * CUT + at(x, dw); if (ref) { const g = ecef(f.w + x, f.n + y); refs.push([ref, k, g[0], g[1], g[2], run.n]); } };
      unpack(s, (x, y, first) => { x = x / U - f.w; y = y / U - f.n; if (first) { done(); runs.push(run = { i: m, k }); add(x, y); } else { const j = ceil(max(abs(x - px), abs(y - py)) / .3); for (let q = 1; q < j; q++) add(px + (x - px) * q / j, py + (y - py) * q / j); add(x, y); } px = x; py = y; }); done(); await rest();
    }
    runs.sort((p, q) => p.cell - q.cell || p.k - q.k); const a = new Float32Array(m * 4 + 4), cells = []; let n = 0, cell = null, K = KINDS.length;
    for (const r of runs) {
      if (!cell || cell.id !== r.cell) cells.push(cell = { id: r.cell, i: n, ends: new Int32Array(K), lo: [1e9, 1e9, 1e9], hi: [-1e9, -1e9, -1e9] }); const { lo, hi } = cell;
      for (let q = r.i, e = r.i + r.n; q < e; q++, n++) { const p = ecef(f.w + P[q * 2], f.n + P[q * 2 + 1]), o = n * 4; for (let j = 0; j < 3; j++) { const v = a[o + j] = p[j] - c[j]; if (v < lo[j]) lo[j] = v; if (v > hi[j]) hi[j] = v; } a[o + 3] = q === e - 1 ? 0 : r.k + 1; } for (let q = r.k; q < K; q++) cell.ends[q] = n - cell.i; if (!(n & 31)) await rest();
    }
    for (const q of cells) { q.c = q.lo.map((v, j) => (v + q.hi[j]) / 2 + c[j]); q.r = hypot(...q.lo.map((v, j) => q.hi[j] - v)) / 2 + .1; }
    refs.sort((p, q) => p[1] - q[1] || q[5] - p[5]); const gl = this.gl, vao = gl.createVertexArray(); gl.bindVertexArray(vao); const buf = this.G.buffer(a.subarray(0, max(8, n * 4))); for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribDivisor(i, 1); } gl.bindVertexArray(null); this.points += n; return { buf, vao, n, cells, refs };
  }
  target(W, H) {
    const gl = this.gl; if (this.fw === W && this.fh === H) return; this.ink ??= gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.ink); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    if (!this.fbo) { this.fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.ink, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); } this.fw = W; this.fh = H;
  }
  /** Which stretch of zoom each set of lines covers now: a coarser set steps in while a finer one is still on its way. */
  ranges() { const o = {}, L = MAIN.filter(s => this.sets[s]); let top = 99; for (let i = L.length - 1; i >= 0; i--) { const s = L[i]; o[s] = [FROM[s], top]; if (this.open[s].length && this.full[s] && (s !== 'l3' || this.full.l6 !== false)) top = FROM[s]; } for (const s of [...EXTRA, 'l6']) if (this.sets[s]) o[s] = [FROM[s], 99]; return o; }
  /** Draws borders and roads over the finished globe. street: finer streets, which go into the same layer and take over close to the ground. */
  draw(S, W, H, dpr, per, set, strength, street) {
    if (strength <= 0) return; const gl = this.gl, R = this.ready ? this.ranges() : {}, own = !!street?.inked(set), todo = [], peak = Atlas.zoom(S.alt, per); for (const s in R) for (const f of this.open[s] ?? []) { let k = KINDS.length - 1; while (k >= 0 && KINDS[k][1] - .35 > peak) k--; if (set.roads === false) k = min(k, 2); if (k < 0) continue; const L = []; for (const q of f.data.cells) if (q.ends[k] > 1 && S.see(q.c, q.r)) L.push(q.i * 16, q.ends[k] - 1); if (L.length) todo.push([f, R[s], L]); } if (!todo.length && !own) return;
    this.target(W, H); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendEquation(gl.MAX);
    const p = this.G.use(this.G.program('lines', VS, FS)), M = S.M, mul = v => M.map(m => m[0] * v[0] + m[1] * v[1] + m[2] * v[2]), off = i => set.borders === false && i < 3; this.look0 ??= { w: new Float32Array(KINDS.flatMap(k => k[2])), c: new Float32Array(KINDS.flatMap(k => [...hex(k[3]), k[4]])) };
    p.set({ uM: new Float32Array([M[0][0], M[1][0], M[2][0], M[0][1], M[1][1], M[2][1], M[0][2], M[1][2], M[2][2]]), uE: mul(S.cam.map(x => -x)), uTan: S.tan, uHalf: [W / 2, H / 2], uPer: per, uDpr: dpr, uEnd: own && street.cover ? street.from + .15 : 99 }); p.set({ uW: this.look0.w, uCol: this.look0.c, uK: new Float32Array(KINDS.map((k, i) => off(i) ? 99 : k[1])) });
    this.drawn = 0; for (const [f, r, L] of todo) { p.u.uC(mul(f.c.map((v, i) => v - S.cam[i]))); p.u.uRange(r); gl.bindVertexArray(f.data.vao); gl.bindBuffer(gl.ARRAY_BUFFER, f.data.buf); for (let i = 0; i < L.length; i += 2) { gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, L[i]); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 16, L[i] + 16); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, L[i + 1]); this.drawn += L[i + 1]; } }
    if (own) street.roads(); gl.bindVertexArray(null); gl.blendEquation(gl.FUNC_ADD); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); this.G.use(this.G.program('lay', FULL, LAY)).set({ uInk: this.ink, uA: strength }); gl.bindVertexArray(this.blank ??= gl.createVertexArray()); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null);
  }

  /* ---------- names ---------- */
  /** Rows of [kind, first zoom, packed places, names, notes], turned into flat lists sorted by first zoom. */
  names(f, rows) {
    // Villages: the largest one of each small area comes in earlier, so that no inhabited part of the map stays without names.
    const seen = new Set(), own = []; rows.sort((a, b) => a[1] - b[1]); for (const r of rows) { if (r[0] !== 'v') { own.push(r); continue; } const T = r[3].split('|'), L = [[], [], []]; for (let j = 0; j < T.length; j++) { const x = far(r[2], j * 9 + 1) / f.u, y = far(r[2], j * 9 + 5) / f.u; let q = 2; for (let h = 1; h >= 0; h--) { const c = h ? .07 : .12, Y = Math.floor(y / c), k = (Math.floor(x * Math.cos(Y * c * Math.PI / 180) / c) * 4096 + Y) * 2 + h; if (!seen.has(k)) { seen.add(k); q = h; } } L[q].push(j); } L.forEach((J, q) => { if (J.length) own.push(['v', min(r[1], [10.1, 10.8, 99][q]), J.map(j => r[2].slice(j * 9, j * 9 + 9)).join(''), J.map(j => T[j]).join('|')]); }); } rows = own;
    rows.sort((a, b) => a[1] - b[1]); let n = 0; for (const r of rows) n += r[2].length / 9; const d = { id: this.made = (this.made ?? 0) + 1, n, pos: new Float32Array(n * 3), z: new Float32Array(n), kind: new Array(n), text: new Array(n), note: new Array(n), lon: new Float32Array(n), lat: new Float32Array(n) }; let i = 0;
    for (const [k, z, s, t, m] of rows) { const T = t.split('|'), N = m ? m.split('|') : null; for (let j = 0; j < T.length; j++, i++) { const lon = far(s, j * 9 + 1) / f.u, lat = far(s, j * 9 + 5) / f.u, p = ecef(lon, lat); d.pos.set(p, i * 3); d.z[i] = z; d.kind[i] = k; d.text[i] = T[j]; d.note[i] = N?.[j] ?? ''; d.lon[i] = lon; d.lat[i] = lat; } } return d;
  }
  /** Calls back for every name that could show in this view, most important first within each file. */
  each(S, per, call) {
    if (!this.ready) return; const cam = S.cam, M = S.M, peak = Atlas.zoom(S.alt, per); for (const s of ['n0', 'n1', 'n2']) for (const f of this.open?.[s] ?? []) {
      const d = f.data; for (let i = 0; i < d.n; i++) { if (d.z[i] > peak + .1) break; const x = d.pos[i * 3] - cam[0], y = d.pos[i * 3 + 1] - cam[1], z = d.pos[i * 3 + 2] - cam[2], w = -(M[2][0] * x + M[2][1] * y + M[2][2] * z); if (w <= 0) continue; const X = (M[0][0] * x + M[0][1] * y + M[0][2] * z) / w, Y = (M[1][0] * x + M[1][1] * y + M[1][2] * z) / w; if (abs(X) > S.tan[0] * 1.05 || abs(Y) > S.tan[1] * 1.05) continue;
        const L = Math.sqrt(x * x + y * y + z * z), zl = Atlas.zoom(L, per); if (d.z[i] > zl + .1) continue; const r = Math.sqrt(d.pos[i * 3] ** 2 + d.pos[i * 3 + 1] ** 2 + d.pos[i * 3 + 2] ** 2), out = -(d.pos[i * 3] * x + d.pos[i * 3 + 1] * y + d.pos[i * 3 + 2] * z) / (L * r); if (out < .06) continue; call(d, i, X, Y, zl, out); }
    }
  }
  /** Road numbers in view. */
  signs(S, per, call) { if (!this.ready) return; const R = this.ranges(), cam = S.cam, M = S.M; for (const s in R) for (const f of this.open[s] ?? []) for (const [ref, k, a, b, c] of f.data.refs) { const x = a - cam[0], y = b - cam[1], z = c - cam[2], w = -(M[2][0] * x + M[2][1] * y + M[2][2] * z); if (w <= 0) continue; const X = (M[0][0] * x + M[0][1] * y + M[0][2] * z) / w, Y = (M[1][0] * x + M[1][1] * y + M[1][2] * z) / w; if (abs(X) > S.tan[0] || abs(Y) > S.tan[1]) continue; const L = Math.sqrt(x * x + y * y + z * z), zl = Atlas.zoom(L, per); if (zl < R[s][0] || zl >= R[s][1] || zl < KINDS[k][1] + 1.1 || -(a * x + b * y + c * z) < .1 * L * 6371) continue; call(ref, k, X, Y, a, b, c); } }
}
