export const MAX_DETENT = 20;
export const MIN_ANGLE = -135;
export const MAX_ANGLE = 135;
export const DETENT_STEP = (MAX_ANGLE - MIN_ANGLE) / MAX_DETENT;

const DETENT_GAIN = 0.35;
const DETENT_CORE = 0.3;
const SHOULDER = 0.5 - DETENT_CORE;
const SHOULDER_GAIN = (1 - DETENT_GAIN) / SHOULDER;
const STOP_LIMIT = 8;

function cogOffset(offset: number): number {
  const distance = Math.abs(offset);
  const progress = Math.max(0, (distance - DETENT_CORE) / SHOULDER);
  const shoulder = (progress - Math.sin(Math.PI * progress) / Math.PI) * SHOULDER / 2;
  return Math.sign(offset) * (distance * DETENT_GAIN + SHOULDER_GAIN * shoulder);
}

const HYSTERESIS = DETENT_STEP * (0.5 - cogOffset(0.4));

export function detentAngle(index: number): number {
  return MIN_ANGLE + index * DETENT_STEP;
}

export function nearestDetent(angle: number): number {
  return clampDetent(Math.round((angle - MIN_ANGLE) / DETENT_STEP));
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

export function indicatedDetent(angle: number, previous: number): number {
  const lower = nearestDetent(angle - HYSTERESIS);
  const upper = nearestDetent(angle + HYSTERESIS);
  return Math.min(upper, Math.max(previous, lower));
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
