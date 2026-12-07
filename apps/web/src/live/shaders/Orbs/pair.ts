export type Point = { x: number; y: number };

export type Orb = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  stretch: number;
  axis: number;
  sway: number;
  swayAxis: number;
  /**
   * A springy ring that only a knock sets off: a wall, joining, or tearing apart. Kept as the two components of an
   * ellipse's log stretch, (cos 2θ, sin 2θ) scaled, so knocks from different sides add up exactly.
   */
  wobbleX: number;
  wobbleY: number;
  wobbleVelocityX: number;
  wobbleVelocityY: number;
  touching: number;
};

export type Pair = {
  orbs: [Orb, Orb];
  radius: number;
  joined: boolean;
  bond: number;
};

export type Hold = { index: 0 | 1; target: Point };

const STEP = 1 / 240;
const GRAB_STIFFNESS = 900;
const GRAB_DAMPING = 2 * Math.sqrt(GRAB_STIFFNESS);
const ROLL_FRICTION = 2.6;
const RESTITUTION = 0.4;
const WOBBLE_HZ = 2.6;
const WOBBLE_DAMPING = 0.12;
const SWAY_SPEED = 1500;
const SWAY_SECONDS = 0.09;
const MAX_STRETCH = 0.22;
const IMPACT_SQUASH = 0.01;
const MAX_IMPACT = 11;
const IMPACT_SPEED = 90;
const HELD_IMPACT_SPEED = 450;
const MAX_HELD_IMPACT = 6;
/** How far from an edge, in radii, an orb still counts as resting on it, so a wobble there never knocks it again. */
const CLING = 0.35;
const REST_SPEED = 4;

/** Blend reach of the neck between the two, in radii, apart and joined. A neck exists while the gap is under half of it. */
export const LOOSE_BLEND = 0.3;
export const BONDED_BLEND = 1.6;
const JOIN_GAP = 0.1;
const BREAK_GAP = BONDED_BLEND / 2;
const MERGED_SPACING = 0.5;
const PULL_REACH = 0.45;
const PULL = 1400;
const COHESION_STIFFNESS = 90;
const COHESION_MAX = 1400;
const VISCOSITY = 28;
const BOND_RATE = 14;
const SWELL = 0.24;

function orbAt(x: number, y: number): Orb {
  return { x, y, vx: 0, vy: 0, stretch: 0, axis: 0, sway: 0, swayAxis: 0, wobbleX: 0, wobbleY: 0, wobbleVelocityX: 0, wobbleVelocityY: 0, touching: 0 };
}

export function orbRadius(width: number, height: number): number {
  return Math.round(Math.min(84, Math.max(24, Math.min(width, height) * 0.14)));
}

export function createPair(width: number, height: number, radius: number): Pair {
  const spread = Math.min(width * 0.2, radius * 2.6);
  return { orbs: [orbAt(width / 2 - spread, height / 2), orbAt(width / 2 + spread, height / 2)], radius, joined: false, bond: 0 };
}

export function mergeOf(pair: Pair): number {
  const [a, b] = pair.orbs;
  const spacing = Math.hypot(b.x - a.x, b.y - a.y) / pair.radius;
  return pair.bond * Math.min(1, Math.max(0, (2 - spacing) / (2 - MERGED_SPACING)));
}

export function radiusOf(pair: Pair): number {
  return pair.radius * (1 + SWELL * mergeOf(pair));
}

export function blendOf(pair: Pair): number {
  return pair.radius * (LOOSE_BLEND + (BONDED_BLEND - LOOSE_BLEND) * pair.bond);
}

const WOBBLE_OMEGA = 2 * Math.PI * WOBBLE_HZ;
const MOST_DRAWN = Math.log(1 / 0.55);

function kick(orb: Orb, axis: number, amount: number) {
  orb.wobbleVelocityX += amount * Math.cos(2 * axis);
  orb.wobbleVelocityY += amount * Math.sin(2 * axis);
}

export function reachOf(orb: Orb, radius: number): Point {
  const along = 1 + orb.stretch;
  const cos = Math.cos(orb.axis);
  const sin = Math.sin(orb.axis);
  return { x: radius * Math.hypot(along * cos, sin / along), y: radius * Math.hypot(along * sin, cos / along) };
}

