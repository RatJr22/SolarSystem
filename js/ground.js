// The ground up close: satellite pictures of the Earth in five grades of sharpness, fetched for the part in view
// and laid over the globe as the camera comes down. Finer pictures are painted over coarser ones.
import { load } from './gl.js';

const { PI, sin, cos, sqrt, min, max, abs, acos, hypot } = Math, RAD = PI / 180, A = 6378.137, B = 6356.752, E2 = 1 - B * B / (A * A);
const smooth = (a, b, x) => { const t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Degrees of latitude in one square of the coarsest grade; each grade is four times finer than the one before. */
export const TOP = 64 / 3, SIZE = 1000, PAD = 12, NAMES = 'bcdef';
/** Kilometres of ground in one dot of a grade: 2.4 km, 590 m, 150 m, 37 m, 9.3 m. */
export const DOT = [0, 1, 2, 3, 4].map(l => TOP / 4 ** l / SIZE * 111.2);
const CELLS = [32, 24, 12, 8, 6];

/** Longitude and latitude (degrees, as on maps) and height (km) to a place in the Earth's own axes, in km. */
export const ecef = (lon, lat, h = 0) => { const s = sin(lat * RAD), c = cos(lat * RAD), N = A / sqrt(1 - E2 * s * s); return [(N + h) * c * cos(lon * RAD), (N + h) * c * sin(lon * RAD), (N * (1 - E2) + h) * s]; };
/** Distance from the Earth's centre to the ground in a direction given by the sine of its angle from the equator. */
export const groundR = s => 1 / sqrt((1 - s * s) / (A * A) + s * s / (B * B));

/** Middle and radius of a patch given by its north-west corner and size in degrees. */
export const hull = (w, n, dw, dh) => { const s = max(-90, n - dh), c = ecef(w + dw / 2, (n + s) / 2); let r = 0; for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) { const p = ecef(w + dw * i / 4, n + (s - n) * j / 4); r = max(r, hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2])); } return { c, r, w, n, e: w + dw, s }; };

const VS = `#version 300 es
precision highp float; layout(location=0) in vec3 aOff; layout(location=1) in vec2 aUV; uniform mat3 uM; uniform vec3 uC; uniform vec2 uTan,uPad; out vec2 vUV;
void main(){ vec3 e=uM*aOff+uC; gl_Position=vec4(e.xy/uTan,0.,-e.z); vUV=uPad.x+aUV*uPad.y; }`;
// Enlarged pictures are drawn with a sharper filter (Catmull-Rom) than plain blending between dots.
const FS = `#version 300 es
precision highp float; in vec2 vUV; uniform sampler2D uMap; uniform float uA,uCut; out vec4 o;
void main(){ vec2 s=vec2(textureSize(uMap,0)), dx=dFdx(vUV)*s, dy=dFdy(vUV)*s; float big=max(dot(dx,dx),dot(dy,dy)); vec3 c=texture(uMap,vUV).rgb;
  if(big<.7){ vec2 p=vUV*s, i=floor(p-.5)+.5, f=p-i, w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f), w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f), w=w1+w2, a=(i-1.)/s, b=(i+w2/w)/s, d=(i+2.)/s;
    vec3 k=textureLod(uMap,vec2(b.x,a.y),0.).rgb*w.x*w0.y+textureLod(uMap,vec2(a.x,b.y),0.).rgb*w0.x*w.y+textureLod(uMap,b,0.).rgb*w.x*w.y+textureLod(uMap,vec2(d.x,b.y),0.).rgb*w3.x*w.y+textureLod(uMap,vec2(b.x,d.y),0.).rgb*w.x*w3.y; float n=w.x*w0.y+w0.x*w.y+w.x*w.y+w3.x*w.y+w.x*w3.y; c=mix(c,clamp(k/n,0.,1.),smoothstep(.7,.35,big)); }
  if(uCut>.5){ vec3 q=textureLod(uMap,vUV,0.).rgb, k=textureLod(uMap,vUV,3.).rgb; if(min(q.r,min(q.g,q.b))>.98&&min(k.r,min(k.g,k.b))>.9||max(q.r,max(q.g,q.b))<.02&&max(k.r,max(k.g,k.b))<.08) discard; } // where a service has no photo it sends plain white or black
  o=vec4(c,1.)*uA; }`;

