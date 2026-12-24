# Air Lab decisions

Choices made without asking, and why.

1. **"3D" stays 3D.** The brief lists 2D cases. They run in the same 3D solver, one or a few cells deep, because the app only ever solves 3D shapes.
2. **The real use case is the Ahmed body** at 25°. It is what a user of Air Lab comes closest to (a car over a road) that also has measurements.
3. **BASELINE is `main` at `e8e4abc`.** Its solver had no inefficiency cheap enough to fix first. `bench/baseline.ts` builds it from git, so nothing had to be copied into the branch.
4. **Lattice Boltzmann stays.** Nothing cited in `COMPARISON.md` beats it on a GPU at equal error for these shapes, and the memory was in how it was stored, not in the method.
5. **What is held in memory changed, not only the grid.** Populations are rebuilt from density, velocity and stress. This drops the higher-order content the old collision also dropped, so little is lost.
6. **The benchmark counts everything the solver allocates**, and for a climb the moment when two grids are held at once. The app adds what it draws with, which it reports separately.
7. **Held-out cases were named before any tuning**: cavity Re 1000, step Re 200, cylinder Re 40, sphere Re 200, wing at 6°, square plate and rod end on. They are run once, at the end.
8. **References are ranges where sources disagree.** A value inside the range has no error. A value outside is measured from the nearer end.
9. **An error bar means 90%.** Its constants are fitted on the development cases only.
10. **Learned corrections, adjoints and reverse aerodynamics were left out.** There is no licence-clean training set that fits the shapes a user drops in, and a correction trained on the few shapes that have references would be tuning on them. An adjoint through a separated wake needs averaged targets and checkpoints that would take the memory just saved.
11. **Loads are read, never written back.** Earlier work showed that wall pressure put back into the lattice acts like a flap. That stands.
