import { fieldRide, isAir } from "./carField";
import type { Shot } from "./framing";
import { dot, minus, type V } from "./maths";
import type { Settings } from "./views";
import type { Filament } from "./vortexFilaments";

/** How far from a dot a tap still finds it. */
const REACH = 24;

type Sighted = { name: string; spin: number; turn: number; spots: { x: number; y: number }[]; peak: number; near: number };

/** Marks each vortex with a dot near where it forms, on the side facing the camera. Tapping a dot opens its name, one at a time. Dots go in `tags`, over the canvas. */
export function vortexLabels(canvas: HTMLCanvasElement, tags: HTMLElement) {
  let placed = "[]";
  let shown: { name: string; spin: number; turn: number; x: number; y: number; flip: boolean; peak: string }[] = [];
  let open: string | undefined;
  // Rays through the bodywork find what is in sight, so a still view keeps what they found.
  let lookedFrom = "",
    lookedAt: Filament[] | undefined,
    wanted: Sighted[] = [];
  const dots = new Map<string, HTMLButtonElement>();
  // A lost WebGL context builds this again over the same layer.
  tags.replaceChildren();
  function toggle(name?: string) {
    open = name === open ? undefined : name;
    for (const [key, dot] of dots) dot.setAttribute("aria-expanded", String(key === open));
  }
  // The canvas takes every press, so a drag may start on a dot. Clicks here come from the keyboard.
  function dotFor(name: string) {
    const made = dots.get(name);
    if (made) return made;
    const dot = document.createElement("button");
    dot.type = "button";
    dot.setAttribute("aria-expanded", "false");
    dot.addEventListener("click", () => toggle(name));
    const pill = document.createElement("span");
    pill.append(document.createElement("i"), document.createElement("b"), document.createElement("span"));
    dot.append(pill);
    tags.append(dot);
    dots.set(name, dot);
    return dot;
  }
  /** Where the layer is on the page, and its scale there: a small screen shows the whole stage scaled down. */
  function onPage() {
    const { left, top, width } = tags.getBoundingClientRect();
    return { left, top, scale: width / tags.offsetWidth || 1 };
  }
  function near(clientX: number, clientY: number) {
    if (!tags.offsetWidth) return;
    const { left, top, scale } = onPage();
    let found: string | undefined;
    let closest = REACH;
    for (const { name, x, y } of shown) {
      const away = Math.hypot(clientX - left - x * scale, clientY - top - y * scale);
      if (away > closest) continue;
      closest = away;
      found = name;
    }
    return found;
  }
  /** The vortices the bodywork leaves in view and the open places for their dots, the ones to name first at the front. */
  function inSight(state: Settings, shot: Shot, filaments: Filament[], field: Uint32Array, w: number, h: number) {
    const wanted: Sighted[] = [];
    const named = new Set<string>();
    const side = shot.eye[2] < 0 ? -1 : 1;
    const ground = state.ride / 1000 - fieldRide / 1000;
    // Whether the bodywork leaves a clear line from a point to the camera.
    function seen(at: V) {
      const toward = minus(shot.eye, at);
      const range = Math.hypot(...toward);
      const ray = toward.map(v => v / range) as V;
      for (let d = 0.08; d < 2; d += 0.05)
        if (!isAir(field, at[0] + ray[0] * d, at[1] + ray[1] * d - ground, at[2] + ray[2] * d)) return false;
      return true;
    }
    for (const { name, spin, points } of filaments) {
      if (named.has(name)) continue;
      // Open spots along the vortex, nearest its source first.
      const spots: { x: number; y: number }[] = [];
      let near = Infinity;
      for (let p = 36; p < points.length && spots.length < 12; p += 12) {
        const at: V = [points[p]!, points[p + 1]!, points[p + 2]! * side];
        if (points[p + 5]! < 0.7 || !seen(at)) continue;
        const offset = minus(at, shot.eye);
        const depth = dot(offset, shot.forward);
        if (depth < 0.2) continue;
        near = Math.min(near, depth);
        spots.push({
          x: ((shot.scale * dot(offset, shot.across)) / (depth * shot.aspect) / 2 + 0.5) * w,
          y: (0.5 - (shot.scale * dot(offset, shot.up)) / depth / 2) * h,
        });
      }
      if (!spots.length) continue;
      named.add(name);
      let peak = 0;
      for (let i = 4; i < points.length; i += 6) peak = Math.max(peak, points[i]!);
      // The turn as this camera sees it. Colours keep the sense from behind.
      const turn = spin * side * (shot.forward[0] < 0 ? 1 : -1);
      wanted.push({ name, spin: spin * side, turn, spots, peak: (peak * state.speed) / 3.6, near });
    }
    // The strongest first, and of two alike the one closer to the camera.
    wanted.sort((a, b) => b.peak / b.near ** 2 - a.peak / a.near ** 2);
    return wanted;
  }
  function place(state: Settings, shot: Shot, filaments: Filament[], field?: Uint32Array) {
    if (!filaments.length) {
      if (open) toggle();
      if (!shown.length) return;
    }
    const { clientWidth: w, clientHeight: h, offsetTop } = canvas;
    // Names keep clear of the readouts and controls over the model.
    const frame = onPage();
    const boxes = Array.from(
      tags.parentElement!.querySelectorAll("[data-overlay]"),
      panel => {
        const { left, top, width, height } = panel.getBoundingClientRect();
        const half = height / 2 / frame.scale;
        return {
          x: (left - frame.left) / frame.scale,
          y: (top - frame.top) / frame.scale + half - offsetTop,
          width: width / frame.scale,
          reach: half + 12,
        };
      },
    );
    const view = [shot.eye, shot.forward, shot.scale, shot.aspect, state.ride, state.speed, w, h].join();
    if (view !== lookedFrom || filaments !== lookedAt) {
      lookedFrom = view;
      lookedAt = filaments;
      wanted = inSight(state, shot, filaments, field!, w, h);
    }
    const limit = w < 700 ? 6 : 18;
    const next: typeof shown = [];
    for (const { name, spin, turn, spots, peak } of wanted) {
      if (next.length >= limit) break;
      const width = 6.4 * name.length + 48;
      const fits = (x: number, y: number, left: number) =>
        x > 16 && x < w - 16 && y > 0.2 * h && y < 0.86 * h && left >= 8 && left + width <= w - 8 &&
        !boxes.some(b => Math.abs(b.y - y) < b.reach && left < b.x + b.width + 8 && b.x < left + width + 8);
      for (const { x, y } of spots) {
        if (next.some(dot => Math.hypot(dot.x - x, dot.y - offsetTop - y) < REACH)) continue;
        const left = [x + 8, x - 8 - width].find(edge => fits(x, y, edge));
        if (left === undefined) continue;
        next.push({
          name,
          spin,
          turn,
          x: Math.round(x),
          y: Math.round(y + offsetTop),
          flip: left < x,
          peak: peak.toFixed(peak < 10 ? 1 : 0),
        });
        break;
      }
    }
    const key = JSON.stringify(next);
    if (key === placed) return;
    placed = key;
    shown = next;
    for (const at of shown) {
      const dot = dotFor(at.name);
      dot.style.transform = `translate(${at.x}px,${at.y}px)`;
      dot.dataset.spin = at.spin > 0 ? "ccw" : "cw";
      dot.toggleAttribute("data-flip", at.flip);
      dot.setAttribute("aria-label", `${at.name} vortex, ${at.peak} m²/s`);
      const [turn, name, value] = Array.from(dot.firstElementChild!.children);
      turn!.textContent = at.turn > 0 ? "↺" : "↻";
      name!.textContent = at.name;
      value!.textContent = at.peak;
    }
    const names = new Set(shown.map(({ name }) => name));
    for (const [name, dot] of dots) dot.hidden = !names.has(name);
  }
  return {
    place,
    /** Whether a dot is within reach of a point on the page. */
    near: (x: number, y: number) => near(x, y) !== undefined,
    /** Opens the name of the dot within reach, or closes the open one. */
    tap(x: number, y: number) {
      const name = near(x, y);
      toggle(name);
      return name;
    },
  };
}
