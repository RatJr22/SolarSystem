// Ephemeris engine: where everything is, at any time.
//
// Units: kilometres. Axes: ecliptic and equinox of J2000.0 (x towards the equinox, z towards ecliptic north).
// Time argument "d": days of Barycentric Dynamical Time since J2000.0 (2000 Jan 1, 12:00).
//
// Sources
//   Mercury, Venus, Earth-Moon barycentre, Mars   VSOP87A series (Bretagnon & Francou 1988), with a small
//                                                 secular longitude correction fitted to JPL DE441
//   Jupiter, Saturn, Uranus, Neptune, Pluto       Chebyshev polynomials fitted to JPL DE441
//   The Moon                                      ELP/MPP02 series (Chapront & Francou 2003)
//   Every other moon                              frequency analysis of JPL's satellite ephemerides
//   Notable asteroids and comets, spacecraft      JPL Horizons trajectories, as Kepler arcs joined with cubic corrections

export const AU = 149597870.7;            // km
export const C_KMS = 299792.458;          // km/s
export const DAY = 86400;                 // s
export const TAU = Math.PI * 2;
export const J2000 = 2451545.0;           // Julian date of the epoch
const { sin, cos, sqrt, abs, floor, atan2, PI } = Math;

/* ---------- calendar and time scales ---------- */

/** Julian date from a calendar date (Julian calendar before 15 Oct 1582, Gregorian after). Astronomical years: 0 = 1 BC. */
export function jdFromCalendar(y, m, day, h = 0, mi = 0, s = 0) {
  const greg = y > 1582 || (y === 1582 && (m > 10 || (m === 10 && day >= 15)));
  let Y = y, M = m;
  if (M <= 2) { Y -= 1; M += 12; }
  const B = greg ? 2 - floor(Y / 100) + floor(floor(Y / 100) / 4) : 0;
  return floor(365.25 * (Y + 4716)) + floor(30.6001 * (M + 1)) + day + B - 1524.5 + (h + mi / 60 + s / 3600) / 24;
}

export function calendarFromJd(jd) {
  const j = jd + 0.5, Z = floor(j), F = j - Z;
  let A = Z;
  if (Z >= 2299161) { const a = floor((Z - 1867216.25) / 36524.25); A = Z + 1 + a - floor(a / 4); }
  const B = A + 1524, C = floor((B - 122.1) / 365.25), D = floor(365.25 * C), E = floor((B - D) / 30.6001);
  const day = B - D - floor(30.6001 * E), m = E < 14 ? E - 1 : E - 13, y = m > 2 ? C - 4716 : C - 4715;
  let sec = F * 86400;
  const h = floor(sec / 3600); sec -= h * 3600;
  const mi = floor(sec / 60); sec -= mi * 60;
  return { y, m, day, h, mi, s: sec };
}

let DT_Y = [2000], DT_V = [63.83];
export function setDeltaT(table) { [DT_Y, DT_V] = table; }

/** TT − UT in seconds for a decimal year (table: IERS and Stephenson, Morrison & Hohenkerk). */
export function deltaT(year) {
  const Y = DT_Y, V = DT_V, n = Y.length;
  if (year <= Y[0]) return V[0];
  if (year >= Y[n - 1]) return V[n - 1];
  let a = 0, b = n - 1;
  while (b - a > 1) { const c = (a + b) >> 1; if (Y[c] <= year) a = c; else b = c; }
  return V[a] + (V[b] - V[a]) * (year - Y[a]) / (Y[b] - Y[a]);
}

/** Universal-time Julian date → d (TDB days since J2000). */
export function dFromJdUT(jd) {
  const yr = 2000 + (jd - J2000) / 365.25, tt = jd - J2000 + deltaT(yr) / DAY;
  return tt + 0.001657 * sin(628.3076 * tt / 36525 + 6.2401) / DAY;
}
export function jdUTFromD(d) {
  const tt = d - 0.001657 * sin(628.3076 * d / 36525 + 6.2401) / DAY;
  return tt + J2000 - deltaT(2000 + tt / 365.25) / DAY;
}

