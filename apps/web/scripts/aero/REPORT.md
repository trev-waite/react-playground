# Air Lab: accuracy per megabyte

**Not every goal passed.** The solver holds four times as many cells in the same memory, ends closer to published drag on most shapes, and puts an error on every load that held up on shapes it was never tuned on. It is not within 5% on every load, and it does not beat a uniform grid on every held-out shape.

## What there was, and what there is now

| | Before (`e8e4abc`) | Now |
|---|---|---|
| Memory for a solved cell | about 140 bytes | 33 to 38 bytes |
| A solve | one grid from still air, one reading | a climb of 10 to 18 grids, each from the last one's air, weighed together |
| An error on each load | none | a 90% error that held the published value in 33 of 36 tuning readings and 12 of 12 held-out ones |
| States | one | Live, Refining, Converged |
| Laminar flow past blunt shapes, memory to 5% | 14 to over 46 MB | 3 to 8 MB |
| Lid-driven cavity at Re 1000, held out | blew up at every size | 0.8% off at 128 cells |
| Most memory held in the app | not measured | 192 MB, everything counted |

## What is new

Searches found relatives of each part and no equivalent of the whole: populations rebuilt from 20 bytes of moments on a *refined* grid that steps in place, and a climb in which no two grids sit alike, whose scatter and drift give the error while the picture stays up. Take either idea out of the climb and the mean miss in drag goes from 6% to 16 or 18%. `COMPARISON.md` has the search.

## Against the goals

| Goal | | Measured |
|---|---|---|
| Live p95 under 16 ms a frame | **No** | 18.3 to 18.5 ms, median 16.7, on a 60 Hz screen that allows no less than 16.7 |
| Answers a change within 100 ms | **In part** | the card says it is on it in 10 to 40 ms. New loads take 1 to 2 s, and 5 s for a new race car, as a new shape needs a new grid |
| Key loads within 5% in 60 s | **No** | drag of ten turbulent shapes is off by 5% on average, but not on each. Lift on the 25° Ahmed body is 11 to 32% high, and wing drag up to 21% low |
| 256 MB of GPU memory, 1 GB of tab, 5 MB of download | Yes | 192 MB, 237 MB of JavaScript heap, no model weights |
| 5% error on a quarter of the memory, no slower | **In part** | 5 to 7 times less for laminar cylinders and spheres. 2.4 to 2.9 times for the Ahmed body's drag. No gain for the step |
| Beats a uniform grid at 256 MB on every held-out shape | **No** | it does on the wing and the plate. The rod's uniform grid was in range where the climb read 6% low, on 3 times the memory and 5 times the time |
| Errors hold the truth as often as they say | Yes | 92% on tuning readings, 12 of 12 on held-out ones |
| Taking an idea out takes its gain away | Yes | see above |
| No equivalent found | Yes | by web search, not a professional patent search |
| Ten minutes without a fault or a missed frame | **In part** | 11 minutes, no crash or lost GPU. Some frames were late |
| A demo of old beside new | Yes | `bun run air:demo` |
| A fresh reviewer gets the same results | @REVIEW@ | |

## Where it holds

Turbulent flow at Reynolds numbers from 7 × 10⁴ to 6 × 10⁶ and under 100 m/s. The card says when a run is outside that, as a car at speed is. Boundary layers are taken as turbulent from the start.

## What failed

- **Wing drag** reads low. Four other ways to read it were tried and each was worse.
- **Lift on the 25° Ahmed body** reads high. More cells on the roof, in the far field and one more size made no difference or made drag worse.
- **Air between close walls** ran away once in eight positions under the race car's front wing at 300 cells along. Starting finer avoids it there. The cause is not known.
- **Left out:** learned corrections, a sensitivity view and reverse aerodynamics. `DECISIONS.md` 10 says why.

It stops here because each way left to close those misses had failed three times, and none of the last experiments on accuracy cut the mean miss.

## Running it

```sh
bun run air:check                 # climbs on every published shape, a minute each
bun run air:check --held          # the same on the shapes kept back
bun run air:bench                 # old solver against new, one grid at a time
bun run air:demo cube             # old beside new, in a window
```

`BENCHMARK.md` has the numbers, `EXPERIMENTS.md` what was tried, `AirLab.md` the method and its limits.
