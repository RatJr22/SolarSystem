// The world: every body, where it is, how it moves and how it is turned.
import { Ephemeris, Track, AU, DAY, TAU, C_KMS, add, sub, mul, dot, cross, len, norm, elementsFromState, positionFromElements, perifocal, deltaT, eqToEcl } from './ephemeris.js';
import * as Rot from './rotation.js';
import { PLANETS, MOONS, MOON_RADII, SMALL, CRAFT, SATS } from './facts.js';

const RAD = Math.PI / 180;
export const slug = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
export const hexToLinear = h => [1, 3, 5].map(i => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
/** Likely width in km of a body known only by its brightness, taking a typical reflectivity for its group. */
export const widthFromH = (H, cls) => 1329 / Math.sqrt({ T: .08, C: .06, J: .07, K: .04, O: .08, M: .12 }[cls] ?? .18) * 10 ** (-H / 5);
/** Colour scaled so that dark and bright worlds both stay readable: mean brightness 0.55·albedo^0.45. */
const tintOf = (hex, albedo) => { const c = hexToLinear(hex), l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], k = 0.55 * Math.max(albedo, 0.03) ** 0.45 / l; return c.map(x => Math.min(1.1, x * k)); };

const GM_SUN = 132712440041.27939;
const TRACK_GM = { sun: GM_SUN, mercury: 22031.868551, venus: 324858.592, earth: 398600.435507, mars: 42828.37362, jupiter: 126686531.9, saturn: 37931206.234, uranus: 5793951.256, neptune: 6835099.97, pluto: 869.61 };
const HELIO = ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto'];

// Faint ring systems: [inner km, outer km, opacity, brightness]
const RINGS = {
  jupiter: { pole: null, tint: '#c9a98c', bands: [[92000, 122500, .012, .5], [122500, 129100, .05, .8], [129100, 182000, .004, .5], [182000, 226000, .002, .5]] },
  uranus: { tint: '#9aa0a4', bands: [[41800, 41875, .3, .5], [42200, 42268, .3, .5], [42535, 42605, .3, .5], [44690, 44746, .5, .5], [45630, 45692, .4, .5], [47165, 47185, .2, .5], [47620, 47634, .5, .5], [48295, 48305, .4, .5], [50020, 50026, .1, .5], [51115, 51183, .9, .6], [66100, 69900, .004, .6], [86000, 103000, .002, .8]] },
  neptune: { tint: '#a89a90', bands: [[40900, 42900, .01, .5], [53140, 53260, .07, .6], [53200, 57200, .01, .5], [57150, 57250, .03, .5], [62912, 62952, .12, .7]] },
  haumea: { tint: '#b8b8b8', bands: [[2252, 2322, .5, .7]] },
  quaoar: { tint: '#a99c90', bands: [[2515, 2525, .1, .6], [4030, 4085, .35, .6]] },
  chariklo: { tint: '#b8b4ae', bands: [[387.5, 394, .4, .8], [403, 406.4, .06, .8]] },
};

export class World {
  constructor(data) {
    this.eph = new Ephemeris(data); Rot.setRotation(data.rotation); this.list = []; this.byId = new Map(); this.tick = 0; this.d = NaN;
    this.muAll = Object.entries(this.eph.gm).reduce((s, [, g]) => s + g, 0);
    const g = this.eph.gm;
    for (const id in PLANETS) {
      const p = PLANETS[id], code = p.sym ?? 10, r = Rot.radiiOf(code), rad = id === 'earth' ? [6378.137, 6378.137, 6356.752] : r;
      this.put({ id, name: p.name, kind: p.kind, type: id === 'sun' ? 'star' : id === 'pluto' ? 'dwarf' : 'planet', code, about: p.about, facts: p.facts, layers: p.layers, color: p.color, albedo: p.alb, rad, R: (rad[0] + rad[1] + rad[2]) / 3,
        gm: id === 'earth' ? this.eph.gmEarth : id === 'pluto' ? 869.3 : id === 'sun' ? g.sun : g[id], parent: id === 'sun' ? null : this.byId.get('sun'), tex: id === 'venus' || id === 'sun' ? null : id, tint: tintOf(p.color, p.alb), moons: [], temp: null });
    }
    for (const id in RINGS) if (this.byId.has(id)) this.byId.get(id).rings = RINGS[id];
    this.byId.get('saturn').rings = { main: true };
    this.addMoons(data.moonlist);
  }
  put(b) { b.idx = this.list.length; b._t = -1; b._vt = -1; b._ft = -1; if (b.parent && b.type === 'moon') b.parent.moons.push(b); this.list.push(b); this.byId.set(b.id, b); return b; }
  get(id) { return this.byId.get(id); }

