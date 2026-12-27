export const TYPE_STEP_MS = 220;
export const ERASE_STEP_MS = 125;
const GLIDE_MS = 480;
export const HOLD_MS = 2200;
const BLOOM_MS = 680;
export const SETTLE_MS = 900;
export const SETTLE_STAGGER_MS = 70;
const BREATH_MS = 1700;
export const WINDUP_MS = 380;
export const LAND_MS = 440;
export const TOUCH = 0.9;
const HOP = 0.1;
const HOP_LEAD_MS = 120;
const HOP_APEX_MS = 140;
const THUD_MS = 460;

export const DROP_RADIUS = 0.17;
export const PARK_GAP = 0.6;
export const RIDE_HEIGHT = 0.27;
export const PERIOD_SCALE = 0.52;
const PERIOD_GAP = 0.04;
const WINDUP_PULL = 0.16;
const SNAP_DISTANCE = 0.52;
export const LEAD = 0.62;
const CLING_MS = 360;
const LEAD_GAP = 0.08;

export const BRIDGE_DROP = 0.12;
const BRIDGE_LETTER = 0.075;
const WAIST_FULL = 0.03;
const WAIST_SNAP = -0.024;
export const RETRACT_MS = 120;
export const BEAD_RADIUS = 0.06;
export const BEAD_MS = 130;
const NECK_START = 0.08;
const PINCH = BRIDGE_DROP / (BRIDGE_DROP + BRIDGE_LETTER);
const BEADING_MS = 130;
const BEAD_AT_SNAP = 0.085;
const PINCHING_MS = 120;
const PINCH_DEPTH = 0.05;
const RECOIL_MS = 100;
export const GULP_MS = 240;
const SHORTEST_GULP_MS = 110;

type Letter = { char: string; left: number; width: number };
export type WordLayout = { letters: Letter[]; left: number; width: number };

export function layoutWord(word: string, measure: (text: string) => number, lineWidth: number): WordLayout {
  const chars = [...word];
  const width = measure(word);
  const left = (lineWidth - width) / 2;
  const letters = chars.map((char, index) => {
    const before = measure(chars.slice(0, index).join(""));
    return { char, left: left + before, width: measure(chars.slice(0, index + 1).join("")) - before };
  });
  return { letters, left, width };
}

function clamp01(t: number) {
  return Math.min(1, Math.max(0, t));
}

export function ease(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function smoothstep(edge0: number, edge1: number, x: number) {
  return ease((x - edge0) / (edge1 - edge0));
}

export function bloom(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const omega = 14;
  const zeta = 0.42;
  const s = t * (BLOOM_MS / 1000) * 1.6;
  const damped = omega * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * omega * s) * (Math.cos(damped * s) + ((zeta * omega) / damped) * Math.sin(damped * s));
}

export function phases(letterCount: number) {
  const run = (letterCount + 1) * TYPE_STEP_MS;
  const type = run + LAND_MS;
  const erase = (letterCount + 1) * ERASE_STEP_MS;
  return { glide: GLIDE_MS, run, type, hold: HOLD_MS, erase, total: GLIDE_MS + type + HOLD_MS + erase };
}

function ends(word: WordLayout, fontSize: number): [number, number] {
  const first = word.letters[0];
  const last = word.letters.at(-1);
  if (!first || !last) return [word.left, word.left];
  return [first.left - (DROP_RADIUS + LEAD_GAP) * fontSize, last.left + last.width + (DROP_RADIUS + PARK_GAP) * fontSize];
}

const RAMP = 0.2;

function cruise(t: number): number {
  const x = clamp01(t);
  const top = 1 / (1 - RAMP);
  if (x < RAMP) return (top * x * x) / (2 * RAMP);
  if (x > 1 - RAMP) return 1 - (top * (1 - x) * (1 - x)) / (2 * RAMP);
  return top * (x - RAMP / 2);
}

function along(from: number, to: number, t: number): number {
  return from + (to - from) * cruise(t);
}

