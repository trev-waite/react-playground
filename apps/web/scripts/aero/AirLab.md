# Air Lab: method, measurements and limits

Air Lab solves the air around any closed shape on the GPU, in the browser. Nothing in the solver knows what the shape is. The same code and constants run every case below.

## Measured against

`bun run air:check` solves each shape and compares its mean loads with published ones. Tolerances were set before the solver was run against them.

| Shape | | Air Lab | Published | Off | Allowed |
|---|---|---:|---:|---:|---:|
| Ahmed body 25° | Cd | 0.283 | 0.285 to 0.299 | -1% | 10% |
| Ahmed body 25° | Cl | 0.306 | 0.345 | -11% | 15% |
| Ahmed body 35° | Cd | 0.286 | 0.257 to 0.26 | **+10%, just a miss** | 10% |
| Ahmed body 35° | Cl | 0.099 | no source found | not judged | none set |
| Wing 8° | Cd | 0.031 ± 0.003 | 0.035 to 0.037 | -10% | 15% |
| Wing 8° | Cl | 0.577 ± 0.010 | 0.6 to 0.63 | -4% | 15% |
| Wing 4° | Cd | 0.017 ± 0.001 | 0.017 to 0.018 | in range | 15% |
| Wing 4° | Cl | 0.290 ± 0.008 | 0.3 to 0.315 | -3% | 15% |
| Wing 0° | Cd | 0.012 ± 0.001 | 0.0118 | -2% | 15% |
| Cube | Cd | 1.140 | 1.05 | +9% | 10% |
| Disc | Cd | 1.133 | 1.17 | -3% | 10% |
| Sphere | Cd | 0.109 | 0.1 to 0.2 | in range | 0% |

Wings are run on the Standard grid at two positions, half a finest cell apart, and averaged. The spread is half the range between them. Where the spread is wider than the tolerance the result is inconclusive, however close its mean. The references at 4° and 8° are theory, not measurements.

**The wing drag references changed.** They were 0.025 to 0.028 at 8° and 0.012 to 0.015 at 4°, built on a section drag of 0.009 to 0.011 that includes laminar flow. Air Lab assumes a turbulent layer from the nose, so they now use the turbulent value. The change was made after earlier runs had missed the old references by about 21%, and before the runs above. The errors that caused most of those misses were in Air Lab, and are fixed. Against the old references, 8° would read 11% high.

**The 35° Ahmed body does not hold on a finer grid.** Real air leaves its slant completely. It does on Standard, but on Fine it stays partly attached: lift rises to 0.34 and drag to 0.29. The drag of its nose, a small difference between a large push and a large suction, also grows with each finer grid. Treat this case as unsolved.

The Ahmed body is solved at 40 m/s over a fixed floor, on its stilts. The wing is a NACA 0012 of aspect ratio 6 with square tips, away from any floor.

### The race car on a finer grid

There is no measurement of the generic car, so the only check on it is whether the answer holds as the grid gets finer. At 67 m/s, averaged from 1.5 to 2.5 car lengths of travel:

| | Fast, 2.8M cells | Standard, 4.9M cells | Change |
|---|---:|---:|---:|
| CdA, m² | 1.131 | 1.189 | +5% |
| Downforce ClA, m² | 4.190 | 4.187 | -0.1% |
| Front wing's share of ClA, m² | 2.42 | 2.03 | -16% |
| Floor's share, m² | 1.37 | 1.57 | +15% |
| Rear wing's share, m² | 0.77 | 0.93 | +22% |

Total downforce holds. The split between parts, and so the balance, does not yet: the front wing loses what the floor and rear wing gain.

### F1 Aero's car as a dropped-in STL

A detailed model shows where the grid runs out. At 67 m/s, averaged from 1 to 1.6 car lengths:

| | Fast, 4.0M cells | Standard, 7.3M cells | Change |
|---|---:|---:|---:|
| CdA, m² | 1.48 | 1.37 | -8% |
| Downforce ClA, m² | 1.14 | 1.40 | +23% |

Neither has settled, and the downforce is far below what a real car of this kind makes. The solved cells match the model and its surface closes, so this is not an import fault. The wing elements are two or three cells thick on Fast and the slots between them are shut, so the flaps cannot work as they should. Air Lab greys out the loads of a model that is mostly this thin.

## Sources

