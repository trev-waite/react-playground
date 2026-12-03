import { findCrossings } from "./crossings";
import { COLUMNS, COUNT, ROWS } from "./weave";

const GRAVITY = 2400;
const SUBSTEPS = 10;
/** How many substeps pass between checks that no layer has gone through another. */
const CHECK_EVERY = 10;
/** How much a link gives under load, per unit of force; zero keeps the weave from stretching at all. */
const SHEAR_COMPLIANCE = 5e-6;
const BEND_COMPLIANCE = 1e-5;
const DAMPING = 0.5;
/** How hard the air pushes back on cloth moving face first, per second; edge first it slips through. */
const AIR_RESISTANCE = 2.6;
const FLOOR_FRICTION = 1;
const LAYER_FRICTION = 0.8;
/**
 * A link stretched this far is snagged on another layer. Its points collide more softly, then not at all,
 * so the weave pulls itself free instead of staying caught.
 */
const YIELD_FROM = 1.2;
const YIELD_TO = 1.5;
/** The farthest a point may travel in one substep, as a share of the cloth's thickness, so layers rarely skip through each other. */
const MAX_STEP = 0.25;
/**
 * The farthest the held point follows the pointer in one substep, in weave spacings. A fast drag takes more substeps,
 * none shorter than `SHORTEST_SUBSTEP`; a faster flick trails the pointer instead of dragging the blanket through itself.
 */
const MAX_PULL = 0.1;
const SHORTEST_SUBSTEP = 1 / 1200;
const REST_SPEED = 6;
/** Seconds after it is let go over which the blanket falls still, so a tight heap can't keep nudging itself. */
const STILL_FROM = 2.5;
const STILL_BY = 5;
/** Radius the fold rolls over, in weave spacings. */
const FOLD_BEND = 0.75;
const PUSH = 0.72;
const SHAKE = 1.4;
const LIFT_EASE = 10;
const FLOW_EASE = 0.14;

const COLUMN_OF = Int32Array.from({ length: COUNT }, (_, index) => index % COLUMNS);
const ROW_OF = Int32Array.from({ length: COUNT }, (_, index) => Math.floor(index / COLUMNS));

export type Grip = { index: number; x: number; y: number; z: number };

export type Cloth = {
  position: Float64Array;
  previous: Float64Array;
  /** Each point's smoothed velocity across the card, x then y, in pixels a second. */
  flow: Float64Array;
  before: Float64Array;
  spacing: number;
  width: number;
  height: number;
  /** Each link as the offsets of its two points in `position`. */
  constraints: Int32Array;
  rest: Float64Array;
  compliance: Float64Array;
  /** How many of the links, from the start, are the weave itself rather than its shear and bend. */
  woven: number;
  grip: Grip | null;
  lift: number;
  /** The last substep's length: `position - previous` is the distance covered in it. */
  dt: number;
  /** Seconds since the blanket was last held. */
  loose: number;
};

export function indexOf(column: number, row: number): number {
  return row * COLUMNS + column;
}

function link(pairs: number[][], a: number, b: number, kind: number) {
  pairs.push([a, b, kind]);
}

export function clothSpacing(width: number, height: number): number {
  const across = Math.min(width * 0.46, height * 0.6 * ((COLUMNS - 1) / (ROWS - 1)));
  return across / (COLUMNS - 1);
}

