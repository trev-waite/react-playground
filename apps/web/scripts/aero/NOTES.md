# Air Lab notes

What to know before changing the solver: what is still off, what was tried, and how to judge the next idea. `AirLab.md` has the method and `BENCHMARK.md` the numbers.

## Resume here

**Keep this branch for experiments.** At `608380be` the floor was closer, but the ten-shape drag miss was 7.39% against 6.46% on main when comparing the Ahmed bodies at 40 m/s without supports. Fitting the bodies separately also favoured main. See [Branch against main](BENCHMARK.md#branch-against-main) for why the original score looks better.

Start each round with a fresh main comparison using [the same benchmark](BENCHMARK.md#compare-with-main). Keep the last useful checkpoint as a second control so a load improvement cannot quietly undo the floor fix. Write the proposed mechanism, what it should change in the air and the rejection rule before running. Keep one change at a time. Record the commits, machine and measurements here or in `BENCHMARK.md` so the next round can start without old chat or local files.

## What is still off

**The floor improved, the slant is still wrong.** The fixed road used to report roughly the right friction while slowing the air far too much. The limiter contributes, but easing it is unnecessary. The velocity boundary could also take momentum. On a complete stationary floor face the solver now reflects the straight link and sets the difference of each diagonal pair so that only the wall law's shear leaves in that direction. The fixed section's length starts a model length before the nose. Moving belts, corners, slots without an open probe and laminar walls keep their old treatment.

On 14 and 7 mm cells the momentum deficit a metre along a bare floor was 3.13 and 1.96 times a plate estimate. It is now 1.07 and 1.06. The denominator is a turbulent plate correlation, not a measurement.

**The floor change failed the earlier joint floor and slant rule.** At 25° the measured lift coefficient is 0.345. Four climbs give 0.340, but on long 280-cell runs the mean is 0.184. Near the lower slant the flow nearly stops. At 35° measured lift is 0.004 and the climbs moved further away, from 0.046 at the preceding checkpoint to 0.116. Against main, mean absolute lift error on both slopes rose from .056 to .069. The 25° base drag improved, but the slant itself lost more suction. See `BENCHMARK.md` for the matched-speed comparison and the raw DrivAer drag regression.

**Thin wings** read up to 22% low in drag. **Slots a few cells wide** can speed the air without end: once in eight positions under the race car's front wing at 300 cells along, never in twelve from 360. The cause is not known. A repeat at 300 cells found large differences in downforce but no runaway in the positions checked. See `BENCHMARK.md`.

## Combining grids

The 8° wing from position 17 gave drag of 0.0416 on the last grid but only 0.0273 after extrapolation. Coarse readings can pull the estimate well below the finest ones. The climb now compares two models of how scatter falls with cell width, linear and quadratic, starting with 2 to 1 odds on linear. It keeps the original linear drift. The error bar uses the effective count of grids from their relative precision, (sum of precisions)² / sum of squared precisions, in the small-sample correction. This is an estimate. Grids still inherit air from each other.

[Probabilistic Richardson extrapolation](https://academic.oup.com/jrsssb/article/87/2/457/7933067) motivates allowing uncertainty in grid convergence. The scatter models and odds here are our own choices. This changes only the final arithmetic.

## Next

**Separate the time step from the grid.** On the same 168-cell grids the lower 25° flow slowed markedly with a smaller time step. Check whether the limiter removes more momentum per metre travelled when there are more steps. Measure the stress it discards over the roof edge separately from the wake, at fixed grids and equal travel. Keep checking the seven measured roof and slope speeds separately. A better wake average alone can hide a worse slope.

The wall law's filtered pressure gradient starts from zero on every grid. At 168 cells, clearing just that history restored 98% of the gap in lower slant speed between a normal climb and continuing the first fine grid. Carrying it between equal-sized grids also slowed the flow on all four 25° climbs. See the controlled comparison in `BENCHMARK.md`. The target is to keep the 25° flow attached even after the wall layer has settled, with 35° still separated. DrivAer has now been seen. Choose another geometry before the next independent test.

## How to judge a change

- **Set the rule first.** Write down what would make you drop it, then climb every tuning shape from places 0, 40, 80 and 17. A change that wins on single fine grids can lose over climbs.
- **Never trust one grid position.** Where a surface cuts the cells sways a load as much as cell size does.
- **Split loads by part** before believing a total. Check raw loads as well as extrapolation. A joint fix must bring 25° slant pressure drag closer to .140 (measured at a higher Reynolds number), widen the drag gap, preserve opposite lower flow directions on all starts and keep the bare floor close. Check the 40 m/s body loads without supports at both angles and report both lift errors in coefficient units.
- **Before proposing a merge**, beat fresh main on both bodies together for drag and lift error with both ways of removing the supports. Keep the floor ratio within .90–1.10 at both sizes. Confirm lower ten-shape drag miss without trading away lift, error coverage or stability. Check the time, grids reached and peak solver buffers against main. Keep the same budget, references and tolerances. A passing site build cannot establish accuracy.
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
| Ease shear only where adjacent velocity changes agree | floor 0.99 and 0.83, but 25° lift missed by 45% |
| Ease shear only where velocities change mostly across the stream | 25° lift missed by 91% |
| Start with twice as many cells across a fixed-floor model | only two refinements in the climb test |
| Shorten the probe when it reaches the other wall’s layer | 25° lift missed by 81% |
| Ease off-diagonal stresses in the detached region and over the floor | lift miss averaged 39% |
| Keep the disturbance between grids away from walls | 25° lift missed by 79% |
| Add the sideways pressure gradient to the wall law | level wing drag missed by 39% |
| Allow reverse friction up to half the probe speed in the wall law | finest 25° lift 0.342, climb miss 95% |
| Align the roof to a cell face | finest slant drags within 0.002 of each other |
| Ease damping of rolls along the wake, then only those in fast air | both narrowed the gap between slant drags |
| Quadratic outward wall velocity, then blended by local speed, then with a closer probe for steep outflow | finest slant drag gap below 0.005 in all three |
| Trade broad wake refinement for a strip over receding slopes | 48 instead of 56 MiB at 25°, still 168 cells, lift missed by 49% |
| Curve the outward profile only below friction speed | floor 1.06 and 0.85, finest 25° slant drag down to 0.107 |
| Curve it only where wall speed reaches the equilibrium profile | finest lift 0.364 but 25° slant drag down to 0.102 |
| Curve it where tangential speed exceeds outward speed and allow reversal | 35° flowed forward at the bottom from one start, finest slant drags 0.114 and 0.113 |
| Mirror all the floor links locally, then stream the diagonals along the road, then use both sides of a gap | an experimental sideways link pointed the wrong way. These runs cannot establish whether full reflection works |
| Ease the limiter as well, first near the road and then in the wake | same link error. The wake variant also gave forward flow down the 35° tail from one start |
| Start one or two sizes finer, change the settling time, or limit the wall cell's own stress | inconclusive on the faulty reflection. The two-size jump also failed the climb test |
| Reflect only when the full probe fits, change the normal velocity, or defer friction until after streaming | discarded with the mispaired diagonals. The retained correction derives both pairs from their directions |
| Ignore loads when most of the gap spans less than three cells, keeping the airflow | with the corrected diagonals, 25° lift missed by 10.27% against 7.28% using all readings on the same climbs |
| Filter the pressure gradient plus local convective acceleration in the wall model, following the balance in [Hickel et al.](https://web.stanford.edu/group/ctr/Summer/SP12/02.06_hickel.pdf) | 25° nose Cd fell to .002 and drag missed by 16.7%. All four 35° starts flowed downhill. Bare floor deficit rose to 1.24 and 1.25 |
| Integrate the residual pressure gradient over the sublayer in Hickel et al. equation 4.1 | bare floor 1.04 and 1.05, but lower 35° flow went downhill at 41% of inlet speed and 25° speed miss rose to 4.85 m/s |
| Differentiate the interpolated pressure at the open probe | floor 1.07 and 1.02, but 25° drag missed by 12.2%, base Cd fell to .048 and the 35° flow went downhill from one start |
| Carry the wall pressure response downstream using three rotating history slots instead of three components | 35° still separated, but lower 25° speed fell to 12% of inlet, lift missed by 29% and the twelve-station speed miss rose from 3.90 to 7.95 m/s |
| Add the pressure scale from [Duprat’s mixing model](https://libwmles.readthedocs.io/en/latest/api/class_a00259.html) to the wall value of the turbulence variable | floor 1.05 on both grids. The 25° speed miss barely changed, 3.90 to 3.91 m/s. Slant drags moved together to .105 and .090 |
| Average the wall speed deficit for one probe crossing before applying the pressure correction | finest slant Cd improved to .112 at 25° and .089 at 35°, but 25° lift missed by 13%, mean speed miss rose to 4.03 m/s and one 35° start lost reverse flow |
| Return the mass imbalance at stationary wall cells through the rest population | 25° nose Cd nearly doubled to .089, the slant fell to .069, and lift missed by 22% |
| Integrate the log-layer velocity change with shear increasing linearly through an adverse pressure gradient | 25° slant Cd .110 but lift missed by 10.7%, one 35° start flowed downhill |
| Apply the floor's momentum correction to complete flat underside faces too | exit speed rose from 30.4 to 33.6 m/s against 42.8 measured, but 25° lift miss rose from 7.2% to 28.1% and slant Cd fell to .102 |
| Fit a linear pressure field by [least squares](https://arxiv.org/abs/2111.02182) over the visible D3Q19 neighbours at each wall cell | floor 1.04 and 1.06, but 25° lift missed by 16.5%, speed miss rose to 4.07 m/s and one 35° start lost reverse flow. Slant Cd was .108 and .104 |
| Reflect each outgoing floor diagonal locally and split shear between the two returning tangents, preserving each pair’s mass | floor .922 and .886 against 1.043 and 1.058 on the retained solver. Projected 25° slant Cd .0985 against .0990, 25° lift error .029 against .025. All 35° starts kept reverse flow |
| Carry the filtered pressure gradient to the nearest similarly oriented wall cell of the same part when only grid position changes | across four starts, 25° speed at (−12, 278) mm fell from 23.07 to 13.95 m/s against 23.30 measured. Projected slant Cd fell from .0990 to .0836. Lift error rose from .025 to .054 at 25° and fell from .112 to .101 at 35°. Two 35° climbs fit one fewer grid |
| Replace the local slowdown feedback with three-point integration of the squared equilibrium speed across the layer, inspired by [Agrawal et al., Eq. 12](https://arxiv.org/pdf/2407.11390#page=6) | 25° pressure Cd rose from .0990 to .1041, but 35° reached .1308 with forward flow on all four starts. Lift error without supports grew from .025 to .034 at 25° and from .111 to .281 at 35°. This rules out only this profile formula |
| Correct the wall momentum but apply the same shear per unit of projected link area | In a linear shear calculation the mean balance was exact. On individual 25° cells the difference ranged from −.35 to +.41 times the shear on a unit face. Dropped before GPU testing |
| Restore the missing tangential pressure acceleration at stationary body walls only | Mean body Cd error fell from .0308 to .0237 over four starts per slope. Lift errors without stilts rose from .025 to .037 at 25° and from .111 to .131 at 35°. Lower 25° speed fell from .465 to .180 of inlet and the slant pressure Cd gap narrowed from .0110 to .0064. Bare floor 1.07 and 1.06 |
| Restore the pressure response on the road and body, and distribute tangential stress across the cut links to balance linear shear at each wall height | Floor 1.055 and 1.034. At 25° estimated slant pressure Cd improved to .1205, but it reached .1565 at 35° and one start lost reverse flow. Body lift errors rose to .177 and .430. The experiment changed several terms together |
| Restore just the missing sixth of the tangential pressure response on complete stationary road faces | Floor 1.056 and 1.032. The slant pressure Cd gap narrowed to .0105. Body lift errors rose slightly from .0246 to .0259 at 25° and .1111 to .1127 at 35° |
| Replace pressure history with a two-height fit of a wall profile plus a quadratic departure, inspired by [Hansen et al.](https://arxiv.org/abs/2301.06803) | Floor 1.105 and 1.090. At 35° all four starts flowed downhill and mean absolute body lift error reached .445. The fit fell back to equilibrium on 41% of sliding slant cells there |
| Set slip from a virtual point one cell above the body and reflect the incoming air by interpolation, adapting [Ponsin and Lozano](https://arxiv.org/abs/2601.18443) | Floor 1.072 and 1.053. All four 35° starts flowed downhill. Estimated slant pressure Cd was .100 at 25° and .144 at 35°, with body lift errors of .077 and .453 |
| Choose the wall plane from the nearest intersection along a lattice link instead of the nearest extended plane | Cleared the centre strip’s apparent crevices at the rear edge. Floor 1.046 and 1.057. Body lift errors .043 and .102, drag error .0381 against .0125 on main. The 25° slant pressure Cd fell to .0938 |
| Include momentum carried away from the wall using linear outward speed and a log profile along the wall | Floor 1.029 and 1.033. Lower flow directions held on all starts, but 25° speed near the base fell from .465 to .175 of inlet. Body lift errors rose to .039 and .175, slant pressure Cd fell to .0891 and .0840 |
| Project the population stress onto the velocity-gradient stress and cap at the latter | Mean body drag and lift errors .0283 and .0725 against .0125 and .0561 on main. One 35° start flowed downhill |
| Blend the component and tensor limits by agreement of the two stresses | Drag and lift errors .0346 and .0725. The seven roof and slope speeds missed by 2.57 m/s against 2.45 on the branch |
| Widen the finest box around the body from .12 to .20 of its smaller frontal dimension | Peak buffers rose from 59.5 to 72.9 MB. Still 168 cells, ten grids instead of twelve. Drag error .0278 and lift error .0735. Fitted separately on ten grids it beat the first ten branch grids (.0257/.0741 against .0310/.0769), but lost to main |
| Extend the finest wake box from .6 to one smaller frontal dimension | Drag and lift errors .0325 and .0780. Estimated slant pressure Cd .0978 and .0879. Fitted on eleven grids it barely changed the branch errors (.0309/.0789 against .0296/.0784) |
| Lower the minimum lattice speed to .06, giving .0673 instead of .08 at 40 m/s | About 19% more steps for the same travel. Seven-station speed error rose from 2.45 to 4.81 m/s, drag and lift errors to .0335 and .1062. Both numerical damping and Mach number change |
| Reduce the DDES shielding where rotation and strain agree beyond the first cells | Barely moved the loads (.0313 and .0690). The sensor also sees attached flow, so this does not isolate the detached layer |
| Allow one more unit of settling time per later grid, then separately raise the minimum lattice speed to .10 | Inconclusive. Other browser runs repeatedly interrupted the GPU comparisons. Only three of eight larger-step climbs finished in separate clean sessions. Retry the larger step first, then test the wider box at that step if it helps |
