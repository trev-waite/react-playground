import { boxOf } from "@/live/shaders/MeasuredBoxes/outline";
import type { Painter, Scene } from "@/live/shaders/MeasuredBoxes/startBox";
import { sightThrough, type Place, type Vector, type View } from "@/live/shaders/MeasuredBoxes/view";
import type { Broken, Job, Made } from "./bergWorker";
import type { Debris } from "./debris";
import { float, frost, HALF, nudge, toBox, toShape, wayToBox, wayToShape, type Body } from "./floating";
import type { Mesh } from "./mesh";
import { buildRenderer, type DrawnIce } from "./renderer";
import { STEP, type Sea } from "./sea";
import { SEA, SLOTS } from "./shaders";
import { distanceAt, REACH, slopeAt, type Shape } from "./shape";

/** Bergs known to float with a good peak, and which way round each breaks by itself so that it rolls and still has one. */
const BERGS = [[37, 3.142], [26, 1.885], [9, 3.142], [35, 5.027], [36, 2.513], [16, 5.655]] as const;
/** The way round that side then faces: down the current, and to the right as the box opens. */
const FACING = -0.28;
/** Each break takes this share of what is left, more or less. */
const BREAK = 0.13;
/** Once the berg is this much of what it was, it drifts off and the next one comes in. */
const SPENT = 0.44;
/** Seconds after its last break before a spent berg sets off, and before pieces do. */
const LINGER = 9;
/** The way the current runs, how fast, and how far out ice comes in from and is let go. */
const CURRENT = [0.94, -0.34] as const;
const RUN = 0.62;
const OFFSHORE = 9.6;
/** With this many pieces about, the oldest melts, so there is always room for the next. */
const CROWD = 4;
const MELT = 0.7;
/** From a break to the berg lying nearly still, with the piece not yet gone. */
const SETTLED_AFTER = 9;

type Ice = DrawnIce & {
  /** Which berg it came from. */
  berg: number;
  age: number;
  whole: number;
  leaving: boolean;
  /** Where it breaks if left to itself, in its shape's space, until it first does. */
  fault: Vector | null;
};

