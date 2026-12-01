export const TITLES = ["Slow light", "Quiet form", "Fine lines", "Open space"] as const;

export const HOLD_MS = 2800;
export const CUT_MS = 1100;
export const STAGGER = 0.38;

const SPRING = 210;
const DAMPING = 17;

export function easeInOutExpo(progress: number): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  return progress < 0.5 ? 2 ** (20 * progress - 10) / 2 : (2 - 2 ** (-20 * progress + 10)) / 2;
}

export function stripProgress(cut: number, strip: number, strips: number): number {
  const delay = strips > 1 ? (strip / (strips - 1)) * STAGGER : 0;
  return Math.min(1, Math.max(0, (cut - delay) / (1 - STAGGER)));
}

export function cutOffsets(cut: number, strip: number, strips: number): { leaving: number; arriving: number } {
  const eased = easeInOutExpo(stripProgress(cut, strip, strips));
  return { leaving: eased, arriving: eased - 1 };
}

export type Shear = { offset: number; speed: number };

export function settleShear(shear: Shear, seconds: number): Shear {
  let { offset, speed } = shear;
  let left = seconds;
  while (left > 0) {
    const step = Math.min(left, 1 / 120);
    speed += (-SPRING * offset - DAMPING * speed) * step;
    offset += speed * step;
    left -= step;
  }
  return { offset, speed };
}

export function shearAtRest({ offset, speed }: Shear): boolean {
  return Math.abs(offset) < 0.05 && Math.abs(speed) < 0.5;
}

export function pullAt(stripCenter: number, pointerY: number, reach: number): number {
  const distance = (stripCenter - pointerY) / reach;
  return Math.exp(-distance * distance);
}

export function fitFontSize(widest: number, measuredAt: number, width: number, height: number): number {
  const byWidth = (width * 0.8 * measuredAt) / Math.max(1, widest);
  return Math.max(18, Math.min(byWidth, height * 0.34));
}

export function linesFor(title: string, portrait: boolean): string[] {
  return portrait ? title.split(" ") : [title];
}

export type Clock = { frozenSince: number | undefined };

export function freezeClock(clock: Clock, now: number): void {
  clock.frozenSince ??= now;
}

/** Restarts the clock once nothing holds it, and returns how long it stood still, however its pauses overlapped. */
export function thawClock(clock: Clock, now: number, held: boolean): number {
  if (held || clock.frozenSince === undefined) return 0;
  const gap = now - clock.frozenSince;
  clock.frozenSince = undefined;
  return gap;
}
