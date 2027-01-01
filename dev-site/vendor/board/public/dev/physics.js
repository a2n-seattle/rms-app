// The Dev board's physics (issue #386). No DOM and no matter-js import here: the page passes `makeEngine` (a factory for the chamber engine, see matter-engine.js) so tests use a fake.
//  - Chambers: balls are bodies in a small 2D engine; gravity follows the device tilt.
//  - The tube: balls are constrained to the tube's path (1D arc length), slide toward the lower end and can never pass each other, so the rank ORDER is preserved.
//  - No tilt reading (desktop, permission refused, unsupported): gravity is straight down in a chamber and runs toward the hopper end in the tube.
//  - Off with prefers-reduced-motion (balls stay at their layout positions) and paused while the tab is hidden.
import { BALL } from './board.js';

export const TUBE_G = 1400;           // px/s^2 along the path at full tilt
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v) => typeof v === 'number' && Number.isFinite(v);

// ---- tilt ---------------------------------------------------------------------------------------------------------------------------------
// DeviceOrientation (beta front-back, gamma left-right, degrees, relative to the DEVICE) -> a gravity vector in screen coordinates (y grows downward), or null with no reading.
// `angle` is the screen rotation (screen.orientation.angle: 0, 90, 180, 270; issue #409); a missing or odd angle counts as 0 (portrait).
export function gravityFromOrientation(e, angle = 0) {
  if (!e || !num(e.beta) || !num(e.gamma)) return null;
  const r = Math.PI / 180, sb = Math.sin(e.beta * r), sg = Math.sin(e.gamma * r);
  const a = ((Math.round((num(angle) ? angle : 0) / 90) % 4) + 4) % 4;
  const [x, y] = a === 1 ? [sb, -sg] : a === 2 ? [-sg, -sb] : a === 3 ? [-sb, sg] : [sg, sb];
  return { x: clamp(x, -1, 1), y: clamp(y, -1, 1) };
}
// The screen angle from a window object (screen.orientation.angle, else the old window.orientation, else 0).
export function screenAngle(win) {
  const a = win?.screen?.orientation?.angle ?? win?.orientation;
  return num(a) ? a : 0;
}
// Gravity is never off (issue #679): a tilt reading only STEERS it. A phone held flat reads (0, 0), which would leave every ball where it is, so the reading always gets a floor of MIN_PULL
// straight down added and is cut back to unit length: flat = a gentle pull down the screen, upright or tilted = the reading, only slightly changed.
export const MIN_PULL = 0.3;
export function effectiveGravity(g) {
  if (!g?.tilt) return { x: num(g?.x) ? clamp(g.x, -1, 1) : 0, y: num(g?.y) ? clamp(g.y, -1, 1) : 1, tilt: false };
  const x = num(g.x) ? g.x : 0, y = (num(g.y) ? g.y : 0) + MIN_PULL, len = Math.hypot(x, y) || 1, k = len > 1 ? 1 / len : 1;
  return { x: x * k, y: y * k, tilt: true };
}
export const DEFAULT_GRAVITY = Object.freeze({ x: 0, y: 1, tilt: false });
// States: 'unsupported' (no DeviceOrientationEvent), 'needs-permission' (iOS: a tap must ask), 'on', 'denied'. Anything but 'on' leaves the default gravity.
export function createTilt({ win, onGravity = () => {}, onState = () => {} } = {}) {
  let state = 'unsupported', listening = false;
  const DOE = win?.DeviceOrientationEvent;
  const set = (s) => { state = s; onState(s); };
  const listen = () => {
    if (listening) return; listening = true;
    win.addEventListener('deviceorientation', (e) => { const g = gravityFromOrientation(e, screenAngle(win)); if (g) onGravity({ ...g, tilt: true }); });
    set('on');
  };
  if (DOE) { if (typeof DOE.requestPermission === 'function') set('needs-permission'); else listen(); }
  return {
    get state() { return state; },
    // Must run from a tap on iOS. Never throws: a refusal or an error is 'denied' and the board keeps its default gravity.
    async enable() {
      if (!DOE || state === 'on') return state;
      try { const r = typeof DOE.requestPermission === 'function' ? await DOE.requestPermission() : 'granted'; if (r === 'granted') listen(); else { set('denied'); onGravity({ ...DEFAULT_GRAVITY }); } }
      catch { set('denied'); onGravity({ ...DEFAULT_GRAVITY }); }
      return state;
    },
  };
}

