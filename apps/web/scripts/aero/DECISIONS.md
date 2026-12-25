# Air Lab decisions

Choices made without asking, and why.

1. **"3D" stays 3D.** The brief lists 2D cases. They run in the same 3D solver, one or a few cells deep, because the app only ever solves 3D shapes.
2. **The real use case is the Ahmed body** at 25°. It is what a user of Air Lab comes closest to (a car over a road) that also has measurements.
3. **BASELINE is `main` at `e8e4abc`.** Its solver had no inefficiency cheap enough to fix first. `bench/baseline.ts` builds it from git, so nothing had to be copied into the branch.
4. **Lattice Boltzmann stays.** Nothing cited in `COMPARISON.md` beats it on a GPU at equal error for these shapes, and the memory was in how it was stored, not in the method.
5. **What is held in memory changed, not only the grid.** Populations are rebuilt from density, velocity and stress. This drops the higher-order content the old collision also dropped, so little is lost.
6. **The benchmark counts everything the solver allocates**, and for a climb the moment when two grids are held at once. The app adds what it draws with, which it reports separately.
7. **Held-out cases were named before any tuning**: cavity Re 1000, step Re 200, cylinder Re 40, sphere Re 200, wing at 6°, square plate and rod end on. They were to be run once, at the end. Rules 13, 14, 19 and 20 say where that did not hold.
8. **References are ranges where sources disagree.** A value inside the range has no error. A value outside is measured from the nearer end.
9. **An error bar means 90%.** Its constants are fitted on the development cases only.
10. **Learned corrections, adjoints and reverse aerodynamics were left out.** There is no licence-clean training set that fits the shapes a user drops in, and a correction trained on the few shapes that have references would be tuning on them. An adjoint through a separated wake needs averaged targets and checkpoints that would take the memory just saved.
11. **Loads are read, never written back.** Earlier work showed that wall pressure put back into the lattice acts like a flap. That stands.
12. **The step and the cylinder were posed wrongly and were fixed for both solvers**, held-out Reynolds numbers included, before those were run. The step's bounds left most of its channel out of what is kept, so the new solver had nothing to read. The cylinder's tunnel is one brick deep, and the sponge that calms its edges filled all of it. The cylinder now has no sponge and sits a fifth of a cell off the middle, so that something tips its wake into shedding.
13. **One held-out case was fixed after its first run.** The rod's two end caps were wound inside out, so every solver, old, new and uniform, read a drag near zero. The mesh alone shows it: the front cap's area pointed downstream. The caps were turned round, the case was run again on every solver, and nothing in the solver was changed after either run.
14. **The held-out climbs were run again when the rod was mended.** Nothing in the solver had changed. The wing and the plate gave the same figures again, to every digit shown.
15. **A car starts at 93 cells across its front**, about 360 along. From 300 cells one position in eight sped the air under the front wing up without end. The cause was not found, so this avoids it on this car and does not cure it.
16. **The race car is a case with no published value.** It is held to one test only: its loads must stop moving as the cells shrink.
17. **The app shows no load until the air has passed the model.** Before that a number would be an average of the start-up, however wide its error.
18. **The browser check sends the grid worker its new message.** `scripts/browserRoutes.ts` used to post a plan. The worker now takes a shape first and then a rung of the climb. The check still fails if the worker returns no solved cells.
19. **The old solver keeps its shipped blend of stresses in laminar flow.** The first version of the benchmark turned it off, which made the old solver blow up in the cavity at Re 1000. A reviewer found it. With the blend it reads 1.0% off at 128 cells there, and every laminar case was run again.
20. **The cylinder's reference at Re 40 was moved from 1.53 to 1.57 down to 1.49 to 1.54** after the same review, since the best-resolved solutions lie there. That is harder on both solvers.
21. **A still floor starts one model length ahead.** Before that it slides with the air, as tunnels thin or cut away the slow layer on theirs. One length was the first round figure tried on climbs and was not tuned. The rule for keeping it was set before the four climbs that judged it: less lift error than 31%, with mean drag of both Ahmed bodies inside its 10% limit. The first of the four, on the 25° body, had been seen by then.
22. **The limiter's slack is not in the app, though it matches the plate.** It fails the rule set for it, as lift gets worse until the slant is mended. `FLOOR.md` has the figures.
23. **No wall law setting was kept for matching lift at 25°.** One did, to 2%, by gluing the air to the 35° slant too.
24. **The slant change was dropped by a rule committed before its climbs.** It won on single grids of 200 and 280 cells and lost over 36 climbs. It was not adjusted and tried again. `SLANT.md` has it.
25. **`main` is judged from four seats, on grids picked by how long they take.** One seat, or a grid picked by what it reads, can flatter either solver.
