/** A value and how far off it may be: nine times in ten the true one should lie within `error` of it. */
export type Estimate = { value: number; error: number };

// Fitted on the shapes `BENCHMARK.md` lists as development cases, and on nothing else.
// Loads drift with cell size to this power, by up to so many times what the grid's position sways them.
const TREND = 1.5,
  DRIFT = 3,
  // The sway falls with cell size to this power, and is about so much of the load on the finest grid before any are seen.
  SWAY = 0.5,
  USUAL = 0.08,
  // How many readings that guess is worth.
  WORTH = 3,
  // What no grid mends: the turbulence model, the wall law and the sources themselves.
  MODEL = 0.04,
  NINETY = 1.8;

/**
 * Combines one load as read on grids of different sizes, coarse to fine, that each sit differently in their cells.
 * A reading is the true value, plus a drift that shrinks with the cells, plus a sway that depends on where
 * surfaces happen to cut them. The best guess weighs both; how well the readings then agree sets the error.
 * The weights hang on the cells alone, so parts still add up to the whole. `size` is how large a load counts as big.
 */
export function estimate(cells: number[], values: number[], size: number): Estimate {
  const finest = Math.max(...cells);
  const sway = cells.map(n => (finest / n) ** (2 * SWAY)),
    drift = cells.map(n => (finest / n) ** TREND);
  const sum = (f: (i: number) => number) => cells.reduce((all, _, i) => all + f(i) / sway[i]!, 0);
  // The drift's own size is unknown, so readings that share a lot of it count as one.
  const shared = sum(i => drift[i]!),
    k = DRIFT ** 2 / (1 + DRIFT ** 2 * sum(i => drift[i]! ** 2)),
    total = sum(() => 1) - k * shared ** 2;
  const value = sum(i => (1 - k * shared * drift[i]!) * values[i]!) / total;
  const off = values.map(v => v - value);
  const chi = sum(i => off[i]! ** 2) - k * sum(i => drift[i]! * off[i]!) ** 2;
  const spread = (WORTH * (USUAL * size) ** 2 + chi) / (WORTH + values.length - 1);
  return { value, error: NINETY * Math.sqrt(spread / total + (MODEL * size) ** 2) };
}
