// Eclipses, transits, oppositions and close pairings, worked out live from the same positions the picture uses.
import { AU, DAY, C_KMS, TAU, sub, add, mul, dot, cross, len, norm, dFromJdUT, jdFromCalendar, jdUTFromD, calendarFromJd } from './ephemeris.js';

const { sqrt, abs, min, max, PI, asin, atan2 } = Math, DEG = 180 / PI, RS = 695700, RE = 6378.137, RP = 6356.752, RM = 1737.4, RU = 1736.65, SYN = 29.530588853;
export const at = (y, m, d, h = 0, mi = 0, s = 0) => dFromJdUT(jdFromCalendar(y, m, d, h, mi, s));
const wrap = a => a - TAU * Math.round(a / TAU), lonOf = v => atan2(v[1], v[0]), angle = (a, b) => atan2(len(cross(a, b)), dot(a, b));
/** Smallest value of f between a and b (golden section). */
function least(f, a, b, tol = 1e-6) { const g = .381966; let x = a + g * (b - a), w = b - g * (b - a), fx = f(x), fw = f(w); while (b - a > tol) { if (fx < fw) { b = w; w = x; fw = fx; x = a + g * (b - a); fx = f(x); } else { a = x; x = w; fx = fw; w = b - g * (b - a); fw = f(w); } } return (a + b) / 2; }
/** Time near t where the angle f (radians, turning at rate per day) passes zero. */
function cross0(f, t, rate) { for (let k = 0; k < 12; k++) { const s = wrap(f(t)) / rate; t -= s; if (abs(s) < 1e-7) break; } return t; }

export class Events {
  constructor(world) { this.W = world; this.E = world.eph; }
  earth(d) { return this.E._planets(d); }
  vEarth(d) { return mul(sub(this.earth(d + .02).earth, this.earth(d - .02).earth), 1 / .04 / DAY); }

