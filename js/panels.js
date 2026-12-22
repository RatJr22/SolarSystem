// Everything written on screen: the card about a world, the lists, search, layers and the date form.
import { AU, DAY, TAU, add, sub, mul, dot, cross, len, norm } from './ephemeris.js';
import { toLonLat } from './rotation.js';
import { at } from './events.js';
import { MOMENTS } from './moments.js';
import { load } from './gl.js';
import * as F from './format.js';

const $ = id => document.getElementById(id), { abs, min, max, sqrt, PI } = Math, DEG = 180 / PI, G = 6.6743e-20;
/** Make an element: tag, properties, children. Text always goes in as text. */
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const k in props) { const v = props[k]; if (v === undefined || v === null) continue; if (k === 'style') for (const s in v) e.style.setProperty(s, v[s]); else if (k === 'data') Object.assign(e.dataset, v); else if (k in e && k !== 'role') e[k] = v; else e.setAttribute(k, v); } e.append(...kids.filter(x => x !== null && x !== undefined && x !== false)); return e; };
const put = (id, kids) => $(id).replaceChildren(...kids);

const SHEET = 'sun,mercury,venus,earth,mars,jupiter,saturn,uranus,neptune,pluto,moon,phobos,deimos,io,europa,ganymede,callisto,mimas,enceladus,tethys,dione,rhea,titan,iapetus,hyperion,phoebe,miranda,ariel,umbriel,titania,oberon,triton,charon,ceres,eris,haumea,makemake,vesta,pallas,eros,itokawa,bennu,ryugu,churyumov-gerasimenko,arrokoth,kleopatra,quaoar,sedna,gonggong,orcus'.split(',');
/** A small round picture of a world. */
export function pic(b, e = el('i')) {
  const i = SHEET.indexOf(b.id); e.className = `pic ${i >= 0 ? 'sheet' : b.type === 'craft' ? 'craft' : b.type === 'comet' ? 'comet' : ''}`; e.style.setProperty('--k', b.color);
  e.style.backgroundPosition = i >= 0 ? `${i % 10 / 9 * 100}% ${Math.floor(i / 10) / 4 * 100}%` : ''; return e;
}
/** The mark of a place on the Earth in lists. */
const pin = () => { const i = el('i', { className: 'pic pin' }); i.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-pin"/></svg>'; return i; };
const CLASSES = [['M', 'Main belt', '#b9ab97'], ['I', 'Inner belt', '#c9b79c'], ['O', 'Outer belt', '#a3a09a'], ['A', 'Mars-crossers', '#d29a78'], ['N', 'Near-Earth', '#e08a63'], ['J', 'Jupiter Trojans', '#a9b48c'], ['T', 'Beyond Neptune', '#93a4c8'], ['C', 'Centaurs', '#c08a5e'], ['K', 'Comets', '#9fd0e6']];
const cap = s => s[0].toUpperCase() + s.slice(1);
/** Length of the planets' years against the stars, in days. */
const YEAR = { mercury: 87.969, venus: 224.701, earth: 365.256, mars: 686.98, jupiter: 4332.59, saturn: 10759.2, uranus: 30688.5, neptune: 60182 };
const ERR = { mercury: 11, venus: 10, earth: 16, mars: 42, jupiter: 32, saturn: 28, uranus: 34, neptune: 37, pluto: 38 };

const SHORT = Object.fromEntries('al:alabama,ak:alaska,az:arizona,ar:arkansas,ca:california,co:colorado,ct:connecticut,de:delaware,fl:florida,ga:georgia,hi:hawaii,id:idaho,il:illinois,in:indiana,ia:iowa,ks:kansas,ky:kentucky,la:louisiana,me:maine,md:maryland,ma:massachusetts,mi:michigan,mn:minnesota,ms:mississippi,mo:missouri,mt:montana,ne:nebraska,nv:nevada,nh:new hampshire,nj:new jersey,nm:new mexico,ny:new york,nc:north carolina,nd:north dakota,oh:ohio,ok:oklahoma,or:oregon,pa:pennsylvania,ri:rhode island,sc:south carolina,sd:south dakota,tn:tennessee,tx:texas,ut:utah,vt:vermont,va:virginia,wa:washington,wv:west virginia,wi:wisconsin,wy:wyoming,dc:district of columbia,uk:united kingdom,us:united states,usa:united states,uae:united arab emirates'.split(',').map(x => x.split(':'))); // short forms people type after a town
export class Panels {
  constructor(app) {
    this.app = app; this.W = app.world; this.rows = []; this.index = []; this.b = null; this.coming = false; this.tab = 'worlds'; this.soonTo = null;
    this.dock(); this.layers(); this.search(); this.dateForm(); this.lists();
    for (const n of document.querySelectorAll('#nav [data-tab]')) n.onclick = () => this.side(this.open && this.tab === n.dataset.tab ? null : n.dataset.tab);
    for (const t of ['worlds', 'events', 'layers']) $(`tab-${t}`).onclick = () => this.side(t);
    $('side-close').onclick = () => { this.side(null); $('open-menu').offsetParent && $('open-menu').focus(); }; $('open-menu').onclick = () => { this.side(this.tab); $('side-close').focus(); };
    $('c-close').onclick = () => { this.close(); app.setHash(''); }; $('c-grab').onclick = () => this.sheet(!$('card').classList.contains('up'));
    $('v-close').onclick = () => app.go(this.b, { keep: true }); $('v-orbit').onclick = () => app.whole(this.b); $('v-earth').onclick = () => app.fromEarth(this.b);
    $('v-inside').onclick = () => app.cut(!app.set.cut); $('v-lock').onclick = () => app.lock(!app.camera.lock);
    $('open-about').onclick = () => $('about').showModal(); $('about-close').onclick = () => $('about').close(); $('about').onclick = e => { if (e.target === $('about')) $('about').close(); };
    $('ev-great').onclick = () => this.events(false); $('ev-soon').onclick = () => this.events(true); $('soon-more').onclick = () => this.soon(true); $('c-moon-more').onclick = () => { this.allMoons = !this.allMoons; this.moons(); };
    addEventListener('claude:export', e => { if (this.b?.moons) e.detail.setRows('#c-moon-list', this.b.moons.map(m => ({ Moon: m.name, Diameter: F.km(m.R * 2), Distance: F.km(m.a), Orbit: F.span(m.P) }))); });
  }

  /* ---------- side panel ---------- */
  side(tab) {
    this.open = !!tab; $('side').hidden = !tab; document.body.classList.toggle('side', !!tab); if (tab) { this.tab = tab; for (const t of ['worlds', 'events', 'layers']) { $(`pane-${t}`).hidden = t !== tab; $(`tab-${t}`).setAttribute('aria-selected', t === tab); } $('side').scrollTop = 0; if (tab === 'events') this.events(this.coming); }
    for (const n of document.querySelectorAll('#nav [data-tab]')) n.setAttribute('aria-expanded', !!tab && n.dataset.tab === tab); this.app.layout();
  }
  worldButton(b, small) { return el('button', { type: 'button', data: { id: b.id }, onclick: () => this.app.go(b) }, pic(b), el('span', {}, b.name)); }
  dock() { put('strip', ['sun', 'mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto'].map(i => this.worldButton(this.W.get(i)))); }
  lists() {
    const L = this.W.list, by = (a, b) => b.R - a.R, fill = (id, a) => put(id, a.map(b => this.worldButton(b))); fill('g-planets', L.filter(b => b.type === 'star' || b.type === 'planet')); fill('g-moons', L.filter(b => b.type === 'moon' && b.R > 190).sort(by));
    const far = b => b.type === 'dwarf' || /dwarf|Neptunian|Centaur/.test(b.kind); fill('g-dwarfs', L.filter(b => far(b) && b.belt === undefined && b.type !== 'moon').sort((a, b) => (b.type === 'dwarf') - (a.type === 'dwarf') || b.R - a.R)); fill('g-small', L.filter(b => b.type === 'small' && !far(b) && b.notable).sort(by));
    fill('g-comets', L.filter(b => (b.type === 'comet' || /Interstellar/.test(b.kind)) && b.notable).sort((a, b) => /Inter/.test(a.kind) - /Inter/.test(b.kind) || a.name.localeCompare(b.name))); fill('g-craft', L.filter(b => b.type === 'craft').sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })));
    put('moments', MOMENTS.map(m => el('li', {}, el('button', { type: 'button', onclick: () => this.app.moment(m) }, el('b', {}, m.name), el('time', {}, F.day(m.d)), el('small', {}, m.text))))); this.buildIndex();
  }

  /* ---------- coming up ---------- */
  events(on) { this.coming = on; $('ev-great').setAttribute('aria-pressed', !on); $('ev-soon').setAttribute('aria-pressed', !!on); $('moments').hidden = !!on; $('soon-box').hidden = !on; if (on) this.soon(); }
  async soon(more) {
    const { app } = this, now = app.state.d; if (this.busy) return; if (!more && this.soonFrom !== undefined && abs(now - this.soonFrom) < 40) return; this.busy = true; const btn = $('soon-more'); btn.disabled = true; btn.textContent = 'Working it out';
    const d0 = more ? this.soonTo : now, d1 = d0 + 730.5; if (!more) { this.soonFrom = now; $('soon').replaceChildren(); $('soon-title').textContent = `Coming up after ${F.day(now)}`; }
    try { const list = await app.events.list(d0, d1); $('soon').append(...list.map(e => this.eventRow(e)).filter(Boolean)); this.soonTo = d1; btn.textContent = `Show ${F.parts(d1).y === F.parts(d1 + 730).y ? 'more' : `up to ${F.day(d1 + 730.5)}`}`; } finally { this.busy = false; btn.disabled = false; }
  }
  eventRow(e) {
    const W = this.W, n = id => W.get(id).name; let name, text, m;
    if (e.kind === 'solar') { name = `${cap(e.type)} solar eclipse`; text = e.type === 'partial' ? `Up to ${Math.round(e.mag * 100)}% of the Sun’s width covered, best near ${F.latlon(e.lat, e.lon)}` : e.dur < 2 ? `The Moon’s shadow only grazes the Earth, near ${F.latlon(e.lat, e.lon)}, with the Sun on the horizon` : `${e.type === 'annular' ? 'Ring of light' : 'Totality'} lasts ${F.span(Math.round(e.dur) / 86400)} near ${F.latlon(e.lat, e.lon)}`; m = e.type === 'partial' ? { d: e.d - .05, rate: 2, sel: 'earth', fly: { focus: 'earth', r: 4.4, sun: [20, 60] } } : { d: e.d - .0055 - e.dur / 172800, rate: 1, sel: 'sun', obs: { host: 'earth', site: [e.lon, e.lat], target: 'sun', fov: 2.6 } }; }
    else if (e.kind === 'lunar') { name = `${cap(e.type)} lunar eclipse`; text = e.type === 'total' ? `The Moon turns red for ${F.span(Math.round(e.dur / 60) / 1440)}` : `${Math.round(e.umbral * 100)}% of the Moon’s width in full shadow`; m = { d: e.start - .01, rate: 2, sel: 'moon', obs: { host: 'earth', target: 'moon', fov: 1.25 } }; }
    else if (e.kind === 'opposition') { name = `${n(e.id)} opposite the Sun`; text = `At its brightest and up all night, ${F.au(e.km)} from Earth`; m = { d: e.d, rate: 2, sel: e.id, obs: { host: 'earth', target: e.id, fov: { mars: .012, jupiter: .4, saturn: .03 }[e.id] } }; }
    else if (e.kind === 'transit') { name = `${n(e.id)} crosses the Sun`; text = `A small black dot on the Sun’s face, ${F.num(e.sep, 2)}′ from its centre at the deepest point`; m = { d: e.d - .13, rate: 2, sel: e.id, obs: { host: 'earth', target: 'sun', fov: .95 } }; }
    else if (e.kind === 'elongation') { name = `Venus high in the ${e.name} sky`; text = `Farthest from the Sun, ${Math.round(e.deg)}° away, and half lit`; m = { d: e.d, rate: 3, sel: 'venus', obs: { host: 'earth', target: 'venus', fov: .025 } }; }
    else if (e.kind === 'pair') { name = `${n(e.ids[0])} meets ${n(e.ids[1])}`; text = `${F.angle(e.sep)} apart in the ${this.when(e.ids[1], e.d)} sky`; m = { d: e.d, rate: 2, sel: e.ids[1], obs: { host: 'earth', target: e.ids[1], fov: max(.35, e.sep * 3.2) } }; }
    else if (e.kind === 'perihelion') { name = `${n(e.id)} nears the Sun`; text = `Closest point of its orbit, ${F.au(e.au * AU)} from the Sun`; m = { d: e.d - 8, rate: 5, sel: e.id }; }
    else return null; return el('li', {}, el('button', { type: 'button', onclick: () => this.app.moment({ name, text, ...m }) }, el('b', {}, name), el('time', {}, `${F.day(e.d)}, ${F.clock(e.d)}`), el('small', {}, text)));
  }
  when(id, d) { const E = this.app.events, p = E.geo(id, d), s = E.sunward(d); return Math.atan2(s[0] * p[1] - s[1] * p[0], s[0] * p[0] + s[1] * p[1]) > 0 ? 'evening' : 'morning'; }

  /* ---------- layers ---------- */
  layers() {
    const { set } = this.app; for (const i of document.querySelectorAll('#pane-layers input')) { const k = i.id.slice(2); i.checked = set[k] !== false && !!set[k]; i.onchange = () => { set[k] = i.checked; this.app.changed(k); }; }
    put('mask', CLASSES.map(([c, name, col]) => { const i = 'CKIMANOJT'.indexOf(c), b = el('button', { type: 'button', style: { '--k': col }, onclick: () => { set.mask[i] = set.mask[i] ? 0 : 1; b.setAttribute('aria-pressed', !!set.mask[i]); this.app.changed('mask'); } }, el('i'), name); b.setAttribute('aria-pressed', !!set.mask[i]); return b; }));
  }
  syncLayers() { for (const i of document.querySelectorAll('#pane-layers input')) i.checked = !!this.app.set[i.id.slice(2)]; }

  /* ---------- search ---------- */
  buildIndex() { const odd = { ł: 'l', ø: 'o', đ: 'd', ß: 'ss', æ: 'ae', œ: 'oe', ı: 'i', þ: 'th', ð: 'd', ħ: 'h', ŋ: 'n', ə: 'e' }, plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2010-\u2015]/g, '-').replace(/[\u02bb\u02bc\u2018\u2019'`\u01c0-\u01c3]/g, '').toLowerCase().replace(/[łøđßæœıþðħŋə]/g, c => odd[c]), w = { star: 9, planet: 9, dwarf: 7, craft: 5, comet: 4.5, small: 4.5 }; this.plain = plain; this.index = this.W.list.filter(b => b.belt === undefined).map(b => ({ b, t: plain(b.name), a: b.key ? plain(designation(b)) : '', n: b.name, k: b.kind, w: b.id === 'halley' ? 7 : w[b.type] ?? (b.R > 1000 ? 6 : b.R > 100 ? 4 : 2) })); }
  /** Place names as people type them: no dashes or dots, and saint, mount and fort in their short forms. */
  flat(s) { const short = { saint: 'st', sainte: 'ste', mount: 'mt', fort: 'ft' }; return this.plain(s).replace(/-/g, ' ').replace(/[.,]/g, '').replace(/\b(saint|sainte|mount|fort)\b/g, w => short[w]); }
  addCatalogue(rows) { this.rows = rows; this.more = rows.map((r, i) => ({ i, n: r[0], t: this.plain(r[0]) })); }
  /** Two hundred thousand towns, sights, seas and mountains, fetched when someone first searches. Sorted by size, all names in one long text. */
  async loadPlaces() {
    if (this.places || this.asked) return; this.asked = true; try {
      const [kinds, ...rows] = await load('data/places.json', 'json'), V = new Uint8Array(128); { let n = 0; for (let c = 32; c < 127; c++) if (c !== 34 && c !== 92) V[c] = n++; } const names = rows.map(r => r[0]).join('|'), text = '|' + this.flat(names) + '|', at = new Uint32Array(rows.reduce((s, r) => s + r[2].length / 2, 0)); let i = 0, j = 0; while (i < at.length && j >= 0) { at[i++] = j; j = text.indexOf('|', j + 1); }
      this.places = { kinds, V, text, at, names: names.split('|'), xy: rows.map(r => r[1]).join(''), kind: rows.map(r => r[2]).join(''), size: rows.map(r => r[3]).join(''), rank: rows.map(r => r[4]).join('') }; if (this.places.names.length !== at.length) throw new Error('places'); this.arrived?.();
    } catch (e) { console.error(e); this.places = null; setTimeout(() => { this.asked = false; this.arrived?.(); }, 4000); }
  }
  place(i) { const P = this.places, d = (s, j, n) => { let v = 0; for (let k = 0; k < n; k++) v = v * 90 + P.V[s.charCodeAt(j + k)]; return v; }, [kind, what] = P.kinds[d(P.kind, i * 2, 2)], z = d(P.size, i * 2, 2), size = Math.exp(z / 400) - 1, town = kind === 't'; return { place: true, name: P.names[i], n: P.names[i], kind, lon: d(P.xy, i * 8, 4) / 1e4 - 180, lat: d(P.xy, i * 8 + 4, 4) / 1e4 - 90, k: town && size > 900 ? `${what}, ${size >= 1e6 ? `${F.num(size / 1e6, 2)} million` : F.num(Math.round(size), 2)} people` : what, z: town ? size > 1e6 ? 4 : 8 : undefined, h: town ? undefined : size, size }; }
  findPlaces(q) {
    const P = this.places, out = []; if (!P || q.length < 2) return out; const seen = new Set(), scan = (key, base, cap, fits) => { let j = -1, n = 0, tries = 0; while (n < cap && tries++ < 3000 && (j = P.text.indexOf(key, j + 1)) >= 0) { let a = 0, b = P.at.length - 1; const p = key[0] === '|' ? j : j - 1; while (a < b) { const m = a + b + 1 >> 1; if (P.at[m] <= p) a = m; else b = m - 1; } if (seen.has(a) || fits && !fits(a)) continue; seen.add(a); n++; out.push([base, a]); } };
    q = this.flat(q); for (const t of q.startsWith('the ') ? [q, q.slice(4)] : [q]) { scan(`|${t}|`, 34, 12); for (const w of ['mt', 'lake', 'the']) scan(`|${w} ${t}|`, 32, 4); scan(`|${t} `, 31, 14); scan(`|${t}`, 24, 26); if (t.length > 2) { scan(` ${t}|`, 20, 8); scan(` ${t} `, 17, 8); scan(` ${t}`, 14, 10); } }
    // More than one word: a name and where it is, such as Paris Texas, Portland OR, Central Park New York or Berlin airport.
    const W = q.split(' ').filter(Boolean), town = t => { let c = null; scan(`|${t}|`, 0, 1, i => { const x = c ?? this.place(i); if (x.kind === 't') c = x; return false; }); return c; }, away = (x, c) => c ? Math.hypot((x.lon - c.lon) * Math.cos(c.lat * Math.PI / 180), x.lat - c.lat) : 99;
    for (let k = W.length - 1; k > 0; k--) { const head = W.slice(0, k).join(' '), rest = W.slice(k), c = town(rest.join(' ')), fits = i => { const x = this.place(i), t = ` ${this.flat(`${x.name} ${x.k}`)}`; return away(x, c) < .5 || rest.every(w => t.includes(` ${w}`) || SHORT[w] && t.includes(` ${SHORT[w]}`)); }; scan(`|${head}|`, 33, 8, fits); scan(`|${head} `, 30, 8, fits); scan(` ${head}|`, 19, 5, fits); scan(` ${head} `, 17, 5, fits); }
    if (W.length > 1 && /^airports?$/.test(W[W.length - 1])) { const c = town(W.slice(0, -1).join(' ')); P.air ??= [...P.at.keys()].map(i => P.kinds[P.V[P.kind.charCodeAt(i * 2)] * 90 + P.V[P.kind.charCodeAt(i * 2 + 1)]][0] === 'a' ? { i, lon: this.place(i).lon, lat: this.place(i).lat } : null).filter(Boolean); for (const x of P.air) if (away(x, c) < .6 && !seen.has(x.i)) { seen.add(x.i); out.push([31 - away(x, c) * 4, x.i]); } }
    return out.map(([s, i]) => { const r = P.V[P.rank.charCodeAt(i)]; return [s + r / 10 - (q.length < 5 && (s > 31 ? r < 50 : s > 30 && r < 62) ? 6 : 0), this.place(i)]; }); // a village called Mar or Ven stays below Mars and Venus
  }
  match(q) {
    const here = coords(q); if (here) return [here]; q = this.plain(q.trim()).replace(/\|/g, ''); if (!q) return []; const score = t => { const i = t.indexOf(q); return i < 0 ? 0 : t === q ? 40 : i === 0 ? 25 : /[\s(/-]/.test(t[i - 1]) ? 12 : q.length > 2 ? 3 : 0; }, out = []; for (const x of this.index) { const s = max(score(x.t) + (x.t.startsWith(q) && (x.w > 5 ? 6 : x.w === 4 ? 4 : 0)), x.a ? score(x.a) : 0) || (score(plainKind(x.k)) > 11 && q.length > 3 ? 1 : 0); if (s) out.push([s + x.w, x]); }
    if (this.more && q.length > 1) { let n = 0; for (const x of this.more) { const s = score(x.t); if (s) { out.push([s + min(1.5, (this.rows[x.i][8] || 1) / 200), x]); if (++n > 4000) break; } } }
    out.push(...this.findPlaces(q));
    const at = new Set(), once = x => { const k = `${x.kind} ${x.lon} ${x.lat}`; return !x.place || !at.has(k) && at.add(k); }; return out.sort((a, b) => b[0] - a[0]).map(x => x[1]).filter(once).slice(0, 30); // a place with two names shows once
  }
  search() {
    const q = $('q'), ul = $('found'); let L = [], k = 0, own = false, early = false; const waits = () => this.asked && !this.places, show = () => { L = this.match(q.value); k = 0; own = false; ul.hidden = !L.length && !q.value.trim(); q.setAttribute('aria-expanded', !ul.hidden); ul.replaceChildren(...L.map((x, i) => { const b = x.b, r = b || x.place ? null : this.rows[x.i], li = el('li', { role: 'option', id: `f-${i}` }, x.place ? pin() : pic(b ?? { id: '', type: r[9] === 'K' ? 'comet' : 'small', color: '#a3988a' }), el('span', {}, el('b', {}, x.n), el('small', {}, b || x.place ? x.k : `${KIND[r[9]] ?? 'Asteroid'}${r[8] ? `, ${r[10] ? 'about ' : ''}${F.num(r[8], 2)} km wide` : ''}`))); li.onpointerdown = e => e.preventDefault(); li.onclick = () => pick(i); return li; }), ...(waits() && !L[0]?.typed ? [el('li', {}, 'Loading the list of places')] : L.length ? [] : [el('li', {}, 'Nothing by that name here')])); mark(); };
    const mark = () => { [...ul.children].forEach((li, i) => li.setAttribute('aria-selected', i === k && L.length > 0)); if (L.length) { q.setAttribute('aria-activedescendant', `f-${k}`); ul.children[k].scrollIntoView({ block: 'nearest' }); } else q.removeAttribute('aria-activedescendant'); };
    const pick = i => { const x = L[i]; if (!x) return; if (x.place) { this.app.goPlace(x); shut(); return; } this.app.go(x.b ?? this.W.beltBody(x.i, this.rows[x.i])); shut(); }, shut = () => { q.value = ''; ul.hidden = true; q.setAttribute('aria-expanded', false); $('find').classList.remove('open'); $('gl').classList.add('hand'); $('gl').focus({ preventScroll: true }); }; // no focus frame until a key is used on the map
    // Many towns share a name with an asteroid. So Enter waits for the places, unless it is for a world's own name, a point typed as numbers or a row chosen with the arrow keys.
    const sure = () => own || L[0]?.typed || L[0]?.b && this.plain(L[0].n).startsWith(this.plain(q.value.trim()));
    this.arrived = () => { if (document.activeElement !== q) { early = false; return; } if (!this.places) { if (q.value.trim()) this.loadPlaces(); show(); return; } const go = early; if (q.value) show(); early = false; if (go) pick(0); };
    q.oninput = () => { early = false; this.loadPlaces(); show(); }; q.onfocus = () => { this.loadPlaces(); if (q.value) show(); }; q.onblur = () => setTimeout(() => { if (document.activeElement !== q) { ul.hidden = true; $('find').classList.remove('open'); q.setAttribute('aria-expanded', false); } }, 150);
    q.onkeydown = e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); k = (k + (e.key === 'ArrowDown' ? 1 : -1) + L.length) % (L.length || 1); own = true; mark(); } else if (e.key === 'Enter') { e.preventDefault(); if (!waits() || sure()) pick(k); else early = !!q.value.trim(); } else if (e.key === 'Escape') { e.stopPropagation(); shut(); } };
    this.openFind = () => { $('find').classList.add('open'); q.focus(); }; $('open-find').onclick = this.openFind;
  }

  /* ---------- date form ---------- */
  dateForm() {
    const f = $('when'), app = this.app; const open = on => { f.hidden = !on; $('date').setAttribute('aria-expanded', on); if (on) { const c = F.parts(app.state.d); $('w-day').value = c.day; $('w-month').value = c.m; $('w-year').value = c.y > 0 ? c.y : 1 - c.y; $('w-era').value = c.y > 0 ? 'ad' : 'bc'; $('w-time').value = `${String(c.h).padStart(2, '0')}:${String(c.mi).padStart(2, '0')}`; $('w-error').textContent = ''; $('w-year').focus(); $('w-year').select(); } else if (f.contains(document.activeElement)) $('date').focus(); };
    this.when0 = open; $('date').onclick = () => open(f.hidden); $('w-close').onclick = () => open(false); f.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); open(false); } };
    f.onsubmit = e => {
      e.preventDefault(); const day = +$('w-day').value, m = +$('w-month').value, yr = +$('w-year').value, y = $('w-era').value === 'bc' ? 1 - yr : yr, t = $('w-time').value.trim().match(/^(\d{1,2})(?:[:.](\d{2}))?$/), len0 = [31, (y % 4 === 0 && (y <= 1582 || y % 100 !== 0 || y % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
      const bad = !Number.isInteger(yr) || yr < 1 || yr > 3000 ? 'Pick a year from 3000 BC to AD 3000.' : !Number.isInteger(day) || day < 1 || day > len0 ? `Pick a day from 1 to ${len0}.` : y === 1582 && m === 10 && day > 4 && day < 15 ? '5 to 14 October 1582 were skipped when the calendar changed.' : !t || +t[1] > 23 || +(t[2] ?? 0) > 59 ? 'Write the time as hours and minutes, such as 18:30.' : ''; $('w-error').textContent = bad; if (bad) return; app.setDate(at(y, m, day, +t[1], +(t[2] ?? 0))); open(false);
    };
  }

  /* ---------- the card ---------- */
  /** quiet: get everything ready but leave the card closed. */
  show(b, quiet = false) {
    this.b = b; this.allMoons = false; this.tucked = false; $('card').hidden = quiet; document.body.classList.toggle('carded', !quiet); pic(b, $('c-pic')); $('c-name').textContent = b.name; $('c-kind').textContent = b.kind; $('c-about').textContent = b.about ?? this.plainAbout(b); $('c-about').hidden = !$('c-about').textContent; $('c-body').scrollTop = 0;
    document.documentElement.style.setProperty('--c', lighten(b.color)); $('v-inside').hidden = !b.layers; $('v-orbit').hidden = b.type === 'star'; $('v-earth').hidden = b.id === 'earth'; $('v-map').hidden = b.id !== 'earth'; $('v-lock').hidden = b.type === 'craft' || b.type === 'star' || !this.W.spinPeriod(b); $('v-orbit').textContent = b.type === 'craft' ? 'Whole flight' : 'Whole orbit';
    this.live = null; this.tick(true); this.facts(); this.visits(); this.moons(); $('c-note').textContent = this.note(b); this.marks();
  }
  /** Near the ground the card about the Earth steps aside for the map, and comes back higher up. */
  tuck(on) { if (on === null || on === !!this.tucked || on && (this.b?.id !== 'earth' || $('card').hidden)) return; this.tucked = on; if (!on && this.b?.id !== 'earth') return; $('card').hidden = on; document.body.classList.toggle('carded', !on); this.app.layout(); }
  close() { this.tucked = false; $('card').hidden = true; document.body.classList.remove('carded'); this.b = null; this.sheet(false); this.app.deselect(); }
  sheet(up) { $('card').classList.toggle('up', up); $('c-grab').setAttribute('aria-expanded', up); this.app.layout(); }
  marks() { const id = this.b?.id, { app } = this; const strip = $('strip'); for (const n of strip.children) { const on = n.dataset.id === id || this.b?.type === 'moon' && this.b.parent.id === n.dataset.id; n.setAttribute('aria-current', on); if (on && this.at !== n) { this.at = n; if (strip.scrollWidth > strip.clientWidth) strip.scrollTo({ left: n.offsetLeft - (strip.clientWidth - n.offsetWidth) / 2, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); } } $('v-inside').setAttribute('aria-pressed', !!app.set.cut); $('v-lock').setAttribute('aria-pressed', !!app.camera.lock); $('c-inside').hidden = !app.set.cut; if (app.set.cut) put('c-layers', this.b.layers.map(([, col, name, text]) => el('li', { style: { '--k': col } }, el('i'), el('div', {}, el('b', {}, name), text ? el('small', {}, text) : null))).reverse()); }
  plainAbout(b) { if (b.type === 'moon') return b.irregular ? `One of ${b.parent.name}’s small outer moons, probably a passing body captured long ago.` : ''; if (b.belt !== undefined) return `One of the 38,160 bodies in the asteroid catalogue. It is drawn on its own orbit from JPL’s Small-Body Database.`; return ''; }

  dl(id, rows) { put(id, rows.filter(Boolean).map(([k, v, s]) => el('div', {}, el('dt', {}, k), el('dd', {}, v, s ? el('small', {}, s) : null)))); }

  /** Values that change as time runs. */
  tick(force) {
    const b = this.b; if (!b || $('card').hidden) return; const rows = this.now(b); if (!force && this.live?.length === rows.length) { rows.forEach(([, v, s], i) => { const n = this.live[i]; if (n.v !== v) { n.dd.firstChild.nodeValue = v; n.v = v; } if (n.s !== s && n.small) { n.small.textContent = s ?? ''; n.s = s; } }); return; }
    this.dl('c-now', rows); this.live = rows.map(([, v, s], i) => { const dd = $('c-now').children[i].lastChild; return { v, s, dd, small: dd.querySelector('small') }; });
    if (b.type === 'craft') { const gone = !this.W.exists(b, this.app.state.d); $('c-gone').hidden = !gone; $('c-now-title').hidden = $('c-now').hidden = gone; if (gone) { const before = this.app.state.d < b.t0; $('c-gone-text').textContent = before ? `Not launched yet on this date.` : `This flight had ended, or its tracking data stops, by this date.`; $('c-gone-go').textContent = `Go to ${F.day(b.t0)}, the launch`; $('c-gone-go').onclick = () => this.app.visit(b, null); } } else { $('c-gone').hidden = true; $('c-now-title').hidden = $('c-now').hidden = false; }
  }
  now(b) {
    const W = this.W, d = this.app.state.d, out = []; if (!W.exists(b, d)) return out; const E = W.get('earth'), sun = W.get('sun'), p = W.pos(b), e = W.pos(E), rs = len(p), gv = sub(p, e), re = len(gv), v = len(W.relVel(b));
    if (b.type === 'moon' && b.id !== 'moon') out.push([`From ${b.parent.name}`, F.km(len(W.rel(b))), `centre to centre`]);
    if (b.type === 'craft') { const s = W.segment(b, d); if (s.c !== 'sun' && s.c !== 'earth') { const P = W.get(s.c); out.push([`From ${P.name}`, F.km(max(0, W.height(P, s.tr.state(d)[0], d))), P.R > 2e4 ? 'above its cloud tops' : 'above its surface']); } }
    if (b.type !== 'star') out.push(['From the Sun', F.au(rs), F.km(rs)]);
    if (b.id !== 'earth') out.push(['From Earth', re < 3e6 ? F.km(re) : F.au(re), `light takes ${F.light(re)}`]);
    if (b.type !== 'star') out.push(['Speed', F.speed(v), b.type === 'moon' ? `around ${b.parent.name}` : b.type === 'craft' ? 'relative to the Sun' : 'around the Sun']);
    if (b.type === 'craft' || b.id === 'earth') { if (b.id === 'earth') { const [lo, la] = toLonLat(W.frame(b), mul(p, -1)); out.push(['Sun overhead at', F.latlon(la, lo), this.season(b)]); } return out; }
    const se = mul(e, -1), el0 = Math.atan2(len(cross(se, gv)), dot(se, gv)) * DEG, east = se[0] * gv[1] - se[1] * gv[0] > 0;
    if (b.type !== 'star') {
      const ph = Math.acos(max(-1, min(1, dot(p, gv) / rs / re))) * DEG, mag = this.magnitude(b, rs / AU, re / AU, ph, gv);
      if (mag !== null && (b.type !== 'moon' || b.id === 'moon' || b.R > 1000)) out.push(['Brightness', `Magnitude ${F.fixed(mag, 1)}`, mag < 6 ? 'visible to the naked eye' : mag < 9.5 ? 'visible in binoculars' : mag < 14 ? 'visible in a home telescope' : mag < 22 ? 'needs a large telescope' : 'beyond almost any telescope']);
      if (b.id === 'moon') out.push(['Phase', `${Math.round((1 + Math.cos(ph / DEG)) * 50)}% lit`, el0 < 6 ? 'new Moon' : el0 > 174 ? 'full Moon' : `${el0 < 84 ? 'crescent' : el0 > 96 ? 'gibbous' : 'half'}, ${east ? 'waxing' : 'waning'}`]);
      else if (b.type !== 'moon') out.push(['In Earth’s sky', el0 < 11 ? 'Lost in the Sun’s glare' : el0 > 165 ? 'Up all night' : `${east ? 'Evening' : 'Morning'} sky`, `${Math.round(el0)}° from the Sun`]);
    }
    const wide = 2 * Math.asin(min(1, b.R / re)) * DEG; if (wide * 3600 > .05) out.push(['Size seen from Earth', F.angle(wide)]); if (b.type === 'planet' && this.season(b)) out.push(['Season', this.season(b)]); return out;
  }
  /** Season in the northern half, from the height of the Sun over the equator and which way it is heading. */
  season(b) { const W = this.W, z = W.frame(b)[2], o = W.orbit(b), t = Math.acos(max(-1, min(1, dot(z, o.W)))) * DEG; if (t < 8 || t > 150) return ''; const s = p => Math.asin(dot(norm(mul(p, -1)), z)) * DEG, a = s(o.r), up = s(add(o.r, mul(norm(cross(o.W, o.r)), len(o.r) * .01))) > a; return `${a > 0 ? (up ? 'Spring' : 'Summer') : (up ? 'Winter' : 'Autumn')} in the north`; }
  magnitude(b, r, D, i, gv) {
    const k = 5 * Math.log10(r * D); switch (b.id) {
      case 'mercury': return -.42 + k + .0380 * i - .000273 * i * i + 2e-6 * i ** 3; case 'venus': return -4.40 + k + .0009 * i + .000239 * i * i - 6.5e-7 * i ** 3; case 'mars': return -1.52 + k + .016 * i; case 'jupiter': return -9.40 + k + .005 * i;
      case 'saturn': { const z = this.W.frame(b)[2], B = abs(dot(norm(gv), z)); return -8.88 + k + .044 * min(6, i) - 2.60 * B + 1.25 * B * B; } case 'uranus': return -7.19 + k; case 'neptune': return -6.87 + k; case 'pluto': return -1.00 + k;
      case 'moon': return -12.73 + .026 * i + 4e-9 * i ** 4 + 5 * Math.log10(r * D / .00257); }
    if (b.type === 'moon') { const V = { io: -1.68, europa: -1.41, ganymede: -2.09, callisto: -1.05, titan: -1.28, triton: -1.24 }[b.id]; return V === undefined ? null : V + k; } if (b.comet || b.H === undefined || b.H === null || b.H === 0) return null; return b.H + k + .03 * i;
  }

  /** Values that do not change. */
  facts() {
    const b = this.b, W = this.W, out = [], E = 12742.0, D = b.R * 2; if (b.type !== 'craft') {
      const [x, y, z] = [...b.rad].sort((p, q) => q - p), odd = z / x < .93 && !b.estimated; out.push([odd ? 'Size' : 'Diameter', odd ? `${F.num(x * 2, 4)} × ${F.num(y * 2, 4)} × ${F.num(z * 2, 4)} km` : b.unsized ? 'Never measured' : `${b.estimated ? 'About ' : ''}${F.km(D, b.estimated ? 2 : 4)}`, b.id === 'earth' ? null : D > 1000 ? (D > E ? `${F.num(D / E, 3)} times as wide as Earth` : `${Math.round(D / E * 100)}% as wide as Earth`) : b.estimated ? 'estimated from its brightness' : null]);
      if (b.gm > 0) { const m = b.gm / G, vol = 4 / 3 * PI * b.rad[0] * b.rad[1] * b.rad[2], gE = 398600.44 / 6371 ** 2, g = b.gm / b.R ** 2, me = b.gm / 398600.44; out.push(['Mass', `${F.sci(m)} kg`, b.id === 'earth' ? null : me > .9 ? `${F.num(me, 3)} times Earth’s` : me > .0005 ? `${F.num(me * 100, 2)}% of Earth’s` : null]); if (b.R > 50 && (!b.irregular || b.id === 'phoebe')) out.push(['Density', `${F.fixed(m / vol / 1e12, 2)} g/cm³`, m / vol / 1e12 < 1 ? 'lighter than water' : null]); if (b.R > 100) out.push(['Gravity', `${F.num(g * 1000, 3)} m/s²`, b.id === 'earth' ? null : `${F.num(g / gE, 2)} times Earth’s`]); if (b.R > 5) out.push(['Escape speed', F.speed(sqrt(2 * b.gm / b.R))]); }
      const s = W.spinPeriod(b); if (s) out.push(['Turns once in', F.span(abs(s)), b.type === 'moon' && !b.irregular && abs(abs(s) / b.P - 1) < .01 ? `the same face always towards ${b.parent.name}` : s < 0 ? 'backwards, compared with most planets' : 'measured against the stars']); else if (b.id === 'hyperion') out.push(['Turning', 'Tumbles, with no fixed day']);
      const o = b.type === 'star' ? null : W.orbit(b), P = b.type === 'moon' ? b.P : YEAR[b.id] ?? (o && o.e < 1 ? TAU / (sqrt(o.mu / o.a ** 3) * DAY) : 0); if (s && b.type === 'planet') out.push(['Noon to noon', F.span(1 / abs(1 / s - 1 / P))]);
      if (o && (b.type === 'planet' || b.type === 'dwarf' && (b.spin || b.id === 'pluto' || b.code) || b.id === 'moon')) { const t = Math.acos(max(-1, min(1, dot(W.frame(b)[2], o.W)))) * DEG; const back = b.type === 'planet' && s < 0; out.push(['Axis tilt', `${F.num(back ? 180 - t : t, 3)}°`, back ? 'past 90°, so it spins backwards' : null]); }
      if (b.type === 'moon') { out.push([`Orbits ${b.parent.name} in`, F.span(P)], ['Typical distance', F.km(b.a), `${F.num(b.a / b.parent.R, 3)} times ${b.parent.name}’s radius`]); if (o.e > .003) out.push(['Orbit shape', `Eccentricity ${F.fixed(b.e ?? o.e, 3)}`]); const ti = Math.acos(max(-1, min(1, dot(o.W, W.frame(b.parent)[2])))) * DEG; if (b.parent.type === 'planet') out.push(['Orbit tilt', `${F.num(ti, 3)}°`, `to ${b.parent.name}’s equator${ti > 90 ? ', running backwards' : ''}`]); }
      else if (o) { if (P) out.push([b.type === 'planet' ? 'Year' : 'Orbits the Sun in', F.span(P, b.type === 'planet' ? 5 : 4)]); const q = o.a * (1 - o.e), Q = o.a * (1 + o.e); out.push(['Distance range', o.e < 1 ? `${F.au(q)} to ${F.au(Q)}` : `${F.au(q)} at its closest`, o.e < 1 ? null : 'not bound to the Sun'], ['Orbit shape', `Eccentricity ${F.fixed(o.e, o.e < .1 ? 4 : 3)}`], b.id === 'earth' ? null : ['Orbit tilt', `${F.num(o.i * DEG, 3)}°`, o.i > PI / 2 ? 'runs backwards around the Sun' : 'to the plane of Earth’s orbit']); if (b.type === 'comet' || b.belt !== undefined && o.e > .5) { const n = this.perihelion(b, o); if (n) out.push(['Nearest the Sun', F.day(n)]); } }
      if (b.moons?.length) out.push(['Known moons', String(b.moons.length)]); if (b.key && designation(b) !== b.name) out.push(['Catalogued as', designation(b)]); if (b.H && b.type !== 'planet' && !b.comet) out.push(['Absolute magnitude', F.num(b.H, 3)]);
    }
    this.dl('c-facts', [...out.filter(Boolean), ...(b.facts ?? [])]);
  }
  /** The passage closest to the Sun nearest to the date shown (the next one if it comes round again). */
  perihelion(b, o) { const n = sqrt(o.mu / abs(o.a) ** 3) * DAY, T = TAU / n; let t = this.app.state.d - o.M / n; if (o.e < 1 && T < 80000 && t < this.app.state.d) t += T; if (b.track) { const f = x => len(b.track.state(x)[0]); let h = min(60, T / 20); for (let k = 0; k < 60; k++) { const a = f(t - h), c = f(t), e = f(t + h); if (a < c) t -= h; else if (e < c) t += h; else h /= 2; } } return isFinite(t) && abs(t) < 1.8e6 ? t : null; }
  note(b) {
    const parts = []; if (ERR[b.id]) parts.push(`Position typically within ${ERR[b.id]} km of JPL’s between 1900 and 2100.`); else if (b.id === 'moon') parts.push('Position typically within 0.7 km of JPL’s between 1900 and 2100.'); else if (b.type === 'moon') parts.push(b.kep ? 'Orbit from published observations.' : b.irregular ? `Orbit fitted to JPL’s, typically within 0.3% of its distance from ${b.parent.name}.` : `Orbit fitted to JPL’s, typically within 0.01% of its distance from ${b.parent.name}.`);
    else if (b.type === 'craft') parts.push('Path from JPL Horizons and mission tracking files.'); else if (b.belt !== undefined) parts.push('Orbit fixed as it was in mid-2026: good for decades, not centuries.'); else if (b.track) parts.push(`Path from JPL Horizons between ${F.year(F.parts(b.track.t0).y)} and ${F.year(F.parts(b.track.t1).y)}, a plain orbit outside those years.`);
    if (['lump', 'axes', 'lobes'].includes(b.shape)) parts.push(b.shape === 'lump' ? 'Its real shape is unknown, so the one shown is invented.' : 'Its overall shape is measured, the surface detail is invented.'); else if (!b.shape && !b.tex && b.type !== 'craft' && !['sun', 'venus', 'titan'].includes(b.id)) parts.push('Nobody has seen it up close, so it is drawn in one plain colour.'); return parts.join(' ');
  }
  moons() { const b = this.b, L = b.moons ?? []; $('c-moons').hidden = !L.length; if (!L.length) return; $('c-moons-title').textContent = L.length === 1 ? 'Its moon' : `${L.length} moons`; put('c-moon-list', (this.allMoons ? L : L.slice(0, 8)).map(m => this.worldButton(m))); const m = $('c-moon-more'); m.hidden = L.length <= 8; m.textContent = this.allMoons ? 'Show only the largest' : `Show all ${L.length}`; }
  visits() {
    const b = this.b, W = this.W, box = $('c-visits'); let L = []; if (b.type === 'craft') L = b.visits.map((v, i) => [b, v, i === 0 && v.planet === 'earth' ? 'Left Earth' : W.get(v.planet).name]); else if (b.type === 'planet' && b.id !== 'earth' || b.id === 'pluto') for (const c of W.list) if (c.visits) for (const v of c.visits) if (v.planet === b.id) L.push([c, v, c.name]);
    box.hidden = !L.length; if (!L.length) return; box.firstChild.textContent = b.type === 'craft' ? 'Flybys and arrivals' : 'Spacecraft that came here'; const when = v => v.orbit ? v.arrive : v.t; L.sort((p, q) => when(p[1]) - when(q[1]));
    put('c-visit-list', L.map(([c, v, name], i) => { const P = W.get(v.planet), first = c === b && i === 0 && v.planet === 'earth'; return el('li', {}, el('button', { type: 'button', onclick: () => this.app.visit(c, first ? null : v) }, el('b', {}, name), el('time', {}, v.fell ? `${F.day(v.arrive, true)} to ${F.day(v.leave, true)}` : v.orbit ? `From ${F.day(v.arrive)}` : F.day(first ? c.t0 : v.t)), first ? null : el('small', {}, v.orbit ? v.fell ? `in orbit until it plunged into ${P.name}` : `in orbit, as low as ${F.km(v.h, 3)} above it` : `passed ${F.km(max(0, v.h), 3)} above it`))); }));
  }
}
const KIND = { C: 'Centaur', K: 'Comet', I: 'Inner-belt asteroid', M: 'Main-belt asteroid', A: 'Mars-crossing asteroid', N: 'Near-Earth asteroid', O: 'Outer-belt asteroid', J: 'Jupiter Trojan', T: 'Trans-Neptunian object' };
const plainKind = s => s.toLowerCase();
/** A point on Earth typed as numbers: 48.86, 2.35 or 33.9 S 151.2 E or 48°51'30"N 2°17'40"E, latitude first. */
const coords = s => {
  const one = String.raw`([-+]?\d{1,3}(?:\.\d+)?)\s*(?:°\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*'\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*"\s*)?`, t = s.trim().toUpperCase().replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019\u2032]/g, "'").replace(/[\u201c\u201d\u2033]/g, '"'), m = t.match(new RegExp(`^${one}([NS])?\\s*[,;]?\\s*${one}([EW])?$`));
  if (!m || !/[.,;°NSEW]/.test(t) || !/[\s,;NS]/.test(t.slice(1, -1))) return null; const part = i => (abs(+m[i]) + (+m[i + 1] || 0) / 60 + (+m[i + 2] || 0) / 3600) * (/^-/.test(m[i]) !== /[SW]/.test(m[i + 3] ?? '') ? -1 : 1), lat = part(1), lon = part(5);
  if (abs(lat) > 90 || abs(lon) > 180) return null; const name = `${F.fixed(abs(lat), 4)}° ${lat < 0 ? 'S' : 'N'}, ${F.fixed(abs(lon), 4)}° ${lon < 0 ? 'W' : 'E'}`; return { place: true, typed: true, name, n: name, kind: 'x', lon, lat, k: 'Point on Earth', h: 8, size: 8 };
};
/** The number or official designation of a catalogued small body: 99942 Apophis, 1P/Halley, C/1995 O1 (Hale–Bopp), 1998 KY26. */
const designation = b => /^\d+$/.test(b.key) ? (/^\d{4} [A-Z]{2}\d*$/.test(b.name) ? `${b.key} (${b.name})` : `${b.key} ${b.name}`) : /^\d+[PI]$/.test(b.key) ? (b.name.startsWith(b.key) ? b.name : `${b.key}/${b.name}`) : /^C_/.test(b.key) ? `C/${b.key.slice(2).replace('_', ' ')} (${b.name.replace(/ \(.*/, '')})` : b.key.replace('_', ' ');
/** Keep accents readable on the dark panels. */
const lighten = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), l = (c[0] * .3 + c[1] * .59 + c[2] * .11) / 255, k = l < .62 ? (.62 - l) / (1 - l) : 0; return `rgb(${c.map(x => Math.round(x + (255 - x) * k)).join(' ')})`; };
