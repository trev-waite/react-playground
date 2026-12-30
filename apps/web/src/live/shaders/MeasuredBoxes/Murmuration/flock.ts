/**
 * Starlings at dusk. Lengths are metres and times seconds; the box's middle is the origin and y is up.
 *
 * A bird minds its nearest seven neighbours however far off they are, as real ones do, so the flock holds together where
 * it thins. It copies how they turn as well as where they head, so a turn crosses the flock instead of blurring out.
 */

export const MINDED = 7;
/** Seconds in a step. Looking for neighbours and flying take turns at half of it, so no frame carries both. */
export const STEP = 1 / 30;

const SPEED = 11;
const GRAVITY = 9.8;
/** Neighbours are looked for in cells this wide, over a room that holds the box and a little beyond it. */
const CELL = 4;
const ACROSS = 56;
const TALL = 40;
const ROOMS = ACROSS * ACROSS * TALL;
/** The least room a bird wants from the next, and how hard it keeps it, seeks its neighbours, and matches them. */
const ROOM = 3.5;
const APART = 34;
const TOGETHER = 0.8;
const MATCH = 1.5;
/** How fast a turn is taken up from neighbours, from the bird's own wishes, and how fast it dies away. */
const TURN_COPIED = 7.5;
const TURN_WISHED = 4.2;
const SHARPEST_TURN = 2.6;
const ROLL_SECONDS = 0.13;
/** Beyond this from the middle of the box, birds are turned back. */
const BOUNDS = [74, 62, 74] as const;

/** How fast it flies among the birds, and how much faster it comes down on them from far off. */
const FALCON_SPEED = 46;
const STOOPING = 44;
const FALCON_TURN = 3.2;
const FALCON_ROLL_SECONDS = 0.18;
/** It comes from this far outside the box's sides, and grows from nothing over the way in from there; out again, it shrinks to nothing. */
const BEYOND = 28;
const GROWN_BY = 32;
/** Its number, as each starling has one, which sets how it beats its wings: slowly, and without rests. */
const FALCON_OWN = -1.1;
/** Seconds after which it gives up on a place it has not reached. */
const GIVES_UP = 6;
const FEAR_REACH = 24;
/** For a while after it strikes, birds go on leaving its path to either side: how hard, for how long, and how near to it. */
const PARTING = 52;
const PARTED_FOR = 1.65;
const PARTED_WITHIN = 30;
/** An alarmed bird rolls hard over and back. Neighbours that see it do so follow a moment later, a little less each time. */
const ROLL_LASTS = 0.62;
const ROLL_SEEN_AFTER = 0.05;
const ROLL_SEEN_UNTIL = 0.3;
const CALM_FOR = 1.9;
const PASSED_ON = 0.982;
const FAINTEST = 0.3;

/** Numbers kept for each bird in what the picture is drawn from: where it was, where it is, its way, roll, and own number. */
export const DRAWN = 11;

/** `aim` is the place among the birds it dives at, which moves on with them, until it gets there; `closing` once it is headed for it. */
type Falcon = { x: number; y: number; z: number; vx: number; vy: number; vz: number; aim: [number, number, number] | null; closing: boolean; age: number; roll: number; drawn: Float32Array };

export type Flock = ReturnType<typeof createFlock>;