  addMoons(rows) {
    const TEX = { Moon: 'moon', Io: 'io', Europa: 'europa', Ganymede: 'ganymede', Callisto: 'callisto', Mimas: 'mimas', Enceladus: 'enceladus', Tethys: 'tethys', Dione: 'dione', Rhea: 'rhea', Iapetus: 'iapetus', Hyperion: 'hyperion', Phoebe: 'phoebe', Miranda: 'miranda', Ariel: 'ariel', Umbriel: 'umbriel', Titania: 'titania', Oberon: 'oberon', Triton: 'triton', Charon: 'charon', Phobos: 'phobos', Deimos: 'deimos' };
    const ALB = { Moon: .12, Io: .63, Europa: .67, Ganymede: .43, Callisto: .17, Enceladus: 1.3, Tethys: 1.2, Titan: .22, Triton: .72, Charon: .38, Iapetus: .3 };
    for (const [code, name, planet, rl, gm, , a, e, i, P, year, who] of rows) {
      const parent = this.byId.get(planet.toLowerCase()), t = MOONS[name], pr = Rot.radiiOf(code), known = pr || rl, r = pr ? (pr[0] * pr[1] * pr[2]) ** (1 / 3) : rl ?? MOON_RADII[name] ?? 1.5, color = t?.[0] ?? '#a39b92', x = t?.[2] ?? {};
      let id = slug(name); if (this.byId.has(id)) id = `${id}-${slug(planet)}`;
      const inner = a < (code < 600 ? 3e6 : code < 700 ? 4e6 : 2e6), alb = ALB[name] ?? (code > 600 && code < 700 && inner ? .6 : code > 900 ? .5 : .08);
      this.put({ id, name, kind: `Moon of ${parent.name === 'Moon' ? 'Earth' : parent.name}`, type: 'moon', code, parent, color, albedo: alb, about: t?.[1], layers: x.layers, facts: [x.t && ['Temperature', x.t], x.air && ['Atmosphere', x.air], year && ['Discovered', `${year}${who ? `, by ${who}` : ''}`]].filter(Boolean),
        rad: pr ?? [r, r, r], R: r, estimated: !known, gm: gm || 0, tex: TEX[name] ?? null, tint: tintOf(color, alb), a, e, inc: i, P, irregular: !inner, moons: null, shape: { Phobos: 'phobos', Deimos: 'deimos' }[name] });
    }
    for (const b of this.list) if (b.moons) b.moons.sort((p, q) => q.R - p.R);
  }

  addSmall(tracks, facts) {
    const sun = this.byId.get('sun');
    for (const k in tracks) {
      const s = SMALL[k]; if (!s) continue; const [name, kind, R0, color, about, x = {}] = s, R = parseFloat(String(R0).replace('~', '')), [rot, alb, gm, H] = facts[k] ?? [], comet = kind === 'Comet' || k === '2I' || k === '3I';
      let id = slug(name); if (this.byId.has(id)) id += '-asteroid';
      const ax = x.axes ? mul(x.axes, x.axes[0] < 3 && R > 10 ? R : 1) : [R, R, R], big = R > 200, ALB = alb ?? (comet ? .04 : .09), code = { 1: 2000001, 2: 2000002, 4: 2000004, 16: 2000016, 21: 2000021, 52: 2000052, 253: 2000253, 433: 2000433, 511: 2000511, 2867: 2002867, 25143: 2025143, 243: 2431010, 951: 9511010, '19P': 1000005, '67P': 1000012, '1P': 1000036, '9P': 1000093, '81P': 1000107 }[k];
      const b = this.put({ id, key: k, name, kind, type: kind === 'Dwarf planet' ? 'dwarf' : comet ? 'comet' : 'small', parent: sun, code, about, facts: [], color, albedo: ALB, tint: tintOf(comet ? '#8f8a86' : color, ALB), track: new Track(tracks[k], GM_SUN), R, rad: x.axes ? ax : k === '4' ? [286.3, 278.6, 223.2] : k === '1' ? [487.3, 487.3, 446] : k === '2' ? [284, 266, 224] : [R, R, R], estimated: /~/.test(R0), rotH: rot, gm: gm || 0, H, comet, tex: { 1: 'ceres', 4: 'vesta' }[k] ?? x.tex ?? null, shape: x.shape ?? (big ? null : x.lobes ? 'lobes' : x.axes ? 'axes' : 'lump'), lobes: x.lobes, spin: x.spin ?? (x.pole ? { ra: x.pole[0], dec: x.pole[1], h: rot } : null), notable: true });
      const rg = RINGS[id]; if (rg) b.rings = rg;
    }
    for (const n in SATS) {
      const [pid, R, color, about, k] = SATS[n], parent = this.byId.get(pid), W = k.W, x = norm([-W[1], W[0], 0]); parent.moons ??= [];
      this.put({ id: slug(n), name: n, kind: `Moon of ${parent.name}`, type: 'moon', parent, color, albedo: .1, tint: tintOf(color, .1), about, facts: [], R, rad: [R, R, R], gm: 0, a: k.a, e: Math.hypot(k.k, k.h), P: TAU / k.w, kep: { ...k, x, y: cross(W, x) }, shape: R > 200 ? null : n === 'Dimorphos' ? 'dimorphos' : 'lump' });
    }
  }

