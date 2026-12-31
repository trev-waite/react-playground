import { dot, type Vector } from "@/live/shaders/MeasuredBoxes/view";

/** Lengths are in centimetres. Time runs at half speed: a drop this small really shivers too fast to follow. */
const SLOWED = 0.5;
const STEP = 1 / 240;

/** Half of the box's side. */
export const HALF = 2.5;
/** All the liquid, gathered into one round drop. */
const RADIUS = 0.95;
const round = (radius: number) => (4 / 3) * Math.PI * radius ** 3;
const LIQUID = round(RADIUS);
export const BALL = 0.3;
/** The magnet comes from this far outside the box's sides, and grows from nothing over the way in from there; out again, it shrinks to nothing. */
const BEYOND = 1.2;
const GROWN_BY = 1.5;
/** How fast it glides in, how much faster the liquid draws it once near, and how fast it goes out. */
const COMES = 8;
const DRAWN_IN = 4;
const GOES = 9;
/** How hard it is sent off, and how hard and how thickly it is held to its goal. */
const SENT = 34;
const HOLDS = 90;
const STEADIES = 17;
export const SPIKES = 60;
export const DROPS = 11;

/** A spike's flank falls away as `exp(-(sqrt(angle² + TIP²) - TIP) / FLANK)`: steep, hollow, and round at the very tip. */
export const FLANK = 0.121;
export const TIP = 0.025;
/** The same for the liquid that reaches out toward a magnet not yet inside it. */
export const REACH = { flank: 0.24, tip: 0.3 } as const;
/** The tallest a spike stands where the magnet pulls as hard as it does from the middle. */
const TALL = 0.58;

/** Spikes leap up past a pull of `RISE` and, once standing, fall only below `RISE - HOLD² / 4`, as in a real ferrofluid. */
const RISE = 0.62;
const HOLD = 0.55;
const QUICK = 26;
const SEED = 0.02;

/** Surface tension over density, in cm³/s², and how thick the liquid is, in cm²/s: they set how it wobbles and for how long. */
const TENSION = 25 / 1.2;
const THICKNESS = 0.05;

type Point = [x: number, y: number, z: number];
type Bead = { place: Point; speed: Point; radius: number };
type Spike = { way: Point; stand: number; pull: number; height: number };

const length = (a: Vector) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vector): Point => {
  const size = length(a) || 1;
  return [a[0] / size, a[1] / size, a[2] / size];
};
const minus = (a: Vector, b: Vector): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const push = (a: Point, way: Vector, by: number) => {
  a[0] += way[0] * by;
  a[1] += way[1] * by;
  a[2] += way[2] * by;
};
const ease = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

const flank = (cosine: number, wide: number, tip: number) => Math.exp((tip - Math.sqrt(Math.max(0, 2 - 2 * cosine) + tip * tip)) / wide);
/** A drop's two slowest wobbles, each a polynomial in the way out from its middle: xx yy zz xy xz yz, then xxx yyy zzz xxy xxz yyx yyz zzx zzy xyz. */
const squares = ([x, y, z]: Vector) => [x * x, y * y, z * z, x * y, x * z, y * z];
const cubes = ([x, y, z]: Vector) => [x * x * x, y * y * y, z * z * z, x * x * y, x * x * z, y * y * x, y * y * z, z * z * x, z * z * y, x * y * z];

function wobble(size: number, order: 2 | 3) {
  const at = new Float32Array(size);
  const speed = new Float32Array(size);
  const quickness = order * (order - 1) * (order + 2) * TENSION;
  const fading = (order - 1) * (2 * order + 1) * THICKNESS;
  return {
    at,
    speed,
    step(radius: number, held: number, time: number) {
      const stiff = (quickness / radius ** 3) * (1 + held);
      const drag = (2 * fading * (1 + held * 5)) / radius ** 2;
      for (let i = 0; i < size; i++) {
        speed[i]! += (-stiff * at[i]! - drag * speed[i]!) * time;
        at[i]! += speed[i]! * time;
      }
    },
  };
}

/** Ways out from the middle, about as evenly spread as so many can be. */
function evenly(count: number): Point[] {
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * i + 1) / count;
    const turn = i * Math.PI * (3 - Math.sqrt(5));
    const flat = Math.sqrt(1 - y * y);
    return [Math.cos(turn) * flat, Math.sin(turn) * flat, y];
  });
}

/** Where the surface is looked at to add up what is inside it. */
const LOOKS = evenly(480).map(way => ({ way, two: squares(way), three: cubes(way) }));
/** Further round from a spike than this, its flank has fallen away. */
const ASIDE = 0.6;
/** A spike's flank by the straight distance from its tip, as it is looked up thousands of times a frame. */
const FINENESS = 1024;
const flanks = Float32Array.from({ length: Math.ceil(Math.sqrt(2 - 2 * ASIDE) * FINENESS) + 2 }, (_, i) => flank(1 - (i / FINENESS) ** 2 / 2, FLANK, TIP));