function passing(from: number, to: number, x: number): number {
  const target = (x - from) / (to - from || 1);
  let low = 0;
  let high = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (cruise(mid) < target) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

export function periodAt(word: WordLayout, fontSize: number): { x: number; sink: number } {
  const last = word.letters.at(-1);
  const radius = DROP_RADIUS * PERIOD_SCALE;
  const edge = last ? last.left + last.width : word.left;
  return { x: edge + (PERIOD_GAP + radius) * fontSize, sink: (RIDE_HEIGHT - radius) * fontSize };
}

type Bridge = { drop: number; letter: number; waist: number; bead: number; beadAt: number; pinch: number };
export const NO_BRIDGE: Bridge = { drop: 0, letter: 0, waist: 0, bead: 0, beadAt: 0, pinch: 0 };

/** `lean` slants a letter like jelly on a plate: its top moves this many ems for each em of height, and its foot stays put. */
export type LetterPose = { scale: number; stretch: number; lean: number; dx: number; dy: number; drain: number; bridge: Bridge };
export type Pose = { letters: LetterPose[]; dropX: number; dropSink: number; dropScale: number; dropSquash: number; dropBlob: Blob };

export type Blob = { lobe: number; oval: number; ripple: number };
export const ROUND: Blob = { lobe: 0, oval: 0, ripple: 0 };

const HIDDEN: LetterPose = { scale: 0, stretch: 1, lean: 0, dx: 0, dy: 0, drain: 0, bridge: NO_BRIDGE };
const SET: LetterPose = { scale: 1, stretch: 1, lean: 0, dx: 0, dy: 0, drain: 1, bridge: NO_BRIDGE };

function jiggle(t: number): number {
  if (t <= 0 || t >= 1) return 0;
  return Math.exp(-4.2 * t) * Math.sin(t * Math.PI * 2 * 2.4) * (1 - t);
}

export function breath(ms: number): number {
  const fade = smoothstep(0, 500, ms);
  return 1 + 0.045 * fade * Math.sin((ms / BREATH_MS) * Math.PI * 2);
}

export function sway(ms: number, index: number): number {
  const rise = smoothstep(SETTLE_MS * 0.6, SETTLE_MS * 1.4, ms);
  const fall = 1 - smoothstep(HOLD_MS - WINDUP_MS - 400, HOLD_MS - WINDUP_MS, ms);
  return rise * fall * Math.sin((ms / BREATH_MS) * Math.PI * 2 - index * 0.65);
}

function thud(ms: number): number {
  const t = ms / THUD_MS;
  if (t <= 0 || t >= 1) return 0;
  return 0.34 * Math.exp(-3.5 * t) * Math.cos(t * Math.PI * 2 * 1.6) * (1 - t);
}

function gather(ms: number): number {
  const u = ms / WINDUP_MS;
  if (u <= 0 || u >= 1) return 0;
  return -0.2 * Math.sin(u * Math.PI);
}

export function windup(ms: number): number {
  return gather(ms - (HOLD_MS - WINDUP_MS));
}

export function recoil(ms: number): number {
  const s = ms / RECOIL_MS;
  if (s < 0) return 1;
  if (s >= 6) return 0;
  return Math.exp(-s * 2.2) * Math.cos(s * 2.6) * (1 - s / 6);
}

function slosh(u: number, swings: number, decay: number): number {
  if (u <= 0 || u >= 1) return 0;
  return Math.exp(-decay * u) * Math.sin(u * Math.PI * 2 * swings) * Math.sqrt(1 - u);
}

export function gulp(ms: number, length = GULP_MS): number {
  return 1 - 0.2 * slosh(ms / length, 1, 1.2);
}

function gulpShape(ms: number, length: number, side: number): Blob {
  const u = ms / length;
  return { lobe: side * 0.5 * slosh(u, 1, 1.4), oval: 0.13 * slosh(u, 1.5, 1.5), ripple: 0.06 * slosh(u, 2, 1) };
}

function bridgeAcross(d: number): Bridge {
  const pull = clamp01((d + NECK_START) / (SNAP_DISTANCE + NECK_START));
  return { ...NO_BRIDGE, drop: BRIDGE_DROP, letter: BRIDGE_LETTER, waist: WAIST_FULL - (WAIST_FULL - WAIST_SNAP) * Math.pow(pull, 1.3), beadAt: PINCH };
}

function beading(d: number, ms: number): Bridge {
  return { ...bridgeAcross(d), bead: BEAD_AT_SNAP * smoothstep(-BEADING_MS, -BEADING_MS / 3, ms), pinch: PINCH_DEPTH * smoothstep(-PINCHING_MS, 0, ms) };
}

export function pinched(ms: number): Bridge {
  const back = 1 - Math.pow(1 - clamp01(ms / RETRACT_MS), 3);
  const home = clamp01(ms / BEAD_MS);
  return {
    drop: BRIDGE_DROP * (1 - back),
    letter: BRIDGE_LETTER * (1 - back),
    waist: WAIST_SNAP - 0.12 * back,
    bead: ms < BEAD_MS ? BEAD_AT_SNAP + (BEAD_RADIUS - BEAD_AT_SNAP) * smoothstep(0.5, 1, home) : 0,
    beadAt: PINCH * (1 - home),
    pinch: PINCH_DEPTH * (1 - back),
  };
}

function gap(letter: Letter, dx: number, dropX: number, fontSize: number): number {
  const center = letter.left + letter.width / 2 + dx;
  return (Math.abs(dropX - center) - letter.width / 2) / fontSize - DROP_RADIUS;
}

function birthOf(letter: Letter, start: number, park: number, run: number, fontSize: number): number {
  return passing(start, park, letter.left + letter.width / 2 + LEAD * fontSize) * run;
}

function typedLetter(word: WordLayout, index: number, start: number, park: number, run: number, fontSize: number) {
  const letter = word.letters[index]!;
  const center = letter.left + letter.width / 2;
  const bornAt = birthOf(letter, start, park, run, fontSize);
  const reach = (ms: number) => {
    const age = ms - bornAt;
    const dropX = along(start, park, Math.min(ms, run) / run);
    const dx = (dropX - center) * (1 - ease(age / CLING_MS));
    return { age, dropX, dx, gap: gap(letter, dx, dropX, fontSize) };
  };
  let low = bornAt;
  let high = bornAt + run + LAND_MS + HOLD_MS;
  if (reach(high).gap < SNAP_DISTANCE) high = Infinity;
  else
    for (let i = 0; i < 22; i++) {
      const mid = (low + high) / 2;
      if (reach(mid).gap < SNAP_DISTANCE) low = mid;
      else high = mid;
    }
  const snapAt = high;

  return (ms: number): LetterPose => {
    const { age, dx, gap: d } = reach(ms);
    if (age < 0) return HIDDEN;
    const since = ms - snapAt;
    const pull = since < 0 ? clamp01(d / SNAP_DISTANCE) : recoil(since);
    const grown = bloom(age / BLOOM_MS);
    return {
      scale: 0.3 + 0.7 * grown,
      stretch: 1 + 0.32 * pull,
      lean: 0.12 * pull,
      dx: dx + 0.18 * pull * fontSize,
      dy: (1 - Math.min(1, grown)) * fontSize * 0.08,
      drain: smoothstep(-TYPE_STEP_MS * 0.6, TYPE_STEP_MS * 0.9, since),
      bridge: since < 0 ? beading(d, since) : since < Math.max(RETRACT_MS, BEAD_MS) ? pinched(since) : NO_BRIDGE,
    };
  };
}

export function poseAt(word: WordLayout, previous: WordLayout, fontSize: number, ms: number): Pose {
  const n = word.letters.length;
  const timing = phases(n);
  const [start, park] = ends(word, fontSize);
  const period = periodAt(word, fontSize);

  if (ms < timing.glide) {
    const from = ends(previous, fontSize)[0];
    return {
      letters: word.letters.map(() => HIDDEN),
      dropX: from + (start - from) * ease(ms / timing.glide),
      dropSink: 0,
      dropScale: 1,
      dropSquash: gather(ms - (timing.glide - WINDUP_MS)),
      dropBlob: ROUND,
    };
  }

  let t = ms - timing.glide;
  if (t < timing.type + timing.hold) {
    const typed = word.letters.map((_, index) => typedLetter(word, index, start, park, timing.run, fontSize)(t));
    const births = word.letters.map(letter => birthOf(letter, start, park, timing.run, fontSize));
    const side = Math.sign(start - park);
    let gulped = 1;
    const dropBlob = { ...ROUND };
    births.forEach((born, i) => {
      const length = Math.min(GULP_MS, Math.max(SHORTEST_GULP_MS, (births[i + 1] ?? Infinity) - born));
      gulped *= gulp(t - born, length);
      const shape = gulpShape(t - born, length, side);
      dropBlob.lobe += shape.lobe;
      dropBlob.oval += shape.oval;
      dropBlob.ripple += shape.ripple;
    });
    if (t < timing.run) return { letters: typed, dropX: along(start, park, t / timing.run), dropSink: hop(t - timing.run, 0, fontSize), dropScale: gulped, dropSquash: 0, dropBlob };
    const sinceTouch = t - timing.run - LAND_MS * TOUCH;
    const letters = typed.map((pose, index) => {
      const wobble = jiggle((sinceTouch - (n - 1 - index) * SETTLE_STAGGER_MS) / SETTLE_MS);
      const wave = sway(sinceTouch, index);
      if (wobble === 0 && wave === 0) return pose;
      return {
        ...pose,
        stretch: pose.stretch + 0.06 * wobble + 0.045 * wave,
        lean: pose.lean + 0.16 * wobble + 0.09 * sway(sinceTouch, index + 1),
        dx: pose.dx + 0.03 * wave * fontSize,
        dy: pose.dy + (-0.05 * wobble - 0.025 * wave) * fontSize,
      };
    });
    const drop = perched(park, period, t - timing.run, fontSize);
    return { letters, ...drop, dropScale: drop.dropScale * gulped, dropBlob };
  }

  t -= timing.type + timing.hold;
  const lifted = period.x + WINDUP_PULL * fontSize;
  const dropX = along(lifted, start, t / timing.erase);
  const grip = smoothstep(0, ERASE_STEP_MS * 1.5, t);
  const letters = word.letters.map(letter => {
    const center = letter.left + letter.width / 2;
    const swallowed = smoothstep(0.45, -0.3, (dropX - center) / fontSize);
    if (swallowed >= 1) return HIDDEN;
    const d = gap(letter, 0, dropX, fontSize);
    const pull = clamp01(d / SNAP_DISTANCE);
    const reach = grip * smoothstep(0, 0.35, 1 - pull);
    const bridge = bridgeAcross(d);
    return {
      scale: 1 - swallowed,
      stretch: 1 + 0.32 * pull * reach,
      lean: 0.12 * pull * reach,
      dx: (0.18 * pull * reach * fontSize + (dropX - center) * swallowed) * 0.9,
      dy: 0,
      drain: 1 - grip * (1 - smoothstep(0.15, 1, pull)),
      bridge:
        reach > 0 ? { ...bridge, drop: bridge.drop * reach, letter: bridge.letter * reach, waist: bridge.waist - 0.04 * pull - 0.1 * (1 - reach) } : NO_BRIDGE,
    };
  });
  return { letters, dropX, dropSink: 0, dropScale: 1, dropSquash: 0, dropBlob: ROUND };
}

function perched(park: number, period: { x: number; sink: number }, ms: number, fontSize: number) {
  const u = ms / LAND_MS;
  const held = ms - LAND_MS;
  const lift = ease((held - (HOLD_MS - WINDUP_MS)) / WINDUP_MS);
  const shrink = smoothstep(0.12, TOUCH, u) * (1 - lift);
  const sinceTouch = ms - LAND_MS * TOUCH;
  return {
    dropX: park + (period.x - park) * ease(u) + WINDUP_PULL * fontSize * lift,
    dropSink: hop(ms, period.sink, fontSize) * (1 - lift),
    dropScale: (1 - (1 - PERIOD_SCALE) * shrink) * breath(sinceTouch),
    dropSquash: thud(sinceTouch) + windup(held),
  };
}

function hop(ms: number, sink: number, fontSize: number): number {
  const height = HOP * fontSize;
  if (ms < HOP_APEX_MS) return -height * ease((ms + HOP_LEAD_MS) / (HOP_LEAD_MS + HOP_APEX_MS));
  const fall = clamp01((ms - HOP_APEX_MS) / (LAND_MS * TOUCH - HOP_APEX_MS));
  return -height + (sink + height) * fall * fall;
}

export function restingPose(word: WordLayout, fontSize: number): Pose {
  const period = periodAt(word, fontSize);
  return {
    letters: word.letters.map(() => SET),
    dropX: period.x,
    dropSink: period.sink,
    dropScale: PERIOD_SCALE,
    dropSquash: 0,
    dropBlob: ROUND,
  };
}
