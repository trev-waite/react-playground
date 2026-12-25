# Air Lab, native: a plan

Not started. This says when a native version is worth building, what carries over and what order to build it in.

## Why, and why not yet

A native build on the same GPU would give the same answers, because the equations and the grid would be the same. It pays off when Air Lab moves to a bigger GPU. A browser tab caps the size of a single buffer, shares the GPU with the screen and has to pause for every frame.

Detail is what the F1 model lacks. Its flap slots are two or three cells wide and close up. Holding ten cells across a slot takes hundreds of millions of cells.

| GPU | Memory | Cells at 38 bytes each, estimated | Bandwidth |
|---|---:|---:|---:|
| RTX 4090 | 24 GB | about 550M | 1,008 GB/s |
| L40S | 48 GB | about 1,100M | 864 GB/s |
| RTX PRO 6000 | 96 GB | about 2,200M | 1,792 GB/s |

Bandwidth sets the speed of this kind of solver. FluidX3D, a plain solver with no wall model or refinement, reports [11,091 million updates a second on an RTX 4090](https://github.com/ProjectPhysX/FluidX3D#single-gpucpu-benchmarks) in half floats. Air Lab does about 2.6 million for each GB/s of bandwidth, which suggests about 2,600 million on a 4090. That is an estimate, not a measurement. Memory is no longer what stops it there: a grid that fills the card would take hours to solve, so time is.

## What carries over

- The grid builder, surface areas and wall records. They run on the CPU and are plain TypeScript.
- The shaders. They are WGSL, which native WebGPU libraries (wgpu, Dawn) also run.
- The validation cases and their tolerances.
- The viewer. It stays in the browser and streams slices, surface pressure and vortices from the solver.

## Order of work

1. **Same shaders, no browser.** Run the current WGSL under wgpu or Dawn from a small program that takes an STL and a speed. Done when every shape in `air:check`, solved on the same grids, matches the browser's loads to 0.5%.
2. **Bigger than one buffer.** Split each field over several buffers and build the grid in parallel. It is single-threaded now, and would take minutes at 100M cells.
3. **A rented GPU.** Climb the wing, the Ahmed body and the race car two sizes further than a browser has time for, each size twice as fine as the last. Record how each load converges. Start with the lift of the 25° Ahmed body, which falls from 0.5 or more on a climb's grids to about 0.19 on 280 cells, where 0.345 was measured, and the wing's drag, which reads low. This is the evidence that a result does not depend on the grid.
4. **The F1 model.** Ten cells across the narrowest slot, a boundary layer resolved further down, rolling wheels. Compare with published F1 or open-wheel tunnel data, chosen before the run.
5. **CUDA or Metal,** only if a profile shows WGSL is what holds it back.
6. **A learned model, last.** Trained on Air Lab's own runs to give an instant first guess, always labelled as one and checked by a full solve.

## Leaner still

Each solved cell costs 41 to 52 bytes on the grids a climb ends on, where the old solver took 97 to 149. A grid of several million cells is estimated to take 35 to 38, as walls and seams are less of it. FluidX3D gets to [55 bytes](https://github.com/ProjectPhysX/FluidX3D), without refinement. What is left to save:

- The air itself is 20 bytes: density and velocity, the stress, and the eddy viscosity. Rounding already shows in very slow air, as in the finest vortex of the benchmark, so fewer bits is not the way.
- The running average is 8. It could be kept only where it is shown.
- The rest is the slack a level needs to move in place, its seams, its neighbours and its walls. Slices half the size save a tenth of all memory for 15% more time.

## Decide before starting

- Rent by the hour or buy a card.
- Which tunnel data the F1 case is held to. Without some, it can only be shown to converge, not to be right.