export type Blob = ReturnType<typeof createBlob>;

/** A drop of ferrofluid adrift with no weight, and a round magnet that can be sent into it. */
export function createBlob(random: () => number = Math.random) {
  const place: Point = [-0.2, 0.05, 0.15];
  const speed: Point = [0.1, 0.04, -0.06];
  const spin: Vector = [0.1, 0.22, 0.05];
  const spikes: Spike[] = evenly(SPIKES).map(way => ({ way, stand: SEED, pull: 0, height: 0 }));
  const egg = wobble(6, 2);
  const pear = wobble(10, 3);
  /** Where the liquid reaches out, how far, and how far it is on its way to. */
  const reach = { way: [0, 1, 0] as Point, height: 0 };
  const drops: Bead[] = [
    { place: [1.45, 0.95, -0.5], speed: [-0.05, -0.03, 0.04], radius: 0.17 },
    { place: [-1.5, -0.95, 0.7], speed: [0.04, 0.05, 0.02], radius: 0.12 },
    { place: [0.9, -1.35, 0.9], speed: [0.02, 0.05, -0.05], radius: 0.085 },
    { place: [-1.2, 1.35, -0.6], speed: [0.05, -0.03, 0.03], radius: 0.065 },
  ];
  const magnet = { place: [HALF + BEYOND, 0, 0] as Point, speed: [0, 0, 0] as Point, goal: [0, 0, 0] as Point, state: "away" as "away" | "coming" | "held" | "leaving" };
  let leavingBy: Vector = [1, 0, 0];
  /** How many drops it has shed this time, and the sizes of all it may. */
  let shed = 0;
  const sheds = [0.19, 0.13, 0.1, 0.07, 0.055];
  /** How big a round drop it would make, and the round part of its surface as it is, under whatever stands on it. */
  let size = RADIUS;
  let body = RADIUS;
  let seconds = 0;
  let owed = 0;

  /** How far the surface is from the middle along a way out of it. */
  function surfaceAt(way: Vector, two = squares(way), three = cubes(way)): number {
    let out = body;
    for (const spike of spikes) {
      if (spike.stand <= SEED) continue;
      const cosine = dot(way, spike.way);
      if (cosine <= ASIDE) continue;
      const at = Math.sqrt(Math.max(0, 2 - 2 * cosine)) * FINENESS;
      const low = Math.floor(at);
      out += spike.height * (flanks[low]! + (flanks[low + 1]! - flanks[low]!) * (at - low));
    }
    out += reach.height * flank(dot(way, reach.way), REACH.flank, REACH.tip);
    for (let i = 0; i < two.length; i++) out += egg.at[i]! * two[i]!;
    for (let i = 0; i < three.length; i++) out += pear.at[i]! * three[i]!;
    return out;
  }

  /** Sets the drop ringing along a way: longer that way and thinner about it, then the other way round. */
  function strike(way: Vector, hard: number) {
    squares(way).forEach((part, i) => (egg.speed[i]! += hard * (i < 3 ? 1.5 * part - 0.5 : 3 * part)));
    const [x, y, z] = way;
    // The third Legendre polynomial of the angle from `way`, multiplied out.
    const lean = [x, y, z, y, z, x, z, x, y, 0];
    const several = [1, 1, 1, 3, 3, 3, 3, 3, 3, 6];
    cubes(way).forEach((part, i) => (pear.speed[i]! += hard * 1.2 * (2.5 * several[i]! * part - 1.5 * lean[i]!)));
  }

  /** Fits the drop's size so that it, what stands on it, and the drops about it are always as much liquid. */
  function measure() {
    let [volume, skin] = [0, 0];
    for (const { way, two, three } of LOOKS) {
      const out = surfaceAt(way, two, three);
      volume += out ** 3 / 3;
      skin += out * out;
    }
    const inside = magnet.state === "away" ? 0 : ease(size + BALL, size - BALL, length(minus(magnet.place, place)));
    const wanted = LIQUID - drops.reduce((sum, drop) => sum + round(drop.radius), 0) + inside * round(BALL);
    size = Math.cbrt((wanted * 3) / (4 * Math.PI));
    body += (wanted - (volume * 4 * Math.PI) / LOOKS.length) / ((skin * 4 * Math.PI) / LOOKS.length);
  }

  /** How hard the magnet pulls on the surface out along a way, where one is a surface as far off as the round drop's is from its middle. */
  function pullAt(way: Vector) {
    if (magnet.state === "away") return 0;
    const off = Math.hypot(place[0] + way[0] * size - magnet.place[0], place[1] + way[1] * size - magnet.place[1], place[2] + way[2] * size - magnet.place[2]);
    return (RADIUS / Math.max(0.42, off)) ** 3;
  }

  /** Spikes push each other apart, as like poles do, and crowd toward the magnet. */
  function arrange(time: number) {
    const moves = spikes.map(() => [0, 0, 0] as Point);
    for (let i = 0; i < SPIKES; i++) {
      const a = spikes[i]!.way;
      for (let j = i + 1; j < SPIKES; j++) {
        const apart = minus(a, spikes[j]!.way);
        const near = dot(apart, apart);
        if (near > 0.9) continue;
        const hard = 0.0016 / (near * near + 1e-4);
        push(moves[i]!, apart, hard);
        push(moves[j]!, apart, -hard);
      }
    }
    const toward = unit(minus(magnet.place, place));
    const off = Math.min(1, length(minus(magnet.place, place)) / size);
    spikes.forEach((spike, i) => {
      const { way } = spike;
      push(way, moves[i]!, time);
      if (magnet.state !== "away") push(way, toward, 0.35 * off * time);
      const [x, y, z] = way;
      push(way, [spin[1] * z - spin[2] * y, spin[2] * x - spin[0] * z, spin[0] * y - spin[1] * x], time);
      spike.way = unit(way);
    });
  }

  function stand(time: number) {
    for (const spike of spikes) {
      const pull = pullAt(spike.way);
      spike.pull += (pull - spike.pull) * Math.min(1, 30 * time);
      const a = spike.stand;
      // Surface tension resists a sharply curved tip most when the field recedes.
      const recoil = Math.max(0, spike.pull - pull) * a * a;
      const drive = Math.max(-0.45, Math.min(0.7, spike.pull - RISE - 0.18 * recoil));
      spike.stand = Math.max(SEED, a + QUICK * (drive * a + HOLD * a ** 3 - a ** 5) * time);
      spike.height = TALL * spike.stand * Math.sqrt(Math.min(1.7, spike.pull));
    }
  }

  function gather(drop: Bead, way: Vector) {
    strike(way, 14 * (drop.radius / RADIUS) ** 1.5);
    push(speed, minus(drop.speed, speed), (drop.radius / size) ** 3);
    drops.splice(drops.indexOf(drop), 1);
  }

  /** Nothing would hold liquid in the box but this: near a side it is slowed, and turned gently back. */
  function keepIn(at: Point, going: Point, radius: number, time: number) {
    for (const axis of [0, 1, 2] as const) {
      const side = Math.sign(at[axis]);
      const room = HALF - 0.1 - radius - Math.abs(at[axis]);
      if (room < 0.5) going[axis] -= (side * 0.25 * (0.5 - room) + Math.max(0, going[axis] * side) * side * 9) * time;
      if (room < 0) at[axis] += room * side;
    }
  }

  function carryDrops(time: number) {
    for (const drop of drops.slice()) {
      if (magnet.state !== "away" && magnet.state !== "leaving") {
        const toward = minus(magnet.place, drop.place);
        const far = Math.max(0.6, length(toward));
        push(drop.speed, toward, (5 / far ** 3.4) * time);
        push(drop.speed, drop.speed, -0.5 * time);
      }
      const quick = length(drop.speed);
      if (quick > 0.12) push(drop.speed, drop.speed, -0.9 * (1 - 0.12 / quick) * time);
      push(drop.place, drop.speed, time);
      keepIn(drop.place, drop.speed, drop.radius, time);
      const out = minus(drop.place, place);
      const way = unit(out);
      if (length(out) < surfaceAt(way) + drop.radius * 0.3) gather(drop, way);
    }
  }

  /** The magnet, on its way out, draws the liquid after it until that breaks into drops. */
  function shedDrops(far: number) {
    while (shed < sheds.length && drops.length < DROPS && far > size * (1.35 + shed * 0.2)) {
      const radius = sheds[shed]! * (0.85 + random() * 0.3);
      const aside: Vector = [random() - 0.5, random() - 0.5, random() - 0.5];
      const at: Point = [...place];
      push(at, leavingBy, surfaceAt(leavingBy) + radius * 1.6);
      push(at, aside, 0.12);
      const away: Point = [...speed];
      push(away, leavingBy, 0.7 + shed * 0.45);
      push(away, aside, 4.5);
      drops.push({ place: at, speed: away, radius });
      shed++;
    }
  }

  function carryMagnet(time: number) {
    if (magnet.state === "away") {
      reach.height += -reach.height * Math.min(1, 16 * time);
      return;
    }
    const toward = minus(magnet.place, place);
    const far = length(toward);
    const way = unit(toward);
    if (magnet.state === "leaving") {
      push(magnet.speed, leavingBy, SENT * time);
      push(magnet.speed, magnet.speed, (-SENT / GOES) * time);
      shedDrops(far);
      if (Math.max(...magnet.place.map(Math.abs)) > HALF + BEYOND) magnet.state = "away";
    } else {
      const drift: Vector = [Math.sin(seconds * 0.9) * 0.12, Math.sin(seconds * 0.7 + 1) * 0.14, Math.sin(seconds * 0.8 + 2) * 0.12];
      const off = minus(magnet.goal, magnet.place);
      push(off, drift, 1);
      const most = magnet.state === "held" ? Infinity : STEADIES * (COMES + DRAWN_IN * ease(size * 2, size, far));
      push(magnet.speed, off, Math.min(HOLDS, most / length(off)) * time);
      push(magnet.speed, magnet.speed, -STEADIES * time);
      if (magnet.state === "coming" && far < size * 0.8) {
        magnet.state = "held";
        strike(way, -3.2);
      }
    }
    push(magnet.place, magnet.speed, time);

    // From outside, the pull grows as it nears; once inside, the liquid closes round it.
    const inside = ease(size * 1.25, size * 0.5, far);
    const firm = magnet.state === "leaving" ? 0 : inside * 150;
    const loose = (1 - inside) * (magnet.state === "leaving" ? 0.6 : 7) / Math.max(0.8, far) ** 3;
    push(speed, toward, (firm + loose) * time);
    push(speed, minus(speed, magnet.speed), -inside * (magnet.state === "leaving" ? 1.2 : 15) * time);
    const wanted = far > size * 0.6 ? Math.min(0.55, 0.42 * (size * 1.45 / far) ** 4) * ease(size * 0.6, size, far) : 0;
    reach.way = way;
    reach.height += (wanted - reach.height) * Math.min(1, 22 * time);
  }

  function step(time: number) {
    seconds += time;
    carryMagnet(time);
    const held = magnet.state === "held" ? 1 : 0;
    if (!held) {
      const to: Vector = [Math.sin(seconds * 0.31) * 0.5, Math.sin(seconds * 0.23 + 0.6) * 0.35, Math.sin(seconds * 0.19 + 2) * 0.45];
      for (const axis of [0, 1, 2] as const) speed[axis] += (0.8 * (to[axis] - place[axis]) - 1.3 * speed[axis]) * time;
    }
    push(place, speed, time);
    keepIn(place, speed, size, time);
    egg.step(size, held, time);
    pear.step(size, held, time);
    arrange(time);
    stand(time);
    carryDrops(time);
  }

  return {
    place: place as Vector,
    spikes: spikes as readonly { readonly way: Vector }[],
    heightAt: (spike: number) => spikes[spike]!.height,
    reach: reach as { readonly way: Vector; readonly height: number },
    egg: egg.at,
    pear: pear.at,
    drops: drops as readonly { readonly place: Vector; readonly radius: number }[],
    magnet: magnet as { readonly place: Vector; readonly state: string },
    /** How big the magnet is where it has got to, so that it turns back at any size without a jump. */
    get girth() {
      const t = Math.min(1, Math.max(0, (HALF + BEYOND - Math.max(...magnet.place.map(Math.abs))) / GROWN_BY));
      return BALL * t * (2 - t);
    },
    surfaceAt: (way: Vector) => surfaceAt(way),
    get size() {
      return size;
    },
    get body() {
      return body;
    },
    /** Whether the magnet is in the box, or on its way. */
    get drawn() {
      return magnet.state === "coming" || magnet.state === "held";
    },

    /** Sends the magnet to a place in the box, from outside it, the way given. One still on its way out turns back from where it is. */
    draw(goal: Vector, from: Vector) {
      this.lead(goal);
      const back = magnet.state === "leaving";
      magnet.state = "coming";
      if (back) return;
      const way = unit(from);
      const out = Math.min(...[0, 1, 2].map(axis => (HALF + BEYOND - goal[axis]! * Math.sign(way[axis]!)) / Math.max(1e-3, Math.abs(way[axis]!))));
      magnet.place = [goal[0] + way[0] * out, goal[1] + way[1] * out, goal[2] + way[2] * out];
      magnet.speed = [way[0] * -COMES, way[1] * -COMES, way[2] * -COMES];
    },

    lead(goal: Vector) {
      magnet.goal = [goal[0], goal[1], goal[2]];
    },

    /** Sends the magnet off the way given. */
    release(way: Vector) {
      if (magnet.state === "away") return;
      const held = magnet.state === "held";
      magnet.state = "leaving";
      leavingBy = unit(way);
      // It takes none of the liquid with it unless it was in it.
      shed = held ? 0 : sheds.length;
      if (!held) return;
      strike(leavingBy, 7);
      push(speed, leavingBy, 0.25);
    },

    get time() { return seconds; },
    revision: 0,
    advance(time: number) {
      this.revision++;
      owed += time * SLOWED;
      while (owed >= STEP) {
        step(STEP);
        owed -= STEP;
      }
      measure();
    },
  };
}