// ---- the tube path ------------------------------------------------------------------------------------------------------------------------
// slots: the tube's slot positions in order from the tail (slot 0) to the hopper end (last), top-left coordinates (tubeLayout().slots).
export function tubePath(slots) {
  const pts = slots.map((s) => ({ x: s.x, y: s.y })), cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const length = cum[cum.length - 1] || 0;
  const seg = (u) => { const c = clamp(u, 0, length); let i = 1; while (i < pts.length - 1 && cum[i] < c) i++; return i; };
  return {
    length, pts, cum,
    pointAt(u) { if (pts.length < 2) return { ...(pts[0] || { x: 0, y: 0 }) }; const i = seg(u), d = cum[i] - cum[i - 1] || 1, t = clamp((clamp(u, 0, length) - cum[i - 1]) / d, 0, 1); return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t }; },
    tangentAt(u) { if (pts.length < 2) return { x: 1, y: 0 }; const i = seg(u), d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) || 1; return { x: (pts[i].x - pts[i - 1].x) / d, y: (pts[i].y - pts[i - 1].y) / d }; },
    uOf(i) { return cum[clamp(i, 0, cum.length - 1)] || 0; },
  };
}
// Two tube balls are never closer than MIN_D (Euclid) so they never overlap, also round a U-turn where the straight line is shorter than the path.
export const MIN_D = BALL + 2;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// The largest u' <= u - MIN_D whose point is at least MIN_D from the point at u (the nearest spot behind a ball), and the smallest u' >= u + MIN_D ahead of it.
function behind(path, u) { const p = path.pointAt(u); let v = u - MIN_D; while (v > 0 && dist(path.pointAt(v), p) < MIN_D) v -= 1; return v; }
function ahead(path, u) { const p = path.pointAt(u); let v = u + MIN_D; while (v < path.length && dist(path.pointAt(v), p) < MIN_D) v += 1; return v; }
// Where n balls can lie at most: packed against the tail (lo) and against the hopper end (hi), rank 0 first. Cached per count.
export function tubePacks(path, n) {
  path.packCache ||= new Map(); if (path.packCache.has(n)) return path.packCache.get(n);
  const lo = new Array(n), hi = new Array(n);
  if (n) { lo[n - 1] = 0; for (let k = n - 2; k >= 0; k--) lo[k] = ahead(path, lo[k + 1]); hi[0] = path.length; for (let k = 1; k < n; k++) hi[k] = behind(path, hi[k - 1]); }
  const r = { lo, hi }; path.packCache.set(n, r); return r;
}
// One step of the tube. balls: rank order (rank 1 first), each { u, v } (arc length from the tail, speed). With a tilt reading the pull along the path is gravity . tangent; without it the pull
// is a constant toward the hopper end. A ball may never get closer than MIN_D to the one in front, never go past the end or before the tail, so the order cannot change.
export function tubeStep(balls, path, g, dt) {
  const n = balls.length, { lo, hi } = tubePacks(path, n);
  for (let k = 0; k < n; k++) {
    const b = balls[k], t = path.tangentAt(b.u), a = g?.tilt ? TUBE_G * (g.x * t.x + g.y * t.y) : TUBE_G;
    b.v = (b.v + a * dt) * Math.pow(0.04, dt); b.u += b.v * dt;   // damping: friction in the tube
    const top = k ? Math.min(hi[k], behind(path, balls[k - 1].u)) : hi[0], floor = Math.min(lo[k], top);
    if (b.u > top) { b.u = top; if (b.v > 0) b.v = k ? Math.min(b.v, balls[k - 1].v) : 0; }
    if (b.u < floor) { b.u = floor; if (b.v < 0) b.v = 0; }
  }
  return balls;
}