/* ---------- small vector helpers (plain arrays) ---------- */

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = a => Math.hypot(a[0], a[1], a[2]);
export const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

const EPS = 84381.448 / 3600 * PI / 180, CE = cos(EPS), SE = sin(EPS);
/** ICRF equatorial → J2000 ecliptic and back. */
export const eqToEcl = v => [v[0], CE * v[1] + SE * v[2], -SE * v[1] + CE * v[2]];
export const eclToEq = v => [v[0], CE * v[1] - SE * v[2], SE * v[1] + CE * v[2]];

/* ---------- Kepler ---------- */

/** Eccentric anomaly for an ellipse; Danby's start and fourth-order steps converge for every eccentricity below 1. */
function solveE(M, e) {
  M -= TAU * Math.round(M / TAU);
  let E = M + 0.85 * e * Math.sign(M || 1);
  for (let k = 0; k < 40; k++) {
    const s = e * sin(E), c = e * cos(E), f = E - s - M, f1 = 1 - c, d1 = -f / f1, d2 = -f / (f1 + d1 * s / 2), d3 = -f / (f1 + d2 * s / 2 + d2 * d2 * c / 6);
    E += d3; if (abs(d3) < 1e-14 * (1 + abs(E))) break;
  }
  return E;
}
/** The same for a hyperbola. The function is convex on each side of zero, so Newton's method from the outside cannot run away. */
function solveF(M, e) {
  const m = abs(M); let F = Math.min(Math.asinh(m / e) + 1.9, Math.max(Math.asinh(m / (e - 1 > 1e-9 ? e - 1 : 1e-9)), 1e-12), Math.cbrt(6 * m / e));
  for (let k = 0; k < 80; k++) { const d = (e * Math.sinh(F) - F - m) / (e * Math.cosh(F) - 1); F -= d; if (!(abs(d) > 1e-15 * (1 + F))) break; }
  return M < 0 ? -F : F;
}

/** Two-body propagation of a state vector (universal variables, Stumpff functions). Works for any eccentricity. */
export function kepler(r0, v0, dt, mu) {
  if (dt === 0) return [r0.slice(), v0.slice()];
  const R = len(r0), v2 = dot(v0, v0), rv = dot(r0, v0), alpha = 2 / R - v2 / mu, sm = sqrt(mu);
  let x;                                                         // first the answer from Kepler's own equation, then polished below
  if (alpha * R > 1e-7) {
    const n = sm * alpha * sqrt(alpha), ec = 1 - R * alpha, es = rv * sqrt(alpha) / sm, e = Math.hypot(ec, es), E0 = atan2(es, ec);
    dt = dt % (TAU / n);                                         // whole revolutions do not matter
    const M = E0 - es + n * dt, turns = TAU * Math.round(M / TAU);
    x = (solveE(M, e) + turns - E0) / sqrt(alpha);
  } else if (alpha * R < -1e-7) {
    const b = sqrt(-alpha), ec = 1 - R * alpha, es = rv * b / sm, e = sqrt(Math.max(1, (ec - es) * (ec + es))), F0 = Math.asinh(es / e);
    x = (solveF(es - F0 + sm * b * b * b * dt, e) - F0) / b;
  } else {                                                       // parabola: Barker's equation
    const h2 = R * R * v2 - rv * rv, p = h2 / mu, t0 = rv / (sm * sqrt(p)), B = 3 * sm * dt / (p * sqrt(p)) + t0 * (3 + t0 * t0), k = Math.cbrt(B / 2 + sqrt(1 + B * B / 4));
    x = sqrt(p) * (k - 1 / k - t0);
  }
  let C = 0, S = 0, r = R, psi = 0;
  for (let k = 0; k < 12; k++) {
    psi = x * x * alpha;
    if (psi > 1e-2) { const q = sqrt(psi); C = (1 - cos(q)) / psi; S = (q - sin(q)) / (psi * q); }
    else if (psi < -1e-2) { const q = sqrt(-psi); C = (1 - Math.cosh(q)) / psi; S = (Math.sinh(q) - q) / (-psi * q); }
    else { C = 0.5 - psi / 24 * (1 - psi / 30 * (1 - psi / 56 * (1 - psi / 90))); S = (1 - psi / 20 * (1 - psi / 42 * (1 - psi / 72 * (1 - psi / 110)))) / 6; }
    r = x * x * C + rv / sm * x * (1 - psi * S) + R * (1 - psi * C);
    const f = x * x * x * S + rv / sm * x * x * C + R * x * (1 - psi * S) - sm * dt;
    const step = f / r; x -= step;                               // Newton: already within rounding of the answer
    if (!(abs(step) > 1e-14 * abs(x))) break;
  }
  const f = 1 - x * x / R * C, g = dt - x * x * x / sm * S, fd = sm / (r * R) * x * (psi * S - 1), gd = 1 - x * x / r * C;
  return [[f * r0[0] + g * v0[0], f * r0[1] + g * v0[1], f * r0[2] + g * v0[2]],
          [fd * r0[0] + gd * v0[0], fd * r0[1] + gd * v0[1], fd * r0[2] + gd * v0[2]]];
}

