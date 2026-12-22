// Names, markers, layer call-outs and the scale bar, drawn on a flat canvas above the 3D picture.
import { AU, dot, sub, add, mul, cross, len, norm } from './ephemeris.js';
import { fromLonLat } from './rotation.js';
import { km, num } from './format.js';

const { min, max, abs, sqrt, PI, sin, cos } = Math, FONT = '"Hanken Grotesk", system-ui, sans-serif';
const INK = { star: '#fff3d6', planet: '#f4f1ea', dwarf: '#d5cfc4', moon: '#cfcac0', small: '#cbb79d', comet: '#a9d3e0', craft: '#e9eef2' };

// Gazetteer codes for features that are areas rather than points: regions, plains, seas, plateaus, bright and dark patches…
const AREAS = new Set(['RE', 'TA', 'PL', 'ME', 'OC', 'PM', 'MA', 'LC', 'VS', 'FA', 'TE', 'LB', 'LG', 'SI', 'CB', 'XX']);
const EARTH = [['Pacific Ocean', 5, -150, 9000, 'XX'], ['Atlantic Ocean', 22, -42, 7000, 'XX'], ['Indian Ocean', -22, 78, 7000, 'XX'], ['Asia', 48, 95, 6500, 'XX'], ['Africa', 4, 20, 6200, 'XX'], ['North America', 47, -102, 5200, 'XX'], ['South America', -13, -58, 4800, 'XX'], ['Antarctica', -82, 60, 4200, 'XX'], ['Southern Ocean', -62, -140, 4200, 'XX'], ['Arctic Ocean', 84, 0, 3800, 'XX'], ['Australia', -25, 134, 3600, 'XX'], ['Europe', 50, 18, 3400, 'XX'], ['Sahara', 23, 10, 2600, 'XX'], ['Greenland', 72, -41, 2200, 'XX'], ['Himalaya', 29, 84, 1900, 'MO'], ['Andes', -22, -67.5, 1900, 'MO'], ['Amazon rainforest', -4, -63, 1800, 'XX'], ['Mediterranean Sea', 35, 18, 1500, 'XX'], ['Caribbean Sea', 15, -75, 1400, 'XX'], ['Great Barrier Reef', -18, 147.5, 1100, 'MO'], ['Hawaii', 20, -156.5, 900, 'MO'], ['Iceland', 65, -18.5, 900, 'MO'], ['Madagascar', -19, 46.7, 900, 'MO'], ['New Zealand', -42, 172.5, 900, 'MO'], ['Japan', 37, 138.5, 900, 'MO'], ['Lake Baikal', 53.5, 108, 600, 'MO'], ['Mount Everest', 27.99, 86.93, 420, 'MO']];

// Names on the close-up map: order of importance, zoom at which they have had their time, size, weight, colour; mid: written across the place itself, not beside a mark.
const MAP = {
  n: { o: -3, to: 3.2, size: 16, w: 600, c: '#fffdf4', mid: 1 }, K: { o: -2.4, to: 8.4, size: 15, w: 600, c: '#fffdf4', mid: 1 }, s: { o: .5, to: 9.3, size: 13, w: 500, c: '#f1e5c4', mid: 1, a: .88 },
  c: { o: 0, to: 14.5, size: 14, w: 600, c: '#ffffff', mark: 'town' }, t: { o: .3, to: 15.5, size: 13, w: 500, c: '#ffffff', mark: 'town' }, v: { o: .6, to: 99, size: 13, w: 400, c: '#f4efe3', mark: 'town' }, q: { o: .9, to: 99, size: 13, w: 500, c: '#ecdfc0', mid: 1 },
  w: { o: .5, to: 99, size: 13, w: 500, it: 1, c: '#aedbf5', mid: 1 }, m: { o: .8, to: 8, size: 13, w: 500, it: 1, c: '#ecd8b4', mid: 1 }, r: { o: .9, to: 8, size: 13, w: 500, it: 1, c: '#ecd8b4', mid: 1 }, i: { o: .8, to: 12.5, size: 13, w: 500, c: '#f4ecd9', mid: 1 },
  e: { o: .4, to: 99, size: 13, w: 500, c: '#ffe6bd', mark: 'peak' }, a: { o: .6, to: 99, size: 13, w: 500, c: '#d3e6ff', mark: 'air' }, p: { o: .9, to: 12, size: 13, w: 500, c: '#c4ecb2', mid: 1 }, x: { o: .2, to: 99, size: 13, w: 600, c: '#ffdca6', mark: 'sight' } };
