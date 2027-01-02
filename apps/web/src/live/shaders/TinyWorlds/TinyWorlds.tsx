import { useEffect, useRef, useState } from "react";
import { SegmentedControl } from "@/live/controls/SegmentedControl/SegmentedControl";
import { person } from "./person";
import { Instruments } from "./Instruments";
import { sit } from "./drive";
import { hover, type Cockpit } from "./hover";
import { pick, pilot, type Ride } from "./pilot";
import { Stage } from "@/live/kit/Stage/Stage";
import { createFlick } from "@/live/kit/flick";
import { keepGpuAwake } from "@/gpu";
import { startGlCanvas, type GlCanvas } from "@/live/kit/glCanvas";
import { createPace } from "@/live/kit/pace";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { lens, openingShaders, renderer } from "./render";
import { actionClock, openingView, viewScale, type Camera, type Diorama } from "./scene";
import { openWorld, worlds, type World } from "./worlds";
import styles from "./TinyWorlds.module.css";

const limit = (n: number, max: number) => Math.max(-max, Math.min(max, n));
const FLIGHT_ASPECT_TOLERANCE = 0.02;
/** Most pixels the scene is drawn at before the canvas scales it: in full, in a tile, and while the card flies. In motion the device's own pace takes its share of them. */
const PIXELS = { full: 2_100_000, tile: 600_000, flight: 180_000 };

type Mode =
  | { kind: "overview" | "zoom" | "walk" }
  | { kind: "drive"; driver: Cockpit }
  | { kind: "activity"; score: string; hint: string; instructions: string };

function centerPicker(strip: HTMLDivElement | null, animate: boolean) {
  const item = strip?.querySelector<HTMLElement>("label[data-active]");
  if (!strip || !item || !strip.clientWidth) return;
  strip.scrollTo({
    left: item.offsetLeft + (item.offsetWidth - strip.clientWidth) / 2,
    behavior: animate && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant",
  });
}