/** Classical elements (angles in radians) from a state vector. */
export function elementsFromState(r, v, mu) {
  const R = len(r), v2 = dot(v, v), h = cross(r, v), H = len(h), a = 1 / (2 / R - v2 / mu);
  const ev = sub(mul(cross(v, h), 1 / mu), mul(r, 1 / R)), e = len(ev), i = Math.acos(Math.max(-1, Math.min(1, h[2] / H)));
  const n = [-h[1], h[0], 0], N = len(n);
  const node = N > 1e-12 * H ? atan2(n[1], n[0]) : 0, P = e > 1e-12 ? mul(ev, 1 / e) : mul(r, 1 / R), W = mul(h, 1 / H), Q = cross(W, P);
  const nx = [cos(node), sin(node), 0], w = atan2(dot(cross(nx, P), W), dot(nx, P)), nu = atan2(dot(r, Q), dot(r, P));
  let M;
  if (e < 1) { const E = atan2(sqrt(1 - e * e) * sin(nu), e + cos(nu)); M = E - e * sin(E); }
  else { const F = 2 * Math.atanh(Math.max(-0.9999999, Math.min(0.9999999, sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2)))); M = e * Math.sinh(F) - F; }
  return { a, e, i, node: (node + TAU) % TAU, w: (w + TAU) % TAU, nu, M, P, Q, W, q: H * H / mu / (1 + e), mu };
}

/** Position from classical elements at time d (angles in radians, epoch in d, a in km). */
export function positionFromElements(el, d) {
  const n = el.n ?? sqrt(el.mu / abs(el.a) ** 3), M = el.M0 + n * (d - el.epoch), e = el.e;
  let x, y;
  if (e < 1) {
    let m = M % TAU; if (m > PI) m -= TAU; if (m < -PI) m += TAU;
    let E = m + e * sin(m) / (1 - sin(m + e) + sin(m));
    for (let k = 0; k < 30; k++) { const dE = (E - e * sin(E) - m) / (1 - e * cos(E)); E -= dE; if (abs(dE) < 1e-12) break; }
    x = el.a * (cos(E) - e); y = el.a * sqrt(1 - e * e) * sin(E);
  } else {
    let F = Math.asinh(M / e);
    for (let k = 0; k < 50; k++) { const dF = (e * Math.sinh(F) - F - M) / (e * Math.cosh(F) - 1); F -= dF; if (abs(dF) < 1e-12) break; }
    const a = abs(el.a); x = a * (e - Math.cosh(F)); y = a * sqrt(e * e - 1) * Math.sinh(F);
  }
  const { P, Q } = el;
  return [x * P[0] + y * Q[0], x * P[1] + y * Q[1], x * P[2] + y * Q[2]];
}
export function perifocal(i, node, w) {
  const co = cos(node), so = sin(node), cw = cos(w), sw = sin(w), ci = cos(i), si = sin(i);
  return { P: [co * cw - so * sw * ci, so * cw + co * sw * ci, sw * si], Q: [-co * sw - so * cw * ci, -so * sw + co * cw * ci, cw * si] };
}