const ROAD = { 3: '#ffb74a', 4: '#ffd683', 5: '#ffedc2' };

export class Labels {
  constructor(canvas, renderer, world) { this.shown = new Map(); this.live = false; this.c = canvas; this.x = canvas.getContext('2d'); this.R = renderer; this.W = world; this.hits = []; this.wide = new Map(); this.features = null; this.font = FONT; this.safe = { l: 0, r: 0, t: 0, b: 0 }; }
  resize(w, h, dpr) { this.w = w; this.h = h; this.dpr = dpr; this.c.width = Math.round(w * dpr); this.c.height = Math.round(h * dpr); }
  /** View-space position → CSS pixels, or null behind the camera. */
  at(v) { const w = -v[2]; if (w <= 0) return null; const [tx, ty] = this.R.tan; return [(v[0] / w / tx * .5 + .5) * this.w, (.5 - v[1] / w / ty * .5) * this.h]; }
  width(t, f) { const k = f + t; let w = this.wide.get(k); if (w === undefined) { this.x.font = f; this.wide.set(k, w = this.x.measureText(t).width); } return w; }
  free(x0, y0, x1, y1) { for (const b of this.boxes) if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return false; return x0 > 2 && x1 < this.w - 2 && y0 > 2 && y1 < this.h - 2; }
  /** Not under a panel. */
  clear(x, y) { return !(this.keep ?? []).some(b => x > b[0] && x < b[2] && y > b[1] && y < b[3]); }
  text(t, x, y, col, a, f) { const c = this.x; c.font = f; c.globalAlpha = a; c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.72)'; c.lineJoin = 'round'; c.strokeText(t, x, y); c.fillStyle = col; c.fillText(t, x, y); }

