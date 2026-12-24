# Air Lab experiments

What was tried on the way from the old solver (main at `e8e4abc`) to the new one, in order. Every number was measured on the machine in `BENCHMARK.md` in Chrome. "Kept" means it is in the code.

| # | Idea | Expected | Found | Verdict |
|---|---|---|---|---|
| 1 | Keep density, velocity, stress and eddy viscosity (20 B) instead of 19 populations and two copies of the flow (about 140 B with overheads), and step each level in place by sliding it along a ring of bricks | a third of the memory, a little slower | 3.0 to 3.4 times less at the same grid; 224 to 370 M cells/s against 600 | Kept |
| 2 | Ghost cells rebuild the bend of the flow at seams | smoother seams | same loads, no visible seams in the vortex test | Kept |
| 3 | Hold only the ghost cells that are used, found by a 64-bit mask and a bit count | 5 to 10% of memory | ghosts fell to about a tenth of the open cells | Kept |
| 4 | Fill ghosts once per coarse step, blended a quarter step ahead (4/3 new − 1/3 old), and fold back through 12 cells, not 48 | a quarter less time | exchange fell from 44% of the time to about 15%; second order in time without another copy | Kept |
| 5 | Third-order recursive terms in the collision, to stop bluff wakes blowing up | steady at 48 cells | no cure, 23% slower | Dropped |
| 6 | More Smagorinsky (0.3), or fixed blends of stress (0.8, 0.9, 1.0) | steady | either unsteady, or steady and too thick: wing lift fell by a fifth | Dropped |
| 7 | Damp shear in proportion to how far two readings of it disagree | steady only where it must be | steady, but wing lift 0.43 at 72 cells | Dropped |
| 8 | The same behind the wall shield, or past a threshold | lift returns | worse | Dropped after three tries |
| 9 | A flux limiter: a collision's push is the lesser of the two readings of shear, and nothing where they disagree in sign | steady with little lost | steady on every case at every size; margins of 1.1 and up on the second reading are not | Kept, at 1.0 |
| 10 | Offset the wall cell's normal speed by its height | better drag | wing drag broke | Dropped |
| 11 | Start each grid from the air a coarser one has moved | less time to settle | wing from 24 s to 9.5 s | Kept |
| 12 | Shake the wake at each handover, by 5% of what the body has taken from the stream | wakes that a coarse grid holds dead even break at once | the 48-cell disc breaks after 8 lengths, not 25 | Kept |
| 13 | Vreman's measure in place of spin in open air, to free the layers leaving an edge | an earlier break | no change in any load | Dropped |
| 14 | A smaller Smagorinsky floor (0.05, 0) | an earlier break | no change | Dropped |
| 15 | Two more halvings before the far field, and the near wake one level finer | half the memory at the same loads | the empty tunnel had held 87% of the 48-cell disc's cells. 34.6 MB fell to 18.7 MB, and drag went from 1.12 to 1.17 against 1.17 published | Kept |
