import { type Model, models } from "./cases";
import { effort } from "./grid";

// Seconds of settling worth raising the detail for, and too many to sit through.
const QUICK = 90,
  LONG = 240;
const KEY = "air-lab-detail";

/** The detail each model was found to suit on this device. Models differ too much in cost for one to speak for another. */
type Found = Partial<Record<Model, number>>;

/** The detail a device should run, given how long this one would take it to settle at `grid`. */
export function fit(grid: number, seconds: number, wheels: boolean, top: number) {
  const takes = (g: number) => seconds * effort(grid, g, wheels);
  let best = grid;
  while (best < top && takes(best + 1) <= QUICK) best++;
  while (best > 0 && takes(best) > LONG) best--;
  return best;
}

/** What was kept for the built-in models. An imported file says nothing about the next one. */
export function recall(): Found {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (typeof kept !== "object" || !kept) return {};
    return Object.fromEntries(Object.entries(kept).filter(([model, grid]) => models.includes(model as Model) && model !== "Your model" && [0, 1, 2, 3].includes(grid as number)));
  } catch {
    return {};
  }
}
export function keep(model: Model, grid: number) {
  if (model === "Your model") return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...recall(), [model]: grid }));
  } catch {
    // Storage can be off. The device is then measured again next time.
  }
}