  draw(items, set) {
    const c = this.x, view = this.R.view, dpr = this.R.dpr, sel = set.selected, obs = view.obs; c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.clearRect(0, 0, this.w, this.h); c.textBaseline = 'middle'; this.hits = []; this.boxes = this.keep ? [...this.keep] : []; if (!this.fontReady) { this.wide.clear(); this.fontReady = document.fonts?.check?.(`500 13px ${FONT}`) ?? true; }
    const list = []; for (const it of items) { if (obs && ['small', 'comet', 'craft'].includes(it.b.type) && it.b !== sel && it.b !== view.focus) continue; const p = this.at(it.v); if (!p) continue; it.p = p; it.q = it.pr / dpr; if (p[0] < -it.q - 40 || p[0] > this.w + it.q + 40 || p[1] < -it.q - 20 || p[1] > this.h + it.q + 20) continue; list.push(it); }
    const solid = list.filter(i => i.q > 14), hidden = it => solid.some(o => o !== it && o.dist < it.dist && Math.hypot(o.p[0] - it.p[0], o.p[1] - it.p[1]) < o.q * .97), hover = this.hover; const E = this.R.home && items.find(i => i.b.id === 'earth'), reach = E ? sqrt(max(0, 1 - (6357 / E.dist) ** 2)) : 1; if (E) for (let i = list.length - 1; i >= 0; i--) if (list[i] !== E && dot(list[i].rel, E.rel) > reach * len(list[i].rel) * E.dist) list.splice(i, 1); // nothing shows through the ground
    const rank = it => it.b === sel ? 0 : it.b === hover ? .5 : it.b === view.focus ? 1 : { planet: 2, star: 3, dwarf: 4, craft: 5, comet: 6, small: 7 }[it.b.type] ?? (it.b.R > 1000 ? 4 : it.b.R > 190 ? 8 : 9); for (const it of list) it.k = rank(it); list.sort((a, b) => a.k - b.k || b.b.R - a.b.R);
    const main = list.filter(i => ['star', 'planet'].includes(i.b.type) && !hidden(i)); for (const { b, p, q } of main) { if (E && b === E.b) continue; const r = Math.min(q, 60) + 1; this.boxes.push([p[0] - r, p[1] - r, p[0] + r, p[1] + r]); } let room = this.w * this.h / (obs ? 5e4 : 7e4);
    if (!obs && this.w > 520) this.boxes.push([this.safe.l, this.h - this.safe.b - 66, this.safe.l + 250, this.h - this.safe.b]); for (const { b, p } of list) if (b.type === 'craft') this.boxes.push([p[0] - 5, p[1] - 5, p[0] + 5, p[1] + 5]);
    for (const it of list) {
      const { b, p, q } = it, on = b === sel || b === hover; if (hidden(it)) continue; const reach = max(q, 4), minor = !on && (b.type === 'small' || b.type === 'comet' || b.type === 'craft' || b.type === 'moon' && b.R < 190), crowd = minor && b.type !== 'moon' && main.some(o => Math.hypot(o.p[0] - p[0], o.p[1] - p[1]) < Math.min(o.q, 200) + 24);
      if (b.type === 'craft') { if (crowd && set.names) continue; c.globalAlpha = on ? 1 : .8; c.strokeStyle = on ? '#fff' : '#e9eef2'; c.lineWidth = 1.5; c.beginPath(); for (const [i, j] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) { c.moveTo(p[0] + i * 2.5, p[1] + j * 2.5); c.lineTo(p[0] + i * 6.5, p[1] + j * 6.5); } c.stroke(); }
      this.hits.push({ b, x: p[0], y: p[1], r: max(q, 13), z: it.k });
      if (b === sel && q < 26 && b.type !== 'craft') { c.globalAlpha = .9; c.strokeStyle = b.color; c.lineWidth = 1.5; c.beginPath(); c.arc(p[0], p[1], max(q + 6, 11), 0, 2 * PI); c.stroke(); }
      if (!set.names && !on || q > min(this.w, this.h) * .32 || b === view.focus && b === sel && q > 70 || crowd || minor && room <= 0) continue; const big = it.k < 4 && b.type !== 'moon', f = `${on || big ? 600 : 500} ${big || on ? 14 : 13}px ${FONT}`, w = this.width(b.name, f), h = 9, g = reach + (b === sel && q < 26 ? 10 : 6), a = on ? 1 : it.a * (b.type === 'planet' || b.type === 'star' ? .95 : .78), ex = minor ? 9 : 3, ey = minor ? 5 : 0;
      if (a < .12) continue; const spots = [[p[0] + g, p[1]], [p[0] - g - w, p[1]], [p[0] - w / 2, p[1] + g + 8], [p[0] - w / 2, p[1] - g - 8]]; if (big) { const k = reach * .7 + 4; for (const [i, j] of [[1, -1], [-1, -1], [1, 1], [-1, 1]]) spots.push([i > 0 ? p[0] + k : p[0] - k - w, p[1] + j * (k + 7)]); } if (on && b.type === 'craft') { const g = this.W.segment(b, this.W.d), v = g && this.R.toView(g.tr.state(max(g.a, min(g.b, this.W.d)))[1]); if (v && Math.abs(v[0]) > Math.abs(v[1])) { const down = this.R.toView(mul(g.tr.state(max(g.a, min(g.b, this.W.d)))[0], -1))[1] < 0; spots.unshift(...(down ? [spots[2], spots[3]] : [spots[3], spots[2]])); } } const ok = ([x, y]) => this.free(x - ex, y - h - ey, x + w + ex, y + h + ey); let s = spots.find(ok), line = null; if (!s && (on || b.type === 'planet') && this.clear(p[0], p[1])) for (const r of [30, 44, 60, 80]) { for (let i = 0; i < 16 && !s; i++) { const t = (i % 2 ? -1 : 1) * Math.ceil(i / 2) * PI / 8 - .4, X = p[0] + cos(t) * (reach + r), Y = p[1] + sin(t) * (reach + r), q = [cos(t) < -.2 ? X - w : X, Y]; if (ok(q)) { s = q; line = [X, Y, t]; } } if (s) break; } if (!s) continue; if (minor) room--;
      if (line) { const [X, Y, t] = line; c.globalAlpha = a * .55; c.strokeStyle = INK[b.type]; c.lineWidth = 1; c.beginPath(); c.moveTo(p[0] + cos(t) * (reach + 2), p[1] + sin(t) * (reach + 2)); c.lineTo(X - cos(t) * 5, Y - sin(t) * 5); c.stroke(); }
      this.boxes.push([s[0] - 3, s[1] - h, s[0] + w + 3, s[1] + h]); this.text(b.name, s[0], s[1], INK[b.type], a, f); this.hits.push({ b, box: [s[0] - 4, s[1] - 14, s[0] + w + 4, s[1] + 14], z: it.k });
    }
    this.live = false; const near = this.R.home; if (set.cut) this.layers(set.cut, list); else if (near && near.ink > 0 && this.R.atlas.ready) this.map(near, set); else if (set.places) this.places(list);
    if (set.figures || obs) this.sky(set, solid); if (!obs) this.scale(view); c.globalAlpha = 1;
  }

