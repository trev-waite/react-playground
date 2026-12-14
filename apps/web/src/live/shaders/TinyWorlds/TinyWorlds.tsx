import { useEffect, useRef, useState } from "react";
import { SegmentedControl } from "@/live/controls/SegmentedControl/SegmentedControl";
import { person } from "./person";
import { roomCamera } from "./interior";
import { Instruments } from "./Instruments";
import { pick, pilot, type Cockpit } from "./pilot";
import { Stage } from "@/live/kit/Stage/Stage";
import { createFlick } from "@/live/kit/flick";
import { startGlCanvas, type GlCanvas } from "@/live/kit/glCanvas";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { renderer } from "./render";
import { actionClock, openingView, viewScale, type Camera, type Diorama } from "./scene";
import { worlds } from "./worlds";
import styles from "./TinyWorlds.module.css";

const limit = (n: number, max: number) => Math.max(-max, Math.min(max, n));
const FLIGHT_ASPECT_TOLERANCE = 0.02;
/** Most pixels the scene is drawn at before the canvas scales it, by how much of the GPU it may take. */
const PIXELS = { full: 2_100_000, slow: 1_200_000, least: 600_000, flight: 180_000 };

type Mode =
  | { kind: "overview" | "zoom" | "walk" }
  | { kind: "drive"; driver: Cockpit }
  | { kind: "tour"; room: number }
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
  let engine: ReturnType<typeof renderer> = null;
  let surface: GlCanvas | null = null;
  let budget = PIXELS.full;
  let slowFrames = 0;
  let continuous = false;
  let idleTime = 0;

  function adjustResolution(busy: boolean, delta: number) {
    if (!surface?.size || !engine) return;
    let next = budget;
    // Ignore the intentional wait between idle frames, including the first frame of a drag.
    if (busy && continuous && !reduced.matches) {
      const threshold = budget === PIXELS.full ? 25 : 42;
      slowFrames = Math.max(0, slowFrames + (delta > threshold ? 1 : -2));
      if (slowFrames >= 12) {
        next = budget === PIXELS.full ? PIXELS.slow : PIXELS.least;
        slowFrames = 0;
      }
    } else slowFrames = 0;
    continuous = busy;
    idleTime = busy ? 0 : idleTime + delta;
    if (idleTime > 480 || reduced.matches) next = showing ? PIXELS.least : PIXELS.full;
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
  const paths = new Map<number, Cockpit>();
  function advanceTraffic(dt: number) {
    seconds += dt;
    for (const path of paths.values()) if (path !== driver) path.advance(dt, 0, 0, reduced.matches);
  }
  const keys = new Set<string>();
  const axis = (a: string, b: string) => Number(keys.has(a)) - Number(keys.has(b));
  let boostHeld = false;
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
      if (!engine || staging) return;
      const dt = Math.min(delta / 1000, 0.1);
      if (driver) {
        const x = stickX + Number(keys.has("right")) - Number(keys.has("left"));
        const y = stickY + Number(keys.has("up")) - Number(keys.has("down"));
        const fast = boostHeld || keys.has("shift");
        if (!reduced.matches || x || y || fast) {
          advanceTraffic(dt);
          driver.advance(dt, x, y, reduced.matches, fast);
        }
        adjustResolution(true, delta);
        engine.paint(view, seconds, true, driver, 0, paths);
        return !reduced.matches || !!x || !!y || fast;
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
      if (walker) {
        const { yaw, pitch } = walker.target;
        walker.aim(yaw + dt * 1.95 * axis("arrowleft", "arrowright"), pitch + dt * 1.23 * axis("arrowup", "arrowdown"));
        moving = walker.advance(
          dt,
          reduced.matches,
          stickX + axis("d", "a"),
          stickY + axis("w", "s"),
          keys.has("shift"),
        );
      } else moving = view.inside?.advance(dt, reduced.matches || !!held?.moved) ?? false;
      const ease = 1 - Math.exp(-dt * 11);
      for (const key of ["x", "y", "yaw", "tilt", "zoom"] as const) {
        const diff = goal[key] - view[key];
        if (!diff) continue;
        moving = true;
        const direct = held?.moved && key !== "zoom";
        view[key] = direct || reduced.matches || Math.abs(diff) < 0.0001 ? goal[key] : view[key] + diff * ease;
      }
      clock.advance(dt, reduced.matches);
      adjustResolution(!showing && (moving || !!held || clock.active), delta);
      engine.paint(view, seconds, moving, undefined, clock.value, paths);
      if (walker && (stickX || stickY || keys.size || held?.moved) && !root.hasAttribute("data-moved"))
        root.dataset.moved = "";
      if (playing || (walker && (moving || keys.size || stickX || stickY))) return true;
      if (reduced.matches) return;
      if (showing) return 28;
      if (moving || held || clock.active) return true;
      if (active.animate || active.bodies?.length) return 28;
    },
    {
      initiallyVisible: false,
      onVisibleChange(visible) {
        if (!visible || surface) return;
        surface = startGlCanvas(canvas, {
          maxDpr: 2,
          build(gl) {
            engine = renderer(gl, active);
            return !!engine;
          },
          resize(size) {
            if (!engine) return;
            delete root.dataset.unavailable;
            root.disabled = false;
            view.footer = showing || !strip ? 0 : Math.min(0.14, 52 / size.height);
            if (!showing) centerPicker(strip, false);
            engine.resize(size, budget);
            if (loop.visible) engine.paint(view, seconds, staging, driver, clock.value, paths);
            if (!staging) loop.wake();
          },
          lost() {
            engine = null;
            root.disabled = true;
            root.dataset.unavailable = "";
            loop.sleep();
          },
        });
        if (!surface) root.dataset.unavailable = "";
        else if (staging) surface.holdAspect(FLIGHT_ASPECT_TOLERANCE);
      },
    },
  );

  function boost(held: boolean) {
    boostHeld = held;
    root.toggleAttribute("data-boost", held || keys.has("shift"));
    loop.wake();
  }

  function release() {
    boostHeld = false;
    delete root.dataset.boost;
    keys.clear();
    held = null;
    stickX = stickY = 0;
  }

  let pendingWalk = false;
  function walk(scene = active) {
    if (scene !== active) {
      pendingWalk = true;
      return;
    }
    if (!active.walk || driver || room >= 0 || view.activity) return;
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
  function stride(x: number, y: number) {
    if (!walker) return;
    stickX = x;
    stickY = y;
    loop.wake();
  }
  function drive(index: number) {
    const body = active.bodies?.[index];
    if (view.inside || (index >= 0 && !body?.pilot)) return;
    release();
    delete root.dataset.hit;
    spin = 0;
    if (driver && index < 0) clock.land(reduced.matches);
    driver = undefined;
    if (body) {
      driver = paths.get(index) ?? pilot(body, index, seconds);
      if (!body.pilot?.airspace) paths.set(index, driver);
      driver.startLap();
    }
    if (driver) onMode({ kind: "drive", driver });
    else orbitMode();
    if (!reduced.matches) canvas.animate([{ opacity: 0.36 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
    root.focus({ preventScroll: true });
    loop.wake();
  }

  let room = -1;
  let pendingRoom = -1;
  function visit(index: number, scene = active) {
    if (scene !== active) {
      pendingRoom = index;
      return;
    }
    const tour = active.interior;
    if (!tour || walker || driver || view.activity) return;
    release();
    delete root.dataset.hit;
    spin = 0;
    room = index < 0 ? -1 : index % tour.views.length;
    view.inside = room < 0 ? undefined : roomCamera(tour.views[room]!);
    if (room >= 0) onMode({ kind: "tour", room });
    else orbitMode();
    if (!reduced.matches) canvas.animate([{ opacity: 0.31 }, { opacity: 1 }], { duration: 315, easing: "ease-out" });
    root.focus({ preventScroll: true });
    loop.wake();
  }

  function overview() {
    if (driver) return drive(-1);
    if (walker) return walk();
    if (room >= 0) return visit(-1);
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
  function select(next: Diorama) {
    pendingRoom = -1;
    pendingWalk = false;
    pendingAction = false;
    if (transition) {
      transition.onfinish = null;
      transition.cancel();
    }
    if (next === active) return;
    room = -1;
    view.activity = undefined;
    report();
    if (!walker) {
      view.inside = undefined;
      onMode({ kind: "overview" });
    }
    release();
    driver = undefined;
    function enter() {
      delete root.dataset.hit;
      paths.clear();
      active = next;
      clock = actionClock(next);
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
      engine?.load(next);
      if (loop.visible) engine?.paint(view, seconds, false);
      if (pendingWalk) walk();
      else if (pendingRoom >= 0) visit(pendingRoom);
      if (pendingAction) {
        pendingAction = false;
        activate();
      }
      loop.wake();
    }
    if (reduced.matches || !loop.visible || !engine) return enter();
    engine.prepare(next);
    const away = { opacity: 0, transform: "scale(.97)" };
    transition = root.animate([{ opacity: 1, transform: "scale(1)" }, away], { duration: 140, easing: "ease-in" });
    transition.onfinish = () => {
      enter();
      transition = root.animate([away, { opacity: 1, transform: "scale(1)" }], {
        duration: 320,
        easing: "cubic-bezier(.18,.76,.22,1)",
      });
    };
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
    goal.zoom = closer ? 2.35 : 1;
    orbitMode();
    pan(closer ? x : 0, closer ? y : 0);
    root.setAttribute("aria-pressed", String(closer));
    loop.wake();
  }

  function scaleFor(box: DOMRect) {
    return engine?.scaleFor(box.width, box.height, view) ?? viewScale(box.width, box.height, active);
  }

  function target(event: PointerEvent, box: DOMRect, scale: number) {
    if (driver || view.inside || (!active.bodies && !active.action && !active.interior)) return -1;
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
      if (event.button !== 0 || held || (!event.isPrimary && !((driver || walker) && event.pointerType === "touch")))
        return;
      // WebKit blurs a focused button on mousedown, cancelling the captured drag.
      if (event.pointerType === "mouse") {
        event.preventDefault();
        root.focus({ preventScroll: true });
      }
      spin = 0;
      const box = canvas.getBoundingClientRect();
      const scale = scaleFor(box);
      held = {
        hit: target(event, box, scale),
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        scale,
        width: box.width,
        height: box.height,
        start: view.inside ? { ...view, yaw: view.inside.target.yaw, tilt: view.inside.target.pitch } : { ...view },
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
        (active.bodies || active.action || active.interior)
      ) {
        const box = canvas.getBoundingClientRect();
        root.toggleAttribute("data-hit", target(event, box, scaleFor(box)) !== -1);
      }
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
      if (driver) {
        const reach = Math.max(48, Math.min(96, held.scale * 8));
        stickX = limit(dx / reach, 1);
        stickY = limit(-dy / reach, 1);
        loop.wake();
        return;
      }
      if (view.inside) {
        const distance = Math.max(142, held.scale * 12);
        view.inside.aim(held.start.yaw + dx / distance, held.start.tilt + dy / distance);
      } else if (goal.zoom > 1) {
        pan(held.start.x - dx / (held.scale * goal.zoom), held.start.y + dy / (held.scale * goal.zoom));
      } else {
        goal.yaw = held.start.yaw - dx / (held.scale * 7.5);
        goal.tilt = tilt(held.start.tilt + dy / (held.scale * 28));
      }
      flick.add({ x: event.clientX, y: event.clientY, at: event.timeStamp });
      loop.wake();
    },
    options,
  );

  function finish(event: PointerEvent) {
    if (!held || held.id !== event.pointerId) return;
    const drag = held;
    held = null;
    if (driver) {
      stickX = stickY = 0;
      return;
    }
    if (event.type !== "pointerup" || walker) return;
    if (view.activity) {
      view.activity.release();
      loop.wake();
      return;
    }
    if (view.inside) {
      if (!drag.moved) visit(room + 1);
      return;
    }
    if (!drag.moved) {
      if (drag.hit === "interior") return visit(0);
      if (drag.hit === "action") return activate();
      if (drag.hit !== -1) return drive(drag.hit);
      const rect = canvas.getBoundingClientRect();
      zoom(
        (drag.x - rect.left - rect.width / 2) / drag.scale,
        (rect.top + (rect.height * (1 - (view.footer ?? 0))) / 2 - drag.y) / drag.scale,
      );
    } else if (goal.zoom === 1 && !reduced.matches) {
      spin = limit(-flick.velocity(event.timeStamp).x / (drag.scale * 7.5), 3.5);
    }
  }

  // A second finger can turn the view while the first holds the walk pad or throttle.
  root.parentElement?.addEventListener(
    "touchmove",
    event => {
      const navigating = walker && (stickX || stickY);
      if ((navigating || (driver && boostHeld)) && held && event.cancelable) event.preventDefault();
    },
    { ...options, passive: false },
  );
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
      } else if (walker) walk();
      else if (driver) drive(-1);
      else if (view.inside) visit(room + 1);
      else zoom(0, -2);
    },
    options,
  );
  const directions: Record<string, string> = {
    arrowright: "right",
    arrowleft: "left",
    arrowup: "up",
    arrowdown: "down",
    d: "right",
    a: "left",
    w: "up",
    s: "down",
  };
  root.addEventListener("blur", release, options);
  window.addEventListener("blur", release, options);
  root.addEventListener(
    "keyup",
    event => {
      if (walker) {
        keys.delete(event.key.toLowerCase());
        return;
      }
      keys.delete(directions[event.key.toLowerCase()] ?? "");
      if (event.key === "Shift" && keys.delete("shift")) boost(boostHeld);
    },
    options,
  );
  root.addEventListener(
    "keydown",
    event => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (walker) {
        const key = event.key.toLowerCase();
        if (key === "escape" || directions[key] || key === "shift") {
          event.preventDefault();
          event.stopPropagation();
          if (key === "escape") return walk();
          if (!keys.has(key)) {
            keys.add(key);
            loop.wake();
          }
        }
        return;
      }
      if (/^[123]$/.test(event.key) && !event.repeat) return drive(Number(event.key) - 1);
      if (driver) {
        if (event.key === "Shift" && !event.repeat) {
          keys.add("shift");
          boost(boostHeld);
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          return drive(-1);
        }
        const direction = directions[event.key.toLowerCase()];
        if (direction) {
          event.preventDefault();
          event.stopPropagation();
          keys.add(direction);
          loop.wake();
        }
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
      if (view.inside) {
        if (event.key === "Escape" || x || y) {
          event.preventDefault();
          event.stopPropagation();
          if (event.key === "Escape") return visit(-1);
          const aim = view.inside.target;
          view.inside.aim(aim.yaw - x * 0.227, aim.pitch + y * 0.134);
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
    budget = staging ? PIXELS.flight : showing ? PIXELS.least : PIXELS.full;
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
      if (scene !== active && transition?.playState !== "running") engine?.prepare(scene);
    },
    select,
    overview,
    walk,
    stride,
    visit,
    activate,
    boost,
    dispose() {
      transition?.cancel();
      unwatch();
      activation.disconnect();
      events.abort();
      loop.stop();
      engine?.dispose();
      surface?.dispose();
    },
  };
}

type TinyWorldsProps = { scenes?: readonly [Diorama, ...Diorama[]] };

export function TinyWorlds({ scenes = worlds }: TinyWorldsProps) {
  const root = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const controller = useRef<ReturnType<typeof explore> | null>(null);
  const picker = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>({ kind: "overview" });
  const walking = mode.kind === "walk";
  const room = mode.kind === "tour" ? mode.room : -1;
  const driver = mode.kind === "drive" ? mode.driver : undefined;
  const score = mode.kind === "activity" ? mode.score : "";
  const back = mode.kind !== "overview";
  const hasPicker = scenes.length > 1;
  const [toggled, setToggled] = useState(false);
  const [index, setIndex] = useState(0);
  const first = scenes[0];
  const selected = scenes[index] ?? first;
  const views = selected.interior?.views;
  const inside = views?.[room];
  const action = selected.action;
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
    controller.current?.select(selected);
    centerPicker(picker.current, true);
  }, [selected]);

  function prepare(event: React.SyntheticEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element)) return;
    const option = event.target.closest("label")?.control;
    if (!(option instanceof HTMLInputElement)) return;
    const scene = scenes.find(item => item.name === option.value);
    if (scene) controller.current?.prepare(scene);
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
        data-inside={inside?.name}
        aria-label={
          mode.kind === "activity"
            ? mode.instructions
            : walking
              ? `Walk in ${selected.name}. WASD to move. Drag or use arrow keys to look. Hold Shift to run. Escape to exit.`
              : inside
                ? `${inside.name}. Drag or use arrows to look around. Tap for next view. Escape to exit.`
                : driver
                  ? `Control ${driver.kind} with arrow keys or drag. Hold Shift to boost. Escape to exit.`
                  : `Zoom into ${selected.name}`
        }
        aria-pressed={mode.kind === "zoom"}
        aria-keyshortcuts={
          score
            ? "ArrowLeft ArrowRight ArrowUp ArrowDown Space Enter Escape"
            : walking
              ? "W A S D ArrowLeft ArrowRight ArrowUp ArrowDown Escape"
              : canFly
                ? "ArrowLeft ArrowRight ArrowUp ArrowDown 1 2 3 Escape"
                : "ArrowLeft ArrowRight ArrowUp ArrowDown Escape"
        }
      >
        <canvas ref={canvas} aria-hidden="true" />
        {driver && <Instruments driver={driver} />}
        <span>WebGL 2 is needed to explore this miniature.</span>
      </button>
      {hasPicker && (
        <div className={styles.switcher}>
          <div ref={picker} className={styles.strip} onPointerOver={prepare} onFocus={prepare}>
            <SegmentedControl
              label="Scene"
              options={scenes.map(scene => scene.name)}
              defaultValue={first.name}
              onChange={name => setIndex(scenes.findIndex(scene => scene.name === name))}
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
          {views && !back && (
            <CornerButton
              label="Step inside"
              icon="M9 5V3h8v14H9v-2M3 10h9M8 6l4 4-4 4"
              onClick={() => controller.current?.visit(0, selected)}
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
          {driver && (
            <CornerButton
              className={styles.boost}
              label="Hold to boost"
              icon="M3 5l5 5-5 5M10 5l5 5-5 5"
              aria-keyshortcuts="Shift"
              onPointerDown={event => {
                if (event.button !== 0) return;
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                controller.current?.boost(true);
              }}
              onPointerUp={() => controller.current?.boost(false)}
              onPointerCancel={() => controller.current?.boost(false)}
              onLostPointerCapture={() => controller.current?.boost(false)}
              onKeyDown={event => {
                if (event.key === " " || event.key === "Enter") controller.current?.boost(true);
              }}
              onKeyUp={() => controller.current?.boost(false)}
              onBlur={() => controller.current?.boost(false)}
            />
          )}
        </div>
      </div>
      {mode.kind === "activity" && <div className={styles.hint}>{mode.hint}</div>}
      {walking && (
        <div className={styles.navigation}>
          <button
            type="button"
            aria-label="Drag to walk"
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
              <path d="m36 12 4-4 4 4M36 68l4 4 4-4M12 36l-4 4 4 4m56-8 4 4-4 4" />
            </svg>
          </button>
          <span>WASD to move · Drag to look</span>
        </div>
      )}
      {inside && views && views.length > 1 && (
        <div className={styles.tour}>
          {[-1, 1].map(dir => (
            <button
              type="button"
              key={dir}
              aria-label={dir < 0 ? "Previous view" : "Next view"}
              onClick={() => controller.current?.visit(room + views.length + dir)}
            >
              <svg
                viewBox="0 0 16 16"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={dir < 0 ? "M10 4l-4 4 4 4" : "M6 4l4 4-4 4"} />
              </svg>
            </button>
          ))}
          <span aria-live="polite">{inside.name}</span>
        </div>
      )}
    </Stage>
  );
}

type CornerProps = Omit<React.ComponentPropsWithoutRef<"button">, "children"> & { label: string; icon: string };

function CornerButton({ label, icon, className, ...props }: CornerProps) {
  return (
    <button
      {...props}
      type="button"
      className={className ? `${styles.action} ${className}` : styles.action}
      aria-label={label}
      title={label}
    >
      <Glyph d={icon} />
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
