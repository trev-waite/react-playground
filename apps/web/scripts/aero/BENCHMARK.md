# Air Lab benchmark

**Keep the solver experimental.** The [matched comparison](#branch-against-main) favours main. Start with [the next experiment](NOTES.md#resume-here). Detailed trial logs before this handoff are in `git show ac0d9f06:apps/web/scripts/aero/BENCHMARK.md`.

## The machine

| | |
|---|---|
| Model | MacBookPro16,1 (16-inch, 2019), 8-core Intel Core i9 at 2.3 GHz, 32 GB |
| GPU | AMD Radeon Pro 5500M, 8 GB, asked for as `high-performance`. The Intel UHD 630 is not used |
| System | macOS 26.7.5 (25G450) |
| Browser | Chrome 159.0.8154.113 |

## Running it

Run GPU jobs one at a time. The climb budget counts time stepping the solver. The new output also shows total time inside the grid loop, including setup, averaging, load reads and any probes. This is a serial benchmark. The card overlaps grid construction with solving and spends time drawing. Peak solver memory now includes the temporary transfer buffers alongside both grids. It excludes the renderer, browser and optional probe readback.

### Compare with main

From the repository root, close other GPU jobs and run these in order. Use the same machine and Chrome throughout. The first pair measures the bare floor. The second pair takes about 16 minutes. A tolerance miss sets exit code 1. Look for `Completed 8 climbs` in each log to distinguish a completed comparison from a crash. Keep every miss.

```sh
git fetch origin main
base=$(git rev-parse origin/main)
out=$(mktemp -d)
echo "$out"
bun run --cwd apps/web air:bench Floor --only=new --sizes=71,143 --ref="$base" --out="$out/main-floor.json"
bun run --cwd apps/web air:bench Floor --only=new --sizes=71,143 --out="$out/trial-floor.json"
bun run --cwd apps/web air:check Ahmed --first=0,40,80,17 --slant --ref="$base" --out="$out/main.json"
bun run --cwd apps/web air:check Ahmed --first=0,40,80,17 --slant --out="$out/trial.json"
```

`--ref` reads a compatible solver, grid ladder and estimator from Git. Omit it for edits in the working tree. Both use this benchmark’s shapes, references, upstream pressure reading, safety check and support subtraction. Older compatible solvers get a counter for temporary transfer buffers. This assumes matching module paths and the same solve budget. If changing `loads.ts` itself, check that the shared measurement code still compares the intended versions.

Use fresh output paths. `air:check` protects named files and pinned runs from replacement. Its default working-tree file is overwritten. `air:bench` checks the selected solver fingerprints and Chrome version before solving, then checks the adapter before writing. Each row records the source, benchmark commit, local edit flag, run options, bundled script fingerprint, browser and adapter information Chrome discloses. Save the patch for uncommitted trials. Discard runs interrupted by other GPU work. Reverse the order on a repeat before trusting a small difference.

Compare the two body error summaries, fitted ranges, individual slope loads and speeds, grid loop time and peak bytes. If the [physics checks](NOTES.md#how-to-judge-a-change) hold, repeat both climb commands without `Ahmed` for all tuning shapes. Run both with `--held` last. Use separate files for each set. Test the card and run `bun run check` and `bun run check:built` after the GPU benchmarks.

### Other commands

From `apps/web`, omit `--ref` for the current checkout. In the fixed-grid benchmark, “old” means the pre-climb solver at `e8e4abc`. Use `--only=new` for the selected climb-era solver.

```sh
bun run air:check            # the app's own climb on every published shape, a minute each
bun run air:check --held     # the same on the shapes kept back
bun run air:check --first=40 # a climb from another place on the list of grid positions
bun run air:bench            # old and new solver, one grid at a time, at every size. About an hour
bun run air:bench --held     # the same on the flows kept back
```

## Branch against main

The ten-shape comparison uses saved Chrome runs on the Radeon above, four starts per shape, with main’s estimator applied to the first set of main’s per-grid loads. Main’s Air Lab code matched `1b8c05ba`. The branch used the stationary floor and the new grid weights. The fresh repeat below covers only the two Ahmed bodies.

**At the tunnel speed the branch is worse for drag and lift across the two Ahmed bodies.** The original drag comparison counts the supports and uses a different speed for the 35° reference. This reverses the result across ten shapes. The original four-shape lift percentage covers three theoretical wing cases and the 25° body, omitting the nearly zero 35° lift. The race car counts only toward time and memory.

| Across 48 climbs | Main | Branch |
|---|---:|---:|
| Mean drag miss, ten shapes with Ahmed bodies at 40 m/s without supports | 6.46% | 7.39% |
| Mean absolute Cd error, both bodies without supports | .0125 | .0308 |
| Mean absolute Cl error, both bodies without supports | .0561 | .0679 |
| Mean absolute drag miss, original ten-shape comparison | 6.77% | 5.72% |
| Mean absolute lift miss, original four shapes | 4.81% | 3.23% |
| Mean absolute Cl error, 25° / 35° | .040 / .072 | .025 / .112 |
| Mean absolute Cl error, both slopes | .056 | .069 |
| References within ±, original set | 63/64 | 63/64 |
| References within ±, including 35° lift | 67/68 | 66/68 |
| Body-only Cd and Cl within their own ± at 40 m/s | 16/16 | 13/16 |
| Mean stepping time / total grid loop | 50.95 / 63.41 s | 50.80 / 63.13 s |
| Peak solver buffers including transfer, reconstructed | 139,058,216 bytes | 139,058,216 bytes |

**Same-speed comparison.** [Meile et al., Fig. 4](https://www.akademiabaru.com/submit/index.php/cfdl/article/download/3333/2364/15357#page=5) measured Cd / Cl of .299 / .345 and .279 / .004 at 40 m/s after subtracting the supports. `air:check Ahmed --first=0,40,80,17 --slant` also subtracts the stilts using each grid’s whole-model weights for this comparison only. Mean Cd without the supports went from .295 to .267 at 25° and .270 to .249 at 35°. The other eight drag references are unchanged. Combine the new drag summaries from the tuning and held-out commands by run count (28 and 12). The tripped sphere remains a separate range check. The tunnel blockage and inlet layer are not matched exactly.

**Body ranges.** To estimate the uncertainty in the body alone, subtract the stilt forces on every grid before estimating the load and its range. The card uses this fit for Body. At 25° the drag range missed .299 from starts 0 and 80 (.261 ± .035 and .267 ± .031). At 35° the lift range missed .004 from start 40 (.174 ± .119). These 16 comparisons reuse the climbs above. Fitting the body separately changes the ten-shape drag score to 6.56% on main and 7.27% on the branch. The part totals and the ten-shape score in the table retain the whole model’s grid weights.

Peak bytes include transfers reconstructed from the 1,092 saved grid transitions. They measure buffer sizes, not GPU residency. Earlier tables omit temporary transfers.

### Roof and time step trials

Fresh Chrome 159 runs on the same Radeon compared main `1a62b263` with `8d0aac8d` and one change at a time. Four starts at each slope, 40 m/s. Main and the branch took 58.8 and 59.0 s on average and both peaked at 59.5 MB of solver buffers. With the whole model’s weights, mean absolute body Cd / Cl errors were .0125 / .0561 and .0308 / .0679. The last rows of the dropped table in `NOTES.md` use these weights unless stated otherwise. Runs interrupted by another detected Chromium GPU process were discarded.

Fitting the body separately, main’s air scored .0140 / .0567 with its estimator and .0202 / .0623 with the branch estimator. Branch air scored .0300 / .0638 with main’s estimator and .0291 / .0687 with its own. The choice of estimator explains some of the gap. Main wins with either one held fixed.

For the branch and trials, temporary probes sampled mean streamwise speed every 5 mm vertically above the centreline at the roof edge and 50, 100 and 150 mm along the slope. On the branch the first sample reaching 36 m/s in the average over finest grids and starts was at 10, 25, 40 and 50 mm for 25° and 10, 40, 65 and 90 mm for 35°. These heights are vertical, not wall distances or measured layer thicknesses. Main lacked these extra probes. At the seven published stations around the 25° roof and slant the mean absolute miss was 2.32 m/s on main and 2.45 on the branch, averaging the finest grids within each start before scoring.

With the minimum lattice speed lowered from .08 to .06, the lower 25° flow on the 168-cell grids in the first ten grids fell from .466 to .328 of inlet speed. The bare floor test sets its own lattice speed of .08 and its own grid. It cannot verify changes to tunnel layout, time step or climb schedule.

## Stationary floor

The following diagnostics compare the branch floor with `0c37c60f`, which already used the new grid weights. The floor improved in isolation but failed the joint slant test.

**Where the change comes from.** A diagnostic on the original floor integrated the modelled shear over the first metre for the final length of travel. On 14 mm cells this was 1.00 times the plate estimate while the velocity deficit gave 3.15. Enforcing the shear on both tangents, related to [momentum exchange wall models](https://wes.copernicus.org/articles/11/983/2026/index.html), brought the usual bare-floor readings to 1.07 and 1.06 at 14 and 7 mm. No extra solver buffers are needed.

| Direct means at 168 cells during climbs, checkpoint → new | Nose Cd | Slant Cd | Base Cd | Cl | Lower slant speed / inlet |
|---|---:|---:|---:|---:|---:|
| 25° | .048 → .045 | .115 → .104 | .094 → .073 | .581 → .364 | .480 → .465 |
| 35° | .048 → .045 | .100 → .089 | .097 → .080 | .403 → .205 | −.027 → −.023 |

Projecting the slant force onto its normal gives an estimated pressure contribution of .109 → .099 at 25°, further from [Ahmed's .140 at a different Reynolds number](https://doc.comsol.com/5.6/doc/com.comsol.help.models.cfd.ahmed_body/models.cfd.ahmed_body.pdf). The separation between slant drags barely changed. Final 25° lift miss fell from 10.73% to 7.18%. At 35° the mean Cl rose from .046 to .116 against .004 in [Meile et al., Fig. 4](https://www.akademiabaru.com/submit/index.php/cfdl/article/download/3333/2364/15357#page=5). Their loads exclude the supports. On the finest climb grids supports contributed about .001 to Cl. The original percentage score omits this comparison.

**Measured airflow.** `--slant` also samples streamwise velocity on the symmetry plane at twelve [Becker, Lienhart and Stoots stations](https://github.com/yalcinkayaefe0/ahmed-body-cfd/blob/main/data/ercoftac/ahmed-25-y000-whole.dat). Interpolate between four cell centres on one level, skipping missing or solid samples. All twelve were available on the finest climbs. Mean absolute miss at 40 m/s went from 5.86 to 3.90 m/s. It fell from 3.72 to 0.79 ahead and 15.55 to 9.36 in the wake, but rose from 2.32 to 2.45 over the roof edge and slant.

**Long runs from uniform flow.** `bun run air:bench Ahmed --only=new --slant --sizes=168,224,280 --until=14 --shift=0,0`, repeated at x shifts 0.3, 0.55 and 0.8. Averaged from five to fourteen lengths. These diagnostics took about 30, 85 and 166 seconds per run, outside the card budget. They preceded the final correction to the distance at the supports.

| Cells | 25° Cl, checkpoint → new | 35° Cl | 25° / 35° slant Cd, new | 25° speed miss in m/s |
|---|---:|---:|---:|---:|
| 168 | .495 → .247 | .524 → .279 | .070 / .096 | 10.99 → 9.30 |
| 224 | .265 → .179 | .209 → .130 | .077 / .090 | 7.60 → 6.94 |
| 280 | .210 → .184 | .175 → .143 | .069 / .082 | 8.30 → 7.70 |

At 280 cells the speed 12 mm before the tail and 278 mm above the road reached only 1.3 m/s against 23.3 measured. Longer, finer runs still lose the return flow.

### Why the 25° flow slows on long runs

At `176eff32`, climb both Ahmed bodies from 0, 40, 80 and 17. Stop changing grids on first reaching 168 cells. Continue to 14 lengths of travel and average lengths 9–14. Repeat on the same seats clearing the wall buffer every 3.25 lengths just after reading the forces. Those reads already empty the force accumulators. Only the three filtered pressure gradients lose their history. No change of air, grid or turbulence state, and no fresh disturbance. The test was whether clearing the history recovered half the gap to the ordinary climb.

| Four-start means | Ordinary climb, finest grids | Extended | Extended with resets |
|---|---:|---:|---:|
| Lower slant speed / inlet, 25° | .465 | .116 | .457 |
| Lower slant speed / inlet, 35° | −.023 | −.041 | −.019 |
| Speed at x = −12, y = 278 mm, measured 23.30 m/s | 23.06 | 10.82 | 23.13 |
| Mean absolute miss, seven roof and slant stations, m/s | 2.45 | 7.73 | 2.60 |
| 25° nose / slant / base Cd | .045 / .104 / .073 | .050 / .078 / .060 | .048 / .103 / .064 |
| 35° nose / slant / base Cd | .045 / .089 / .080 | .050 / .071 / .057 | .049 / .081 / .062 |
| 25° / 35° Cl on these grids | .364 / .205 | .288 / .190 | .354 / .190 |

The reset recovered 98% of the speed gap. Every 25° start responded and every 35° start retained reverse flow. The wall model can explain most of this particular difference. Periodic resets would make the result depend on the interval chosen. The two extended runs are diagnostics, excluded from the timed scores.

### Wall trials

**Wall and geometry trials.** Four starts per slope at 40 m/s, same Chrome, Radeon and time budget as the main repeat. The errors are mean absolute differences without supports. The first pair uses the separate body fit and the second uses whole-model weights. The pressure and base columns use the finest grids, averaged within each start.

| Eight climbs each | Fitted Cd / Cl error | Weighted Cd / Cl error | Slant pressure Cd, 25° / 35° | Base Cd, 25° / 35° | Within fitted ranges |
|---|---:|---:|---:|---:|---:|
| Main repeat | .0140 / .0567 | .0125 / .0561 | .1093 / .0989 | .0937 / .0970 | 16/16 |
| Branch repeat | .0291 / .0687 | .0308 / .0679 | .0990 / .0881 | .0731 / .0802 | 13/16 |
| Two heights | .0298 / .2452 | .0302 / .2452 | .0972 / .1507 | .0550 / .0476 | 7/16 |
| Virtual slip | .0405 / .2649 | .0409 / .2648 | .1003 / .1442 | .0648 / .0471 | 8/16 |
| Nearest link hit | .0383 / .0732 | .0381 / .0722 | .0938 / .0875 | .0742 / .0803 | 10/16 |
| Outward transport | .0448 / .1072 | .0464 / .1070 | .0891 / .0840 | .0692 / .0697 | 4/16 |

### DrivAer

**Independent fastback.** Download and extract the [BARAM DrivAer geometry](https://baramcfd.org/en/tutorials-en/tutorial-barammesh-en/tutorial-mesh-drivaer-en/). Run `bun run air:check DrivAer --held --drivaer=/path/to/drivAer_mesh --first=0,40,80,17`. Smooth underbody, mirrors, fixed wheels and road, full size at 16 m/s, [2.16 m² area](https://www.simscale.com/docs/validation-cases/fastback-smooth-drivaer/). The half-domain and ground contact approximate the [stationary experiments in Table 2](https://www.mdpi.com/2311-5521/7/1/19). This case was reserved until the code was frozen.

Four starts at 157 cells, about 54 seconds and 62,868,992 bytes peak in both versions. Mean estimated Cd moved .224 → .248 against .254. Mean absolute drag miss fell from 11.8% to 6.2%. **The better drag estimate came from extrapolation.** Direct drag on the finest grids got worse. This case does not show better drag physics.

| Mean before extrapolation, six finest grids per start | Body Cd | Front wheels Cd | Rear wheels Cd | Total Cd | Total Cl |
|---|---:|---:|---:|---:|---:|
| Checkpoint | .398 | .026 | −.001 | .422 | .643 |
| New floor | .375 | .055 | .041 | .471 | .276 |

Mean estimated Cl moved .511 → .053 against .010, with mean absolute error .501 → .045. The lift interval widened from ±.126 to ±.212. On the finest grids the body itself contributed .645 → .250 lift and wheels together −.001 → .026.

### Front wing at 300 cells

I could not repeat the earlier runaway. On the same solver as `176eff32`, `bun run air:bench "Race car" --only=new --sizes=300 --shift=0,0` with x shifts 0 to 7/8 by eighths gave finite forces through three lengths. Cl varied from −1.64 to −1.12, well short of the roughly −2.5 seen on finer grids. This is a grid sensitivity check. The car has no measured reference.

## In the app

One default start per angle on the branch in the 1440 × 900 card, Chromium 152 on the same Mac (AMD RDNA 1), one GPU job at a time. Both ran at 40 m/s on Auto and finished at 7.4 mm, about 141 cells along the body. Time runs from selecting the model to Complete. These are single runs in a different browser from the four-start benchmark.

| Model | Time | Grids | Cd | Cl | Slant Cd |
|---|---:|---:|---:|---:|---:|
| Ahmed 25° | 51.5 s | 8 | .272 ± .061 | .236 ± .202 | .097 |
| Ahmed 35° | 59.9 s | 10 | .273 ± .066 | .063 ± .251 | .073 |

The 25° lift was 31% low. The loads combine grids. The picture holds the final grid’s running mean. Ten seconds after completion the displayed loads and both pressure traces were unchanged on each model. The race car produced fresh readings after six quick speed changes and again after Restart. A 200 mm block dropped as an STL produced loads. The 35° reference comparison fit at 375 × 667 and cleared on a speed change.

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
| Ahmed body 35° | Cd 0.257 to 0.260, Cl 0.004 | see `AirLab.md`. Lift is a separate absolute check |
| Wing at 0°, 4°, 8°; *6°* | Cd 0.0118, 0.017 to 0.018, 0.035 to 0.037; *0.0247 to 0.0267*. Cl 0, 0.300 to 0.315, 0.600 to 0.630; *0.450 to 0.4725* | theory, see `AirLab.md` |
| Cube, disc; *square plate, rod end on* | Cd 1.05, 1.17; *1.18 to 1.28, 0.81 to 0.85* | tables of bluff shapes. Published values vary by about a tenth |

*Held-out cases are in italics.* These are now regression checks. They have been inspected in earlier rounds. The rod's end caps were wound inside out at first, so its mesh was mended after one run and every solver ran it again.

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
