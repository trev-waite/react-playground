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