// ---- the controller -----------------------------------------------------------------------------------------------------------------------
// makeEngine() -> { setFunnel(funnel: the chamber's funnelGeometry, the collision walls), sync([{id, x, y}]), setGravity(x, y), step(ms), position(id) -> {x, y} (centre) }, or null/undefined when the engine did not load (balls stay put).
export function createPhysics({ makeEngine = null, raf = (f) => requestAnimationFrame(f), cancel = (h) => cancelAnimationFrame(h), now = () => performance.now(), reduced = false, hidden = false } = {}) {
  const st = { reduced, hidden, gravity: { ...DEFAULT_GRAVITY } }, pools = new Map();
  let handle = null, last = 0;
  const enabled = () => Boolean(makeEngine) && !st.reduced;
  const put = (b, x, y) => { if (b.lx === undefined || Math.abs(b.lx - x) > 0.05 || Math.abs(b.ly - y) > 0.05) { b.lx = x; b.ly = y; b.apply(x, y); } };
  function step(ms) {
    const dt = clamp(ms, 0, 33) / 1000, g = effectiveGravity(st.gravity);
    for (const p of pools.values()) {
      if (p.kind === 'tube') {
        tubeStep(p.list.map((b) => p.state.get(b.id)), p.path, g, dt);
        for (const b of p.list) { const s = p.state.get(b.id), pt = p.path.pointAt(s.u); put(b, pt.x, pt.y); }
      } else {
        p.engine.setGravity(g.x, g.y); p.engine.step(dt * 1000);
        for (const b of p.list) { const c = p.engine.position(b.id); if (c) put(b, c.x - BALL / 2, c.y - BALL / 2); }
      }
    }
  }
  function tick(t) { handle = null; if (!enabled() || st.hidden || !pools.size) return; const ms = t - last; last = t; step(ms); handle = raf(tick); }
  function start() { if (handle === null && enabled() && !st.hidden && pools.size) { last = now(); handle = raf(tick); } }
  function stop() { if (handle !== null) { cancel(handle); handle = null; } }
  return {
    get gravity() { return st.gravity; },
    enabled, step, start, stop,
    running: () => handle !== null,
    bodies: () => [...pools.values()].reduce((a, p) => a + p.list.length, 0),
    setGravity(g) { st.gravity = { x: num(g?.x) ? clamp(g.x, -1, 1) : 0, y: num(g?.y) ? clamp(g.y, -1, 1) : 1, tilt: Boolean(g?.tilt) }; },
    setHidden(h) { st.hidden = Boolean(h); if (st.hidden) stop(); else start(); },
    // Off: every body is dropped and the caller redraws the balls at their layout positions. On again: the next sync brings them back.
    setReduced(r) { st.reduced = Boolean(r); if (st.reduced) { stop(); pools.clear(); } else start(); },
    // spec: { kind: 'chamber', funnel, balls: [{ id, x, y, apply(x, y) }] } or { kind: 'tube', path, balls } (balls in rank order; x, y = the layout position, used for a new ball).
    // Bodies of balls that stay are kept (their positions survive a redraw); the new ones start at their layout position.
    sync(key, spec) {
      if (!enabled()) return;
      let p = pools.get(key);
      if (!p || p.kind !== spec.kind) { p = { kind: spec.kind, list: [], state: new Map(), engine: spec.kind === 'chamber' ? makeEngine() : null }; pools.set(key, p); }
      p.list = spec.balls.map((b) => { const old = p.list.find((x) => x.id === b.id); return { id: b.id, apply: b.apply, lx: old?.lx, ly: old?.ly, x: b.x, y: b.y }; });
      if (spec.kind === 'tube') {
        p.path = spec.path; const keep = new Map();
        p.list.forEach((b, k) => { const was = p.state.get(b.id); keep.set(b.id, was ? { u: clamp(was.u, 0, spec.path.length), v: was.v } : { u: spec.path.uOf(spec.path.pts.length - 1 - k), v: 0 }); });
        p.state = keep;
        // the layout positions of the stored balls are applied once now, so a redrawn ball is not left at the layout spot
        for (const b of p.list) { const pt = p.path.pointAt(p.state.get(b.id).u); b.lx = undefined; put(b, pt.x, pt.y); }
      } else {
        p.engine.setFunnel(spec.funnel);
        p.engine.sync(p.list.map((b) => ({ id: b.id, x: b.x, y: b.y })));
        for (const b of p.list) { const c = p.engine.position(b.id); b.lx = undefined; if (c) put(b, c.x - BALL / 2, c.y - BALL / 2); }
      }
      start();
    },
    // Forget every chamber that is not in `keys` (a pipe or chamber that disappeared).
    prune(keys) { for (const k of [...pools.keys()]) if (!keys.includes(k)) pools.delete(k); if (!pools.size) stop(); },
    // Tube ids from the end (rank 1) backwards, by arc length: the order the balls really are in.
    tubeOrder(key) { const p = pools.get(key); return p?.kind === 'tube' ? [...p.state.entries()].sort((a, b) => b[1].u - a[1].u).map(([id]) => id) : []; },
  };
}
