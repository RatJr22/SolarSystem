// Turns one square of OpenStreetMap street data (a vector tile, about 2 km wide) into shapes for the graphics card:
// ground colours, streets, buildings with their heights, and names. Runs beside the page, so that moving stays smooth.
import earcut from './lib/earcut.js';

const { PI, sin, cos, sqrt, atan, sinh, min, max, abs, log2, hypot } = Math, RAD = PI / 180, A = 6378137, E2 = .00669437999014, EXT = 4096;

/** Kinds of ground in the order they are painted. */
export const GROUND = ['land', 'home', 'shop', 'work', 'care', 'farm', 'grass', 'scrub', 'wood', 'wet', 'sand', 'rock', 'ice', 'grave', 'play', 'pitch', 'track', 'apron', 'water', 'pool', 'square', 'pier'];
/** Kinds of line, the most important first. */
export const LINES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'walk', 'path', 'farmtrack', 'rail', 'tram', 'runway', 'taxiway', 'tunnel', 'river', 'stream', 'lift'];
const G = Object.fromEntries(GROUND.map((k, i) => [k, i])), L = Object.fromEntries(LINES.map((k, i) => [k, i]));

const LANDUSE = { residential: 'home', commercial: 'shop', retail: 'shop', industrial: 'work', garages: 'work', railway: 'work', bus_station: 'work', quarry: 'rock', military: 'work', dam: 'work', school: 'care', university: 'care', college: 'care', kindergarten: 'care', library: 'care', hospital: 'care', cemetery: 'grave', pitch: 'pitch', track: 'track', stadium: 'care', playground: 'play', theme_park: 'grass', zoo: 'grass' };
const COVER = { farmland: 'farm', grass: 'grass', wood: 'wood', sand: 'sand', rock: 'rock', ice: 'ice', wetland: 'wet' };
const AREA = { pedestrian: 'square', footway: 'square', platform: 'pier' };

/** Groups of places, for their colour, and the zoom from which the most notable one of a kind may show. */
const POI = {
  food: [16.5, 'restaurant', 'cafe', 'fast_food', 'bar', 'beer', 'ice_cream'], shop: [16.9, 'shop', 'clothing_store', 'grocery', 'bakery', 'butcher', 'alcohol_shop', 'hairdresser', 'laundry', 'car', 'bicycle', 'music', 'fuel'], stay: [16.4, 'lodging', 'campsite'],
  sight: [15.4, 'attraction', 'museum', 'monument', 'castle', 'art_gallery', 'theatre', 'cinema', 'zoo', 'aquarium', 'place_of_worship', 'theme_park', 'lighthouse'], green: [15.7, 'park', 'garden', 'golf', 'playground', 'pitch', 'stadium', 'sports_centre', 'swimming_pool', 'swimming', 'picnic_site', 'dog_park', 'water_park'],
  public: [15.9, 'school', 'college', 'hospital', 'pharmacy', 'doctors', 'dentist', 'police', 'fire_station', 'town_hall', 'library', 'post', 'bank', 'office', 'courthouse', 'prison', 'cemetery', 'veterinary'], travel: [15.2, 'railway', 'bus', 'aerialway', 'ferry_terminal', 'airport', 'harbor', 'aerodrome'] };
const GROUP = {}; for (const g in POI) for (const c of POI[g].slice(1)) GROUP[c] = g;
/** Things too small to name, or later than the rest of their group. */
const LATER = { artwork: 9, post_box: 9, charging_station: 9, subway_entrance: 9, bus_stop: 1.7, stop: 1.7, tram_stop: .8, pitch: 1.6, playground: 1.3, garden: .8, pharmacy: .7, dentist: 2.4, doctors: 2.4, clinic: 2.4, nursing_home: 1.6, bank: .7, office: 1.6, swimming_pool: 1.2, diplomatic: -.6, government: -.4, place_of_worship: .5, books: 1.2, kindergarten: .8, museum: -.2, stadium: -.5, station: -.4, university: -.6, hospital: -.5, attraction: -.2, zoo: -.5, mall: -.8, department_store: -.6, supermarket: -.3 };
const LATIN = /^[\u0000-\u024f\u1e00-\u1eff\u2000-\u206f\u20a0-\u20cf\u2100-\u214f]+$/;
/** The name to show: English if there is one, otherwise in Latin letters, otherwise as written there. */
const called = t => { const e = t['name_en'], l = t['name:latin'], i = t['name_int']; return (e && LATIN.test(e) ? e : l && LATIN.test(l) ? l : i && LATIN.test(i) ? i : t.name ?? e ?? l ?? i ?? '').split(';')[0].trim(); };