/** What part of the globe a camera sees, worked out in the Earth's own axes. */
export class Sight {
  /** cam: place of the camera (km), M: rows are the camera's right, up and back, tan: half the view's width and height at distance 1, H: height in dots. */
  constructor(cam, M, tan, H) {
    this.cam = cam; this.M = M; this.tan = tan; this.D = hypot(...cam); this.dir = cam.map(x => x / this.D); this.alt = this.D - groundR(this.dir[2]); this.per = 2 * tan[1] / H; this.rim = acos(min(1, 6356 / max(6356.01, this.D)));
    this.sx = sqrt(1 + tan[0] ** 2); this.sy = sqrt(1 + tan[1] ** 2);
  }
  /** Distance to the nearest point of a patch, or 0 if it is out of view. */
  see(c, r) {
    const x = c[0] - this.cam[0], y = c[1] - this.cam[1], z = c[2] - this.cam[2], M = this.M, w = -(M[2][0] * x + M[2][1] * y + M[2][2] * z); if (w < -r) return 0; const [tx, ty] = this.tan;
    if (abs(M[0][0] * x + M[0][1] * y + M[0][2] * z) > tx * w + r * this.sx || abs(M[1][0] * x + M[1][1] * y + M[1][2] * z) > ty * w + r * this.sy) return 0;
    const l = hypot(...c), a = acos(max(-1, min(1, (c[0] * this.dir[0] + c[1] * this.dir[1] + c[2] * this.dir[2]) / l))); if (a > this.rim + r / 6350 + .002) return 0; return max(hypot(x, y, z) - r, this.alt, .01);
  }
}

export class Ground {
  constructor(G, { small = false } = {}) {
    this.G = G; this.gl = G.gl; this.small = small; this.levels = NAMES.split('').map(() => []); this.ready = false; this.keep = small ? 30 : 90; this.bytes = small ? 2.4e7 : 9e7; this.count = 0; this.frame = 0; this.active = 0; this.queue = []; this.blocks = new Set(); this.blobs = new Map(); this.grids = {}; this.floor = 1.5; this.onload = () => {}; this.busy = 0; this.cuts = [];
  }
  /** Reads the list of pictures: a few lie one behind the other in each file. Called when the Earth comes near for the first time. */
  async start() {
    if (this.ready || this.starting) return; this.starting = true;
    try { for (const [name, files] of await load('m/index.json', 'json')) this.add(`m/${name}.webp`, files); this.ready = true; this.onload(); } catch { setTimeout(() => { this.starting = false; }, 5000); }
  }
  add(name, files) {
    let at = 0; const pack = { name, files: [], whole: null }; files.forEach(([L, r0, c0, nr, nc, k, size]) => {
      const H = TOP / 4 ** L, f = { L, pack, at, size, r0, c0, nr, nc, k, H, W: H * k, blocks: [], state: 0, tries: 0, after: 0 }; at += size; pack.files.push(f); Object.assign(f, hull(-180 + c0 * f.W, 90 - r0 * H, nc * f.W, nr * H)); this.levels[L].push(f);
    });
  }
  cut(f) { if (!f.blocks.length) for (let j = 0; j < f.nr; j++) for (let i = 0; i < f.nc; i++) f.blocks.push({ f, i, j, L: f.L, ...hull(-180 + (f.c0 + i) * f.W, 90 - (f.r0 + j) * f.H, f.W, f.H), tex: null, seen: 0, born: 0 }); return f.blocks; }

  /** Finest grade that has a picture of a place. */
  finest(lon, lat) { for (let L = 4; L > 0; L--) for (const f of this.levels[L]) if (lat <= f.n && lat >= f.s && lon >= f.w && lon <= f.e) return L; return 0; }

  /** Works out which squares this view needs, asks for the missing ones and returns those that can be drawn, coarse first. */
  choose(S, limit, extra = 0) {
    const out = []; for (let L = 0; L < 5; L++) {
      if (L && DOT[L - 1] / (S.alt * S.per) < limit * .45) break; // too fine to matter anywhere in view
      for (const f of this.levels[L]) {
        const d = S.see(f.c, f.r); if (!d || L && DOT[L - 1] / (d * S.per) < limit * .45) continue;
        for (const b of this.cut(f)) {
          const q = S.see(b.c, b.r); if (!q) continue; const big = L ? DOT[L - 1] / (q * S.per) : 9; if (big < limit * (b.tex ? .45 : 1)) continue; if (b.tex) { b.seen = this.frame; if (!extra) out.push(b); continue; }
          const M = S.M, x = b.c.map((v, i) => v - S.cam[i]), z = -(M[2][0] * x[0] + M[2][1] * x[1] + M[2][2] * x[2]), off = z > 0 ? hypot(M[0][0] * x[0] + M[0][1] * x[1] + M[0][2] * x[2], M[1][0] * x[0] + M[1][1] * x[1] + M[1][2] * x[2]) / z : 3; this.queue.push([L * 1.2 + off + extra, b]);
        }
      }
    }
    return out;
  }