export function iceberg(): Scene {
  const box = boxOf(HALF, HALF * 5.2);
  /** The water, which lives on the GPU for as long as there is one. */
  let sea: Sea | null = null;
  let debris: Debris | null = null;
  /** The berg, or the one arriving, is first; then its pieces. */
  const bodies: (Ice | null)[] = Array.from({ length: SLOTS }, () => null);
  let grown = 0;
  let waiting: Ice | null = null;
  let seconds = 0;
  let owed = 0;
  let breaks = 0;

  let worker: Worker | null = null;
  let jobs = 0;
  /** What to do with each thing asked of the worker, once it is made. */
  const asked = new Map<number, (made: Made) => void>();
  let growing = false;
  let failed = false;
  /** A break is being worked out, and these are the taps that came meanwhile. */
  let breaking = false;
  const queue: (() => void)[] = [];

  type Task = Job extends infer One ? (One extends Job ? Omit<One, "id"> : never) : never;
  function ask(task: Task, then: (made: Made) => void) {
    const id = jobs++;
    asked.set(id, then);
    worker?.postMessage({ ...task, id });
  }

  function employ() {
    worker = new Worker(new URL("./bergWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Made>) => {
      const then = asked.get(data.id);
      asked.delete(data.id);
      then?.(data);
    };
    worker.onerror = event => {
      event.preventDefault();
      failed = true;
      growing = breaking = false;
      asked.clear();
      queue.length = 0;
    };
  }

  /** The bergs' shapes go with the worker that broke them. */
  function dismiss() {
    worker?.terminate();
    worker = null;
    asked.clear();
    queue.length = 0;
    bodies.fill(null);
    waiting = null;
    growing = breaking = failed = false;
  }

  /** Has the berg to come grown, long before it is wanted. */
  function prepare() {
    if (waiting || growing) return;
    growing = true;
    const berg = grown++;
    const [seed, side] = BERGS[berg % BERGS.length]!;
    ask({ berg, seed, side, facing: FACING }, ({ grown }) => {
      growing = false;
      if (!grown) return;
      const { body, mesh, fault } = grown;
      waiting = { ...body, berg, mesh, fault, age: 0, whole: body.shape.volume, leaving: false, melted: 0 };
    });
  }

  /** Gives a berg that has not much left a push out to sea, and brings in the next behind it. */
  function relieve() {
    const berg = bodies[0];
    if (!berg || breaking || !waiting || berg.shape.volume > berg.whole * SPENT || berg.age < LINGER) return;
    const free = bodies.findIndex((body, slot) => slot > 0 && !body);
    if (free < 0) return;
    berg.leaving = true;
    bodies[free] = berg;
    waiting.place[0] = -CURRENT[0] * OFFSHORE;
    waiting.place[2] = -CURRENT[1] * OFFSHORE;
    bodies[0] = waiting;
    waiting = null;
  }

  function carry(body: Ice, slot: number) {
    body.age += STEP;
    float(body, STEP, (x, z, vx, vy, vz) => {
      sea?.stir(x, z, vx, vy, vz, STEP / 6);
      debris?.splash(x, z, (x - body.place[0]) / body.shape.radius, (z - body.place[2]) / body.shape.radius, Math.hypot(vx, vy, vz));
    });
    if (slot === 0) {
      // The berg keeps to the middle, as if the box had been set around it.
      for (const [axis, way] of [[0, CURRENT[0]], [2, CURRENT[1]]] as const) {
        const off = -body.place[axis];
        const wanted = Math.abs(off) > 1.4 ? Math.sign(off) * RUN * 1.5 * Math.abs(way) : off * 0.5;
        body.speed[axis] += (wanted - body.speed[axis]) * 1.1 * STEP;
      }
    } else if (body.age > LINGER * 0.5 || body.leaving) {
      const hurry = Math.min(1, (body.age - (body.leaving ? 0 : LINGER * 0.5)) / 6);
      body.speed[0] += (CURRENT[0] * RUN * (body.leaving ? 1.5 : 1) - body.speed[0]) * 0.7 * hurry * STEP;
      body.speed[2] += (CURRENT[1] * RUN * (body.leaving ? 1.5 : 1) - body.speed[2]) * 0.7 * hurry * STEP;
    }
    body.spin[1] += (0.012 - body.spin[1]) * 0.3 * STEP;
    if (body.age > 14) frost(body, 0.035 * STEP);
  }

  function step() {
    seconds += STEP;
    bodies.forEach((body, slot) => body && carry(body, slot));
    for (let i = 1; i < SLOTS; i++) {
      const small = bodies[i];
      if (!small) continue;
      if (bodies[0]) nudge(small, bodies[0], STEP);
      const out = small.place[0] * CURRENT[0] + small.place[2] * CURRENT[1] - small.shape.radius;
      if (out > HALF * 1.3 || small.melted > small.shape.radius) bodies[i] = null;
    }
    const pieces = bodies.slice(1).filter(body => body !== null);
    if (pieces.length >= CROWD) pieces.reduce((oldest, piece) => (piece.age > oldest.age ? piece : oldest)).melted += MELT * STEP;
    relieve();
    sea?.step(pass => debris?.move(pass, seconds));
  }

  /** Where a line of sight first meets the berg, as its shape has it. */
  function meet(berg: Body, view: View, at: Place): Vector | null {
    const sight = sightThrough(view, at);
    const size = Math.hypot(...sight);
    let far = box.distance - HALF * 2;
    while (far < box.distance + HALF * 2) {
      const point = [0, 1, 2].map(axis => view.toward[axis]! * box.distance + (sight[axis]! / size) * far) as [number, number, number];
      const found = toShape(berg, [point[0], point[1] - SEA, point[2]]);
      const near = distanceAt(berg.shape, ...found);
      const inside = Math.max(...found.map(Math.abs)) < REACH;
      if (inside && near < 0.03) return found;
      far += inside ? Math.max(0.03, near * 0.8) : 0.2;
    }
    return null;
  }

  function crack(berg: Ice, view: View, at: Place | null, itself: boolean) {
    const { center } = berg.shape;
    const found = at && meet(berg, view, at);
    // Toward where it was struck, or else a shoulder that shows, high on one side.
    const side = Math.random() < 0.5 ? -1 : 1;
    const aim = itself && berg.fault ? berg.fault : found
      ? ([found[0] - center[0], found[1] - center[1], found[2] - center[2]] as const)
      : wayToShape(berg, [view.right[0] * side + view.toward[0] * 0.5, 0.75 + Math.random() * 0.4, view.right[2] * side + view.toward[2] * 0.5]);
    const out = found ? slopeAt(berg.shape, ...found) : aim;
    const size = Math.hypot(...aim) || 1;
    const mixed = aim.map((part, axis) => part / size + out[axis]! * 0.35) as [number, number, number];
    const length = Math.hypot(...mixed) || 1;
    const way: Vector = [mixed[0] / length, mixed[1] / length, mixed[2] / length];
    breaking = true;
    ask({ berg: berg.berg, way, share: BREAK * (0.85 + Math.random() * 0.4), cut: 100 + breaks++ }, ({ broken }) => {
      breaking = false;
      if (broken) part(berg, way, broken);
      queue.shift()?.();
    });
  }

  /** Puts the two parts of a berg in its place, moving apart, with what crumbled off between them. */
  function part(berg: Ice, way: Vector, { piece, rest, rim }: Broken) {
    const free = bodies.findIndex((body, slot) => slot > 0 && !body);
    if (free < 0) return;
    const { center } = berg.shape;
    const along = wayToBox(berg, way);
    debris?.crumble(rim, point => toBox(berg, point), way => wayToBox(berg, way), berg.speed);

    const broken = (shape: Shape, mesh: Mesh, push: number): Ice => {
      const moved = wayToBox(berg, [shape.center[0] - center[0], shape.center[1] - center[1], shape.center[2] - center[2]]);
      return {
        ...berg,
        shape,
        mesh,
        place: [berg.place[0] + moved[0], berg.place[1] + moved[1], berg.place[2] + moved[2]],
        speed: [berg.speed[0] + along[0] * push, berg.speed[1] + Math.max(0, along[1]) * push * 0.4, berg.speed[2] + along[2] * push],
        spin: [...berg.spin],
        snow: [...berg.snow],
        age: 0,
        fault: null,
      };
    };
    bodies[free] = broken(piece.shape, piece.mesh, 0.95);
    bodies[0] = broken(rest.shape, rest.mesh, -0.12);
  }

  function start(view: View, at: Place | null, itself: boolean) {
    if (breaking) queue.push(() => start(view, at, itself));
    else if (bodies[0]) crack(bodies[0], view, at, itself);
  }

  return {
    box,
    opening: { yaw: 0.62, pitch: 0.2, tallPitch: 0.26 },
    pitches: [0.075, 1.2],
    unasked: { first: 2.2, every: 26 },

    * build(session) {
      employ();
      prepare();
      let handed = false;
      const painting = buildRenderer(session, box, {
        bodies,
        seconds: () => seconds,
        connect: (water, bits) => {
          sea = water;
          debris = bits;
        },
      });
      let painter: Painter | null = null;
      try {
        painter = yield* painting;
        while (painter && !waiting && !failed) yield;
        if (!painter || !waiting) return null;
        bodies[0] = waiting;
        waiting = null;
        handed = true;
        const { draw, dispose } = painter;
        return {
          draw,
          dispose() {
            dispose();
            dismiss();
          },
        };
      } finally {
        if (!handed) {
          painter?.dispose();
          dismiss();
        }
      }
    },

    advance(time) {
      prepare();
      owed += time;
      while (owed >= STEP) {
        step();
        owed -= STEP;
      }
    },

    pending: () => breaking,

    tap(view, at) {
      const room = bodies.filter(body => !body).length - queue.length - (breaking ? 1 : 0);
      if (room <= 0) return { said: "The sea is full of ice. A piece has to melt or drift off before the next can break.", stillAfter: SETTLED_AFTER };
      start(view, at, false);
      return { said: "A piece breaks off, and the iceberg rolls to find its new balance.", stillAfter: SETTLED_AFTER };
    },

    show: view => start(view, null, true),
  };
}
