# Air Lab notes

What to know before changing the solver: what is still off, what was tried, and how to judge the next idea. `AirLab.md` has the method and `BENCHMARK.md` the numbers.

## What is still off

**Air on a slanted tail.** On the Ahmed body air comes back to a 25° slant and leaves a 35° one. The 200-cell readings of 0.056 and 0.059 came from a test with the limiter eased over the road (see `61867f31:apps/web/scripts/aero/SLANT.md`). Four current climbs do give different slant drags, about 0.089 and 0.046. The first is still well below 0.140. Different loads alone do not establish reattachment.

**A still floor's slow layer.** `bun run air:bench floor` reads the momentum a bare floor has taken a metre along, over a turbulent plate's. One is right.

| Cells | Old | New | New, limiter eased by the floor |
|---|---:|---:|---:|
| 14 mm | 1.37 | 3.13 | 1.1 |
| 7 mm | 1.04 | 1.96 | 0.9 |

The flux limiter causes it. Beside a wall the reading of shear from the speeds around is always a little low, and what the limiter then holds back acts as extra viscosity. Letting the push reach twice that reading mends the floor, and any bound from 1.2 to 10 does as well. It is not in the app: over climbs the miss in lift went from 6.0% to 13.8%, as the lost floor lift no longer hides what the slant is missing.

**So lift on the 25° body is right by luck.** Four climbs average 0.348 against 0.345, but on 280 cells the solver settles near 0.19. Drag is helped by errors that cancel too:

| Drag by part, 25° | Nose | Slant | Base |
|---|---:|---:|---:|
| Measured by Ahmed, as [tabulated here](https://doc.comsol.com/5.6/doc/com.comsol.help.models.cfd.ahmed_body/models.cfd.ahmed_body.pdf) | 0.020 | 0.140 | 0.070 |
| Ten positions at 145 cells, with their friction | 0.112 | 0.095 | 0.071 |

With no road the nose reads 0.021, so it is the floor that spoils it.

**Thin wings** read up to 22% low in drag. **Slots a few cells wide** can speed the air without end: once in eight positions under the race car's front wing at 300 cells along, never in twelve from 360. The cause is not known.

## Combining grids

The 8° wing from position 17 gave drag of 0.0416 on the last grid but only 0.0273 after extrapolation. Coarse readings can pull the estimate well below the finest ones. The climb now compares two models of how scatter falls with cell width, linear and quadratic, starting with 2 to 1 odds on linear. It keeps the original linear drift. The error bar uses the effective count of grids from their relative precision, (sum of precisions)² / sum of squared precisions, in the small-sample correction. This is an estimate. Grids still inherit air from each other.

[Probabilistic Richardson extrapolation](https://academic.oup.com/jrsssb/article/87/2/457/7933067) motivates allowing uncertainty in grid convergence. The scatter models and odds here are our own choices. This changes only the final arithmetic. The floor and slot problems remain.

## Next

1. Bring air back to the slant at 25° and not at 35°. The best lead is the limiter in open air, where it smothers the layer that leaves the roof's edge. Eased there and over the road, 280 cells gave a slant drag of 0.113 at 25° and 0.079 at 35°, with lift 0.31. It failed over climbs, which end on 168 cells: the miss in drag went from 7.2% to 11.1% and in lift from 6.0% to 23.4%. Finer cells round the slant alone have not been tried.
2. Then ease the limiter by the floor, and climb every shape again.

## How to judge a change

- **Set the rule first.** Write down what would make you drop it, then climb every tuning shape from places 0, 40, 80 and 17. A change that wins on single fine grids can lose over climbs.
- **Never trust one grid position.** Where a surface cuts the cells sways a load as much as cell size does.
- **Split loads by part** before believing a total. Judge the slant by its own drag on both bodies, never by lift.
- **Compare like with like:** the same shapes in both means, and the old solver on grids picked by how long they take.
- **Keep the held-out shapes for last.** They are marked in `bench/cases.ts`.
- **Try the card too.** The race car, a dropped-in STL and a quick change of speed each hid a bug the benchmark passed.

## Tried and dropped

| Idea | What happened |
|---|---|
| No limiter, or a fixed blend of the two shear readings | bluff wakes blow up, or wings lose a fifth of their lift |
| The limiter eased beside every wall | cube 22% low, disc 11% high |
| The limiter eased four times over in open air | air clings to the 35° slant from one position of two |
| Less of the wall law's answer to a pressure gradient | air comes back to both slants or neither. One setting matched lift at 25° to 2% by gluing it to the 35° one |
| Eddy viscosity capped away from walls, or Vreman's measure in place of spin | no change |
| Third-order terms in the collision | no cure for bluff wakes, 23% slower |
| Smoothed wall pressure written back into the lattice | makes and loses mass, which acts like a flap on a thin trailing edge |
| Wing drag from link momentum, or with other readings of the wall's bend | drag many times too high, or doubled |
| Smaller slices | a tenth less memory for 15% more time |
| One repeat at the finest size, not three | drag of both Ahmed bodies got worse, one by 28% |
| Every grid in the same position, or each from still air | the miss in drag goes from 7% to 16% or 18% |
| A load's sway with grid position as a sign of how touchy the real shape is | no peak near the 30° slant, where the real flow lets go |
| Scatter proportional to cell width to the power 1.5 | cube drag miss rose from 5.45% to 7.55%, past the two-point limit |
| Linear and quadratic drift together | mean lift miss rose from 5.79% to 8.00% |
| Equal odds on linear and quadratic scatter | missed the known linear trend by 0.0517 against a 0.05 limit |
| Include constant scatter too | lift miss rose to 6.13% |
| Count every grid equally for the error correction after changing weights | only 45 of 48 covered on the second set of climbs |