  /** Names of craters, mountains and seas on the globe that fills the view. */
  places(list) {
    if (!this.features) return; this.features.earth ??= EARTH; const it = list.filter(i => i.q > 110 && this.features[i.b.id]).sort((a, b) => b.q - a.q)[0]; if (!it) return; const c = this.x, F = this.R.view.obs ? this.W.frameAt(it.b, it.d) : this.W.frame(it.b), f = `500 13px ${FONT}`, back = norm(mul(it.rel, -1)); let n = 0;
    for (const [name, lat, lon, size, type] of this.features[it.b.id]) {
      const px = size / it.b.R * it.q; if (px < 15 || n > 34) break; if (px > it.q * 1.5) continue; const u = fromLonLat(F, lon, lat), out = dot(u, back); if (out < .22) continue; const r = it.b.R * it.scale, p = this.at(this.R.toView(add(it.rel, mul(u, r)))); if (!p) continue;
      const w = this.width(name, f), area = AREAS.has(type), x = area ? p[0] - w / 2 : p[0] + 6, y = p[1]; if (!this.free(x - 3, y - 9, x + w + 3, y + 9)) continue; this.boxes.push([x - 3, y - 9, x + w + 3, y + 9]); const a = min(1, (out - .2) * 3) * .92; if (!area) { c.globalAlpha = a; c.fillStyle = '#fff'; c.beginPath(); c.arc(p[0], p[1], 1.8, 0, 7); c.fill(); } this.text(name, x, y, '#fffaf0', a, f); n++;
    }
  }