  addCraft(all) {
    const sun = this.byId.get('sun');
    for (const name in all) {
      const c = CRAFT[name]; if (!c) continue; const segs = all[name].map(s => ({ tr: new Track(s, TRACK_GM[s.c]), c: s.c, a: s.t, b: s.e, low: s.q, first: s.n }));
      let id = slug(name); if (this.byId.has(id)) id += '-craft';
      const b = this.put({ id, name: name === 'Parker' ? 'Parker Solar Probe' : name === 'Roadster' ? 'Tesla Roadster' : name === 'JWST' ? 'Webb telescope' : name === 'NEAR' ? 'NEAR Shoemaker' : name, short: name, kind: 'Spacecraft', type: 'craft', parent: sun, about: c[2], facts: [['Agency', c[0]], ['Launched', c[1]], ['Status', c[3]]], color: '#e9eef2', albedo: .5, tint: [.7, .72, .75], R: .005, rad: [.005, .005, .005], segs, t0: segs[0].a, t1: segs[segs.length - 1].b, gm: 0 });
      b.visits = segs.filter(s => s.c !== 'sun').map(s => this.closest(s)).filter(v => v);
    }
  }
  /** Height above a world's surface or cloud tops, allowing for its flattening. r: position relative to its centre. */
  height(P, r, d) { const [a, , c] = P.rad, m = dot(norm(r), this.frameAt(P, d)[2]); return len(r) - a * c / Math.sqrt(c * c * (1 - m * m) + a * a * m * m); }
  /** Closest approach within a planet-centred stretch of a flight: [day, distance from the centre, height], found beforehand and stored with the track. first: the first close pass of a craft that stayed. */
  closest(s) { const [t, r, h] = s.low ?? []; return t === undefined ? null : { planet: s.c, t, r, h, arrive: s.first ? s.first[0] : s.a, first: s.first, leave: s.b, orbit: !!s.first, fell: !!s.first && h < 2000 && t > s.b - .01 }; }

  /** Any of the 38,160 catalogued small bodies, made into a full body when someone picks it. */
  beltBody(i, row) {
    const id = `c${i}`; if (this.byId.has(id)) return this.byId.get(id); const [name, a, e, inc, node, peri, M, H, km, cls] = row, { P, Q } = perifocal(inc * RAD, node * RAD, peri * RAD);
    const el = { a: a * AU, e, epoch: 2461200.5 - 2451545, M0: M * RAD, mu: GM_SUN * DAY * DAY, P, Q }, R = Math.max(.01, (km || 2) / 2), KIND = { C: 'Centaur', K: 'Comet', I: 'Inner-belt asteroid', M: 'Main-belt asteroid', A: 'Mars-crossing asteroid', N: 'Near-Earth asteroid', O: 'Outer-belt asteroid', J: 'Jupiter Trojan', T: 'Trans-Neptunian object' };
    return this.put({ id, name, kind: KIND[cls] ?? 'Asteroid', type: cls === 'K' ? 'comet' : 'small', comet: cls === 'K', parent: this.byId.get('sun'), color: cls === 'T' || cls === 'C' ? '#a5715c' : '#a3988a', albedo: .1, tint: tintOf(cls === 'T' ? '#a5715c' : '#a3988a', .1), el, R, rad: [R, R, R], H, estimated: !!row[10], unsized: !km, shape: R > 200 ? null : 'lump', gm: 0, facts: [], belt: i });
  }

