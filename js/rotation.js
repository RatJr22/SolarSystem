// How every world is turned in space at a given time.
// Poles, prime meridians and wobble terms: IAU Working Group on Cartographic Coordinates (2015), as in NAIF's pck00011.
// Earth: IAU 2006 precession, main nutation terms and Earth rotation angle, with the measured or modelled UT.
import { deltaT, eqToEcl, cross, norm, dot, len, mul, DAY, TAU } from './ephemeris.js';

const RAD = Math.PI / 180, AS = RAD / 3600, { sin, cos } = Math;
let DATA = { ang: {}, b: {} };
export const setRotation = data => { DATA = data; };
export const hasRotation = code => !!DATA.b[code]?.pm;
export const radiiOf = code => DATA.b[code]?.r;
/** Spin in degrees per day. */
export const spinRate = code => DATA.b[code]?.pm?.[1];

const poly = (c, t) => { let s = 0; for (let i = c.length - 1; i >= 0; i--) s = s * t + c[i]; return s; };
const apply = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
const mm = (A, B) => { const r = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]; return r; };
const R1 = a => [1, 0, 0, 0, cos(a), sin(a), 0, -sin(a), cos(a)];
const R3 = a => [cos(a), sin(a), 0, -sin(a), cos(a), 0, 0, 0, 1];

/** Axes of the body-fixed frame [x (prime meridian), y (90° east), z (north pole)] in J2000 ecliptic axes. */
export function iauFrame(code, d) {
  const m = DATA.b[code]; if (!m?.pm) return null;
  const T = d / 36525, sys = code > 100 && code < 1000 ? Math.floor(code / 100) : 0, A = DATA.ang[sys];
  let ra = poly(m.ra, T), dec = poly(m.dec, T), w = poly(m.pm, d);
  if (A && (m.nra || m.ndec || m.npm)) {
    const n = A.deg + 1;
    for (let i = 0; i * n < A.a.length; i++) {
      const p = m.nra?.[i] || 0, q = m.ndec?.[i] || 0, r = m.npm?.[i] || 0; if (!p && !q && !r) continue;
      let t = 0; for (let k = n - 1; k >= 0; k--) t = t * T + A.a[i * n + k];
      t *= RAD; ra += p * sin(t); dec += q * cos(t); w += r * sin(t);
    }
  }
  return frameFrom(ra * RAD, dec * RAD, (w % 360) * RAD);
}

/** Frame from pole right ascension and declination and prime-meridian angle (radians, ICRF). */
export function frameFrom(ra, dec, w) {
  const z = [cos(dec) * cos(ra), cos(dec) * sin(ra), sin(dec)], n = [-sin(ra), cos(ra), 0], m = cross(z, n), c = cos(w), s = sin(w);
  return [eqToEcl([n[0] * c + m[0] * s, n[1] * c + m[1] * s, n[2] * c + m[2] * s]), eqToEcl([m[0] * c - n[0] * s, m[1] * c - n[1] * s, m[2] * c - n[2] * s]), eqToEcl(z)];
}

/** Earth: precession, nutation and sidereal rotation. */
export function earthFrame(d) {
  const T = d / 36525, e0 = 84381.406;
  const psi = poly([0, 5038.481507, -1.0790069, -0.00114045, 0.000132851, -0.0000000951], T) * AS;
  const om = (e0 + poly([0, -0.025754, 0.0512623, -0.00772503, -0.000000467, 0.0000003337], T)) * AS;
  const chi = poly([0, 10.556403, -2.3814292, -0.00121197, 0.000170663, -0.0000000560], T) * AS;
  const eps = poly([e0, -46.836769, -0.0001831, 0.00200340, -0.000000576, -0.0000000434], T) * AS;
  const Om = (125.04452 - 1934.136261 * T) * RAD, Ls = (280.4665 + 36000.7698 * T) * RAD, Lm = (218.3165 + 481267.8813 * T) * RAD;
  const dpsi = (-17.20 * sin(Om) - 1.32 * sin(2 * Ls) - 0.23 * sin(2 * Lm) + 0.21 * sin(2 * Om)) * AS;
  const deps = (9.20 * cos(Om) + 0.57 * cos(2 * Ls) + 0.10 * cos(2 * Lm) - 0.09 * cos(2 * Om)) * AS;
  // ICRF → mean equator of date → true equator of date
  let M = mm(R3(chi), mm(R1(-om), mm(R3(-psi), R1(e0 * AS))));
  M = mm(mm(R1(-(eps + deps)), mm(R3(-dpsi), R1(eps))), M);
  const du = d - deltaT(2000 + d / 365.25) / DAY;                 // UT1 days since J2000
  const era = TAU * ((0.7790572732640 + 0.00273781191135448 * du + (du % 1)) % 1);
  const gst = era + poly([0.014506, 4612.156534, 1.3915817, -0.00000044, -0.000029956, -0.0000000368], T) * AS + dpsi * cos(eps);
  M = mm(R3(gst), M);
  return [eqToEcl([M[0], M[1], M[2]]), eqToEcl([M[3], M[4], M[5]]), eqToEcl([M[6], M[7], M[8]])];
}

/** A tidally locked moon: always the same face to its planet. r = moon relative to planet, v = its velocity. */
export function lockedFrame(r, v) {
  const x = norm(mul(r, -1)), z = norm(cross(r, v)); return [x, cross(z, x), z];
}

/** Steady spin about a fixed pole (ecliptic longitude and latitude in degrees) with a period in hours. */
export function spinFrame(lon, lat, hours, d, w0 = 0) {
  const l = lon * RAD, b = lat * RAD, z = [cos(b) * cos(l), cos(b) * sin(l), sin(b)], n = norm(Math.abs(z[2]) > 0.9999 ? [1, 0, 0] : [-z[1], z[0], 0]), m = cross(z, n);
  const w = w0 + TAU * ((d * 24 / hours) % 1), c = cos(w), s = sin(w);
  return [[n[0] * c + m[0] * s, n[1] * c + m[1] * s, n[2] * c + m[2] * s], [m[0] * c - n[0] * s, m[1] * c - n[1] * s, m[2] * c - n[2] * s], z];
}

/** World direction → [longitude east, latitude] in degrees on the body (planetocentric). */
export function toLonLat(frame, v) {
  const x = dot(v, frame[0]), y = dot(v, frame[1]), z = dot(v, frame[2]), r = len(v); return [Math.atan2(y, x) / RAD, Math.asin(Math.max(-1, Math.min(1, z / r))) / RAD];
}
export function fromLonLat(frame, lon, lat) {
  const l = lon * RAD, b = lat * RAD, x = cos(b) * cos(l), y = cos(b) * sin(l), z = sin(b);
  return [0, 1, 2].map(i => frame[0][i] * x + frame[1][i] * y + frame[2][i] * z);
}