  /** Names on the map of the Earth: countries, towns, seas, peaks and landmarks, then road numbers. The most important ones are placed first. */
  map(near, set) {
    const A = this.R.atlas, T = this.R.street?.shown.length ? this.R.street : null, { S, per } = near, c = this.x, L = [], now = performance.now(), old = this.shown, keep = new Map(), [tx, ty] = S.tan, W = this.w, H = this.h; let room = W * H / 11000; T?.stand();
    if (set.places !== false) A.each(S, per, (d, i, X, Y, zl, out) => { const k = d.kind[i], m = MAP[k[0]]; if (!m || zl > m.to) return; if (T && m.mark && zl > 14.6) { const p = T.perch(d.lon[i], d.lat[i], X, Y); if (!p) return; [X, Y] = p; } const id = d.id * 1e6 + i; L.push({ s: d.z[i] + m.o - (k[1] ? .4 : 0) - (old.has(id) ? .35 : 0), id, d, i, m, k, zl, x: (X / tx * .5 + .5) * W, y: (.5 - Y / ty * .5) * H, a: min(1, out * 4) }); });
    L.sort((p, q) => p.s - q.s || p.id - q.id); const said = new Map(), dots = L.filter(q => q.m.mark).slice(0, 60), quick = matchMedia('(prefers-reduced-motion:reduce)').matches;
    for (const q of L) {
      if (room <= 0) break; if (!this.clear(q.x, q.y) || (said.get(q.d.text[q.i]) ?? []).some(o => Math.hypot(o[0] - q.x, o[1] - q.y) < 220)) continue; // the same place can come from two sources
      const { m, d, i } = q, big = m.size + (q.k[0] === 'K' ? min(4, max(0, q.zl - d.z[i])) : q.k[0] === 'c' ? min(2, max(0, (q.zl - d.z[i]) * .5)) : 0), f = `${m.it ? 'italic ' : ''}${m.w} ${Math.round(big)}px ${FONT}`; let t = d.text[i], rows = [t]; if (q.k[0] === 'e' && d.note[i]) t = rows[0] = `${t} ${Math.round(+d.note[i]).toLocaleString('en-US')} m`;
      if (m.mid && this.width(t, f) > 112 && t.includes(' ')) { let b = -1; for (let j = t.indexOf(' '); j > 0; j = t.indexOf(' ', j + 1)) if (b < 0 || abs(j - t.length / 2) < abs(b - t.length / 2)) b = j; rows = [t.slice(0, b), t.slice(b + 1)]; }
      const w = max(...rows.map(r => this.width(r, f))), lh = big + 2, h = lh * rows.length / 2 + 1, low = d.z[i] > 7, ex = low ? 7 : 4, ey = low ? 4 : 1; let s = null; const spots = m.mid ? [[q.x - w / 2, q.y], ...('nKs'.includes(q.k[0]) ? [[q.x - w / 2, q.y - h - 10], [q.x - w / 2, q.y + h + 10]] : [])] : [[q.x + 7, q.y], [q.x - 7 - w, q.y], [q.x - w / 2, q.y - h - 6], [q.x - w / 2, q.y + h + 6]]; if (m.mark && !this.free(q.x - 4, q.y - 4, q.x + 4, q.y + 4)) continue; for (const p of spots) if (this.free(p[0] - ex, p[1] - h - ey, p[0] + w + ex, p[1] + h + ey)) { if (spots.length === 3 && dots.some(o => o.x > p[0] - 5 && o.x < p[0] + w + 5 && o.y > p[1] - h - 4 && o.y < p[1] + h + 4)) { s ??= p; continue; } s = p; break; } if (!s) continue; // a country's name steps aside for its big towns
      if (!said.has(d.text[i])) said.set(d.text[i], []); said.get(d.text[i]).push([q.x, q.y]);
      room--;
      const t0 = old.get(q.id) ?? now, a = q.a * (m.a ?? 1) * near.ink * (quick ? 1 : min(1, (now - t0) / 200 + .1)); keep.set(q.id, t0); if (now - t0 < 200 && !quick) this.live = true; this.boxes.push([s[0] - 3, s[1] - h, s[0] + w + 3, s[1] + h]);
      if (m.mark) { this.mark(m.mark, q.x, q.y, a, m.c, q.k[1] === 'C'); this.boxes.push([q.x - 5, q.y - 5, q.x + 5, q.y + 5]); } rows.forEach((r, j) => this.text(r, rows.length > 1 ? s[0] + (w - this.width(r, f)) / 2 : s[0], s[1] + (j - (rows.length - 1) / 2) * lh, m.c, a, f));
      this.hits.push({ at: { place: true, name: d.text[i], kind: q.k, lon: d.lon[i], lat: d.lat[i], z: d.z[i] }, box: [s[0] - 5, s[1] - h - 3, s[0] + w + 5, s[1] + h + 3], z: 3 });
    }
    this.shown = keep; this.said = said; if (set.roads !== false) this.signs(near); this.R.street?.names(this, set, near.ink);
  }
  /** Road numbers in small plates. */
  signs({ S, per, ink }) {
    const A = this.R.atlas, c = this.x, [tx, ty] = S.tan, W = this.w, H = this.h; let n = W * H / 42000; const used = [], f = `600 13px ${FONT}`, T = this.R.street?.shown.length ? this.R.street : null; A.signs(S, per, (ref, k, X, Y, a, b, e) => {
      if (n <= 0 || T?.hides(a, b, e)) return; const x = (X / tx * .5 + .5) * W, y = (.5 - Y / ty * .5) * H, w = this.width(ref, f) + 10; if (used.some(u => u[0] === ref && Math.hypot(u[1] - x, u[2] - y) < 260) || !this.free(x - w / 2 - 6, y - 14, x + w / 2 + 6, y + 14)) return; n--; used.push([ref, x, y]); this.boxes.push([x - w / 2, y - 10, x + w / 2, y + 10]);
      c.globalAlpha = .95 * ink; c.fillStyle = 'rgba(16,16,18,.82)'; c.strokeStyle = ROAD[k] ?? '#fff'; c.lineWidth = 1.25; c.beginPath(); c.roundRect(x - w / 2, y - 9.5, w, 19, 4.5); c.fill(); c.stroke(); c.font = f; c.fillStyle = '#fff'; c.fillText(ref, x - w / 2 + 5, y + .5);
    });
  }
  /** Small marks: a dot for towns (ringed for capitals), a triangle for peaks, a diamond for sights, an aeroplane for airports. */
  mark(kind, x, y, a, col, ring) {
    const c = this.x; c.globalAlpha = a; c.lineJoin = 'round'; c.strokeStyle = 'rgba(0,0,0,.75)'; c.fillStyle = col; c.lineWidth = 2; c.beginPath();
    if (kind === 'town') c.arc(x, y, ring ? 3.4 : 2.5, 0, 2 * PI); else if (kind === 'peak') { c.moveTo(x, y - 4.5); c.lineTo(x + 4.5, y + 3.5); c.lineTo(x - 4.5, y + 3.5); c.closePath(); } else if (kind === 'sight') { c.moveTo(x, y - 4.2); c.lineTo(x + 4.2, y); c.lineTo(x, y + 4.2); c.lineTo(x - 4.2, y); c.closePath(); }
    else { for (const [i, j] of [[0, -5.5], [1, -2], [5.5, 1.2], [5.5, 2.6], [1, 1.4], [.8, 4], [2.4, 5.2], [2.4, 6], [0, 5.4], [-2.4, 6], [-2.4, 5.2], [-.8, 4], [-1, 1.4], [-5.5, 2.6], [-5.5, 1.2], [-1, -2]]) c.lineTo(x + i, y + j); c.closePath(); } c.stroke(); c.fill(); if (ring) { c.fillStyle = '#111'; c.beginPath(); c.arc(x, y, 1.4, 0, 2 * PI); c.fill(); }
  }