/* ---------- the engine ---------- */

const INNER = ['mercury', 'venus', 'emb', 'mars'];
const OUTER = ['jupiter', 'saturn', 'uranus', 'neptune', 'pluto'];
const GMID = { mercury: 1, venus: 2, emb: 3, mars: 4, jupiter: 5, saturn: 6, uranus: 7, neptune: 8, pluto: 9, sun: 10 };

export class Ephemeris {
  constructor({ planets, outer, moons = {} }) {
    setDeltaT(planets.dt);
    this.gm = {}; for (const [k, i] of Object.entries(GMID)) this.gm[k] = planets.gm[i];
    this.gmMoon = planets.gm[301]; this.gmEarth = planets.gm[399];
    this.moonShare = this.gmMoon / this.gm.emb;                   // Moon's share of the Earth-Moon mass
    this.rot = planets.rot; this.off = planets.off;
    this.vs = {};
    for (const p of INNER) this.vs[p] = { s: planets.planets[p].s.map(c => c.map(a => Float64Array.from(a))), c: planets.planets[p].c };
    this.sets = [outer];
    this.elp = planets.moon;
    this.moonModels = moons;                                       // code → packed model
    for (const m of Object.values(moons)) prepareMoon(m);
    this._cache = { d: NaN };
    const inv = INNER.reduce((s, p) => s + this.gm[p], this.gm.sun);
    this._inv = 1 / inv;
  }

  /** Wider-span outer-planet file, for dates outside 1550–2700. */
  addOuter(set) { this.sets.push(set); this._cache.d = NaN; }
  covers(d) { return this.sets.some(s => d >= s.t0 && d <= s.t1); }

