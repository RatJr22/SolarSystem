// Street level: aerial photos where a country or city gives them away freely, and everywhere the streets, buildings
// and names of OpenStreetMap. Both come from the services that publish them, for the part in view, once the camera is low.
import { load } from './gl.js';
import { ecef, hull, DOT } from './ground.js';
import { GROUND, LINES, CELLS, build } from './streetwork.js';

const { PI, sin, cos, sqrt, atan, atan2, sinh, asinh, tan, min, max, abs, log2, hypot, floor, round, acos } = Math, RAD = PI / 180, ROUND = 40075016.686, KM = 111.32;
const smooth = (a, b, x) => { const t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Zoom from which streets are drawn (as in Atlas.zoom), and how far ahead of that they are fetched. */
export const FROM = 14.3, EARLY = .35;

/* ---------- looks ---------- */
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
/** Colours of the ground where there is no photo, with how much of the satellite picture they cover. */
const PAINT = { land: ['#757468', .8], home: ['#7d796d', .85], shop: ['#847b6e', .9], work: ['#77777a', .9], care: ['#84786a', .9], farm: ['#7f7d59', .85], grass: ['#66804f', .95], scrub: ['#66754b', .95], wood: ['#46623e', .95], wet: ['#5d7466', .9], sand: ['#c2b48f', .95], rock: ['#88847c', .85], ice: ['#dfe7ec', .95], grave: ['#64775a', .95], play: ['#8a9a62', 1], pitch: ['#5d8f56', 1], track: ['#a9684c', 1], apron: ['#8b8d8f', 1], water: ['#2f5a78', 1], pool: ['#58a6c4', 1], square: ['#a39d90', 1], pier: ['#9a9488', 1] };
/** Lines: colour, strength, least width in pixels at zoom 14 and 17, true width in metres, first zoom, strength over a photo (0: the photo shows it well enough). */
const PEN = { motorway: ['#f6ae52', 1, 4.2, 8, 14, 14, .95], trunk: ['#f8ca7c', 1, 3.6, 7, 12, 14, .9], primary: ['#fbe0ab', 1, 3.2, 6.5, 11, 14, .85], secondary: ['#fbefd6', 1, 2.7, 5.5, 9.5, 14, .75], tertiary: ['#f4f0e7', 1, 2.3, 4.6, 8, 14, .7], minor: ['#ece9e1', 1, 1.6, 3.8, 6.5, 14, .62], service: ['#e0ddd5', .95, 1, 2.4, 4, 14.8, .5], walk: ['#e8e1d2', .95, 1.1, 2.6, 5, 14.8, .5], path: ['#ead9b4', .8, .8, 1.6, 1.8, 15.6, .55], farmtrack: ['#dccba4', .85, .9, 1.7, 3, 14.5, .5],
  rail: ['#a2a3aa', 1, 1.1, 1.8, 2.4, 14, 0], tram: ['#a7a8b0', .8, .8, 1.2, 1.6, 15.5, 0], runway: ['#93969a', 1, 4, 10, 45, 14, 0], taxiway: ['#888b90', 1, 1.5, 4, 18, 14, 0], tunnel: ['#d8d3c6', .34, 2, 4, 8, 14, .3], river: ['#2f5a78', 1, 1.6, 3, 7, 14, 0], stream: ['#2f5a78', .9, 1, 1.6, 2, 14, 0], lift: ['#c9ccd1', .7, .8, 1.1, .8, 15, .5] };
/** Colours of the marks at places of interest. */
const TINT = { food: '#ffb877', shop: '#9fcbff', stay: '#f7b9d8', sight: '#ffdca6', green: '#c4ecb2', public: '#d6d1ff', travel: '#8fe0f2' };
/** First zoom of a street's name, by its importance. */
const NAMED = [14.3, 14.3, 14.5, 14.9, 15.4, 16, 16.9, 17.1];

/* ---------- programs ---------- */
const FILL_VS = `#version 300 es
precision highp float; layout(location=0) in vec3 a; uniform mat3 uF; uniform vec3 uC; uniform vec2 uTan; uniform vec4 uCol[${GROUND.length}]; out vec3 vP; flat out vec4 vCol;
void main(){ vec3 p=uF*vec3(a.xy,-dot(a.xy,a.xy)/12742000.)+uC; gl_Position=vec4(p.xy/uTan,0.,-p.z); vP=p; vCol=uCol[int(a.z+.5)]; }`;
const FILL_FS = `#version 300 es
precision highp float; in vec3 vP; flat in vec4 vCol; uniform float uPer,uA; uniform vec2 uZ; out vec4 o;
void main(){ float z=log2(78.2715/(length(vP)*uPer)), a=smoothstep(uZ.x,uZ.y,z)*uA*vCol.a; o=vec4(vCol.rgb*a,a); }`;
// Streets lie flat on the ground at their true width, but never thinner than a few pixels, on a thin dark edge.
const LINE_VS = `#version 300 es
precision highp float; precision highp int; layout(location=0) in vec3 a; layout(location=1) in vec3 b; uniform mat3 uF; uniform vec3 uC; uniform vec2 uTan; uniform float uPer,uDpr; uniform vec4 uW[${LINES.length}]; uniform vec4 uCol[${LINES.length}]; uniform vec2 uZ;
out vec2 vP; flat out float vL; out vec2 vW; flat out vec4 vCol; out float vA;
void main(){
  int k=int(a.z+.5)-1; gl_Position=vec4(2.,2.,2.,1.); vP=vW=vec2(0.); vL=vA=0.; vCol=vec4(0.); if(k<0||uCol[k].a<=0.) return; vec2 D=b.xy-a.xy; float L=length(D); D=L>1e-3?D/L:vec2(1.,0.);
  bool e=gl_VertexID>1; float s=(gl_VertexID&1)==0?-1.:1.; vec2 q=e?b.xy:a.xy; vec3 v=uF*vec3(q,0.)+uC; float d=length(v), m=d*uPer*1000./uDpr, z=log2(78.2715/(d*uPer));
  float least=mix(uW[k].x,uW[k].y,clamp((z-14.)/3.,0.,1.))*uDpr*.5, w=max(least,uW[k].z*.5/m), h=w+1.1*uDpr*min(1.,.45+w*.3), g=(h+1.)*m*1.5; // m: metres in one dot of the screen here
  vA=smoothstep(uZ.x,uZ.y,z)*smoothstep(uW[k].w-.3,uW[k].w+.2,z); vP=vec2(e?L+g:-g,s*g); vL=L; vW=vec2(w,h)*m; vCol=uCol[k]; q+=D*(e?g:-g)+vec2(-D.y,D.x)*s*g; v=uF*vec3(q,-dot(q,q)/12742000.)+uC; gl_Position=vec4(v.xy/uTan,0.,-v.z);
}`;
const LINE_FS = `#version 300 es
precision highp float; in vec2 vP; flat in float vL; in vec2 vW; flat in vec4 vCol; in float vA; uniform float uSee,uRim; out vec4 o;
void main(){ float r=length(vP-vec2(clamp(vP.x,0.,vL),0.)), m=max(length(vec2(dFdx(vP.y),dFdy(vP.y))),1e-5), w=vW.x/m, c=clamp((vW.x-r)/m+.5,0.,1.)*min(1.,w*2.), e=clamp((vW.y-r)/m+.5,0.,1.)*uRim; float k=vA*vCol.a*uSee; c*=k; e*=k; float a=c+e*(1.-c); if(a<=.004) discard; o=vec4(vCol.rgb*c,a); }`;
// Buildings: walls stand on the line between two corners, roofs are flat. They rise as the camera leans over a photo, and fade right in front of the camera.
const RISE = `uniform mat3 uF; uniform vec3 uC; uniform vec2 uTan,uZ; uniform float uPer,uRise,uNear,uCap,uLean; float low(float h){ return h<=uCap?h:mix(uCap+(h-uCap)/(1.+(h-uCap)/uCap),h,uLean); } float rise(vec3 g){ return uRise*smoothstep(uZ.x,uZ.y,log2(78.2715/(length(g)*uPer))); }
vec4 lens(vec3 p){ return vec4(p.xy/uTan,-p.z-2.*uNear,-p.z); }`;
const WALL_VS = `#version 300 es
precision highp float; layout(location=0) in vec4 a; layout(location=1) in vec2 b; layout(location=2) in vec4 c; ${RISE} uniform vec3 uSun; out vec3 vP; out vec2 vH; flat out vec4 vC; flat out float vLit; out float vK;
void main(){ vec2 q=(gl_VertexID&1)==0?a.xy:a.zw, n=normalize(vec2(a.w-a.y,a.x-a.z)); float t=gl_VertexID>1?1.:0., u=-dot(q,q)/12742000.; vec3 g=uF*vec3(q,u)+uC; float k=rise(g), h=low(mix(b.x,b.y,t))*k; vP=g+uF*vec3(0.,0.,h); vH=vec2(h,b.y*k); vC=c; vLit=dot(n,uSun.xy); vK=k; gl_Position=lens(vP); }`;
const ROOF_VS = `#version 300 es
precision highp float; layout(location=0) in vec3 a; layout(location=1) in vec4 c; ${RISE} out vec3 vP,vG; out vec2 vH; flat out vec4 vC; out float vK;
void main(){ vG=uF*vec3(a.xy,-dot(a.xy,a.xy)/12742000.)+uC; float k=rise(vG); vP=vG+uF*vec3(0.,0.,low(a.z)*k); vH=vec2(a.z*k); vC=c; vK=k; gl_Position=lens(vP); }`;
const SOLID = `precision highp float; in float vK; uniform vec3 uTone; uniform vec2 uFade; uniform float uA; out vec4 o; vec3 own(vec4 c,vec3 plain){ float v=c.a>.502?(c.a*255.-129.)/126.:c.a*255./126.; return (c.a>.502?mix(c.rgb,plain,.25):plain)*(.93+.14*v); }
float show(vec3 p){ return uA*smoothstep(uFade.x,uFade.y,length(p))*smoothstep(0.,.12,vK); }`;
const WALL_FS = `#version 300 es
${SOLID} in vec3 vP; in vec2 vH; flat in vec4 vC; flat in float vLit;
void main(){ float a=show(vP); if(a<.03) discard; vec3 c=own(vC,uTone)*(.66+.26*max(0.,vLit)+.06*vLit)*mix(.74,1.,smoothstep(0.,9.,vH.x)); o=vec4(c,a); }`;
const ROOF_FS = `#version 300 es
${SOLID} in vec3 vP,vG; in vec2 vH; flat in vec4 vC; uniform vec2 uTan; uniform sampler2D uMap; uniform float uPhoto;
void main(){ float a=show(vP); if(a<.03) discard; vec3 c=own(vC,uTone)*1.06; if(uPhoto>0.){ vec2 q=vG.xy/(-vG.z*uTan); float k=smoothstep(1.,.96,max(abs(q.x),abs(q.y))); vec4 t=texture(uMap,q*.5+.5); k*=smoothstep(.9965,.9995,t.a); if(k>0.) c=mix(c,t.rgb,k); } o=vec4(c,a); }`;

const DIM_VS = `#version 300 es
void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(p*2.-1.,0.,1.); }`;
const DIM_FS = `#version 300 es
precision highp float; out vec4 o; void main(){ o=vec4(0.,0.,0.,254.2/255.); }`;

/* ---------- squares ---------- */
/** One square of the web's usual map grid: 2^z squares round the Earth, counted from the north-west. */
class Square {
  constructor(z, x, y, up) {
    const n = 2 ** z, lat = v => atan(sinh(PI * (1 - 2 * v / n))) / RAD, w = x / n * 360 - 180, a = lat(y), b = lat(y + 1); this.z = z; this.x = x; this.y = y; this.up = up; this.id = `${z}/${x}/${y}`; Object.assign(this, hull(w, a, 360 / n, a - b)); this.lon = w + 180 / n; this.lat = lat(y + .5); this.wide = ROUND * cos(this.lat * RAD) / n; this.span = this.r; this.src = null;
  }
  kids() { return this.four ??= [0, 1, 2, 3].map(i => new Square(this.z + 1, this.x * 2 + (i & 1), this.y * 2 + (i >> 1), this)); }
  /** East, north and up at the middle, in the Earth's own axes. */
  axes() { if (this.F) return this.F; const l = this.lon * RAD, f = this.lat * RAD; this.o = ecef(this.lon, this.lat); return this.F = [[-sin(l), cos(l), 0], [-sin(f) * cos(l), -sin(f) * sin(l), cos(f)], [cos(f) * cos(l), cos(f) * sin(l), sin(f)]]; }
}

export class Street {
  constructor(G, ground, { small = false, list } = {}) {
    this.G = G; this.gl = G.gl; this.ground = ground; this.small = small; this.list = list; this.on = true; this.ready = false; this.up = false; this.down = false; this.sources = []; this.roots = new Map(); this.pics = new Map(); this.squares = new Map(); this.frame = 0; this.loading = 0; this.reading = 0; this.busy = new Set(); this.cuts = []; this.built = []; this.bytes = 0; this.shown = []; this.show = []; this.used = new Set(); this.cover = false; this.live = false; this.waiting = 0; this.onload = () => {}; this.old = new Map(); this.calls = new Map(); this.next = 1; this.from = FROM;
    addEventListener('online', () => { for (const s of this.sources) s.until = 0; for (const p of [...this.pics.values(), ...this.squares.values()]) p.after = 0; if (this.ready && !this.up) this.open(); });
  }
  /** Reads the list of photo services, then asks where today's street data lies. Called when the Earth comes near for the first time. */
  async start() {
    if (this.ready || this.starting) return; this.starting = true;
    try {
      const L = await load(this.list, 'json'); this.tiles = L.streets; this.sources = L.photos.map((s, i) => ({ ...s, order: s.rank * 100 + i, bad: 0, until: 0, rest: 60, a: s.a.map(d => { const p = new Float64Array(d.length); let x = 0, y = 0, w = 999, e = -999, b = 999, t = -999; for (let i = 0; i < d.length; i += 2) { x += d[i]; y += d[i + 1]; p[i] = x / 100; p[i + 1] = y / 100; w = min(w, p[i]); e = max(e, p[i]); b = min(b, p[i + 1]); t = max(t, p[i + 1]); } return { p, w, e, b, t }; }) })); this.ready = true; this.open();
    } catch { setTimeout(() => { this.starting = false; }, 8000); }
  }
  async open() { try { const r = await fetch(this.tiles), j = await r.json(); if (!/^https:\/\//.test(j.tiles?.[0])) throw new Error('list'); this.url = j.tiles[0]; this.up = true; this.down = false; this.onload(); } catch { this.down = true; this.onload(); setTimeout(() => { if (!this.up) this.open(); }, 30000); } }
  /** Whether the camera may come right down here: streets can be fetched, and this is land. */
  able(lon, lat) { return this.on && this.up && this.ground.ready && this.ground.finest(lon, lat) > 0; }
  root(z, x, y) { const n = 2 ** z; if (y < 0 || y >= n) return null; x = (x % n + n) % n; const k = x * 4096 + y; let q = this.roots.get(k); if (!q) this.roots.set(k, q = new Square(z, x, y, null)); return q; }
  /** The nine large squares around the point below the camera. */
  around(S) { const [x, y, z] = S.dir, lon = atan2(y, x), lat = max(-1.48, min(1.48, atan2(z, hypot(x, y) * .99330562))), n = 64, X = floor((lon / PI + 1) / 2 * n), Y = floor((1 - asinh(tan(lat)) / PI) / 2 * n), out = []; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const q = this.root(6, X + i, Y + j); if (q) out.push(q); } return out; }

  /* ---------- whose photo ---------- */
  /** How deep a place lies inside the area of a service, in degrees; negative outside. */
  deep(s, lon, lat) {
    let best = -9; for (const { p, w, e, b, t } of s.a) { if (lon < w - .6 || lon > e + .6 || lat < b - .6 || lat > t + .6) continue; let q = 1e9, odd = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) { const ax = p[j], ay = p[j + 1], bx = p[i], by = p[i + 1], dx = bx - ax, dy = by - ay, u = max(0, min(1, ((lon - ax) * dx + (lat - ay) * dy) / (dx * dx + dy * dy || 1))); q = min(q, (ax + dx * u - lon) ** 2 + (ay + dy * u - lat) ** 2); if (ay > lat !== by > lat && lon < ax + (lat - ay) / dy * dx) odd = !odd; } q = sqrt(q); best = max(best, odd ? q : -q); } return best;
  }
  /** The services that reach into a square, the preferred one first: [service, whether it covers the whole square]. */
  reach(q) {
    if (q.src) return q.src; const p = q.up; if (p?.sure) { q.sure = true; return q.src = p.src; } const k = KM * cos(q.lat * RAD), far = q.span + 2, L = []; let sure = true;
    for (const s of p?.src ? p.src.map(e => e.s) : this.sources) { const d = (this.deep(s, q.lon, q.lat) - .03) * k; if (d < -far) continue; if (d < far * 2) sure = false; L.push({ s, d, all: d > far }); } L.sort((a, b) => b.s.rank - a.s.rank || b.d - a.d); q.sure = sure; return q.src = L;
  }
  /** Which of them to use for a square at its own size: as many as it takes to cover it. */
  take(q, now) { const out = []; for (const e of this.reach(q)) { const s = e.s; if (q.z < s.z[0] || q.z > s.z[1] || now < s.until) continue; const p = this.pics.get(s.id + q.id); if (p?.state === 3) continue; out.push(e); if (e.all && !p?.cut) break; } return out; }
  /** Whether the services together cover a square: each one is asked for 25 spots in it, once. */
  whole(q, now) {
    const L = this.reach(q); if (L.some(e => e.all && now > e.s.until)) return true; if (L.length < 2) return false; const all = 2 ** 25 - 1; q.has ??= L.map(e => { let m = 0; for (let i = 0; i < 25; i++) if (this.deep(e.s, q.w + (q.e - q.w) * (i % 5) / 4, q.s + (q.n - q.s) * floor(i / 5) / 4) > .014) m |= 1 << i; return m; }); let m = 0; L.forEach((e, i) => { if (now > e.s.until) m |= q.has[i]; }); return m === all;
  }
  /** Best photo at a place: the service and metres of ground in one dot, or null. */
  photo(lon, lat) {
    if (!this.on || !this.ready) return null; const k = KM * cos(lat * RAD), now = performance.now(); let best = null; for (const s of this.sources) { if (now < s.until || best && best.rank >= s.rank) continue; if ((this.deep(s, lon, lat) - .03) * k > -1.5) best = s; } return best && { s: best, m: max(best.m ?? 0, ROUND * cos(lat * RAD) / 2 ** best.z[1] / best.px) };
  }

  /* ---------- choosing ---------- */
  /** Works out what this view needs, asks for what is missing and keeps what can be drawn. per: kilometres in one CSS pixel at a distance of 1 km. */
  look(S, per, dpr, set) {
    this.frame++; this.live = false; this.shown = []; this.show = []; this.used.clear(); this.S = S; this.per = per; this.dpr = dpr; const now = performance.now(), was = this.on; this.on = set.street !== false; if (this.on && S.alt < 600) this.start(); if (!this.on || S.alt > 60) { this.cover = false; this.waiting = 0; if (was && !this.on || S.alt > 200) this.stop(() => true); return; } if (!this.ready) return;
    const M = S.M; this.tilt = acos(max(-1, min(1, M[2][0] * S.dir[0] + M[2][1] * S.dir[1] + M[2][2] * S.dir[2]))); const rate = abs(log2(S.alt / (this.alt ?? S.alt))) / max(.004, (now - (this.at ?? now)) / 1000); this.alt = S.alt; this.at = now; this.rate = (this.rate ?? 0) * .8 + rate * .2; if (this.rate > .02) this.live ||= this.rate > 3;
    if (this.roots.size > 60 || this.frame % 4000 === 0) { this.roots.clear(); } const roots = this.around(S), ask = []; this.photos(S, roots, dpr > 1.4 ? 2.3 : 1.5, now, ask); this.streets(S, roots, per, now);
    // fetching waits while the camera drops fast: most of what it passes would never be seen
    if (this.rate < 3) { ask.sort((a, b) => a[0] - b[0]); for (const [, p] of ask) { if (this.loading >= (this.small ? 6 : 10)) break; if (!p.state && now > p.after && (p.s.now ?? 0) < 6) this.fetch(p); } } this.stop(p => this.frame - p.seen > 20 && now - p.asked > 500);
    this.upload(now); this.waiting = this.loading + this.reading + this.cuts.length + this.built.length; this.trim();
  }
  off(q) { const S = this.S, M = S.M, x = q.c.map((v, i) => v - S.cam[i]), z = -(M[2][0] * x[0] + M[2][1] * x[1] + M[2][2] * x[2]); return z > 0 ? hypot(M[0][0] * x[0] + M[0][1] * x[1] + M[0][2] * x[2], M[1][0] * x[0] + M[1][1] * x[1] + M[1][2] * x[2]) / z : 3; }
  photos(S, roots, limit, now, ask) {
    const base = this.ground, put = p => { p.seen = this.frame; if (p.tex) { this.show.push(p); return true; } return false; };
    /** Finer pictures already here, shown until the right one has come. */
    const below = (q, n) => { for (const k of q.four ?? []) { if (!S.see(k.c, k.r)) continue; let any = false; for (const e of k.src ?? []) { const p = this.pics.get(e.s.id + k.id); if (p?.tex) any = put(p) || any; } if (!any && n) below(k, n - 1); } };
    const visit = q => { // true if the part in view is completely painted
      const d = S.see(q.c, q.r); if (!d) return true; const m = d * S.per * 1000 * limit; if (q.z < 12) { if (q.wide / 2 ** (12 - q.z) / 256 > m) for (const k of q.kids()) visit(k); return false; }
      const L = this.reach(q); if (!L.length) return false; q.dot ??= DOT[base.finest(q.lon, q.lat)] * 1000; if (q.dot <= m) return false; const T = this.take(q, now), res = T.length ? q.wide / T[0].s.px : 1e9;
      if (res > m && L.some(({ s }) => s.z[1] > q.z && now > s.until && (q.z + 1 >= s.z[0] ? q.wide / 2 / s.px > m * .35 || q.z >= s.z[0] : q.wide / 2 ** (s.z[0] - q.z) / s.px > m * .35))) { let all = true; for (const k of q.kids()) if (!visit(k)) all = false; if (all) return true; const first = res > m * 4 && res <= m * 8; let own = false; for (const e of T) { const p = first ? this.pic(e.s, q) : this.pics.get(e.s.id + q.id); if (!p) continue; if (put(p)) { if (e.all && !p.cut) own = true; } else if (first && p.state !== 3) ask.push([this.off(q) - 9, p]); } return own; }
      let full = false; for (const e of T) { const p = this.pic(e.s, q); if (put(p)) { if (e.all && !p.cut) full = true; } else if (p.state !== 3) ask.push([this.off(q) + (q.z - 12) * .02, p]); } if (!T.length && L.some(e => e.s.z[0] <= q.z && now > e.s.until)) for (let u = q; u; u = u.up) if (u.z === 14) u.bare = true; if (!full) below(q, 2); return full;
    };
    for (const q of roots) visit(q); this.show.sort((a, b) => a.s.order - b.s.order || a.q.z - b.q.z);
  }
  pic(s, q) { const k = s.id + q.id; let p = this.pics.get(k); if (!p) this.pics.set(k, p = { k, s, q, state: 0, tries: 0, after: 0, asked: 0, seen: 0, born: 0, tex: null }); return p; }
  streets(S, roots, per, now) {
    if (!this.up) { this.cover = false; return; } const far = 78.2715 / (2 ** (FROM - EARLY) * per), L = [], visit = q => { const d = S.see(q.c, q.r); if (!d || d > far) return; if (q.z < 14) { for (const k of q.kids()) visit(k); return; } L.push([d, q]); }; for (const q of roots) visit(q); L.sort((a, b) => a[0] - b[0]); L.length = min(L.length, this.small ? 10 : 24); const near = 78.2715 / (2 ** FROM * per); let want = 0, have = 0;
    for (const [d, q] of L) {
      let s = this.squares.get(q.id); if (!s) this.squares.set(q.id, s = { k: q.id, q, state: 0, tries: 0, after: 0, asked: 0, seen: 0, born: 0, d: null }); s.seen = this.frame; s.far = d; if (d < near) want++; if (s.state >= 2) { if (d < near) have++; if (s.d) { this.mode(s, now); this.shown.push(s); } continue; } if (!s.state && now > s.after && this.reading < (this.small ? 2 : 4) && this.rate < 4) this.read(s);
    }
    if (!want) this.cover = false; else if (have === want) { this.cover = true; this.held = now; } else if (this.cover && (have < want * .4 || now - this.held > 2500)) this.cover = false;
  }
  /** Whether a square of streets lies on photos (1) or has to be painted (0); in between at the edge of a country. */
  mode(s, now) { const q = s.q; s.full = !q.bare && this.whole(q, now); q.dot ??= DOT[this.ground.finest(q.lon, q.lat)] * 1000; s.z = q.dot < 12 ? [15, 15.7] : [FROM - .2, FROM + .3]; }

  /* ---------- fetching ---------- */
  address(s, { z, x, y }) { const n = 2 ** z, H = ROUND / 2, w = ROUND / n, b = [x * w - H, H - (y + 1) * w, (x + 1) * w - H, H - y * w].map(v => v.toFixed(3)).join(','); return s.url.replace('{z}', z).replace('{x}', x).replace('{-y}', n - 1 - y).replace('{y}', y).replace('{b}', b); }
  stop(when) { for (const p of this.busy) if (when(p)) p.quit?.abort(); }
  async get(p, url, wait = 25) { const c = p.quit = new AbortController(), t = setTimeout(() => { p.late = true; c.abort(); }, wait * 1000); p.late = false; p.state = 1; p.asked = performance.now(); this.busy.add(p); try { return await fetch(url, { signal: c.signal }); } finally { clearTimeout(t); } }
  /** Puts off the next try, twice as long each time, and wakes the page for it. */
  again(p) { const wait = min(120, 2 ** p.tries) * 1000; p.after = performance.now() + wait; setTimeout(() => this.onload(), wait + 50); }
  async fetch(p) {
    const s = p.s; this.loading++; s.now = (s.now ?? 0) + 1; let to = 0;
    try {
      const r = await this.get(p, this.address(s, p.q)); if ([204, 400, 404, 410, 416, 422].includes(r.status)) { to = 3; s.bad = 0; } else if (!r.ok) throw new Error(r.status);
      else { const b = await r.blob(); if (/^(text|application\/(json|xml|vnd))/.test(b.type)) { if (/html|json/.test(b.type)) to = 3; else throw new Error('kind'); } else { const bm = await createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), k = this.blank(bm); if (k === 2) { bm.close(); to = 3; } else { p.cut = k; this.cuts.push([p, bm]); to = 2; } s.bad = 0; s.rest = 60; } }
    } catch (e) { s.why = `${e.name}: ${e.message}`; if (e.name !== 'AbortError' || p.late) { p.tries++; this.again(p); if (++s.bad >= 4) { s.until = performance.now() + s.rest * 1000; setTimeout(() => this.onload(), s.rest * 1000 + 50); s.rest = min(3600, s.rest * 4); s.bad = 0; } } }
    p.state = to; p.quit = null; this.busy.delete(p); this.loading--; s.now--; this.onload();
  }
  /** 2: nothing but white or black, as services answer outside their own area; 1: some of it. */
  blank(bm) {
    const c = this.probe ??= Object.assign(document.createElement('canvas'), { width: 16, height: 16 }), x = this.eye ??= c.getContext('2d', { willReadFrequently: true }); x.clearRect(0, 0, 16, 16); x.drawImage(bm, 0, 0, 16, 16); const d = x.getImageData(0, 0, 16, 16).data; let n = 0, edge = false;
    for (let i = 0; i < 256; i++) { const a = d[i * 4], b = d[i * 4 + 1], q = d[i * 4 + 2]; if (min(a, b, q) >= 252 || max(a, b, q) <= 3) { n++; const u = i % 16, v = i >> 4; if (!u || !v || u === 15 || v === 15) edge = true; } } return n >= 254 ? 2 : edge ? 1 : 0;
  }
  async read(s) {
    this.reading++; let to = 0; const { z, x, y } = s.q;
    try { const r = await this.get(s, this.url.replace('{z}', z).replace('{x}', x).replace('{y}', y), 15); if (r.status === 404 || r.status === 204) to = 3; else if (!r.ok) throw new Error(r.status); else { const d = await this.shape(await r.arrayBuffer(), z, x, y); this.built.push([s, d]); to = 1; } s.tries = 0; }
    catch (e) { if (e.name !== 'AbortError' || s.late) { s.tries++; this.again(s); if (s.late) s.tries = max(2, s.tries); if (s.tries > 2 && this.up && ![...this.squares.values()].some(q => q.state >= 2 && this.frame - q.seen < 3)) { this.up = false; this.down = true; setTimeout(() => this.open(), 60000); } } }
    s.state = to; s.quit = null; this.busy.delete(s); this.reading--; this.onload();
  }
  /** Hands a square to the worker, or does the work here where workers cannot run. */
  shape(bytes, z, x, y) {
    if (this.worker === undefined) try { const w = this.worker = new Worker(new URL('./streetwork.js', import.meta.url), { type: 'module' }); w.onmessage = e => { const { id, d, error } = e.data, c = this.calls.get(id); this.calls.delete(id); if (c) d ? c[0](d) : c[1](new Error(error)); }; w.onerror = () => { this.worker = null; for (const [, c] of this.calls) c[1](new Error('worker')); this.calls.clear(); }; } catch { this.worker = null; }
    if (!this.worker) return new Promise(r => setTimeout(() => r(build(new Uint8Array(bytes), z, x, y)))); return new Promise((ok, no) => { const id = this.next++; this.calls.set(id, [ok, no]); this.worker.postMessage({ id, bytes, z, x, y }, [bytes]); });
  }

  /* ---------- on the graphics card ---------- */
  upload(now) {
    const gl = this.gl; for (let n = this.small ? 2 : 4; n > 0 && this.cuts.length; n--) {
      const [p, bm] = this.cuts.shift(), t = gl.createTexture(), px = bm.width; gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bm); gl.generateMipmap(gl.TEXTURE_2D); bm.close();
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); if (this.G.aniso) gl.texParameterf(gl.TEXTURE_2D, ...this.G.aniso);
      p.tex = t; p.born = now; p.seen = this.frame; p.size = px * px * 5.34; this.bytes += p.size; this.mesh(p); this.live = true;
    }
    if (this.built.length) { const [s, d] = this.built.shift(); this.load(s, d); s.state = 2; s.born = now; this.live = true; }
  }
  mesh(p) {
    const q = p.q, n = p.cells = q.z < 14 ? 4 : 2, g = this.ground.grid(n), gl = this.gl, a = new Float32Array((n + 1) ** 2 * 3), N = 2 ** q.z; let k = 0; for (let j = 0; j <= n; j++) { const lat = atan(sinh(PI * (1 - 2 * (q.y + j / n) / N))) / RAD; for (let i = 0; i <= n; i++) { const v = ecef(q.w + (q.e - q.w) * i / n, lat); for (let u = 0; u < 3; u++) a[k++] = v[u] - q.c[u]; } }
    p.vao = gl.createVertexArray(); gl.bindVertexArray(p.vao); p.buf = this.G.buffer(a); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.bindBuffer(gl.ARRAY_BUFFER, g.u); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.e); gl.bindVertexArray(null);
  }
  load(s, d) {
    const gl = this.gl, B = s.bufs = [], buf = a => { const b = this.G.buffer(a); B.push(b); return b; }, index = a => { const b = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, a, gl.STATIC_DRAW); B.push(b); }, vao = make => { const v = gl.createVertexArray(); gl.bindVertexArray(v); make(); gl.bindVertexArray(null); (s.vaos ??= []).push(v); return v; }, at = (i, n, type, stride, off, div = 0, norm = false) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, type, norm, stride, off); if (div) gl.vertexAttribDivisor(i, div); }, F = gl.FLOAT, U = gl.UNSIGNED_BYTE;
    const brook = LINES.indexOf('river'), first = d.ends[brook - 1], wet = d.ends[brook + 1] - first; s.d = { ways: d.ways, wet: wet - 1, spots: d.spots, doors: d.doors, pts: d.pts, grid: d.grid, ends: d.ends, tall: d.tall, nf: d.fi.length, nr: d.rt.length, nw: d.wall.length / 6 };
    s.d.fill = vao(() => { buf(d.fp); at(0, 3, F, 12, 0); index(d.fi); }); let ink; s.d.road = vao(() => { ink = buf(d.road); at(0, 3, F, 12, 0, 1); at(1, 3, F, 12, 12, 1); }); if (wet > 1) s.d.brook = vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, ink); at(0, 3, F, 12, first * 12, 1); at(1, 3, F, 12, first * 12 + 12, 1); }); if (d.wall.length) { s.d.wall = vao(() => { buf(d.wall); at(0, 4, F, 24, 0, 1); at(1, 2, F, 24, 16, 1); buf(d.wcol); at(2, 4, U, 4, 0, 1, true); }); s.d.roof = vao(() => { buf(d.roof); at(0, 3, F, 12, 0); buf(d.rcol); at(1, 4, U, 4, 0, 0, true); index(d.rt); }); }
  }
  drop(p) { const gl = this.gl; if (p.tex) { gl.deleteTexture(p.tex); gl.deleteBuffer(p.buf); gl.deleteVertexArray(p.vao); this.bytes -= p.size; } for (const b of p.bufs ?? []) gl.deleteBuffer(b); for (const v of p.vaos ?? []) gl.deleteVertexArray(v); p.tex = p.d = null; p.bufs = p.vaos = null; p.state = 0; }
  trim() {
    const cap = this.small ? 6e7 : 1.8e8; if (this.bytes > cap || this.pics.size > 3000) { const L = [...this.pics.values()].filter(p => this.frame - p.seen > 40 && p.state !== 1 && !(p.state === 2 && !p.tex)).sort((a, b) => a.seen - b.seen); for (const p of L) { if (this.bytes < cap * .8 && this.pics.size < 2400) break; this.drop(p); this.pics.delete(p.k); } }
    const most = this.small ? 14 : 44; if (this.squares.size > most) { const L = [...this.squares.values()].filter(s => this.frame - s.seen > 40 && s.state !== 1).sort((a, b) => a.seen - b.seen); for (const s of L) { if (this.squares.size <= most * .8) break; this.drop(s); this.squares.delete(s.k); } }
  }

  /* ---------- drawing ---------- */
  mul(v) { return this.S.M.map(m => m[0] * v[0] + m[1] * v[1] + m[2] * v[2]); }
  /** From metres east, north and up of a square's middle to kilometres right, up and back of the camera. */
  place(s) { if (s.at === this.frame) return s; const F = s.q.axes(), c = F.map(a => this.mul(a)); s.at = this.frame; s.F = new Float32Array([...c[0], ...c[1], ...c[2]].map(v => v / 1000)); s.C = this.mul(s.q.o.map((v, i) => v - this.S.cam[i])); s.cam = [0, 1, 2].map(i => -1e6 * (s.F[i * 3] * s.C[0] + s.F[i * 3 + 1] * s.C[1] + s.F[i * 3 + 2] * s.C[2])); s.wide = s.q.wide * 1; return s; }
  /** Whether painted ground is in view, whose edges want smoothing. */
  get painted() { return this.shown.some(s => !s.full); }
  /** Painted ground and photos, on top of the satellite pictures. Runs while the picture of the ground is being put together. */
  paint(now) {
    const gl = this.gl, S = this.S; gl.disable(gl.CULL_FACE);
    if (this.painted) { const p = this.G.use(this.G.program('fill', FILL_VS, FILL_FS)); this.inks ??= new Float32Array(GROUND.flatMap(k => [...hex(PAINT[k][0]), PAINT[k][1]])); p.set({ uTan: S.tan, uPer: this.per, uCol: this.inks }); for (const s of this.shown) { if (s.full) continue; const a = min(1, (now - s.born) / 260); if (a < 1) this.live = true; this.place(s); p.set({ uF: s.F, uC: s.C, uZ: s.z, uA: a }); gl.bindVertexArray(s.d.fill); gl.drawElements(gl.TRIANGLES, s.d.nf, gl.UNSIGNED_INT, 0); } this.brooks(now); }
    gl.enable(gl.CULL_FACE); if (!this.show.length) return; if (this.tilt > .1) this.dim(); const p = this.ground.brush(S, [0, 1]); for (const b of this.show) { const a = min(1, (now - b.born) / 260); if (a < 1) this.live = true; this.used.add(b.s); p.u.uC(this.mul(b.q.c.map((v, i) => v - S.cam[i]))); p.u.uMap(b.tex); p.u.uA(a); p.u.uCut(b.cut); gl.bindVertexArray(b.vao); gl.drawElements(gl.TRIANGLES, this.ground.grids[b.cells].n, gl.UNSIGNED_SHORT, 0); } p.u.uCut(0);
  }
  /** Takes a hair off the cover of the satellite pictures, so that roofs can tell them from the photos that go on top. */
  dim() { const gl = this.gl; gl.colorMask(false, false, false, true); gl.blendFunc(gl.ZERO, gl.SRC_ALPHA); this.G.use(this.G.program('dim', DIM_VS, DIM_FS)); gl.bindVertexArray(this.none ??= gl.createVertexArray()); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.colorMask(true, true, true, true); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
  /** What every kind of line needs to know of the view. */
  pen() { const P = LINES.map(k => PEN[k]), p = this.G.use(this.G.program('street', LINE_VS, LINE_FS)); this.pens ??= { w: new Float32Array(P.flatMap(k => [k[2], k[3], k[4], k[5]])), map: new Float32Array(P.flatMap(k => [...hex(k[0]), k[1]])), photo: new Float32Array(P.flatMap(k => [...hex(k[0]), k[6]])) }; p.set({ uTan: this.S.tan, uPer: this.per, uDpr: this.dpr, uW: this.pens.w }); return p; }
  brooks(now) { const L = this.shown.filter(s => !s.full && s.d.brook); if (!L.length) return; const p = this.pen(), gl = this.gl; p.set({ uCol: this.pens.map, uRim: 0 }); for (const s of L) { p.set({ uF: s.F, uC: s.C, uZ: s.z, uSee: min(1, (now - s.born) / 260) }); gl.bindVertexArray(s.d.brook); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s.d.wet); } }
  /** Streets, into the same layer of ink as the borders and roads of the wider map. */
  inked(set) { return set.roads !== false && this.shown.length > 0 && log2(78.2715 / (this.S.alt * this.per)) > FROM - EARLY; }
  roads() {
    const gl = this.gl, S = this.S, peak = log2(78.2715 / (S.alt * this.per)), p = this.pen(), end = LINES.indexOf('tunnel'), last = LINES.reduce((m, k, i) => i <= end && PEN[k][5] - .3 < peak ? i : m, 0); p.set({ uZ: [FROM - EARLY, FROM], uRim: .5 }); const see = (1 - .62 * smooth(14.6, 17.4, peak)) * (1 - .75 * smooth(17.4, 18.8, peak)); for (const s of this.shown) { const n = s.d.ends[last] - 1; if (n < 1) continue; this.place(s); p.set({ uF: s.F, uC: s.C, uCol: s.full ? this.pens.photo : this.pens.map, uSee: s.full ? see : 1 }); gl.bindVertexArray(s.d.road); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); }
  }
  /** Height at which a roof is drawn now, in metres: buildings grow as the camera comes near and, over photos, as it leans. d: distance in km. */
  drawn(s, h, d) { if (!h) return 0; const c = this.cap, l = h <= c[0] ? h : c[0] + (h - c[0]) / (1 + (h - c[0]) / c[0]), z = this.rises(s); return (l + (h - l) * c[1]) * (s.full ? c[2] : 1) * smooth(z[0], z[1], log2(78.2715 / (d * this.per))); }
  rises(s) { return s.full ? [14.6, 15.3] : [max(14.6, s.z[0] - .1), max(15.2, s.z[1] - .1)]; }
  /** Height of the building at a spot given in metres from a square's middle, looking into the neighbours where needed. */
  roof(s, e, n) {
    const w = s.wide, X = s.q.x + .5 + e / w, Y = s.q.y + .5 - n / w, x = floor(X), y = floor(Y); let t = s; if (x !== s.q.x || y !== s.q.y) { const k = y * 16384 + (x + 16384) % 16384; if (this.lastK !== k) { this.lastK = k; this.lastS = this.squares.get(`14/${(x + 16384) % 16384}/${y}`); } t = this.lastS; if (!t?.d) return 0; } return t.d.grid[floor((Y - y) * CELLS) * CELLS + floor((X - x) * CELLS)] / 10;
  }
  /** Whether a building stands between the camera and a spot h metres above the ground. */
  behind(s, e, n, h) {
    const [ce, cn, cu] = s.cam, dx = ce - e, dy = cn - n, L = hypot(dx, dy), up = cu - h; if (!this.tops || L < 2 || up <= 0) return false; const top = this.tops, step = s.wide / CELLS, d = hypot(L, up) / 1000, clear = this.range * 200; let t = step * 1.2, k = 0; while (t < L && k++ < 160) { const u = h + up * t / L; if (u > top) return false; if (hypot(L - t, cu - u) < clear) return false; const r = this.roof(s, e + dx * t / L, n + dy * t / L); if (r > u && this.drawn(s, r, d * (1 - t / L) + .001) > u + 1.5) return true; t += step * (k < 40 ? .9 : 1.4); } return false;
  }
  /** Sets up what names need to know of the buildings in this view. */
  stand() { const S = this.S, lean = smooth(.1, .5, this.tilt); this.cap = [S.alt * 330, smooth(.25, .75, this.tilt), lean]; this.lastK = -1; let t = 0; for (const s of this.shown) if (!s.full || lean > 0) t = max(t, s.d.tall); this.tops = t && log2(78.2715 / (S.alt * this.per)) > 14.5 ? this.drawn({ full: false, z: [14, 14.1] }, t, S.alt) : 0; }
  /** Where the mark of a place belongs on screen: on the roof of its building; null if other buildings hide it. x, y: fractions of the view, as given. */
  perch(lon, lat, x, y) {
    if (!this.tops) return [x, y]; const n = 16384, X = (lon / 360 + .5) * n, Y = (1 - asinh(tan(lat * RAD)) / PI) / 2 * n, s = this.squares.get(`14/${floor(X)}/${floor(Y)}`); if (!s?.z || !s.d || s.seen !== this.frame) return [x, y]; this.place(s); const e = (X - s.q.x - .5) * s.wide, q = -(Y - s.q.y - .5) * s.wide, { F, C } = s, z = -(F[2] * e + F[5] * q + C[2]), h = this.drawn(s, this.roof(s, e, q), max(.001, z)); if (this.behind(s, e, q, h + 2)) return null; if (!h) return [x, y];
    const u = h - (e * e + q * q) / 12742000, w = -(F[2] * e + F[5] * q + F[8] * u + C[2]); return w < 1e-4 ? null : [(F[0] * e + F[3] * q + F[6] * u + C[0]) / w, (F[1] * e + F[4] * q + F[7] * u + C[1]) / w];
  }
  /** The same for a spot given in the Earth's own axes, as true or false. */
  hides(x, y, z) { return !!this.tops && this.perch(atan2(y, x) / RAD, atan2(z, hypot(x, y) * .99330562) / RAD, 0, 0) === null; }
  /** Buildings, over the finished map. map: the picture of the ground as seen on screen, laid on the roofs where it is a photo. */
  solid(set, map, range) {
    if (!this.shown.length || log2(78.2715 / (this.S.alt * this.per)) < 14.5) return; const gl = this.gl, S = this.S, lean = smooth(.1, .5, this.tilt), L = this.shown.filter(s => s.d.nw && (!s.full || lean > 0) && log2(78.2715 / (s.far * this.per)) > this.rises(s)[0]); if (!L.length) return; this.range = range; const now = performance.now(), near = max(.0004, S.alt * .03), sun = S.dir[2] < 0 ? [-.45, .72, .5] : [-.45, -.72, .5];
    gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND); gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); const fade = [min(.09 * range, 1), min(.2 * range, 2)], all = { uTan: S.tan, uPer: this.per, uNear: near, uFade: fade, uCap: S.alt * 330, uLean: smooth(.25, .75, this.tilt) };
    const each = (p, call) => { for (const s of L) { this.place(s); const z = this.rises(s), a = min(1, (now - s.born) / 400); if (a < 1) this.live = true; p.set({ uF: s.F, uC: s.C, uZ: z, uRise: (s.full ? lean : 1) * a, uA: s.full ? min(1, lean * 2.5) : 1, uTone: s.full ? [.70, .68, .64] : [.76, .73, .68] }); call(s, p); } };
    gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); let p = this.G.use(this.G.program('wall', WALL_VS, WALL_FS)); p.set({ ...all, uSun: sun }); each(p, s => { gl.bindVertexArray(s.d.wall); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s.d.nw); }); gl.disable(gl.CULL_FACE);
    p = this.G.use(this.G.program('roof', ROOF_VS, ROOF_FS)); p.set({ ...all, uMap: map }); each(p, (s, p) => { p.u.uPhoto(s.full ? 1 : 0); gl.bindVertexArray(s.d.roof); gl.drawElements(gl.TRIANGLES, s.d.nr, gl.UNSIGNED_INT, 0); });
    gl.bindVertexArray(null); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.enable(gl.BLEND);
  }

  /* ---------- names ---------- */
  /** Street names along the streets, then places of interest, then house numbers. L: the page's label layer, which knows what space is taken. */
  names(L, set, ink) {
    if (!this.shown.length) return; const S = this.S, per = this.per, [tx, ty] = S.tan, W = L.w, H = L.h, now = performance.now(), quick = matchMedia('(prefers-reduced-motion:reduce)').matches, keep = new Map(), peak = log2(78.2715 / (S.alt * per)), said = L.said ?? new Map(), FONT = L.font; if (peak < FROM) return;
    const alpha = id => { const t0 = this.old.get(id) ?? now; keep.set(id, t0); if (now - t0 < 200 && !quick) this.live = L.live = true; return ink * (quick ? 1 : min(1, (now - t0) / 200 + .1)); };
    const X = new Float64Array(512), Y = new Float64Array(512), G = new Float64Array(512), c = L.x;
    if (set.roads !== false) {
      const C = [], f = `500 13px ${FONT}`; for (const s of this.shown) {
        this.place(s); const { F, C: O, d } = s, P = d.pts, top = min(peak, log2(78.2715 / (s.far * per))); for (const way of d.ways) {
          const [text, k, a, b, len, e, n, r] = way; if (top < NAMED[k]) break; const x = F[0] * e + F[3] * n + O[0], y = F[1] * e + F[4] * n + O[1], z = -(F[2] * e + F[5] * n + O[2]), R = r / 1000; if (z < -R || abs(x) > tx * z + R * 1.5 || abs(y) > ty * z + R * 1.5) continue; const D = max(S.alt, hypot(x, y, z) - R), zl = log2(78.2715 / (D * per)); if (zl < NAMED[k]) continue; const w = L.width(text, f); if (len / (1000 * D * per) < w * 1.08) continue;
          const N = min(512, b - a); let g = 0; for (let i = 0; i < N; i++) { const e = P[(a + i) * 2], n = P[(a + i) * 2 + 1], u = -(e * e + n * n) / 12742000; if (i) g += hypot(e - P[(a + i) * 2 - 2], n - P[(a + i) * 2 - 1]); G[i] = g; const z = -(F[2] * e + F[5] * n + F[8] * u + O[2]); if (z < 1e-4) { X[i] = NaN; continue; } X[i] = ((F[0] * e + F[3] * n + F[6] * u + O[0]) / z / tx * .5 + .5) * W; Y[i] = (.5 - (F[1] * e + F[4] * n + F[7] * u + O[1]) / z / ty * .5) * H; }
          for (const t of g / (1000 * D * per) > 900 ? [.5, .25, .75, .125, .375, .625, .875] : [.5, .3, .7]) { const p = this.along(X, Y, G, N, t * g, w, text); if (!p || p.x < 4 || p.x > W - 4 || p.y < 4 || p.y > H - 4) continue; if (this.tops) { const [e, n] = this.midway(P, a, b, t * g); if (this.behind(s, e, n, 2)) continue; } const id = `${text}|${s.k}|${a}|${t}`; C.push([k * 2 + t * .1 + (t === .5 ? 0 : .8) - (this.old.has(id) ? 1.2 : 0), id, text, w, p]); if (C.length > 700) break; }
        }
      }
      C.sort((a, b) => a[0] - b[0]); let room = W * H / 15000; for (const [, id, text, w, p] of C) {
        if (room <= 0) break; if ((said.get(text) ?? []).some(o => hypot(o[0] - p.x, o[1] - p.y) < 300)) continue; const n = max(2, Math.ceil(w / 15)), B = []; let ok = true; for (let i = 0; i < n && ok; i++) { const [x, y] = p.at(((i + .5) / n - .5) * w); ok = L.free(x - 9, y - 9, x + 9, y + 9); B.push([x - 8, y - 8, x + 8, y + 8]); } if (!ok) continue; room--; if (!said.has(text)) said.set(text, []); said.get(text).push([p.x, p.y]); L.boxes.push(...B); const a = alpha(id); c.font = f; c.lineJoin = 'round'; c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.72)'; c.fillStyle = '#fffdf6'; c.globalAlpha = a;
        if (p.straight) { c.save(); c.translate(p.x, p.y); c.rotate(p.turn); c.strokeText(text, -w / 2, 0); c.fillText(text, -w / 2, 0); c.restore(); } else { let o = -w / 2; const put = []; for (const ch of text) { const q = L.width(ch, f), [x, y, r] = p.at(o + q / 2); put.push([ch, q, x, y, r]); o += q; } for (const pass of [0, 1]) for (const [ch, q, x, y, r] of put) { c.save(); c.translate(x, y); c.rotate(r); pass ? c.fillText(ch, -q / 2, 0) : c.strokeText(ch, -q / 2, 0); c.restore(); } }
      }
    }
    if (set.places !== false) {
      const spot = (s, e, n, h = 0) => { const { F, C: O } = s, u = h - (e * e + n * n) / 12742000, z = -(F[2] * e + F[5] * n + F[8] * u + O[2]); if (z < 1e-4) return null; const x = F[0] * e + F[3] * n + F[6] * u + O[0], y = F[1] * e + F[4] * n + F[7] * u + O[1], X = (x / z / tx * .5 + .5) * W, Y = (.5 - y / z / ty * .5) * H; return X < 0 || X > W || Y < 0 || Y > H ? null : [X, Y, log2(78.2715 / (hypot(x, y, z) * per))]; };
      const C = []; for (const s of this.shown) { this.place(s); const top = min(peak, log2(78.2715 / (s.far * per))) + .05; for (let i = 0; i < s.d.spots.length; i++) { const q = s.d.spots[i]; if (q[2] > top) break; let p = spot(s, q[3], q[4]); if (!p || q[2] > p[2] + .05) continue; if (this.tops) { const h = this.drawn(s, this.roof(s, q[3], q[4]), hypot(s.cam[0] - q[3], s.cam[1] - q[4], s.cam[2]) / 1000); if (this.behind(s, q[3], q[4], h + 2)) continue; if (h) p = spot(s, q[3], q[4], h); if (!p) continue; } const id = `${s.k}#${i}`; C.push([q[2] - (this.old.has(id) ? .5 : 0), id, q, p, s]); } } C.sort((a, b) => a[0] - b[0]); let room = W * H / 13000; const f = `500 13px ${FONT}`;
      for (const [, id, q, [x, y], s] of C) { if (room <= 0) break; const [text, g] = q; if (!L.clear(x, y) || (said.get(text) ?? []).some(o => hypot(o[0] - x, o[1] - y) < 160) || !L.free(x - 6, y - 6, x + 6, y + 6)) continue; const w = L.width(text, f), at = [[x + 8, y], [x - 8 - w, y], [x - w / 2, y + 15], [x - w / 2, y - 15]].find(([a, b]) => L.free(a - 5, b - 11, a + w + 5, b + 11)); if (!at) continue; room--; if (!said.has(text)) said.set(text, []); said.get(text).push([x, y]); const a = alpha(id); L.boxes.push([x - 5, y - 5, x + 5, y + 5], [at[0] - 2, at[1] - 9, at[0] + w + 2, at[1] + 9]); c.globalAlpha = a; c.fillStyle = TINT[g]; c.strokeStyle = 'rgba(0,0,0,.75)'; c.lineWidth = 2; c.beginPath(); c.arc(x, y, 3.3, 0, 7); c.stroke(); c.fill(); L.text(text, at[0], at[1], TINT[g], a, f); const [lon, lat] = this.where(s, q[3], q[4]); L.hits.push({ at: { place: true, name: text, kind: 'o', lon, lat }, box: [min(x - 8, at[0] - 4), at[1] - 13, max(x + 8, at[0] + w + 4), at[1] + 13], z: 3 }); }
      if (peak > 18) { let n = W * H / 7000; const f = `400 13px ${FONT}`; for (const s of this.shown) for (let i = 0; i < s.d.doors.length && n > 0; i++) { const [t, e, q] = s.d.doors[i], p = spot(s, e, q); if (!p || p[2] < 18) continue; const w = L.width(t, f); if (!L.free(p[0] - w / 2 - 4, p[1] - 10, p[0] + w / 2 + 4, p[1] + 10)) continue; n--; L.boxes.push([p[0] - w / 2 - 2, p[1] - 8, p[0] + w / 2 + 2, p[1] + 8]); L.text(t, p[0] - w / 2, p[1], '#e6e2d8', alpha(`${s.k}n${i}`) * .92, f); } }
    }
    this.old = keep;
  }
  /** Longitude and latitude of a spot given in metres from a square's middle. */
  where(s, e, n) { const f = s.q.lat * RAD, q = 1 - .00669438 * sin(f) ** 2; return [s.q.lon + e / (6378137 / sqrt(q) * cos(f)) / RAD, s.q.lat + n / (6378137 * .99330562 / q ** 1.5) / RAD]; }
  /** The spot g metres along a street. */
  midway(P, a, b, g) { let x = P[a * 2], y = P[a * 2 + 1]; for (let i = a + 1; i < b; i++) { const u = P[i * 2], v = P[i * 2 + 1], d = hypot(u - x, v - y); if (g <= d) return [x + (u - x) * g / d, y + (v - y) * g / d]; g -= d; x = u; y = v; } return [x, y]; }
  /** Finds room for w pixels of text around a point of a street (g metres along it): the middle, the angle, and a way to walk along it. */
  along(X, Y, G, N, g, w, text) {
    let i = 1; while (i < N - 1 && G[i] < g) i++; if (!(G[i] > G[i - 1])) return null; const t = (g - G[i - 1]) / (G[i] - G[i - 1]), x = X[i - 1] + (X[i] - X[i - 1]) * t, y = Y[i - 1] + (Y[i] - Y[i - 1]) * t; if (!(x === x && y === y)) return null; const L = [[x, y, 0]];
    for (const dir of [-1, 1]) { let px = x, py = y, s = 0, j = dir < 0 ? i - 1 : i; while (s < w / 2 + 2) { if (j < 0 || j >= N || X[j] !== X[j]) return null; const d = hypot(X[j] - px, Y[j] - py); if (d > .01) { s += d; dir < 0 ? L.unshift([X[j], Y[j], -s]) : L.push([X[j], Y[j], s]); px = X[j]; py = Y[j]; } j += dir; } }
    const find = s => { let k = 1; while (k < L.length - 1 && L[k][2] < s) k++; const a = L[k - 1], b = L[k], u = (s - a[2]) / (b[2] - a[2]); return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, atan2(b[1] - a[1], b[0] - a[0])]; }; const A = find(-w / 2), B = find(w / 2), dx = B[0] - A[0], dy = B[1] - A[1], l = hypot(dx, dy); if (l < w * .8) return null; const back = dx < 0; let off = 0; for (const [a, b, s] of L) if (abs(s) < w / 2) off = max(off, abs((a - A[0]) * dy - (b - A[1]) * dx) / l);
    if (off < 3.2) return { straight: true, x: (A[0] + B[0]) / 2, y: (A[1] + B[1]) / 2, turn: atan2(back ? -dy : dy, abs(dx)), at: s => { const u = .5 + s / w; return [A[0] + dx * u, A[1] + dy * u]; } }; if (!/^[\u0000-\u024f\u0370-\u05ff\u1e00-\u1eff]+$/.test(text)) return null;
    let last = null, bend = 0; for (let k = 1; k < L.length; k++) { if (L[k][2] < -w / 2 || L[k - 1][2] > w / 2) continue; const a = atan2(L[k][1] - L[k - 1][1], L[k][0] - L[k - 1][0]); if (last !== null) { const d = abs(atan2(sin(a - last), cos(a - last))); if (d > .6) return null; bend += d; } last = a; } if (bend > 1.5) return null; return { x, y, at: s => { const q = find(back ? -s : s); return [q[0], q[1], back ? q[2] + PI : q[2]]; } };
  }
}