/** A blanket at `(x, y)` with one corner folded over, turned by `angle`, `drop` above the floor. */
export function createCloth(width: number, height: number, x: number, y: number, angle: number, drop: number): Cloth {
  const spacing = clothSpacing(width, height);
  const position = new Float64Array(COUNT * 3);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const crease = Math.round(COLUMNS - 1 + (ROWS - 1) * 0.58);
  const bend = spacing * FOLD_BEND;
  const fold = (crease - (COLUMNS - 1) / 2 - (ROWS - 1) / 2) * spacing * Math.SQRT1_2;
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLUMNS; column++) {
      let localX = (column - (COLUMNS - 1) / 2) * spacing;
      let localY = (row - (ROWS - 1) / 2) * spacing;
      let lift = drop * (0.4 + 0.6 * (column / (COLUMNS - 1)));
      const past = (localX + localY) * Math.SQRT1_2 - fold;
      if (past > 0) {
        const turned = Math.min(Math.PI, past / bend);
        const back = past - bend * Math.sin(turned) + Math.max(0, past - bend * Math.PI);
        localX -= back * Math.SQRT1_2;
        localY -= back * Math.SQRT1_2;
        lift += bend * (1 - Math.cos(turned));
      }
      const offset = indexOf(column, row) * 3;
      position[offset] = x + localX * cos - localY * sin;
      position[offset + 1] = y + localX * sin + localY * cos;
      position[offset + 2] = lift;
    }
  }
  const pairs: number[][] = [];
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLUMNS; column++) {
      const here = indexOf(column, row);
      if (column + 1 < COLUMNS) link(pairs, here, indexOf(column + 1, row), 0);
      if (row + 1 < ROWS) link(pairs, here, indexOf(column, row + 1), 0);
      if (column + 1 < COLUMNS && row + 1 < ROWS) {
        link(pairs, here, indexOf(column + 1, row + 1), 1);
        link(pairs, indexOf(column + 1, row), indexOf(column, row + 1), 1);
      }
      if (column + 2 < COLUMNS) link(pairs, here, indexOf(column + 2, row), 2);
      if (row + 2 < ROWS) link(pairs, here, indexOf(column, row + 2), 2);
    }
  }
  pairs.sort((a, b) => a[2]! - b[2]!);
  const constraints = new Int32Array(pairs.length * 2);
  const rest = new Float64Array(pairs.length);
  const compliance = new Float64Array(pairs.length);
  pairs.forEach(([a, b, kind], index) => {
    constraints[index * 2] = a! * 3;
    constraints[index * 2 + 1] = b! * 3;
    rest[index] = spacing * (kind === 1 ? Math.SQRT2 : kind === 2 ? 2 : 1);
    compliance[index] = kind === 1 ? SHEAR_COMPLIANCE : kind === 2 ? BEND_COMPLIANCE : 0;
  });
  return { position, previous: position.slice(), flow: new Float64Array(COUNT * 2), before: new Float64Array(COUNT * 3), spacing, width, height, constraints, rest, compliance, woven: pairs.filter(pair => pair[2] === 0).length, grip: null, lift: 0, loose: 0, dt: 1 / (60 * SUBSTEPS) };
}