  _inner(p, d) {
    const T = d / 365250, { s, c } = this.vs[p], v = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      let tp = 1, sum = 0;
      for (const a of s[i]) {
        let q = 0;
        for (let k = 0; k < a.length; k += 3) q += a[k] * cos(a[k + 1] + a[k + 2] * T);
        sum += tp * q; tp *= T;
      }
      v[i] = sum * 1e-10 * AU;
    }
    const R = this.rot;
    const x = R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2], y = R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2], z = R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2];
    let g = 0; for (let k = c.length - 1; k >= 0; k--) g = g * T + c[k];
    const cg = cos(g), sg = sin(g);
    return [x * cg - y * sg, x * sg + y * cg, z];
  }

  _outer(d) {
    let set = this.sets.find(s => d >= s.t0 && d <= s.t1);
    if (!set) { set = this.sets[this.sets.length - 1]; d = Math.max(set.t0, Math.min(set.t1, d)); }
    const out = {};
    for (const p of OUTER) {
      const b = set.bodies[p], u = (d - set.t0) / b.seg, k = Math.min(b.c.length - 1, floor(u)), x = 2 * (u - k) - 1, r = [0, 0, 0];
      for (let i = 0; i < 3; i++) {
        const c = b.c[k][i]; let b1 = 0, b2 = 0;
        for (let j = c.length - 1; j > 0; j--) { const t = 2 * x * b1 - b2 + c[j]; b2 = b1; b1 = t; }
        r[i] = (x * b1 - b2 + c[0]) * set.unit;
      }
      out[p] = r;
    }
    return out;
  }

  /** Shift of the Sun (up to 146 km) caused by Eris, Haumea, Makemake and the other distant bodies in JPL's model. */
  _distantPull(d) {
    const { np, w, c } = this.off, T = Math.max(-5, Math.min(5, d / 365250)), r = [0, 0, 0]; let tp = 1, k = 0;
    const put = f => { const q = c[k++]; r[0] += f * q[0]; r[1] += f * q[1]; r[2] += f * q[2]; };
    for (let i = 0; i < np; i++) { put(tp); tp *= T; }
    for (const f of w) { put(cos(f * T)); put(sin(f * T)); }
    return r;
  }

  /** The Moon relative to Earth's centre. */
  moon(d) {
    const T = d / 36525, E = this.elp, A = E.arg, n = A.length, a = this._arg ??= new Float64Array(n);
    for (let i = 0; i < n; i++) { const p = A[i]; a[i] = (((p[4] * T + p[3]) * T + p[2]) * T + p[1]) * T + p[0]; }
    const w = E.W1, q = [(((w[4] * T + w[3]) * T + w[2]) * T + w[1]) * T + w[0], 0, 0];
    for (const [c, p, rows] of E.terms) {
      let s = 0;
      for (const t of rows) { let ph = t[1]; for (let k = 2; k < t.length; k += 2) ph += t[k + 1] * a[t[k]]; s += t[0] * sin(ph); }
      q[c] += s * T ** p;
    }
    const r = q[2] * 384747.961370173 / 384747.980674318, x = r * cos(q[0]) * cos(q[1]), y = r * sin(q[0]) * cos(q[1]), z = r * sin(q[1]);
    const P = ((((0.463486e-14 * T - 0.2507948e-11) * T - 0.5417367e-9) * T + 0.47020439e-6) * T + 0.10180391e-4) * T;
    const Q = ((((-0.320334e-14 * T - 0.1371808e-11) * T + 0.1265417e-8) * T + 0.12372674e-6) * T - 0.113469002e-3) * T, S = sqrt(1 - P * P - Q * Q);
    return [(1 - 2 * P * P) * x + 2 * P * Q * y + 2 * P * S * z, 2 * P * Q * x + (1 - 2 * Q * Q) * y - 2 * Q * S * z, -2 * P * S * x + 2 * Q * S * y + (1 - 2 * P * P - 2 * Q * Q) * z];
  }

  /** Heliocentric positions of all planets, the Moon (geocentric) and the solar-system barycentre (heliocentric). */
  planets(d) {
    const c = this._cache; if (c.d === d) return c.v;
    const v = this._planets(d); this._cache = { d, v }; return v;
  }
  _planets(d) {
    const o = this._outer(d), v = {}, g = this.gm; let sx = 0, sy = 0, sz = 0;
    for (const p of INNER) { const r = v[p] = this._inner(p, d); sx += g[p] * r[0]; sy += g[p] * r[1]; sz += g[p] * r[2]; }
    for (const p of OUTER) { const r = o[p]; sx += g[p] * r[0]; sy += g[p] * r[1]; sz += g[p] * r[2]; }
    const sun = this._distantPull(d);                                   // Sun relative to the barycentre
    sun[0] -= sx * this._inv; sun[1] -= sy * this._inv; sun[2] -= sz * this._inv;
    for (const p of OUTER) v[p] = sub(o[p], sun);
    v.barycentre = mul(sun, -1);
    v.moon = this.moon(d);
    v.earth = sub(v.emb, mul(v.moon, this.moonShare));
    v.sun = [0, 0, 0];
    // Pluto's own centre circles the Pluto-Charon balance point
    if (this.moonModels[901]) { const ch = this.moonRaw(901, d); v.plutoBary = v.pluto; v.pluto = sub(v.pluto, mul(ch, 0.108743)); }
    return v;
  }

  /** Position of a moon relative to its orbit's centre as fitted (see moonRel for planet-centred). */
  moonRaw(code, d) { return evalMoon(this.moonModels[code], d); }

  lockedFrame(code, d) {
    const [x, y, z] = lockedToOrbit(this.moonModels[code], d);
    // map convention: for Uranus's moons and Triton, north is the pole on the Sun's north side, so they spin backwards
    return (code > 700 && code < 800) || code === 801 ? [x, mul(y, -1), mul(z, -1)] : [x, y, z];
  }

  /** Position of a moon relative to the centre of its planet. */
  moonRel(code, d) {
    if (code === 301) return this.moon(d);
    const m = this.moonModels[code], r = evalMoon(m, d);
    if (m.bary) { const ch = evalMoon(this.moonModels[901], d), k = 0.108743; return [r[0] + ch[0] * k, r[1] + ch[1] * k, r[2] + ch[2] * k]; }
    return r;
  }
}

