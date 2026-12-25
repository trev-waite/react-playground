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

The old solver is taken from git at `e8e4abc`, with only the switches `baseline.ts` lists: a viscosity, a cell size, and laminar flow. With those off its shaders are the ones that shipped. Laminar flow keeps the old solver's blend of stresses at the 0.95 it shipped with. That version, frozen, is BASELINE.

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

*Held-out cases are in italics.* They were chosen before the new solver first ran and were not run while anything was being changed. The rod's mesh was mended after its first run, as `DECISIONS.md` 13 sets out.

## Results

![Error in drag against memory](error-by-memory.svg)

### Laminar flow, one grid at a time

"Before" is BASELINE. Each cell gives the miss and the memory held.

| Case | Size | Before | Now |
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

Finer vortices get worse because they turn more slowly here, and the slowest air meets the rounding of 16-bit numbers. Mass drifts by 2 parts in a million of the density or less, where it drifted by up to 28. The vortex, cavity and step fill boxes one brick deep with cells of one size. A level that thin needs as much slack to move in place as it saves, so memory hardly changes there.

**Part of the gain on cylinders and spheres comes from walls the app does not use.** In laminar flow the new solver places a wall where it cuts between two cells (Bouzidi and others, 2001), and the old one places it halfway. The app always runs turbulent, with a law of the wall in both. With the walls halfway in the new solver too:

| Case | Size | Now | Now, walls halfway |
|---|---:|---:|---:|
| Cylinder Re 100, drag | 12 | 2.8% | 8.5% |
| | 16 | 0.9% | 3.6% |
| *Cylinder Re 40* | 8 | 3.0% | 5.3% |
| | 16 | 1.5% | 2.1% |
| Sphere Re 100 | 16 | 2.5% | 7.0% |
| | 24 | 0.9% | 3.1% |
| *Sphere Re 200* | 16 | 1.7% | 8.8% |
| | 24 | 0% | 0.9% |

### Turbulent flow

Each climb takes 48 to 56 seconds of solving. The four are independent, from places 0, 40, 80 and 17 on the list of grid positions. A reviewer chose the last, after everything was settled. "Before" is the finest single grid of the old solver that ran in about a minute, or on about as much memory.

| Case | Before | A climb, four times | Memory | Uniform grid, up to 283 MB |
|---|---:|---:|---:|---:|
| Ahmed 25°, Cd | -2%, 147 MB | 0, 0, +4, +9% | 62 MB | +30% |
| Ahmed 25°, Cl | -14% | **-19**, -1, -2, **+25%** | | +277% |
| Ahmed 35°, Cd | +10%, 144 MB | +8, +1, +10, **+15%** | 62 MB | not run |
| Wing 8°, Cd | 0%, 265 MB | -11, -8, -4, **-22%** | 93 MB | +32% |
| Wing 8°, Cl | -6% | -4, 0, 0, 0% | | -18% |
| Wing 4°, Cd | 0%, 244 MB | **-21**, 0, 0, -13% | 90 to 107 MB | +172% |
| Wing 4°, Cl | -7% | -6, -8, -8, 0% | | -6% |
| Wing 0°, Cd | -20%, 201 MB | -14, -12, -13, +4% | 102 MB | not run |
| Cube, Cd | +5%, 113 MB | +9, +7, +4, +1% | 133 MB | -16% |
| Disc, Cd | +15%, 104 MB | +2, +2, +3, +4% | 99 MB | -16% |
| *Wing 6°*, Cd | -26%, 236 MB | -8, -6, 0, -18% | 90 to 98 MB | +66% |
| *Wing 6°*, Cl | -5% | -3, 0, -3, -1% | | -31% |
| *Square plate*, Cd | +8%, 106 MB | 0, 0, 0, 0% | 100 to 147 MB | -22% |
| *Rod end on*, Cd | +5%, 142 MB | -6, -6, -6, -5% | 94 MB | **0%**, 283 MB, 269 s |

Bold marks a miss past the limit `air:check` sets, or a uniform grid that came closer than the climb. The old solver's figures jump about with size: the 4° wing's drag was +6%, -25% and 0% at 72, 100 and 145 cells, so a good one is luck in part. Its lift on the 25° Ahmed body was 0.34 to 0.36 at 145 cells from four positions. The rod's was -64% on 85 MB and +8% on 35 MB. Across three positions the 25° Ahmed body's drag was 0.26 to 0.39 at 145 cells.

### Against `main`, from four places each

The table above gives the old solver one grid and the climb four goes, and on some shapes a coarser grid than it had time for. Here both get four goes and about as long. `main` still has the old solver. Its sizes were picked by solve time, not by what they read: 360 cells for the Ahmed bodies, 145 for wings, 108 for the cube and disc, 96 for the plate, 122 for the rod. For one of its four seats: `bun run air:bench ahmed --only=old --sizes=360 --shift=0.3,0.6`. The others are 0,0, 0.55,0.25 and 0.8,0.85.

