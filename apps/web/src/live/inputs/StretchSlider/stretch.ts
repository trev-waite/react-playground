
export const MAX_VALUE = 100;
export const MAX_STRETCH = 0.14;
export const CALM_SPEED = 1.1;
const STRETCH_PER_SPEED = 0.05;
export const THINNING = 0.45;
export const POP_SQUASH = 0.7;
export const POP_KICK = 2.4;
export const TOUCH_SLOP = 6;

export type Spring = { stiffness: number; damping: number };
export const STRETCH_SPRING: Spring = { stiffness: 420, damping: 24 };
export const FOLLOW_SPRING: Spring = { stiffness: 4900, damping: 140 };

export const MIN_FILL = 84;
export const HANDLE_INSET = 14;
export const POP_SPRING: Spring = { stiffness: 620, damping: 11 };
export const PARK_GAP = 8;
export const HANDLE_HEIGHT = 0.44;
const HALF_OVERLAP = 3;
const SPLIT_SHRINK = 0.15;
const SPLIT_EASE = 14;
const FILL_GONE_BY = 0.7;

export function clampValue(value: number): number {
  return Math.min(MAX_VALUE, Math.max(0, Math.round(value)));
}

export function layoutX(clientX: number, renderedLeft: number, renderedWidth: number, layoutWidth: number): number {
  const scale = layoutWidth > 0 && renderedWidth > 0 ? renderedWidth / layoutWidth : 1;
  return (clientX - renderedLeft) / scale;
}

export function lineX(fraction: number, parked: number, width: number): number {
  return parked + (width - HANDLE_INSET - parked) * Math.min(1, Math.max(0, fraction));
}

export function lineFraction(x: number, parked: number, width: number): number {
  const span = width - HANDLE_INSET - parked;
  return span > 0 ? Math.min(1, Math.max(0, (x - parked) / span)) : 0;
}

export function keyValue(key: string, value: number, large: boolean): number | null {
  const step = large ? 10 : 1;
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return clampValue(value + step);
    case "ArrowLeft":
    case "ArrowDown":
      return clampValue(value - step);
    case "PageUp":
      return clampValue(value + 10);
    case "PageDown":
      return clampValue(value - 10);
    case "Home":
      return 0;
    case "End":
      return MAX_VALUE;
    default:
      return null;
  }
}

export function settle(raw: number, showing: number): number {
  return Math.abs(raw - showing) >= 1 ? clampValue(raw) : showing;
}

export function fills(previous: number, next: number): boolean {
  return previous < MAX_VALUE && next >= MAX_VALUE;
}

export function stretchFor(speed: number): number {
  const excess = Math.max(0, Math.abs(speed) - CALM_SPEED);
  if (excess === 0) return 0;
  return Math.sign(speed) * Math.min(MAX_STRETCH, excess * STRETCH_PER_SPEED);
}

export function touchIntent(dx: number, dy: number): "slide" | "scroll" | null {
  if (Math.hypot(dx, dy) < TOUCH_SLOP) return null;
  return Math.abs(dx) > Math.abs(dy) ? "slide" : "scroll";
}

export type PillShape = { scaleX: number; scaleY: number; shiftX: number };

export function pillShape(stretch: number, pop: number, width: number): PillShape {
  const reach = Math.abs(stretch);
  return {
    scaleX: 1 + reach + pop,
    scaleY: Math.max(0.5, 1 - reach * THINNING - pop * POP_SQUASH),
    shiftX: (stretch * width) / 2,
  };
}

export function shapedX(x: number, shape: PillShape, width: number): number {
  const center = width / 2;
  return center + shape.shiftX + (x - center) * shape.scaleX;
}

export function fillFor(x: number, parked: number, width: number): { offset: number; opacity: number } {
  const edge = MIN_FILL - HANDLE_INSET;
  if (x >= edge || edge <= parked) return { offset: x + HANDLE_INSET - width, opacity: 1 };
  const gone = Math.min(1, (edge - x) / (edge - parked) / FILL_GONE_BY);
  return { offset: MIN_FILL * (1 - gone) - width, opacity: 1 - smooth((gone - 0.6) / 0.4) };
}

export type NumberBox = { left: number; right: number; half: number };

function smooth(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

export function splitAt(x: number, parked: number, number: NumberBox, width: number): number {
  const clear = width / 2 + 1;
  const left = number.left - clear;
  const right = number.right + clear;
  if (x >= left && x <= right) return 1;
  if (x > right) return smooth(1 - (x - right) / SPLIT_EASE);
  return left > parked ? smooth((x - parked) / (left - parked)) : 0;
}

export function parkedX(number: NumberBox, width: number): number {
  return number.left - PARK_GAP - width / 2;
}

export type Half = { y: number; scale: number };

export function halfLength(channel: number): number {
  return (channel * HANDLE_HEIGHT + HALF_OVERLAP) / 2;
}

export function topHalf(split: number, channel: number, number: NumberBox): Half {
  const length = halfLength(channel);
  const joined = -(channel * HANDLE_HEIGHT) / 2 + length / 2;
  const scale = 1 - SPLIT_SHRINK * split;
  const apart = -(number.half + (length * scale) / 2);
  return { y: joined + (apart - joined) * split, scale };
}

export type SpringState = { value: number; velocity: number };

export function stepSpring(state: SpringState, target: number, spring: Spring, dt: number): SpringState {
  let { value, velocity } = state;
  const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    velocity += (-spring.stiffness * (value - target) - spring.damping * velocity) * h;
    value += velocity * h;
  }
  return { value, velocity };
}

export function atRest(state: SpringState, target: number): boolean {
  return Math.abs(state.value - target) < 0.0005 && Math.abs(state.velocity) < 0.005;
}
