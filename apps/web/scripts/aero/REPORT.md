# Air Lab: accuracy per megabyte

**Not every goal passed.** The solver holds a cell in less than half the memory, comes closer to published drag on average, and puts an error on every load that held up on shapes it was never tuned on. It is not within 5% on every load, its errors are wide, and one climb's lift on the 25° Ahmed body can end 25% off.

## What there was, and what there is now

| | Before (`e8e4abc`) | Now |
|---|---|---|
| Memory for a solved cell, on the grids each runs | 97 to 149 bytes | 41 to 52 bytes |
| A solve | one grid from still air, one reading | a climb of 10 to 17 grids, or 3 for the race car, each from the last one's air, weighed together |
| An error on each load | none | a 90% error that held the published value in 46 of 48 tuning readings and 16 of 16 held-out ones. It averages 19% and 13% of the load |
| States | one | Live, Refining, Converged |
| Mean miss in drag, ten turbulent shapes, four goes each | 10.2%, worst 46% | 6.4%, worst 22%. Closer on six shapes, level on the plate, further off on the wing at 8°, the cube and the disc |
| Mean miss in lift, four shapes, four goes each | 10.3%, worst 37% | 5.0%, worst 25% |
| Lift on the 25° Ahmed body | from 1% to 37% low over four seats | 1% high on average, from 19% low to 25% high over four climbs, and by luck (see What failed). Its floor now starts nearer the body, which the old solver was not given |
| Laminar flow past blunt shapes, memory to 5% | 14 to over 46 MB | 3 to 8 MB, or 6 to 12 MB with the old solver's kind of wall |
| Most memory held in the app | not measured | 191 MB, everything counted |

## What is new

Searches found relatives of each part and no equivalent of the whole: populations rebuilt from 20 bytes of moments on a *refined* grid that steps in place, and a climb in which no two grids sit alike, whose scatter and drift give the error while the picture stays up. Take either idea out of the climb and the mean miss in drag goes from 7% to 16 or 18%. `COMPARISON.md` has the search.

## Against the goals

| Goal | | Measured |
|---|---|---|
| Live p95 under 16 ms a frame | **No** | 18.0 to 18.6 ms, median 16.7, on a 60 Hz screen that allows no less than 16.7 |
| Answers a change within 100 ms | **In part** | the card says it is on it in 10 to 30 ms for a shape and 250 ms for a speed. New loads take 1 to 2 s, and up to 5 s for the race car |
| Key loads within 5% in 60 s | **No** | drag of ten turbulent shapes is off by 6% on average. Lift on the 25° Ahmed body is 19% low to 25% high, and wing drag up to 22% low |
| 256 MB of GPU memory, 1 GB of tab, 5 MB of download | Yes | 191 MB, 237 MB of JavaScript heap, no model weights. Detail set by hand may take up to about 500 MB |
| 5% error on a quarter of the memory, no slower | **In part** | 2 to 7 times less for laminar cylinders and spheres. No gain for the step. On turbulent shapes neither solver stays within 5% reliably enough to say |
| Beats a uniform grid at 256 MB on every held-out shape | **No** | it does on the wing and the plate. The rod's uniform grid was in range where the climb read 6% low, on 3 times the memory and 5 times the time. That grid is coarse, so winning says little |
| Errors hold the truth as often as they say | Yes | 96% on tuning readings, or 95% without those that can hardly miss, and 16 of 16 on held-out ones |
| Taking an idea out takes its gain away | Yes | see above |
| No equivalent found | Yes | by web search, not a professional patent search |
| Ten minutes without a fault or a missed frame | **In part** | 11 minutes, no crash or lost GPU. Some frames were late |
| A demo of old beside new | Yes | `bun run air:demo` |
| A fresh reviewer gets the same results | **In part** | runs repeated at the same settings came out within a tenth of a percent. From a new grid position, lift on the 25° Ahmed body and drag of the wing at 6° fell outside the spread first reported, and are now part of it. It also found a crash, a memory peak of 253 MB and a dozen claims that were unfair or too strong. Those are mended, and it checked the mending |

## Where it holds

Turbulent flow at Reynolds numbers from 7 × 10⁴ to 6 × 10⁶ and under 100 m/s. The card says when a run is outside that, as a car at speed is. Boundary layers are taken as turbulent from the start.

## What failed

- **Wing drag** reads low. Four other ways to read it were tried and each was worse.
- **Lift on the 25° Ahmed body** was 11 to 56% high. Starting the floor one body length ahead brought the mean of four climbs to within 1%, but that is luck: on 280 cells the solver settles near 0.19, where 0.345 was measured. Air does not come back to the slant as it should.
- **Layers of slow air beside a wall** grow about three times too fast at 14 mm cells, and the old solver's 1.4 times. The flux limiter does it. The mend is known and waits on the slant. `FLOOR.md` has both.
- **Air on the 25° slant.** Easing the limiter in open air brings it back at 25° and not at 35° on 280 cells, but climbs end on 168, where it took the mean miss in lift from 6% to 23%. It was dropped. `SLANT.md` has it.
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