  /** Names of the layers on a cut-open globe, tied to them with thin lines. */
  layers(cut, list) {
    const it = list.find(i => i.b === cut.b); if (!it || it.q < 60) return; const { A, B } = cut, E = norm(cross(A, B)); let f = norm(cross(E, A)); if (dot(f, B) < 0) f = mul(f, -1); let g = norm(cross(E, B)); if (dot(g, A) < 0) g = mul(g, -1);
    const right = this.R.toView(f)[0] > this.R.toView(g)[0] ? f : g, L = it.b.layers, c = this.x, x1 = min(it.p[0] + it.q * 1.12, this.w - this.safe.r - 128), font = `600 14px ${FONT}`; let inner = 0; const n = L.length, H = min(it.q * 1.5, 44 * n);
    L.forEach(([r, col, name], i) => { const m = i === n - 1 && r - inner < .06 ? r - .004 : (inner + r) / 2, th = -.95 + 1.9 * (i + .5) / n; inner = r; const u = add(mul(right, cos(th)), mul(E, sin(th) * (this.R.toView(E)[1] > 0 ? 1 : -1))), p = this.at(this.R.toView(add(it.rel, mul(u, m * it.b.R * it.scale)))); if (!p) return; const y = it.p[1] - H * ((i + .5) / n - .5) * 1.0; c.globalAlpha = .9; c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 1; c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(x1 - 6, y); c.stroke(); c.fillStyle = '#fff'; c.beginPath(); c.arc(p[0], p[1], 2.4, 0, 7); c.fill(); this.text(name, x1, y, '#fffaf0', 1, font); });
  }

