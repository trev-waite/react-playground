const LINES = ["SLOW IS SMOOTH.", "SMOOTH IS FAST."] as const;
const UPRIGHT_LINES = ["SLOW IS", "SMOOTH.", "SMOOTH IS", "FAST."] as const;

/** Two lines on a wide card; on an upright one, four, so the letters stay large. */
export function linesFor(width: number, height: number): readonly string[] {
  return height > width * 1.1 ? UPRIGHT_LINES : LINES;
}

/** On four lines, the room between the two sentences, as a share of the type size. */
export const SENTENCE_GAP = 0.3;

/** Extra room after each space, as a share of the type size: heavy italics set their spaces tight. */
export const WORD_SPACE = 0.12;

/** Where each character of a line starts, from the line's left edge, and the line's full width. */
export function setLine(line: string, measure: (text: string) => number, size: number): { starts: number[]; width: number } {
  const starts: number[] = [];
  let spaces = 0;
  for (let i = 0; i < line.length; i++) {
    starts.push(measure(line.slice(0, i)) + spaces * WORD_SPACE * size);
    if (line[i] === " ") spaces++;
  }
  return { starts, width: measure(line) + spaces * WORD_SPACE * size };
}

/** From the cap line down: where the solid top ends, then each gap and stripe, as shares of the cap height. The last stripe is the accent. */
export const CUT_FROM = 0.43;
export const GAPS = [0.035, 0.045, 0.055, 0.065] as const;
export const STRIPES = [0.13, 0.1, 0.08, 0.06] as const;

export function stripeBands(cap: number): { top: number; bottom: number }[] {
  const bands: { top: number; bottom: number }[] = [];
  let y = CUT_FROM * cap;
  for (let i = 0; i < STRIPES.length; i++) {
    y += GAPS[i]! * cap;
    bands.push({ top: y, bottom: y + STRIPES[i]! * cap });
    y += STRIPES[i]! * cap;
  }
  return bands;
}

/** Seconds from the off to the right-hand edge; the front of the grid goes first. */
const LAUNCH_SECONDS = 0.5;
const STAGGER_SECONDS = 0.26;
const LINE_STAGGER_SECONDS = 0.07;
/** How long a letter brakes once it comes back round. */
const BRAKE_SECONDS = 0.8;
/** Stage widths a second as a letter comes back round. */
const ARRIVAL_SPEED = 2.6;
/** How far past an edge a letter counts as gone. */
const EDGE = 12;
/** Letters brake a touch past their place, then the spring sets them back. */
const OVERSHOOT = 0.012;
const STIFFNESS = 150;
const DAMPING = 14;
const AT_REST = 0.4;
/** A streak is as long as the ground the letter covers in this time, up to its tail. */
const TRAIL_SECONDS = 0.075;

export type Phase = "rest" | "out" | "in";

export type Runner = {
  phase: Phase;
  /** Offset from the letter's place, in CSS pixels. */
  x: number;
  v: number;
  /** Seconds the letter holds still before its phase starts. */
  wait: number;
  accel: number;
  brake: number;
};

export type Place = {
  /** Left edge of the letter in its place, and its width. */
  left: number;
  width: number;
  line: number;
  /** The longest streak the letter draws, so it only comes round once its streak has left the stage too. */
  tail: number;
};

export function restingRunner(): Runner {
  return { phase: "rest", x: 0, v: 0, wait: 0, accel: 0, brake: 0 };
}

/** Delay before each letter launches: the rightmost letter of the top line leads. */
export function launchDelay(place: Place, stageWidth: number): number {
  const front = (place.left + place.width) / Math.max(1, stageWidth);
  return (1 - front) * STAGGER_SECONDS + place.line * LINE_STAGGER_SECONDS;
}

/**
 * Every letter runs the same lap, only started at its own time, front first. So no letter can catch the one
 * ahead of it: the line pulls away, comes round and brakes into place in order. A letter still carried by a push
 * stops where it is and holds there until its turn, so every letter sets off from the same speed and the lap
 * never closes a gap.
 */
export function launch(runner: Runner, stageWidth: number, delay: number): Runner {
  if (runner.phase === "out" || runner.phase === "in") return runner;
  return { ...runner, phase: "out", v: 0, wait: delay, accel: (2 * stageWidth) / (LAUNCH_SECONDS * LAUNCH_SECONDS) };
}

/** Puts a letter off the left edge at arrival speed, braking so it lands just past its place. */
export function arrive(stageWidth: number, delay = 0): Runner {
  const speed = ARRIVAL_SPEED * stageWidth;
  const overshoot = OVERSHOOT * stageWidth;
  const distance = Math.max(stageWidth + EDGE + overshoot, (speed * BRAKE_SECONDS) / 2);
  return { phase: "in", x: overshoot - distance, v: speed, wait: delay, accel: 0, brake: (speed * speed) / (2 * distance) };
}

/** Advances a letter in place, so a running lap allocates nothing per frame; only the wrap round hands back a new runner. */
export function stepRunner(runner: Runner, place: Place, stageWidth: number, seconds: number): Runner {
  if (runner.wait > 0) {
    runner.wait = Math.max(0, runner.wait - seconds);
    return runner;
  }
  switch (runner.phase) {
    case "out":
      runner.x += runner.v * seconds + (runner.accel * seconds * seconds) / 2;
      runner.v += runner.accel * seconds;
      return place.left + runner.x - place.tail > stageWidth + EDGE ? arrive(stageWidth) : runner;
    case "in": {
      // Integrated exactly, and cut off where the letter stops, so it lands on its mark at any frame rate.
      const moving = Math.min(seconds, runner.v / runner.brake);
      runner.x += runner.v * moving - (runner.brake * moving * moving) / 2;
      runner.v -= runner.brake * moving;
      if (moving < seconds || runner.v <= 0) {
        runner.phase = "rest";
        runner.v = 0;
      }
      return runner;
    }
    case "rest":
      if (atRest(runner)) {
        runner.x = 0;
        runner.v = 0;
      } else {
        spring(runner, seconds);
      }
      return runner;
  }
}

function spring(runner: Runner, seconds: number) {
  runner.v += (-STIFFNESS * runner.x - DAMPING * runner.v) * seconds;
  runner.x += runner.v * seconds;
}

export function atRest(runner: Runner): boolean {
  return runner.phase === "rest" && runner.wait === 0 && Math.abs(runner.x) < AT_REST && Math.abs(runner.v) < AT_REST * 10;
}

/** The forward lean, as a horizontal shear, from how fast the letter is going. */
export function lean(v: number): number {
  return -Math.max(-1, Math.min(1, v / 3200)) * 0.32;
}

/** How long a stripe's streak runs behind a letter, up to the letter's `tail`: lower stripes trail further. */
export function trailLength(v: number, stripe: number, tail: number): number {
  return Math.min(tail, Math.abs(v) * TRAIL_SECONDS) * (0.55 + stripe * 0.15);
}
