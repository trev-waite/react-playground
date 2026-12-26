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
bun run air:check            # the app's own climb on every published shape, a minute each
bun run air:check --held     # the same on the shapes kept back
bun run air:check --first=40 # a climb from another place on the list of grid positions
bun run air:bench            # old and new solver, one grid at a time, at every size. About an hour
bun run air:bench --held     # the same on the flows kept back
```

The old solver is Air Lab before the climb, taken from git at `e8e4abc` with only the switches `baseline.ts` lists: a viscosity, a cell size, and laminar flow. With those off its shaders are the ones that shipped.

Runs share the GPU with nothing else. Time is time spent solving; growing a grid happens in a worker while the grid before it solves. Memory is every buffer the solver holds. For a climb it is the most held at once, when two grids are.

## References

A value inside a range counts as right, and one outside it is measured from the nearer end.

| Case | Reference | Source |
|---|---|---|
| Taylor–Green vortex, Re 100 | exact | speed error against the analytic decay |
| Lid-driven cavity, Re 100, 400; *1000* | speed on the centreline | Ghia, Ghia and Shin (1982), Table I |
| Backward-facing step, Re 100; *Re 200* | reattachment at 2.922; *4.982* step heights | Erturk (2008) |
| Bare floor, turbulent | momentum taken a metre along, over a plate's | 0.036 x / Re^0.2, from the one-seventh power law |
| Cylinder, Re 100; *Re 40* | Cd 1.316 to 1.35, St 0.164 to 0.165; *Cd 1.49 to 1.54* | Re 100: spread of published values. Re 40: solutions on large domains or fitted grids, as gathered by [Gautier and others (2013)](https://arxiv.org/abs/1310.6641), whose own is 1.493 |
| Sphere, Re 100; *Re 200* | Cd 1.079 to 1.10; *0.757 to 0.81* | spread of published values |
| Ahmed body 25° | Cd 0.285 to 0.299, Cl 0.345 | see `AirLab.md` |
| Ahmed body 35° | Cd 0.257 to 0.260 | see `AirLab.md` |
| Wing at 0°, 4°, 8°; *6°* | Cd 0.0118, 0.017 to 0.018, 0.035 to 0.037; *0.0247 to 0.0267*. Cl 0, 0.300 to 0.315, 0.600 to 0.630; *0.450 to 0.4725* | theory, see `AirLab.md` |
| Cube, disc; *square plate, rod end on* | Cd 1.05, 1.17; *1.18 to 1.28, 0.81 to 0.85* | tables of bluff shapes. Published values vary by about a tenth |

*Held-out cases are in italics.* They were chosen before the new solver first ran and not run while anything was being changed. The rod's end caps were wound inside out at first, so its mesh was mended after one run and every solver ran it again.

## Floor and slant checks

`bun run air:check Ahmed --slant --first=0,40,80,17` prints drag by part and five mean velocities from roof to base on the finest grids. The optional probe reads only the wall cells in the central fifth of the span. It projects their mean velocity onto the downhill direction and divides by inlet speed. A small diagnostic readback buffer is outside solver memory and timing. Normal climbs use no extra buffer.

Earlier climbs never populated the mean field from which the solver reads upstream pressure. They effectively referenced pressure to the outlet. This matters for an individual panel even when the pressure offsets cancel on a closed body. Climbs now update that field before reading loads, averaging over the sampling window. The card uses a shorter moving average. References and limits are unchanged.

Measured on six 168-cell grids per start, four starts per angle, with the corrected reference. These are direct grid averages before extrapolation.

| Slant | Nose Cd | Slant Cd | Base Cd | Lift | Speed / inlet in successive fifths |
|---|---:|---:|---:|---:|---|
| 25° | 0.048 | 0.115 | 0.094 | 0.581 | 0.78, 0.60, 0.52, 0.48, 0.48 |
| 35° | 0.048 | 0.100 | 0.097 | 0.403 | 0.36, 0.08, 0.01, −0.02, −0.03 |

The final fifth had opposite signs from every start. A wall cell samples the modelled layer. It cannot show whether flow first separated and returned upstream of that cell. The 25° slant is still short of 0.140. At 14 and 7 mm the bare floor took 3.13 and 1.96 times the plate estimate.

The rule for changing the flow was within 25% on both floor grids, closer 25° slant drag, a wider gap between slants and no increase in either mean load miss over climbs. Once velocities were available both flow directions also had to hold. No variant passed. The final three rows of the dropped experiments in `NOTES.md` use the corrected pressure. Earlier rows and the historical tables below use the original reference.

## Weighting the climbs

Measured against `main` at `729eb016` on the machine above. Two separate sets of 36 tuning climbs, then 12 held-out climbs, all with `--first=0,40,80,17`. The second set ran with the new point estimate before the final error correction. Only CPU arithmetic changed, so both estimators were run on each saved set of per-grid loads. This pairs the same airflow, time and memory even when a fresh run fits another grid. Both rows use the same held-out runs.

| Mean absolute miss per run | Drag, ten shapes | Lift, four shapes | References within ± |
|---|---:|---:|---:|
| First set, main → current | 6.77% → 6.02% | 4.81% → 4.58% | 63/64 → 63/64 |
| Second set, main → current | 6.81% → 6.07% | 4.95% → 4.81% | 62/64 → 62/64 |

Mean solve time was 51 seconds in both sets. Peak solver buffers were 138,555,352 bytes in both. The mean ± as a share of the 56 scored nonzero loads grew from 17.4% to 19.1%. The race car's mean lift uncertainty barely moved, from ±1.543 to ±1.546.

The rule on each paired tuning set was lower mean drag miss, no increase in mean lift miss, at least 46/48 covered and no shape's mean miss more than two points worse. Drag went from 7.69% to 6.64% and 7.75% to 6.71%. Lift went from 5.79% to 5.49% and 5.97% to 5.79%. Six individual readings in each set still miss their limits. The worst wing drag miss was 23.3% in the second set.

Most of the gain came from 35° Ahmed and 4° wing drag. On the first set the cube got 0.40 points worse and the level wing 0.59 worse. Mean drag by part, including friction, shows why the change cannot establish a better flow.

| Body | Nose | Slant | Base |
|---|---:|---:|---:|
| 25°, main → current | .093 → .090 | .090 → .089 | .066 → .064 |
| 35°, main → current | .090 → .084 | .051 → .046 | .081 → .079 |

The held-out rule was drag miss at most 7%, lift miss up by at most two points and 16/16 covered. Drag went from 4.62% to 4.58%, lift stayed at 1.87% and both covered 16/16. These three shapes have been seen in earlier work. This is a regression check, weak evidence for gains on unfamiliar shapes.

## Turbulent shapes before reweighting (PR 86)

Both solvers get four goes from different grid positions and about a minute each. The old solver's grids were picked by how long they take, not by what they read: 360 cells for the Ahmed bodies, 145 for wings, 108 for the cube and disc, 96 for the plate, 122 for the rod, at `--shift` 0,0, 0.3,0.6, 0.55,0.25 and 0.8,0.85. The climbs start from places 0, 40, 80 and 17. Each figure is how far one run missed.

| Case | Old, four runs | Mean miss | New, four climbs | Mean miss | Memory, old and new |
|---|---:|---:|---:|---:|---:|
| Ahmed 25°, Cd | -5, -9, +15, +5% | 8.4% | 0, 0, +4, +9% | **3.4%** | 171, 62 MB |
| Ahmed 25°, Cl | -29, -37, -16, -1% | 20.5% | -19, -1, -2, +25% | **11.7%** | |
| Ahmed 35°, Cd | +1, +6, +34, +22% | 15.7% | +8, +1, +10, +15% | **8.4%** | 172, 62 MB |
| Wing 8°, Cd | 0, -17, -8, -2% | **6.7%** | -11, -8, -4, -22% | 11.3% | 268, 93 MB |
| Wing 8°, Cl | -6, -15, 0, -8% | 7.4% | -4, 0, 0, 0% | **0.9%** | |
| Wing 4°, Cd | 0, -14, -35, -18% | 16.6% | -21, 0, 0, -13% | **8.4%** | 244, 107 MB |
| Wing 4°, Cl | -7, -14, -13, 0% | 8.3% | -6, -8, -8, 0% | **5.5%** | |
| Wing 0°, Cd | -20, -12, -28, +46% | 26.4% | -14, -12, -13, +4% | **10.7%** | 231, 102 MB |
| Cube, Cd | +5, -6, +1, +1% | **3.0%** | +9, +7, +4, +1% | 5.4% | 272, 133 MB |
| Disc, Cd | -1, +1, -2, -1% | **1.4%** | +2, +2, +3, +4% | 2.9% | 199, 99 MB |
| *Wing 6°*, Cd | -26, -1, -8, -32% | 16.7% | -8, -6, 0, -18% | **7.9%** | 244, 98 MB |
| *Wing 6°*, Cl | -5, -2, -9, -4% | 5.1% | -3, 0, -3, -1% | **1.8%** | |
| *Square plate*, Cd | 0, 0, 0, 0% | 0.0% | 0, 0, 0, 0% | 0.0% | 156, 147 MB |
| *Rod end on*, Cd | +5, +12, +7, +5% | 7.4% | -6, -6, -6, -5% | **5.9%** | 142, 94 MB |
| Drag, ten shapes | worst 46% | 10.2% | worst 22% | **6.4%** | |
| Lift, four shapes | worst 37% | 10.3% | worst 25% | **5.0%** | |

- **The climb mostly gains steadiness.** Four runs of the old solver averaged together, on four times the time or so, miss drag by 6.7%. Lift is then 10.1% off.
- **Time.** A climb solves for 48 to 56 seconds. The old solver took 29 to 60, but 88 to 97 on the cube, so its lead there cost it more.
- **The floor.** Climbs of the Ahmed bodies start a still floor one length ahead, and the old solver's starts at the inlet. Without those two shapes drag is 9.8% off against 6.6%, and lift 6.9% against 2.7%.
- **Lift on the 25° body is partly luck.** See `NOTES.md`.

| The climb's 90% error | On tuning shapes | On held-out shapes |
|---|---:|---:|
| Held the published value | 46 of 48 | 16 of 16 |
| The same, without those that can hardly miss | 38 of 40 | 16 of 16 |
| Width, as a share of the load | 19% | 13% |

Those that can hardly miss are the tripped sphere, whose published range is wide, and the lift of a level wing. The table above leaves them out. Four climbs of one shape share its model error, so sixteen of sixteen is weaker than it looks: it is three shapes.

## Laminar flow, one grid at a time

Each cell gives the miss and the memory held.

| Case | Size | Old | New |
|---|---:|---:|---:|
| Taylor–Green vortex | 32 | 0.4%, 0.3 MB | 0.2%, 0.3 MB |
| | 64 | 2.2%, 1.3 MB | 0.5%, 1.3 MB |
| | 128 | 23%, 5.2 MB | 4.2%, 5.1 MB |
| Cavity Re 100 | 64 | 0.33%, 1.6 MB | 0.33%, 1.5 MB |
| Cavity Re 400 | 32 | blew up | 8.8%, 0.4 MB |
| | 64 | 0.9%, 1.6 MB | 0.9%, 1.5 MB |
| *Cavity Re 1000* | 64 | blew up | 9.2%, 1.5 MB |
| | 128 | 1.0%, 5.8 MB | 0.8%, 5.6 MB |
| Step Re 100 | 12 | 2.7%, 5.8 MB | 2.9%, 5.6 MB |
| | 24 | 1.0%, 20.8 MB | 0.2%, 17.7 MB |
| *Step Re 200* | 12 | 2.6%, 5.8 MB | 2.6%, 5.6 MB |
| | 24 | 2.8%, 20.8 MB | 0.5%, 17.7 MB |
| Cylinder Re 100, drag and Strouhal number | 12 | 1.9% and 88%, 11.9 MB | 2.8% and 2.7%, 5.6 MB |
| | 32 | 0% and 4.1%, 41.6 MB | 1.1% and 0.8%, 17.4 MB |
| *Cylinder Re 40* | 8 | 11%, 6.2 MB | 3.0%, 2.7 MB |
| | 16 | 5.1%, 13.7 MB | 1.5%, 6.4 MB |
| Sphere Re 100 | 16 | 18%, 18.4 MB | 2.5%, 8.1 MB |
| | 32 | 12%, 46.2 MB | 0%, 17.0 MB |
| *Sphere Re 200* | 16 | 28%, 18.4 MB | 1.7%, 8.1 MB |
| | 32 | 16%, 46.2 MB | 0%, 17.0 MB |

Finer vortices get worse because they turn more slowly here, and the slowest air meets the rounding of 16-bit numbers.

Part of the gain on cylinders and spheres comes from walls the app does not use. In laminar flow the new solver places a wall where it cuts between two cells, and the old one halfway. With walls halfway in both, the new one comes within 5% on 6.4 MB for the cylinder and 12.2 MB for the sphere, where the old one takes 41.6 MB and does not get there by 46 MB.

## In the app

Chrome in a window of 1440 by 900 on a 60 Hz screen.

| | Goal | Found |
|---|---:|---:|
| Frame time, 11 minutes of changing shapes and speeds | p95 under 16 ms | median 16.7 ms, **p95 18.0 to 18.6 ms**. The screen allows no less than 16.7 |
| Crashes, lost GPUs, console errors in those 11 minutes | none | none |
| A change shows as being worked on | 100 ms | 10 to 30 ms for a shape, **about 250 ms for a speed**, as the slider waits 200 ms for more |
| First loads after a new speed | 100 ms | **1 to 2 s, and 2 to 5 s for the race car** |
| First loads after a new shape | 100 ms | **about 1 s, and 5 s for the race car** |
| GPU memory, all buffers and textures | 256 MB | 186 MB at most in those 11 minutes, 191 MB in any run left to itself. With detail set by hand it may take up to about 500 MB |
| JavaScript heap | 1 GB | 237 MB at most in any run |

Alone on the machine the card's own climbs end near the benchmark's, a little coarser because the screen takes its share of the GPU: 0.308 and 0.310 ± 0.047 for the drag of the 25° Ahmed body, 0.296 ± 0.063 for the 35° one, 0.031 ± 0.006 for the 8° wing. These were read before the still floor was shortened. Other work on the GPU ends a climb coarser.