/* ---------- moons: equinoctial elements as sums of sinusoids ---------- */

function prepareMoon(m) {
  const [x, y, z] = m.k, l = Math.hypot(x, y) || 1;                // reference-plane pole, equatorial axes
  const X = [-y / l, x / l, 0];                                    // where that plane crosses the equator
  m.X = eqToEcl(X); m.K = eqToEcl(m.k); m.Y = eqToEcl(cross(m.k, X));
  for (const k of ['L', 'A', 'Z', 'S']) m[k] = Float64Array.from(m[k] || []);
}

/** Orientation of a tidally locked moon: turns steadily with its mean orbital motion, pole along the orbit's axis. */
function lockedToOrbit(m, d) {
  const t = d - m.t0, x = t / m.half, xc = x > 1 ? 1 : x < -1 ? -1 : x, L = m.L, S = m.S;
  let lam = m.l0 + m.n * t + m.l1 * x + m.l2 * (xc * xc + 2 * xc * (x - xc));
  // only slow changes of the orbit carry the spin along with them
  for (let i = 0; i < L.length; i += 3) if (abs(L[i]) < 0.02 * m.n) { const p = L[i] * t; lam += L[i + 1] * cos(p) + L[i + 2] * sin(p); }
  let q = m.s ? m.s[0] + m.s[2] * xc : 0, s = m.s ? m.s[1] + m.s[3] * xc : 0;
  for (let i = 0; i < S.length; i += 3) { const p = S[i] * t, c = cos(p), sn = sin(p); q += S[i + 1] * c - S[i + 2] * sn; s += S[i + 1] * sn + S[i + 2] * c; }
  const ci = sqrt(Math.max(0, 1 - q * q - s * s)), f = [1 - 2 * s * s, 2 * s * q, -2 * ci * s], g = [2 * s * q, 1 - 2 * q * q, 2 * ci * q], c = -cos(lam), sn = -sin(lam);
  const out = v => [0, 1, 2].map(i => v[0] * m.X[i] + v[1] * m.Y[i] + v[2] * m.K[i]);
  const X = out([f[0] * c + g[0] * sn, f[1] * c + g[1] * sn, f[2] * c + g[2] * sn]), Z = out(cross(f, g)); return [X, cross(Z, X), Z];
}