/** Slows each point's motion along the cloth's normal there, so a falling sheet floats down and a dragged one billows. */
function resistAir(cloth: Cloth, seconds: number) {
  const { position, previous } = cloth;
  const keep = 1 - Math.exp(-AIR_RESISTANCE * seconds);
  for (let index = 0; index < COUNT; index++) {
    const column = COLUMN_OF[index]!;
    const row = ROW_OF[index]!;
    const right = (column + 1 < COLUMNS ? index + 1 : index) * 3;
    const left = (column > 0 ? index - 1 : index) * 3;
    const down = (row + 1 < ROWS ? index + COLUMNS : index) * 3;
    const up = (row > 0 ? index - COLUMNS : index) * 3;
    const ux = position[right]! - position[left]!;
    const uy = position[right + 1]! - position[left + 1]!;
    const uz = position[right + 2]! - position[left + 2]!;
    const vx = position[down]! - position[up]!;
    const vy = position[down + 1]! - position[up + 1]!;
    const vz = position[down + 2]! - position[up + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const area = nx * nx + ny * ny + nz * nz;
    if (area < 1e-9) continue;
    const offset = index * 3;
    const along = ((position[offset]! - previous[offset]!) * nx + (position[offset + 1]! - previous[offset + 1]!) * ny + (position[offset + 2]! - previous[offset + 2]!) * nz) / area;
    const slow = along * keep;
    previous[offset] = previous[offset]! + nx * slow;
    previous[offset + 1] = previous[offset + 1]! + ny * slow;
    previous[offset + 2] = previous[offset + 2]! + nz * slow;
  }
}

function integrate(cloth: Cloth, dt: number) {
  const { position, previous } = cloth;
  const fall = GRAVITY * dt * dt;
  const keep = Math.exp(-DAMPING * dt) * (dt / cloth.dt);
  cloth.dt = dt;
  const limit = cloth.spacing * MAX_STEP;
  for (let index = 0; index < COUNT; index++) {
    const offset = index * 3;
    let vx = (position[offset]! - previous[offset]!) * keep;
    let vy = (position[offset + 1]! - previous[offset + 1]!) * keep;
    let vz = (position[offset + 2]! - previous[offset + 2]!) * keep - fall;
    const speedSquared = vx * vx + vy * vy + vz * vz;
    if (speedSquared > limit * limit) {
      const scale = limit / Math.sqrt(speedSquared);
      vx *= scale;
      vy *= scale;
      vz *= scale;
    }
    previous[offset] = position[offset]!;
    previous[offset + 1] = position[offset + 1]!;
    previous[offset + 2] = position[offset + 2]!;
    position[offset] = position[offset]! + vx;
    position[offset + 1] = position[offset + 1]! + vy;
    position[offset + 2] = position[offset + 2]! + vz;
  }
}

/**
 * Moves the held point `share` of the way from where the frame found it to the pointer, so a fast drag arrives
 * in small steps, and never further in one substep than `MAX_PULL`. Like the rest of the cloth it stays inside the card.
 */
function pull(cloth: Cloth, from: Float64Array, share: number) {
  const { grip, spacing, width, height } = cloth;
  if (!grip) return;
  const margin = spacing * 0.5;
  const x = Math.min(Math.max(grip.x, margin), width - margin);
  const y = Math.min(Math.max(grip.y, margin), height - margin);
  const dx = from[0]! + (x - from[0]!) * share - heldAt[0]!;
  const dy = from[1]! + (y - from[1]!) * share - heldAt[1]!;
  const dz = from[2]! + (grip.z * cloth.lift - from[2]!) * share - heldAt[2]!;
  const travel = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const reach = travel > spacing * MAX_PULL ? (spacing * MAX_PULL) / travel : 1;
  heldAt[0] = heldAt[0]! + dx * reach;
  heldAt[1] = heldAt[1]! + dy * reach;
  heldAt[2] = heldAt[2]! + dz * reach;
  pin(cloth);
}

function pin(cloth: Cloth) {
  if (!cloth.grip) return;
  cloth.position.set(heldAt, cloth.grip.index * 3);
}

function satisfy(cloth: Cloth, dt: number) {
  const { position, constraints, rest, compliance, grip } = cloth;
  const held = grip ? grip.index * 3 : -1;
  const links = rest.length;
  const perStep = 1 / (dt * dt);
  for (let index = 0; index < links; index++) {
    const a = constraints[index * 2]!;
    const b = constraints[index * 2 + 1]!;
    const dx = position[b]! - position[a]!;
    const dy = position[b + 1]! - position[a + 1]!;
    const dz = position[b + 2]! - position[a + 2]!;
    const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (length < 1e-6) continue;
    const weightA = a === held ? 0 : 1;
    const weightB = b === held ? 0 : 1;
    const share = (length - rest[index]!) / length / (weightA + weightB + compliance[index]! * perStep);
    position[a] = position[a]! + dx * share * weightA;
    position[a + 1] = position[a + 1]! + dy * share * weightA;
    position[a + 2] = position[a + 2]! + dz * share * weightA;
    position[b] = position[b]! - dx * share * weightB;
    position[b + 1] = position[b + 1]! - dy * share * weightB;
    position[b + 2] = position[b + 2]! - dz * share * weightB;
  }
}

/**
 * Long-range attachments: a point that has strayed farther from the held one than the weave between them allows
 * is drawn back toward it, a little each substep, so a fast drag pulls the whole blanket along rather than
 * stretching it while the pull spreads link by link.
 */
function tether(cloth: Cloth) {
  const { position, grip, spacing } = cloth;
  if (!grip) return;
  const held = grip.index * 3;
  const hx = position[held]!;
  const hy = position[held + 1]!;
  const hz = position[held + 2]!;
  const column = COLUMN_OF[grip.index]!;
  const row = ROW_OF[grip.index]!;
  const limit = spacing * MAX_STEP;
  for (let index = 0; index < COUNT; index++) {
    const offset = index * 3;
    const dx = position[offset]! - hx;
    const dy = position[offset + 1]! - hy;
    const dz = position[offset + 2]! - hz;
    const across = COLUMN_OF[index]! - column;
    const down = ROW_OF[index]! - row;
    const reachSquared = (across * across + down * down) * spacing * spacing;
    const distanceSquared = dx * dx + dy * dy + dz * dz;
    if (distanceSquared <= reachSquared) continue;
    const distance = Math.sqrt(distanceSquared);
    const pull = Math.min(distance - Math.sqrt(reachSquared), limit) / distance;
    position[offset] = position[offset]! - dx * pull;
    position[offset + 1] = position[offset + 1]! - dy * pull;
    position[offset + 2] = position[offset + 2]! - dz * pull;
  }
}

const firmness = new Float64Array(COUNT);

function measureFirmness(cloth: Cloth) {
  const { position, constraints, rest, woven } = cloth;
  firmness.fill(1);
  for (let index = 0; index < woven; index++) {
    const a = constraints[index * 2]!;
    const b = constraints[index * 2 + 1]!;
    const dx = position[b]! - position[a]!;
    const dy = position[b + 1]! - position[a + 1]!;
    const dz = position[b + 2]! - position[a + 2]!;
    const strain = Math.sqrt(dx * dx + dy * dy + dz * dz) / rest[index]!;
    if (strain <= YIELD_FROM) continue;
    const firm = Math.max(0, (YIELD_TO - strain) / (YIELD_TO - YIELD_FROM));
    firmness[a / 3] = Math.min(firmness[a / 3]!, firm);
    firmness[b / 3] = Math.min(firmness[b / 3]!, firm);
  }
}

const sorted = new Int32Array(COUNT);
const cellOf = new Int32Array(COUNT);
let cellStart = new Int32Array(0);

/**
 * Keeps every point a full thickness from any point it isn't woven to. Layers that touch hold on each other with
 * Coulomb friction: they stick until the slide outweighs how hard they press, so a heap stays a heap.
 * Points are counting-sorted into a grid one thickness wide, padded by a cell all round, so each point's
 * neighbours sit in three contiguous runs: the cells left of, under, and right of it in the rows above, level, and below.
 */
function separate(cloth: Cloth) {
  const { position, previous, spacing, grip, width, height } = cloth;
  const thickness = spacing;
  const held = grip ? grip.index : -1;
  const reachSquared = thickness * thickness;
  const inverse = 1 / thickness;
  const across = Math.floor(width * inverse) + 3;
  const down = Math.floor(height * inverse) + 3;
  if (cellStart.length < across * down + 1) cellStart = new Int32Array(across * down + 1);
  const start = cellStart;
  start.fill(0, 0, across * down + 1);
  for (let index = 0; index < COUNT; index++) {
    const column = Math.min(across - 2, Math.max(1, Math.floor(position[index * 3]! * inverse) + 1));
    const row = Math.min(down - 2, Math.max(1, Math.floor(position[index * 3 + 1]! * inverse) + 1));
    const cell = row * across + column;
    cellOf[index] = cell;
    start[cell]!++;
  }
  for (let cell = 1; cell < across * down; cell++) start[cell]! += start[cell - 1]!;
  start[across * down] = COUNT;
  for (let index = COUNT - 1; index >= 0; index--) sorted[--start[cellOf[index]!]!] = index;
  for (let index = 0; index < COUNT; index++) {
    const a = index * 3;
    const column = COLUMN_OF[index]!;
    const row = ROW_OF[index]!;
    const weightA = index === held ? 0 : 1;
    let ax = position[a]!;
    let ay = position[a + 1]!;
    let az = position[a + 2]!;
    for (let line = cellOf[index]! - across - 1; line <= cellOf[index]! + across - 1; line += across) {
      for (let slot = start[line]!, last = start[line + 3]!; slot < last; slot++) {
        const other = sorted[slot]!;
        if (other <= index) continue;
        const b = other * 3;
        const dx = position[b]! - ax;
        const dy = position[b + 1]! - ay;
        const dz = position[b + 2]! - az;
        const distanceSquared = dx * dx + dy * dy + dz * dz;
        if (distanceSquared >= reachSquared || distanceSquared < 1e-10) continue;
        if (Math.abs(COLUMN_OF[other]! - column) <= 1 && Math.abs(ROW_OF[other]! - row) <= 1) continue;
        const weightB = other === held ? 0 : 1;
        if (weightA + weightB === 0) continue;
        const distance = Math.sqrt(distanceSquared);
        const nx = dx / distance;
        const ny = dy / distance;
        const nz = dz / distance;
        const depth = (thickness - distance) * Math.min(firmness[index]!, firmness[other]!);
        if (depth <= 0) continue;
        const rx = position[b]! - previous[b]! - (ax - previous[a]!);
        const ry = position[b + 1]! - previous[b + 1]! - (ay - previous[a + 1]!);
        const rz = position[b + 2]! - previous[b + 2]! - (az - previous[a + 2]!);
        const normal = rx * nx + ry * ny + rz * nz;
        const tx = rx - normal * nx;
        const ty = ry - normal * ny;
        const tz = rz - normal * nz;
        const slide = Math.sqrt(tx * tx + ty * ty + tz * tz);
        const hold = slide <= LAYER_FRICTION * depth ? 1 : (LAYER_FRICTION * depth) / slide;
        const share = 1 / (weightA + weightB);
        const px = (nx * depth - tx * hold) * share;
        const py = (ny * depth - ty * hold) * share;
        const pz = (nz * depth - tz * hold) * share;
        ax -= px * weightA;
        ay -= py * weightA;
        az -= pz * weightA;
        position[a] = ax;
        position[a + 1] = ay;
        position[a + 2] = az;
        position[b] = position[b]! + px * weightB;
        position[b + 1] = position[b + 1]! + py * weightB;
        position[b + 2] = position[b + 2]! + pz * weightB;
      }
    }
  }
}

/**
 * Squeezes a coordinate that strays into the `margin` at either side of the card, however far, back inside it. Points
 * keep their order, so layers pushed against a side can't swap places there as they would on a hard edge.
 */
function inside(at: number, margin: number, size: number): number {
  if (at < margin) return margin * Math.exp((at - margin) / margin);
  if (at > size - margin) return size - margin * Math.exp((size - margin - at) / margin);
  return at;
}

/** Keeps the cloth on the floor and inside the card. Points lying on the floor slide against Coulomb friction. */
function contain(cloth: Cloth, dt: number) {
  const { position, previous, width, height, spacing } = cloth;
  const margin = spacing * 0.5;
  const weight = GRAVITY * dt * dt;
  for (let index = 0; index < COUNT; index++) {
    const offset = index * 3;
    const z = position[offset + 2]!;
    if (z <= 0) {
      position[offset + 2] = 0;
      if (previous[offset + 2]! > 0) previous[offset + 2] = 0;
      const sx = position[offset]! - previous[offset]!;
      const sy = position[offset + 1]! - previous[offset + 1]!;
      const slide = Math.sqrt(sx * sx + sy * sy);
      const grip = FLOOR_FRICTION * Math.max(-z, weight);
      const keep = slide > grip ? 1 - grip / slide : 0;
      position[offset] = previous[offset]! + sx * keep;
      position[offset + 1] = previous[offset + 1]! + sy * keep;
    }
    position[offset] = inside(position[offset]!, margin, width);
    position[offset + 1] = inside(position[offset + 1]!, margin, height);
  }
}

const heldFrom = new Float64Array(3);
const heldAt = new Float64Array(3);

function calm(cloth: Cloth, keep: number) {
  const { position, previous, before } = cloth;
  for (let axis = 0; axis < position.length; axis++) {
    const at = before[axis]! + (position[axis]! - before[axis]!) * keep;
    previous[axis] = at - (position[axis]! - previous[axis]!) * keep;
    position[axis] = at;
  }
}

function substepsFor(cloth: Cloth, frame: number): number {
  const { grip, position, spacing } = cloth;
  if (!grip) return SUBSTEPS;
  const at = grip.index * 3;
  const travel = Math.hypot(grip.x - position[at]!, grip.y - position[at + 1]!, grip.z * cloth.lift - position[at + 2]!);
  const most = Math.round(frame / SHORTEST_SUBSTEP);
  return Math.max(SUBSTEPS, Math.min(most, Math.ceil(travel / (spacing * MAX_PULL))));
}

const safe = new Float64Array(COUNT * 3);
const crossed = new Uint8Array(COUNT);
const stuck = new Uint8Array(COUNT);
const MAX_PASSES = 12;

/**
 * Undoes any move that put one layer through another since `from`, so the blanket can snag on itself for a moment
 * but never tangle. Points put back may cross others in turn, hence the passes; the last puts every point back.
 * Points already crossed in `from` stay free to come apart.
 */
function uncross(cloth: Cloth, from: Float64Array) {
  const { position, previous, spacing, width, height } = cloth;
  crossed.fill(0);
  for (let pass = 1; pass <= MAX_PASSES && findCrossings(position, spacing, width, height, crossed); pass++) {
    if (pass === 1) findCrossings(from, spacing, width, height, stuck.fill(0));
    if (pass === MAX_PASSES) crossed.fill(1);
    for (let index = 0; index < COUNT; index++) {
      if (!crossed[index] || stuck[index]) continue;
      for (let axis = index * 3; axis < index * 3 + 3; axis++) position[axis] = previous[axis] = from[axis]!;
    }
  }
}

export function stepCloth(cloth: Cloth, seconds: number): boolean {
  const frame = Math.min(seconds, 1 / 30);
  if (frame <= 0) return true;
  const substeps = substepsFor(cloth, frame);
  const dt = frame / substeps;
  const liftGoal = cloth.grip ? 1 : 0;
  cloth.lift += (liftGoal - cloth.lift) * (1 - Math.exp(-LIFT_EASE * frame));
  const before = cloth.before;
  before.set(cloth.position);
  if (cloth.grip) {
    heldFrom.set(cloth.position.subarray(cloth.grip.index * 3, cloth.grip.index * 3 + 3));
    heldAt.set(heldFrom);
  }
  cloth.loose = cloth.grip ? 0 : cloth.loose + frame;
  resistAir(cloth, frame);
  for (let step = 1; step <= substeps; step++) {
    if (step % CHECK_EVERY === 1) safe.set(cloth.position);
    integrate(cloth, dt);
    pull(cloth, heldFrom, step / substeps);
    satisfy(cloth, dt);
    tether(cloth);
    measureFirmness(cloth);
    separate(cloth);
    contain(cloth, dt);
    pin(cloth);
    if (step % CHECK_EVERY === 0 || step === substeps) {
      uncross(cloth, safe);
      if (cloth.grip) heldAt.set(cloth.position.subarray(cloth.grip.index * 3, cloth.grip.index * 3 + 3));
    }
  }
  if (cloth.loose > STILL_FROM) {
    calm(cloth, Math.max(0, (STILL_BY - cloth.loose) / (STILL_BY - STILL_FROM)));
    uncross(cloth, before);
  }
  let fastest = 0;
  for (let index = 0; index < COUNT; index++) {
    const offset = index * 3;
    const vx = (cloth.position[offset]! - before[offset]!) / frame;
    const vy = (cloth.position[offset + 1]! - before[offset + 1]!) / frame;
    const vz = (cloth.position[offset + 2]! - before[offset + 2]!) / frame;
    cloth.flow[index * 2] = cloth.flow[index * 2]! + (vx - cloth.flow[index * 2]!) * FLOW_EASE;
    cloth.flow[index * 2 + 1] = cloth.flow[index * 2 + 1]! + (vy - cloth.flow[index * 2 + 1]!) * FLOW_EASE;
    fastest = Math.max(fastest, Math.hypot(vx, vy, vz));
  }
  return cloth.grip !== null || fastest > REST_SPEED;
}

export function stillCloth(cloth: Cloth) {
  cloth.previous.set(cloth.position);
  cloth.flow.fill(0);
}

export function nearestPoint(cloth: Cloth, project: (x: number, y: number, z: number) => [number, number], x: number, y: number): number {
  let best = -1;
  let bestDistance = cloth.spacing * 1.1;
  for (let index = 0; index < COUNT; index++) {
    const offset = index * 3;
    const [sx, sy] = project(cloth.position[offset]!, cloth.position[offset + 1]!, cloth.position[offset + 2]!);
    const distance = Math.hypot(sx - x, sy - y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  }
  return best;
}

/** Moves the blanket into a new box, keeping it where it was relative to the box. */
export function refitCloth(cloth: Cloth, width: number, height: number) {
  const scaleX = width / cloth.width;
  const scaleY = height / cloth.height;
  const spacing = clothSpacing(width, height);
  const resize = spacing / cloth.spacing;
  let centerX = 0;
  let centerY = 0;
  for (let index = 0; index < COUNT; index++) {
    centerX += cloth.position[index * 3]!;
    centerY += cloth.position[index * 3 + 1]!;
  }
  centerX /= COUNT;
  centerY /= COUNT;
  const newX = centerX * scaleX;
  const newY = centerY * scaleY;
  for (const buffer of [cloth.position, cloth.previous]) {
    for (let index = 0; index < COUNT; index++) {
      const offset = index * 3;
      buffer[offset] = newX + (buffer[offset]! - centerX) * resize;
      buffer[offset + 1] = newY + (buffer[offset + 1]! - centerY) * resize;
      buffer[offset + 2] = buffer[offset + 2]! * resize;
    }
  }
  for (let index = 0; index < cloth.rest.length; index++) cloth.rest[index] = cloth.rest[index]! * resize;
  cloth.spacing = spacing;
  cloth.width = width;
  cloth.height = height;
}

export function slideCloth(cloth: Cloth, dx: number, dy: number) {
  const margin = cloth.spacing * 0.5;
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (let index = 0; index < COUNT; index++) {
    left = Math.min(left, cloth.position[index * 3]!);
    right = Math.max(right, cloth.position[index * 3]!);
    top = Math.min(top, cloth.position[index * 3 + 1]!);
    bottom = Math.max(bottom, cloth.position[index * 3 + 1]!);
  }
  const x = Math.min(Math.max(dx, margin - left), cloth.width - margin - right);
  const y = Math.min(Math.max(dy, margin - top), cloth.height - margin - bottom);
  for (const buffer of [cloth.position, cloth.previous]) {
    for (let index = 0; index < COUNT; index++) {
      buffer[index * 3] = buffer[index * 3]! + x;
      buffer[index * 3 + 1] = buffer[index * 3 + 1]! + y;
    }
  }
}

/** Shoves the whole blanket one way, or with no direction shakes it up off the floor from its middle. */
export function pushCloth(cloth: Cloth, dx: number, dy: number) {
  const push = cloth.spacing * PUSH;
  const shake = dx === 0 && dy === 0;
  cloth.loose = 0;
  for (let index = 0; index < COUNT; index++) {
    const offset = index * 3;
    const rise = shake ? cloth.spacing * SHAKE * Math.sin((COLUMN_OF[index]! / (COLUMNS - 1)) * Math.PI) : push * 0.6;
    cloth.previous[offset] = cloth.previous[offset]! - dx * push;
    cloth.previous[offset + 1] = cloth.previous[offset + 1]! - dy * push;
    cloth.previous[offset + 2] = cloth.previous[offset + 2]! - rise;
  }
}