function explore(
  root: HTMLButtonElement,
  canvas: HTMLCanvasElement,
  initial: Diorama,
  onMode: (mode: Mode) => void,
  onToggle: (on: boolean) => void,
  strip: HTMLDivElement | null,
) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let active = initial;
  let clock = actionClock(active);
  const view = openingView(active);
  const goal = { ...view };
  function orbitMode() {
    onMode({ kind: goal.zoom > 1 ? "zoom" : "overview" });
  }
  let score = "";
  function report() {
    const next = view.activity?.status() ?? "";
    if (score !== next) {
      score = next;
      if (view.activity)
        onMode({ kind: "activity", score, hint: view.activity.hint, instructions: view.activity.instructions });
    }
  }
  const flick = createFlick();
  let engine: ReturnType<typeof renderer> | null = null;
  let surface: GlCanvas | null = null;
  let rest: (() => void) | undefined;
  let budget = PIXELS.full;
  let pace = createPace();
  let continuous = false;
  let idleTime = 0;

  const restingBudget = () => (staging ? PIXELS.flight : showing ? PIXELS.tile : PIXELS.full);

  function adjustResolution(busy: boolean, delta: number) {
    if (!surface?.size || !engine) return;
    let next = budget;
    if (busy && !reduced.matches) {
      // Ignore the intentional wait between idle frames, including the first frame of a drag.
      if (continuous) pace.frame(delta);
      next = PIXELS.full * pace.detail ** 2;
    }
    continuous = busy;
    idleTime = busy ? 0 : idleTime + delta;
    // A parked bike is about to set off again, so it keeps the resolution that kept up.
    if ((idleTime > 480 && driver?.kind !== "bike") || reduced.matches) next = restingBudget();
    if (next !== budget) {
      budget = next;
      engine.resize(surface.size, budget);
    }
  }
  let seconds = 0;
  let spin = 0;
  let showing = false;
  let staging = false;
  let driver: Cockpit | undefined;
  let walker: ReturnType<typeof person> | undefined;
  const paths = new Map<number, Ride>();
  /**
   * Inside a world there is one set of controls: drag or the arrows turn the view the way they point, WASD or the
   * stick moves, and Shift goes faster. A bike and a plane travel where they look, so turning the view steers them.
   */
  const rider = () => walker ?? driver;
  let looked = false;
  /** How far the wheel has been pulled over, and up, by whoever holds it on the screen. */
  let pulled: { side: number; lift: number } | undefined;
  /** Where the wheel was taken hold of, and by which finger. Another can look about meanwhile. */
  let grip: { id: number; x: number; y: number; width: number; height: number } | undefined;
  /** Whether the view was last turned by a finger, which has no other way back to the wheel. */
  let touched = false;
  /** A car steers with its wheel and looks about apart from it. */
  function steerCar(car: Extract<Cockpit, { kind: "car" }>, dt: number) {
    const side = limit(stickX + axis("d", "a") + axis("arrowright", "arrowleft") + (pulled?.side ?? 0), 1);
    const lift = limit(axis("arrowup", "arrowdown") + (pulled?.lift ?? 0), 1);
    const fast = boostHeld || keys.has("shift"), glance = axis("e", "q");
    let forward = limit(stickY + axis("w", "s") + Number(!!pulled), 1);
    if (braking) forward = -1;
    else if (boostHeld && !forward) forward = 1;
    const moving = car.advance(dt, reduced.matches, { side, forward, lift, fast, glance, watching: !!held?.moved, returns: touched });
    const busy = !!(side || forward || lift || glance);
    if ((busy || looked) && !root.hasAttribute("data-moved")) root.dataset.moved = "";
    if (dt > 0) looked = false;
    return moving || busy;
  }
  function roam(body: NonNullable<ReturnType<typeof rider>>, dt: number): boolean {
    if ("reaches" in body) return steerCar(body, dt);
    const kind = walker ? "walk" : driver?.kind;
    const steers = kind === "bike" || kind === "plane";
    const turn = axis("arrowright", "arrowleft");
    const lift = axis("arrowup", "arrowdown");
    // A bike's view stays level, which frees up and down to ride it.
    const pitch = kind === "bike" ? 0 : lift;
    if (pitch || (turn && !steers))
      body.aim(body.target.yaw - (steers ? 0 : dt * 1.95 * turn), body.target.pitch + dt * 1.23 * pitch);
    const side = limit(stickX + axis("d", "a") + (steers ? turn : 0), 1);
    let forward = limit(stickY + axis("w", "s") + (kind === "bike" ? lift : 0), 1);
    // The on-screen button is enough by itself. A plane is always moving, so there it only boosts.
    if (boostHeld && !side && !forward && kind !== "plane") forward = 1;
    const steering = !!(side || forward || turn || lift);
    const moving = body.advance(dt, reduced.matches, side, forward, boostHeld || keys.has("shift"));
    if ((steering || looked) && !root.hasAttribute("data-moved")) root.dataset.moved = "";
    // The first frame after a wake can have no length, and turns nothing.
    if (dt > 0) looked = false;
    return moving || steering;
  }
  function advanceTraffic(dt: number) {
    seconds += dt;
    for (const path of paths.values()) if (path !== driver) path.advance(dt, reduced.matches);
  }
  const keys = new Set<string>();
  const axis = (a: string, b: string) => Number(keys.has(a)) - Number(keys.has(b));
  let boostHeld = false, braking = false;
  let stickX = 0,
    stickY = 0;
  let held: {
    hit: ReturnType<typeof pick>;
    id: number;
    x: number;
    y: number;
    scale: number;
    width: number;
    height: number;
    start: Camera;
    moved: boolean;
  } | null = null;

  const loop = visibleLoop(
    root,
    (_, delta) => {
      if (arrival) return arrival();
      if (!engine || staging) return;
      const dt = Math.min(delta / 1000, 0.1);
      if (driver) {
        const flyer = driver.kind === "skiff" || driver.kind === "car";
        // With reduced motion a ride stands still until it is given something to do.
        const waiting = reduced.matches && !flyer && !(stickX || stickY || keys.size || boostHeld || looked);
        if (!reduced.matches || (!flyer && !waiting)) advanceTraffic(dt);
        const moving = !waiting && roam(driver, dt);
        adjustResolution(moving, delta);
        if (moving && !pace.due()) return true;
        const unfinished = engine.paint(view, seconds, true, driver, 0, paths);
        return moving || unfinished || (!reduced.matches && 28);
      }
      if (!reduced.matches) {
        advanceTraffic(dt);
        if (showing) goal.yaw += dt * 0.085;
        if (!held) {
          goal.yaw += spin * dt;
          spin *= Math.exp(-dt * 4.7);
          if (Math.abs(spin) < 0.001) spin = 0;
        }
      }
      const playing = view.activity?.advance(dt, reduced.matches);
      if (view.activity) report();
      let moving = false;
      if (walker) moving = roam(walker, dt);
      else moving = view.inside?.advance(dt, reduced.matches || !!held?.moved) ?? false;
      const ease = 1 - Math.exp(-dt * 11);
      for (const key of ["x", "y", "yaw", "tilt", "zoom"] as const) {
        const diff = goal[key] - view[key];
        if (!diff) continue;
        moving = true;
        const direct = held?.moved && key !== "zoom";
        view[key] = direct || reduced.matches || Math.abs(diff) < 0.0001 ? goal[key] : view[key] + diff * ease;
      }
      clock.advance(dt, reduced.matches);
      const busy = !showing && (moving || playing || !!held || clock.active);
      adjustResolution(busy, delta);
      if (busy && !pace.due()) return true;
      const unfinished = engine.paint(view, seconds, moving, undefined, clock.value, paths);
      if (playing || unfinished || (walker && moving)) return true;
      if (reduced.matches) return;
      if (showing) return 28;
      if (moving || held || clock.active) return true;
      if (active.animate || active.bodies?.length) return 28;
    },
    {
      initiallyVisible: false,
      onVisibleChange(visible) {
        if (visible && !surface) open();
      },
    },
  );

  /** The least work that reaches the GPU: a fence. */
  function pulse() {
    const gl = surface?.gl;
    gl?.deleteSync(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0));
    gl?.flush();
  }

  /** Starts the canvas on the world now chosen. */
  function open() {
    const first = active;
    surface?.dispose();
    surface = startGlCanvas(canvas, {
      depth: false,
      fast: true,
      maxDpr: 2,
      programs: openingShaders(first),
      build(gl, programs) {
        engine = renderer(gl, first, programs);
        if (active !== first) engine.load(active);
        return true;
      },
      resize(size) {
        if (!engine) return;
        delete root.dataset.unavailable;
        root.disabled = false;
        view.footer = showing || !strip ? 0 : Math.min(0.14, 52 / size.height);
        if (!showing) centerPicker(strip, false);
        engine.resize(size, budget);
        engine.paint(view, seconds, staging, driver, clock.value, paths);
        if (!staging) loop.wake();
      },
      lost() {
        // What it is still waiting for must not be built on the context that comes back.
        engine?.dispose();
        engine = null;
        root.disabled = true;
        root.dataset.unavailable = "";
        arrival?.();
        loop.sleep();
      },
    });
    if (surface) rest ??= keepGpuAwake({ queue: { submit: pulse }, lost: new Promise(() => {}) });
    if (!surface) root.dataset.unavailable = "";
    else if (staging) surface.holdAspect(FLIGHT_ASPECT_TOLERANCE);
  }

  function boost(held: boolean) {
    boostHeld = held;
    root.toggleAttribute("data-boost", held || keys.has("shift"));
    loop.wake();
  }

  function brake(on: boolean) {
    braking = on;
    root.toggleAttribute("data-brake", on);
    loop.wake();
  }

  function release() {
    boostHeld = braking = false;
    delete root.dataset.boost;
    delete root.dataset.brake;
    keys.clear();
    held = null;
    grip = pulled = undefined;
    stickX = stickY = 0;
  }

  let pendingWalk = false;
  function walk(scene = active) {
    if (scene !== active) {
      pendingWalk = true;
      return;
    }
    if (!active.walk || driver || view.activity) return;
    release();
    spin = 0;
    delete root.dataset.hit;
    walker = walker ? undefined : person(active.walk);
    view.inside = walker;
    root.setAttribute("aria-pressed", String(!walker && goal.zoom > 1));
    delete root.dataset.moved;
    if (walker) onMode({ kind: "walk" });
    else orbitMode();
    if (!reduced.matches) canvas.animate([{ opacity: 0.36 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
    root.focus({ preventScroll: true });
    loop.wake();
  }
  function dismount() {
    if (driver && "letGo" in driver) driver.letGo();
    driver = undefined;
  }
  function stride(x: number, y: number) {
    if (!rider()) return;
    stickX = x;
    stickY = y;
    loop.wake();
  }
  function drive(index: number) {
    const body = active.bodies?.[index];
    const helm = body?.pilot;
    if (view.inside || (index >= 0 && (!helm || index === driver?.index))) return;
    release();
    delete root.dataset.hit;
    spin = 0;
    if (driver && index < 0) clock.land(reduced.matches);
    dismount();
    touched = false;
    delete root.dataset.moved;
    if (helm?.kind === "skiff") driver = hover(helm, index);
    else if (helm?.kind === "car") driver = sit(helm, index);
    else if (helm) {
      const ride = paths.get(index) ?? pilot({ ...body, pilot: helm }, index, seconds);
      paths.set(index, ride);
      ride.take();
      driver = ride;
    }
    if (driver) onMode({ kind: "drive", driver });
    else orbitMode();
    if (!reduced.matches) canvas.animate([{ opacity: 0.36 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
    root.focus({ preventScroll: true });
    loop.wake();
  }

  let pendingSeat = false;
  /** Takes the wheel of the world's car. */
  function board(scene = active) {
    if (scene !== active) {
      pendingSeat = true;
      return;
    }
    const car = active.bodies?.findIndex(body => body.pilot?.kind === "car") ?? -1;
    if (car >= 0) drive(car);
  }

  function overview() {
    if (driver) return drive(-1);
    if (walker) return walk();
    if (view.activity) {
      release();
      view.activity = view.inside = undefined;
      report();
      orbitMode();
      loop.wake();
    } else if (goal.zoom > 1) zoom(0, 0);
    root.focus({ preventScroll: true });
  }

  let pendingAction = false;
  function activate(scene = active) {
    if (scene !== active) {
      pendingAction = true;
      return;
    }
    if (driver || view.activity) return overview();
    const entry = active.action?.firstPerson;
    if (entry) {
      if (walker) {
        walker = undefined;
        view.inside = undefined;
      }
      if (entry.kind === "pilot") return drive(entry.body);
      release();
      spin = 0;
      delete root.dataset.hit;
      view.activity = entry.create();
      view.inside = view.activity.camera;
      report();
      root.focus({ preventScroll: true });
      loop.wake();
      return;
    }
    if (walker && !active.action) return;
    if (!active.action) {
      const plane = active.bodies?.findIndex(body => body.pilot?.kind === "plane") ?? -1;
      if (plane >= 0) drive(plane);
      return;
    }
    spin = 0;
    if (walker) root.focus({ preventScroll: true });
    const on = clock.trigger(reduced.matches);
    if (active.action.reverseLabel) onToggle(on);
    loop.wake();
  }

  let transition: Animation | undefined;
  /** Set while a world waits for its shaders to link. Shows it once they have; until then, asks for another frame to look again. */
  let arrival: (() => true | void) | undefined;
  function stopTransition() {
    arrival = undefined;
    if (!transition) return;
    transition.onfinish = null;
    transition.cancel();
  }
  function select(next: Diorama) {
    pendingWalk = pendingSeat = pendingAction = false;
    stopTransition();
    if (next === active) return;
    /** Ends what was being played or driven in the world on screen. */
    function finish() {
      view.activity = undefined;
      report();
      if (!walker) {
        view.inside = undefined;
        onMode({ kind: "overview" });
      }
      release();
      dismount();
    }
    finish();
    function enter() {
      // That world can still be played while this one's shaders link.
      finish();
      delete root.dataset.hit;
      paths.clear();
      active = next;
      clock = actionClock(next);
      pace = createPace();
      continuous = false;
      budget = restingBudget();
      onToggle(false);
      root.dataset.lighting = next.lighting ?? "daylight";
      delete root.dataset.moved;
      spin = seconds = 0;
      held = null;
      root.setAttribute("aria-pressed", "false");
      Object.assign(view, openingView(next));
      if (walker) {
        walker = next.walk ? person(next.walk) : undefined;
        view.inside = walker;
        if (!walker) orbitMode();
        else root.focus({ preventScroll: true });
      }
      Object.assign(goal, view);
      if (engine) {
        if (surface?.size) engine.resize(surface.size, budget);
        engine.load(next);
      }
        // Still linking the last world's shaders, which would leave this one's to hold the page.
      else if (surface && root.dataset.unavailable === undefined) open();
      if (loop.visible) engine?.paint(view, seconds, false);
      if (pendingWalk) walk();
      if (pendingSeat) board();
      if (pendingAction) {
        pendingAction = false;
        activate();
      }
      loop.wake();
    }
    if (!engine) return enter();
    engine.prepare(next);
    const away = { opacity: 0, transform: "scale(.97)" };
    const arrive = () => {
      if (engine && !engine.prepared(next)) {
        arrival = arrive;
        return true;
      }
      enter();
      stopTransition();
      if (reduced.matches || !loop.visible) return;
      transition = root.animate([away, { opacity: 1, transform: "scale(1)" }], {
        duration: 320,
        easing: "cubic-bezier(.18,.76,.22,1)",
      });
    };
    const leave = () => {
      if (arrive()) loop.wake();
    };
    if (reduced.matches || !loop.visible) return leave();
    transition = root.animate([{ opacity: 1, transform: "scale(1)" }, away], { duration: 140, easing: "ease-in", fill: "forwards" });
    transition.onfinish = leave;
  }

  function tilt(angle: number) {
    return Math.max(Math.min(0.32, active.camera.tilt), Math.min(0.94, angle));
  }

  function pan(x: number, y: number) {
    const frame = active.camera.frame;
    goal.x = limit(x, frame ? frame[0] * 0.45 : 14);
    goal.y = limit(y, frame ? frame[1] * 0.48 : 13);
  }

  function zoom(x: number, y: number) {
    spin = 0;
    const closer = goal.zoom === 1;
    goal.zoom = closer ? (active.camera.closer ?? 2.35) : 1;
    orbitMode();
    pan(closer ? x : 0, closer ? y : 0);
    root.setAttribute("aria-pressed", String(closer));
    loop.wake();
  }

  const reach = () => active.camera.reach ?? 1;
  function scaleFor(box: DOMRect) {
    return engine?.scaleFor(box.width, box.height, view) ?? viewScale(box.width, box.height, active);
  }

  /** Whether a point is over the steering wheel of the car being driven. */
  function onWheel(event: PointerEvent, box: DOMRect) {
    // The marker on the screen shows a finger where the wheel is before there is a cabin to see it in.
    const finger = event.pointerType === "touch";
    if (driver?.kind !== "car" || (!finger && !engine?.indoors())) return false;
    const size = lens(driver, box.width, box.height);
    return driver.reaches((event.clientX - box.left - box.width / 2) / size, (box.top + box.height / 2 - event.clientY) / size, finger ? 1.4 : undefined);
  }

  function target(event: PointerEvent, box: DOMRect, scale: number) {
    if (driver || view.inside || (!active.bodies && !active.action)) return -1;
    return pick(
      active,
      view,
      seconds,
      (event.clientX - box.left - box.width / 2) / scale,
      (box.top + (box.height * (1 - (view.footer ?? 0))) / 2 - event.clientY) / scale,
      (event.pointerType === "touch" ? 23 : 15) / scale,
      clock.value,
      paths,
    );
  }

  const events = new AbortController();
  const options = { signal: events.signal };
  root.addEventListener(
    "pointerdown",
    event => {
      if (event.button !== 0 || (held && (grip || driver?.kind !== "car")) || (!event.isPrimary && !((driver || walker) && event.pointerType === "touch")))
        return;
      // WebKit blurs a focused button on mousedown, cancelling the captured drag.
      if (event.pointerType === "mouse") {
        event.preventDefault();
        root.focus({ preventScroll: true });
      }
      spin = 0;
      const box = canvas.getBoundingClientRect();
      if (!grip && onWheel(event, box)) {
        grip = { id: event.pointerId, x: event.clientX, y: event.clientY, width: box.width, height: box.height };
        pulled = { side: 0, lift: 0 };
        root.toggleAttribute("data-hit", true);
        root.setPointerCapture(event.pointerId);
        loop.wake();
        return;
      }
      if (held) return;
      touched = event.pointerType === "touch";
      const scale = scaleFor(box);
      held = {
        hit: target(event, box, scale),
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        scale,
        width: box.width,
        height: box.height,
        start: { ...view },
        moved: false,
      };
      flick.reset({ x: event.clientX, y: event.clientY, at: event.timeStamp });
      root.setPointerCapture(event.pointerId);
    },
    options,
  );
  root.addEventListener(
    "pointermove",
    event => {
      if (
        !held &&
        !driver &&
        !view.inside &&
        event.pointerType === "mouse" &&
        (active.bodies || active.action)
      ) {
        const box = canvas.getBoundingClientRect();
        root.toggleAttribute("data-hit", target(event, box, scaleFor(box)) !== -1);
      }
      if (grip?.id === event.pointerId) {
        // A little slack, so a hand that only means to go straight does. A thumb swings in an arc, so it takes more to climb.
        const pull = (by: number, full: number, slack: number) => limit((Math.sign(by) * Math.max(0, Math.abs(by) / full - slack)) / (1 - slack), 1);
        pulled = {
          side: pull(event.clientX - grip.x, Math.min(150, grip.width * 0.3), 0.06),
          lift: pull(grip.y - event.clientY, Math.min(130, grip.height * 0.26), 0.2),
        };
        loop.wake();
        return;
      }
      if (!held && driver?.kind === "car" && event.pointerType === "mouse") root.toggleAttribute("data-hit", onWheel(event, canvas.getBoundingClientRect()));
      if (!held || event.pointerId !== held.id) return;
      const dx = event.clientX - held.x;
      const dy = event.clientY - held.y;
      if (!held.moved && Math.hypot(dx, dy) < (event.pointerType === "touch" ? 6 : 3)) return;
      held.moved = true;
      if (view.activity) {
        view.activity.aim(dx / (held.width * 0.4), -dy / (held.height * 0.33));
        held.x = event.clientX;
        held.y = event.clientY;
        loop.wake();
        return;
      }
      const body = rider();
      if (body) {
        // Step from the last position, so the view answers at once after it has met its limit.
        const distance = Math.max(142, held.scale * 12 * reach());
        body.aim(body.target.yaw - dx / distance, body.target.pitch - dy / distance);
        held.x = event.clientX;
        held.y = event.clientY;
        looked = true;
        loop.wake();
        return;
      }
      if (goal.zoom > 1) {
        pan(held.start.x - dx / (held.scale * goal.zoom), held.start.y + dy / (held.scale * goal.zoom));
      } else {
        goal.yaw = held.start.yaw - dx / (held.scale * 7.5 * reach());
        goal.tilt = tilt(held.start.tilt + dy / (held.scale * 28 * reach()));
      }
      flick.add({ x: event.clientX, y: event.clientY, at: event.timeStamp });
      loop.wake();
    },
    options,
  );

  function finish(event: PointerEvent) {
    if (grip?.id === event.pointerId) {
      grip = pulled = undefined;
      loop.wake();
      return;
    }
    if (!held || held.id !== event.pointerId) return;
    const drag = held;
    held = null;
    if (rider()) {
      loop.wake();
      return;
    }
    if (event.type !== "pointerup") return;
    if (view.activity) {
      view.activity.release();
      loop.wake();
      return;
    }
    if (!drag.moved) {
      if (drag.hit === "action") return activate();
      if (drag.hit !== -1) return drive(drag.hit);
      const rect = canvas.getBoundingClientRect();
      zoom(
        (drag.x - rect.left - rect.width / 2) / drag.scale,
        (rect.top + (rect.height * (1 - (view.footer ?? 0))) / 2 - drag.y) / drag.scale,
      );
    } else if (goal.zoom === 1 && !reduced.matches) {
      spin = limit(-flick.velocity(event.timeStamp).x / (drag.scale * 7.5 * reach()), 3.5);
    }
  }

  // A finger the world is using never pages the deck: anywhere on the stage but the scene strip
  // while driving, walking, playing or zoomed in, and a sideways spin of the overview.
  let touch: { id: number; x: number; y: number; owned: boolean; decided: boolean } | null = null;
  root.parentElement?.addEventListener(
    "touchstart",
    event => {
      if (event.touches.length > 1) return;
      const start = event.touches.item(0);
      if (!start) return;
      const target = event.target instanceof Element ? event.target : null;
      const engaged = root.matches("[data-driving], [data-walking], [data-activity], [aria-pressed='true']");
      const onStrip = target?.closest(`.${styles.switcher}`) != null;
      const owned = engaged && !onStrip;
      touch = { id: start.identifier, x: start.clientX, y: start.clientY, owned, decided: owned || onStrip || !root.contains(target) };
    },
    { ...options, passive: true },
  );
  root.parentElement?.addEventListener(
    "touchmove",
    event => {
      if (!touch || !event.cancelable) return;
      // A second finger can turn the view while the first holds the stick or boost; two on the world pinch the page.
      if (grip || braking || (rider() && (stickX || stickY || boostHeld) && held)) return event.preventDefault();
      if (event.touches.length > 1) return;
      const now = event.touches.item(0);
      // Lifting the first of two fingers leaves one that did not start this touch.
      if (!now || now.identifier !== touch.id) return;
      if (!touch.decided) {
        const dx = Math.abs(now.clientX - touch.x);
        const dy = Math.abs(now.clientY - touch.y);
        if (Math.hypot(dx, dy) < 6) return;
        touch.decided = true;
        touch.owned = dx > dy;
      }
      if (touch.owned) event.preventDefault();
    },
    { ...options, passive: false },
  );
  for (const type of ["touchend", "touchcancel"] as const) {
    root.parentElement?.addEventListener(
      type,
      event => {
        if (event.touches.length === 0) touch = null;
      },
      options,
    );
  }
  root.addEventListener("pointerup", finish, options);
  root.addEventListener("pointercancel", finish, options);
  root.addEventListener("lostpointercapture", finish, options);
  root.addEventListener(
    "click",
    event => {
      // WebKit can transfer focus to the scroll container after a touch pointerup.
      if (event.detail) {
        if (driver || walker || view.activity) root.focus({ preventScroll: true });
      } else if (view.activity) {
        view.activity.release();
        loop.wake();
      } else if (!rider()) zoom(0, -2);
    },
    options,
  );
  const steeringKeys = new Set(["arrowright", "arrowleft", "arrowup", "arrowdown", "w", "a", "s", "d", "shift"]);
  const glances = new Set(["q", "e"]);
  for (const place of [root, window])
    place.addEventListener(
      "blur",
      () => {
        release();
        // A view that was held still can have stopped the drawing, and has yet to come back.
        loop.wake();
      },
      options,
    );
  root.addEventListener(
    "keyup",
    event => {
      const key = event.key.toLowerCase();
      keys.delete(key);
      if (key === "shift") boost(boostHeld);
    },
    options,
  );
  root.addEventListener(
    "keydown",
    event => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        // macOS can swallow or rename the keyup of a key held under Command or Option.
        keys.clear();
        boost(boostHeld);
        return;
      }
      if (/^[123]$/.test(event.key) && !event.repeat) return drive(Number(event.key) - 1);
      if (rider()) {
        const key = event.key.toLowerCase();
        if (key !== "escape" && !steeringKeys.has(key) && !(driver?.kind === "car" && glances.has(key))) return;
        event.preventDefault();
        event.stopPropagation();
        if (key === "escape") return overview();
        if (keys.has(key)) return;
        keys.add(key);
        if (key === "shift") boost(boostHeld);
        else loop.wake();
        return;
      }
      const x = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
      const y = Number(event.key === "ArrowUp") - Number(event.key === "ArrowDown");
      if (view.activity) {
        if (event.key === "Escape" || x || y || event.key === " " || event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          if (event.key === "Escape") return overview();
          if (x || y) view.activity.aim(x * 0.055, y * 0.057);
          else if (!event.repeat) view.activity.release();
          loop.wake();
        }
        return;
      }
      if (event.key === "Escape" && goal.zoom > 1) {
        event.preventDefault();
        event.stopPropagation();
        zoom(0, 0);
      }
      if (!x && !y) return;
      event.stopPropagation();
      event.preventDefault();
      spin = 0;
      if (goal.zoom > 1) {
        pan(goal.x + x * 2, goal.y + y * 2);
      } else {
        goal.yaw += (x * Math.PI) / 8;
        goal.tilt = tilt(goal.tilt + y * 0.1);
      }
      loop.wake();
    },
    options,
  );
  reduced.addEventListener(
    "change",
    () => {
      spin = 0;
      loop.wake();
    },
    options,
  );
  // The grid flag returns before the card shrinks. Let the compositor scale until the framing changes.
  const activation = new MutationObserver(syncSurface);
  function syncSurface() {
    activation.disconnect();
    const host = root.closest("[data-flying]") ?? (showing ? null : root.closest("[inert]"));
    staging = !!host;
    if (host) activation.observe(host, { attributes: true, attributeFilter: ["data-flying", "inert"] });
    budget = restingBudget();
    surface?.holdAspect(staging ? FLIGHT_ASPECT_TOLERANCE : 0);
    if (staging) {
      loop.sleep();
      return;
    }
    if (surface?.size && loop.visible) engine?.resize(surface.size, budget);
    loop.wake();
  }
  const unwatch = watchShowcase(root, value => {
    showing = value;
    view.footer = showing || !strip ? 0 : Math.min(0.14, 52 / canvas.clientHeight);
    syncSurface();
  });
  return {
    prepare(scene: Diorama) {
      if (scene !== active && transition?.playState !== "running" && !arrival) engine?.prepare(scene);
    },
    select,
    overview,
    walk,
    board,
    stride,
    activate,
    boost,
    brake,
    dispose() {
      stopTransition();
      unwatch();
      activation.disconnect();
      events.abort();
      loop.stop();
      engine?.dispose();
      rest?.();
      surface?.dispose();
    },
  };
}

type TinyWorldsProps = { scenes?: readonly [Diorama, ...World[]] };

export function TinyWorlds({ scenes = worlds }: TinyWorldsProps) {
  const root = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const controller = useRef<ReturnType<typeof explore> | null>(null);
  const picker = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>({ kind: "overview" });
  const walking = mode.kind === "walk";
  const driver = mode.kind === "drive" ? mode.driver : undefined;
  const roaming = walking || !!driver;
  const steers = driver?.kind === "bike" || driver?.kind === "plane";
  const inCar = driver?.kind === "car";
  const travel = walking ? "walk" : inCar ? "drive" : driver?.kind === "bike" ? "ride" : "fly";
  const faster = walking ? "run" : "boost";
  const score = mode.kind === "activity" ? mode.score : "";
  const back = mode.kind !== "overview";
  const hasPicker = scenes.length > 1;
  const [toggled, setToggled] = useState(false);
  const first = scenes[0];
  const [picked, setPicked] = useState(first.name);
  const [selected, setSelected] = useState(first);
  const shown = useRef(first);
  const latest = useRef(first.name);
  const action = selected.action;
  const hasCar = selected.bodies?.some(body => body.pilot?.kind === "car");
  const canFly = selected.bodies?.some(body => body.pilot?.kind === "plane");
  const label = toggled && action?.reverseLabel ? action.reverseLabel : (action?.label ?? "Take flight");
  const icon = (toggled && action?.reverseIcon) || action?.icon || "m2 10 16-8-6 16-2-7-8-1Zm8 1 8-9";
  useEffect(() => {
    if (!root.current || !canvas.current) return;
    const session = explore(root.current, canvas.current, first, setMode, setToggled, picker.current);
    controller.current = session;
    return () => {
      session.dispose();
      controller.current = null;
    };
  }, [first, hasPicker]);
  useEffect(() => {
    shown.current = selected;
    controller.current?.select(selected);
    centerPicker(picker.current, true);
  }, [selected]);

  function choose(name: string) {
    const world = scenes.find(item => item.name === name);
    if (!world) return;
    latest.current = name;
    setPicked(name);
    // The last pick wins. If its world cannot download, the picker returns to the one on screen.
    openWorld(world).then(
      scene => {
        if (latest.current === name) setSelected(scene);
      },
      () => {
        if (latest.current !== name) return;
        latest.current = shown.current.name;
        setPicked(shown.current.name);
      },
    );
  }

  function prepare(event: React.SyntheticEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element)) return;
    const option = event.target.closest("label")?.control;
    if (!(option instanceof HTMLInputElement)) return;
    const world = scenes.find(item => item.name === option.value);
    // Start the download early. A failure surfaces again when the world is picked.
    if (world) openWorld(world).then(scene => controller.current?.prepare(scene), () => {});
  }

  function moveStick(e: React.PointerEvent<HTMLButtonElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left - box.width / 2,
      y = e.clientY - box.top - box.height / 2;
    const r = box.width * 0.305;
    const length = Math.max(r, Math.hypot(x, y));
    e.currentTarget.style.setProperty("--dx", `${(r * x) / length}px`);
    e.currentTarget.style.setProperty("--dy", `${(r * y) / length}px`);
    controller.current?.stride(x / length, -y / length);
  }
  const sceneAction = <CornerButton label={label} icon={icon} onClick={() => controller.current?.activate(selected)} />;
  return (
    <Stage className={styles.stage} intrinsicHeight="26rem">
      <button
        ref={root}
        className={styles.viewport}
        data-lighting={first.lighting ?? "daylight"}
        type="button"
        disabled
        data-activity={!!score || undefined}
        data-driving={driver?.kind}
        data-walking={walking || undefined}
        aria-busy={picked !== selected.name || undefined}
        aria-label={
          mode.kind === "activity"
            ? mode.instructions
            : inCar
              ? "Drive the flying car. W and S for speed, A and D to steer, up and down arrows to climb. Drag the steering wheel to drive, or anywhere else to look. Q and E to glance aside. Hold Shift to boost. Escape to exit."
              : roaming
                ? `${walking ? `Walk in ${selected.name}` : `${travel === "ride" ? "Ride" : "Fly"} the ${driver?.kind}`}. WASD to ${travel}. Drag or use arrow keys to ${steers ? "steer" : "look"}. Hold Shift to ${faster}. Escape to exit.`
                : `Zoom into ${selected.name}`
        }
        aria-pressed={mode.kind === "zoom"}
        aria-keyshortcuts={
          score
            ? "ArrowLeft ArrowRight ArrowUp ArrowDown Space Enter Escape"
            : inCar
              ? "W A S D ArrowLeft ArrowRight ArrowUp ArrowDown Q E Shift Escape"
              : roaming
                ? "W A S D ArrowLeft ArrowRight ArrowUp ArrowDown Shift Escape"
                : canFly
                  ? "ArrowLeft ArrowRight ArrowUp ArrowDown 1 2 3 Escape"
                  : "ArrowLeft ArrowRight ArrowUp ArrowDown Escape"
        }
      >
        <canvas ref={canvas} aria-hidden="true" />
        {driver && driver.kind !== "car" && <Instruments driver={driver} />}
        <span>WebGL 2 is needed to explore this miniature.</span>
      </button>
      {hasPicker && (
        <div className={styles.switcher}>
          <div ref={picker} className={styles.strip} onPointerOver={prepare} onFocus={prepare}>
            <SegmentedControl
              label="Scene"
              options={scenes.map(scene => scene.name)}
              value={picked}
              onChange={choose}
            />
          </div>
        </div>
      )}
      <div className={styles.toolbar} style={{ "--tint": selected.tint } as React.CSSProperties}>
        {back ? (
          <CornerButton label="Overview" icon="M9 5 4 10l5 5M4 10h12" onClick={() => controller.current?.overview()} />
        ) : (
          (action || canFly) && sceneAction
        )}
        <div className={styles.right}>
          {back && !driver && !score && action && sceneAction}
          {hasCar && !back && (
            <CornerButton
              label="Drive"
              icon="M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-5.3 0a1.7 1.7 0 1 1-3.4 0 1.7 1.7 0 1 1 3.4 0M3.2 9l5.1.6m8.5-.6-5.1.6M10 11.7V17"
              onClick={() => controller.current?.board(selected)}
            />
          )}
          {selected.walk && !back && (
            <CornerButton
              label="Walk"
              icon="M13 3.1a1.4 1.4 0 1 1-2.8 0 1.4 1.4 0 1 1 2.8 0M4.4 10.1 6 7.3l4-1.35 2.36 3.18L16 10m-6-4.05-1.28 5.4 3.82 2.21L14 18m-5.16-6.79L7.3 15.3 4 18"
              onClick={() => controller.current?.walk(selected)}
            />
          )}
          {score && (
            <span className={styles.action} role="status">
              <Glyph d={icon} />
              {score}
            </span>
          )}
        </div>
      </div>
      {mode.kind === "activity" && <div className={styles.hint}>{mode.hint}</div>}
      {roaming && (
        <div className={styles.navigation}>
          {inCar ? (
            <>
              <svg className={styles.coach} viewBox="0 0 80 80" aria-hidden="true">
                <path d={ARROWS} />
              </svg>
              <HoldButton className={styles.brake} label="Hold to brake or reverse" onHold={on => controller.current?.brake(on)}>
                Brake
              </HoldButton>
            </>
          ) : (
            <button
              type="button"
              aria-label={`Drag to ${travel}`}
              className={styles.stick}
              onPointerDown={e => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                root.current?.focus({ preventScroll: true });
                moveStick(e);
              }}
              onPointerMove={e => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) moveStick(e);
              }}
              onLostPointerCapture={e => {
                e.currentTarget.style.removeProperty("--dx");
                e.currentTarget.style.removeProperty("--dy");
                controller.current?.stride(0, 0);
              }}
              onClick={() => root.current?.focus({ preventScroll: true })}
            >
              <svg
                viewBox="0 0 80 80"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={ARROWS} />
              </svg>
            </button>
          )}
          <HoldButton
            className={inCar ? `${styles.boost} ${styles.pedal}` : styles.boost}
            label={`Hold to ${faster}`}
            icon={inCar ? undefined : "M4 5l5 5-5 5M11 5l5 5-5 5"}
            aria-keyshortcuts="Shift"
            onHold={on => controller.current?.boost(on)}
          >
            Boost
          </HoldButton>
          {inCar ? (
            <>
              <span>WASD to drive · ↑↓ to climb · Drag to look</span>
              <span className={styles.touch}>Hold the wheel and slide to fly</span>
            </>
          ) : (
            <span>
              WASD to {travel} · Drag to {steers ? "steer" : "look"} · Shift to {faster}
            </span>
          )}
        </div>
      )}
    </Stage>
  );
}