/* ---------- reading ---------- */
const TEXT = new TextDecoder();
class Reader {
  constructor(b) { this.b = b; this.p = 0; this.v = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  int() { const b = this.b; let r = 0, m = 1, c; do { c = b[this.p++]; r += (c & 127) * m; m *= 128; } while (c > 127); return r; }
  skip(w) { if (w === 0) this.int(); else if (w === 2) { const n = this.int(); this.p += n; } else this.p += w === 1 ? 8 : 4; }
  text() { const n = this.int(), a = this.p; this.p += n; return TEXT.decode(this.b.subarray(a, a + n)); }
}
/** Calls back with (layer name, features) for the layers that are wanted. A feature is [kind of shape, tags, start of its shape, end]. */
function read(bytes, want) {
  const r = new Reader(bytes), out = {};
  while (r.p < bytes.length) {
    const tag = r.int(); if (tag !== 26) { r.skip(tag & 7); continue; } const end = r.int() + r.p, keys = [], vals = [], raw = []; let name = '', ext = EXT;
    while (r.p < end) {
      const t = r.int(), k = t >> 3; if (k === 1) name = r.text(); else if (k === 2) { const n = r.int(); raw.push(r.p, r.p + n); r.p += n; } else if (k === 3) keys.push(r.text()); else if (k === 5) ext = r.int();
      else if (k === 4) { const e = r.int() + r.p; let v = null; while (r.p < e) { const t = r.int(), k = t >> 3; if (k === 1) v = r.text(); else if (k === 2) { v = r.v.getFloat32(r.p, true); r.p += 4; } else if (k === 3) { v = r.v.getFloat64(r.p, true); r.p += 8; } else if (k === 6) { const n = r.int(); v = n % 2 ? -(n + 1) / 2 : n / 2; } else if (k === 7) v = !!r.int(); else if (k < 6) v = r.int(); else r.skip(t & 7); } vals.push(v); }
      else r.skip(t & 7);
    }
    if (!want.includes(name)) continue; const L = out[name] = { k: EXT / ext, f: [] };
    for (let i = 0; i < raw.length; i += 2) { r.p = raw[i]; const e = raw[i + 1], tags = {}; let type = 0, a = 0, b = 0; while (r.p < e) { const t = r.int(), k = t >> 3; if (k === 2) { const n = r.int() + r.p; while (r.p < n) { const key = keys[r.int()]; tags[key] = vals[r.int()]; } } else if (k === 3) type = r.int(); else if (k === 4) { const n = r.int(); a = r.p; b = r.p += n; } else r.skip(t & 7); } L.f.push([type, tags, a, b]); }
    r.p = end;
  }
  /** Lines or rings of a feature as flat lists x, y, x, y… in 4096ths of the square, y downwards. */
  const shape = ([type, , a, b], k) => { const out = []; let x = 0, y = 0, p = null; r.p = a; while (r.p < b) { const c = r.int(), n = c >> 3, q = c & 7; if (q === 7) continue; for (let i = 0; i < n; i++) { const u = r.int(), v = r.int(); x += u % 2 ? -(u + 1) / 2 : u / 2; y += v % 2 ? -(v + 1) / 2 : v / 2; if (q === 1 && (type !== 1 || !p)) out.push(p = []); p.push(x * k, y * k); } } return out; };
  return { out, shape };
}

/* ---------- shapes ---------- */
const area = p => { let s = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) s += p[j] * p[i + 1] - p[i] * p[j + 1]; return s / 2; };
/** Rings sorted into polygons: each outer ring with the holes that follow it. */
const polygons = R => { const out = []; let first = 0; for (const r of R) { const a = area(r); if (!a) continue; if (!first) first = Math.sign(a); if (Math.sign(a) === first) out.push([r]); else out[out.length - 1]?.push(r); } return out; };
/** Cuts a ring to the square, so that neighbouring squares meet without overlapping. */
const clip = r => {
  let out = false; for (const v of r) if (v < 0 || v > EXT) { out = true; break; } if (!out) return r;
  for (const [axis, lim, up] of [[0, 0, 1], [0, EXT, 0], [1, 0, 1], [1, EXT, 0]]) { const q = [], n = r.length; for (let i = 0, j = n - 2; i < n; j = i, i += 2) { const a = r[j + axis], b = r[i + axis], ia = up ? a >= lim : a <= lim, ib = up ? b >= lim : b <= lim; if (ia !== ib) { const t = (lim - a) / (b - a), o = 1 - axis, w = r[j + o] + (r[i + o] - r[j + o]) * t; axis ? q.push(w, lim) : q.push(lim, w); } if (ib) q.push(r[i], r[i + 1]); } r = q; if (r.length < 6) return []; } return r;
};
/** Triangles of a polygon with holes: [corner list, triangle list]. */
const cut = P => { if (P.length === 1) return [P[0], earcut(P[0])]; const flat = [], holes = []; P.forEach((r, i) => { if (i) holes.push(flat.length / 2); for (const v of r) flat.push(v); }); return [flat, earcut(flat, holes)]; };