const LEFT = 1;
const RIGHT = 2;
const TOP = 4;
const BOTTOM = 8;

function edgesWithin(orb: Orb, reach: Point, margin: number, width: number, height: number): number {
  return (
    (orb.x < reach.x + margin ? LEFT : 0) |
    (orb.x > width - reach.x - margin ? RIGHT : 0) |
    (orb.y < reach.y + margin ? TOP : 0) |
    (orb.y > height - reach.y - margin ? BOTTOM : 0)
  );
}

function bounce(orb: Orb, radius: number, width: number, height: number, held: boolean) {
  const reach = reachOf(orb, radius);
  const met = edgesWithin(orb, reach, 0, width, height);
  const intoX = met & LEFT ? Math.min(0, orb.vx) : met & RIGHT ? Math.max(0, orb.vx) : 0;
  const intoY = met & TOP ? Math.min(0, orb.vy) : met & BOTTOM ? Math.max(0, orb.vy) : 0;
  const arrived = met & ~orb.touching;
  const knockX = arrived & (LEFT | RIGHT) ? intoX : 0;
  const knockY = arrived & (TOP | BOTTOM) ? intoY : 0;
  orb.touching = met | (orb.touching & edgesWithin(orb, reach, radius * CLING, width, height));
  if (met & LEFT) orb.x = reach.x;
  else if (met & RIGHT) orb.x = width - reach.x;
  if (met & TOP) orb.y = reach.y;
  else if (met & BOTTOM) orb.y = height - reach.y;
  if (intoX) orb.vx = held ? 0 : -intoX * RESTITUTION;
  if (intoY) orb.vy = held ? 0 : -intoY * RESTITUTION;
  const knock = Math.hypot(knockX, knockY);
  if (knock <= (held ? HELD_IMPACT_SPEED : IMPACT_SPEED)) return;
  const amount = Math.min(held ? MAX_HELD_IMPACT : MAX_IMPACT, knock * IMPACT_SQUASH);
  if (orb.touching & (LEFT | RIGHT) && orb.touching & (TOP | BOTTOM)) {
    const ringing = Math.hypot(orb.wobbleVelocityX, orb.wobbleVelocityY);
    orb.wobbleVelocityX = orb.wobbleVelocityY = 0;
    kick(orb, Math.atan2(orb.touching & TOP ? -1 : 1, orb.touching & LEFT ? -1 : 1), -Math.min(MAX_IMPACT, amount + ringing));
  } else {
    kick(orb, Math.atan2(knockY, knockX), -amount);
  }
}

function distanceTo(orb: Orb, radius: number, x: number, y: number): number {
  const along = 1 + orb.stretch;
  const cos = Math.cos(orb.axis);
  const sin = Math.sin(orb.axis);
  const dx = x - orb.x;
  const dy = y - orb.y;
  return (Math.hypot((dx * cos + dy * sin) / along, (dy * cos - dx * sin) * along) - radius) * Math.min(along, 1 / along);
}

function outlineFrom(pair: Pair, x: number, y: number, nx: number, ny: number): number {
  const radius = radiusOf(pair);
  const blend = blendOf(pair);
  let inner = 0;
  let outer = radius * 3;
  for (let step = 0; step < 12; step++) {
    const at = (inner + outer) / 2;
    const a = distanceTo(pair.orbs[0], radius, x + nx * at, y + ny * at);
    const b = distanceTo(pair.orbs[1], radius, x + nx * at, y + ny * at);
    const overlap = Math.max(blend - Math.abs(a - b), 0) / blend;
    if (Math.min(a, b) - overlap * overlap * blend * 0.25 < 0) inner = at;
    else outer = at;
  }
  return inner;
}

const OUTLINE_SAMPLES = 8;

function contain(pair: Pair, width: number, height: number) {
  const [a, b] = pair.orbs;
  const reach = radiusOf(pair) * 2;
  for (const [nx, ny] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
    const room = (x: number, y: number) => (nx < 0 ? x : nx > 0 ? width - x : ny < 0 ? y : height - y);
    if (pair.bond === 0 || Math.min(room(a.x, a.y), room(b.x, b.y)) > reach) continue;
    let over = 0;
    for (let sample = 0; sample <= OUTLINE_SAMPLES; sample++) {
      const t = sample / OUTLINE_SAMPLES;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      over = Math.max(over, outlineFrom(pair, x, y, nx, ny) - room(x, y));
    }
    if (over <= 0) continue;
    for (const orb of pair.orbs) {
      orb.x -= nx * over;
      orb.y -= ny * over;
      const into = orb.vx * nx + orb.vy * ny;
      if (into <= 0) continue;
      orb.vx -= nx * into;
      orb.vy -= ny * into;
    }
  }
}

