/** Points along the middle of the ribbon, from the end in your hand to the loose one. */
export const NODES = 72;
/** One step of the cloth, in seconds. Fixed, so it moves the same on every screen. */
export const STEP = 1 / 120;
/** How much of the pull along the ribbon each point passes back up it. Less makes it heavy, more makes it whip. */
const PASSED_BACK = 0.92;
/** Air holds back what moves across the ribbon far more than what slides along it, so it follows its own path. */
const DRAG_ACROSS = 5.5;
const DRAG_ALONG = 1.4;
/** How strongly the cloth smooths out its own folds, per step. */
const STIFFNESS = 0.16;

/** How much each point's speed is evened out with its neighbours', per step. It irons out creases and leaves the big waves. */
const IRONING = 0.35;

export type Cloth = {
  x: Float64Array;
  y: Float64Array;
  speedX: Float64Array;
  speedY: Float64Array;
  /** The distance between neighbours, which never changes. */
  gap: number;
};

/** The air's own speed at a point, in pixels a second. */
type Air = (x: number, y: number, along: number, out: { x: number; y: number }) => void;

/** A straight ribbon of `length` running back from (x, y) along (dirX, dirY). */
export function layOut(x: number, y: number, dirX: number, dirY: number, length: number): Cloth {
  const gap = length / (NODES - 1);
  return {
    x: Float64Array.from({ length: NODES }, (_, index) => x + dirX * gap * index),
    y: Float64Array.from({ length: NODES }, (_, index) => y + dirY * gap * index),
    speedX: new Float64Array(NODES),
    speedY: new Float64Array(NODES),
    gap,
  };
}

/** Moves the held end to (headX, headY) and makes the ribbon `length` long, keeping the shape it hangs in. */
export function refit(cloth: Cloth, headX: number, headY: number, length: number): void {
  const { x, y } = cloth;
  cloth.gap = length / (NODES - 1);
  let beforeX = x[0]!;
  let beforeY = y[0]!;
  x[0] = headX;
  y[0] = headY;
  for (let index = 1; index < NODES; index++) {
    const oldX = x[index]!;
    const oldY = y[index]!;
    const stretch = cloth.gap / (Math.hypot(oldX - beforeX, oldY - beforeY) || 1);
    x[index] = x[index - 1]! + (oldX - beforeX) * stretch;
    y[index] = y[index - 1]! + (oldY - beforeY) * stretch;
    beforeX = oldX;
    beforeY = oldY;
  }
}

const air = { x: 0, y: 0 };

/** Moves the held end to (headX, headY) and lets the rest follow it through the air. */
export function step(cloth: Cloth, headX: number, headY: number, blow: Air): void {
  const { x, y, speedX, speedY, gap } = cloth;
  let beforeX = x[0]!;
  let beforeY = y[0]!;
  speedX[0] = (headX - beforeX) / STEP;
  speedY[0] = (headY - beforeY) / STEP;
  x[0] = headX;
  y[0] = headY;
  const across = Math.exp(-DRAG_ACROSS * STEP);
  const alongDrag = Math.exp(-DRAG_ALONG * STEP);
  for (let index = 1; index < NODES; index++) {
    const oldX = x[index]!;
    const oldY = y[index]!;
    let tangentX = oldX - beforeX;
    let tangentY = oldY - beforeY;
    const size = Math.sqrt(tangentX * tangentX + tangentY * tangentY) || 1;
    tangentX /= size;
    tangentY /= size;
    blow(oldX, oldY, index / (NODES - 1), air);
    const relativeX = speedX[index]! - air.x;
    const relativeY = speedY[index]! - air.y;
    const slide = relativeX * tangentX + relativeY * tangentY;
    const nextX = oldX + (air.x + (relativeX - slide * tangentX) * across + slide * tangentX * alongDrag) * STEP;
    const nextY = oldY + (air.y + (relativeY - slide * tangentY) * across + slide * tangentY * alongDrag) * STEP;

    const holdX = x[index - 1]!;
    const holdY = y[index - 1]!;
    let awayX = nextX - holdX;
    let awayY = nextY - holdY;
    if (index > 1) {
      awayX += (2 * holdX - x[index - 2]! - nextX) * STIFFNESS;
      awayY += (2 * holdY - y[index - 2]! - nextY) * STIFFNESS;
    }
    const away = Math.sqrt(awayX * awayX + awayY * awayY) || 1;
    const placedX = holdX + (awayX / away) * gap;
    const placedY = holdY + (awayY / away) * gap;
    x[index] = placedX;
    y[index] = placedY;
    speedX[index] = (placedX - oldX) / STEP;
    speedY[index] = (placedY - oldY) / STEP;
    if (index > 1) {
      speedX[index - 1] = speedX[index - 1]! - ((placedX - nextX) / STEP) * PASSED_BACK;
      speedY[index - 1] = speedY[index - 1]! - ((placedY - nextY) / STEP) * PASSED_BACK;
    }
    beforeX = oldX;
    beforeY = oldY;
  }

  let lastX = speedX[0]!;
  let lastY = speedY[0]!;
  for (let index = 1; index < NODES - 1; index++) {
    const ownX = speedX[index]!;
    const ownY = speedY[index]!;
    speedX[index] = ownX + ((lastX + speedX[index + 1]!) / 2 - ownX) * IRONING;
    speedY[index] = ownY + ((lastY + speedY[index + 1]!) / 2 - ownY) * IRONING;
    lastX = ownX;
    lastY = ownY;
  }
}
