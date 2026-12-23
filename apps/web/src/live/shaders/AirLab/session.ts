import { pausableLoop, type GpuSession } from "@/gpu";
import { build } from "./build";
import type { Case, Laid } from "./cases";
import type { View } from "./camera";
import { type Plan, TooFine, type Tree } from "./grid";
import { type Sample, settling } from "./loads";
import { fit } from "./pace";
import { renderPipelines } from "./renderPipelines";
import { createRenderer, type Look, type Mark, type Reading, type Taps } from "./renderer";
import { createSolver, outOfMemory, type Solver, solverPipelines } from "./solver";

export type Report = {
  /** The `Live` key it was solved for. */
  key: string;
  phase: "meshing" | "running" | "error";
  message?: string;
  /** The GPU is gone, so this holds whatever is asked for next. */
  final?: boolean;
  /** The model and tunnel the numbers belong to, once they are laid out. */
  laid?: Laid;
  cells: number;
  samples: Sample[];
  steps: number;
  rate: number;
  /** Seconds until the loads can be steady, once the solver's pace is known. */
  left: number | null;
  memory: number;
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
  /** Changes when the case has to be solved afresh. */
  key: string;
  pointer: { x: number; y: number } | null;
  /** In a grid of previews, where the air is scenery. */
  showing: boolean;
  /** Moves the section through the model and back. */
  sweeping: boolean;
  /** The most detail the device may be given when it is left to choose, or null when the user has chosen. */
  top: number | null;
  /** The loads are steady, so the GPU can ease off. */
  steady: boolean;
};
type Events = {
  onReport: (report: Report) => void;
  onProbe: (reading: Reading | null) => void;
  /** The places to label, and then where each shows on the canvas, every frame. */
  onMarks: (marks: Mark[]) => void;
  onPlace: (places: { x: number; y: number }[]) => void;
  /** The device can take more detail than it was given, or cannot keep up with it. */
  onFit: (grid: number) => void;
  /** The device has run this detail for long enough to open with it next time. */
  onProven: () => void;
  /** The section moved by itself. */
  onSweep: (tunnel: Plan) => void;
};

// A small grid that leaves the page smooth. It rests once the air has formed.
const tile: { case: Case; view: View; look: Partial<Look> } = {
  case: { model: "Race car", speed: 240, ride: 40, grid: 0, up: 1, turns: 0, length: 1 },
  view: { yaw: -0.26, pitch: 0.8, zoom: 2, pan: [0.05, 0] },
  look: { lens: "Pressure", streaks: true, region: "Whole", part: -1 },
};
const FORMED = 3;
// Model lengths of travel for the first air to have passed over the whole model.
const FILL = 0.4;
const GONE = "The GPU stopped responding. Reload the page to try again.";
const UNSTABLE = "The solve became unstable. Lower the air speed or change the detail.";

