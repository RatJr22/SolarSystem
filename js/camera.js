// The camera: circling a world, flying from one to the next, standing on one and looking out through a telescope,
// or coming right down to the Earth, where it follows the ground, tilts and turns.
import { add, sub, mul, dot, cross, len, norm } from './ephemeris.js';
import { groundR } from './ground.js';

const { PI, sin, cos, min, max, exp, log, tan, atan, atan2, asin, abs, sqrt, cosh, sinh, tanh } = Math, RAD = PI / 180, STEEP = 78 * RAD;
const smooth = (a, b, x) => { const t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, wrap = a => atan2(sin(a), cos(a));
const clamp = (x, a, b) => max(a, min(b, x)), smoother = s => { s = clamp(s, 0, 1); return s * s * s * (s * (6 * s - 15) + 10); };
const turn = (a, b, t) => { const w = atan2(len(cross(a, b)), dot(a, b)); if (w < 1e-7) return b; if (w > PI - 1e-3) { const n = norm(cross(a, abs(a[2]) < .9 ? [0, 0, 1] : [1, 0, 0])); return add(mul(a, cos(t * PI)), mul(cross(n, a), sin(t * PI))); } const s = sin(w); return norm(add(mul(a, sin((1 - t) * w) / s), mul(b, sin(t * w) / s))); };
/** Screen axes [right, up, back] looking along dir with up as given. */
const basis = (dir, up) => { const back = mul(dir, -1); let r = cross(up, back); if (len(r) < 1e-6) r = cross([0, 1, 0], back); r = norm(r); return [r, cross(back, r), back]; };

export class Camera {
  constructor(world) { this.W = world; this.focus = world.get('sun'); this.dist = 1.4e10; this.az = -60 * RAD; this.el = 30 * RAD; this.fov = 40 * RAD; this.lock = false; this.obs = null; this.flight = null; this.spin = [0, 0, 0]; this.shift = [0, 0]; this.want = [0, 0]; this.box = { w: 1200, h: 700, H: 800, W: 1200 }; this.tilt = 0; this.head = 0; this.glide = null; this.own = false; this.floor = 1.5; this.aim = null; }

  /** Axes the camera's azimuth and height are measured in: the world's own north for planets and moons, the plane of Earth's orbit otherwise. */
  axes(b, lock = this.lock && b === this.focus) {
    const own = b.type === 'planet' || (b.type === 'dwarf' && (b.id === 'pluto' || b.tex || b.spin)) || (b.type === 'moon' && !b.irregular); if (lock) return this.W.frame(b); const z = own ? this.W.frame(b)[2] : [0, 0, 1], ref = abs(z[0]) > .95 ? [0, 1, 0] : [1, 0, 0], x = norm(sub(ref, mul(z, dot(ref, z)))); return [x, cross(z, x), z];
  }
  dirOf(b, az, el, lock) { const [x, y, z] = this.axes(b, lock); return add(add(mul(x, cos(el) * cos(az)), mul(y, cos(el) * sin(az))), mul(z, sin(el))); }
  anglesOf(b, v, lock) { const [x, y, z] = this.axes(b, lock); return [atan2(dot(v, y), dot(v, x)), asin(clamp(dot(v, z), -1, 1))]; }
  setLock(on) { const v = this.dirOf(this.focus, this.az, this.el); this.lock = on; [this.az, this.el] = this.anglesOf(this.focus, v); }
  nearest(b = this.focus) { return b.type === 'craft' ? 50 : b.shape ? b.R * 2.1 : b.id === 'earth' ? this.base(b) + this.floor : b.R * 1.06; }
  /** Distance from a world's centre to its ground below the camera. */
  base(b = this.focus, el = this.el) { return b.type === 'craft' ? 0 : b.id === 'earth' ? groundR(sin(el)) : b.R; }
  /** How small movements are now: 1 far out, a few thousandths close to the ground. */
  get grain() { return min(1, max(2e-6, this.height / 6371)); }
  /** Height above the ground of the Earth, km; Infinity anywhere else. */
  get height() { return this.focus.id === 'earth' && !this.obs && !this.flight ? this.dist - this.base() : Infinity; }

  /** Distance at which something of radius r (and half-width wide) fills the clear part of the screen, between the panels. */
  fit(r, wide = r, fill = .84) { const { w, h, H } = this.box, g = tan(this.fov / 2) / (H / 2); return max(r / sin(atan(min(w, h) / 2 * fill * g)), wide / sin(atan(w / 2 * .94 * g))); }
  /** Distance from which a flat orbit of radius r, seen from el above its plane, fits. */
  fitFlat(r, el) { const { w, h, H } = this.box, g = tan(this.fov / 2) / (H / 2); return r * max(1 / tan(atan(w / 2 * .93 * g)), sin(el) * 1.12 / tan(atan(h / 2 * .88 * g)) + cos(el) * .55); }

  /** A flattering place to look at a world from: lit side, slightly above its equator, close enough to fill the view. */
  portrait(b) {
    const W = this.W; if (b.type === 'star') return { dist: this.fit(b.R, b.R, .72), az: this.az, el: 8 * RAD };
    const sunDir = norm(mul(W.pos(b), -1));
    if (b.type === 'craft') { const t = clamp(W.d, b.t0, b.t1), s = W.segment(b, t), r = len(s.tr.state(clamp(t, s.a, s.b))[0]), P = W.get(s.c); if (s.c !== 'sun') return { focus: P, dist: max(this.fitFlat(r * 1.15, .5), this.fit(P.R * 1.15)), az: this.az, el: 28 * RAD }; const a = this.anglesOf(W.get('sun'), norm(W.pos(b)))[0]; return { focus: W.get('sun'), dist: this.fitFlat(len(W.pos(b)) * 1.12, .65), az: a - 1.1, el: 38 * RAD }; }
    if (b.comet && len(W.pos(b)) < 5e8) { const [a] = this.anglesOf(b, sunDir); return { dist: this.fit(clamp(len(W.pos(b)) * .24, 1.6e7, 7e7)), az: a + 1.25, el: 24 * RAD }; }
    const ext = max(...b.rad) / b.R, wide = b.id === 'saturn' ? 2.33 : b.id === 'uranus' ? 2.05 : b.id === 'haumea' || b.id === 'quaoar' || b.id === 'chariklo' ? 3 : ext, [a, e] = this.anglesOf(b, sunDir), pick = s => ({ dist: this.fit(b.R * (b.shape ? 1.35 : 1), b.R * wide * (b.shape ? 1.2 : 1)), az: a + s * 42 * RAD, el: clamp(e + (e > 0 ? -1 : 1) * 14 * RAD, -30 * RAD, 30 * RAD) }); let p = pick(1), q = pick(-1);
    if (b.type === 'moon') { const up = norm(mul(W.rel(b), -1)); return dot(this.dirOf(b, p.az, p.el), up) < dot(this.dirOf(b, q.az, q.el), up) ? p : q; }
    const now = this.focus === b ? this.az : a + 1; return abs(atan2(sin(p.az - now), cos(p.az - now))) < abs(atan2(sin(q.az - now), cos(q.az - now))) ? p : q;
  }
  /** A view of world f that keeps the path of b between two dates on screen: from the sunlit side, not edge-on to the path, and as close as that allows. */
  track(f, b, t0, t1) {
    const W = this.W, P = [], S = f.type === 'star' ? null : norm(mul(W.posAt(f, t0), -1)), { w, h, H } = this.box, g = tan(this.fov / 2) / (H / 2), gx = w / 2 * .88 * g, gy = h / 2 * .84 * g, up = this.axes(f, false)[2]; let N = [0, 0, 0], best = null, low = 1e99; const all = [];
    for (let i = 0; i <= 40; i++) { const t = t0 + (t1 - t0) * i / 40; if (W.exists(b, t)) P.push(sub(W.posAt(b, t), W.posAt(f, t))); } for (let i = 1; i < P.length; i++) N = add(N, cross(P[i - 1], P[i])); N = norm(N);
    for (let e = -45; e <= 60; e += 15) for (let a = 0; a < 360; a += 10) { const az = a * RAD, el = e * RAD, v = this.dirOf(f, az, el, false), [r, u] = basis(mul(v, -1), up); let d = f.R * 1.1 / sin(atan(min(gx, gy))); for (const p of P) { const z = dot(p, v); d = max(d, z + abs(dot(p, r)) / gx, z + abs(dot(p, u)) / gy); } const lit = S ? dot(v, S) : .6, open = abs(dot(v, N)); all.push({ az, el, dist: d, k: max(0, .4 - lit) * 2.6 + max(0, lit - .88) * 3 + max(0, .6 - open) * 4 + (e < 0 ? .15 : 0) + (f.rings && abs(e) < 10 ? .5 : 0) }); if (open > .5) low = min(low, d); }
    for (const q of all) { q.k += max(-.2, log(q.dist / low)) * .8; if (!best || q.k < best.k) best = q; } return { focus: f, dist: best.dist, az: best.az, el: best.el };
  }
  /** The whole orbit in one view, seen from above its plane. */
  orbitView(b) { const o = this.W.orbit(b), c = b.parent ?? b, r = o.e < 1 ? o.a * (1 + o.e) : max(4 * o.q, len(o.r) * 1.15); return { focus: c, dist: this.fitFlat(r, 42 * RAD), az: this.az, el: 42 * RAD }; }
  /** The whole system out to a distance r from the Sun. */
  overview(r) { return { focus: this.W.get('sun'), dist: this.fitFlat(r, 30 * RAD), az: -62 * RAD, el: 30 * RAD }; }

  fly(b, to = {}, quick = false) {
    const W = this.W, t = { ...this.portrait(b), ...to }, B = t.focus ?? b, start = this.view(), A = this.focus; if (this.obs) { this.obs = null; quick = true; }
    const lock = !!to.lock; this.spin = [0, 0, 0]; this.tilt = this.head = 0; this.glide = null; this.own = false; this.after = null; if (quick) { this.focus = B; this.lock = lock; this.dist = max(this.nearest(B), t.dist); this.az = t.az; this.el = t.el; this.flight = null; return; }
    const pA = W.pos(A), off = sub(start.cam, pA), D = len(sub(W.pos(B), pA)), rA = len(off), rB = t.dist, far = max(D, rA, rB, 1e-9), LA = log(far / rA), LB = log(far / rB);
    this.flight = { A, B, off, look: mul(this.R0[2], -1), up: this.R0[1], rB, az: t.az, el: t.el, lock, same: A === B, LA, LB, t: 0, dur: to.dur ?? clamp(1.5 + .13 * (A === B ? abs(log(rA / rB)) : LA + LB), 1.5, 4.2) };
  }
  /** Stand at one world (or a place on it) and look at another. */
  observe(o) { this.flight = this.glide = this.after = null; this.tilt = this.head = 0; this.own = false; this.spin = [0, 0, 0]; this.lock = false; this.obs = { off: [0, 0], ...o }; this.focus = o.target; }

  /** Travel over the Earth to a place: up, across and down again, only as high as the distance asks for (van Wijk and Nuij's path). h: height in km. */
  goTo(az, el, h, { tilt = 0, head = 0, quick = false } = {}) {
    if (!this.lock) this.setLock(true); this.own = true; this.spin = [0, 0, 0]; const unit = (a, e) => [cos(e) * cos(a), cos(e) * sin(a), sin(e)], a = unit(this.az, this.el), b = unit(az, el), D = atan2(len(cross(a, b)), dot(a, b)) * 6371, h0 = max(.02, this.dist - this.base()), h1 = max(this.floor, h);
    if (quick) { this.az = az; this.el = el; this.dist = this.base() + h1; this.tilt = tilt; this.head = head; this.glide = null; return; }
    const p = 1.25, g = { a, b, az, el, h1, tilt, head, tilt0: this.tilt, head0: this.head, t: 0 }; if (D < .02 * h0) { g.S = max(1e-6, abs(log(h1 / h0)) / p); g.path = s => [s / g.S, h0 * exp(Math.sign(h1 - h0) * p * s)]; }
    else { const q = p ** 4 * D * D, b0 = (h1 * h1 - h0 * h0 + q) / (2 * h0 * p * p * D), b1 = (h1 * h1 - h0 * h0 - q) / (2 * h1 * p * p * D), r = x => x > 0 ? -log(x + sqrt(x * x + 1)) : log(sqrt(x * x + 1) - x), r0 = r(b0), r1 = r(b1); g.S = (r1 - r0) / p; g.path = s => [min(1, h0 / (p * p * D) * (cosh(r0) * tanh(p * s + r0) - sinh(r0))), h0 * cosh(r0) / cosh(p * s + r0)]; }
    g.dur = clamp(.7 + g.S * .36, 1, 6.5); this.glide = g;
  }
  glideStep(dt) {
    const g = this.glide; g.t = min(1, g.t + dt / g.dur); const [f, h] = g.path(g.t * g.t * (3 - 2 * g.t) * g.S), d = turn(g.a, g.b, f); this.az = atan2(d[1], d[0]); this.el = asin(clamp(d[2], -1, 1)); this.dist = this.base() + h; const s = smoother(g.t); this.tilt = g.tilt0 + (g.tilt - g.tilt0) * s; this.head = g.head0 + wrap(g.head - g.head0) * s;
    if (g.t >= 1) { this.az = g.az; this.el = g.el; this.dist = this.base() + g.h1; this.tilt = g.tilt; this.head = wrap(g.head); this.glide = null; } this.level();
  }
  /** The view can lean over only near the ground, and has north at the top again far out. */
  level() { const h = this.dist - this.base(), t = this.focus.id === 'earth' ? STEEP * (1 - smooth(250, 3200, h)) : 0, n = this.focus.id === 'earth' ? PI * (1 - smooth(1800, 5200, h)) : 0; if (this.tilt > t) this.tilt = t; if (this.tilt < 0) this.tilt = 0; if (abs(this.head) > n) this.head = Math.sign(this.head) * n; }
  /** Close to the Earth the camera turns with the ground; far out it goes back to what was chosen. */
  follow() { if (this.focus.id !== 'earth' || this.flight || this.glide || this.obs) return; const h = this.dist - this.base(); if (h < 3000 && !this.lock) { this.setLock(true); this.own = true; } else if (h > 5000 && this.own) { this.setLock(false); this.own = false; } }

  /** dt in seconds; returns true while the view is still changing by itself. */
  update(dt) {
    let live = false; const k = 1 - exp(-dt * 7); for (let i = 0; i < 2; i++) if (abs(this.want[i] - this.shift[i]) > .3) { this.shift[i] += (this.want[i] - this.shift[i]) * k; live = true; } else this.shift[i] = this.want[i];
    const f = this.flight; if (f) { f.t += dt / f.dur; live = true; if (f.t >= 1) { this.focus = f.B; this.lock = f.lock; this.dist = f.rB; this.az = f.az; this.el = f.el; this.flight = null; const go = this.after; this.after = null; go?.(); } }
    else if (this.glide) { this.glideStep(dt); live = true; }
    else if ((abs(this.spin[0]) + abs(this.spin[1])) / this.grain + abs(this.spin[2]) > 1e-4) { this.rotate(this.spin[0] * dt, this.spin[1] * dt); this.zoomAt(this.spin[2] * dt, this.aim); const q = exp(-dt * 4.2); const g = this.grain; this.spin = this.spin.map((x, i) => abs(x * q) < 2e-3 * (i < 2 ? g : 1) ? 0 : x * q); live = true; }
    this.follow(); return live;
  }
  rotate(a, e) { if (this.flight) return; if (this.obs) { const o = this.obs, m = 3; o.off = [clamp(o.off[0] + a, -m, m), clamp(o.off[1] + e, -m, m)]; return; } const h = this.dist - this.base(); this.az += a; this.el = clamp(this.el + e, -89.5 * RAD, 89.5 * RAD); if (this.focus.id === 'earth') this.dist = this.base() + h; }
  /** Positive moves away. Distance is counted from the surface, so the approach slows as the ground comes close. */
  zoom(k) { if (this.flight) return; if (this.obs) { this.obs.fov = clamp(this.obs.fov * exp(k), .0015 * RAD, 75 * RAD); return; } const R = this.base(); this.dist = clamp(R + (this.dist - R) * exp(k), max(R, min(this.dist, this.nearest())), 6e12); this.level(); }
  /** Zoom that keeps the ground under a point of the screen where it is, once the Earth is close. */
  zoomAt(k, at) { if (!k) return; const near = at && this.height < 9000 && this.hit(...at); this.zoom(k); if (near) this.pin(near, ...at); }

  /** Where the line of sight through a point of the screen (CSS pixels) meets the ground, as angles in the camera's own axes; null in the sky. */
  hit(x, y) {
    const v = this.view(), { W, H } = this.box, ty = tan(v.fov / 2), tx = ty * W / H, b = this.focus, d = sub(add(mul(v.R[0], (x / W * 2 - 1) * tx), mul(v.R[1], (1 - y / H * 2) * ty)), v.R[2]), o = sub(v.cam, this.W.pos(b)), F = this.axes(b), O = F.map((f, i) => dot(f, o) / b.rad[i]), D = F.map((f, i) => dot(f, d) / b.rad[i]);
    const A = dot(D, D), B = dot(O, D), q = B * B - A * (dot(O, O) - 1); if (q < 0 || B > 0) return null; const t = (-B - sqrt(q)) / A, p = O.map((o, i) => (o + t * D[i]) * b.rad[i]); return [atan2(p[1], p[0]), asin(clamp(p[2] / len(p), -1, 1))];
  }
  /** Moves the camera so that a place on the ground lies under a point of the screen. */
  pin(G, x, y) { for (let i = 0; i < 5; i++) { const g = this.hit(x, y); if (!g) return i > 0; const a = clamp(wrap(G[0] - g[0]), -.4, .4), e = clamp(G[1] - g[1], -.4, .4); this.rotate(a, e); if (abs(a) * cos(this.el) + abs(e) < 1e-10) break; } return true; }
  /** Lean and turn, by angles. */
  lean(t, h) { this.tilt = clamp(this.tilt + t, 0, STEEP); this.head = wrap(this.head + h); this.level(); }

  /** Everything the renderer needs. H: height of the picture in CSS pixels, used to slide the subject clear of open panels. */
  view(H = this.H ?? 800) {
    this.H = H; const W = this.W; let cam, R, fov = this.fov, dist = this.dist, obs = null, focus = this.focus; const f = this.flight;
    if (this.obs) {
      const o = this.obs, h = W.pos(o.host), F = o.host.type === 'craft' ? null : W.frame(o.host); let s = [0, 0, 0]; if (o.site) s = o.site(F); cam = add(h, s); fov = o.fov; const dir = norm(W.apparent(o.target, cam).rel); R = basis(dir, F ? (o.zenith && len(s) ? norm(s) : F[2]) : [0, 0, 1]);
      if (o.off[0] || o.off[1]) { const g = tan(fov / 2); R = basis(norm(add(add(dir, mul(R[0], -o.off[0] * g)), mul(R[1], o.off[1] * g))), R[1]); } obs = { body: o.host }; focus = o.target; dist = 1e3;
    } else if (f) {
      const e = smoother(f.t), oB = mul(this.dirOf(f.B, f.az, f.el, f.lock), f.rB), pB = W.pos(f.B), axis = this.axes(f.B, f.lock)[2]; let toB;
      if (f.same) { const r = exp(log(len(f.off)) * (1 - e) + log(f.rB) * e), dir = turn(norm(f.off), norm(oB), e); cam = add(pB, mul(dir, r)); toB = mul(dir, -1); dist = r; }
      else { const L = (f.LA + f.LB), at = u => 1 / (1 + exp(f.LA - u)), x0 = at(0), x1 = at(L), w = clamp((at(L * e) - x0) / (x1 - x0), 0, 1), rest = exp(f.LA - L * e) / (1 + exp(f.LA - L * e)) - exp(-f.LB) / (1 + exp(-f.LB)), wa = clamp(rest / (x1 - x0), 0, 1); cam = add(mul(add(W.pos(f.A), f.off), wa), mul(add(pB, oB), w)); const v = sub(pB, cam); toB = norm(v); dist = min(len(v), max(len(sub(W.pos(f.A), cam)), f.A.R * .1)); }
      const look = turn(f.look, toB, smoother(f.t / .5)), up = turn(f.up, axis, smoother(f.t / .8)); R = basis(look, abs(dot(look, up)) > .9999 ? this.R0[1] : up); focus = f.t > .5 ? f.B : f.A;
    } else {
      const b = this.dirOf(this.focus, this.az, this.el), pole = this.axes(this.focus)[2]; if (!this.tilt && !this.head) { cam = add(W.pos(this.focus), mul(b, this.dist)); R = basis(mul(b, -1), pole); }
      else { const g = this.base(), r = dist - g, east = norm(cross(pole, b)), north = cross(b, east), on = add(mul(north, cos(this.head)), mul(east, sin(this.head))); cam = add(W.pos(this.focus), add(mul(b, g + r * cos(this.tilt)), mul(on, -r * sin(this.tilt)))); R = basis(add(mul(b, -cos(this.tilt)), mul(on, sin(this.tilt))), add(mul(on, cos(this.tilt)), mul(b, sin(this.tilt)))); }
    }
    this.R0 = R; const g = tan(fov / 2) / (H / 2), a = atan(this.shift[0] * g), c = atan(this.shift[1] * g);
    if (a) R = [add(mul(R[0], cos(a)), mul(R[2], sin(a))), R[1], sub(mul(R[2], cos(a)), mul(R[0], sin(a)))]; if (c) R = [R[0], sub(mul(R[1], cos(c)), mul(R[2], sin(c))), add(mul(R[2], cos(c)), mul(R[1], sin(c)))];
    return { cam, R, fov, focus, dist, obs };
  }
}