function shape(orb: Orb, dt: number) {
  const speed = Math.hypot(orb.vx, orb.vy);
  if (speed > 60) {
    let turn = Math.atan2(orb.vy, orb.vx) - orb.swayAxis;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    if (Math.abs(turn) > Math.PI / 2) turn -= Math.sign(turn) * Math.PI;
    orb.swayAxis += turn * Math.min(1, dt * 14);
  }
  const goal = MAX_STRETCH * (1 - Math.exp(-((speed / SWAY_SPEED) ** 2)));
  orb.sway += (goal - orb.sway) * (1 - Math.exp(-dt / SWAY_SECONDS));
  const spring = WOBBLE_OMEGA * WOBBLE_OMEGA;
  const damping = 2 * WOBBLE_DAMPING * WOBBLE_OMEGA;
  orb.wobbleVelocityX -= (spring * orb.wobbleX + damping * orb.wobbleVelocityX) * dt;
  orb.wobbleVelocityY -= (spring * orb.wobbleY + damping * orb.wobbleVelocityY) * dt;
  orb.wobbleX += orb.wobbleVelocityX * dt;
  orb.wobbleY += orb.wobbleVelocityY * dt;
  const sway = Math.log(1 + orb.sway);
  const x = sway * Math.cos(2 * orb.swayAxis) + orb.wobbleX;
  const y = sway * Math.sin(2 * orb.swayAxis) + orb.wobbleY;
  orb.stretch = Math.exp(Math.min(MOST_DRAWN, Math.hypot(x, y))) - 1;
  orb.axis = Math.atan2(y, x) / 2;
}

function attract(pair: Pair, dt: number) {
  const [a, b] = pair.orbs;
  const r = pair.radius;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const spacing = Math.max(1e-3, Math.hypot(dx, dy));
  const ux = dx / spacing;
  const uy = dy / spacing;
  const gap = (spacing - 2 * radiusOf(pair)) / r;
  const axis = Math.atan2(uy, ux);

  if (!pair.joined && gap < JOIN_GAP) {
    pair.joined = true;
    kick(a, axis, -3);
    kick(b, axis, -3);
  } else if (pair.joined && gap > BREAK_GAP) {
    pair.joined = false;
    kick(a, axis, 6);
    kick(b, axis, 6);
  }

  let force = 0;
  if (pair.joined) {
    const parting = (b.vx - a.vx) * ux + (b.vy - a.vy) * uy;
    force = Math.max(-2 * COHESION_MAX, Math.min(COHESION_MAX, COHESION_STIFFNESS * (spacing - MERGED_SPACING * r) + parting * VISCOSITY * 0.5));
  } else if (gap < PULL_REACH) {
    force = PULL * (1 - gap / PULL_REACH);
  }
  a.vx += ux * force * dt;
  a.vy += uy * force * dt;
  b.vx -= ux * force * dt;
  b.vy -= uy * force * dt;

  const goal = pair.joined ? 1 : 0;
  pair.bond += (goal - pair.bond) * Math.min(1, dt * BOND_RATE);
  if (Math.abs(goal - pair.bond) < 1e-3) pair.bond = goal;
}

export function stepPair(pair: Pair, seconds: number, width: number, height: number, hold: Hold | null): boolean {
  let left = Math.min(seconds, 0.05);
  while (left > 1e-6) {
    const dt = Math.min(STEP, left);
    left -= dt;
    attract(pair, dt);
    const radius = radiusOf(pair);
    pair.orbs.forEach((orb, index) => {
      const held = hold?.index === index ? hold : undefined;
      if (held) {
        orb.vx += ((held.target.x - orb.x) * GRAB_STIFFNESS - orb.vx * GRAB_DAMPING) * dt;
        orb.vy += ((held.target.y - orb.y) * GRAB_STIFFNESS - orb.vy * GRAB_DAMPING) * dt;
      } else {
        const keep = Math.exp(-ROLL_FRICTION * dt);
        orb.vx *= keep;
        orb.vy *= keep;
      }
      orb.x += orb.vx * dt;
      orb.y += orb.vy * dt;
      bounce(orb, radius, width, height, held !== undefined);
      shape(orb, dt);
    });
    contain(pair, width, height);
  }
  return hold !== null || !pairAtRest(pair);
}

