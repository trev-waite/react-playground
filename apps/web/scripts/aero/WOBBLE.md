# Does the grid's wobble show how touchy a shape is?

Move the grid by part of a cell and the loads change. Air Lab treats that as error. This asks whether it is also a measure of the shape: whether loads that wobble most here are those that small changes of the real shape would sway most.

## The test, written down before it was run

**One family of shapes.** The Ahmed body with its rear slant at eleven angles from 0° to 40°. Nothing else changes: same size, road, speed, cells and list of grid positions.

**What is known of the real one.** Its drag and lift climb with the slant and then drop abruptly at about 30°, where the flow lets go of the slant ([critical at 30°](https://scientiairanica.sharif.edu/article_23295_b2b60f0727896eaf9584015df0b45ff7.pdf), [an abrupt change between 25° and 35°](https://arxiv.org/abs/2407.20801)). So 25° to 32° is touchy, and 0° to 15° is not.

**Wobble** is the standard deviation of a load over ten grids that sit differently, each started from still air. **Touchiness** is how fast the mean load changes with the slant, in the solver's own sweep.

| | Prediction | Fails if |
|---|---|---|
| 1 | Wobble in drag or lift over 25° to 32° is at least twice that over 0° to 15° | it is under 1.5 times for both |
| 2 | Slants rank alike by wobble and by touchiness: Spearman's correlation is 0.6 or more, for drag or lift | it is under 0.4 for both |
| 3 | The wobble comes from where the grid sits, not chaos: nudges of a thousandth of a cell give under half as much | they give as much |
| 4 | The peak stays at the same slant on finer cells | it moves or goes |

If the wobble only grows with the slant, and does not come down past 30°, it is the staircase the grid makes of a slope and says nothing of the flow. If 1 and 2 both fail, the idea is dead.

**Seen before this was written.** In the climbs of `BENCHMARK.md`, drag at the finest size wobbles by 5.3% on the 25° Ahmed body, 4.7% on the 35°, 4.3% on the cube, 2.9% on the disc and 1.3% on the sphere. The cube, whose flow leaves at fixed edges, was expected to be far steadier than that. It does not speak for the idea.

# What came of it

**The idea is dead at this size of cell.** Both tests that could kill it did. Ten positions at each of eleven slants, 145 cells long:

| | Called for | Drag | Lift |
|---|---:|---:|---:|
| 1. Wobble at 25° to 32° over that at 0° to 15° | 2, and dead under 1.5 | 1.26 | 1.17 |
| 2. Wobble ranks with how fast the load changes with slant | 0.6, and dead under 0.4 | -0.48 | 0.05 |
| 3. Chaos alone, as a share of the wobble | under a half | 0.02 to 0.08 | 0.06 to 0.10 |

There was no peak to follow to finer cells, so test 4 was not run. Wobble in lift does grow with slant, at 0.71, which is the staircase the text above warned of. The wobble is real and it is the grid's, but it is not the shape's.

One thing limits what this says. The solver at this size has no sharp drop at 30° of its own: lift peaks at 25° and eases off. So the test asks whether the grid's sway foretells the real shape's touchiness, and it does not. It cannot say whether a solver that did have the drop would sway more there.

## What it led to

The nose swayed by the same amount at every slant, and lifted by 0.21 with no slant at all. So its loads were set against what Ahmed measured, as [tabulated here](https://doc.comsol.com/5.6/doc/com.comsol.help.models.cfd.ahmed_body/models.cfd.ahmed_body.pdf), and against the same body with the road taken away.

| Drag by part, 25° | Nose | Slant | Base | Skin friction |
|---|---:|---:|---:|---:|
| Measured | 0.020 | 0.140 | 0.070 | 0.055 |
| Air Lab, ten positions at 145 cells | 0.112 | 0.095 | 0.071 | 0.035 |

Air Lab's nose and slant include their friction, and its last column is the sides, roof and underside.

| No slant or stilts, 145 cells | Nose drag | Nose lift |
|---|---:|---:|
| Over a still road | 0.081 | 0.178 |
| Over a moving road | 0.038 | 0.187 |
| No road | 0.021 | 0.000 |

So the nose is solved well, and the road spoils it. At 0.6 m ahead of the body the air 50 mm up ran at 72% of the stream. The slow layer was about 200 mm thick, where a flat floor as long would have some 35 mm. Air left the back of the 50 mm gap at a quarter of the stream's speed.

Two causes were found. The floor ran all the way from the inlet, and the flux limiter (experiment 9) thickens layers by a wall, where the two readings of shear it compares never quite agree. Shortening the floor was kept. Easing the limiter was not: everywhere, it spoilt the cube and the wings, and on the road alone it carried the estimate past the published lift. `EXPERIMENTS.md` 47 to 49 has the figures.

## What is left

The nose still drags 0.098 on the finest grids of a climb and the slant 0.098, so the two errors still cancel in the total. A wall layer that does not thicken with the limiter would mend the first. It would show the second, so drag may well read worse before it reads better.

```sh
bun run air:wobble                               # about 25 minutes
bun run air:wobble --still --slants=10,25,30,35  # chaos alone, about 4
```
