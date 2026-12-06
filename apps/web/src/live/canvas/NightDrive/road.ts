/** Painted without the comma, as road markings are. */
export const QUOTE = ["IF", "YOU’RE", "NOT", "FIRST", "YOU’RE", "LAST"] as const;
/** The line as it is read aloud. */
export const SPOKEN = "If you’re not first, you’re last";

/** Metres between painted words, and the stretch of bare road before the line comes round again. */
export const WORD_GAP = 30;
const LOOP_GAP = 18;
export const LOOP = QUOTE.length * WORD_GAP + LOOP_GAP;
/** Where the first word sits ahead of the car when the drive begins. */
export const FIRST_WORD_AT = 9;

/** How long a word is painted along the road. Road markings stretch toward the horizon so they read in perspective. */
export const WORD_LENGTH = 10;
/** Metres of width per unit of a word's width-to-height ratio, so every word shares one letter size. */
export const WIDTH_PER_ASPECT = 0.68;
export const WORD_MAX_WIDTH = 3;

export const CAMERA_HEIGHT = 1.6;
export const LANE = 3.4;
export const NEAR = 1.2;
export const FAR = 240;

export const CRUISE = 15;
export const TOP_SPEED = 52;
const ACCELERATE = 1.1;
const COAST = 0.45;
const STEER_STIFFNESS = 14;
const STEER_DAMPING = 6.5;
/** Lateral metres the road drifts per metre ahead, squared, at full bend. */
const BEND_GAIN = 0.00055;
const IDLE_SWAY = 0.45;
const SWAY_WAVELENGTH = 260;

export type Drive = {
  distance: number;
  speed: number;
  bend: number;
  bendSpeed: number;
  heading: number;
};

export type Controls = { throttle: boolean; steer: number };

export function startDrive(): Drive {
  return { distance: 0, speed: 0, bend: 0, bendSpeed: 0, heading: 0 };
}

export function idleSway(distance: number): number {
  return IDLE_SWAY * Math.sin((distance / SWAY_WAVELENGTH) * Math.PI * 2);
}

/** Speed eases toward cruise or top speed; the bend springs toward the steer plus the road's own slow sway. */
export function stepDrive(drive: Drive, seconds: number, controls: Controls): Drive {
  const target = controls.throttle ? TOP_SPEED : CRUISE;
  const rate = target > drive.speed ? ACCELERATE : COAST;
  const speed = drive.speed + (target - drive.speed) * (1 - Math.exp(-rate * seconds));
  const goal = Math.max(-1, Math.min(1, idleSway(drive.distance) + controls.steer));
  const pull = (goal - drive.bend) * STEER_STIFFNESS - drive.bendSpeed * STEER_DAMPING;
  const bendSpeed = drive.bendSpeed + pull * seconds;
  const bend = drive.bend + bendSpeed * seconds;
  const distance = drive.distance + speed * seconds;
  return { distance, speed, bend, bendSpeed, heading: drive.heading + bend * speed * seconds * 0.0009 };
}

/** How far the road has drifted sideways `z` metres ahead. */
export function bendAt(z: number, bend: number): number {
  return bend * z * z * BEND_GAIN;
}

export type WordAhead = { index: number; z: number };

/**
 * Each painted word's distance ahead of the car, furthest first, so nearer words paint over it. Words behind the car or
 * past the far plane are left out. Fills `into` in place, so a frame only allocates when a word comes into view.
 */
export function wordsAhead(distance: number, into: WordAhead[] = []): WordAhead[] {
  let count = 0;
  for (let index = 0; index < QUOTE.length; index++) {
    const placed = FIRST_WORD_AT + index * WORD_GAP;
    const z = (((placed - distance) % LOOP) + LOOP) % LOOP;
    const wrapped = z > LOOP - WORD_LENGTH - NEAR ? z - LOOP : z;
    if (wrapped + WORD_LENGTH <= NEAR || wrapped >= FAR) continue;
    const slot = into[count] ?? (into[count] = { index: 0, z: 0 });
    slot.index = index;
    slot.z = wrapped;
    count++;
  }
  into.length = count;
  return into.sort(furthestFirst);
}

function furthestFirst(a: WordAhead, b: WordAhead): number {
  return b.z - a.z;
}

/** Under reduced motion the car stands still with one word just ahead, close enough to read whole. */
const STILL_AHEAD = 4.5;

export function stillAt(index: number): number {
  return FIRST_WORD_AT + (index % QUOTE.length) * WORD_GAP - STILL_AHEAD;
}

/** Paint thins into the dark with distance. */
export function fog(z: number): number {
  const clear = Math.max(0, Math.min(1, 1 - z / FAR));
  return clear * clear;
}

/** 0 at cruise, 1 at top speed. */
export function rush(speed: number): number {
  return Math.max(0, Math.min(1, (speed - CRUISE) / (TOP_SPEED - CRUISE)));
}