  sky(set, solid) {
    const R = this.R, fov = R.view.fov * 57.3, under = p => solid.some(o => Math.hypot(o.p[0] - p[0], o.p[1] - p[1]) < o.q); if (set.figures && fov > 12) for (const { name, u } of R.figures.names) { const p = this.at(R.toView(u)); if (!p || under(p)) continue; const f = `500 13px ${FONT}`, w = this.width(name, f); if (!this.free(p[0] - w / 2, p[1] - 8, p[0] + w / 2, p[1] + 8)) continue; this.boxes.push([p[0] - w / 2, p[1] - 8, p[0] + w / 2, p[1] + 8]); this.text(name, p[0] - w / 2, p[1], '#8ea3b8', .85, f); }
    const lim = fov > 50 ? 1.6 : fov > 20 ? 2.6 : fov > 5 ? 4.5 : 9, yr = this.W.d / 365.25; for (const s of R.starNames) { if (s.mag > lim) continue; const p = this.at(R.toView(add(s.u, mul(s.v, yr)))); if (!p || p[0] < 0 || p[0] > this.w || p[1] < 0 || p[1] > this.h || under(p)) continue; const f = `400 13px ${FONT}`, w = this.width(s.name, f); if (!this.free(p[0] + 6, p[1] - 8, p[0] + 6 + w, p[1] + 8)) continue; this.boxes.push([p[0] + 6, p[1] - 8, p[0] + 6 + w, p[1] + 8]); this.text(s.name, p[0] + 6, p[1], '#a8b4c2', .8, f); }
  }

  /** A ruler for distances at the depth of the world being followed. */
  scale(view) {
    const c = this.x, perPx = (this.R.home ? max(.005, this.R.home.range) : view.dist) * this.R.tan[1] * 2 / this.h, goal = perPx * 120, asAU = goal > .2 * AU, u = asAU ? AU : 1, e = 10 ** Math.floor(Math.log10(goal / u)), m = goal / u / e, k = (m >= 5 ? 5 : m >= 2 ? 2 : 1) * e, w = k * u / perPx, t = asAU ? `${num(k)} AU` : km(k); const x = this.safe.l + 18, y = this.h - this.safe.b - 16; if (this.w < 520) return;
    c.beginPath(); c.moveTo(x, y - 5); c.lineTo(x, y); c.lineTo(x + w, y); c.lineTo(x + w, y - 5); const near = this.R.home?.ink > 0; if (near) { c.globalAlpha = .7; c.strokeStyle = '#000'; c.lineWidth = 4; c.stroke(); } // a dark edge, for snow and sand
    c.globalAlpha = near ? 1 : .75; c.strokeStyle = near ? '#fff' : '#d8d4ca'; c.lineWidth = near ? 1.5 : 1.25; c.stroke(); this.text(t, x + w + 9, y - 3, near ? '#fff' : '#d8d4ca', near ? 1 : .85, `500 13px ${FONT}`);
  }
  /** What lies under a tap. */
  pick(x, y) { let best = null, s = 1e9; const near = this.R.home?.ink > 0; for (const h of this.hits) { let d; if (near && h.b?.id === 'earth') continue; /* the ground itself is no target */ if (h.box) { if (x < h.box[0] || x > h.box[2] || y < h.box[1] || y > h.box[3]) continue; d = 2; } else { d = Math.hypot(x - h.x, y - h.y); if (d > h.r) continue; d = d / h.r * 6; } d += h.z * .35; if (d < s) { s = d; best = h.b ?? h.at; } } return best; }
}
