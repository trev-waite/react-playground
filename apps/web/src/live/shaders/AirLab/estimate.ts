/** A value and how far off it may be: nine times in ten the true one should lie within `error` of it. */
export type Estimate = { value: number; error: number };

// Set on the shapes `BENCHMARK.md` lists as development cases, and on nothing else.
// Loads drift with cell size to this power, by one of so many times what the grid's position sways them.
const TREND = 1,
  DRIFTS = [0.25, 0.5, 1, 2, 4, 8, 16],
  // The finest grid is seldom further off than this much of the load by its drift alone.
  FAR = 0.4,
  // Start with twice the odds on linear decay. Some climbs lose scatter much faster as cells shrink.
  SWAYS = [
    { power: 1, prior: 2 },
    { power: 2, prior: 1 },
  ],
  // Typical scatter on the finest grid, as a share of the load.
  USUAL = 0.08,
  // How many readings that guess is worth.
  WORTH = 3,
  // What no grid mends: the turbulence model, the wall law and the sources themselves.
  MODEL = 0.04;

/**
 * Combines one load as read on grids of different sizes, coarse to fine, that each sit differently in their cells.
 * A reading is the true value, plus a drift that shrinks with the cells, plus a sway that depends on where
 * surfaces happen to cut them. Each strength of drift gives its own best guess, and they count by how well they
 * explain the readings and how likely so large a drift is. What scatter that leaves sets the error. `load` is how
 * large a load counts as big. The value is the readings weighed by `weights`, which also split it into the parts
 * that make it up.
 */
export function estimate(cells: number[], values: number[], load: number): Estimate & { weights: number[] } {
  // A load of nothing still has a scale to be judged by.
  const size = Math.max(load, 1e-6);
  const finest = Math.max(...cells);
  const drift = cells.map(n => (finest / n) ** TREND);
  const free = WORTH + values.length - 1;
  const guesses = SWAYS.flatMap(({ power, prior }) => {
    const trust = cells.map(n => (n / finest) ** (2 * power));
    // Include the normalisation of the likelihood. Otherwise lowering trust always improves the fit.
    const logTrust = trust.reduce((a, t) => a + Math.log(t), 0);
    const sum = (of: (i: number) => number) => cells.reduce((all, _, i) => all + of(i) * trust[i]!, 0);
    const shared = sum(i => drift[i]!),
      squared = sum(i => drift[i]! ** 2),
      totalTrust = sum(() => 1);
    // Kish effective sample size for the small-sample correction. A nearly ignored grid adds little precision.
    const effective = WORTH - 1 + totalTrust ** 2 / sum(i => trust[i]!);
    return DRIFTS.map(strength => {
      // Readings that share a lot of an unknown drift count as one.
      const odds = 1 + strength ** 2 * squared,
        k = strength ** 2 / odds,
        total = totalTrust - k * shared ** 2;
      const weights = cells.map((_, i) => (trust[i]! * (1 - k * shared * drift[i]!)) / total);
      const value = weights.reduce((all, w, i) => all + w * values[i]!, 0);
      const off = values.map(v => v - value);
      const scatter = sum(i => off[i]! ** 2) - k * sum(i => drift[i]! * off[i]!) ** 2;
      const spread = (WORTH * (USUAL * size) ** 2 + scatter) / free;
      const penalty = (strength ** 2 * spread) / (FAR * size) ** 2;
      const fit = Math.log(prior) - 0.5 * (penalty + free * Math.log(spread) + Math.log(odds) + Math.log(total) - logTrust);
      return { weights, value, effective, doubt: spread / total, fit };
    });
  });
  const best = Math.max(...guesses.map(g => g.fit));
  const shares = guesses.map(g => Math.exp(g.fit - best)),
    all = shares.reduce((a, b) => a + b, 0);
  const mixed = (of: (g: (typeof guesses)[number]) => number) => guesses.reduce((sum, g, i) => sum + (shares[i]! / all) * of(g), 0);
  const value = mixed(g => g.value);
  const doubt = mixed(g => g.doubt + (g.value - value) ** 2);
  // How many deviations hold nine in ten, more when there is little to go by.
  const ninety = 1.645 * (1 + 14 / mixed(g => g.effective) ** 2);
  return { value, error: ninety * Math.sqrt(doubt + (MODEL * size) ** 2), weights: cells.map((_, i) => mixed(g => g.weights[i]!)) };
}
