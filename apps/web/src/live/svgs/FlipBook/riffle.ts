/** How quickly a flung book slows (or a held one picks up) toward its own pace, per second. */
const SETTLE_RATE = 2.6;
const SNAP = 0.05;

/** Turns the pages for `seconds`: the speed eases exponentially toward `target`, and the position follows it exactly. */
export function coast(position: number, speed: number, target: number, seconds: number): { position: number; speed: number } {
  const decay = Math.exp(-SETTLE_RATE * seconds);
  const gap = speed - target;
  const travelled = target * seconds + (gap * (1 - decay)) / SETTLE_RATE;
  const next = target + gap * decay;
  return { position: position + travelled, speed: Math.abs(next - target) < SNAP ? target : next };
}
