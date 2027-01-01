import { pausableLoop, type GpuSession } from "@/gpu";
import { type Built, builder } from "./build";
import { type Case, type Laid, tileCase } from "./cases";
import { AGAIN, brief, nextSize, rungAt, work } from "./ladder";
import type { View } from "./camera";
import { atSpeed, finest, type Plan, TooFine } from "./grid";
import { average, type Loaded, type Sample, wild } from "./loads";
import type { Packed, Shown } from "./pack";
import { renderPipelines } from "./renderPipelines";
import { type Air, createRenderer, type Look, type Mark, type Reading, type Taps } from "./renderer";
import { bytes, createSolver, outOfMemory, type Solver, solverPipelines } from "./solver";

export type Report = {
  /** The `Live` key it was solved for. */
  key: string;
  phase: "meshing" | "running" | "error";
  message?: string;
  /** The GPU is gone, so this holds whatever is asked for next. */
  final?: boolean;
  /** The model and tunnel the numbers belong to, once they are laid out. */
  laid?: Laid;
  /** The tunnel of the grid being solved. */
  plan?: Plan;
  cells: number;
  /** Loads on this grid as they come, and the mean of them from every grid so far, this one last. */
  samples: Sample[];
  readings: Loaded[];
  /** The climb is over: no finer grid follows. */
  done: boolean;
  rate: number;
  /** How far through the climb it is, and the seconds left, once its pace is known. */
  share: number;
  left: number | null;
  /** Bytes on the GPU: the solver's, and with everything drawn. */
  memory: number;
  all: number;
  taps: Taps;
  // Turning rate that picks out this flow's main vortices.
  swirl: number;
  // Parts too thin for this grid.
  thin: number[];
  // Whether most of the model is that thin.
  sketchy: boolean;
};

export type Live = {
  case: Case;
  look: Look;
  view: View;
  /** Changes when the case has to be solved afresh, and `shape` only when it needs another grid too. */
  key: string;
  shape: string;
  /** Goes up when the air must start from rest, not from what the last run moved. */
  runs: number;
  pointer: { x: number; y: number } | null;
  /** In a grid of previews, where the air is scenery. */
  showing: boolean;
  /** Moves the section through the model and back. */
  sweeping: boolean;
  /** The climb stops short of the detail asked for when it would take too long. */
  brief: boolean;
};
type Events = {
  onReport: (report: Report) => void;
  onProbe: (reading: Reading | null) => void;
  /** The places to label, and then where each shows on the canvas, every frame. */
  onMarks: (marks: Mark[]) => void;
  onPlace: (places: { x: number; y: number }[]) => void;
  /** The section moved by itself. */
  onSweep: (tunnel: Plan) => void;
};

// Its air was solved ahead of time, as a solve would make the page around it stutter.
const tile: { case: Case; view: View; look: Partial<Look> } = {
  case: tileCase,
  view: { yaw: -0.26, pitch: 0.8, zoom: 2, pan: [0.05, 0] },
  look: { lens: "Pressure", streaks: true, few: true, region: "Whole", part: -1 },
};
// Model lengths of travel for the first air to have passed over the whole model.
const FILL = 0.4;
// Bytes two grids may hold between them as one takes over from the other.
const ROOM = 190e6,
  MOST = 440e6;
// Pixels drawn at most. Each takes 32 bytes before it reaches the screen.
const PIXELS = 3.2e6;
const GONE = "The GPU stopped responding. Reload the page to try again.";
const UNSTABLE = "The solve became unstable. Lower the air speed or change the detail.";

/** One grid being solved. A climb goes through several, each starting from the air of the last. */
type Run = {
  solver: Solver;
  plan: Plan;
  /** Its place in the climb, and which of the climb's sizes of cell it has. */
  rung: number;
  size: number;
  /** Lengths of travel before it began, and the stretch of its own its loads are averaged over. */
  before: number;
  from: number;
  until: number;
  samples: Sample[];
  /** Its loads are among the readings. */
  counted: boolean;
  /** Steps its running mean has seen, the next step to read loads at, and seconds spent on it. */
  averaged: number;
  nextLoad: number;
  seconds: number;
};

/** Air on screen: a run's own, or the tile's. */
type Drawn = { solver: Air & Pick<Solver, "memory" | "dispose">; plan: Shown["plan"] };

