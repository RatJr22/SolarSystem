// Puts the pieces together: loading, the clock, moving between worlds, and mouse, touch and keyboard.
import { load } from './gl.js';
import { AU, sub, mul, len, norm, add, dFromJdUT } from './ephemeris.js';
import { World, widthFromH } from './catalogue.js';
import { Renderer } from './render.js';
import { Camera } from './camera.js';
import { Labels } from './labels.js';
import { Events, at } from './events.js';
import { Panels } from './panels.js';
import { DOT } from './ground.js';
import * as F from './format.js';

const $ = id => document.getElementById(id), { abs, min, max, PI } = Math, RAD = PI / 180;
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches, phone = matchMedia('(max-width:620px)'), touch = matchMedia('(pointer:coarse)').matches;
/** Clock speeds, in days of simulated time per second. */
const SPEED = [1 / 86400, 1 / 1440, 1 / 144, 1 / 24, .25, 1, 7, 30.4375, 365.25, 3652.5];
const SPEED_TEXT = ['Real time', '1 min per second', '10 min per second', '1 hour per second', '6 hours per second', '1 day per second', '1 week per second', '1 month per second', '1 year per second', '10 years per second'];
const the = b => ['sun', 'moon', 'jwst', 'roadster'].includes(b.id) ? `the ${b.name}` : b.name, cap = s => s[0].toUpperCase() + s.slice(1);
const FIRST = at(-2999, 1, 1), LAST = at(3000, 12, 31), today = () => dFromJdUT(Date.now() / 86400000 + 2440587.5);

/* ---------- loading ---------- */
const FILES = { planets: ['json', 113716], outer: ['json', 113176], moons: ['json', 938675], moonlist: ['json', 51899], rotation: ['json', 19067], textures: ['json', 2353], rings: ['json', 64119], stars: ['csv', 497466] };
const total = Object.values(FILES).reduce((s, f) => s + f[1], 0); let got = 0, app, failed = false;
const progress = n => { if (failed) return; got += n; const k = min(1, got / total); $('load-bar').firstElementChild.style.width = `${k * 100}%`; $('load-bar').setAttribute('aria-valuenow', Math.round(k * 100)); $('load-size').textContent = `${(got / 1e6).toFixed(1)} of ${(total / 1e6).toFixed(1)} MB`; };
const fail = (text, again) => { failed = true; $('load').classList.remove('gone'); $('load-text').textContent = text; $('load-bar').hidden = true; $('load-size').replaceChildren(); if (again) { const b = document.createElement('button'); b.className = 'main'; b.type = 'button'; b.textContent = 'Load again'; b.onclick = () => location.reload(); $('load-size').append(b); } };
const file = (name, kind) => load(`data/${name}.${kind}`, kind === 'csv' ? 'text' : 'json');

async function boot(saved) {
  const test = document.createElement('canvas').getContext('webgl2'); if (!test) return fail('This model needs WebGL 2, which is switched off or missing in this browser. Try another browser, or turn on hardware acceleration in its settings.'); test.getExtension('WEBGL_lose_context')?.loseContext();
  const data = {}; try { await Promise.all(Object.entries(FILES).map(async ([k, [kind]]) => { data[k] = await load(`data/${k}.${kind}`, kind === 'csv' ? 'text' : 'json', progress); })); } catch { return fail('Some of the data did not arrive. Check your connection.', true); }
  $('load-text').textContent = 'Setting the worlds in motion'; await new Promise(r => setTimeout(r, 30));
  try { app = window.solar = new App(data, saved ?? {}); } catch (e) { console.error(e); return fail('The 3D view could not start on this device.', true); }
}

class App {
  constructor(data, saved) {
    this.world = new World(data); const small = touch && min(screen.width, screen.height) < 820, low = (navigator.deviceMemory ?? 8) < 4;
    this.R = new Renderer($('gl'), this.world, data, { maxTex: small || low ? 4096 : 8192, budget: small || low ? 1.8e8 : 6e8, small: small || low }); this.streets(small || low); this.camera = new Camera(this.world); this.labels = new Labels($('ink'), this.R, this.world); this.events = new Events(this.world);
    this.set = { trueSize: false, names: true, orbits: true, moonOrbits: true, smallMoons: false, places: true, borders: true, roads: true, street: true, fill: false, clouds: true, surface: false, small: true, smallOrbits: false, belt: true, craft: true, craftPaths: false, stars: true, sky: true, figures: false, grid: false, zone: false, mask: new Float32Array(10).fill(1), cut: null, selected: null };
    try { const L = JSON.parse(localStorage.getItem('solar-layers') ?? '{}'); for (const k in L) if (typeof this.set[k] === 'boolean' && typeof L[k] === 'boolean') this.set[k] = L[k]; } catch { /* fine without it */ }
    this.state = { d: min(LAST, max(FIRST, saved.d ?? today())), rate: saved.rate ?? 5, playing: saved.playing ?? !calm, auto: saved.auto ?? true }; this.dirty = 4; this.quality = 1; this.slow = 0; this.dt = 1 / 60; this.last = performance.now(); this.drawn = 0; this.told = 0;
    this.world.set(this.state.d); this.panels = new Panels(this); this.layout(); this.input(); this.clock(); this.mapControls();
    const far = saved.id ? 2e9 : 1.6e9; Object.assign(this.camera, this.camera.overview(calm || saved.id ? far : 5.2e9)); if (!calm && !saved.id) { const v = this.camera.overview(far); this.camera.az -= .9; this.camera.el = .95; this.camera.view(innerHeight); this.camera.fly(this.world.get('sun'), { ...v, dur: 4.5 }); }
    this.R.tex.onload = this.R.ground.onload = this.R.atlas.onload = () => { this.dirty = max(this.dirty, 1); }; this.R.tex.onfail = () => { if (!(performance.now() - this.mapT < 60000)) { this.mapT = performance.now(); this.hint('Some maps did not arrive. Trying again.', 6); } }; new ResizeObserver(() => this.layout()).observe(document.body); new ResizeObserver(() => document.body.style.setProperty('--box', `${$('where').offsetHeight || 70}px`)).observe($('where')); phone.addEventListener('change', () => this.layout());
    $('gl').addEventListener('webglcontextlost', e => { e.preventDefault(); this.dead = true; fail('The 3D view stopped. This can happen when the device runs short of memory.', true); });
    const hot = window.claude?.hot; hot?.snapshot?.(() => ({ d: this.state.d, rate: this.state.rate, playing: this.state.playing, auto: this.state.auto, id: this.set.selected?.id, map: this.spot && [this.spot.lon, this.spot.lat, this.spot.h, this.camera.tilt, this.camera.head] }));
    requestAnimationFrame(t => { this.frame(t); $('load').classList.add('gone'); setTimeout(() => $('load').remove(), 900); this.rest(saved); });
  }

