import { analyze, type Finding } from "@react-playground/curve/analyze";
import { parseTrace } from "@react-playground/curve/trace";

export const FRAME_MS = 1000 / 60;
/** 900 ms at 60 frames a second, and the frame it starts from. */
export const FRAMES = 55;
export const MOTION_MS = (FRAMES - 1) * FRAME_MS;
/** When the motion should have landed. */
const LANDS_BY_MS = 640;
const TRACK = "panel.x";

export type CheckName = Finding["check"];
export type Motion = readonly number[];

const clamp = (t: number) => Math.min(1, Math.max(0, t));
const ease = (t: number) => clamp(t) ** 2 * (3 - 2 * clamp(t));
const motion = (at: (t: number) => number): Motion => Array.from({ length: FRAMES }, (_, frame) => at(frame * FRAME_MS));

export const smooth = motion(t => ease((t - 80) / 460));

/** The smooth motion broken in the one way each check is there to catch. */
export const broken: Record<CheckName, Motion> = {
  stall: motion(t => 0.45 * ease((t - 80) / 200) + 0.55 * ease((t - 430) / 210)),
  jump: motion(t => 0.62 * ease((t - 80) / 460) + (t < 300 ? 0 : 0.38)),
  snap: motion(t => (t < 500 ? 0.84 * ease((t - 80) / 460) : 1)),
  overshoot: motion(t => ease((t - 80) / 300) + 0.16 * Math.sin(Math.PI * clamp((t - 270) / 350)) ** 2),
  settle: motion(t => ease((t - 80) / 420) - 0.12 * ease((t - 640) / 200)),
};

/** What Curve makes of a motion from 0 to 1, one finding for each check. */
export function judge(values: Motion): Finding[] {
  const trace = parseTrace({
    version: 1,
    names: [TRACK],
    actionEnd: LANDS_BY_MS,
    end: MOTION_MS,
    frames: values.map((value, frame) => ({ t: frame * FRAME_MS, values: [value] })),
  });
  return analyze(trace, [
    { check: "stall", track: TRACK },
    { check: "jump", track: TRACK },
    { check: "snap", track: TRACK, to: 1, within: 0.01 },
    { check: "overshoot", track: TRACK, to: 1, max: 0.02 },
    { check: "settle", track: TRACK, to: 1, within: 0.01 },
  ]);
}

const percent = (share: number) => `${Math.max(1, Math.round(Math.abs(share) * 100))}%`;

/** A finding in the few words a row has room for. */
export function inShort(finding: Finding): string {
  if (finding.status === "pass") return "Pass";
  if (finding.status === "inconclusive") return "Can’t tell";
  const [at, observed] = [finding.at ?? 0, finding.observed ?? 0];
  switch (finding.reason) {
    case "stall":
      return `Stops at ${Math.round(at)} ms`;
    case "jump":
      return `${percent(observed)} in one frame`;
    case "snap":
      return `Last ${percent(observed)} at once`;
    case "overshoot":
      return `${percent(observed)} too far`;
    case "outside-band":
      return `Ends ${percent(observed - 1)} off`;
    case "late":
      return `${Math.round(observed - LANDS_BY_MS)} ms late`;
    case "never-moved":
      return "Never moves";
  }
}

/** Which frames to blame for what failed, and which of them the motion leapt to. */
export type Blame = { frames: ReadonlySet<number>; leaps: ReadonlySet<number> };

/** Where it stopped, both sides of a leap, all it went past its target, or all it spent off it once it should have landed. */
export function blameFor(values: Motion, findings: readonly Finding[]): Blame {
  const frames = new Set<number>();
  const leaps = new Set<number>();
  /** Blames the frames either way from `from` for as long as `holds`. */
  const run = (from: number, by: 1 | -1, holds: (frame: number) => boolean) => {
    for (let frame = from; frame >= 0 && frame < FRAMES && holds(frame); frame += by) frames.add(frame);
  };
  const off = (frame: number) => Math.abs(values[frame]! - 1) > 0.01;
  for (const finding of findings) {
    if (finding.status !== "fail" || finding.at === null) continue;
    const at = Math.round(finding.at / FRAME_MS);
    switch (finding.reason) {
      case "jump":
      case "snap":
        frames.add(at - 1).add(at);
        leaps.add(at);
        break;
      case "stall":
        run(at, 1, frame => frame === at || Math.abs(values[frame]! - values[frame - 1]!) < 0.004);
        break;
      case "overshoot":
        run(at, 1, frame => values[frame]! > 1.01);
        run(at, -1, frame => values[frame]! > 1.01);
        break;
      case "late":
      case "outside-band":
        run(at, -1, frame => off(frame) && (finding.reason === "outside-band" || frame * FRAME_MS >= LANDS_BY_MS));
        break;
      case "never-moved":
        run(0, 1, () => true);
    }
  }
  return { frames, leaps };
}

/** A hand this near the start or the target means to be on it: no hand holds the 1% the checks ask for. */
const NEAR = 0.04;

/** Holds a drawn value to the start or the target when it is near, and lets go of it over as far again, so that never makes a leap. */
function held(value: number): number {
  const line = value < 0.5 ? 0 : 1;
  const off = Math.abs(value - line);
  return off < 2 * NEAR ? line + Math.sign(value - line) * 2 * Math.max(0, off - NEAR) : value;
}

/** A place in a motion, which can fall between two frames. */
export type Point = { frame: number; value: number };

/** `values` with a stroke drawn across it, at each frame it crosses. */
export function draw(values: Motion, from: Point, to: Point): Motion {
  const next = [...values];
  const across = to.frame - from.frame;
  for (let frame = Math.ceil(Math.min(from.frame, to.frame)); frame <= Math.max(from.frame, to.frame); frame++) {
    next[frame] = held(from.value + (to.value - from.value) * (across ? (frame - from.frame) / across : 1));
  }
  return next;
}

/** The value `ms` into a motion, between its frames. */
export function valueAt(values: Motion, ms: number): number {
  const frame = Math.min(FRAMES - 1, Math.max(0, ms / FRAME_MS));
  const before = Math.floor(frame);
  const [from, to] = [values[before]!, values[Math.min(FRAMES - 1, before + 1)]!];
  return from + (to - from) * (frame - before);
}