- **Ahmed body, 25°.** Drag 0.285 is from Ahmed, Ramm and Faltin, SAE 840300 (1984). Drag 0.299 and lift 0.345 are from Meile et al. (2011), as tabulated with the same reference area in [AhmedML, Table 1](https://arxiv.org/html/2407.20801).
- **Ahmed body, 35°.** Drag 0.257 to 0.260 is from Ahmed et al. (1984).
- **Wing.** Lift from lifting-line theory with a section slope of 0.105 to 0.11 a degree. Drag is section drag plus the induced share, Cl² / (π · 6 · 0.95). Section drag at no lift is 0.0118, from the fit to NACA 0012 tests with tripped layers in [McCroskey, NASA TM 100019](https://ntrs.nasa.gov/citations/19880002254). At this Reynolds number, 5.3 × 10⁵, that is slightly outside the tests it was fitted to. It rises by about 0.003 by a lift of 0.6, as measured in [NACA TR 586](https://ntrs.nasa.gov/citations/19930091662).
- **Cube.** [1.05, face on](https://mechcodex.com/reference/drag-coefficients-common-shapes). Published values for bluff shapes commonly vary by about a tenth.
- **Disc.** [1.17](https://aerospaceweb.org/question/aerodynamics/q0231.shtml).
- **Sphere.** 0.1 to 0.2 with a turbulent boundary layer, after Achenbach (1972). The sphere is solved at a Reynolds number near 1.3 × 10⁵, where a smooth one in clean air would still be laminar and read 0.47. The solver assumes turbulent layers everywhere, so this case compares with a sphere whose layer has been tripped.

## Method

- **Lattice Boltzmann, D3Q19**, with hybrid recursive regularised collisions, in half floats where the GPU has them.
- **Grid.** Bricks of 4³ cells in an octree. It refines where the surface bends, thins or nears another surface, near the road and in the wake.
- **Speed and memory.** One copy of the populations, streamed in place with the AA pattern (Bailey et al., 2009). Only bricks that hold a wall, a solid cell or a mirror plane run the slower wall step. A solved cell costs about 140 bytes in all.
- **Turbulence.** Spalart–Allmaras delayed detached-eddy simulation: averaged near walls, resolved in wakes.
- **Walls.** A cell at a wall aims for the speed the law of the wall gives it from a probe two cells out, with the pressure gradient along the wall included so that layers can stall. That law holds only where the turbulent layer reaches the probe. Its thickness is that of a layer that has run as far as the surface distance from where the air first met the shape. Past a sharp edge the layer has left the surface and is never thin.
- **Loads.** Wall pressure is taken from the open cells above each surface, and friction from the law of the wall. Pressure acts on the model's own surface area, each piece of it handed to the closest wall cell. The cells alone see a staircase, which lost up to a fifth of a wing's drag even when given the exact pressure. This pressure is only read, never written back: writing it back adds and removes mass, which acts like a flap on a thin trailing edge.
- **Vortices.** Liutex, the rotating part of the velocity gradient with shear removed.
- **Where it runs.** A worker reads the shape and grows the grid. The GPU solves only while the card is on screen, and never spends more than a frame's worth of time on it.
- **Steadiness.** Loads count as steady once two successive averaging windows agree to 2%. Wings need ten chords or more, because the lift builds as the starting vortex leaves.

## Limits

- Air near the angle where it leaves a surface can go either way, as on the 35° Ahmed body. Compare two grids before trusting such a shape.
- On the Fast grid the 8° wing reads a drag of 0.029 ± 0.001 and a lift of 0.583 ± 0.023 over two positions. Use Standard for a single number.
- The race car is a generic shape with no measurements. Its loads are plausible for the class but not validated, and floor and tyre-contact flow are the least certain part.
- Draft, the coarsest detail, is for seeing the air move. The card uses it in the grid of previews, and it opens there on touch screens. None of the figures above were measured on it.
- It needs WebGPU. Without it the card shows a still of the race car.
- Boundary layers are assumed turbulent from the start. Laminar runs and transition are not modelled.
- Air is treated as nearly incompressible. Stay below about 100 m/s.
- Parts thinner than about two cells, such as the flaps of a detailed F1 model on Fast, lose much of their load.
- Open or self-crossing STL files are sealed as well as the grid allows. Check the shape before trusting the loads.

## Use

Drop an STL on the view, or choose Your model. The file is read in the browser and never leaves it. It can hold up to 2 million triangles. The longest side is taken as the length, and both can be corrected. A mirror-symmetric model is solved as a half. Round treads standing on the road are found from the shape alone, so a car in one piece still gets a moving road and turning wheels.

```sh
bun run air:check            # every shape, up to an hour
bun run air:check wing cube  # only shapes whose name contains a word
bun run air:f1               # writes F1 Aero's car as an STL to drop in
bun test src/live/shaders/AirLab
```
