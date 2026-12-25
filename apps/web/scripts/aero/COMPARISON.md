# Air Lab against the rest

Measured on the machine in `BENCHMARK.md` unless a source is linked. "Estimated" means worked out, not measured.

## What a cell costs

| Solver | Bytes a cell, everything counted | Where from |
|---|---:|---|
| Lattice Boltzmann, D3Q19, double precision, two copies | about 344 | [FluidX3D's notes](https://github.com/ProjectPhysX/FluidX3D#how-to-get-started) |
| FluidX3D, one copy, 16 bits a population. No refinement, wall law or turbulence model | 55 | same |
| Moment-stored lattice Boltzmann (LBFAST, 2026): 1.14 GB down to 0.68 GB | about 40 at single precision | [arXiv 2609.09160](https://arxiv.org/abs/2609.09160) |
| Air Lab before (`e8e4abc`) | 97 to 149 | measured |
| **Air Lab now** | **41 to 52** | measured on grids of 0.6 to 1.7 million cells: 20 for the air, the rest for its running mean, the ring's slack, seams, neighbours and walls |

## Accuracy on the 25° Ahmed body

Published drag is 0.285 to 0.299 and lift 0.345.

| Solver | Cells | Drag | Off | Where from |
|---|---:|---:|---:|---|
| SimScale, a commercial lattice Boltzmann solver on data-centre GPUs | 21.3M | 0.388 | 32% | [their validation case](https://www.simscale.com/docs/validation-cases/aerodynamics-ahmed-body-lbm/), against 0.2875 |
| | 50.0M | 0.310 | 7.7% | same |
| | 182.7M | 0.300 | 4.7% | same |
| Air Lab before, one grid of 146 MB | 1.1M | 0.278 | 2.5% | measured. Lift 0.296 |
| **Air Lab now, four climbs on 62 MB** | 0.6M | 0.292 to 0.322 | 0 to 7.5% | measured. Lift 0.38 to 0.54, which is 11 to 56% high |

SimScale leaves the stilts out of its drag and runs at 60 m/s, not 40. The comparison is of what each needs to get near the measurement, not of like runs.

## Best in a browser

| Tool | What it does | What it lacks beside Air Lab |
|---|---|---|
| [Tunnel-Taught](https://github.com/zuhalsicim/tunnel-taught) (December 2026) | a careful 2D laminar tunnel in WebGPU, matched to published cylinders and to its own Python solver | 3D bodies, turbulence, refinement |
| [Aero 3D](https://github.com/Aether0704/aero3d) | WebGPU lattice Boltzmann in 3D with curved walls, in an Electron app. Drag, lift, a sweep over grid sizes | refinement and a wall law. Its notes say to treat its numbers as trends, not final values |
| [WindSim](https://berrf35.github.io/Windsim/cfd.html) | 3D lattice Boltzmann in WebGPU on 64³ cells, with a drag figure | refinement, published checks |
| [Lattice](https://fluid-sim-frontend.vercel.app/docs) | 3D, with a grid study and drag it puts within 8% of the Ahmed body's | it solves on a server; the browser shows a video |
| [Ventus](https://github.com/Mrfaheem4/Ventus) | a sphere in a tunnel | loads: it is at an early stage |

None found solves turbulent flow round a 3D body in the browser and shows an error with its loads, refines as it runs, or comes within 10% of a measured drag.

## Speed, and how far from the limit

| | Cell updates a second | |
|---|---:|---|
| Memory limit of this GPU | 4,800M | calculated: 192 GB/s over 40 bytes, one read and one write of a cell |
| Air Lab before | about 600M | measured |
| Air Lab now | 470 to 530M | measured |
| FluidX3D on an RTX 4090, 1,008 GB/s | 11,091M | [its table](https://github.com/ProjectPhysX/FluidX3D#single-gpucpu-benchmarks) |

FluidX3D gets 11 updates out of each GB/s and Air Lab 2.6. Three things make the gap, in an order that is estimated:

1. **Arithmetic.** A step rebuilds 19 populations from the moments of 19 cells, and then runs a turbulence model and a wall law. The GPU is short of arithmetic before it is short of bandwidth, which is also why storing moments costs less speed than it saves memory.
2. **Small levels.** Each level steps in slices with a wait between them, so that it can move in place. A slice too small to fill the GPU leaves part of it idle. Halving them cost 15%.
3. **Seams.** Exchange between levels takes about 15% of the time.

## Kept, improved, replaced, removed

| Part | Verdict | Why |
|---|---|---|
| Lattice Boltzmann, D3Q19 | keep | no solver cited does better at equal error on one GPU |
| Regularised collision | improve | a flux limiter replaced the blend that let bluff wakes blow up |
| Populations in 16 bits | replace | by moments in 20 bytes |
| Two copies of the speeds | remove | a step moves along a ring |
| Whole bricks of ghost cells | replace | by the cells that are read |
| One grid, solved from still air | replace | by a climb of grids, each starting from the last |
| One reading, no error | replace | by a weighted estimate from grids that sit differently |
| Wall law, delayed detached eddies | keep, improve | friction now knows a layer thinner than the probe |

## Is any of it new?

Each part has relatives. The combination was not found, in web searches over papers, GitHub, demos and patents.

| Part | Nearest found | What differs |
|---|---|---|
| Moments in place of populations | Gounley and others (2021), Valero-Lara (2023), [LBFAST](https://arxiv.org/abs/2609.09160), [quantised moments](https://arxiv.org/abs/2602.05295) | those run on even grids; here every level moves in place along a ring, with ghosts found by bit counts |
| Moments with refinement | Moradi (SSRN 7620119, 2026) | the closest in kind: it couples levels through moments. Read in abstract only |
| Refinement on GPUs | [Jaber and others](https://arxiv.org/abs/2308.08085), [Autodesk](https://escholarship.org/uc/item/0x86w4w1), [Coreixas and Latt](https://arxiv.org/abs/2504.04465), [Palabos](https://arxiv.org/abs/2506.09242) | populations, native, one fixed grid |
| Grids that sit differently, averaged | Tunnel-Taught scores a shape at four fixed offsets within a cell and rejects one whose drag spreads by over 5%. Before it, a [sphere was moved within its cell](https://arxiv.org/abs/1508.02960) to find the staircase's error | **not new in itself.** Here the position moves along a sequence as the cell size changes too, each grid starts from the last one's air, and the spread sets the error shown |
| An error from several grids | [probabilistic Richardson extrapolation](https://arxiv.org/abs/2401.07562) (Oates and others, 2025), [Bayesian grid convergence](https://arxiv.org/abs/2103.14559) | the closest to the estimator; neither treats where the grid sits, nor runs live |
| Warm starts from a coarser grid | long known as grid sequencing | here between grids of any two sizes and positions, on the GPU, while the picture stays up |

Patents: CN102681972A (lattice Boltzmann on GPUs) and US 12079552 (GPU flow solver) came nearest, and neither covers this. Patent search was by web, not by a professional search, so take "no equivalent found" as that and no more.