export function pairAtRest(pair: Pair): boolean {
  if (pair.bond !== 0 && pair.bond !== 1) return false;
  const [a, b] = pair.orbs;
  if (pair.joined && Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - MERGED_SPACING * pair.radius) > pair.radius * 0.01) return false;
  if (!pair.joined && (Math.hypot(b.x - a.x, b.y - a.y) - 2 * pair.radius) / pair.radius < PULL_REACH) return false;
  return pair.orbs.every(orb => Math.hypot(orb.vx, orb.vy) < REST_SPEED && Math.abs(orb.stretch) < 0.002 && Math.hypot(orb.wobbleVelocityX, orb.wobbleVelocityY) < 0.02);
}

export function settlePair(pair: Pair) {
  for (const orb of pair.orbs) {
    orb.vx = orb.vy = 0;
    orb.stretch = orb.sway = orb.wobbleX = orb.wobbleY = orb.wobbleVelocityX = orb.wobbleVelocityY = 0;
  }
}

export function snapPair(pair: Pair) {
  const [a, b] = pair.orbs;
  const gap = (Math.hypot(b.x - a.x, b.y - a.y) - 2 * pair.radius) / pair.radius;
  pair.joined = gap < (pair.joined ? BREAK_GAP : JOIN_GAP);
  pair.bond = pair.joined ? 1 : 0;
}

export function releaseOrb(orb: Orb, velocity: Point) {
  orb.vx = velocity.x;
  orb.vy = velocity.y;
}

export function nudgeOrb(orb: Orb, dx: number, dy: number) {
  orb.vx += dx;
  orb.vy += dy;
}

export function placePair(pair: Pair, width: number, height: number) {
  const radius = radiusOf(pair);
  for (const orb of pair.orbs) {
    orb.x = Math.min(Math.max(orb.x, radius), Math.max(radius, width - radius));
    orb.y = Math.min(Math.max(orb.y, radius), Math.max(radius, height - radius));
  }
  const [a, b] = pair.orbs;
  if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-3) {
    a.x -= 0.5;
    b.x += 0.5;
  }
  contain(pair, width, height);
}

export function orbAtPoint(pair: Pair, point: Point): -1 | 0 | 1 {
  const reach = radiusOf(pair) * 1.25;
  const [a, b] = pair.orbs.map(orb => Math.hypot(point.x - orb.x, point.y - orb.y)) as [number, number];
  if (Math.min(a, b) > reach) return -1;
  return a <= b ? 0 : 1;
}

/** Both orbs slower than this, a showing hand may throw again. */
const CALM_SPEED = 30;
/** How fast a thrown orb should still be rolling when it reaches the other. */
const ARRIVE_SPEED = 240;
const MAX_THROW = 3000;
const AIM_SPREAD = 0.7;
const BANK_CHANCE = 0.4;
const SCATTER_CHANCE = 0.2;

export function pairCalm(pair: Pair): boolean {
  return pair.orbs.every(orb => Math.hypot(orb.vx, orb.vy) < CALM_SPEED);
}

/** How near `point` comes to the segment from `from` to `to`. */
function gapTo(point: Point, from: Point, to: Point): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const t = Math.min(1, Math.max(0, ((point.x - from.x) * dx + (point.y - from.y) * dy) / Math.max(1e-6, dx * dx + dy * dy)));
  return Math.hypot(point.x - from.x - dx * t, point.y - from.y - dy * t);
}

function fling(orb: Orb, angle: number, speed: number) {
  orb.vx = Math.cos(angle) * speed;
  orb.vy = Math.sin(angle) * speed;
}

