// Small WebGL2 layer: programs, buffers and streamed textures.

export class GL {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('webgl2');
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const an = gl.getExtension('EXT_texture_filter_anisotropic'); this.aniso = an ? [an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT))] : null;
    this.progs = {};
    // one quad shared by everything that is ray-traced
    this.quad = gl.createVertexArray(); gl.bindVertexArray(this.quad); this.buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1])); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
  }
  buffer(data, usage) { const gl = this.gl, b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage ?? gl.STATIC_DRAW); return b; }

  program(key, vs, fs) {
    if (this.progs[key]) return this.progs[key];
    const gl = this.gl, mk = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
    const p = gl.createProgram(), a = mk(gl.VERTEX_SHADER, vs), b = mk(gl.FRAGMENT_SHADER, fs); gl.attachShader(p, a); gl.attachShader(p, b); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(key + ': ' + (gl.getShaderInfoLog(a) || '') + (gl.getShaderInfoLog(b) || '') + gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); let unit = 0;
    for (let i = 0; i < n; i++) {
      const f = gl.getActiveUniform(p, i), name = f.name.replace('[0]', ''), l = gl.getUniformLocation(p, f.name), T = f.type;
      if (T === gl.SAMPLER_2D) { const k = unit++; u[name] = t => { gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(l, k); }; }
      else u[name] = T === gl.FLOAT ? (v => v.length ? gl.uniform1fv(l, v) : gl.uniform1f(l, v)) : T === gl.INT ? (v => gl.uniform1i(l, v)) : T === gl.FLOAT_VEC2 ? (v => gl.uniform2fv(l, v)) : T === gl.FLOAT_VEC3 ? (v => gl.uniform3fv(l, v)) : T === gl.FLOAT_VEC4 ? (v => gl.uniform4fv(l, v)) : (v => gl.uniformMatrix3fv(l, false, v));
    }
    return this.progs[key] = { p, u, set(o) { for (const k in o) { const f = u[k]; if (f && o[k] !== undefined && o[k] !== null) f(o[k]); } } };
  }
  use(pr) { this.gl.useProgram(pr.p); return pr; }

  dataTexture(w, h, data, { float = false, linear = true, mip = false, wrap = false } = {}) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, data); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    const f = linear ? gl.LINEAR : gl.NEAREST; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); if (mip) gl.generateMipmap(gl.TEXTURE_2D); return t;
  }
}

/** Fetch with byte progress. Returns a Blob, text or JSON. */
export async function load(url, kind, onBytes) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  if (!r.body || !onBytes) return kind === 'json' ? r.json() : kind === 'text' ? r.text() : r.blob();
  const rd = r.body.getReader(), parts = [];
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); onBytes(value.length); }
  const b = new Blob(parts); return kind === 'json' ? JSON.parse(await b.text()) : kind === 'text' ? b.text() : b;
}

/** Surface maps in several sizes; the right size is fetched as a world grows on screen, and old ones are dropped. */
export class Textures {
  constructor(G, sizes, { max, budget }) {
    this.G = G; this.sizes = sizes; this.max = max; this.budget = budget; this.items = new Map(); this.used = 0; this.frame = 0; this.queue = []; this.active = 0; this.pending = 0; this.onload = () => {}; this.onfail = () => {};
    this.grey = this.solid(110, 110, 110); this.black = this.solid(0, 0, 0); this.flat = this.solid(128, 128, 128, true); addEventListener('online', () => { for (const i of this.items.values()) i.after = 0; this.onload(); });
  }
  solid(r, g, b) { return this.G.dataTexture(1, 1, new Uint8Array([r, g, b, 255]), { linear: false }); }
  /** Best map now in memory for this name; asks for a sharper one if the body is widePx pixels across. */
  get(name, widePx, { linear = false, fallback } = {}) {
    let it = this.items.get(name); const lv = this.sizes[name]; if (!lv) return fallback ?? this.grey;
    if (!it) this.items.set(name, it = { name, linear, got: null, w: 0, want: 0, bytes: 0, seen: 0 });
    it.seen = this.frame; const need = Math.PI * widePx * 0.8, ok = lv.filter(x => x[0] <= this.max); let pick = ok.find(x => x[0] >= need) ?? ok[ok.length - 1];
    if (!it.w && pick[0] > ok[0][0] && ok[0][0] <= 2048) pick = ok[0];                    // smallest first, so something shows quickly
    if (pick[0] > it.w && pick[0] > it.want && !(performance.now() < it.after)) { it.want = pick[0]; it.size = pick[1]; this.queue.push([it, pick[0], pick[1]]); this.pump(); }
    return it.got ?? fallback ?? this.grey;
  }
  pump() {
    while (this.active < 3 && this.queue.length) {
      this.queue.sort((a, b) => (b[0].seen - a[0].seen) || (a[2] - b[2])); const [it, w, size] = this.queue.shift();
      if (this.frame - it.seen > 120 && it.w) { it.want = it.w; continue; }
      this.active++; this.pending += size;
      this.fetch(it, w).then(() => { it.tries = 0; }, () => { it.want = it.w; it.tries = (it.tries ?? 0) + 1; const wait = Math.min(300, 3 * 2 ** (it.tries - 1)) * 1000; it.after = performance.now() + wait; setTimeout(() => this.onload(), wait + 50); this.onfail(); }).finally(() => { this.active--; this.pending -= size; this.pump(); this.onload(); });
    }
  }
  async fetch(it, w) {
    const blob = await load(`tex/${it.name}-${w}.webp`), bm = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    if (w <= it.w) return; const gl = this.G.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    if (it.linear) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, bm); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, bm);
    gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (this.G.aniso) gl.texParameterf(gl.TEXTURE_2D, ...this.G.aniso);
    if (it.got) { gl.deleteTexture(it.got); this.used -= it.bytes; } it.got = t; it.w = w; it.bytes = bm.width * bm.height * (it.linear ? 1 : 4) * 1.33; this.used += it.bytes; bm.close(); this.trim();
  }
  trim() {
    if (this.used < this.budget) return; const L = [...this.items.values()].filter(i => i.got && this.frame - i.seen > 240 && i.w > 1100).sort((a, b) => a.seen - b.seen);
    for (const i of L) { if (this.used < this.budget * 0.75) break; this.G.gl.deleteTexture(i.got); this.used -= i.bytes; this.items.delete(i.name); }
  }
}