/** `half` is half of the box's side. */
export function createFlock(count: number, half: number, random: () => number = Math.random) {
  /** Per bird: x, y, z, then the way it flies, then how it turns, as three threes; swapped as birds are put in order. */
  let place = new Float32Array(count * 3);
  let way = new Float32Array(count * 3);
  let spin = new Float32Array(count * 3);
  /** Roll, seconds since it was alarmed, how much, which side it rolls to, and its own number from 0 to 1. */
  let mood = new Float32Array(count * 5);
  let spareA = new Float32Array(count * 3);
  let spareB = new Float32Array(count * 3);
  let spareC = new Float32Array(count * 3);
  let spareMood = new Float32Array(count * 5);
  const turned = new Float32Array(count * 3);
  let minded = new Int32Array(count * MINDED);
  let spareMinded = new Int32Array(count * MINDED);
  const moved = new Int32Array(count);
  const room = new Int32Array(count);
  const start = new Int32Array(ROOMS + 1);
  const next = new Int32Array(ROOMS);
  const near = new Float32Array(MINDED);
  const who = new Int32Array(MINDED);
  const drawn = new Float32Array(count * DRAWN);
  let falcon: Falcon | null = null;
  /** The path it struck along: a place on it that moves on with the birds, the way up from it, and seconds since. */
  let gap = { at: [0, 0, 0] as [number, number, number], up: [0, 1, 0] as readonly [number, number, number], since: Infinity };
  let seconds = random() * 100;
  let looked = false;
  let ahead = 0;

  for (let i = 0; i < count; i++) {
    let [x, y, z] = [1, 1, 1];
    while (x * x + y * y + z * z > 1) [x, y, z] = [random() * 2 - 1, random() * 2 - 1, random() * 2 - 1];
    place.set([x * 52, 12 + y * 20, z * 34], i * 3);
    way.set([SPEED * 0.94, random() - 0.5, SPEED * 0.3 + random() - 0.5], i * 3);
    mood.set([0, 99, 0, 1, random()], i * 5);
  }

  const cellAt = (value: number, cells: number) => {
    const cell = Math.floor(value / CELL + cells / 2);
    return cell < 0 ? 0 : cell >= cells ? cells - 1 : cell;
  };

  /** Puts birds that are near each other side by side in memory. */
  function sort() {
    start.fill(0);
    for (let i = 0; i < count; i++) {
      const at = i * 3;
      const cell = cellAt(place[at]!, ACROSS) + ACROSS * (cellAt(place[at + 2]!, ACROSS) + ACROSS * cellAt(place[at + 1]!, TALL));
      room[i] = cell;
      start[cell + 1] = start[cell + 1]! + 1;
    }
    for (let cell = 0; cell < ROOMS; cell++) {
      start[cell + 1] = start[cell + 1]! + start[cell]!;
      next[cell] = start[cell]!;
    }
    for (let i = 0; i < count; i++) {
      const cell = room[i]!;
      const to = next[cell]!;
      next[cell] = to + 1;
      moved[i] = to;
      for (let k = 0; k < 3; k++) {
        spareA[to * 3 + k] = place[i * 3 + k]!;
        spareB[to * 3 + k] = way[i * 3 + k]!;
        spareC[to * 3 + k] = spin[i * 3 + k]!;
      }
      for (let k = 0; k < 5; k++) spareMood[to * 5 + k] = mood[i * 5 + k]!;
    }
    for (let i = 0; i < count; i++) {
      const to = moved[i]!;
      for (let slot = 0; slot < MINDED; slot++) spareMinded[to * MINDED + slot] = moved[minded[i * MINDED + slot]!]!;
    }
    [place, spareA] = [spareA, place];
    [way, spareB] = [spareB, way];
    [spin, spareC] = [spareC, spin];
    [mood, spareMood] = [spareMood, mood];
    [minded, spareMinded] = [spareMinded, minded];
  }

  /** Finds every bird's nearest seven. The seven it had are close to right, so only birds nearer than those are looked for. */
  function look() {
    sort();
    for (let i = 0; i < count; i++) {
      const x = place[i * 3]!;
      const y = place[i * 3 + 1]!;
      const z = place[i * 3 + 2]!;
      const list = i * MINDED;
      for (let slot = 0; slot < MINDED; slot++) {
        const other = minded[list + slot]!;
        const dx = place[other * 3]! - x;
        const dy = place[other * 3 + 1]! - y;
        const dz = place[other * 3 + 2]! - z;
        const far = dx * dx + dy * dy + dz * dz;
        let to = slot;
        while (to > 0 && near[to - 1]! > far) {
          near[to] = near[to - 1]!;
          who[to] = who[to - 1]!;
          to--;
        }
        near[to] = far;
        who[to] = other;
      }
      let furthest = near[MINDED - 1]!;
      const reach = Math.sqrt(furthest);
      const left = cellAt(x - reach, ACROSS);
      const right = cellAt(x + reach, ACROSS);
      const back = cellAt(z - reach, ACROSS);
      const front = cellAt(z + reach, ACROSS);
      const top = cellAt(y + reach, TALL);
      for (let j = cellAt(y - reach, TALL); j <= top; j++) {
        for (let k = back; k <= front; k++) {
          const row = ACROSS * (k + ACROSS * j);
          const end = start[row + right + 1]!;
          for (let other = start[row + left]!; other < end; other++) {
            const dx = place[other * 3]! - x;
            const dy = place[other * 3 + 1]! - y;
            const dz = place[other * 3 + 2]! - z;
            const far = dx * dx + dy * dy + dz * dz;
            if (far >= furthest || other === i) continue;
            let known = false;
            for (let slot = 0; slot < MINDED; slot++) if (who[slot] === other) known = true;
            if (known) continue;
            let to = MINDED - 1;
            while (to > 0 && near[to - 1]! > far) {
              near[to] = near[to - 1]!;
              who[to] = who[to - 1]!;
              to--;
            }
            near[to] = far;
            who[to] = other;
            furthest = near[MINDED - 1]!;
          }
        }
      }
      for (let slot = 0; slot < MINDED; slot++) minded[list + slot] = who[slot]!;
    }
  }

  let sample: Float32Array | null = null;
  function carry(point: number[]) {
    const birds = sample ? sample.length / 16 : count;
    for (let i = 0; i < birds; i++) for (let k = 0; k < 3; k++) point[k]! += ((sample ? sample[i * 16 + 4 + k]! : way[i * 3 + k]!) / birds) * STEP;
  }

  /** It stoops, then pulls out of the dive and climbs away. */
  function flyFalcon() {
    if (!falcon) return;
    falcon.age += STEP;
    const { aim } = falcon;
    const was = Math.hypot(falcon.vx, falcon.vy, falcon.vz);
    const [fx, fy, fz] = [falcon.vx / was, falcon.vy / was, falcon.vz / was];
    let speed = FALCON_SPEED;
    if (aim) {
      carry(aim);
      const [dx, dy, dz] = [aim[0] - falcon.x, aim[1] - falcon.y, aim[2] - falcon.z];
      const far = Math.hypot(dx, dy, dz) || 1;
      const ahead = (dx * fx + dy * fy + dz * fz) / far;
      speed += STOOPING * Math.min(1, Math.max(0, (far - 20) / 60)) * Math.max(0, ahead);
      if (far < 6 || (falcon.closing && ahead < 0 && far < 20) || falcon.age > GIVES_UP) {
        falcon.aim = null;
        const flat = Math.hypot(fx, fz) || 1;
        gap = { at: [falcon.x, falcon.y, falcon.z], up: [(-fx / flat) * fy, flat, (-fz / flat) * fy], since: 0 };
      } else {
        falcon.closing = ahead > 0;
        // Round toward it no faster than wings can carry it. Straight away from it, either way round will do.
        const [sx, sy, sz] = [dx / far - fx * ahead, dy / far - fy * ahead, dz / far - fz * ahead];
        const aside = Math.hypot(sx, sy, sz);
        const turn = Math.min(FALCON_TURN * STEP, Math.atan2(aside, ahead));
        const [px, py, pz] = aside > 1e-3 ? [sx / aside, sy / aside, sz / aside] : [fz, 0, -fx];
        falcon.vx = fx * Math.cos(turn) + px * Math.sin(turn);
        falcon.vy = fy * Math.cos(turn) + py * Math.sin(turn);
        falcon.vz = fz * Math.cos(turn) + pz * Math.sin(turn);
      }
    } else falcon.vy += (falcon.y < 0 ? 60 : 24) * STEP;
    // It gathers and loses speed over a moment, not at once.
    const kept = was + (speed - was) * (1 - Math.exp(-3 * STEP));
    const now = Math.hypot(falcon.vx, falcon.vy, falcon.vz);
    for (const axis of ["vx", "vy", "vz"] as const) falcon[axis] *= kept / now;
    // It leans into its turns, as they do.
    const turning = (fz * falcon.vx - fx * falcon.vz) / kept / STEP;
    falcon.roll += (Math.atan((turning * kept) / GRAVITY) - falcon.roll) * (1 - Math.exp(-STEP / FALCON_ROLL_SECONDS));
    const from = [falcon.x, falcon.y, falcon.z];
    falcon.x += falcon.vx * STEP;
    falcon.y += falcon.vy * STEP;
    falcon.z += falcon.vz * STEP;
    falcon.drawn.set([...from, falcon.x, falcon.y, falcon.z, falcon.vx, falcon.vy, falcon.vz, falcon.roll, FALCON_OWN]);
    if (!falcon.aim && Math.max(...from.map(Math.abs)) > half + BEYOND) falcon = null;
  }

  function fly(compute?: (data: Float32Array<ArrayBuffer>) => void) {
    seconds += STEP;
    flyFalcon();
    gap.since += STEP;
    const parting = gap.since < PARTED_FOR ? PARTING * (1 - gap.since / PARTED_FOR) : 0;
    if (parting) carry(gap.at);
    if (compute) {
      const h = falcon;
      compute(new Float32Array([h?.x ?? 1000, h?.y ?? 0, h?.z ?? 0, seconds, h?.vx ?? 0, h?.vy ?? 0, h?.vz ?? 0, parting, ...gap.at, 0, ...gap.up, 0]));
      return;
    }
    // The place over the roost they keep about, which wanders as they do.
    const homeX = 26 * Math.sin(seconds * 0.171) + 9 * Math.sin(seconds * 0.43);
    const homeY = 12 + 12 * Math.sin(seconds * 0.127 + 1);
    const homeZ = 26 * Math.cos(seconds * 0.143) + 9 * Math.sin(seconds * 0.37 + 2);
    const quick2 = falcon ? falcon.vx ** 2 + falcon.vy ** 2 + falcon.vz ** 2 : 1;
    for (let i = 0; i < count; i++) {
      const at = i * 3;
      const x = place[at]!;
      const y = place[at + 1]!;
      const z = place[at + 2]!;
      const vx = way[at]!;
      const vy = way[at + 1]!;
      const vz = way[at + 2]!;
      const own = mood[i * 5 + 4]!;
      let ax = 0;
      let ay = 0;
      let az = 0;
      let tx = 0;
      let ty = 0;
      let tz = 0;
      let alarm = 0;
      let side = 0;
      let alarmed = 0;
      for (let slot = 0; slot < MINDED; slot++) {
        const other = minded[i * MINDED + slot]!;
        const dx = place[other * 3]! - x;
        const dy = place[other * 3 + 1]! - y;
        const dz = place[other * 3 + 2]! - z;
        const far2 = dx * dx + dy * dy + dz * dz + 0.01;
        const far = Math.sqrt(far2);
        const push = far < ROOM ? (-APART * (1 - far / ROOM)) / far : (TOGETHER * Math.min(4, far - ROOM)) / far;
        ax += dx * push + (way[other * 3]! - vx) * MATCH;
        ay += dy * push + (way[other * 3 + 1]! - vy) * MATCH;
        az += dz * push + (way[other * 3 + 2]! - vz) * MATCH;
        tx += spin[other * 3]!;
        ty += spin[other * 3 + 1]!;
        tz += spin[other * 3 + 2]!;
        const since = mood[other * 5 + 1]!;
        if (since > ROLL_SEEN_AFTER && since < ROLL_SEEN_UNTIL) {
          alarmed++;
          alarm += mood[other * 5 + 2]!;
          side += mood[other * 5 + 3]!;
        }
      }
      ax /= MINDED / 2.4;
      ay /= MINDED / 2.4;
      az /= MINDED / 2.4;
      // Toward home, more the further off, and slow swells in the air that draw the flock out and fold it over.
      ax += (homeX - x) * 0.036 + 1.9 * Math.sin(z * 0.052 + seconds * 0.61) + 1.1 * Math.sin(y * 0.11 - seconds * 0.47);
      ay += (homeY - y) * 0.062 + 1.9 * Math.sin(x * 0.06 + seconds * 0.53) + 0.9 * Math.sin(z * 0.075 - seconds * 0.71);
      az += (homeZ - z) * 0.036 + 1.9 * Math.sin(x * 0.047 - seconds * 0.57) + 1.1 * Math.sin(y * 0.1 + seconds * 0.5);
      ax += (random() - 0.5) * 7;
      ay += (random() - 0.5) * 5;
      az += (random() - 0.5) * 7;
      if (Math.abs(x) > BOUNDS[0]) ax -= Math.sign(x) * (Math.abs(x) - BOUNDS[0]) * 1.2;
      if (Math.abs(y) > BOUNDS[1]) ay -= Math.sign(y) * (Math.abs(y) - BOUNDS[1]) * 1.2;
      if (Math.abs(z) > BOUNDS[2]) az -= Math.sign(z) * (Math.abs(z) - BOUNDS[2]) * 1.2;

      if (parting) {
        const above = (x - gap.at[0]) * gap.up[0] + (y - gap.at[1]) * gap.up[1] + (z - gap.at[2]) * gap.up[2];
        const push = Math.sign(above) * parting * Math.max(0, 1 - Math.abs(above) / PARTED_WITHIN);
        ax += gap.up[0] * push;
        ay += gap.up[1] * push;
        az += gap.up[2] * push;
      }

      const mind = i * 5;
      let since = mood[mind + 1]! + STEP;
      let haste = 0;
      if (falcon) {
        const dx = x - falcon.x;
        const dy = y - falcon.y;
        const dz = z - falcon.z;
        const far = Math.sqrt(dx * dx + dy * dy + dz * dz) + 0.1;
        if (far < FEAR_REACH) {
          // Out of its path, rather than straight away from it.
          const along = (dx * falcon.vx + dy * falcon.vy + dz * falcon.vz) / quick2;
          const px = dx - falcon.vx * along;
          const py = dy - falcon.vy * along;
          const pz = dz - falcon.vz * along;
          const wide = Math.sqrt(px * px + py * py + pz * pz) + 0.5;
          haste = (1 - far / FEAR_REACH) ** 1.5;
          const flee = 300 * haste;
          ax += (px / wide) * flee;
          ay += (py / wide) * flee * 0.8;
          az += (pz / wide) * flee;
          if (since > CALM_FOR) {
            since = 0;
            mood[mind + 2] = 1;
            mood[mind + 3] = px * vz - pz * vx > 0 ? 1 : -1;
          }
        }
      }
      if (alarmed >= 2 && since > CALM_FOR) {
        const passed = (alarm / alarmed) * PASSED_ON;
        if (passed > FAINTEST) {
          since = 0;
          mood[mind + 2] = passed;
          mood[mind + 3] = side >= 0 ? 1 : -1;
        }
      }
      mood[mind + 1] = since;

      // Only what lies across its way turns a bird; how fast that turn would be is the wish over its speed.
      const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
      const fx = vx / speed;
      const fy = vy / speed;
      const fz = vz / speed;
      const along = ax * fx + ay * fy + az * fz;
      const copied = 1 - Math.exp(-TURN_COPIED * STEP);
      const wished = 1 - Math.exp(-TURN_WISHED * STEP);
      let wx = spin[at]!;
      let wy = spin[at + 1]!;
      let wz = spin[at + 2]!;
      wx += (tx / MINDED - wx) * copied + ((fy * az - fz * ay) / speed - wx) * wished;
      wy += (ty / MINDED - wy) * copied + ((fz * ax - fx * az) / speed - wy) * wished;
      wz += (tz / MINDED - wz) * copied + ((fx * ay - fy * ax) / speed - wz) * wished;
      const turning = Math.sqrt(wx * wx + wy * wy + wz * wz);
      const most = SHARPEST_TURN * (1 + 1.6 * haste);
      const held = turning > most ? most / turning : 1;
      turned[at] = wx * held;
      turned[at + 1] = wy * held;
      turned[at + 2] = wz * held;

      const kept = speed + (Math.max(-6, Math.min(12, along * 0.35)) + (SPEED + own * 1.6 + haste * 14 - speed) * 1.6) * STEP;
      let nx = vx + (turned[at + 1]! * vz - turned[at + 2]! * vy) * STEP;
      let ny = vy + (turned[at + 2]! * vx - turned[at]! * vz) * STEP;
      let nz = vz + (turned[at]! * vy - turned[at + 1]! * vx) * STEP;
      // They seldom fly steeply.
      ny *= 1 - 0.9 * STEP;
      const size = Math.max(6, Math.min(26, kept)) / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= size;
      ny *= size;
      nz *= size;
      spareB[at] = nx;
      spareB[at + 1] = ny;
      spareB[at + 2] = nz;

      // A bird turns by leaning, so that its wings hold it against both its weight and the turn.
      const lean = Math.atan((turned[at + 1]! * speed) / GRAVITY);
      const roll = since < ROLL_LASTS ? mood[mind + 2]! * mood[mind + 3]! * 1.5 * Math.sin((Math.PI * since) / ROLL_LASTS) : 0;
      mood[mind] = mood[mind]! + (lean + roll - mood[mind]!) * (1 - Math.exp(-STEP / ROLL_SECONDS));

      const out = i * DRAWN;
      drawn[out] = x;
      drawn[out + 1] = y;
      drawn[out + 2] = z;
      drawn[out + 3] = x + nx * STEP;
      drawn[out + 4] = y + ny * STEP;
      drawn[out + 5] = z + nz * STEP;
      drawn[out + 6] = nx;
      drawn[out + 7] = ny;
      drawn[out + 8] = nz;
      drawn[out + 9] = mood[mind]!;
      drawn[out + 10] = own;
    }
    spin.set(turned);
    way.set(spareB);
    for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) place[i * 3 + k] = drawn[i * DRAWN + 3 + k]!;
  }

  // Any seven will do to start from, and in order the next seven are already close.
  sort();
  for (let i = 0; i < count; i++) for (let slot = 0; slot < MINDED; slot++) minded[i * MINDED + slot] = (i + slot + 1) % count;
  look();
  fly();
  return {
    count,
    drawn,
    /** Goes up by one each time `drawn` changes. */
    flown: 0,
    /** How far on from where they were to where they are the birds should be shown, from 0 to 1. */
    get share() {
      return Math.min(1, ahead / STEP);
    },
    get falcon(): Readonly<Falcon> | null {
      return falcon;
    },
    /** How much of its full size the falcon is shown at, from 0 to 1, where it has got to. */
    get falconShown() {
      if (!falcon) return 0;
      const [x, y, z] = [0, 1, 2].map(axis => Math.abs(falcon!.drawn[axis]! + (falcon!.drawn[axis + 3]! - falcon!.drawn[axis]!) * this.share)) as [number, number, number];
      const t = Math.min(1, Math.max(0, (half + BEYOND - Math.max(x, y, z)) / GROWN_BY));
      return t * (2 - t);
    },
    /** How many birds an alarm has reached in the last moment. */
    get alarmed() {
      let sum = 0;
      for (let i = 0; i < count; i++) if (mood[i * 5 + 1]! < ROLL_LASTS) sum++;
      return sum;
    },
    get center(): readonly [number, number, number] {
      const sum: [number, number, number] = [0, 0, 0];
      const birds = sample ? sample.length / 16 : count;
      for (let i = 0; i < birds; i++) for (let k = 0; k < 3; k++) sum[k]! += (sample ? sample[i * 16 + k]! : place[i * 3 + k]!) / birds;
      return sum;
    },
    neighboursOf: (bird: number) => Array.from(minded.subarray(bird * MINDED, (bird + 1) * MINDED)),
    sight(data: Float32Array | null) { sample = data?.slice() ?? null; },
    advance(step: number, compute?: (data: Float32Array<ArrayBuffer>) => void) {
      ahead += step;
      if (!compute && !looked && ahead >= STEP / 2) {
        look();
        looked = true;
      }
      while (ahead >= STEP) {
        if (!compute && !looked) look();
        fly(compute);
        looked = false;
        this.flown++;
        ahead -= STEP;
      }
    },
    /** Sends a falcon down through the birds nearest a place, from outside the box, on the side that `from` points to or the one across from it, whichever is nearer. */
    stoop(x: number, y: number, z: number, from: readonly [number, number]) {
      const birds = sample ? sample.length / 16 : count;
      const coord = (i: number, k: number) => sample ? sample[i * 16 + k]! : place[i * 3 + k]!;
      let nearest = 0;
      let least = Infinity;
      for (let i = 0; i < birds; i++) {
        const far = (coord(i, 0) - x) ** 2 + (coord(i, 1) - y) ** 2 + (coord(i, 2) - z) ** 2;
        if (far < least) [least, nearest] = [far, i];
      }
      // Well inside the flock, not its edge.
      const { center } = this;
      const aim = [0, 1, 2].map(axis => coord(nearest, axis) * 0.6 + center[axis]! * 0.4) as [number, number, number];
      if (falcon) {
        // The one already here wheels round for it.
        falcon.aim = aim;
        falcon.closing = false;
        falcon.age = 0;
        return;
      }
      const side = aim[0] * from[0] + aim[2] * from[1] < 0 ? -1 : 1;
      const back = [from[0] * side, 1, from[1] * side].map(part => part / Math.SQRT2);
      const run = Math.min(...back.map((part, axis) => (half + BEYOND - aim[axis]! * Math.sign(part)) / Math.max(1e-3, Math.abs(part))));
      const [px, py, pz] = back.map((part, axis) => aim[axis]! + part * run) as [number, number, number];
      const [vx, vy, vz] = back.map(part => -part * (FALCON_SPEED + STOOPING)) as [number, number, number];
      falcon = { x: px, y: py, z: pz, vx, vy, vz, aim, closing: true, age: 0, roll: 0, drawn: Float32Array.of(px, py, pz, px, py, pz, vx, vy, vz, 0, FALCON_OWN) };
    },
  };
}