/** The height the data gives a building when nobody has recorded one. */
const BLANK = 5;
/** What to use instead: seven tenths of the usual height of the recorded buildings close by, from 5 to 20 m. With known heights hidden, this came closer than a flat 5 m in ten cities out of ten. */
const guess = (known, far) => {
  const N = 24, found = new Float32Array(N * N), K = known.map(b => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, b.h]); return (x, y) => {
    const i = max(0, min(N - 1, Math.floor(x / EXT * N))), j = max(0, min(N - 1, Math.floor(y / EXT * N))), c = j * N + i; if (found[c]) return found[c]; const u = (i + .5) / N * EXT, v = (j + .5) / N * EXT, L = []; for (const [a, b, h] of K) { const d = (a - u) ** 2 + (b - v) ** 2; if (d < far * far) L.push([d, h]); }
    L.sort((a, b) => a[0] - b[0]); const H = L.slice(0, 12).map(l => l[1]).sort((a, b) => a - b); return found[c] = H.length < 4 ? BLANK : max(BLANK, min(20, .7 * H[H.length >> 1]));
  };
};
/** Cells a side in the grid of roof heights, by which the page tells what stands in front of a name. */
export const CELLS = 256;
/** Marks the height of a triangle (corners in 4096ths of the square) in every cell whose middle it covers. */
const stamp = (g, p, i, j, k, h) => {
  const f = CELLS / EXT, ax = p[i * 2] * f - .5, ay = p[i * 2 + 1] * f - .5, bx = p[j * 2] * f - .5, by = p[j * 2 + 1] * f - .5, cx = p[k * 2] * f - .5, cy = p[k * 2 + 1] * f - .5, D = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay); if (!D) return; const y1 = min(CELLS - 1, Math.floor(max(ay, by, cy))), x0 = max(0, Math.ceil(min(ax, bx, cx))), x1 = min(CELLS - 1, Math.floor(max(ax, bx, cx)));
  for (let y = max(0, Math.ceil(min(ay, by, cy))); y <= y1; y++) for (let x = x0; x <= x1; x++) { const u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / D, v = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / D; if (u >= 0 && v >= 0 && u + v <= 1 && g[y * CELLS + x] < h) g[y * CELLS + x] = h; }
};

/** From a place in the square to metres east and north of its middle, on a plane that touches the Earth there. */
export function plane(z, X, Y) {
  const n = 2 ** z, lat = y => atan(sinh(PI * (1 - 2 * (Y + y / EXT) / n))), at = f => { const s = sin(f), N = A / sqrt(1 - E2 * s * s); return [N * cos(f), N * (1 - E2) * s]; }, f0 = lat(EXT / 2), s0 = sin(f0), c0 = cos(f0), [p0, q0] = at(f0), step = 2 * PI / n / EXT, rows = new Map();
  return (x, y) => { let r = rows.get(y); if (!r) rows.set(y, r = at(lat(y))); const a = (x - EXT / 2) * step, c = cos(a); return [r[0] * sin(a), -s0 * (r[0] * c - p0) + c0 * (r[1] - q0)]; };
}