  /* ---------- Sun, Earth and Moon in a line ---------- */
  /** Next (dir 1) or previous (dir -1) new or full Moon. phase: 0 new, π full. */
  syzygy(d, phase, dir = 1) {
    const f = t => { const v = this.earth(t); return lonOf(v.moon) - lonOf(mul(v.earth, -1)) - phase; }; let a = (f(d) % TAU + TAU) % TAU, t = d + (dir > 0 ? (TAU - a) / TAU : -a / TAU) * SYN; t = cross0(f, t, TAU / SYN); if (dir > 0 ? t <= d : t >= d) t = cross0(f, t + dir * SYN, TAU / SYN); return t;
  }
  /** The Moon's shadow axis relative to Earth's centre. */
  shadow(d, vE) { const v = this.earth(d), s = mul(v.earth, -1), m = sub(v.moon, mul(vE, len(v.moon) / C_KMS)), a = norm(sub(m, s)), x = -dot(m, a); return { m, s, a, x, p: add(m, mul(a, x)), D: len(sub(m, s)) }; }
  solarAt(t) {
    const vE = this.vEarth(t), v0 = this.earth(t); if (angle(v0.moon, mul(v0.earth, -1)) * DEG > 1.75) return null; const d = least(t => len(this.shadow(t, vE).p), t - .2, t + .2), { m, s, a, x, p, D } = this.shadow(d, vE), g = len(p), F = this.W.frameAt(this.W.get('earth'), d);
    const um = x => RU - x * (RS - RU) / D, pn = x => RM + x * (RS + RM) / D; if (g > RE + pn(x)) return null; const north = Math.sign(dot(p, F[2])), b = v => [dot(v, F[0]) / RE, dot(v, F[1]) / RE, dot(v, F[2]) / RP], P = b(m), Q = b(a), A = dot(Q, Q), B = dot(P, Q), disc = B * B - A * (dot(P, P) - 1); let type, H, xs = x;
    if (disc > 0) { xs = (-B - sqrt(disc)) / A; H = add(P, mul(Q, xs)); const u = um(xs); type = u > 0 ? (this.umbraAtEnds(d, vE, g, p) > 0 ? 'total' : 'hybrid') : 'annular'; } else { H = norm(b(p)); type = g < RE * .9972 + abs(um(x)) ? (um(x) > 0 ? 'total' : 'annular') : 'partial'; }
    const lon = atan2(H[1], H[0]) * DEG, lat = Math.atan(H[2] / Math.hypot(H[0], H[1]) * RE / RP) * DEG, e = { kind: 'solar', d, type, gamma: north * g / RE, lon, lat, mag: type === 'partial' ? (pn(x) - max(0, g - RE * .9972)) / (pn(x) - um(x)) : (pn(xs) + um(xs)) / (pn(xs) - um(xs)) };
    if (type !== 'partial') e.dur = this.central(e); return e;
  }
  /** Smallest radius of the full shadow (km, negative: too short to reach) where its path begins and ends, at sunrise and sunset. */
  umbraAtEnds(d, vE, g, p) { const v = len(sub(this.shadow(d + .01, vE).p, p)) / .01, h = sqrt(max(0, (RE * .998) ** 2 - g * g)) / v; return min(...[-h, h].map(s => { const q = this.shadow(d + s, vE); return RU - q.x * (RS - RU) / q.D; })); }
  /** Sun and Moon as seen from a place on Earth: separation and angular radii (radians). */
  local(d, lon, lat, vE = this.vEarth(d)) { const v = this.earth(d), F = this.W.frameAt(this.W.get('earth'), d), o = this.site(F, lon, lat), m = sub(sub(v.moon, mul(vE, len(v.moon) / C_KMS)), o), s = sub(mul(v.earth, -1), o); return { sep: angle(m, s), rm: asin(RU / len(m)), rs: asin(RS / len(s)), alt: asin(dot(norm(s), norm(o))) }; }
  site(F, lon, lat) { const e2 = 1 - (RP / RE) ** 2, la = lat / DEG, lo = lon / DEG, N = RE / sqrt(1 - e2 * Math.sin(la) ** 2), c = [N * Math.cos(la) * Math.cos(lo), N * Math.cos(la) * Math.sin(lo), N * (1 - e2) * Math.sin(la)]; return [0, 1, 2].map(i => c[0] * F[0][i] + c[1] * F[1][i] + c[2] * F[2][i]); }
  /** Length of totality or annularity at the point of greatest eclipse, in seconds. */
  central(e) { const vE = this.vEarth(e.d), inside = t => { const q = this.local(t, e.lon, e.lat, vE); return abs(q.rm - q.rs) - q.sep; }, edge = s => { let a = 0, b = s * .012; if (inside(e.d + b) > 0) return b; for (let k = 0; k < 30; k++) { const c = (a + b) / 2; if (inside(e.d + c) > 0) a = c; else b = c; } return a; }; return inside(e.d) > 0 ? (edge(1) - edge(-1)) * DAY : 0; }
  lunarAt(t) {
    const vE = this.vEarth(t), q = d => { const v = this.earth(d), a = norm(v.earth), m = add(v.moon, mul(vE, len(v.moon) / C_KMS)), x = dot(m, a), p = sub(m, mul(a, x)); return { g: len(p), x, D: len(v.earth), z: p[2] }; }, v0 = this.earth(t); if (angle(v0.moon, v0.earth) * DEG > 1.75) return null;
    const d = least(t => q(t).g, t - .2, t + .2), { g, x, D, z } = q(d), U = 1.01 * RE - x * (RS - RE) / D, P = 1.01 * RE + x * (RS + RE) / D, mu = (U + RM - g) / (2 * RM), mp = (P + RM - g) / (2 * RM); if (mp <= 0) return null; const e = { kind: 'lunar', d, type: mu >= 1 ? 'total' : mu > 0 ? 'partial' : 'penumbral', mag: mu > 0 ? mu : mp, umbral: mu, gamma: Math.sign(z) * g / RE };
    const lim = mu > 0 ? U + RM : P + RM, side = s => { let a = 0, b = s * .2; for (let k = 0; k < 30; k++) { const c = (a + b) / 2; if (q(d + c).g < lim) a = c; else b = c; } return a; }; e.start = d + side(-1); e.end = d + side(1); if (mu >= 1) { const l = U - RM, s2 = s => { let a = 0, b = s * .1; for (let k = 0; k < 30; k++) { const c = (a + b) / 2; if (q(d + c).g < l) a = c; else b = c; } return a; }; e.dur = (s2(1) - s2(-1)) * DAY; } return e;
  }
  /** Next or previous eclipse. kind: 'solar' or 'lunar'; keep: which ones count. */
  eclipse(d, kind, dir = 1, keep = () => true) { let t = d; for (let k = 0; k < 400; k++) { t = this.syzygy(t, kind === 'solar' ? 0 : PI, dir); const e = kind === 'solar' ? this.solarAt(t) : this.lunarAt(t); if (e && (dir > 0 ? e.d > d : e.d < d) && keep(e)) return e; t += dir * .5; } return null; }

