export const MAX_DETENT = 20;
export const MIN_ANGLE = -135;
export const MAX_ANGLE = 135;
export const DETENT_STEP = (MAX_ANGLE - MIN_ANGLE) / MAX_DETENT;

const DETENT_GAIN = 0.35;
const DETENT_CORE = 0.3;
const SHOULDER = 0.5 - DETENT_CORE;
const SHOULDER_GAIN = (1 - DETENT_GAIN) / SHOULDER;
const STOP_LIMIT = 8;
const STOP_TRAVEL = undoRubberBand(STOP_LIMIT * 0.75);
const DRAG_HALF_BAND_PX = 1.25;
const DRAG_COG_GAIN = 0.25;
const SLACK_FEEDBACK = 0.15;

function cogOffset(offset: number): number {
  const distance = Math.abs(offset);
  const progress = Math.max(0, (distance - DETENT_CORE) / SHOULDER);
  const shoulder = (progress - Math.sin(Math.PI * progress) / Math.PI) * SHOULDER / 2;
  return Math.sign(offset) * (distance * DETENT_GAIN + SHOULDER_GAIN * shoulder);
}

export function detentAngle(index: number): number {
  return MIN_ANGLE + index * DETENT_STEP;
}

export function nearestDetent(angle: number): number {
  return clampDetent(Math.round((angle - MIN_ANGLE) / DETENT_STEP));
}

function clampDragAngle(raw: number): number {
  return Math.max(MIN_ANGLE - STOP_TRAVEL, Math.min(MAX_ANGLE + STOP_TRAVEL, raw));
}

export function drawnAngle(raw: number): number {
  if (raw < MIN_ANGLE) return MIN_ANGLE - rubberBand(MIN_ANGLE - raw);
  if (raw > MAX_ANGLE) return MAX_ANGLE + rubberBand(raw - MAX_ANGLE);
  const anchor = detentAngle(nearestDetent(raw));
  return anchor + DETENT_STEP * cogOffset((raw - anchor) / DETENT_STEP);
}

export function rawAngle(drawn: number): number {
  if (drawn < MIN_ANGLE) return MIN_ANGLE - undoRubberBand(MIN_ANGLE - drawn);
  if (drawn > MAX_ANGLE) return MAX_ANGLE + undoRubberBand(drawn - MAX_ANGLE);
  const anchor = detentAngle(nearestDetent(drawn));
  if (drawn === anchor) return anchor;
  let low = anchor - DETENT_STEP / 2;
  let high = anchor + DETENT_STEP / 2;
  for (let round = 0; round < 28; round++) {
    const guess = (low + high) / 2;
    if (drawnAngle(guess) < drawn) low = guess;
    else high = guess;
  }
  return (low + high) / 2;
}

export type DragPose = { raw: number; phase: number; angle: number; detent: number };

function dragMargin(gripRadius: number): number {
  const arcDegrees = DRAG_HALF_BAND_PX / gripRadius * (180 / Math.PI);
  return Math.max(DETENT_STEP * 0.1, arcDegrees);
}

function dragCog(angle: number, anchor: number): number {
  const radiansPerDegree = 2 * Math.PI / DETENT_STEP;
  return angle - DRAG_COG_GAIN * Math.sin((angle - anchor) * radiansPerDegree) / radiansPerDegree;
}

export function dragPose(previous: DragPose, delta: number, gripRadius: number): DragPose {
  const raw = previous.raw + delta;
  if (delta === 0) return previous;
  const margin = dragMargin(gripRadius);
  const atStop = previous.phase < MIN_ANGLE || previous.phase > MAX_ANGLE;
  const latched = Math.min(raw + margin, Math.max(previous.phase, raw - margin));
  const share = Math.max(0, Math.min(1, (latched - previous.phase) / delta));
  const phase = previous.phase + (atStop ? delta : delta * share);
  const limited = clampDragAngle(phase);
  const detent = nearestDetent(limited);
  if (phase < MIN_ANGLE || phase > MAX_ANGLE) {
    return { raw: raw + limited - phase, phase: limited, angle: drawnAngle(limited), detent };
  }
  const anchor = detentAngle(detent);
  const slack = raw - phase;
  const stopDistance = slack < 0 ? phase - MIN_ANGLE : MAX_ANGLE - phase;
  const edgeFade = Math.min(Math.cos((phase - anchor) * Math.PI / DETENT_STEP), 2 * stopDistance / DETENT_STEP);
  const sensed = phase + slack * SLACK_FEEDBACK * edgeFade;
  return { raw, phase, angle: dragCog(sensed, anchor), detent };
}

export function gripAt(angle: number): DragPose {
  const detent = nearestDetent(angle);
  if (angle < MIN_ANGLE || angle > MAX_ANGLE) {
    const raw = rawAngle(angle);
    return { raw, phase: raw, angle, detent };
  }
  const anchor = detentAngle(detent);
  if (angle === anchor) return { raw: anchor, phase: anchor, angle, detent };
  let low = anchor - DETENT_STEP / 2;
  let high = anchor + DETENT_STEP / 2;
  for (let round = 0; round < 28; round++) {
    const guess = (low + high) / 2;
    if (dragCog(guess, anchor) < angle) low = guess;
    else high = guess;
  }
  const raw = (low + high) / 2;
  return { raw, phase: raw, angle, detent };
}

function rubberBand(excess: number): number {
  return STOP_LIMIT * (1 - 1 / (excess * DETENT_GAIN / STOP_LIMIT + 1));
}

function undoRubberBand(excess: number): number {
  return excess * STOP_LIMIT / ((STOP_LIMIT - excess) * DETENT_GAIN);
}

function clampDetent(index: number): number {
  return Math.max(0, Math.min(MAX_DETENT, index));
}

export function detentForKey(key: string, index: number): number | undefined {
  switch (key) {
    case "ArrowUp":
    case "ArrowRight":
      return clampDetent(index + 1);
    case "ArrowDown":
    case "ArrowLeft":
      return clampDetent(index - 1);
    case "PageUp":
      return clampDetent(index + 4);
    case "PageDown":
      return clampDetent(index - 4);
    case "Home":
      return 0;
    case "End":
      return MAX_DETENT;
  }
}

export function scalePoint(angle: number, radius: number): { x: number; y: number } {
  const radians = angle * Math.PI / 180;
  return { x: 50 + radius * Math.sin(radians), y: 50 - radius * Math.cos(radians) };
}