/**
 * The speed and heading that roll `mover` into `to`, straight or banked once off a wall, arriving at
 * `ARRIVE_SPEED`. Rolling friction takes off speed in proportion to distance, and a wall keeps only
 * `RESTITUTION` of the speed into it, so a bank aims past the wall by the far leg over `RESTITUTION`.
 */
function shot(mover: Point, to: Point, wall: -1 | 0 | 1 | 2 | 3, reach: number, width: number, height: number): { angle: number; speed: number } {
  const along = Math.max(0, Math.hypot(to.x - mover.x, to.y - mover.y) - 2 * reach);
  if (wall === -1) return { angle: Math.atan2(to.y - mover.y, to.x - mover.x), speed: ROLL_FRICTION * along + ARRIVE_SPEED };
  const vertical = wall < 2;
  const line = wall === 0 ? reach : wall === 1 ? width - reach : wall === 2 ? reach : height - reach;
  const near = Math.abs((vertical ? mover.x : mover.y) - line);
  const far = Math.abs((vertical ? to.x : to.y) - line);
  const side = Math.sign((vertical ? mover.x : mover.y) - line);
  if (near < reach / 4) return shot(mover, to, -1, reach, width, height);
  const aimed = vertical ? { x: line - (side * far) / RESTITUTION, y: to.y } : { x: to.x, y: line - (side * far) / RESTITUTION };
  const dx = aimed.x - mover.x;
  const dy = aimed.y - mover.y;
  const angle = Math.atan2(dy, dx);
  const into = Math.abs(vertical ? Math.cos(angle) : Math.sin(angle));
  const kept = Math.hypot(RESTITUTION * into, Math.sqrt(1 - into * into));
  const first = Math.hypot(dx, dy) * (near / Math.max(1e-3, near + far / RESTITUTION));
  const hit = { x: mover.x + Math.cos(angle) * first, y: mover.y + Math.sin(angle) * first };
  if (gapTo(to, mover, hit) < 2.2 * reach) return shot(mover, to, -1, reach, width, height);
  const second = Math.max(0, (Math.hypot(dx, dy) - first) * kept - 2 * reach);
  return { angle, speed: ROLL_FRICTION * first + (ROLL_FRICTION * second + ARRIVE_SPEED) / kept };
}

/**
 * Where a hand showing the orbs off flings them next, drawn from `random`: a joined pair is torn apart along
 * any line, and a parted one is mostly rolled back together, straight or off a wall, now and then scattered.
 */
export function throwPair(pair: Pair, width: number, height: number, random: () => number) {
  const r = pair.radius;
  const [a, b] = pair.orbs;
  if (pair.joined) {
    const x = (a.x + b.x) / 2;
    const y = (a.y + b.y) / 2;
    const room = (angle: number) => {
      const cos = Math.abs(Math.cos(angle));
      const sin = Math.abs(Math.sin(angle));
      const across = Math.min(x - r, width - r - x) / Math.max(cos, 1e-3);
      const down = Math.min(y - r, height - r - y) / Math.max(sin, 1e-3);
      return Math.min(across, down);
    };
    const angle = [random(), random(), random()].map(each => each * 2 * Math.PI).reduce((best, each) => (room(each) > room(best) ? each : best));
    const speed = r * (16 + 6 * random()) + 300;
    fling(a, angle + Math.PI, speed);
    fling(b, angle, speed);
    return;
  }
  if (random() < SCATTER_CHANCE) {
    for (const orb of pair.orbs) fling(orb, random() * 2 * Math.PI, Math.min(MAX_THROW, ROLL_FRICTION * Math.min(width, height) * (1 + random())));
    return;
  }
  const [mover, still] = random() < 0.5 ? [a, b] : [b, a];
  const offset = (random() - 0.5) * 2 * AIM_SPREAD * r;
  const toward = Math.atan2(still.y - mover.y, still.x - mover.x);
  const to = { x: still.x - Math.sin(toward) * offset, y: still.y + Math.cos(toward) * offset };
  const wall = random() < BANK_CHANCE ? (Math.floor(random() * 4) as 0 | 1 | 2 | 3) : -1;
  const banked = shot(mover, to, wall, r, width, height);
  const { angle, speed } = banked.speed <= MAX_THROW ? banked : shot(mover, to, -1, r, width, height);
  fling(mover, angle, Math.min(MAX_THROW, speed));
}
