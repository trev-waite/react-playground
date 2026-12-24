import { visibleLoop } from "@/live/kit/visibleLoop";
import type { Selection } from "./clip";

// Dots keep a fixed address in the stream: `across` runs between the handles, `down` from the zoomed
// wave (0) to the selection (1). Moving the selection only bends the stream they sit in.
type Dot = { across: number; down: number; rank: number; stray: number };

export const TONES = 5;
/** Dots darken together in this many groups as playback passes them. */
export const STEPS = 40;
// One small patch is scattered and repeated across, which costs a sixteenth of scattering it all.
const PATCHES = 4;
const PATCH_DOTS = 250;
const CANDIDATES = 8;
// A patch is about this much wider than tall on screen.
const ASPECT = 1.25;
// The grips sit outside the selection, so the stream lands a little wider than the range itself.
const GRIP = 0.035;
const SETTLE_MS = 120;
// How far, as a share of the clip, neighbouring dots disagree about when the playhead reaches them.
const DITHER = 0.16;
// How much of the clip one step takes to darken.
const FADE = 0.125;
/** The stream's drawing box, across and down: fine enough that a dot never visibly steps. */
export const GRID = [10_000, 1000] as const;

// Each new dot takes the emptiest of a few seeded spots. Any leading run of the list is then evenly
// spread but never in rows, so a region can thin out by dropping its highest ranks. Distances wrap,
// so patches meet without a seam and no dots line up along the borders.
function scatter(): Dot[] {
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const patch: { across: number; down: number }[] = [];
  for (let i = 0; i < PATCH_DOTS; i++) {
    let best = { across: 0, down: 0 };
    let widest = -1;
    for (let j = 0; j < CANDIDATES; j++) {
      const across = random();
      const down = random();
      let nearest = Infinity;
      for (const dot of patch) {
        const dx = Math.abs(dot.across - across);
        const dy = Math.abs(dot.down - down);
        nearest = Math.min(nearest, (Math.min(dx, 1 - dx) * ASPECT) ** 2 + Math.min(dy, 1 - dy) ** 2);
        if (nearest <= widest) break;
      }
      if (nearest <= widest) continue;
      widest = nearest;
      best = { across, down };
    }
    patch.push(best);
  }
  return patch.flatMap(({ across, down }, i) => Array.from({ length: PATCHES }, (_, copy) => ({
    across: (across + copy) / PATCHES,
    down,
    rank: (i + copy / PATCHES) / PATCH_DOTS,
    stray: random() - 0.5,
  })));
}

const dots = scatter();

function smooth(from: number, to: number, value: number) {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/**
 * One path per tone, faintest first, for each step of playback, in a `GRID` box whose whole numbers are far
 * quicker to write out than decimals, hundreds of times a frame. `trail` is where the
 * selection was a moment ago: the stream's foot stays on the handles while its middle catches up.
 */
export function stream(range: Selection, trail = range, steps = STEPS): string[] {
  const paths = Array.from({ length: steps * TONES }, () => "");
  const turn = (trail.start + trail.end) * 5;
  for (const { across, down, rank, stray } of dots) {
    const foot = down * down;
    const start = trail.start + (range.start - trail.start) * foot - GRIP;
    const end = trail.end + (range.end - trail.end) * foot + GRIP;
    const free = Math.sin(down * Math.PI);
    const curl = Math.sin(across * 9 + down * 4 + turn) + Math.sin(across * 17 - down * 6 - turn * 0.7) * 0.6;
    const bend = smooth(0.02, 0.98, down + (curl * 0.07 + stray * 0.16) * free);
    const width = 1 + (end - start - 1) * bend;
    const x = start * bend + across * width + curl * free * 0.022 * (0.3 + width);
    const y = 0.02 + down * 0.94 + Math.sin(across * 13 + turn * 0.8) * free * 0.07;

    const wisp = 0.66 + 0.34 * Math.sin(across * 15 - down * 5 + turn * 0.6 + Math.sin(across * 6 + 1) * 2);
    const side = Math.min(across, 1 - across);
    const edge = smooth(0, 0.05 + 0.07 * (1 - down), side + 0.015 * down);
    // Squeezed dots draw closer together, but only until the squares would fuse.
    const room = Math.min(1, 0.3 + width * 1.4);
    const density = (0.32 * smooth(-0.12, 0.3, down + stray * 0.1) + 0.9 * down ** 1.6) * (wisp + (1 - wisp) * down ** 3) * edge * room;
    const tone = Math.ceil(Math.min(1, (density - rank) / 0.22) * TONES) - 1;
    if (tone < 0) continue;
    // The share of the clip above and below this dot, without the overhang past the grips.
    const heard = Math.max(0, Math.min(1, (across * width - GRIP * bend) / (width - 2 * GRIP * bend)));
    const step = Math.max(0, Math.min(steps - 1, Math.floor((heard + stray * DITHER) * steps)));
    paths[step * TONES + tone] += `M${Math.round(x * GRID[0])} ${Math.round(y * GRID[1])}h.1`;
  }
  return paths;
}

/** Center each fade on the dot's time, shortening only the fades that cross a clip boundary. */
export function played(step: number, progress: number) {
  const center = (step + 0.5) / STEPS;
  return smooth(Math.max(0, center - FADE / 2), Math.min(1, center + FADE / 2), progress);
}

/** Draws the stream into an svg's paths and runs only until it has caught up with the handles. */
export function pour(svg: SVGSVGElement) {
  const paths = svg.querySelectorAll("path");
  const steps = Array.from(svg.querySelectorAll("g"), ({ style }) => ({ style, shade: 0 }));
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let range: Selection | undefined;
  let trail: Selection = { start: 0, end: 1 };
  // Until playback begins every dot is blue, so one step holds them all and trimming moves few paths.
  let split = false;
  let used = 0;
  const paint = () => {
    const next = stream(range!, trail, split ? STEPS : 1);
    for (let i = 0; i < Math.max(used, next.length); i++) paths[i]!.setAttribute("d", next[i] ?? "");
    used = next.length;
  };

  const loop = visibleLoop(svg, (_, delta) => {
    const { start, end } = range!;
    const left = reduced.matches ? 0 : Math.exp(-Math.min(delta, 50) / SETTLE_MS);
    trail = { start: start + (trail.start - start) * left, end: end + (trail.end - end) * left };
    const settled = Math.abs(trail.start - start) + Math.abs(trail.end - end) < 0.0005;
    if (settled) trail = range!;
    paint();
    if (settled) loop.sleep();
    return true;
  });
  loop.sleep();

  return {
    to(next: Selection) {
      const still = !range || reduced.matches;
      if (range?.start === next.start && range.end === next.end) return;
      range = next;
      if (still) {
        trail = next;
        paint();
      } else {
        loop.wake();
      }
    },
    /** Only the few steps under the playhead change, so the rest keep their styles. */
    setProgress(progress: number) {
      const active = progress > 0;
      if (split !== active) {
        split = active;
        if (range) paint();
      }
      steps.forEach((each, step) => {
        const shade = Math.round(played(step, progress) * 100);
        if (shade === each.shade) return;
        each.shade = shade;
        each.style.setProperty("--played", `${shade}%`);
      });
    },
    stop: loop.stop,
  };
}