  /** Street level asks map services on the internet, so it is there only in editions of the page that may do so (see the street line in index.html). */
  async streets(small) {
    const list = document.querySelector('meta[name=street]')?.content; if (!list) return; try { const { Street } = await import('./street.js'), T = this.R.street = new Street(this.R.G, this.R.ground, { small, list }); T.onload = () => { this.dirty = max(this.dirty, 1); }; document.body.classList.add('street'); this.dirty = max(this.dirty, 2); } catch (e) { console.error(e); }
  }

  /** Everything that can arrive while the picture is already up. */
  async rest(saved) {
    const W = this.world, want = saved.id ?? decodeURIComponent(location.hash.slice(1)); if (want && W.get(want)) this.go(W.get(want), { hash: false }); if (saved.map && want === 'earth') { const [lon, lat, h, tilt, head] = saved.map; this.goPlace({ lon, lat, h, tilt, head }, true); }
    addEventListener('hashchange', () => { const id = decodeURIComponent(location.hash.slice(1)), b = W.get(id); if (b && b !== this.set.selected) this.go(b, { hash: false }); });
    try {
      const [small, facts, craft, shapes, features, figures] = await Promise.all([file('small', 'json'), file('smallfacts', 'json'), file('craft', 'json'), file('shapes', 'json'), file('features', 'json'), file('constellations', 'json')]);
      W.addSmall(small, facts); W.addCraft(craft); this.R.shapes = shapes; this.labels.features = features; this.R.figures = this.R.makeFigures(figures); W.tick++; this.panels.lists(); this.dirty = 2; if (this.panels.b) { this.panels.visits(); this.panels.moons(); this.panels.facts(); }
      if (want && !this.set.selected && W.get(want)) this.go(W.get(want), { hash: false }); if (!saved.id && !want) this.hello();
      const rows = (await file('asteroids', 'csv')).trim().split('\n').slice(1).map(l => { const a = l.split(','); for (let i = 1; i < 9; i++) a[i] = a[i] === '' ? 0 : +a[i]; if (!a[8] && a[7] && a[9] !== 'K') { a[8] = widthFromH(a[7], a[9]); a[10] = 1; } return a; }); this.R.setBelt(rows); this.beltRows = rows; this.panels.addCatalogue(rows); this.dirty = 2;
      if (want && !this.set.selected && /^c\d+$/.test(want) && rows[+want.slice(1)]) this.go(W.beltBody(+want.slice(1), rows[+want.slice(1)]), { hash: false });
    } catch (e) { console.error(e); this.hint('Some of the data did not arrive, so asteroids, comets or spacecraft may be missing. Reload to try again.', 12); }
  }
  hello() { let seen; try { seen = localStorage.getItem('solar-seen'); localStorage.setItem('solar-seen', '1'); } catch { /* shown again next time */ } if (!seen) this.hint(touch ? 'Drag to turn, pinch to zoom, tap a world to visit it' : 'Drag to turn, scroll to zoom, click a world to visit it', 9); }
  hint(text, sec) { const h = $('hint'); h.textContent = text; h.hidden = false; clearTimeout(this.hintT); this.hintT = setTimeout(() => { h.hidden = true; }, sec * 1000); }

  /* ---------- one frame ---------- */
  frame(now) {
    if (this.dead) return; requestAnimationFrame(t => this.frame(t)); const real = (now - this.last) / 1000, dt = min(.1, max(0, real)), s = this.state; this.last = now; if (document.hidden) return; let live = false; this.dt += (dt - this.dt) * .1;
    if (s.playing && !this.wait) {
      const r = SPEED[abs(s.rate)] * (s.rate < 0 ? -1 : 1), step = r * (abs(s.rate) < 1 ? min(5, real) : dt); let d = s.d + step; if (d > LAST || d < FIRST) { d = min(LAST, max(FIRST, d)); this.play(false); this.hint(d === LAST ? 'The model ends with AD 3000' : 'The model begins in 3000 BC', 6); }
      if (this.reach(d)) s.d = d; live = !(this.R.home?.flat >= 1) && (abs(s.rate) > 0 || now - this.drawn > 200); // low over the Earth, in plain daylight, the clock alone changes nothing
    }
    this.world.step = s.playing ? SPEED[abs(s.rate)] * this.dt : 0; if (this.camera.update(dt)) live = true; if (this.R.home && (this.R.ground.live || this.labels.live || this.R.street?.live)) live = true; if (live || this.dirty > 0) { this.dirty--; this.draw(now); this.pace(real, live); } if (now - this.told > 180) { this.told = now; this.tell(); }
  }
  draw(now) {
    this.drawn = now; this.world.set(this.state.d); const v = this.camera.view(this.h), set = this.set; if (set.cut && (this.camera.focus !== set.cut.b || this.camera.obs)) this.cut(false); const items = this.R.draw(v, set, calm ? 0 : now / 1000); this.labels.draw(items, set); this.items = items;
  }
  /** Fewer pixels when the device cannot keep up, more again when it can. */
  pace(real, live) {
    if (!live || real > .5) return; this.slow = this.slow * .92 + (real > .034 ? 1 : real < .021 ? -1 : 0) * .08; const q = this.quality; if (this.slow > .7 && q > .5) { this.quality = max(.5, q * .8); this.slow = 0; this.size(); } else if (this.slow < -.93 && q < 1) { this.quality = min(1, q * 1.12); this.slow = 0; this.size(); }
  }
  size() { const dpr = min(2, devicePixelRatio || 1); this.R.resize(this.w, this.h, max(.6, (this.set.cut ? max(2, dpr) : dpr) * this.quality)); this.labels.resize(this.w, this.h, dpr); this.dirty = max(this.dirty, 2); } // a cut-open world has hard edges, so it gets extra pixels