| Case | `main`, four seats | Mean miss | A climb, mean miss | Memory, `main` and climb |
|---|---:|---:|---:|---:|
| Ahmed 25°, Cd | -5, -9, +15, +5% | 8.4% | **3.4%** | 171, 62 MB |
| Ahmed 25°, Cl | -29, -37, -16, -1% | 20.5% | **11.7%** | |
| Ahmed 35°, Cd | +1, +6, +34, +22% | 15.7% | **8.4%** | 172, 62 MB |
| Wing 8°, Cd | 0, -17, -8, -2% | **6.7%** | 11.3% | 268, 93 MB |
| Wing 8°, Cl | -6, -15, 0, -8% | 7.4% | **0.9%** | |
| Wing 4°, Cd | 0, -14, -35, -18% | 16.6% | **8.4%** | 244, 107 MB |
| Wing 4°, Cl | -7, -14, -13, 0% | 8.3% | **5.5%** | |
| Wing 0°, Cd | -20, -12, -28, +46% | 26.4% | **10.7%** | 231, 102 MB |
| Cube, Cd | +5, -6, +1, +1% | **3.0%** | 5.4% | 272, 133 MB |
| Disc, Cd | -1, +1, -2, -1% | **1.4%** | 2.9% | 199, 99 MB |
| *Wing 6°*, Cd | -26, -1, -8, -32% | 16.7% | **7.9%** | 244, 98 MB |
| *Wing 6°*, Cl | -5, -2, -9, -4% | 5.1% | **1.8%** | |
| *Square plate*, Cd | 0, 0, 0, 0% | 0.0% | 0.0% | 156, 147 MB |
| *Rod end on*, Cd | +5, +12, +7, +5% | 7.4% | **5.9%** | 142, 94 MB |
| Drag, ten shapes | worst 46% | 10.2% | **6.4%**, worst 22% | |
| Lift, four shapes | worst 37% | 10.3% | **5.0%**, worst 25% | |

The climb is closer on ten readings, `main` on three, and one is level. The climb solves for 48 to 56 seconds. `main` takes 29 to 60, but 88 to 97 on the cube, so its lead there cost it more time.

- What the climb mostly gains is steadiness. Average four runs of `main` together, on four times the time or so, and its drag is 6.7% off, near the 6.4% of one climb. Its lift is then 10.1% off.
- The climbs of the Ahmed bodies have the shorter floor and `main` does not. Without those two shapes drag is 9.8% off against 6.6%, and lift 6.9% against 2.7%.
- The climb's lift on the 25° body is partly luck, as below.

**Climbs of the Ahmed bodies start their floor one body length ahead of them.** The old solver, the uniform grid and the table of parts below ran with a floor that starts at the inlet, and might gain from the change too. With that floor the climb's lift was 11 to 56% high, its drag 0 to 8% high at 25° and 1 to 11% at 35°, its mean miss 6.8% in drag and 12.6% in lift, and its error held 44 of 48. No held-out shape stands on a floor, so none has tested the change. Single grids of 280 cells settle at a lift near 0.19, so the climb's mean is right by luck (`FLOOR.md`).

The uniform grid is a weak rival, and beating it says little. In 256 MB it has 11 cells across the cube, the disc and the plate, and its cells are thicker than half a wing. It is here because it was a goal.

| | On tuning shapes | On held-out shapes |
|---|---:|---:|
| Mean miss in drag | 7.2% | 4.6% |
| Mean miss in lift | 6.0% | 1.8% |
| Published value inside the 90% error | 46 of 48 | 16 of 16 |
| The same, without those that can hardly miss | 38 of 40 | 16 of 16 |
| How wide the error is, as a share of the load | 19% | 13% |

Those that can hardly miss are the sphere, whose published range is wide, and the lift of a level wing. The means leave them out. Four climbs of one shape share its model error, so sixteen of sixteen is weaker evidence than it looks: it is three shapes.

### Memory to come within 5%, and stay there

| Case | Before | Now | Now, walls halfway | |
|---|---:|---:|---:|---|
| Cylinder Re 100, drag and Strouhal number | 41.6 MB | 5.6 MB | 6.4 MB | 6 to 7 times less |
| *Cylinder Re 40* | 13.7 MB, at 5.1% | 2.7 MB | 6.4 MB | 2 to 5 times less |
| Sphere Re 100 | not by 46 MB | 8.1 MB | 12.2 MB | over 3.8 times less |
| *Sphere Re 200* | not by 46 MB | 8.1 MB | 12.2 MB | over 3.8 times less |
| Step | 5.8 MB | 5.6 MB | | no gain |

No such figure holds for the turbulent shapes. The old solver's error does not fall steadily with size, and the climb does not stay within 5% from every starting place. At the same cells, the new solver holds 2.2 to 2.9 times less.

### What each part is worth

One climb of each tuning shape, with a part left out:

| | Mean miss in drag |
|---|---:|
| Everything | 6.8%, from 4.2 to 9.0% over four sets of climbs |
| Every grid in the same place (`--without=seats`) | 16.3% |
| Every grid from still air (`--without=start`) | 17.6% |
| The last grid of a climb read alone | 8.0%, and 5.2% against 4.6% on held-out shapes |
| Populations stored, not moments | the same loads on 2.2 to 3.4 times the memory |

### In the app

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

These were read before the floor was shortened. Alone on the machine the card's own climbs end near the benchmark's, a little coarser because the screen takes its share of the GPU: 0.308 and 0.310 ± 0.047 for the drag of the 25° Ahmed body, 0.296 ± 0.063 for the 35° one, 0.031 ± 0.006 for the 8° wing. While the machine was busy recording video the 25° body stopped at 0.360 ± 0.075. All of these hold the published value inside their error.
