import { isAir } from "./carField";
import type { Shot } from "./framing";
import { dot, minus, type V } from "./maths";
import { fieldRide } from "./surfacePressure";
import type { Settings } from "./views";
import type { Filament } from "./vortexFilaments";

/** Names each vortex near where it forms, on the side facing the camera. Labels go in `tags`, over the canvas. */
export function vortexLabels(canvas: HTMLCanvasElement, tags: HTMLElement) {
  let placed = "[]";
  return (state: Settings, shot: Shot, filaments: Filament[], field?: Uint32Array) => {
    if (!filaments.length && placed === "[]") return;
    const { clientWidth: w, clientHeight: h, offsetTop } = canvas;
    const names = new Set<string>();
    // Labels keep clear of the readouts and controls over the model.
    const frame = tags.getBoundingClientRect();
    const boxes = Array.from(
      tags.parentElement!.querySelectorAll("[data-overlay]"),
      panel => {
        const { left, top, width, height } = panel.getBoundingClientRect();
        return { x: left - frame.left, y: top - frame.top + height / 2 - offsetTop, width, reach: height / 2 + 16 };
      },
    );
    const wanted = [];
    const side = shot.eye[2] < 0 ? -1 : 1;
    const ground = state.ride / 1000 - fieldRide / 1000;
    // Whether the bodywork leaves a clear line from a point to the camera.
    function seen(at: V) {
      const toward = minus(shot.eye, at);
      const range = Math.hypot(...toward);
      const ray = toward.map(v => v / range) as V;
      for (let d = 0.08; d < 2; d += 0.05)
        if (!isAir(field!, at[0] + ray[0] * d, at[1] + ray[1] * d - ground, at[2] + ray[2] * d)) return false;
      return true;
    }
    for (const { name, spin, points } of filaments) {
      if (names.has(name)) continue;
      // Open spots along the vortex, nearest its source first.
      const spots: { x: number; y: number }[] = [];
      for (let p = 24; p < points.length && spots.length < 6; p += 12) {
        const at: V = [points[p]!, points[p + 1]!, points[p + 2]! * side];
        if (points[p + 5]! < 0.7 || !seen(at)) continue;
        const offset = minus(at, shot.eye);
        const depth = dot(offset, shot.forward);
        if (depth < 0.2) continue;
        spots.push({
          x: ((shot.scale * dot(offset, shot.across)) / (depth * shot.aspect) / 2 + 0.5) * w,
          y: (0.5 - (shot.scale * dot(offset, shot.up)) / depth / 2) * h,
        });
      }
      if (!spots.length) continue;
      names.add(name);
      let peak = 0;
      for (let i = 4; i < points.length; i += 6) peak = Math.max(peak, points[i]!);
      // The turn as this camera sees it. Colours keep the sense from behind.
      const turn = spin * side * (shot.forward[0] < 0 ? 1 : -1);
      wanted.push({ name, spin: spin * side, turn, spots, peak: (peak * state.speed) / 3.6 });
    }
    wanted.sort((a, b) => b.peak - a.peak);
    const limit = w < 700 ? 4 : 12;
    const shown = [];
    for (const { name, spin, turn, spots, peak } of wanted) {
      if (shown.length >= limit) break;
      const width = 6.4 * name.length + 92;
      for (const { x, y } of spots) {
        const left = x + 14 + width > w - 8 ? x - 14 - width : x + 14;
        if (x < 16 || x > w - 16 || y < 0.2 * h || y > 0.8 * h || left < 8) continue;
        if (boxes.some(b => Math.abs(b.y - y) < b.reach && left < b.x + b.width + 8 && b.x < left + width + 8)) continue;
        boxes.push({ x: left, y, width, reach: 28 });
        shown.push({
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
    const next = JSON.stringify(shown);
    if (next === placed) return;
    placed = next;
    while (tags.childElementCount < shown.length) {
      const tag = document.createElement("div");
      const pill = document.createElement("p");
      pill.append(document.createElement("i"), document.createElement("b"), document.createElement("span"));
      tag.append(pill);
      tags.append(tag);
    }
    for (const [i, tag] of Array.from(tags.children).entries()) {
      const at = shown[i];
      (tag as HTMLElement).hidden = !at;
      if (!at) continue;
      (tag as HTMLElement).style.transform = `translate(${at.x}px,${at.y}px)`;
      (tag as HTMLElement).dataset.spin = at.spin > 0 ? "ccw" : "cw";
      (tag as HTMLElement).toggleAttribute("data-flip", at.flip);
      const [turn, name, value] = Array.from(tag.firstElementChild!.children);
      turn!.textContent = at.turn > 0 ? "↺" : "↻";
      name!.textContent = at.name;
      value!.textContent = at.peak + " m²/s";
    }
  };
}
