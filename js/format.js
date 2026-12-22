// Numbers, distances and dates as people read them.
import { AU, C_KMS, calendarFromJd, jdUTFromD } from './ephemeris.js';

const NF = [0, 1, 2, 3, 4].map(k => new Intl.NumberFormat('en-GB', { maximumFractionDigits: k, minimumFractionDigits: 0 }));
const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
/** A number with about n significant digits. */
export const num = (x, n = 3) => { if (!isFinite(x)) return '–'; const a = Math.abs(x); if (a === 0) return '0'; const e = Math.floor(Math.log10(a)), r = e >= n ? 10 ** (e - n + 1) : 0; return NF[Math.max(0, Math.min(4, n - 1 - e))].format(r ? Math.round(x / r) * r : x).replace('-', '−'); };
export const fixed = (x, k) => x.toLocaleString('en-GB', { minimumFractionDigits: k, maximumFractionDigits: k }).replace('-', '−');
export const sci = (x, n = 3) => { const e = Math.floor(Math.log10(Math.abs(x))), m = x / 10 ** e; return `${m.toFixed(n - 1)} × 10${String(e).replace(/./g, c => SUP[c])}`; };
export const km = (x, n = 4) => { const a = Math.abs(x); return a < 1 ? `${num(x * 1000, 3)} m` : a < 1e6 ? `${num(x, n)} km` : a < 1e9 ? `${num(x / 1e6, n)} million km` : a < 1e12 ? `${num(x / 1e9, n)} billion km` : `${num(x / 1e12, n)} trillion km`; };
export const speed = v => v < .1 ? `${num(v * 1000, 3)} m/s` : `${num(v, 3)} km/s`;
export const au = x => { const a = x / AU; return `${a < .1 ? fixed(a, 4) : a < 10 ? fixed(a, 3) : a < 100 ? fixed(a, 2) : num(a, 4)} AU`; };
export const span = (days, n = 4) => {
  const a = Math.abs(days), s = a * 86400; if (s < 90) return `${s < 10 ? fixed(s, 2) : num(s, 3)} s`; if (s < 5400) { const t = Math.round(s); return `${Math.floor(t / 60)} min${t % 60 ? ` ${t % 60} s` : ''}`; }
  if (a < 2) { const t = Math.round(s / 60); return `${Math.floor(t / 60)} h${t % 60 ? ` ${t % 60} min` : ''}`; } if (a < 900) return `${num(a, n > 4 ? n : a < 100 ? 3 : 4)} days`; return `${num(a / 365.25, n)} years`;
};
export const light = x => span(x / C_KMS / 86400);
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = x => String(x).padStart(2, '0');
/** Calendar parts (UTC) of a simulation time, rounded down to the second. */
export const parts = d => { const c = calendarFromJd(jdUTFromD(d) + 5e-7 / 86400), s = Math.floor(c.s); return { ...c, s }; };
export const year = y => y > 0 ? String(y) : `${1 - y} BC`;
export const day = (d, short) => { const c = parts(d); return `${c.day} ${short ? MONTHS[c.m - 1].slice(0, 3) : MONTHS[c.m - 1]} ${year(c.y)}`; };
export const clock = (d, sec) => { const c = parts(d); return `${two(c.h)}:${two(c.mi)}${sec ? ':' + two(c.s) : ''} UTC`; };
export const angle = deg => { const a = Math.abs(deg); return a >= 1 ? `${num(deg, 3)}°` : a * 60 >= 1 ? `${num(deg * 60, 3)}′` : `${num(deg * 3600, 3)}″`; };
export const latlon = (lat, lon) => `${num(Math.abs(lat), 3)}° ${lat >= 0 ? 'N' : 'S'}, ${num(Math.abs(lon), 3)}° ${lon >= 0 ? 'E' : 'W'}`;