  /** Where the panels leave room for the picture. */
  layout() {
    const w = this.w = innerWidth, h = this.h = innerHeight, box = id => { const e = $(id); return e && !e.hidden && e.offsetParent !== null || e && getComputedStyle(e).position === 'fixed' && !e.hidden && getComputedStyle(e).display !== 'none' ? e.getBoundingClientRect() : null; }, card = box('card'), side = box('side'), small = phone.matches, dock = this.deep ? { top: innerHeight - 8 } : $('dock').getBoundingClientRect();
    const watch = box('watch'), l = side && !small ? side.right : 0, r = card && !small ? w - card.left : 0, t = watch ? watch.bottom + 4 : small ? 56 : 64, b = h - (card && small ? card.top : dock.top) + 4; for (const [k, v] of [['--l', l], ['--r', r], ['--b', b]]) document.body.style.setProperty(k, `${Math.round(v)}px`); this.camera.box = { w: max(160, w - l - r), h: max(160, h - t - b), H: h, W: w }; this.camera.want = [(r - l) / 2, (b - t) / 2]; if (!this.placed) { this.camera.shift = [...this.camera.want]; this.placed = true; }
    const over = ['map', 'where'].map(box).filter(Boolean).map(q => [q.left - 4, q.top - 4, q.right + 4, q.bottom + 4]); this.labels.safe = { l, r, t, b: h - dock.top }; this.labels.keep = [[0, 0, w, small ? 50 : 58], [0, dock.top, w, h]].concat(watch ? [[watch.left - 4, watch.top - 4, watch.right + 4, watch.bottom + 4]] : [], card ? [[card.left - 4, card.top - 4, card.right + 4, card.bottom + 4]] : [], side ? [[side.left, side.top, side.right + 4, side.bottom]] : [], over); this.size();
  }

  /** Text that follows the clock. */
  tell() {
    const s = this.state, day = F.day(s.d, phone.matches), t = abs(s.rate) > 6 && s.playing ? '' : F.clock(s.d, abs(s.rate) < 2 || !s.playing); if ($('date-day').textContent !== day) $('date-day').textContent = day; if ($('date-time').textContent !== t) $('date-time').textContent = t; this.panels.tick(); this.notice(); this.mapState();
    const C = this.camera, wide = !C.obs && (C.focus.type === 'star' ? C.dist > 3e7 : C.dist > C.focus.R * 90), z = $('sizes'); z.hidden = !wide; const text = this.set.trueSize ? 'True sizes. Enlarge the worlds' : 'Worlds are enlarged. Show true sizes'; if (z.textContent !== text) z.textContent = text;
  }
  /** What is being watched, when it is a great moment or a view from the ground. */
  notice() {
    const o = this.camera.obs, m = this.note, w = $('watch'), put = (id, t) => { if ($(id).textContent !== t) $(id).textContent = t; }; w.hidden = !o && !m; if (w.hidden) { if (this.noteH) { this.noteH = 0; this.layout(); } return; } const b = this.set.selected;
    put('watch-name', m ? m.name : `${cap(the(o.target))} from ${the(o.host)}`); put('watch-more', `${o?.site && o.target.id === 'sun' ? `${this.R.eclipsed > .9999 ? 'The Sun is completely covered' : `${Math.round(this.R.eclipsed * 100)}% of the Sun is covered`}. ` : ''}${m ? m.text : `The view is ${F.angle(o.fov / RAD)} tall.`}`);
    put('watch-leave', o ? 'Leave' : 'Close'); $('watch-card').hidden = !b || !$('card').hidden; if (b) put('watch-card', `About ${the(b)}`); const h = w.offsetHeight; if (h !== this.noteH) { this.noteH = h; this.layout(); }
  }

