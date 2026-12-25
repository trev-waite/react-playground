# Why the floor holds the air back too hard

`WOBBLE.md` ended on a floor whose slow layer grew several times too fast. This is what causes it, what mends it, and why the mend is not in the app yet.

## The cause

`bun run air:bench floor` blows air along a bare floor, in turbulent flow, in seconds. It gives the momentum the floor has taken a metre along, as a share of what a turbulent plate takes. One is right.

| Cells | Before (`e8e4abc`) | Now | Now, with slack |
|---|---:|---:|---:|
| 28 mm | 2.75 | 5.47 | 2.1 |
| 14 mm | 1.37 | 3.13 | 1.1 |
| 7 mm | 1.04 | 1.96 | 0.9 |

**The new solver is worse at this than the old one.** The flux limiter (experiment 9) does it. It takes the lesser of two readings of shear, and beside a wall the reading from the speeds around is always a little low. What the limiter then holds back acts as extra viscosity. Changing the eddy viscosity over the floor or the friction moved the figure by under 2%.

**Slack mends it.** Let the push reach twice the second reading in the shielded layer by the wall. Over the whole box, any bound from 1.2 to 10 times gives 0.9 to 1.1 at 14 mm, so it is not a number to tune. With no limiter the layer swings from too thin to too thick, and over an Ahmed body it blows up.

## Why it is not in the app

The rule was set before the climbs: keep it if it matches the plate, pushes no shape past a limit it was within, and raises the mean miss of neither drag nor lift.

| | As it is | Slack over the road only |
|---|---:|---:|
| Mean miss in drag, tuning shapes | 7.2% | 7.2% |
| Lift of the 25° Ahmed body, finest grids of a climb | 0.58 | 0.50 |
| Lift, four climbs | 0.28 to 0.43 | 0.18 to 0.30 |
| Mean miss in lift, tuning shapes | 6.0% | 13.8% |

Lift fails, and drag gains nothing. A fifth as much slack on every surface was worse still: 78% low on that lift, and the wings at 0° and 4° 27% and 26% low in drag.

## The lift was right by luck

A climb stops at 168 cells along the Ahmed body. Single grids at 280 need no trend to read:

| 25° body, 280 cells | Drag | Lift | Slant's drag |
|---|---:|---:|---:|
| As it is | 0.272 | 0.19 | 0.053 |
| Slack over the road | 0.265 to 0.268 | 0.14 to 0.16 | 0.060 to 0.069 |
| Measured | 0.285 to 0.299 | 0.345 | 0.140 |

So the solver itself settles near 0.19. **The 0.348 that four climbs average is two errors cancelling**, a floor that adds lift and a slant that loses it, on grids too coarse to show either. The estimate with slack was closer to where its solver ends than the estimate without.

What is missing is on the slant. Its drag of 0.140 means about 0.30 of lift, by its slope. It has 0.12 to 0.14. With that made up, lift would be near 0.32.

## The slant

The air leaves the roof's edge and does not come back to the slant. On the real body it does at 25° and does not at 35°. Single grids of 200 cells, with slack over the road. The share is how much of the wall law's answer to a pressure gradient is kept:

| Share | Slant's drag at 25° | at 35° | Lift at 25° |
|---|---:|---:|---:|
| 1, as it is | 0.056 | 0.059 | 0.16 |
| 0.5 | 0.058 | 0.071 | 0.15 |
| 0.25 | 0.076 | 0.115 | 0.24 |
| 0 | 0.099 | 0.129 | 0.35 |
| Measured | 0.140 | separated | 0.345 |

With none, lift at 25° is right to 2%. It is a trap: the air then clings to the 35° slant even harder, where it should let go. No share tells the two apart, so none was kept. A thinner layer on the roof, averaging the turbulence everywhere, and a smaller length for the eddies did not bring it back either.

## What to do next

1. Get air to return to the slant at 25° and not at 35°. Judge it by the slant's own drag, on both, and not by total lift.
2. Then put the slack in, and climb every shape again.
