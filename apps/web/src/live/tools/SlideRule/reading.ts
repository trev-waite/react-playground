export const SLIDE_MIN = -0.75;
export const SLIDE_MAX = 0.75;

const EDGE = 1e-9;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundReading(value: number): number {
  return Number(value.toPrecision(3));
}

export function formatReading(value: number): string {
  return roundReading(value).toPrecision(3);
}

/** The D value under the C index the slide is set against: its left 1, or its right 10 once the slide runs left. */
export function indexValue(slide: number): number {
  return slide >= 0 ? 10 ** slide : 10 ** (1 + slide);
}

export function cursorOnC(slide: number, cursor: number): number | undefined {
  const offset = cursor - slide;
  if (offset < -EDGE || offset > 1 + EDGE) return undefined;
  return 10 ** clamp(offset, 0, 1);
}

type Reading = { factor: number; multiplier: number | undefined; product: number | undefined; exact: boolean };

export function readRule(slide: number, cursor: number): Reading {
  const index = indexValue(slide);
  const factor = roundReading(index);
  const onC = cursorOnC(slide, cursor);
  if (onC === undefined) return { factor, multiplier: undefined, product: undefined, exact: true };
  const multiplier = roundReading(onC);
  const product = roundReading(index * onC);
  return { factor, multiplier, product, exact: Math.abs(factor * multiplier - product) < 1e-9 };
}

export function stepValue(value: number, direction: 1 | -1, coarse = false): number {
  const reference = direction < 0 ? value * (1 - EDGE) : value;
  const step = 10 ** (Math.floor(Math.log10(reference)) - (coarse ? 1 : 2));
  const units = value / step;
  const next = direction > 0 ? Math.floor(units + 1e-6) + 1 : Math.ceil(units - 1e-6) - 1;
  return roundReading(next * step);
}

/**
 * Steps the index reading. Each index stops at its end of the travel; they hand over only at the centre, where the
 * slide's 1 and 10 sit over the stator's 1 and 10 and nothing moves.
 */
export function stepSlide(slide: number, direction: 1 | -1, coarse = false): number {
  const next = stepValue(indexValue(slide), direction, coarse);
  if (slide < 0) return next >= 10 ? 0 : Math.max(SLIDE_MIN, Math.log10(next) - 1);
  if (next < 1) return Math.log10(stepValue(10, -1, coarse)) - 1;
  return Math.min(SLIDE_MAX, Math.log10(next));
}

export function stepCursor(cursor: number, direction: 1 | -1, coarse = false): number {
  return clamp(Math.log10(stepValue(10 ** cursor, direction, coarse)), 0, 1);
}