  /* ---------- fetching ---------- */
  pump(now) {
    const want = new Map(); this.queue.sort((a, b) => a[0] - b[0]); for (const [p, b] of this.queue) { const L = want.get(b.f); if (L) L.push(b); else want.set(b.f, [b]); } this.queue = [];
    for (const f of this.loading ?? []) if (!want.has(f) && now - f.asked > 1500 && f.stop && !(f.pack.whole && f.pack.files.some(o => want.has(o)))) f.stop.abort();
    for (const [f, L] of want) {
      f.want = L; if (f.state) continue; if (this.blobs.has(f)) { if (this.busy < (this.small ? 1 : 2)) this.open(f); continue; }
      if (this.active < (this.asked ? this.small ? 4 : 6 : 1) && now > f.after && !f.pack.whole) this.fetch(f, now);
    }
  }
  async fetch(f, now) {
    f.state = 1; f.asked = now; f.stop = new AbortController(); this.active++; (this.loading ??= new Set()).add(f);
    try { await this.read(f, f.stop.signal); f.tries = 0; let sum = 0; for (const [, x] of this.blobs) sum += x.size; for (const [k, x] of this.blobs) { if (sum < this.bytes || k === f) break; sum -= x.size; this.blobs.delete(k); } }
    catch (e) { if (e.name !== 'AbortError') { f.tries++; f.after = performance.now() + min(60, 2 ** f.tries) * 1000; } }
    f.state = 0; f.stop = null; f.pack.whole = null; this.active--; this.loading.delete(f); this.onload();
  }
  /** Fetches one picture out of its file, or the whole file where the server does not hand out parts. */
  async read(f, signal) {
    const P = f.pack, type = 'image/webp', many = P.files.length > 1; let r = null;
    if (many && !this.wholly) {
      try { r = await fetch(P.name, { signal, headers: { Range: `bytes=${f.at}-${f.at + f.size - 1}` } }); } catch (e) { if (e.name === 'AbortError') throw e; }
      if (r?.status === 206) { this.asked = true; const b = await r.blob(); if (b.size !== f.size) throw new Error('part'); this.blobs.set(f, new Blob([b], { type })); return; }
      if (r?.status === 416) r = null; if (r?.ok) this.wholly = this.asked = true;
    }
    P.whole = f; r ??= await fetch(P.name, { signal }); if (!r.ok) throw new Error(r.status); if (many) this.wholly = this.asked = true;
    const b = await r.blob(), last = P.files[P.files.length - 1]; if (b.size !== last.at + last.size) throw new Error('size');
    for (const o of P.files) if (o === f || !this.blobs.has(o)) this.blobs.set(o, b.slice(o.at, o.at + o.size, type));
  }
  /** Unpacks a picture and cuts out the squares that are wanted. */
  async open(f) {
    f.state = 2; this.busy++; const blob = this.blobs.get(f); this.blobs.delete(f); this.blobs.set(f, blob); const how = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };
    try {
      const bm = await createImageBitmap(blob, how), L = f.want ?? []; const near = L.filter(b => !b.tex); for (const b of near) { const p = near.length === 1 && f.nr * f.nc === 1 ? bm : await createImageBitmap(bm, b.i * SIZE, b.j * SIZE, SIZE + 2 * PAD, SIZE + 2 * PAD, how); this.cuts.push([b, p]); if (p === bm) { f.whole = true; } }
      if (!f.whole) bm.close(); f.whole = false;
    } catch { this.blobs.delete(f); f.tries++; f.after = performance.now() + min(60, 2 ** f.tries) * 1000; }
    f.state = 0; this.busy--; this.onload();
  }
  /** Hands a few squares per frame to the graphics card. */
  upload(now) {
    const gl = this.gl; for (let n = this.small ? 2 : 3; n > 0 && this.cuts.length; n--) {
      const [b, bm] = this.cuts.shift(); if (b.tex) { bm.close(); continue; } const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bm); gl.generateMipmap(gl.TEXTURE_2D); bm.close();
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); if (this.G.aniso) gl.texParameterf(gl.TEXTURE_2D, ...this.G.aniso);
      b.tex = t; b.born = now; b.seen = this.frame; this.mesh(b); this.blocks.add(b); this.count++;
    }
    if (this.count > this.keep) { const L = [...this.blocks].filter(b => this.frame - b.seen > 30).sort((a, b) => a.seen - b.seen); for (const b of L) { if (this.count <= this.keep * .85) break; gl.deleteTexture(b.tex); gl.deleteBuffer(b.buf); gl.deleteVertexArray(b.vao); b.tex = null; this.blocks.delete(b); this.count--; } }
  }

  /* ---------- drawing ---------- */
  grid(n) {
    if (this.grids[n]) return this.grids[n]; const gl = this.gl, uv = [], ix = []; for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) uv.push(i / n, j / n); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + n + 1; ix.push(a, b, a + 1, a + 1, b, b + 1); }
    gl.bindVertexArray(null); const u = this.G.buffer(new Float32Array(uv)), e = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, e); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null); return this.grids[n] = { u, e, n: ix.length };
  }
  mesh(b) {
    const gl = this.gl, n = CELLS[b.L], g = this.grid(n), a = new Float32Array((n + 1) ** 2 * 3); let k = 0; for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const p = ecef(b.w + (b.e - b.w) * i / n, max(-90, b.n - b.f.H * j / n)); for (let q = 0; q < 3; q++) a[k++] = p[q] - b.c[q]; }
    b.vao = gl.createVertexArray(); gl.bindVertexArray(b.vao); b.buf = this.G.buffer(a); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.bindBuffer(gl.ARRAY_BUFFER, g.u); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.e); gl.bindVertexArray(null);
  }
  target(W, H) {
    const gl = this.gl; if (this.fw === W && this.fh === H) return; this.tex ??= gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    if (!this.fbo) { this.fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); } this.fw = W; this.fh = H;
  }
  /** A second canvas with four samples in each dot, for painted ground with clean edges. */
  fine(W, H) {
    const gl = this.gl; this.soft ??= gl.createFramebuffer(); if (this.sw === W && this.sh === H) return this.soft; this.store ??= gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, this.store); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.RGBA8, W, H); gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.soft); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.store); this.sw = W; this.sh = H; return this.soft;
  }
  /** Gets the program for pictures ready for a view. pad: where a picture starts within its own margin, and how much of it is used. */
  brush(S, pad) { const p = this.G.use(this.G.program('ground', VS, FS)), M = S.M; p.set({ uM: new Float32Array([M[0][0], M[1][0], M[2][0], M[0][1], M[1][1], M[2][1], M[0][2], M[1][2], M[2][2]]), uTan: S.tan, uPad: pad }); p.u.uCut(0); return p; }
  /** Paints the pictures in view into a texture the size of the screen. street: aerial photos and painted streets to go on top. */
  paint(S, W, H, dpr, next, street) {
    this.frame++; const now = performance.now(), gl = this.gl; this.live = false; const limit = dpr > 1.4 ? 2.3 : 1.5; if (!this.ready) this.start();
    const L = this.choose(S, limit); if (next) this.choose(next, limit, 2.5); this.pump(now); this.upload(now); if (this.cuts.length) this.live = true; this.waiting = this.active + this.busy + this.cuts.length;
    this.target(W, H); const soft = !this.small && dpr < 1.5 && street?.painted; gl.bindFramebuffer(gl.FRAMEBUFFER, soft ? this.fine(W, H) : this.fbo); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const p = this.brush(S, [PAD / (SIZE + 2 * PAD), SIZE / (SIZE + 2 * PAD)]), M = S.M;
    for (const b of L) { const x = b.c.map((v, i) => v - S.cam[i]), a = min(1, (now - b.born) / 260); if (a < 1) this.live = true; p.u.uC(M.map(m => m[0] * x[0] + m[1] * x[1] + m[2] * x[2])); p.u.uMap(b.tex); p.u.uA(a); gl.bindVertexArray(b.vao); gl.drawElements(gl.TRIANGLES, this.grids[CELLS[b.L]].n, gl.UNSIGNED_SHORT, 0); }
    street?.paint(now); if (soft) { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.soft); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.fbo); gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST); }
    gl.bindVertexArray(null); gl.disable(gl.CULL_FACE); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return this.tex;
  }
  /** How far the map has taken over at a height (km): [pictures, plain daylight, clouds]. */
  static blend(alt) { return [1 - smooth(4500, 9000, alt), 1 - smooth(3000, 8000, alt), smooth(2200, 7000, alt)]; }
}
