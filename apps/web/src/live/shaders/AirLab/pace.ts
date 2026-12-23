import { effort } from "./grid";

// Seconds of settling worth raising the detail for, and too many to sit through.
const QUICK = 90,
  LONG = 240;
const KEY = "air-lab-detail";

/** The detail a device should run, given how long this one would take it to settle at `grid`. */
export function fit(grid: number, seconds: number, wheels: boolean, top: number) {
  const takes = (g: number) => seconds * effort(grid, g, wheels);
  let best = grid;
  while (best < top && takes(best + 1) <= QUICK) best++;
  while (best > 0 && takes(best) > LONG) best--;
  return best;
}

/** How many steps of detail above or below the usual this device was last found to manage. */
export function recall(usual: number) {
  try {
    const kept = Number(localStorage.getItem(KEY) ?? usual);
    return Number.isInteger(kept) && Math.abs(kept) <= 3 ? kept : usual;
  } catch {
    return usual;
  }
}
export function keep(steps: number) {
  try {
    localStorage.setItem(KEY, String(steps));
  } catch {
    // Storage can be off. The device is then measured again next time.
  }
}