  /* ---------- positions (heliocentric, km) ---------- */
  posAt(b, d) {
    switch (b.type) {
      case 'star': return [0, 0, 0];
      case 'planet': return this.eph.planets(d)[b.id];
      case 'moon': return add(this.posAt(b.parent, d), this.relAt(b, d));
      case 'craft': { const s = this.segment(b, d), r = s.tr.state(Math.max(s.a, Math.min(s.b, d)))[0]; return s.c === 'sun' ? r : add(r, this.eph.planets(d)[s.c]); }
      default: return b.id === 'pluto' ? this.eph.planets(d).pluto : b.track ? b.track.state(d)[0] : positionFromElements(b.el, d);
    }
  }
  segment(b, d) { let k = b.segs.length - 1; while (k > 0 && d < b.segs[k].a) k--; return b.segs[k]; }
  exists(b, d) { return b.type !== 'craft' || (d >= b.t0 && d <= b.t1); }

  set(d) { if (d !== this.d) { this.d = d; this.tick++; this.P = this.eph.planets(d); } }
  pos(b) { if (b._t !== this.tick) { b._p = b.type === 'moon' ? add(this.pos(b.parent), this.rel(b)) : this.posAt(b, this.d); b._t = this.tick; } return b._p; }
  /** Moon relative to its planet's centre. */
  rel(b) { if (b._rt !== this.tick) { b._r = this.relAt(b, this.d); b._rt = this.tick; } return b._r; }
  relAt(b, d) {
    if (!b.kep) return this.eph.moonRel(b.code, d); const { a, k, h, l, w, x, y } = b.kep, lam = (l + w * (d - 9496.5)) % TAU; let F = lam;
    for (let i = 0; i < 9; i++) F -= (F - k * Math.sin(F) + h * Math.cos(F) - lam) / (1 - k * Math.cos(F) - h * Math.sin(F));
    const be = 1 / (1 + Math.sqrt(1 - k * k - h * h)), c = Math.cos(F), s = Math.sin(F), X = a * ((1 - h * h * be) * c + h * k * be * s - k), Y = a * ((1 - k * k * be) * s + h * k * be * c - h); return add(mul(x, X), mul(y, Y));
  }
  /** Velocity relative to the parent, km/s. */
  relVel(b) {
    if (b._vt === this.tick) return b._v; let v; const d = this.d;
    if (b.type === 'star') v = [0, 0, 0];
    else if (b.type === 'moon') { const h = Math.max(1e-4, Math.min(.05, b.P / 3000)); v = mul(sub(this.relAt(b, d + h), this.relAt(b, d - h)), 1 / (2 * h * DAY)); }
    else if (b.track) v = mul(b.track.state(d)[1], 1 / DAY);
    else { const h = b.type === 'craft' ? 1e-3 : .02; v = mul(sub(this.posAt(b, d + h), this.posAt(b, d - h)), 1 / (2 * h * DAY)); }
    b._v = v; b._vt = this.tick; return v;
  }
  vel(b) { const v = this.relVel(b); return b.type === 'moon' ? add(v, this.relVel(b.parent)) : v; }

  /** Osculating orbit about the parent, with the point it is drawn around. */
  orbit(b) {
    if (b._ot === this.tick) return b._o; let r, v, mu, centre = null;
    if (b.type === 'moon') { r = this.rel(b); v = this.relVel(b); mu = b.kep ? (TAU / (b.P * DAY)) ** 2 * b.a ** 3 : (b.parent.id === 'pluto' ? 975.5 : this.eph.gm[b.parent.id] && b.irregular ? this.eph.gm[b.parent.id] : b.parent.gm) + b.gm; }
    else {
      const e = this.eph, d = this.d, h = .02, far = !b.track && !b.el ? HELIO.indexOf(b.id) >= 4 : (b.track ? len(this.pos(b)) > 4.5 * AU : b.el.a > 5.5 * AU), key = b.id === 'earth' ? 'emb' : b.id === 'pluto' ? 'plutoBary' : b.id;
      if (this._pv !== this.tick) { this._a = e._planets(d - h); this._b = e._planets(d + h); this._pv = this.tick; }
      if (b.track || b.el) { r = this.pos(b); v = b.track ? b.track.state(d)[1] : mul(sub(positionFromElements(b.el, d + h), positionFromElements(b.el, d - h)), 1 / (2 * h)); }
      else { r = this.P[key]; v = mul(sub(this._b[key], this._a[key]), 1 / (2 * h)); }
      mu = GM_SUN + (b.gm || 0);
      if (far) { centre = this.P.barycentre; r = sub(r, centre); v = sub(v, mul(sub(this._b.barycentre, this._a.barycentre), 1 / (2 * h))); mu = this.muAll; }
      v = mul(v, 1 / DAY);
    }
    const o = elementsFromState(r, v, mu); o.r = r; o.centre = centre; b._o = o; b._ot = this.tick; return o;
  }