/** Everything the page needs of one square. */
export function build(bytes, z, X, Y) {
  const { out: D, shape } = read(bytes, ['landcover', 'landuse', 'water', 'waterway', 'aeroway', 'transportation', 'transportation_name', 'building', 'housenumber', 'poi']), put = plane(z, X, Y), done = { ends: null };

  // ground colours
  const fill = GROUND.map(() => ({ p: [], t: [] })), paint = (kind, rings) => { const F = fill[G[kind]]; for (const P of polygons(rings)) { const Q = P.map(clip); if (Q[0].length < 6) continue; const [p, t] = cut(Q.filter((r, i) => !i || r.length >= 6)), o = F.p.length / 3; for (let i = 0; i < p.length; i += 2) { const [e, n] = put(p[i], p[i + 1]); F.p.push(e, n, G[kind]); } for (const i of t) F.t.push(o + i); } };
  { const F = fill[0], N = 4; for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) { const [e, n] = put(EXT * i / N, EXT * j / N); F.p.push(e, n, 0); } for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i, b = a + N + 1; F.t.push(a, b, a + 1, a + 1, b, b + 1); } }
  const each = (name, call) => { const S = D[name]; if (S) for (const f of S.f) call(f[1], f[0], () => shape(f, S.k)); };
  each('landuse', (t, type, s) => { const k = LANDUSE[t.class]; if (k && type === 3) paint(k, s()); });
  each('landcover', (t, type, s) => { const k = t.subclass === 'scrub' || t.subclass === 'heath' ? 'scrub' : COVER[t.class]; if (k && type === 3) paint(k, s()); });
  each('water', (t, type, s) => { if (type === 3 && t.brunnel !== 'tunnel') paint(t.class === 'swimming_pool' ? 'pool' : 'water', s()); });

  // streets, rails, runways and streams
  const runs = [], line = (kind, parts) => { const k = L[kind]; for (const p of parts) if (p.length >= 4) runs.push([k, p]); };
  each('aeroway', (t, type, s) => { if (type === 3) paint(t.class === 'aerodrome' ? 'work' : 'apron', s()); else if (type === 2 && (t.class === 'runway' || t.class === 'taxiway')) line(t.class, s()); });
  each('waterway', (t, type, s) => { if (type === 2 && t.brunnel !== 'tunnel') line(t.class === 'river' || t.class === 'canal' ? 'river' : 'stream', s()); });
  each('transportation', (t, type, s) => {
    const c = t.class, u = t.subclass, under = t.brunnel === 'tunnel'; if (type === 3) { if (under || t.indoor || t.level < 0) return; const k = c === 'path' ? AREA[u] : c === 'pier' ? 'pier' : c === 'bridge' ? 'square' : null; if (k) paint(k, s()); return; } if (type !== 2) return;
    if (c === 'path') { if (under || t.indoor || u === 'corridor' || u === 'platform') return; return line(u === 'pedestrian' ? 'walk' : 'path', s()); } if (c === 'rail' || c === 'transit') { if (!under) line(u === 'tram' || u === 'light_rail' ? 'tram' : 'rail', s()); return; }
    if (c === 'track') return line('farmtrack', s()); if (c === 'pier') return line('walk', s()); if (c === 'busway' || c === 'raceway') return line('service', s()); if (c === 'aerialway' || c === 'cable_car' || c === 'gondola') return line('lift', s());
    if (c in L && L[c] < 7) { if (under && c === 'service') return; line(under ? 'tunnel' : c, s()); }
  });
  runs.sort((a, b) => a[0] - b[0]); let n = 0; for (const r of runs) n += r[1].length / 2; const road = new Float32Array(n * 3 + 3), ends = new Int32Array(LINES.length); n = 0; for (const [k, p] of runs) { for (let i = 0; i < p.length; i += 2, n++) { const [e, q] = put(p[i], p[i + 1]); road[n * 3] = e; road[n * 3 + 1] = q; road[n * 3 + 2] = i === p.length - 2 ? 0 : k + 1; } for (let q = k; q < LINES.length; q++) ends[q] = n; }

  // buildings: walls as strips between two corners, roofs as triangles
  const wall = [], wcol = [], roof = [], rcol = [], rt = [], grid = new Uint16Array(CELLS * CELLS), homes = [], wide = put(EXT, 0)[0] - put(0, 0)[0]; let tall = 0;
  each('building', (t, type, s) => {
    if (type !== 3 || t.hide_3d) return; for (const P of polygons(s())) {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; const o = P[0]; for (let i = 0; i < o.length; i += 2) { x0 = min(x0, o[i]); x1 = max(x1, o[i]); y0 = min(y0, o[i + 1]); y1 = max(y1, o[i + 1]); } if (x1 <= 0 || y1 <= 0 || x0 >= EXT || y0 >= EXT) continue; // it stands in the next square
      homes.push({ P, x0, x1, y0, y1, h: t.render_height ?? BLANK, low: t.render_min_height ?? 0, colour: t.colour });
    }
  });
  const usual = guess(homes.filter(b => b.h !== BLANK), 400 / wide * EXT), room = 30 / wide ** 2 * EXT ** 2;
  for (const { P, x0, x1, y0, y1, h, low, colour } of homes) {
    const h1 = h !== BLANK || low || abs(area(P[0])) < room ? max(h, 2.5) : usual((x0 + x1) / 2, (y0 + y1) / 2), h0 = min(low, h1 - .5), m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colour ?? ''), own = m && m.slice(1).map(x => parseInt(x, 16)); tall = max(tall, h1); {
      const v = ((x0 * 73 + y0 * 151 + x1 * 37) % 64 + 64) % 64, c = own ? [...own, v * 2 + 129] : [0, 0, 0, v * 2]; // brightness varies a little, so that neighbours can be told apart; above 128: its own colour is known
      const [p, tri] = cut(P), b = roof.length / 3; for (let i = 0; i < p.length; i += 2) { const [e, q] = put(p[i], p[i + 1]); roof.push(e, q, h1); rcol.push(...c); } for (const i of tri) rt.push(b + i); for (let i = 0; i < tri.length; i += 3) stamp(grid, p, tri[i], tri[i + 1], tri[i + 2], Math.round(h1 * 10));
      P.forEach((r, k) => { const turn = area(r) > 0 === !k, N = r.length; for (let i = 0, j = N - 2; i < N; j = i, i += 2) { const ax = r[j], ay = r[j + 1], bx = r[i], by = r[i + 1]; if (ax === bx && ay === by || ax === bx && (ax < 0 || ax > EXT) || ay === by && (ay < 0 || ay > EXT)) continue; const a = put(ax, ay), d = put(bx, by); turn ? wall.push(...a, ...d, h0, h1) : wall.push(...d, ...a, h0, h1); wcol.push(...c); } });
    }
  }

  // names: along the streets, at places of interest, and house numbers
  const pts = [], ways = [], RANK = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, minor: 5, service: 6, path: 7, track: 7 };
  each('transportation_name', (t, type, s) => { const text = called(t), k = t.subclass === 'pedestrian' ? 5 : RANK[t.class]; if (!text || type !== 2 || k === undefined || t.indoor || t.subclass === 'platform' || t.subclass === 'corridor') return; for (const p of s()) { const a = pts.length / 2; let e0 = 1e9, e1 = -1e9, n0 = 1e9, n1 = -1e9, len = 0, o = null; for (let i = 0; i < p.length; i += 2) { const q = put(p[i], p[i + 1]); if (o) len += hypot(q[0] - o[0], q[1] - o[1]); o = q; pts.push(q[0], q[1]); e0 = min(e0, q[0]); e1 = max(e1, q[0]); n0 = min(n0, q[1]); n1 = max(n1, q[1]); } ways.push([text, k, a, pts.length / 2, len, (e0 + e1) / 2, (n0 + n1) / 2, hypot(e1 - e0, n1 - n0) / 2]); } });
  ways.sort((a, b) => a[1] - b[1] || b[4] - a[4]);
  const spots = []; each('poi', (t, type, s) => { const g = GROUP[t.class]; if (!g || type !== 1 || t.indoor) return; const text = called(t); if (!text || text.length > 60) return; const late = LATER[t.subclass] ?? LATER[t.class] ?? 0; if (late > 8) return; const p = s()[0]; if (!p || p[0] < 0 || p[1] < 0 || p[0] >= EXT || p[1] >= EXT) return; spots.push([text, g, Math.round((POI[g][0] + late + min(3, log2(max(1, t.rank ?? 99)) * .36)) * 100) / 100, ...put(p[0], p[1])]); }); spots.sort((a, b) => a[2] - b[2]);
  const doors = []; each('housenumber', (t, type, s) => { if (type !== 1 || !t.housenumber) return; const p = s()[0]; if (!p || p[0] < 0 || p[1] < 0 || p[0] >= EXT || p[1] >= EXT) return; doors.push([`${t.housenumber}`.split(';')[0].slice(0, 9), ...put(p[0], p[1])]); });

  let fv = 0, ft = 0; for (const F of fill) { fv += F.p.length; ft += F.t.length; } const fp = new Float32Array(fv), fi = new Uint32Array(ft); let o = 0, q = 0; for (const F of fill) { const b = o / 3; fp.set(F.p, o); o += F.p.length; for (const i of F.t) fi[q++] = b + i; }
  return { fp, fi, road, ends, wall: new Float32Array(wall), wcol: new Uint8Array(wcol), roof: new Float32Array(roof), rcol: new Uint8Array(rcol), rt: new Uint32Array(rt), grid, tall, pts: new Float32Array(pts), ways, spots, doors };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) self.onmessage = e => { const { id, bytes, z, x, y } = e.data; try { const d = build(new Uint8Array(bytes), z, x, y); self.postMessage({ id, d }, [d.fp, d.fi, d.road, d.ends, d.wall, d.wcol, d.roof, d.rcol, d.rt, d.pts, d.grid].map(a => a.buffer)); } catch (err) { self.postMessage({ id, error: String(err) }); } };
