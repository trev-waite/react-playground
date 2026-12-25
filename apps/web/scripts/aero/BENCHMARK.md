# Air Lab benchmark

## The machine

| | |
|---|---|
| Model | MacBookPro16,1 (16-inch, 2019), 8-core Intel Core i9 at 2.3 GHz, 32 GB |
| GPU | AMD Radeon Pro 5500M, 8 GB, asked for as `high-performance`. The Intel UHD 630 is not used |
| System | macOS 26.7.5 (25G450) |
| Browser | Chrome 159.0.8154.113 |

## Running it

```sh
bun run air:bench            # old and new solver, one grid at a time, at every size. About an hour
bun run air:bench --held     # the same on the held-out flows
bun run air:check            # the app's own climb on every published shape, a minute each
bun run air:check --held     # the same on the held-out shapes
bun run air:demo cube        # old beside new, in a window

# the uniform grid, the climb with a part left out, and the chart below
bun run air:bench --held --even=256
bun run air:check --without=seats
bun run air:check --without=start
bun run air:chart results.json results-climbs.json
```

The old solver is taken from git at `e8e4abc`, with only the switches `baseline.ts` lists: a viscosity, a cell size, and laminar flow. With those off its shaders are the ones that shipped. That version, frozen, is BASELINE.

Runs share the GPU with nothing else. Time is time spent solving; growing a grid happens in a worker while the grid before it solves. Memory is every buffer the solver holds. For a climb it is the most held at once, when two grids are.

## References

A value inside a range counts as right, and one outside it is measured from the nearer end.

| Case | Reference | Source |
|---|---|---|
| Taylor–Green vortex, Re 100 | exact | speed error against the analytic decay |
| Lid-driven cavity, Re 100, 400; *1000* | speed on the centreline | Ghia, Ghia and Shin (1982), Table I |
| Backward-facing step, Re 100; *Re 200* | reattachment at 2.922; *4.982* step heights | Erturk (2008) |
| Cylinder, Re 100; *Re 40* | Cd 1.316 to 1.35, St 0.164 to 0.165; *Cd 1.53 to 1.57* | spread of published values |
| Sphere, Re 100; *Re 200* | Cd 1.079 to 1.10; *0.757 to 0.81* | spread of published values |
| Ahmed body 25° | Cd 0.285 to 0.299, Cl 0.345 | see `AirLab.md` |
| Ahmed body 35° | Cd 0.257 to 0.260 | see `AirLab.md` |
| Wing at 0°, 4°, 8°; *6°* | Cd 0.0118, 0.017 to 0.018, 0.035 to 0.037; *0.0247 to 0.0267*. Cl 0, 0.300 to 0.315, 0.600 to 0.630; *0.450 to 0.4725* | theory, see `AirLab.md` |
| Cube, disc; *square plate, rod end on* | Cd 1.05, 1.17; *1.18 to 1.28, 0.81 to 0.85* | tables of bluff shapes. Published values vary by about a tenth |

*Held-out cases are in italics.* They were chosen before the new solver first ran and were not run while anything was being changed. The rod's mesh was mended after its first run, as `DECISIONS.md` 13 sets out.

## Results

![Error in drag against memory](error-by-memory.svg)

### Laminar flow, one grid at a time

"Before" is BASELINE. Each cell gives the miss and the memory held.

| Case | Size | Before | Now |
|---|---:|---:|---:|
| Taylor–Green vortex | 32 | 0.1%, 0.3 MB | 0.2%, 0.3 MB |
| | 64 | 2.1%, 1.3 MB | 0.5%, 1.3 MB |
| | 128 | 23%, 5.2 MB | 4.2%, 5.1 MB |
| Cavity Re 100 | 64 | 0.33%, 1.6 MB | 0.33%, 1.5 MB |
| Cavity Re 400 | 32 | blew up | 8.8%, 0.4 MB |
| | 64 | 0.9%, 1.6 MB | 0.9%, 1.5 MB |
| *Cavity Re 1000* | 64 | blew up | 9.2%, 1.5 MB |
| | 128 | blew up | 0.8%, 5.6 MB |
| Step Re 100 | 12 | 2.0%, 5.8 MB | 2.9%, 5.6 MB |
| | 24 | 0.3%, 20.8 MB | 0.2%, 17.7 MB |
| *Step Re 200* | 12 | 1.7%, 5.8 MB | 2.6%, 5.6 MB |
| | 24 | 2.4%, 20.8 MB | 0.5%, 17.7 MB |
| Cylinder Re 100, drag and Strouhal number | 12 | 2.2% and 52%, 11.9 MB | 2.8% and 2.7%, 5.6 MB |
| | 32 | 0% and 4.1%, 41.6 MB | 1.1% and 0.8%, 17.4 MB |
| *Cylinder Re 40* | 8 | 8.5%, 6.2 MB | 1.0%, 2.7 MB |
| | 16 | 2.8%, 13.7 MB | 0%, 6.4 MB |
| Sphere Re 100 | 16 | 17%, 18.4 MB | 2.5%, 8.1 MB |
| | 32 | 12%, 46.2 MB | 0%, 17.0 MB |
| *Sphere Re 200* | 16 | 26%, 18.4 MB | 1.7%, 8.1 MB |
| | 32 | 16%, 46.2 MB | 0%, 17.0 MB |

