import { CLOSE_RATE, OPEN_MS, PULL, frameAt, type Geometry, type Point } from "./portal";

export type Dot = Point & { radius: number };

export const RING = 3;
const MELTED_RING = 2;
const MELT = 0.42;
export const HOVER_MS = MELT * OPEN_MS;
const MELT_IN_POWER = 2;
const SPREAD = 3.2;
const SWIRL = 0.3;
const MIN_THICKNESS = 0.3;
const FULLNESS = 0.7;
const MAX_AREA = 1.1;
const BEND = 0.19;
const SQUASH = 0.5;
const LEAN = 0.28;
const POINTS = 56;
/** How far the bead's layer reaches past the window's square, as a share of it: the bead hangs past that square, and a browser may clip what a layer draws outside its own box. */
export const TRACE_MARGIN = 0.4;

function clamp01(t: number) {
  return Math.min(1, Math.max(0, t));
}

function ease(t: number) {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

export function rimAt(g: Geometry, t: number): number {
  return g.reach * frameAt(g, PULL(clamp01(t))).portal;
}

function shapeAt(t: number, held: number) {
  const hover = held * MELT;
  return {
    melt: 1 - (1 - melted(hover)) * (1 - melted(t)),
    bend: 1 - (1 - ease(hover / BEND)) * (1 - ease(t / BEND)),
  };
}

export function beadOutline(g: Geometry, dot: Dot, t: number, held = 0): Point[] {
  const { avatar } = g;
  const { melt, bend } = shapeAt(t, held);
  const angle = Math.atan2(dot.y - avatar.y, dot.x - avatar.x) + SWIRL * ease(t);
  const resting = Math.hypot(dot.x - avatar.x, dot.y - avatar.y);
  const inner = 0.5 - 0.3 * melt;
  const reach = dot.radius * (1 + (SPREAD - 1) * melt);
  const rim = rimAt(g, t);
  const floor = MIN_THICKNESS * 2 * dot.radius;
  const length = Math.min(reach * Math.sqrt(Math.max(1, (rim + RING) / resting)), (MAX_AREA * 2 * dot.radius * dot.radius) / floor);
  const thickness = Math.max(floor, (2 * dot.radius * dot.radius) / length);
  const ring = ringAt(t, held);
  const middle = resting + (rim + ring + inner * thickness - resting) * melt;
  const squash = 1 + SQUASH * melt;
  const tangent = { x: -Math.sin(angle), y: Math.cos(angle) };
  const normal = { x: Math.cos(angle), y: Math.sin(angle) };
  const points: Point[] = [];
  for (let i = 0; i < POINTS; i++) {
    const psi = (i / POINTS) * Math.PI * 2;
    const along = Math.cos(psi);
    const across = Math.sin(psi);
    const full = Math.sign(across) * Math.pow(Math.abs(across), FULLNESS);
    const round = {
      x: dot.x + dot.radius * (along * squash * tangent.x + (across / squash) * normal.x),
      y: dot.y + dot.radius * (along * squash * tangent.y + (across / squash) * normal.y),
    };
    const at = angle + (length * along) / middle;
    const belly = 1 - LEAN * along * melt;
    const radius = middle + thickness * belly * full * (across > 0 ? 1 - inner : inner);
    const bent = { x: avatar.x + radius * Math.cos(at), y: avatar.y + radius * Math.sin(at) };
    points.push({ x: round.x + (bent.x - round.x) * bend, y: round.y + (bent.y - round.y) * bend });
  }
  return points;
}

export function ringAt(t: number, held = 0): number {
  return RING + (MELTED_RING - RING) * shapeAt(t, held).melt;
}

function melted(t: number): number {
  return 1 - Math.pow(1 - clamp01(t / MELT), 3);
}

export function gathered(held: number, ms: number): number {
  return Math.max(0, held - (ms / HOVER_MS) * CLOSE_RATE);
}

export function meltIn(held: number, ms: number): number {
  const at = 1 - Math.pow(1 - clamp01(held), 3 / MELT_IN_POWER);
  return 1 - Math.pow(1 - clamp01(at + ms / HOVER_MS), MELT_IN_POWER / 3);
}

export type Bead = { path: string; stroke: number };

export function beadAt(g: Geometry, dot: Dot, ms: number, held = 0): Bead {
  const t = ms / OPEN_MS;
  const points = beadOutline(g, dot, t, held);
  const margin = RING;
  const onStage = points.some(p => p.x > -margin && p.y > -margin && p.x < g.stage.width + margin && p.y < g.stage.height + margin);
  const scale = rimAt(g, t) / g.reach;
  const half = g.reach * (1 + TRACE_MARGIN);
  const local = (p: Point) => `${(half + (p.x - g.avatar.x) / scale).toFixed(2)} ${(half + (p.y - g.avatar.y) / scale).toFixed(2)}`;
  return { path: onStage ? `M${points.map(local).join("L")}Z` : "", stroke: (ringAt(t, held) * 2) / scale };
}
