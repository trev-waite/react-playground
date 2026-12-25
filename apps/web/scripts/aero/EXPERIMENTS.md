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
| 16 | Air new to a grown tunnel starts at the speed of the stream, not at rest | drag stops dipping two lengths in | the pulse of sound that crossed the model after each handover is gone | Kept |
| 17 | The offset of 10 again, in its exact form, over many grid positions | less scatter | wing drag 0.028 to 0.013, Ahmed drag down 0.05, scatter unchanged | Dropped |
| 18 | Each grid of a climb sits in its cells at another place on a low-discrepancy sequence, and the figures weigh them all | the staircase cancels | single readings of wing drag scatter by 25%, disc drag by 3%; their mean repeats to a third of that | Kept |
| 19 | Read the pressure on walls square to the grid from the open air above, as on sloping ones, with no bend term | less scatter beside edges | cube drag over four positions: spread 0.17 fell to 0.08 | Kept |
| 20 | Finest cells carried past the edges the air leaves, where the wake was half as fine | stronger suction behind bluff shapes | cube drag, 0.83 at every size before, now climbs with detail to the published value: 0.85, 0.91, 1.01, 1.08 at 40, 50, 63, 79 cells | Kept |
| 21 | Those boxes a third as long, and sized by the model's thinner way across | less memory at the same loads | cube loads unchanged with the box anywhere from 0.25 to 1.6 widths long; a wing's grid fell from 91 to 50 MB | Kept |
| 22 | A thicker layer of the finest cells over roof and sides | Ahmed lift settles sooner | no change at 144 or 168 cells | Dropped |
| 23 | One more far level for the Ahmed body at smaller sizes | the same | no change | Dropped |
| 24 | Stop climbing at a middling size and spend the time left on more positions there | less error for the memory | disc 1.17 ± 0.013 on 42 MB, where one 104 MB grid of the old solver read 1.35 | Kept |
| 25 | Read a wing's drag from the momentum its links give the air | less scatter than the surface pressures | 0.93 where 0.036 was due | Dropped |
| 26 | Take friction from the law of the wall at the edge of the boundary layer where the layer is thinner than the probe is high | the friction a turbulent plate has | a wing's friction had been steady but a quarter low, 0.0078 against about 0.0104. Its drag at no lift went from 0.0058 to 0.0082 at 98 cells and 0.0111 at 145, against 0.0118 | Kept |
| 27 | No finest cells past the tail of a model without a blunt back | wings on less memory | the same loads, and a 200-cell wing fits where a 98-cell one had | Kept |
| 28 | Slices half and a quarter the size, to shrink the room each step moves into | a tenth less memory | a tenth less memory for 15% more time, then 16% for 49% | Dropped |
| 29 | Averaging windows as long as the model's thickness calls for, not its length | more grids in the time | a wing's grid takes 3.4 s, not 5.6 s, at the same loads | Kept |
| 30 | Read how fast a load is still drifting from the climb's own readings, not one assumed rate | an error bar that means something on shapes that settle slowly | over 21 climbs of 7 tuning shapes the 90% error held the published value about 95% of the time at the end of a climb; the mean miss was 7.9% | Kept |
| 31 | Leave out the pressure the air gains or loses following the wall's bend, or take half of it | less scatter in a wing's drag | the scatter fell by more than half, but the drag at no lift doubled: 0.0236 with none and 0.0164 with half, against 0.0118 | Dropped |
| 32 | Take the bend from the mesh's curvature, not from the air's velocities, in three forms | the same drag, less scatter | drag at no lift -0.0064, -0.0239 and 0.0007 where the kept reading gives 0.0093, and a lifting wing scattered more | Dropped |
| 33 | Look at the race car in the app | none: the benchmark had no moving road or wheels | it read 10 kN of lift. Its finest cells wrapped the whole car, its floor choked, and the estimate ran off with the trend. The car is a benchmark case from here on | Found |
| 34 | A car's nested boxes start two sizes below its finest cells | a third of the cells, the same loads | at 600 cells: 111 MB where the old solver held 373 MB, drag 0.735 against 0.785 and lift -2.72 against -2.92 | Kept |
| 35 | Where another wall is near, read the air one cell up, not two; call a slot a crevice only when its next cell is wall | a floor three cells off the road stays open | at 420 cells the floor's drag fell from 0.69 to 0.12, what it is at 600 and 850. Lift at 360 to 440 cells is -2.4 to -2.6 over twelve positions, against -2.5 to -2.7 at 510 to 850 | Kept |
| 36 | A car starts at 300 cells | an answer in two seconds | one position in eight sped the air under the front wing up without end. None of twelve did from 360 cells up, so it starts there | Dropped |
| 37 | Cap the speed a wall asks for at the air's above it | no runaway | the same runaway | Dropped |
| 38 | Hold a drift of more than 40% of the load to be unlikely | sane errors from two or three grids | mean miss on the tuning shapes 8.2%, from 7.9%; the error still holds the published value 95% of the time and is ±69% of the load, not ±209%, with two to four grids | Kept |
| 39 | Ask for one repeat at the finest size, not three, so the climb gets a size further | Ahmed lift, which drifts with size, comes closer | lift went from 11 to 32% high to 15 to 37% low, and the drag of both Ahmed bodies got worse, one by 28% | Dropped |
| 40 | Settle a climb's size grid by grid, not once | the app gets as far as the benchmark does | a GPU that was idle takes seconds to speed up, and the app had settled for 70 cells on the Ahmed body, with drag 0.40. It now reaches 141 to 168, with 0.31 | Kept |
| 41 | Widen the error while there are few grids | Live and Refining errors that mean it | the 90% error held the published value 72% of the time after one grid and about 82% after two to six. It is now 86% and 89%, and 94% at the end of a climb | Kept |
| 42 | Leave out the shifting of grids, or the start from the last grid's air, once the rest was settled | both matter | mean miss in drag on the tuning shapes 16.3% and 17.6% over one set of climbs, from 6.8% over four | Both kept |
| 43 | Drop F1 Aero's car on the card | none: only built-in shapes had been run in the app | the importer missed its rear wheels, so it was solved as a blunt body on a fixed floor and lifted. Its sample of 6,000 faces by a wheel was mostly brakes and spokes. Those are now left out before it samples, and the car has 2.1 kN of downforce, not 0.7 kN of lift | Fixed |
| 44 | Have a reviewer with no stake in it try to break the app and the claims | small mistakes | a change of speed while a grid was being grown killed the solve, as the new worker had not been told the case. Three solvers could be held at once, 253 MB in all. After a change of speed the climb could sit where it had sat before. All three are mended, and the same test now peaks at 188 MB. It also found the claims that `DECISIONS.md` 19 and 20 correct | Fixed |