  /** Where a body is seen from a point in space, allowing for the time its light takes: position relative to that point, and the moment it is seen at. */
  apparent(b, from) {
    const key = b.type === 'moon' ? b.parent : b, lt = len(sub(this.pos(key), from)) / C_KMS / DAY, d = this.d - lt; let p;
    if (b.type === 'star') p = [0, 0, 0];
    else if (b.type === 'planet') p = sub(this.pos(b), mul(this.vel(b), lt * DAY));
    else if (b.type === 'moon') p = add(key.type === 'planet' ? sub(this.pos(key), mul(this.vel(key), lt * DAY)) : this.posAt(key, d), this.relAt(b, d));
    else p = this.posAt(b, d);
    return { rel: sub(p, from), d };
  }

  /* ---------- orientation: [prime meridian, 90° east, north pole] in ecliptic axes ---------- */
  frame(b) { if (b._ft !== this.tick) { b._f = this.frameAt(b, this.steady(b)); b._ft = this.tick; } return b._f; }
  /** step: days of simulated time per picture, set by the clock. */
  steady(b) {
    if (!(this.step > 0) || b.type === 'moon' || b.type === 'craft') return this.d; const s = b._spin ??= this.spinPeriod(b) || 0; if (!s || Math.abs(s) > this.step * 5) return this.d;
    const y = b._year ??= b.parent ? TAU / Math.sqrt(GM_SUN * DAY * DAY / Math.abs(this.orbit(b).a) ** 3) : 1e9, day = 1 / Math.abs(1 / s - 1 / y); return Math.round(this.d / day) * day;
  }
  frameAt(b, d) {
    if (b.id === 'earth') return Rot.earthFrame(d);
    if (b.type === 'moon') {
      if (b.kep) return Rot.lockedFrame(this.relAt(b, d), sub(this.relAt(b, d + .001), this.relAt(b, d)));
      if (b.code === 301) { if (Math.abs(d) < 5e5) return Rot.iauFrame(301, d); const r = this.eph.moon(d), v = sub(this.eph.moon(d + .01), r); return Rot.lockedFrame(r, v); }
      if (b.code === 609 || b.code === 607) return Rot.iauFrame(b.code, d) ?? this.eph.lockedFrame(b.code, d);
      if (b.irregular || (b.code > 901 && b.code < 906)) { const r = this.eph.moonRel(b.code, d), z = norm(cross(r, sub(this.eph.moonRel(b.code, d + b.P / 200), r))); return this.spin(z, { 902: 43.9, 903: 10.3, 904: 127.4, 905: 77.8, 506: 7.78 }[b.code] ?? 10, d); }
      return this.eph.lockedFrame(b.code, d);
    }
    if (b.id === 'pluto') { const [x, y, z] = this.eph.lockedFrame(901, d); return [mul(x, -1), mul(y, -1), z]; }
    if (b.spin) { const s = b.spin; if (s.ra !== undefined) return Rot.frameFrom(s.ra * RAD, s.dec * RAD, ((s.w0 ?? 0) * RAD + (s.rate ? s.rate * RAD * d : TAU * d * 24 / (s.h || 10))) % TAU); return Rot.spinFrame(s.lon, s.lat, s.h, d); }
    if (b.code) { const f = Rot.iauFrame(b.code, d); if (f) return f; }
    if (b.type === 'craft') return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    if (!b._pole) { const o = b.el ? cross(b.el.P, b.el.Q) : elementsFromState(...b.track.state(0), GM_SUN * DAY * DAY).W; b._pole = o; }
    return this.spin(b._pole, b.rotH || 10, d);
  }
  spin(z, hours, d) { const n = norm(Math.abs(z[2]) > .9999 ? [1, 0, 0] : [-z[1], z[0], 0]), m = cross(z, n), w = TAU * ((d * 24 / hours) % 1), c = Math.cos(w), s = Math.sin(w); return [add(mul(n, c), mul(m, s)), add(mul(m, c), mul(n, -s)), z]; }

  /** Length of one turn relative to the stars, in days (negative: backwards). */
  spinPeriod(b) {
    if (b.type === 'craft') return null; const rate = Rot.spinRate?.(b.code);
    if (b.type === 'moon') { if (b.code === 607) return null; if (b.irregular) return { 506: 7.78 / 24, 609: 9.2735 / 24 }[b.code] ?? null; if (b.code > 901 && b.code < 906) return { 902: 43.9, 903: 10.3, 904: 127.4, 905: 77.8 }[b.code] / 24; return b.P; }
    if (rate) return 360 / rate; if (b.spin?.rate) return 360 / b.spin.rate; if (b.spin?.h) return b.spin.h / 24; return b.rotH ? b.rotH / 24 : null;
  }
}
export { Rot, AU, DAY, C_KMS, RINGS };