/** Solves and draws whatever `live` asks for, from when the canvas first comes on screen. */
export function startAirLab({ gpu, surface, canvas }: GpuSession, live: { current: Live }, sharpness: [number, number], { onReport, onProbe, onMarks, onPlace, onFit, onProven, onSweep }: Events) {
  const device = gpu.gpu;
  const f16 = device.features.has("shader-f16");
  const timer = device.features.has("timestamp-query")
    ? {
        set: device.createQuerySet({ type: "timestamp", count: 3 }),
        out: device.createBuffer({ size: 24, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
        read: device.createBuffer({ size: 24, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
      }
    : undefined;
  let solverPipes: ReturnType<typeof solverPipelines> | undefined;
  let renderPipes: ReturnType<typeof renderPipelines> | undefined;
  let solver: Solver | null = null;
  let renderer: ReturnType<typeof createRenderer> | null = null;
  let laid: Laid | null = null;
  let building = "";
  // Whether the model on screen is the last one, waiting for the next to take its place.
  let leaving = false;
  let abandon = () => {};
  let samples: Sample[] = [];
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
    fresh = true,
    averaged = 0,
    spentTotal = 0,
    // Seconds spent solving since the pace was last taken, and on this grid altogether.
    timed = 0,
    ran = 0,
    done = 0,
    rate = 0,
    // The quickest it has been on this grid. Slower seconds are something else using the machine.
    best = 0,
    proven = false,
    glow = 1,
    beat = 0,
    nextLoad = 0,
    nextRead = 0;
  // The most detail this device has managed for each model. Falls when a grid proves too much, so it isn't tried again.
  const ceilings = new Map<string, number>();
  const named = (c: Case) => (c.model === "Your model" ? "file " + c.name : c.model);
  function lower(c: Case, grid: number) {
    ceilings.set(named(c), grid);
    onFit(grid);
  }
  let lost = false,
    ended = false;
  void device.lost.then(() => {
    lost = true;
    if (ended) return;
    abandon();
    clear();
    send("error", GONE);
  });
  const send = (phase: Report["phase"], message?: string) =>
    onReport({
      key: building,
      phase,
      message,
      final: lost,
      laid: laid ?? undefined,
      cells: solver?.tree.solved ?? 0,
      samples,
      steps: solver?.step ?? 0,
      rate,
      left: ran && solver && laid ? Math.max(0, (settling(laid.mesh) * laid.plan.through - solver.step) * solver.work * ran) / done : null,
      memory: solver?.memory ?? 0,
      taps,
      swirl,
      thin: solver?.tree.thin ?? [],
      sketchy: solver?.tree.sketchy ?? false,
    });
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
  function clear() {
    solver?.dispose();
    renderer?.dispose();
    solver = renderer = laid = null;
    samples = [];
    taps = [];
    swirl = 0;
    leaving = false;
  }
  function start(key: string, c: Case) {
    if (lost) return;
    abandon();
    building = key;
    leaving = true;
    onProbe(null);
    mark([]);
    let current = true;
    solverPipes ??= solverPipelines(device, f16);
    renderPipes ??= renderPipelines(device, surface.format);
    const fail = (message: string, tooFine?: boolean) => {
      current = false;
      clear();
      if (tooFine && live.current.top !== null && c.grid > 0 && key === live.current.key) return lower(c, c.grid - 1);
      send("error", message);
    };
    const give = (e: unknown) => {
      if (current) fail(e instanceof Error ? e.message : String(e), e instanceof TooFine);
    };
    async function fill(tree: Tree, on: Laid) {
      const pipes = await solverPipes!;
      if (!current) return;
      const s = await createSolver(device, on.plan, tree, pipes);
      if (!current) return s.dispose();
      solver = s;
      fresh = true;
      proven = false;
      averaged = spentTotal = timed = ran = done = rate = best = 0;
      nextLoad = Math.round(on.plan.through / 8);
      await fits(() => renderer!.attach(s));
      if (current) send("running");
    }
    async function show(next: Laid) {
      const pipes = await renderPipes!;
      if (!current) return;
      clear();
      laid = next;
      await fits(() => (renderer = createRenderer(device, surface.context, surface.format, pipes, next)));
      if (current) send("meshing");
    }
    let shown: Promise<void> | undefined;
    const stop = build(c, built => {
      if (!current) return;
      if ("error" in built) return fail(built.error, built.tooFine);
      if ("laid" in built) shown = show(built.laid).catch(give);
      else if ("tree" in built) void shown!.then(() => laid && fill(built.tree, laid)).catch(give);
    });
    abandon = () => {
      current = false;
      stop();
    };
    onReport({ key, phase: "meshing", cells: 0, samples: [], steps: 0, rate: 0, left: null, memory: 0, taps: [], swirl: 0, thin: [], sketchy: false });
  }
  /** Draws with fewer pixels while a slow GPU has a solve to get through, and with all of them once it is done. */
  function sharpen() {
    if (live.current.steady) sharpness[1] = 2;
    else if ((rest > 6 || goal < 10) && sharpness[1] > 1) sharpness[1] -= 0.5;
  }
  /** Early in a run, before much is lost, moves to the detail this device can settle in good time. */
  function suit() {
    const { top, case: c } = live.current;
    if (top === null || !solver || !laid || leaving || ran < 2) return;
    if (ran > 12) {
      if (!proven) onProven();
      proven = true;
      return;
    }
    const wheels = !!laid.mesh.axles;
    const cells = settling(laid.mesh) * laid.plan.through * solver.work;
    const higher = fit(c.grid, cells / rate, wheels, Math.min(top, ceilings.get(named(c)) ?? 3)),
      fewer = fit(c.grid, cells / best, wheels, c.grid);
    if (higher > c.grid) onFit(higher);
      // The pace climbs for the first few seconds and as pixels are given up, so slowness is given longer to prove itself.
    else if (fewer < c.grid && ran > 8) lower(c, fewer);
  }
  function sweep(look: Look, dt: number) {
    look.position += way * 0.09 * Math.min(0.1, dt);
    if (look.position > 1 || look.position < 0) way = look.position > 1 ? -1 : 1;
    look.position = Math.min(1, Math.max(0, look.position));
    onSweep(laid!.plan);
  }
  let last = performance.now(),
    frames = 0;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const first = live.current.showing ? tile.view : live.current.view;
  const shown: View = { ...first, pan: [...first.pan] };
  const loop = pausableLoop(gpu, canvas, () => {
    // The first frame runs even off screen, where nothing should be built yet.
    if (frames++ === 0) return;
    const { showing } = live.current;
    // On its way between the grid and its own page, or beside a page that is open, it cannot be used yet.
    const away = !showing && !!canvas.closest("[inert]");
    // As scenery the air needs only every other frame.
    if (showing && frames % 2) return;
    // The time the frame is for. When its code got to run jitters, and would look like a late frame.
    const now = Number(document.timeline.currentTime ?? performance.now()),
      dt = (now - last) / 1000;
    last = now;
    const { pointer } = live.current;
    const key = showing ? "tile" : live.current.key;
    if (key !== building && !away) start(key, showing ? tile.case : live.current.case);
    if (!renderer || !laid) return;
    // Until its own case takes over, the tile's goes on as scenery.
    const scenery = showing || building === "tile";
    if (live.current.sweeping && !scenery) sweep(live.current.look, dt);
    const view = showing ? tile.view : live.current.view;
    const look = showing ? { ...live.current.look, ...tile.look, running: !still.matches } : live.current.look;
    const { through } = laid.plan;
    const enc = device.createCommandEncoder();
    const solving = look.running && !!solver && !leaving && !(scenery && solver.step > FORMED * through);
    let spent = 0;
    if (solver) {
      if (solving) {
        // Once the loads are steady there is nothing to hurry for, and the machine can run cooler.
        const budget = Math.max(2e5, (Math.min(goal, scenery || away || live.current.steady ? 8 : Infinity) - rest) / cost);
        spent = solver.encode(enc, budget - debt, timer && { querySet: timer.set, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 });
        // Whole levels are run at a time; what one frame overspends the next gives back.
        debt = Math.min(budget, Math.max(0, debt + spent - budget));
      }
      // Fields show a running mean over about a quarter of a flow-through.
      const moved = solver.step - averaged;
      if (fresh || (moved > 0 && frames % 4 === 0)) {
        const a = fresh ? 1 : Math.max(1 - Math.exp(-moved / (0.25 * through)), moved / Math.max(1, solver.step));
        solver.average(enc, a);
        averaged = solver.step;
        debt += 0.5 * solver.tree.solved;
        fresh = false;
      }
    }
    // Ease the shown camera toward the target the pointer and view presets set.
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 9);
    shown.yaw += (view.yaw - shown.yaw) * k;
    shown.pitch += (view.pitch - shown.pitch) * k;
    shown.zoom *= Math.exp(Math.log(view.zoom / shown.zoom) * k);
    shown.pan = [shown.pan[0] + (view.pan[0] - shown.pan[0]) * k, shown.pan[1] + (view.pan[1] - shown.pan[1]) * k];
    // The colours wash down the model with the first air to reach it, and light keeps running along it until the loads settle.
    const travelled = solver ? solver.step / through : 0;
    const waiting = scenery || still.matches || !look.running || live.current.steady ? 0 : solver && !leaving ? 0.8 - 0.5 * Math.min(1, travelled / settling(laid.mesh)) : 1;
    glow += (waiting - glow) * Math.min(1, 2 * dt);
    beat = (beat + dt / 2.6) % 1;
    renderer.draw(enc, shown, look, { front: leaving || !look.running ? 1 : Math.min(1, travelled / FILL), glow, beat }, dt, timer && { querySet: timer.set, endOfPassWriteIndex: 2 });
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
    if (solving && !scenery && ms > 0) {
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
    if (timed > 1) {
      rate = spentTotal / timed;
      best = Math.max(best, rate);
      ran += timed;
      done += spentTotal;
      spentTotal = timed = 0;
      if (!scenery) {
        send("running");
        sharpen();
        suit();
      }
    }
    if (solver && !leaving && !scenery && now > nextRead) {
      nextRead = now + (pointer ? 90 : 600);
      const r = renderer;
      r.aim(pointer, look);
      void r.read(look).then(d => {
        if (!d || r !== renderer || leaving) return;
        taps = d.taps;
        swirl = d.swirl;
        // The first rush of air says nothing about the flow that follows, so it goes unlabelled.
        mark(solver && solver.step > FILL * through ? d.marks : []);
        onProbe(live.current.pointer ? d.probe : null);
      });
    }
    if (solver && !leaving && !scenery && solver.step >= nextLoad) {
      nextLoad = solver.step + Math.round(through / 8);
      const s = solver,
        t = s.step / through;
      void s.loads().then(l => {
        if (!l || s !== solver || leaving) return;
        if (![...l.parts.values()].every(p => [...p.force, ...p.moment].every(Number.isFinite))) {
          clear();
          return send("error", UNSTABLE);
        }
        samples = [...samples, { t, loads: l.parts }];
        send("running");
      });
    }
  });
  return () => {
    ended = true;
    abandon();
    loop.stop();
    clear();
    timer?.set.destroy();
    timer?.out.destroy();
    timer?.read.destroy();
  };
}
