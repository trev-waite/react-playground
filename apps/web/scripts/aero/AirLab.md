# Air Lab: method, measurements and limits

Air Lab solves the air around any closed shape on the GPU, in the browser. Nothing in the solver knows what the shape is. The same code and constants run every case below.

## Original measurements before the floor and weighting changes

See [BENCHMARK.md](BENCHMARK.md#branch-against-main) for the current scores, measured air speeds and the separate 35° lift comparison. The table below preserves the original checks.

`bun run air:check` solves each shape as the app does and compares its loads with published ones. The limits were set before the solver was first run against them. Each figure is the mean of four climbs that start from different grid positions, with the error one climb shows.

| Shape | | Air Lab | Published | Off | Limit |
|---|---|---:|---:|---:|---:|
| Ahmed body 25° | Cd | 0.307 ± 0.047 | 0.285 to 0.299 | +3% | 10% |
| Ahmed body 25° | Cl | 0.348 ± 0.130 | 0.345 | +1%, by luck: see Limits | 15% |
| Ahmed body 35° | Cd | 0.282 ± 0.065 | 0.257 to 0.260 | +8% | 10% |
| Ahmed body 35° | Cl | 0.08 ± 0.24 | 0.004 | unscored in original runs | none set |
| Wing 8° | Cd | 0.031 ± 0.007 | 0.035 to 0.037 | -11% | 15% |
| Wing 8° | Cl | 0.602 ± 0.052 | 0.600 to 0.630 | in range | 15% |
| Wing 4° | Cd | 0.016 ± 0.004 | 0.017 to 0.018 | -7% | 15% |
| Wing 4° | Cl | 0.287 ± 0.029 | 0.300 to 0.315 | -4% | 15% |
| Wing 0° | Cd | 0.011 ± 0.003 | 0.0118 | -9% | 15% |
| Cube | Cd | 1.11 ± 0.16 | 1.05 | +5% | 10% |
| Disc | Cd | 1.20 ± 0.11 | 1.17 | +3% | 10% |
| Sphere | Cd | 0.142 ± 0.015 | 0.1 to 0.2 | in range | 0% |
| *Wing 6°* | Cd | 0.023 ± 0.005 | 0.0247 to 0.0267 | -8% | |
| *Wing 6°* | Cl | 0.444 ± 0.039 | 0.450 to 0.4725 | -1% | |
| *Square plate* | Cd | 1.21 ± 0.12 | 1.18 to 1.28 | in range | |
| *Rod end on* | Cd | 0.763 ± 0.094 | 0.81 to 0.85 | -6% | |

Shapes in italics were held out in the original comparison. They have since been inspected. One climb can end further off than the mean of four: up to 22% in drag, and 25% in lift on the 25° body. [BENCHMARK.md](BENCHMARK.md) compares the four starts with the old solver. [NOTES.md](NOTES.md) has what was tried and what to do next.

The references for wings are theory, not measurements.

The Ahmed body is solved at 40 m/s over a fixed floor, on its stilts. The floor starts one body length ahead of it. The wing is a NACA 0012 of aspect ratio 6 with square tips, away from any floor.

### The race car

There is no measurement of the generic car, so the only check on it is whether the answer holds as the cells shrink. At 67 m/s:

| Cells along the car | Cd | Cl | Memory |
|---|---:|---:|---:|
| 360 to 440, twelve positions | 0.65 to 0.75 | -2.4 to -2.6 | 48 to 67 MB |
| 510 | 0.740 | -2.53 | 86 MB |
| 600 | 0.735 | -2.72 | 111 MB |
| 850 | 0.786 | -2.72 | 207 MB |
| The old solver at 600 | 0.773 to 0.785 | -2.82 to -2.92 | 373 MB |

A climb stops at about 430 cells along, and its error on the car is wide: ±1.5 on a Cl of -2.6. The spread of one figure over positions is far less than that. The error is wide because three grids say little about how far a load still has to drift.

### F1 Aero's car as a dropped-in STL

A detailed model shows where the grid runs out. At 67 m/s the climb ends on 15 mm cells with a CdA of 1.29 m² and a ClA of 0.77 m², ± 0.65. That downforce is far below what a real car of this kind makes. The wing elements are two or three cells thick and the slots between them are shut, so the flaps cannot work as they should. Air Lab greys out the loads of a model that is mostly this thin.

## Sources

- **Ahmed body, 25°.** Drag 0.285 is from Ahmed, Ramm and Faltin, SAE 840300 (1984). Drag 0.299 and lift 0.345 are from Meile et al. (2011), as tabulated with the same reference area in [AhmedML, Table 1](https://arxiv.org/html/2407.20801).
- **Ahmed body, 35°.** Drag 0.257 to 0.260 is from Ahmed et al. (1984). [Meile et al. (2011), Fig. 4b](https://www.akademiabaru.com/submit/index.php/cfdl/article/download/3333/2364/15357#page=5) report lift 0.004 at 40 m/s. This reference was added after the original runs. Such small loads are compared in coefficient units.
- **Wing.** Lift from lifting-line theory with a section slope of 0.105 to 0.11 a degree. Drag is section drag plus the induced share, Cl² / (π · 6 · 0.95). Section drag at no lift is 0.0118, from the fit to NACA 0012 tests with tripped layers in [McCroskey, NASA TM 100019](https://ntrs.nasa.gov/citations/19880002254). At this Reynolds number, 5.3 × 10⁵, that is slightly outside the tests it was fitted to. It rises by about 0.003 by a lift of 0.6, as measured in [NACA TR 586](https://ntrs.nasa.gov/citations/19930091662). An earlier version used values that include laminar flow, about 0.01 lower at 8°, and was changed after runs had missed them. Against those the 8° wing would read 11% high.
- **Cube.** [1.05, face on](https://mechcodex.com/reference/drag-coefficients-common-shapes). Published values for bluff shapes commonly vary by about a tenth.
- **Disc.** [1.17](https://aerospaceweb.org/question/aerodynamics/q0231.shtml).
- **Sphere.** 0.1 to 0.2 with a turbulent boundary layer, after Achenbach (1972). The sphere is solved at a Reynolds number near 1.3 × 10⁵, where a smooth one in clean air would still be laminar and read 0.47. The solver assumes turbulent layers everywhere, so this case compares with a sphere whose layer has been tripped.

## Method

- **Lattice Boltzmann, D3Q19**, with regularised collisions. A cell keeps its density, velocity, stress and eddy viscosity in 20 bytes, and the 19 populations are rebuilt from those each step.
- **Memory.** A solved cell costs 41 to 52 bytes in all on the grids a climb ends on, and less on bigger ones. Each level steps in place, by sliding along a ring of bricks. Levels meet at ghost cells, of which only those that are read exist.
- **A flux limiter** keeps bluff wakes steady. A collision's push is the lesser of two readings of shear, and nothing where they disagree in sign.
- **Grid.** Bricks of 4³ cells in an octree. It refines where the surface bends, thins or nears another surface, past the edges air leaves, near the road and in the wake.
- **The climb.** A solve starts on a grid coarse enough to answer in a second or two and moves to finer ones, each with twice the work. Every grid starts from the air the last one moved. A solve left to itself stops after about 55 seconds of solving, and leaves time for at least three more grids at the finest size it reaches.
- **Where a grid sits.** No two grids of a climb sit alike on the model. Where a surface happens to cut the cells sways a load as much as their size does, so readings that differ in both average that away.
- **The error.** The solver weighs the readings according to how fast their scatter falls as the cells shrink. It allows for both linear and quadratic decay. The scatter, drift with cell size and effective number of grids set the ±, with an allowance for what no grid can mend. It is meant to hold the true value nine times in ten.
- **Turbulence.** Spalart–Allmaras delayed detached-eddy simulation: averaged near walls, resolved in wakes.
- **Walls.** A cell at a wall aims for the speed the law of the wall gives it from a probe two cells out, or one where another wall is near. The pressure gradient along the wall is included so that layers can stall. That law holds only where the turbulent layer reaches the probe, so a thinner one pulls from its own edge. Its thickness is that of a layer that has run as far as the surface distance from where the air first met the shape. Past a sharp edge the layer has left the surface and is never thin.
- **Fixed floor.** On a full floor face with room for the probe, pairs of diagonal links return the tangential momentum that reached the wall, less the friction predicted by the wall law. Moving roads keep the velocity boundary.
- **Loads.** Wall pressure is taken from the open cells above each surface, and friction from the law of the wall. Pressure acts on the model's own surface area, each piece of it handed to the closest wall cell. This pressure is only read, never written back: writing it back adds and removes mass, which acts like a flap on a thin trailing edge.
- **Vortices.** Liutex, the rotating part of the velocity gradient with shear removed.
- **Where it runs.** A worker reads the shape and grows the grids. The GPU solves while the card is on screen. When the solve completes, it stops advancing the field. Probes and moving streaks use the final grid’s running mean. The load estimates combine all grids.

## Where it holds

- Turbulent flow at Reynolds numbers from 7 × 10⁴ to 6 × 10⁶, which is half the smallest checked to twice the largest, and below 100 m/s, as air is treated as nearly incompressible. The card says so when a run is outside this. A car at speed is.
- Drag of blunt shapes, and lift of a wing up to 8°. A thin wing's drag tends to read low.
- Slower, laminar flow is checked in the benchmark, but the app has no switch for it.

## Limits

- **Lift on the 25° Ahmed body still benefits from errors cancelling.** The air slows too much over the slant on long runs. Each change of grid starts the wall's pressure history over, so a climb can look better than the settled flow. The balance of a shape with a slanted tail is less certain than its drag.
- **Slots a few cells wide between facing walls** can speed the air without end. It happened once in eight positions under the race car's front wing at 300 cells along, and in none of twelve from 360. The cause is not known. A dropped-in model with such slots may show it.
- The race car is a generic shape with no measurements. Its loads are plausible for the class but not validated, and floor and tyre-contact flow are the least certain part.
- It needs WebGPU. Without it the card shows a still of the race car.
- Boundary layers are assumed turbulent from the start. Laminar runs and transition are not modelled.
- Parts thinner than about two cells, such as the flaps of a detailed F1 model, lose much of their load.
- Open or self-crossing STL files are sealed as well as the grid allows. Check the shape before trusting the loads.

## Use

Drop an STL on the view or use **Open STL** beside the model name. The browser reads the file locally. It can hold up to 2 million triangles. The longest side sets the initial length. Use **Up** and **Turn 90°** to orient the model, then check its length in the tunnel settings. A mirror-symmetric model is solved as a half. Round treads standing on the road are found from the shape alone, so a car in one piece still gets a moving road and turning wheels.

```sh
bun run air:check            # every shape, about a minute each
bun run air:check wing cube  # only shapes whose name contains a word
bun run air:bench            # old solver against new, see BENCHMARK.md
bun run air:f1               # writes F1 Aero's car as an STL to drop in
bun test src/live/shaders/AirLab
```