  /* ---------- time ---------- */
  clock() {
    $('play').onclick = () => this.play(!this.state.playing); $('rate').oninput = () => { this.state.auto = false; this.rate(+$('rate').value); this.play(true); }; $('now').onclick = () => { this.setDate(today()); }; this.rate(this.state.rate); this.play(this.state.playing);
    $('sizes').onclick = () => { this.set.trueSize = !this.set.trueSize; this.panels.syncLayers(); this.changed('trueSize'); }; $('watch-leave').onclick = () => this.leave(); $('watch-card').onclick = () => { this.panels.show(this.set.selected); this.layout(); }; $('home').onclick = () => this.home();
    const full = $('full'); if (document.fullscreenEnabled) { full.hidden = false; full.onclick = () => { const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); p?.catch?.(() => { full.hidden = true; }); }; }
  }
  play(on) { this.state.playing = on; $('play-ico').setAttribute('href', on ? '#i-stop' : '#i-go'); $('play').setAttribute('aria-label', on ? 'Stop time' : 'Start time'); this.world.step = 0; this.dirty = max(this.dirty, 2); }
  rate(i) { i = max(-9, min(9, i)); this.state.rate = i; $('rate').value = i; const t = (i < 0 ? '−' : '') + SPEED_TEXT[abs(i)]; $('rate-text').textContent = t; $('rate').setAttribute('aria-valuetext', i < 0 ? `backwards, ${SPEED_TEXT[-i]}` : t); }
  setDate(d) { this.state.d = min(LAST, max(FIRST, d)); this.reach(this.state.d); this.dirty = 2; this.told = 0; if (this.panels.b) { this.panels.tick(true); this.panels.facts(); } }
  /** The giant planets before 1550 and after 2733 come from a second file, fetched when first needed. */
  reach(d) {
    if (this.world.eph.covers(d)) return true; if (this.wait) return false; this.wait = true; this.hint('Loading positions for distant centuries', 20); file('outer_long', 'json').then(j => { this.world.eph.addOuter(j); this.world.d = NaN; this.world.tick++; $('hint').hidden = true; }).catch(() => { this.hint('Those positions did not arrive. Check your connection.', 8); this.play(false); this.state.d = min(at(2733, 1, 1), max(at(1551, 1, 1), this.state.d)); }).finally(() => { this.wait = false; this.dirty = 2; }); return false;
  }
  /** Until someone sets the speed, each place gets one that suits it: about a minute for one turn of the world in view. */
  suit(b) { if (!this.state.auto) return; const p = b && abs(this.world.spinPeriod(b) ?? 0) / 75; if (!b || b.type === 'star') return this.rate(5); if (b.type === 'craft') { const s = this.world.exists(b, this.state.d) ? this.world.segment(b, this.state.d) : null; return this.rate(s && s.c !== 'sun' ? 3 : 5); } if (b.comet || !p) return this.rate(b.comet ? 5 : 2); let best = 2, e = 9; for (let i = 1; i <= 5; i++) { const q = abs(Math.log(SPEED[i] / p)); if (q < e) { e = q; best = i; } } this.rate(best); }

  /* ---------- places ---------- */
  setHash(id) { const h = id ? `#${id}` : ' '; if (location.hash.slice(1) !== id) try { history.replaceState(null, '', id ? h : location.pathname + location.search); } catch { /* not every frame allows it */ } }
  go(b, { view, hash = true, quick = calm, rate = true, keep } = {}) {
    this.cut(false); this.note = null; const obs = this.camera.obs; this.set.selected = b; if (!$('card').hidden && this.panels.b === b) this.panels.marks(); else this.panels.show(b); if (phone.matches) { this.panels.sheet(false); if (this.panels.open) this.panels.side(null); } else if (innerWidth < 1020 && this.panels.open) this.panels.side(null);
    this.layout(); this.world.set(this.state.d); this.camera.fly(b, view ?? {}, quick || !!obs); if (obs) this.blink(); if (rate) this.suit(b); if (hash) this.setHash(b.id); this.panels.marks(); this.told = 0; this.dirty = 2;
  }
  whole(b) { this.cut(false); this.note = null; this.world.set(this.state.d); const obs = this.camera.obs; let v; if (b.type === 'craft' && b.segs.every(s => s.c !== 'sun')) v = this.camera.track(this.world.get('earth'), b, b.t0, b.t1); else if (b.type === 'craft') { let m = 0; for (let i = 0; i <= 80; i++) m = max(m, len(this.world.posAt(b, b.t0 + (b.t1 - b.t0) * i / 80))); v = this.camera.overview(max(1.7e8, m)); } else v = this.camera.orbitView(b); this.camera.fly(b, v, calm || !!obs); if (obs) this.blink(); if (this.state.auto) this.rate(b.type === 'moon' && b.P < 40 ? (b.P < 3 ? 3 : 4) : b.type === 'craft' ? (b.t1 - b.t0 > 6000 ? 7 : b.t1 - b.t0 > 300 ? 6 : 4) : this.world.orbit(b).a > 1e9 ? 7 : 6); this.panels.marks(); }
  home() { this.panels.close(); this.setHash(''); this.note = null; const obs = this.camera.obs; this.layout(); this.camera.fly(this.world.get('sun'), this.camera.overview(this.camera.dist > 6e9 && this.camera.focus.type === 'star' ? 1.6e9 : this.camera.focus.type === 'star' && this.camera.dist > 3e9 && !obs ? 4.9e9 : 1.6e9), calm || !!obs); if (obs) this.blink(); this.suit(null); if (phone.matches && this.panels.open) this.panels.side(null); }
  deselect() { this.set.selected = null; this.cut(false); this.layout(); for (const n of $('strip').children) n.setAttribute('aria-current', false); this.dirty = 2; }
  lock(on) { if (this.camera.flight || this.camera.obs || this.camera.focus !== this.panels.b) { this.go(this.panels.b, { view: { lock: on, ...this.lockView(on) } }); return; } this.camera.setLock(on); this.panels.marks(); this.dirty = 2; }
  lockView(on) { if (!on) return {}; const b = this.panels.b, p = this.camera.portrait(b), v = this.camera.dirOf(b, p.az, p.el, false), [az, el] = this.camera.anglesOf(b, v, true); return { az, el }; }
  cut(on) {
    const b = this.panels?.b; if (on && b?.layers) { if (this.camera.focus !== b || this.camera.obs || this.camera.dist > b.R * 12) this.go(b, { quick: true }); this.world.set(this.state.d); const R = this.camera.view(this.h).R, [r, , back] = R; this.set.cut = { b, A: norm(add(mul(back, .75), mul(r, .66))), B: norm(add(mul(back, .75), mul(r, -.66))) }; } else this.set.cut = null; if (!!this.set.cut !== !!this.wasCut) { this.wasCut = !!this.set.cut; this.size(); } if (this.panels?.b) this.panels.marks(); if (on && phone.matches) this.panels.sheet(false); this.dirty = 2;
  }
  blink() { for (const id of ['gl', 'ink']) { const c = $(id); c.classList.remove('blink'); void c.offsetWidth; c.classList.add('blink'); } }

  /* ---------- the map of the Earth ---------- */
  /** Fly down to a place on the Earth. h: height in km; left out, it follows from the kind of place and how sharp the pictures there are. */
  goPlace(p, quick = calm) {
    const C = this.camera, E = this.world.get('earth'), G = this.R.ground, T = this.set.street && !this.R.street?.down ? this.R.street : null, per = this.per, el = Math.atan((1 - .0066943799901) * Math.tan(p.lat * RAD)), az = p.lon * RAD, high = z => 78.2715 / (2 ** z * per), best = () => { const z = p.z ?? 8, k = (p.kind ?? 't')[0], land = G.ready ? G.finest(p.lon, p.lat) > 0 : !!p.h && !p.typed, close = T && land && 'ox'.includes(k); let h = p.h; if (!h) { h = high({ K: z + 2.1, n: 3, s: min(8.5, max(5.5, z + 2.4)), c: 11.3, t: 12, v: 13, q: 13.4, w: min(11, max(3, z + 2)), m: z + 2, r: z + 2, i: min(12, z + 2.4), e: 11.8, a: 13, p: 10.5, x: 14.4, o: 17.4 }[k] ?? 12); if (G.ready && 'ctvqeax'.includes(k) && !(T && land)) h = max(h, DOT[G.finest(p.lon, p.lat)] / (2.4 * per)); } if (close) { if (k === 'x') h = min(h, high(16)); if (Math.hypot((p.lon - (this.spot?.lon ?? 999)) * Math.cos(p.lat * RAD), p.lat - (this.spot?.lat ?? 0)) * 111 < C.height * 3 && C.height > .02) h = min(h, C.height); } return h; };
    const down = () => { C.floor = min(best(), this.floorAt(p.lon, p.lat)); C.goTo(az, el, best(), { quick, tilt: p.tilt ?? 0, head: p.head ?? 0 }); this.dirty = 2; }; this.cut(false); if (this.panels.open && innerWidth < 1020) this.panels.side(null); G.start(); this.R.atlas.start(); T?.start();
    if (C.focus === E && !C.flight && !C.obs && C.dist < E.R * 9) { if (this.set.selected !== E) { this.set.selected = E; this.panels.marks(); } return down(); } this.go(E, { quick, view: { lock: true, az, el, dist: E.R + max(9500, best() * 1.4) } }); if (quick) down(); else C.after = down;
  }
  /** Kilometres of ground in one CSS pixel at a distance of 1 km. */
  get per() { return 2 * Math.tan(this.camera.fov / 2) / this.h; }
  /** How low the camera may go: close enough to see the finest dots of a place grow large, no closer. */
  floorAt(lon, lat) { const G = this.R.ground, T = this.R.street; if (T?.able(lon, lat)) { const p = T.photo(lon, lat); return p ? max(.05, min(.25, p.m / (2600 * this.per))) : .1; } return G.ready ? [400, 90, 11, 3.6, 1.1][G.finest(lon, lat)] : 300; }
  mapControls() {
    const C = this.camera, turn = (tilt, head) => { if (C.height < 9000) { C.goTo(C.az, C.el, C.height, { tilt, head, quick: calm }); this.dirty = 2; } }; $('m-north').onclick = () => turn(0, 0); $('m-tilt').onclick = () => turn(C.tilt > .1 ? 0 : 60 * RAD, C.head); $('m-in').onclick = () => this.closer(); $('m-out').onclick = () => this.closer(undefined, undefined, -3.6); $('m-globe').onclick = () => this.globe();
    $('v-map').onclick = () => { const E = this.world.get('earth'), s = this.spot; if (s && s.h < 9000) this.go(E); else if (s) this.goPlace({ lon: s.lon, lat: s.lat, h: 1500 }); else { const S = norm(sub(this.camera.view(this.h).cam, this.world.pos(E))), f = this.world.frame(E), q = f.map(a => a[0] * S[0] + a[1] * S[1] + a[2] * S[2]); this.goPlace({ lon: Math.atan2(q[1], q[0]) / RAD, lat: C.focus === E ? Math.asin(q[2]) / RAD : 25, h: 1500 }); } };
  }
  /** Back out until the whole Earth is in view, above the same place. */
  globe() { const E = this.world.get('earth'), C = this.camera; this.go(E, { rate: false, view: C.focus === E && !C.obs ? { lock: C.lock, az: C.az, el: max(-.6, min(.6, C.el)) } : {} }); }
  /** Position, height and sharpness on screen while the map is up. */
  mapState() {
    const n = this.R.home, C = this.camera, on = !!n && C.focus.id === 'earth' && !C.obs; if (on) { const d = n.S.dir, free = !C.lock || C.flight, lon = free ? Math.atan2(d[1], d[0]) : Math.atan2(Math.sin(C.az), Math.cos(C.az)), e = free ? Math.asin(d[2]) : C.el; this.spot = { lon: lon / RAD, lat: Math.atan(Math.tan(e) / (1 - .0066943799901)) / RAD, h: free ? n.S.alt : C.dist - C.base() }; } else this.spot = null;
    const deep = on && !C.flight && this.spot.h < (this.deep ? 4200 : 3200); if (deep !== !!this.deep) { this.deep = deep; document.body.classList.toggle('mapping', deep); for (const id of ['strip', 'time']) $(id).inert = deep; if (deep) this.panels.when0(false); this.layout(); } // near the ground the map has the screen to itself
    if ($('map').hidden === on) { $('map').hidden = $('where').hidden = !on; this.layout(); if (on && n.S.alt < 9000) this.mapHint(); } $('v-map').setAttribute('aria-pressed', on && this.spot.h < 9000); this.panels.tuck(on && !C.flight ? this.spot.h < 3200 ? true : this.spot.h > 4200 ? false : null : on ? null : false); if (!on) return;
    const { lon, lat, h } = this.spot, G = this.R.ground, T = this.R.street, k = h > 3000 ? 0 : h > 300 ? 1 : h > 30 ? 2 : h > 3 ? 3 : h > .3 ? 4 : 5, put = (id, t) => { if ($(id).textContent !== t) $(id).textContent = t; }, L = G.ready ? G.finest(lon, lat) : 0, P = T?.on && L ? T.photo(lon, lat) : null, sharp = P ? `sharpest picture here ${P.m < 1 ? `${F.num(P.m * 100, 1)} cm` : `${F.num(P.m, 2)} m`} per dot` : T?.painted && Math.log2(78.2715 / (h * this.per)) > (L > 3 ? 15.3 : 14.2) ? 'no aerial photo here, drawn from map data' : `sharpest picture here ${['2.4 km', '594 m', '148 m', '37 m', '9.3 m'][L]} per dot`; C.floor = this.floorAt(lon, lat); if (h < 9000) this.mapHint(); if (T) { this.credit(T); this.lift(T, h); }
    put('w-pos', `${F.fixed(abs(lat), k)}° ${lat < 0 ? 'S' : 'N'}, ${F.fixed(abs(lon), k)}° ${lon < 0 ? 'W' : 'E'}`); put('w-more', `${F.km(h, 3)} up${G.ready && h < 3000 ? `, ${sharp}` : ''}${(G.waiting || T?.waiting) && h < 9000 ? ', loading' : ''}`);
    $('m-needle').style.transform = `rotate(${(-C.head / RAD).toFixed(1)}deg)`; const wide = Math.ceil($('where').offsetWidth / 24) * 100 + Math.ceil($('where').offsetHeight / 10); if (wide !== this.wide) { this.wide = wide; this.layout(); } $('m-tilt').setAttribute('aria-pressed', C.tilt > .1); $('m-google').href = `https://earth.google.com/web/@${lat.toFixed(6)},${lon.toFixed(6)},0a,${Math.round(h * 1000)}d,35y,${(C.head / RAD).toFixed(1)}h,${(C.tilt / RAD).toFixed(1)}t,0r`;
  }
  /** Names whoever made what is in view: the street map and each aerial photo. */
  credit(T) {
    const on = T.on && T.shown.length > 0, L = on ? [...T.used].sort((a, b) => b.rank - a.rank) : [], key = `${on}${L.map(s => s.id)}`; if (key === this.credited) return; this.credited = key; const a = (text, href) => Object.assign(document.createElement('a'), { textContent: text, href, target: '_blank', rel: 'noopener noreferrer' }), osm = a('OpenStreetMap', 'https://www.openstreetmap.org/copyright'), out = on ? [a('OpenFreeMap', 'https://openfreemap.org'), ' © ', a('OpenMapTiles', 'https://www.openmaptiles.org/'), ' Data from ', osm] : ['© ', osm];
    const seen = new Set(); for (const s of L) if (!seen.has(s.by)) { seen.add(s.by); out.push(seen.size > 1 ? ', ' : ', photos ', a(s.by, s.at)); } $('w-credit').replaceChildren(...out, ', Copernicus Sentinel 2021');
  }
  /** Without the street map there is nothing sharp to see this low, so the view goes back up. */
  lift(T, h) { const C = this.camera; if (T.down && T.on && h < C.floor * .9 && !C.glide && !C.flight) { C.goTo(C.az, C.el, C.floor, { tilt: C.tilt, head: C.head, quick: calm }); this.hint('The street map does not answer. Trying again.', 7); this.dirty = 2; } }
  mapHint() { if (this.taught) return; this.taught = true; let seen; try { seen = localStorage.getItem('solar-map'); localStorage.setItem('solar-map', '1'); } catch { /* shown again next time */ } if (!seen) this.hint(touch ? 'Drag the ground, pinch to zoom, move two fingers up or down to tilt' : 'Drag the ground, scroll to zoom, drag with the right button to tilt and turn', 9); }

  /** Look at a world from Earth, close in if it shows a disc, otherwise with the sky around it. */
  fromEarth(b) { const W = this.world; W.set(this.state.d); if (!W.exists(b, this.state.d)) this.setDate(b.t0 + 5); const g = len(sub(W.pos(b), W.pos(W.get('earth')))), wide = 2 * b.R * (b.id === 'saturn' ? 2.3 : 1) / g, { w, h, H } = this.camera.box, disc = wide / RAD * 3600 > 1.2; this.watch({ host: W.get('earth'), target: b, fov: disc ? wide * H / (min(w, h) * .5) : 24 * RAD }, b); if (!disc) { this.set.figures = true; this.panels.syncLayers(); } if (this.state.auto) this.rate(2); }
  watch(o, sel) { this.cut(false); this.note = null; this.set.selected = sel; this.camera.observe(o); this.blink(); this.panels.marks(); this.dirty = 2; this.layout(); }
  leave() { const b = this.set.selected, o = this.camera.obs; this.note = null; if (this.fig !== undefined) { this.set.figures = this.fig; this.fig = undefined; } if (o) { if (b) this.go(b, { quick: true }); else this.home(); } this.dirty = 2; }

  /** Jump to one of the great moments, or to an event worked out by the model. */
  moment(m) {
    const W = this.world, C = this.camera, b = W.get(m.sel), run = () => {
      this.cut(false); this.state.d = min(LAST, max(FIRST, m.d)); if (!this.reach(m.d)) return setTimeout(run, 200); W.set(m.d); this.set.selected = b; this.panels.show(b, true); this.panels.sheet(false); if (innerWidth < 1180) this.panels.side(null); this.note = m; if (m.obs) C.obs = { host: W.get(m.obs.host), target: W.get(m.obs.target), fov: 1, off: [0, 0] }; else C.obs = null; this.notice(); this.layout(); C.shift = [...C.want];
      if (m.obs) { const { host, target, fov, site } = m.obs, k = C.box.H / min(C.box.w, C.box.h) * .8; C.observe({ host: W.get(host), target: W.get(target), fov: min(70, fov * max(1, k)) * RAD, site: site && (f => this.events.site(f, ...site)) }); }
      else if (m.fly?.span) { const f = W.get(m.fly.focus); C.fly(f, C.track(f, b, m.d, m.d + m.fly.span), true); }
      else if (m.fly) { const f = W.get(m.fly.focus), k = C.box.H / min(C.box.w * 1.1, C.box.h) * .8, dist = (m.fly.km ?? m.fly.r * f.R) * max(1, k); let az, el; if (m.fly.azel) [az, el] = m.fly.azel.map(x => x * RAD); else { const S = norm(mul(W.pos(f), -1)), z = W.frame(f)[2], [a, q] = m.fly.sun.map(x => x * RAD), v = [S[0] * Math.cos(a), S[1] * Math.cos(a), S[2] * Math.cos(a)], e = norm([z[1] * S[2] - z[2] * S[1], z[2] * S[0] - z[0] * S[2], z[0] * S[1] - z[1] * S[0]]), n = [S[1] * e[2] - S[2] * e[1], S[2] * e[0] - S[0] * e[2], S[0] * e[1] - S[1] * e[0]], s = Math.sin(a); [az, el] = C.anglesOf(f, norm(v.map((x, i) => x + s * (e[i] * Math.cos(q) + n[i] * Math.sin(q)))), false); } C.fly(f, { focus: f, dist, az, el }, true); }
      else C.fly(b, {}, true);
      this.note = m; this.state.auto = true; this.rate(m.rate); this.play(!calm); this.setHash(b.id); this.panels.marks(); this.panels.tick(true); this.panels.facts(); this.blink(); this.told = 0; this.dirty = 3;
    }; run();
  }
  /** Go to a spacecraft's launch or to one of its encounters, starting a little before the closest point. */
  visit(c, v) {
    const W = this.world, pace = t => { let k = 1, e = 9; for (let i = 1; i <= 5; i++) { const q = abs(Math.log(SPEED[i] * 12 / t)); if (q < e) { e = q; k = i; } } return k; }; if (!v) return this.moment({ name: `${cap(the(c))} leaves Earth`, text: c.about, d: c.t0 + .005, rate: 2, sel: c.id, fly: { focus: 'earth', span: min(.15, c.t1 - c.t0) } });
    const P = W.get(v.planet), t = v.orbit ? v.arrive : v.t, s = W.segment(c, t), [r, q] = s.tr.state(max(s.a, t)), above = P.R > 2e4 ? 'cloud tops' : 'surface', rate = pace(4 * max(len(r), P.R * 2.5) / len(q)), lead = SPEED[rate] * 12, from = max(s.a, t - lead), to = t + lead * .8, h = v.orbit ? v.first[2] : v.h;
    this.moment({ name: v.orbit ? `${cap(the(c))} arrives at ${P.name}` : `${cap(the(c))} passes ${P.name}`, text: `Closest point ${F.day(t)}, ${F.clock(t)}, ${F.km(max(0, h), 3)} above the ${above}.${v.fell ? ` It circles ${P.name} until its plunge on ${F.day(v.leave)}.` : v.orbit ? ` From here on it circles ${P.name}.` : ''}`, d: from, rate, sel: c.id, fly: { focus: P.id, span: to - from } });
  }
  changed(k) {
    if (k === 'figures') this.fig = undefined; const C = this.camera, s = this.spot; if (k === 'street' && !this.set.street && s && C.height < 1e3) { this.R.street.on = false; C.floor = this.floorAt(s.lon, s.lat); if (s.h < C.floor) C.goTo(C.az, C.el, C.floor, { tilt: C.tilt, head: C.head, quick: calm }); } if (k === 'surface' && this.set.surface && !['venus', 'titan'].includes(this.camera.focus.id)) this.hint('Visit Venus or Titan to see the difference', 5); this.dirty = 2; const keep = {}; for (const q in this.set) if (typeof this.set[q] === 'boolean') keep[q] = this.set[q]; try { localStorage.setItem('solar-layers', JSON.stringify(keep)); } catch { /* fine without it */ }
  }

  /* ---------- mouse, touch and keys ---------- */
  input() {
    const c = $('gl'), P = new Map(), C = this.camera; let vel = [0, 0], pinch = 0, mid = null, t0 = 0, moved = 0, grab = null, mode = '', ang = 0, twist = 0, from = null, last = null; const wake = () => { this.dirty = max(this.dirty, 2); }, near = () => C.height < 5000, wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
    const turn = (dx, dy) => { const g = 2 * Math.tan(C.fov / 2) / this.h; if (C.obs) return [dx / (this.h / 2), dy / (this.h / 2)]; const R = C.focus.R, k = C.focus.type === 'craft' ? .0055 : min(.0055, max((C.focus.id === 'earth' ? C.dist - C.base() : C.dist - R) / R * g, 1e-9 + (C.focus.id === 'earth' ? 0 : 2e-5))), s = Math.sin(C.head), q = Math.cos(C.head); return [(dy * s - dx * q) * k, (dx * s + dy * q) * k]; };
    c.onpointerdown = e => {
      c.classList.add('hand'); c.setPointerCapture(e.pointerId); P.set(e.pointerId, [e.clientX, e.clientY]); C.spin = [0, 0, 0]; C.glide = null;
      if (P.size === 1) { moved = 0; t0 = e.timeStamp; vel = [0, 0]; mode = near() && (e.button === 2 || e.shiftKey || e.ctrlKey) ? 'lean' : ''; grab = near() && !mode ? C.hit(e.clientX, e.clientY) : null; }
      else { const [a, b] = [...P.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; ang = Math.atan2(b[1] - a[1], b[0] - a[0]); twist = 0; mode = ''; from = [a, b]; moved = 99; } c.focus({ preventScroll: true }); if (!$('when').hidden) this.panels.when0(false);
    };
    c.onpointermove = e => {
      const p = P.get(e.pointerId), x = e.clientX, y = e.clientY; if (!p) { if (e.pointerType === 'mouse') { const b = this.pick(x, y); c.classList.toggle('hit', !!b); if (this.labels.hover !== b) { this.labels.hover = b; wake(); } } return; } const dx = x - p[0], dy = y - p[1]; P.set(e.pointerId, [x, y]);
      if (P.size === 1) {
        moved += abs(dx) + abs(dy); if (moved <= 5) return; c.classList.add('drag'); wake(); if (mode === 'lean') return C.lean(-dy * .0055, dx * .0055);
        const az = C.az, el = C.el; let a, b; if (grab && C.pin(grab, x, y)) { a = wrap(C.az - az); b = C.el - el; } else { grab = null; [a, b] = turn(dx, dy); C.rotate(a, b); } const dt = max(.004, (e.timeStamp - t0) / 1000); t0 = e.timeStamp; vel = [vel[0] * .6 + a / dt * .4, vel[1] * .6 + b / dt * .4];
      } else if (P.size === 2) {
        const [a, b] = [...P.values()], q = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], t = Math.atan2(b[1] - a[1], b[0] - a[0]); wake();
        if (!near()) { if (pinch > 0 && q > 0) C.zoom(Math.log(pinch / q) * 1.25); C.rotate(...turn(m[0] - mid[0], m[1] - mid[1])); }
        else {
          // two fingers: spread to zoom, twist to turn, both up or down together to lean
          twist += wrap(t - ang); const u = from.map((f, i) => [[a, b][i][0] - f[0], [a, b][i][1] - f[1]]), up = min(abs(u[0][1]), abs(u[1][1])); if (!mode) { if (up > 10 && u[0][1] * u[1][1] > 0 && up > 1.6 * max(abs(u[0][0]), abs(u[1][0])) && abs(from[0][0] - from[1][0]) > abs(from[0][1] - from[1][1]) * .8) mode = 'tilt'; else if (max(Math.hypot(...u[0]), Math.hypot(...u[1])) > 26) mode = 'move'; }
          if (mode === 'tilt') C.lean(-(m[1] - mid[1]) * .008, 0); else if (mode) { const G = C.hit(...mid); if (abs(twist) > .16) C.lean(0, -wrap(t - ang)); if (pinch > 0 && q > 0) C.zoom(Math.log(pinch / q)); if (G) C.pin(G, ...m); }
        } pinch = q; mid = m; ang = t;
      }
    };
    const up = e => {
      if (!P.delete(e.pointerId)) return; c.classList.remove('drag'); if (P.size === 1) { const [q] = P.values(); vel = [0, 0]; mode = ''; grab = near() ? C.hit(...q) : null; return; } if (e.type === 'pointercancel') return; const x = e.clientX, y = e.clientY;
      if (moved <= 5) { if (e.pointerType === 'touch' && last && e.timeStamp - last[2] < 320 && Math.hypot(x - last[0], y - last[1]) < 28 && C.height < 2e4) { last = null; this.closer(x, y); } else { last = [x, y, e.timeStamp]; if (e.button !== 2) this.tap(x, y, e.pointerType === 'touch'); } }
      else if (mode !== 'lean' && moved < 90 || P.size === 0 && mode === '') { const s = Math.hypot(...vel); if (!calm && s > .04 * C.grain && e.timeStamp - t0 < 60) C.spin = [vel[0] * .8, vel[1] * .8, 0]; }
    };
    c.onpointerup = up; c.onpointercancel = up; c.onpointerleave = () => { if (this.labels.hover) { this.labels.hover = null; wake(); } }; c.oncontextmenu = e => { if (near()) e.preventDefault(); }; c.ondblclick = e => { if (C.height < 2e4) this.closer(e.clientX, e.clientY); };
    c.addEventListener('wheel', e => { e.preventDefault(); C.glide = null; C.aim = [e.clientX, e.clientY]; const k = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 300 : 1, dy = max(-160, min(160, e.deltaY * k)) * (e.ctrlKey ? 5 : 1) * (C.height < 2e4 ? 1.8 : 1); if (calm) C.zoomAt(dy * .0016, C.aim); else C.spin = [C.spin[0], C.spin[1], max(-14, min(14, C.spin[2] + dy * .0068))]; wake(); }, { passive: false });
    c.addEventListener('gesturestart', e => e.preventDefault()); addEventListener('keydown', e => { if (e.target !== $('q')) c.classList.remove('hand'); this.key(e); });
  }
  /** A step closer to a point of the ground. */
  closer(x, y, k = 3.6) { const C = this.camera; C.glide = null; C.aim = x === undefined ? null : [x, y]; if (calm) C.zoomAt(-k / 4.2, C.aim); else C.spin = [0, 0, max(-14, min(14, C.spin[2] - k))]; this.dirty = 2; }
  /** What is under the pointer; close to the Earth its own disc does not count. */
  pick(x, y) { const b = this.labels.pick(x, y); return b?.id === 'earth' && this.camera.height < 9000 ? null : b; }
  tap(x, y, finger) {
    let b = this.pick(x, y); if (!b && finger) for (const [i, j] of [[10, 0], [-10, 0], [0, 10], [0, -10]]) if (b = this.pick(x + i, y + j)) break; if (this.camera.height > 9000) b ??= this.pickBelt(x, y); if (b?.place) return this.goPlace(b); if (b) { if (b === this.set.selected && b === this.camera.focus && !this.camera.obs && this.camera.dist < b.R * 12) { if ($('card').hidden) { this.panels.show(b); this.layout(); } else if (phone.matches) this.panels.sheet(!$('card').classList.contains('up')); return; } this.go(b); } else if (phone.matches && $('card').classList.contains('up')) this.panels.sheet(false);
  }
  /** Which catalogued asteroid is under the pointer: the same orbit sums as the graphics card does, for all of them, once. */
  pickBelt(x, y) {
    const rows = this.beltRows, R = this.R, v = R.view; if (!rows || !this.set.belt || v.obs) return null; this.beltGeo ??= rows.map(r => { const i = r[3] * RAD, n = r[4] * RAD, w = r[5] * RAD, c = Math.cos, s = Math.sin, a = r[1], b = a * Math.sqrt(1 - r[2] * r[2]); return [a * (c(n) * c(w) - s(n) * s(w) * c(i)), a * (s(n) * c(w) + c(n) * s(w) * c(i)), a * s(w) * s(i), b * (-c(n) * s(w) - s(n) * c(w) * c(i)), b * (-s(n) * s(w) + c(n) * c(w) * c(i)), b * c(w) * s(i), r[6] * RAD, .01720209895 / (a * Math.sqrt(a)), 'CKIMANOJT'.indexOf(r[9])]; });
    const T = this.world.d - 9655.5, cam = v.cam.map(q => q / AU), [a, b, k] = v.R, [tx, ty] = R.tan; let best = 9, hit = -1; for (let i = 0; i < rows.length; i++) { const g = this.beltGeo[i]; if (!this.set.mask[g[8]]) continue; const e = rows[i][2], M = g[6] + g[7] * T; let E = M + e * Math.sin(M); for (let j = 0; j < 4; j++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E)); const c = Math.cos(E) - e, s = Math.sin(E), X = g[0] * c + g[3] * s - cam[0], Y = g[1] * c + g[4] * s - cam[1], Z = g[2] * c + g[5] * s - cam[2], w = -(X * k[0] + Y * k[1] + Z * k[2]); if (w <= 0) continue; const dx = ((X * a[0] + Y * a[1] + Z * a[2]) / w / tx * .5 + .5) * this.w - x, dy = (.5 - (X * b[0] + Y * b[1] + Z * b[2]) / w / ty * .5) * this.h - y, q = Math.hypot(dx, dy); if (q < best) { best = q; hit = i; } }
    return hit < 0 ? null : this.world.beltBody(hit, rows[hit]);
  }
  key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || $('about').open) return; const t = e.target, typing = /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) && t.type !== 'checkbox' && t.type !== 'range', C = this.camera; if (typing) return; const onUi = /^(BUTTON|A)$/.test(t.tagName) || t.type === 'range' || t.type === 'checkbox', arrows = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (e.key === '/') { e.preventDefault(); this.panels.openFind(); } else if (e.key === 'Escape') { if (this.panels.open) this.panels.side(null); else if (C.obs || this.note) this.leave(); else if (this.deep) this.globe(); else if (this.panels.b) { this.panels.close(); this.setHash(''); } }
    else if (e.key === ' ' && !onUi) { e.preventDefault(); this.play(!this.state.playing); } else if (e.key === '[' || e.key === ']') { this.state.auto = false; this.rate(this.state.rate + (e.key === ']' ? 1 : -1)); this.play(true); } else if (e.key === '+' || e.key === '=' || e.key === '-') { const s = (e.key === '-' ? 1 : -1) * (C.height < 2e4 ? 1.7 : 1); C.glide = null; C.aim = null; calm ? C.zoom(.25 * s) : C.spin[2] = max(-9, min(9, C.spin[2] + 1.6 * s)); this.dirty = 2; }
    else if (arrows && !onUi && C.height < 5000) { e.preventDefault(); C.glide = null; if (e.shiftKey) C.lean(-arrows[1] * .09, -arrows[0] * .09); else { const k = C.grain * 1.1, s = Math.sin(C.head), q = Math.cos(C.head), [x, y] = [-arrows[0], -arrows[1]], a = (x * q + y * s) * k, b = (y * q - x * s) * k; if (calm) C.rotate(a * .2, b * .2); else C.spin = [C.spin[0] * .5 + a, C.spin[1] * .5 + b, C.spin[2]]; } this.dirty = 2; }
    else if (arrows && !onUi) { e.preventDefault(); const s = C.obs ? .12 : 1; if (calm || C.obs) C.rotate(arrows[0] * .08 * s * (C.obs ? 1 : -1), arrows[1] * .08 * s * -1); else C.spin = [C.spin[0] * .5 - arrows[0] * .55, C.spin[1] * .5 - arrows[1] * .55, C.spin[2]]; this.dirty = 2; }
  }
}

const hot = window.claude?.hot; hot?.ready ? hot.ready(boot) : boot(hot?.data ?? {});
