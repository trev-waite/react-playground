# Getting air back onto the 25° slant

**It failed its test and was dropped.** What follows is in the order it happened.

On the Ahmed body air comes back to a 25° slant and leaves a 35° one. Air Lab, like `main` before it, does not tell the
two apart. This is judged by the slant's own drag on both bodies, never by total lift, which can match by luck.

## What was found on single grids

The flux limiter was damping the free layer that leaves the roof's edge. Its push was let reach twice its second
reading in open air and over the road, and only once in the attached layers on the model.

| Cells, seat | Slant drag at 25° | at 35° | Drag at 25° | at 35° | Lift at 25° |
|---|---:|---:|---:|---:|---:|
| Measured | 0.140 | | 0.285 to 0.299 | 0.257 to 0.260 | 0.345 |
| `main`, 200, 0.8 | 0.104 | 0.128 | 0.266 | 0.259 | 0.273 |
| `main`, 280 | 0.129 | 0.163 | 0.370 | 0.380 | 0.423 |
| Before, with slack over the road only, 200, 0.8 | 0.056 | 0.059 | 0.220 | 0.224 | 0.158 |
| With the change, 200, 0.8 | 0.101 | 0.084 | 0.256 | 0.235 | 0.212 |
| With the change, 200, 0.3 | 0.106 | 0.062 | 0.286 | 0.260 | 0.161 |
| With the change, 280, 0.3 | 0.113 | 0.079 | 0.287 | 0.279 | 0.307 |

Four times in open air made air cling at 35° from one of two seats (0.133), so it was dropped. More than a dozen settings were
tried on these two bodies in all, so they no longer count as a fair test of the one that won.

## The rule, set before any climb was run

Climb every tuning shape from the same places as before. Keep the change only if all of these hold:

1. Mean miss in drag is no more than 7.2%, and in lift no more than 6.0%, which is where they stand now.
2. The error shown holds the published value at least 46 times in 48.
3. No shape's mean drag ends more than 5 points further off than it does now.
4. The shapes held back are then run once, and their mean miss in drag is no more than 7%, with every error holding.

If it fails, it is not adjusted until it passes: what failed is written here.

## What the climbs said

Thirty-six climbs, nine shapes from four places each.

| | Before | With the change | Limit |
|---|---:|---:|---:|
| Mean miss in drag | 7.2% | 11.1% | 7.2% |
| Mean miss in lift | 6.0% | 23.4% | 6.0% |
| Error holds the published value | 46 of 48 | 40 of 48 | 46 |
| Drag of the wing at 0° | -14, -12, -13, +4% | -32, -32, -33, -15% | 5 points |
| Lift of the 25° Ahmed body | -19, -1, -2, +25% | -63, -57, -75, -57% | |

The cube, the disc and the 25° body's drag stayed within 5%. The first three parts of the rule failed, so the shapes
held back were not run.

Two things likely went wrong; neither was tested apart. A climb ends at 168 cells along the Ahmed body, and there its lift still swings by 0.2 or more
from one grid to the next, falling as cells shrink. The estimate follows that fall well past the 0.31 that 280 cells
settle at. And the damping that hid the slant had also been holding up the drag of the wings, whose layers are thin and
get no more than a cell or two.

So the limiter looks like the right place to work on the slant, but the cells the app can afford seem too coarse to gain from it.