  /* ---------- planets ---------- */
  geo(id, d) { const v = this.earth(d); let p = sub(v[id], v.earth); const lt = len(p) / C_KMS / DAY; return sub(this.earth(d - lt)[id], v.earth); }
  sunward(d) { return mul(this.earth(d).earth, -1); }
  /** Next time planet and Earth line up on the same side of the Sun. */
  lineUp(id, d) {
    const n = { mercury: 87.969, venus: 224.701, mars: 686.98, jupiter: 4332.59, saturn: 10759.2, uranus: 30688.5, neptune: 60182 }[id], rate = TAU / n - TAU / 365.256, S = TAU / abs(rate), f = t => { const v = this.earth(t); return lonOf(v[id]) - lonOf(v.earth); }; let a = wrap(f(d)), t = d - a / rate; while (t <= d) t += S; t = cross0(f, t, rate); while (t <= d) t = cross0(f, t + S, rate); return t;
  }
  transit(id, d, years = 300) { let t = d; const end = d + years * 365.25, R = id === 'venus' ? 6051.8 : 2439.7; while (t < end) { t = this.lineUp(id, t); const f = x => angle(this.geo(id, x), this.sunward(x)); if (f(t) < .02) { const b = least(f, t - 1.5, t + 1.5), s = f(b), rs = asin(RS / len(this.sunward(b))); if (s < rs + R / len(this.geo(id, b)) && b > d) return { kind: 'transit', id, d: b, sep: s * DEG * 60 }; } t += 20; } return null; }

  /** Everything worth seeing from one date to another, in date order. Yields now and then so the picture keeps moving. */
  async list(d0, d1, tick = () => {}) {
    const out = [], rest = async () => { tick(out); await new Promise(r => setTimeout(r, 0)); };
    for (const kind of ['solar', 'lunar']) { let t = d0; for (;;) { const e = this.eclipse(t, kind); if (!e || e.d > d1) break; if (e.type !== 'penumbral') out.push(e); t = e.d + 5; await rest(); } }
    for (const id of ['mars', 'jupiter', 'saturn']) { let t = this.lineUp(id, d0); while (t < d1) { const near = least(x => len(this.geo(id, x)), t - 15, t + 15, 1e-3); out.push({ kind: 'opposition', id, d: t, km: len(this.geo(id, near)), near }); t = this.lineUp(id, t + 30); } await rest(); }
    for (const id of ['mercury', 'venus']) { const e = this.transit(id, d0, (d1 - d0) / 365.25); if (e && e.d < d1) out.push(e); await rest(); }
    { let t = this.lineUp('venus', d0 - 60); while (t < d1) { for (const [s, name] of [[-1, 'evening'], [1, 'morning']]) { const f = x => -angle(this.geo('venus', x), this.sunward(x)), b = least(f, t + s * 72 - 25, t + s * 72 + 25, 1e-3); if (b > d0 && b < d1) out.push({ kind: 'elongation', id: 'venus', d: b, name, deg: -f(b) * DEG }); } t = this.lineUp('venus', t + 60); } await rest(); }
    const ids = ['mercury', 'venus', 'mars', 'jupiter', 'saturn'], n = Math.ceil(d1 - d0), prev = {}; for (let k = 0; k <= n; k++) {
      const t = d0 + k, v = this.earth(t), g = Object.fromEntries(ids.map(i => [i, sub(v[i], v.earth)])); for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) { const key = ids[i] + ids[j], a = angle(g[ids[i]], g[ids[j]]), h = prev[key] ??= [9, 9]; if (h[1] < a && h[1] < h[0] && h[1] < 1.4 / DEG) { const f = x => angle(this.geo(ids[i], x), this.geo(ids[j], x)), b = least(f, t - 2, t, 1e-4), s = f(b) * DEG, el = angle(this.geo(ids[j], b), this.sunward(b)) * DEG; if (s < 1 && el > 14 && b > d0) out.push({ kind: 'pair', ids: [ids[i], ids[j]], d: b, sep: s, el }); } prev[key] = [h[1], a]; }
      if (k % 60 === 59) await rest();
    }
    for (const b of this.W.list) if (b.comet && b.track) { const o = this.W.orbit(b); if (!(o.e < 1.2)) continue; const nn = sqrt(o.mu / abs(o.a) ** 3) * DAY, T = TAU / nn; let t = this.W.d - o.M / nn; if (o.e < 1) t += T * Math.ceil((d0 - t) / T); if (!(t > d0 - 30 && t < d1 + 30)) continue; const f = x => len(b.track.state(x)[0]), q = least(f, t - 40, t + 40, 1e-3); if (q > d0 && q < d1 && q < b.track.t1) out.push({ kind: 'perihelion', id: b.id, d: q, au: f(q) / AU }); }
    await rest(); return out.sort((a, b) => a.d - b.d);
  }
}