function evalMoon(m, d) {
  const t = d - m.t0, x = t / m.half, xc = x > 1 ? 1 : x < -1 ? -1 : x;
  // beyond the fitted span the quadratic continues along its tangent
  let lam = m.l0 + m.n * t + m.l1 * x + m.l2 * (xc * xc + 2 * xc * (x - xc));
  const L = m.L, A = m.A, Z = m.Z, S = m.S;
  for (let i = 0; i < L.length; i += 3) { const p = L[i] * t; lam += L[i + 1] * cos(p) + L[i + 2] * sin(p); }
  let a = 1; for (let i = 0; i < A.length; i += 3) { const p = A[i] * t; a += A[i + 1] * cos(p) + A[i + 2] * sin(p); }
  a *= m.a;
  let k = 0, h = 0, q = m.s ? m.s[0] + m.s[2] * xc : 0, s = m.s ? m.s[1] + m.s[3] * xc : 0;
  for (let i = 0; i < Z.length; i += 3) { const p = Z[i] * t, c = cos(p), sn = sin(p); k += Z[i + 1] * c - Z[i + 2] * sn; h += Z[i + 1] * sn + Z[i + 2] * c; }
  if (m.c) { const c = cos(lam), sn = sin(lam); k += m.c[0] * c - m.c[1] * sn; h += m.c[0] * sn + m.c[1] * c; }
  for (let i = 0; i < S.length; i += 3) { const p = S[i] * t, c = cos(p), sn = sin(p); q += S[i + 1] * c - S[i + 2] * sn; s += S[i + 1] * sn + S[i + 2] * c; }
  let e2 = k * k + h * h; if (e2 > 0.95) { const f = sqrt(0.95 / e2); k *= f; h *= f; e2 = 0.95; }
  lam %= TAU;
  let F = lam + k * sin(lam) - h * cos(lam);
  for (let j = 0; j < 14; j++) { const c = cos(F), sn = sin(F), dF = (F - k * sn + h * c - lam) / (1 - k * c - h * sn); F -= dF; if (abs(dF) < 1e-11) break; }
  const be = 1 / (1 + sqrt(1 - e2)), c = cos(F), sn = sin(F);
  const X = a * ((1 - h * h * be) * c + h * k * be * sn - k), Y = a * ((1 - k * k * be) * sn + h * k * be * c - h), ci = sqrt(Math.max(0, 1 - q * q - s * s));
  const u = (1 - 2 * s * s) * X + 2 * s * q * Y, v = 2 * s * q * X + (1 - 2 * q * q) * Y, w = 2 * ci * (q * Y - s * X);
  const a1 = m.X, a2 = m.Y, a3 = m.K;
  return [u * a1[0] + v * a2[0] + w * a3[0], u * a1[1] + v * a2[1] + w * a3[1], u * a1[2] + v * a2[2] + w * a3[2]];
}

/* ---------- trajectories stored as nodes (small bodies, spacecraft) ---------- */

/** A trajectory as a chain: each node is the Kepler arc from the previous node plus a small stored correction. */
export class Track {
  /** c: { t start day, s [x,y,z,vx,vy,vz], u [km, km/day, day units], d [dt,dx,dy,dz,dvx,dvy,dvz, …] }; gm in km³/s². */
  constructor(c, gm) {
    this.mu = gm * DAY * DAY; this.t0 = c.t; const [pu, vu, tu] = c.u, D = c.d, n = D.length / 7;
    const T = this.T = new Float64Array(n + 1), S = this.S = [[c.s.slice(0, 3), c.s.slice(3)]], F = this.F = []; T[0] = c.t; let t = 0;
    for (let i = 0, k = 0; i < n; i++, k += 7) {
      t += D[k] * tu; T[i + 1] = c.t + t; const [r, v] = kepler(S[i][0], S[i][1], D[k] * tu, this.mu);
      // the prediction is rounded to a grid before the stored correction is added, so every browser rebuilds the same nodes
      const next = [r.map((x, j) => (Math.floor(x / pu + 0.5) + D[k + 1 + j]) * pu), v.map((x, j) => (Math.floor(x / vu + 0.5) + D[k + 4 + j]) * vu)];
      F.push([sub(next[0], r), sub(next[1], v)]); S.push(next);
    }
    this.t1 = T[n];
  }
  /** Position (km) and velocity (km/day) at time d; continues as a pure Kepler orbit outside the stored span. */
  state(d) {
    const T = this.T, n = T.length - 1; let a = 0, b = n;
    if (d >= T[n]) a = n; else if (d > T[0]) while (b - a > 1) { const c = (a + b) >> 1; if (T[c] <= d) a = c; else b = c; }
    const [r, v] = kepler(this.S[a][0], this.S[a][1], d - T[a], this.mu), f = this.F[a];
    if (!f || d <= T[0]) return [r, v];
    const H = T[a + 1] - T[a], s = (d - T[a]) / H, h1 = s * s * (3 - 2 * s), h2 = s * s * (s - 1) * H, g1 = 6 * s * (1 - s) / H, g2 = s * (3 * s - 2);
    for (let i = 0; i < 3; i++) { r[i] += f[0][i] * h1 + f[1][i] * h2; v[i] += f[0][i] * g1 + f[1][i] * g2; }
    return [r, v];
  }
}
