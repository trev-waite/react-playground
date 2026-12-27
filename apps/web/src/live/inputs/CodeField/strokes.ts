/** The six lines the digits stand on, drawn in a box this size. */
export const BOX = { width: 320, height: 148 };
export const DIGITS = 6;

const LINE = 40;
const GAP = 12;
/** The wider gap that splits the code into two threes. */
const MIDDLE = 28;
const FLOOR = 92;
const START = (BOX.width - DIGITS * LINE - (DIGITS - 2) * GAP - MIDDLE) / 2;

const WEIGHT = 2;
const TICK_WEIGHT = 5;
const TICK = { short: 32, long: 64, x: 152, y: 88, shortTurn: Math.PI / 4, longTurn: (52 * Math.PI) / 180 };

/** A wrong code: the row shakes its head, then each floor drops open like a trapdoor, waits for its digit to fall, and slams shut. */
const SHAKE_MS = 380;
const SHAKE = 7;
const OPEN = (80 * Math.PI) / 180;
const DOOR_STAGGER = 50;
const DOOR_OPEN_MS = 150;
const DOOR_WAIT_MS = 260;
const DOOR_SHUT_MS = 520;
/** A door has slammed by this share of its shutting, then rattles twice. */
const SLAM = 0.4;
export const FALL_MS = SHAKE_MS + (DIGITS - 1) * DOOR_STAGGER + DOOR_OPEN_MS + DOOR_WAIT_MS + DOOR_SHUT_MS;

const smooth = (t: number) => {
  const at = Math.max(0, Math.min(1, t));
  return at * at * (3 - 2 * at);
};
const mix = (from: number, to: number, t: number) => from + (to - from) * t;
const round = (value: number) => Math.round(value * 100) / 100;

export function lineStart(index: number): number {
  return START + index * (LINE + GAP) + (index >= DIGITS / 2 ? MIDDLE - GAP : 0);
}

/** How far open the floor under a digit is, `ms` after a wrong code: 0 is shut and 1 hangs straight down. */
export function doorAt(index: number, ms: number): number {
  const own = ms - SHAKE_MS - index * DOOR_STAGGER;
  if (own <= 0) return 0;
  if (own < DOOR_OPEN_MS) return (own / DOOR_OPEN_MS) ** 2;
  const shutting = Math.max(0, own - DOOR_OPEN_MS - DOOR_WAIT_MS) / DOOR_SHUT_MS;
  if (shutting >= 1) return 0;
  if (shutting < SLAM) return 1 - (shutting / SLAM) ** 2;
  const hop = (from: number, to: number, height: number) => height * Math.max(0, 1 - ((2 * (shutting - from)) / (to - from) - 1) ** 2);
  return hop(SLAM, 0.78, 0.2) + hop(0.78, 1, 0.05);
}

/** How far the row has swung sideways, in the box's units, `ms` after a wrong code. */
export function shakeAt(ms: number): number {
  const t = ms / SHAKE_MS;
  if (t <= 0 || t >= 1) return 0;
  return -SHAKE * Math.sin(t * Math.PI * 6) * (1 - t);
}

/** How heavy the floors are: a refusal thickens them, and they thin again as the row stops shaking. */
export function floorWeight(ms: number): number {
  return WEIGHT + 1.5 * (1 - smooth(ms / SHAKE_MS));
}

/** The floors, `fallen` ms after a wrong code. */
export function floors(fallen: number): string {
  let path = "";
  for (let index = 0; index < DIGITS; index++) {
    const x = lineStart(index);
    const angle = doorAt(index, fallen) * OPEN;
    path += `M${round(x)} ${FLOOR}l${round(Math.cos(angle) * LINE)} ${round(Math.sin(angle) * LINE)}`;
  }
  return path;
}

/** The floors drawn together into one line (the first half of `t`, 0 to 1), which then folds up into a tick. */
export function tick(t: number): { path: string; weight: number } {
  const joined = smooth(t / 0.56);
  const folded = smooth((t - 0.4) / 0.6);
  const whole = TICK.short + TICK.long;
  const elbowX = mix(BOX.width / 2 - whole / 2 + TICK.short, TICK.x, folded);
  const elbowY = mix(FLOOR, TICK.y, folded);
  const shortTurn = TICK.shortTurn * folded;
  const longTurn = TICK.longTurn * folded;
  /** The point `along` the tick, measured from its elbow: less than 0 on the short arm. */
  const pointAt = (along: number) =>
    along < 0
      ? { x: elbowX + along * Math.cos(shortTurn), y: elbowY + along * Math.sin(shortTurn) }
      : { x: elbowX + along * Math.cos(longTurn), y: elbowY - along * Math.sin(longTurn) };

  let path = "";
  for (let index = 0; index < DIGITS; index++) {
    const from = (index / DIGITS) * whole - TICK.short;
    const to = ((index + 1) / DIGITS) * whole - TICK.short;
    const stops = from < 0 && to > 0 ? [from, 0, to] : [from, to];
    stops.forEach((along, stop) => {
      const start = lineStart(index) + ((along - from) / (to - from)) * LINE;
      const at = pointAt(along);
      path += `${stop ? "L" : "M"}${round(mix(start, at.x, joined))} ${round(mix(FLOOR, at.y, joined))}`;
    });
  }
  return { path, weight: mix(WEIGHT, TICK_WEIGHT, folded) };
}