/** Solves and draws whatever `live` asks for, from when the canvas first comes on screen. */
export function startAirLab({ gpu, surface, canvas }: GpuSession, live: { current: Live }, sharpness: [number, number], { onReport, onProbe, onMarks, onPlace, onSweep }: Events) {
  const device = gpu.gpu;
  const timer = device.features.has("timestamp-query")
    ? {
        set: device.createQuerySet({ type: "timestamp", count: 3 }),
        out: device.createBuffer({ size: 24, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
        read: device.createBuffer({ size: 24, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
      }
    : undefined;
  let solverPipes: ReturnType<typeof solverPipelines> | undefined;
  let renderPipes: ReturnType<typeof renderPipelines> | undefined;
  let renderer: ReturnType<typeof createRenderer> | null = null;
  let laid: Laid | null = null;
  // The grid being solved and the one drawn. They differ while a new grid's mean is still forming.
  let run: Run | null = null,
    shown: Drawn | null = null,
    scene: Drawn | null = null;
  // The next grid, grown ahead of its turn, and the one the worker was last asked for and its size.
  // The climb goes no finer than size `top`, nor further than grid `last`.
  let waiting: { grid: Packed; plan: Plan; rung: number; size: number } | null = null,
    asked = -1,
    size = 0,
    top = 0,
    last = 0,
    done = false,
    swapping = false,
    making: Promise<void> = Promise.resolve();
  let readings: Loaded[] = [],
    history: Sample[] = [];
  let building = "",
    shape = "",
    model = "",
    speed = 0;
  // Whether the model on screen is the last one, waiting for the next to take its place, and whether the next is laid out yet.
  let leaving = false,
    unlaid = false;
  // Counts the cases asked for, so that what was begun for an earlier one is dropped.
  let turn = 0;
  let taps: Taps = [],
    swirl = 0,
    way = 1;
  // GPU milliseconds a frame may take, what a cell update costs and what everything else takes.
  // `brink` is the goal that last made frames late.
  let goal = 14,
    brink = 14,
    cost = 1 / 4e5,
    rest = 2,
    debt = 0,
    calm = 40,
    spentTotal = 0,
    // Seconds spent solving since the pace was last taken, and on this climb altogether.
    timed = 0,
    ran = 0,
    rate = 0,
    glow = 1,
    front = 1,
    beat = 0,
    nextRead = 0;
  let lost = false,
    ended = false;
  void device.lost.then(() => {
    lost = true;
    if (ended) return;
    turn++;
    worker.stop();
    clear();
    send("error", GONE);
  });
  const travelled = (r: Run) => r.solver.step / r.plan.through;
  const hasty = () => live.current.brief && !live.current.showing;
  const pace = (r: Run) => r.seconds / work(laid!.climb, r.rung, r.size);
  function ahead() {
    if (done) return 0;
    if (!run || !laid || leaving || run.seconds < 0.3) return null;
    if (hasty()) return brief(ran);
    let left = 0;
    for (let k = run.rung; k <= last; k++) left += work(laid.climb, k, Math.min(top, run.size + k - run.rung));
    return Math.max(0, (left * pace(run)) / Math.max(0.05, Math.min(1, travelled(run) / run.until)) - run.seconds);
  }
  function reading(): Loaded | null {
    if (!run || leaving) return null;
    const { samples, before, from, plan } = run;
    const since = (t: number) => samples.filter(s => s.t - before > t);
    let kept = since(from);
    if (!kept.length && !readings.length) {
      // Until the first grid's air has settled, the later half of what came once it had passed the model gives an early word.
      kept = since(from / 4);
      kept = kept.slice(kept.length >> 1);
    }
    return kept.length ? { cells: plan.length / finest(plan), loads: average(kept) } : null;
  }
  const send = (phase: Report["phase"], message?: string) => {
    // A case not solved yet has none of the last one's numbers.
    const own = leaving ? null : run;
    const now = own?.counted ? null : reading();
    const left = ahead();
    onReport({
      key: building,
      phase,
      message,
      final: lost,
      laid: unlaid ? undefined : (laid ?? undefined),
      plan: own?.plan,
      cells: own?.solver.grid.solved ?? 0,
      samples: history,
      readings: now ? [...readings, now] : readings,
      done,
      rate,
      share: done ? 1 : left === null ? 0 : ran / (ran + left || 1),
      left,
      memory: own?.solver.memory ?? 0,
      all: (run?.solver.memory ?? 0) + (shown && shown !== run ? shown.solver.memory : 0) + (renderer?.memory() ?? 0),
      taps,
      swirl,
      thin: own?.solver.grid.thin ?? [],
      sketchy: own?.solver.grid.sketchy ?? false,
    });
  };
  /** Runs `make`, and refuses what the GPU had no memory for. */
  async function fits(make: () => void) {
    device.pushErrorScope("out-of-memory");
    let full: Promise<GPUError | null> | undefined;
    try {
      make();
    } finally {
      full = device.popErrorScope();
    }
    if (await full) throw outOfMemory();
  }
  let marks: Mark[] = [],
    marked = "";
  function mark(next: Mark[]) {
    if (marks.length || next.length) onMarks((marks = next));
  }
  function stopSolving() {
    if (run !== shown) run?.solver.dispose();
    shown?.solver.dispose();
    run = shown = scene = null;
  }
  function clear() {
    stopSolving();
    renderer?.dispose();
    renderer = laid = null;
    model = shape = "";
    forget();
    leaving = unlaid = false;
  }
  function forget() {
    readings = [];
    history = [];
    taps = [];
    swirl = 0;
    done = false;
    ran = 0;
  }
  function fail(message: string) {
    turn++;
    clear();
    send("error", message);
  }
  const give = (mine: number) => (e: unknown) => {
    if (mine !== turn) return;
    swapping = false;
    if (e instanceof TooFine && leaving && (run || (scene && building !== "tile"))) retry(live.current.showing ? tile.case : live.current.case);
    else if (e instanceof TooFine && run) settle();
    else fail(e instanceof Error ? e.message : String(e));
  };
  /** Lays a case out again with the last one's grids off the GPU, which had no room for both. */
  function retry(c: Case) {
    const form = shape;
    clear();
    shape = form;
    lay(c);
  }
  function ask(rung: number, wanted: number) {
    if (rung > last || asked === rung) return;
    waiting = null;
    worker.ask({ rung: (asked = rung), size: (size = Math.min(top, wanted)) });
  }
  /** Goes no finer than the grid it is on, and ends there if that leaves no room for another beside it. */
  function settle() {
    if (top === run!.size) return void (last = run!.rung);
    top = run!.size;
    if (last < Infinity) last = run!.rung + AGAIN;
    asked = -1;
    ask(run!.rung + 1, top);
  }
  const worker = builder((built: Built) => {
    const mine = turn;
    if ("laid" in built) void show(built, mine).catch(give(mine));
    else if ("grid" in built) {
      // A new speed will want a second of whichever grid it finds.
      const grown = bytes(built.grid);
      if (run && !leaving && grown + Math.max(grown, run.solver.memory) > (live.current.brief ? ROOM : MOST)) return settle();
      waiting = built;
      if (!run || leaving) void next(mine).catch(give(mine));
    } else if ("error" in built) give(mine)(built.tooFine ? new TooFine(built.error) : Error(built.error));
  });
  const nameOf = (c: Case) => (c.model === "Your model" ? "file " + c.name : c.model);
  function start(key: string, form: string, c: Case) {
    if (lost) return;
    const mine = ++turn;
    if (building === "tile" || key === "tile") sharpness[1] = 2;
    building = key;
    sharpen();
    speed = c.speed / 3.6;
    onProbe(null);
    mark([]);
    if (key !== "tile") solverPipes ??= solverPipelines(device);
    renderPipes ??= renderPipelines(device, surface.format);
    if (form === shape && laid && run && !leaving) {
      // Only the air's speed is new, so the grid it is on will do, and the next few at this detail.
      forget();
      run.samples = [];
      run.counted = true;
      laid = { ...laid, plan: atSpeed(laid.plan, speed) };
      asked = -1;
      // The next grids go on from its place in the climb, so that none sits where this one does.
      last = hasty() ? Infinity : run.rung + top - run.size + AGAIN;
      void takeOver({ grid: run.solver.grid, plan: run.plan, rung: run.rung, size: run.size }, mine).catch(e => {
        if (mine !== turn || !(e instanceof TooFine)) return give(mine)(e);
        swapping = false;
        retry(c);
      });
      return send("running");
    }
    shape = form;
    lay(c);
  }
  function lay(c: Case) {
    leaving = unlaid = true;
    asked = -1;
    waiting = null;
    forget();
    worker.ask({ lay: c, air: building === "tile" });
    send("meshing");
  }
  /** Puts a new model on screen. If it is the old one changed, the air already round it carries over. */
  async function show({ laid: next, air }: { laid: Laid; air?: Shown }, mine: number) {
    const pipes = await renderPipes!;
    if (mine !== turn) return;
    const name = `${live.current.runs} ${nameOf(air ? tile.case : live.current.case)}`;
    if (air || name !== model) stopSolving();
    model = name;
    renderer?.dispose();
    renderer = null;
    forget();
    laid = { ...next, plan: atSpeed(next.plan, speed) };
    unlaid = false;
    top = laid.climb.cells.length - 1;
    last = hasty() ? Infinity : top + AGAIN;
    await fits(() => {
      if (air) shown = scene = draw(air);
      renderer = createRenderer(device, surface.context, surface.format, pipes, laid!);
      if (shown) renderer.attach(shown.solver, shown.plan);
    });
    if (mine !== turn) return;
    if (air) {
      leaving = false;
      done = true;
      return send("running");
    }
    ask(0, 0);
    send("meshing");
  }
  function draw({ grid, mean, plan }: Shown): Drawn {
    const held = device.createBuffer({ size: mean.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(held, 0, mean as Uint32Array<ArrayBuffer>);
    return { solver: { grid, mean: held, memory: held.size, dispose: () => held.destroy() }, plan };
  }
  /** Goes on to the grid grown for the next turn. */
  async function next(mine: number) {
    const grown = waiting!;
    waiting = null;
    await takeOver(grown, mine);
  }
  async function takeOver({ grid, plan, rung, size: now }: NonNullable<typeof waiting>, mine: number) {
    swapping = true;
    const pipes = await solverPipes!;
    // One is made at a time, and only once there is no more than one other, as memory is for two.
    await making;
    if (mine !== turn) return;
    if (run && run !== shown) await promote();
    if (mine !== turn) return;
    const was = run;
    const tunnel = atSpeed(plan, speed);
    const made = createSolver(device, tunnel, grid, pipes, was ? { solver: was.solver, plan: was.plan } : undefined);
    making = made.then(
      s => void (mine !== turn && s.dispose()),
      () => {},
    );
    const solver = await made;
    if (mine !== turn) return;
    if (was !== shown) was?.solver.dispose();
    const { from, until } = rungAt(laid!.climb, was ? Math.max(1, rung) : rung, now);
    const finer = hasty() ? nextSize(laid!.climb, rung, now, ran, was ? pace(was) : 0) : now + 1;
    run = { solver, plan: tunnel, rung, size: now, before: history[history.length - 1]?.t ?? 0, from, until, samples: [], counted: false, averaged: 0, nextLoad: Math.round(tunnel.through / 8), seconds: 0 };
    leaving = swapping = false;
    if (!shown || shown === scene) await promote();
    if (mine !== turn) return;
    ask(rung + 1, finer);
    send("running");
  }
  /** Draws the grid being solved from now on. */
  async function promote() {
    const old = shown;
    shown = run;
    await fits(() => {
      renderer!.attach(run!.solver, run!.plan);
      if (old !== run) old?.solver.dispose();
    });
  }
  /** Once a grid's loads are averaged, moves to the next, or ends the climb. */
  function climb() {
    if (!run || done || swapping || leaving || travelled(run) < run.until) return;
    if (hasty() && run.rung && run.rung < last && pace(run) * work(laid!.climb, run.rung + 1, size) > brief(ran)) last = run.rung;
    if (run.rung < last && !waiting) return;
    const mean = run.counted ? null : reading();
    if (mean && wild(mean.loads, run.plan)) return fail(UNSTABLE);
    if (mean) readings = [...readings, mean];
    run.counted = true;
    if (run.rung < last) return void next(turn).catch(give(turn));
    done = true;
    send("running");
  }
  // CSS pixels the canvas covers.
  let area = canvas.clientWidth * canvas.clientHeight;
  const sized = new ResizeObserver(([at]) => (area = at!.contentRect.width * at!.contentRect.height));
  sized.observe(canvas);
  /** Draws with fewer pixels while a slow GPU has a solve to get through, and with all it has room for once it is done. */
  function sharpen() {
    const most = Math.min(building === "tile" ? 1.5 : 2, Math.sqrt(PIXELS / Math.max(1, area)));
    if (done) sharpness[1] = most;
    else sharpness[1] = Math.min(most, (rest > 6 || goal < 10) && sharpness[1] > 1 ? Math.max(1, sharpness[1] - 0.5) : sharpness[1]);
  }
  function sweep(look: Look, dt: number) {
    look.position += way * 0.09 * Math.min(0.1, dt);
    if (look.position > 1 || look.position < 0) way = look.position > 1 ? -1 : 1;
    look.position = Math.min(1, Math.max(0, look.position));
    onSweep(laid!.plan);
  }
  let drawn = performance.now(),
    frames = 0;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const first = live.current.showing ? tile.view : live.current.view;
  const eye: View = { ...first, pan: [...first.pan] };
  const loop = pausableLoop(gpu, canvas, () => {
    // The first frame runs even off screen, where nothing should be built yet.
    if (frames++ === 0) return sharpen();
    const { showing } = live.current;
    // On its way between the grid and its own page, or beside a page that is open, it cannot be used yet.
    const away = !showing && !!canvas.closest("[inert]");
    // As scenery the air needs only every other frame.
    if (showing && frames % 2) return;
    // The time the frame is for. When its code got to run jitters, and would look like a late frame.
    const now = Number(document.timeline.currentTime ?? performance.now()),
      dt = (now - drawn) / 1000;
    drawn = now;
    const { pointer } = live.current;
    const key = showing ? "tile" : live.current.key;
    if (key !== building && !away) start(key, showing ? "tile" : live.current.shape, showing ? tile.case : live.current.case);
    if (!renderer || !laid) return;
    // Until its own case takes over, the tile's goes on as scenery.
    const scenery = showing || building === "tile";
    if (live.current.sweeping && !scenery) sweep(live.current.look, dt);
    const view = showing ? tile.view : live.current.view;
    // Away from the grid the tile's air is not the case's own, so no view may show it.
    const foreign = !showing && shown === scene;
    const look: Look = showing ? { ...live.current.look, ...tile.look, running: !still.matches } : foreign ? { ...live.current.look, lens: "Pressure", streaks: false } : live.current.look;
    const enc = device.createCommandEncoder();
    const solving = look.running && !!run && !leaving && !swapping;
    let spent = 0;
    if (run && !swapping) {
      const { solver, plan } = run;
      if (solving) {
        // Once the climb is over there is nothing to hurry for, and the machine can run cooler.
        const budget = Math.max(2e5, (Math.min(goal, away || done ? 8 : Infinity) - rest) / cost);
        spent = solver.encode(enc, budget - debt, timer && { querySet: timer.set, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 });
        // Whole levels are run at a time; what one frame overspends the next gives back.
        debt = Math.min(budget, Math.max(0, debt + spent - budget));
      }
      // Fields show a running mean over about a quarter of a flow-through.
      const moved = solver.step - run.averaged;
      if (moved > 0 && (!run.averaged || frames % 4 === 0)) {
        solver.average(enc, run.averaged ? Math.max(1 - Math.exp(-moved / (0.25 * plan.through)), moved / Math.max(1, solver.step)) : 1);
        run.averaged = solver.step;
        debt += 0.5 * solver.grid.solved;
      }
    }
    // Ease the shown camera toward the target the pointer and view presets set.
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 9);
    eye.yaw += (view.yaw - eye.yaw) * k;
    eye.pitch += (view.pitch - eye.pitch) * k;
    eye.zoom *= Math.exp(Math.log(view.zoom / eye.zoom) * k);
    eye.pan = [eye.pan[0] + (view.pan[0] - eye.pan[0]) * k, eye.pan[1] + (view.pan[1] - eye.pan[1]) * k];
    // The colours wash down the model with the first air to reach it, and light keeps running along it until the climb ends.
    const gone = run ? run.before + travelled(run) : 0;
    const quiet = scenery || still.matches || !look.running || done ? 0 : run && !leaving ? 0.8 - 0.5 * Math.min(1, run.size / Math.max(1, top)) : 1;
    // The tile's colours drain away before the first of the card's own come.
    if (foreign && !scenery) front = still.matches ? 0 : Math.max(0, front - dt / 0.5);
    else front = leaving || scenery || !look.running ? 1 : Math.min(1, gone / FILL);
    glow += (quiet - glow) * Math.min(1, 2 * dt);
    beat = (beat + dt / 2.6) % 1;
    renderer.draw(enc, eye, look, { front, glow, beat }, dt, timer && { querySet: timer.set, endOfPassWriteIndex: 2 });
    if (look.lens + look.part !== marked) {
      marked = look.lens + look.part;
      nextRead = 0;
      mark([]);
    }
    if (marks.length) onPlace(marks.map(m => renderer!.project(m.at)));
    const measuring = solving && timer && timer.read.mapState === "unmapped" ? timer : null;
    if (measuring) {
      enc.resolveQuerySet(measuring.set, 0, 3, measuring.out, 0);
      enc.copyBufferToBuffer(measuring.out, 0, measuring.read, 0, 24);
    }
    device.queue.submit([enc.finish()]);
    if (measuring)
      void measuring.read.mapAsync(GPUMapMode.READ).then(
        () => {
          const [from, solved, end] = new BigInt64Array(measuring.read.getMappedRange());
          const a = Number(solved! - from!) / 1e6,
            b = Number(end! - solved!) / 1e6;
          measuring.read.unmap();
          if (spent > 0 && a > 0 && a < 200 && b >= 0 && b < 200) {
            cost += 0.1 * (a / spent - cost);
            rest += 0.1 * (b - rest);
          }
        },
        () => {},
      );
    // The browser holds back the next frame while the GPU is behind, so two late frames close
    // together mean this one asked too much. Without a timer the cost is a guess and only this
    // tells how much the GPU can take.
    const ms = dt * 1000;
    if (solving && ms > 0) {
      calm++;
      if (ms > 23) {
        if (calm < 40) goal = 0.93 * (brink = goal);
        calm = 0;
      } else goal *= 1 + Math.min(0.02, (goal < 0.9 * brink ? 2e-6 : 1e-7) * calm * calm);
      // Frames can be late for reasons that solving less won't mend, so it always keeps a fair share.
      goal = Math.min(timer ? 14.5 : 200, Math.max(rest + 4, goal));
    }
    // A frame this late is the page coming back into view, not the GPU's pace.
    if (solving && dt < 0.25) {
      timed += dt;
      spentTotal += spent;
    }
    if (solving && dt < 0.25 && !done) {
      ran += dt;
      run!.seconds += dt;
    }
    if (timed > 1) {
      rate = spentTotal / timed;
      spentTotal = timed = 0;
      send("running");
      sharpen();
    }
    if (run && run !== shown && !swapping && travelled(run) > FILL) {
      const mine = turn;
      void promote().catch(give(mine));
    }
    if (run && !leaving && !swapping && now > nextRead) {
      nextRead = now + (pointer ? 90 : 600);
      const r = renderer;
      r.aim(pointer, look);
      void r.read(look).then(d => {
        if (!d || r !== renderer || leaving) return;
        taps = d.taps;
        swirl = d.swirl;
        // The first rush of air says nothing about the flow that follows, so it goes unlabelled.
        mark(gone > FILL ? d.marks : []);
        onProbe(live.current.pointer ? d.probe : null);
      });
    }
    if (run && !leaving && !swapping && !done && run.solver.step >= run.nextLoad) {
      const mine = run,
        begun = turn,
        { solver, plan } = mine;
      mine.nextLoad = solver.step + Math.round(plan.through / 8);
      const t = mine.before + travelled(mine);
      void solver.loads().then(l => {
        if (!l || begun !== turn || mine !== run || leaving) return;
        if (![...l.parts.values()].every(p => [...p.force, ...p.moment].every(Number.isFinite))) return fail(UNSTABLE);
        const sample = { t, loads: l.parts };
        mine.samples.push(sample);
        history = [...history, sample];
        climb();
        send("running");
      });
    }
  });
  return () => {
    ended = true;
    turn++;
    worker.stop();
    loop.stop();
    sized.disconnect();
    clear();
    timer?.set.destroy();
    timer?.out.destroy();
    timer?.read.destroy();
  };
}
