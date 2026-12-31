// The chamber engine on matter-js (the UMD build is loaded by dev's index.html as window.Matter; served from the npm package at /vendor/matter-js).
// Implements the small interface createPhysics (physics.js) expects, so tests can swap in a fake. The collision walls are the funnel's real walls (board.js funnelGeometry).
import { BALL } from './board.js';
const R = BALL / 2 - 1, T = 40;   // ball radius, wall thickness
export function matterEngine(Matter) {
  const { Engine, Bodies, Body, Composite } = Matter;
  const engine = Engine.create({ enableSleeping: false }), bodies = new Map();
  let walls = [], funnel = null;
  return {
    setFunnel(f) {
      funnel = f; Composite.remove(engine.world, walls);
      // each wall is a thick static rectangle whose inner face lies on the wall line (its centre sits half a thickness behind it); a little longer than the wall so the corners are tight
      walls = f.walls.map((w) => { const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) + T, cx = (w.x1 + w.x2) / 2 - w.nx * T / 2, cy = (w.y1 + w.y2) / 2 - w.ny * T / 2;
        return Bodies.rectangle(cx, cy, len, T, { isStatic: true, friction: 0.04, restitution: 0.2, angle: Math.atan2(w.y2 - w.y1, w.x2 - w.x1) }); });
      Composite.add(engine.world, walls);
      for (const b of bodies.values()) { const p = f.clamp(b.position, R); if (p.x !== b.position.x || p.y !== b.position.y) Body.setPosition(b, p); }
    },
    sync(list) {
      const ids = new Set(list.map((b) => b.id));
      for (const [id, b] of bodies) if (!ids.has(id)) { Composite.remove(engine.world, b); bodies.delete(id); }
      for (const b of list) if (!bodies.has(b.id)) {
        const c = funnel.clamp({ x: b.x + BALL / 2, y: b.y + BALL / 2 }, R), body = Bodies.circle(c.x, c.y, R, { restitution: 0.3, friction: 0.02, frictionAir: 0.012, density: 0.002 });
        bodies.set(b.id, body); Composite.add(engine.world, body);
      }
    },
    setGravity(x, y) { engine.gravity.x = x; engine.gravity.y = y; },
    step(ms) { Engine.update(engine, ms); },
    position(id) { const b = bodies.get(id); return b ? { x: b.position.x, y: b.position.y } : null; },
  };
}