const ARROWS = "m36 12 4-4 4 4M36 68l4 4 4-4M12 36l-4 4 4 4m56-8 4 4-4 4";

function HoldButton({ onHold, ...props }: CornerProps & { onHold: (on: boolean) => void }) {
  /** The fingers and keys that hold it, which only the last of them lets go. */
  const holding = useRef(new Set<number | string>());
  function hold(by: number | string) {
    holding.current.add(by);
    onHold(true);
  }
  function letGo(...by: (number | string)[]) {
    const held = by.filter(one => holding.current.delete(one)).length > 0;
    if (held && holding.current.size === 0) onHold(false);
  }
  return (
    <CornerButton
      {...props}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        hold(event.pointerId);
      }}
      onPointerUp={event => letGo(event.pointerId)}
      onPointerCancel={event => letGo(event.pointerId)}
      onLostPointerCapture={event => letGo(event.pointerId)}
      onKeyDown={event => {
        if (event.key === " " || event.key === "Enter") hold(event.key);
      }}
      onKeyUp={event => letGo(event.key)}
      onBlur={() => letGo(" ", "Enter")}
    />
  );
}

type CornerProps = React.ComponentPropsWithoutRef<"button"> & { label: string; icon?: string };

function CornerButton({ label, icon, className, children, ...props }: CornerProps) {
  return (
    <button
      {...props}
      type="button"
      className={className ? `${styles.action} ${className}` : styles.action}
      aria-label={label}
      title={label}
    >
      {icon ? <Glyph d={icon} /> : children}
    </button>
  );
}

function Glyph({ d }: { d: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}