Finer vortices get worse because they turn more slowly here, and the slowest air meets the rounding of 16-bit numbers. Mass drifts by 2 parts in a million of the density or less, where it drifted by 30. The vortex, cavity and step fill boxes one brick deep with cells of one size. A level that thin needs as much slack to move in place as it saves, so memory hardly changes there.

### Turbulent flow

Each climb takes 48 to 56 seconds of solving. The three are independent, from different places on the list of grid positions. "Before" is the finest single grid of the old solver that ran in about a minute, or on about as much memory.

| Case | Before | A climb, three times | Memory | Uniform grid, up to 283 MB |
|---|---:|---:|---:|---:|
| Ahmed 25°, Cd | -2.5%, 147 MB | 0, 0, +3% | 62 MB | +30% |
| Ahmed 25°, Cl | -14% | **+11, +32, +26%** | | +277% |
| Ahmed 35°, Cd | +10%, 144 MB | +6, +1, +8% | 62 MB | not run |
| Wing 8°, Cd | 0%, 265 MB | -11, -8, -4% | 93 MB | +32% |
| Wing 8°, Cl | -6% | -4, 0, 0% | | -18% |
| Wing 4°, Cd | 0%, 244 MB | **-21**, 0, 0% | 90 to 107 MB | +172% |
| Wing 4°, Cl | -7% | -6, -8, -8% | | -6% |
| Wing 0°, Cd | -20%, 201 MB | -14, -12, -13% | 102 MB | not run |
| Cube, Cd | +5%, 113 MB | +9, +7, +4% | 133 MB | -16% |
| Disc, Cd | +15%, 104 MB | +2, +2, +3% | 99 MB | -16% |
| *Wing 6°*, Cd | -26%, 236 MB | -8, -6, 0% | 90 to 98 MB | +66% |
| *Wing 6°*, Cl | -5% | -3, 0, -3% | | -31% |
| *Square plate*, Cd | +8%, 106 MB | 0, 0, 0% | 100 to 147 MB | -22% |
| *Rod end on*, Cd | +27%, 23 MB | -6, -6, -6% | 94 MB | **0%**, 283 MB, 269 s |

Bold marks a miss past the limit `air:check` sets, or a uniform grid that came closer than the climb. The old solver's figures jump about with size: the 4° wing's drag was +6%, -25% and 0% at 72, 100 and 145 cells, so a good one is luck in part.

| | On tuning shapes | On held-out shapes |
|---|---:|---:|
| Mean miss in drag | 6.1% | 3.6% |
| Mean miss in lift | 10.5% | 2.0% |
| Published value inside the 90% error | 33 of 36 | 12 of 12 |

The tuning shapes' count includes the sphere, whose published range is wide. Three climbs of one shape are not independent of each other's model error, so twelve of twelve is weaker evidence than it looks.

### Memory to come within 5%, and stay there

| Case | Before | Now | |
|---|---:|---:|---|
| Cylinder Re 100, drag and Strouhal number | 41.6 MB | 5.6 MB | 7 times less |
| *Cylinder Re 40* | 13.7 MB | 2.7 MB | 5 times less |
| Sphere Re 100 | not by 46 MB | 8.1 MB | over 5 times less |
| *Sphere Re 200* | not by 46 MB | 8.1 MB | over 5 times less |
| Step | 5.8 MB | 5.6 MB | no gain |
| Ahmed 25°, Cd | 147 MB | 51 to 62 MB, after 18 to 39 s | 2.4 to 2.9 times less |
| Disc | not by 104 MB | 53 to 99 MB, after 6 to 38 s | |
| *Square plate* | not by 106 MB | 28 to 63 MB, after 3 to 9 s | over 1.7 times less |
| Wings, cube, Ahmed 35°, *rod* | not reliably | not reliably | |

### What each part is worth

One climb of each tuning shape, with a part left out:

| | Mean miss in drag |
|---|---:|
| Everything | 6.1%, from 4.2 to 9.0% over three sets of climbs |
| Every grid in the same place (`--without=seats`) | 16.3% |
| Every grid from still air (`--without=start`) | 17.6% |
| The last grid of a climb read alone | 7.2%, and 6.5% against 3.6% on held-out shapes |
| Populations stored, not moments | the same loads on 3.0 to 3.4 times the memory |

### In the app

Chrome in a window of 1440 by 900 on a 60 Hz screen.

| | Goal | Found |
|---|---:|---:|
| Frame time, 11 minutes of changing shapes and speeds | p95 under 16 ms | median 16.7 ms, **p95 18.3 to 18.5 ms**. The screen allows no less than 16.7 |
| Crashes, lost GPUs, console errors in those 11 minutes | none | none |
| A change shows as being worked on | 100 ms | 10 to 40 ms |
| First loads after a new speed, race car | 100 ms | **about 2 s** |
| First loads after a new shape | 100 ms | **about 1 s, and 5 s for the race car** |
| GPU memory, all buffers and textures | 256 MB | 192 MB at most |
| JavaScript heap | 1 GB | 237 MB at most |

Alone on the machine the card's own climbs end near the benchmark's, a little coarser because the screen takes its share of the GPU: 0.308 and 0.310 ± 0.047 for the drag of the 25° Ahmed body, 0.296 ± 0.063 for the 35° one, 0.031 ± 0.006 for the 8° wing. While the machine was busy recording video the 25° body stopped at 0.360 ± 0.075. All of these hold the published value inside their error.
