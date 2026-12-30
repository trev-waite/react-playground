# The car this models

The **McLaren MCL40 as raced at the end of the 2026 Formula 1 season**: Baku bodywork, São Paulo front and rear wings. Never the launch car. Read this before you change a part, and match that part to its package below.

Photos from before Baku show older bodywork. **Check a photo's race before you copy it.** Any photo from Baku (24–26 September) onwards shows the right bodywork, and any from São Paulo (6–8 November) onwards the right wings.

## Which package each part comes from

| Part | File | Package | What to match |
| --- | --- | --- | --- |
| Front wing and nose pylons | `wings.ts`, `flapMesh.ts`, `frontMesh.ts`, `frontEndplate.ts` | **São Paulo**, November | Pylons land on the long second element, not the mainplane. The short mainplane runs into the footplate. Only the top flap moves. |
| Bargeboard | `sidepodMesh.ts` | **Silverstone**, July | Slats on one board, with a brace falling outboard from the chassis. |
| Floor's leading edge and inlet | `floor.ts`, `floorMesh.ts` | **Silverstone**, July | A closed roof, and four vanes under one slat between two splitters. |
| Sidepods and their inlet | `bodywork.ts`, `sidepodMesh.ts` | **Baku**, September | The shelf runs flat to the chassis with no raised lip. The outer lip stands upright, well behind it. |
| Airbox | `coverMesh.ts`, `bodywork.ts` (`spine`) | **Baku** | A round-topped arch, taller and narrower than the ellipse before it. Bare carbon lip, two leaning vanes, two struts, and a C-shaped opening beneath. |
| Engine cover and its louvres | `coverMesh.ts`, `bodywork.ts` (`engineCover`) | **Baku** | One skin from the airbox to the shoulders. Four louvres in a carbon panel; the count changes with the circuit. The panel's back edge stands clear of the cover as a wide mouth that faces backwards, with a screen inside. Behind it the cover is a narrow spine that flares low into the tail. The tail splits into two round exits beside the tailpipe, their rims thin and sharp. Outside each one runs an orange band, a black slot, then the raised orange edge of the flank. |
| Engine cover fin | `coverMesh.ts` (`finTop`) | **Baku** | A smooth top edge. The older fin had steps along it. One small step low on the rear edge. |
| Floor ahead of the rear tyre | `cornerMesh.ts`, `floor.ts` | **Baku** | Slats fall aft from a high rolled lip, each hooked forward into a flank on the floor's edge. |
| Diffuser | `floor.ts`, `floorMesh.ts` | **Baku** | Its middle is open, because the keel ends well ahead of the exit. A dark lip curls up along its trailing edge and round both corners. |
| Paint | `shaders.ts` | **Baku** | Teal airbox, orange sides, a satin black panel with an S-shaped front edge, and an orange tail. No sponsors. |
| Halo | `frontMesh.ts`, `bodywork.ts` (`haloRail`) | All season | A standard part in McLaren's fairing: one smooth curve over a slim forked pillar. A thin blade stands over the front of the hoop on slim posts, with daylight between the two, and ends in two free tips. Its front edge is the highest line of the halo. |
| Headrest | `seatMesh.ts` | All season | The blunt arms sit inside the rim, following its rise under the halo. The back curves up to the foot of the airbox. |
| Camera, mast and aerials | `coverMesh.ts` | All season | A wing-section bar on a deep, thin mast. Standard parts. |
| Rear wing | `wings.ts`, `flapMesh.ts`, `bodyMesh.ts` | **São Paulo**, November | The mainplane is long and sags in the middle, but the trailing edge is dead straight, so the top flap is deepest at the centre. Against the older wing, the mainplane is longer, the top flap shorter, and two tabs stand on its trailing edge. Orange on top, bare carbon beneath. White rings are the FIA's targets for measuring how far it bends. |
| Rear wing actuator | `flapMesh.ts` (`leverTop`), `bodyMesh.ts` (`pod`), `wings.ts` (`rearTurn`) | McLaren's "H-Wing", raced from **Monza**, September, and carried by the São Paulo wing | On the straights the two flaps turn right over, front edge down and back, trailing edge up and forwards, until they lie upside down as a shallow arch. They never just tilt. Red Bull's turns the same way; Ferrari's goes the other way, driven from an endplate, so do not copy its motion. A ram from the back of a tall domed pod swings a flat metal lever with a forked tip, and a long flat link from its top pushes on a bracket on the middle flap's front edge. The link stays over the same face of the flaps throughout, so it never crosses them. Older wings have a T-headed pod with a short link: do not copy those. The flaps' last few centimetres are fixed to the endplates and carry the bolts. Three pairs of black hooks stand on the mainplane and reach over the middle flap's front edge. |
| Rear wing endplates | `wings.ts` (`rearEndplate`), `bodyMesh.ts` (`folds`) | **Zandvoort**, August, still on the car in São Paulo | Three moulded creases sweep down and forwards across the orange outer face. A bare carbon leading edge, carbon inside, and a black foot with a swallow-tail. The light strips stay dark on a dry track. |
| Seat, belts, power unit, gearbox, coolers | `seatMesh.ts`, `cellMesh.ts`, `*Mesh.ts` | **Predicted** | No clear photos were found. They follow the rules' sizes and common practice. |
| Turbocharger and exhaust | `turboMesh.ts` | **Predicted** | No photo of the 2026 Mercedes engine's layout was found, so the routes are a guess the rules allow. Compressor and turbine sit side by side on one shaft behind the engine (C5.3), 100 to 110 mm and 90 to 100 mm across and no more than 175 mm apart, so the split turbo of older Mercedes engines is gone. Each bank's three primaries join in one collector, whose pipe carries that bank's wastegate to the turbine (C15.8.7). Wastegate gas joins the tailpipe behind the turbine wheel (C5.1.14), and everything leaves by that one pipe (C5.8.2). That pipe is one skin from the turbine to its clamp, and each wastegate pipe flares into it as a weld would, with no step or open end. |
| Most of the underside | `floorMesh.ts` | **Predicted** | Teams do not publish it. |
| Rear suspension | `suspension.ts`, `suspensionMesh.ts`, `bodyMesh.ts` | **Baku** | The upper arm climbs to the top of the upright. Carbon shrouds hide the driveshafts. |
| Rear brake ducts and fins | `wheelMesh.ts` | **Zandvoort**, August, checked against Baku | A plate beside the diffuser turns down along the tyre, with two short fins under it. A steep vane and a stack of three fins stand above. |
| Tailpipe, wing pylons, stays, rods and rear light | `bodyMesh.ts`, `wings.ts` | **Baku** | The pylons close in to stand either side of the tailpipe. A thin steel rod runs down to the diffuser on each side. The tailpipe is tinted by heat, and the light's housing is black round an orange lens. |

## Identifying parts

The part labels follow the geometry above. Both upper wishbones and the rear lower wishbones have two legs meeting at one upright joint. The front lower links meet at different heights, so each has its own label. The front track rod runs from the steering rack to the upright. The rear toe link runs behind the axle. The cutaway labels describe the predicted internal layout, including the steering gear, engine, turbocharger and transmission.

Left out on purpose:

- São Paulo's beam wing and floor furniture. No usable photo was found.
- The November floor that only Norris's car ran. No usable photo was found.
- Side camera pods on the airbox, sensor rakes and flow paint. They are test kit, seen in practice only.

## What McLaren declared, by race

| Race | Declared |
| --- | --- |
| Miami, May | First large package |
| Hungary, July | Second large package, a "valuable package" the team credited for its first win |
| Zandvoort, August | Rear wing and rear brake ducts, completing Hungary's |
| **Baku, September** | Sidepod inlet, engine cover and coke line, floor edge, diffuser, rear suspension fairings, louvres |
| **São Paulo, November** | Front wing (the 2027 concept), rear wing, beam wing, floor furniture |

## Measurements

Metres. The rear axle is x = 0 and the car points towards −x. Heights are from the reference plane. Read from photos and Piola's side drawing, so trust them to a centimetre or two.

- Wheelbase 3.25, scaled from the tyres. The rules allow 3.4.
- Airbox mouth at x −1.50, crown .965, about .18 high and .24 wide. The rules end the airbox at .970.
- Opening under it: .74 to .80 high, back to x −1.318. Its floor rises towards the back, so daylight ends at about −1.35.
- Engine cover's ridge (x: height): −.945: .934, −.79: .877, −.695: .832, −.62: .79, −.53: .744, −.454: .707, −.358: .666. `F1Aero.test.ts` holds the cover to these.
- Behind the louvre panel the cover is .11 wide either side at (−.485, .634), .15 at (−.565, .575) and .20 at (−.61, .533).
- Louvres open at x −1.39, −1.31, −1.22 and −1.13. The panel ends at −.79 to −.81, about .31 out.
- Fin's top edge: −.98: .953 to −.15: .834.
- Cooling exits: centres .143 either side and .425 high, radius .072. The tail ends at x −.08.
- Rear wing: trailing edge .874 high right across. The lowest line of the mainplane is .73 at the centre and .785 at the tips, and the slot under the top flap .795 and .835.
- Rear wing pod .96 high, from x .184 to .33, about .045 wide, narrowing towards its foot.
- Actuator, side on: lever's foot (.32, .759), its top (.337, .955), link's lower end (.416, .808).
- Halo blade: about .012 clear of the hoop, 56 mm deep at the front, its tips near x −2.05.
- Tailpipe .435 high, .05 in radius. Rear light centre .30 high.
- Diffuser lip .24 high, its corners at .36 either side.
- Camera bar at 1.05, aerials to 1.10.
- Headrest from x −1.885 to −1.48. Its arms rise from .683 to .713, about .03 above the rim, with a narrow seam against the tub. The back reaches .754. Estimates from the Baku cockpit photo and the Abu Dhabi side view.

What the rear wing's motion rests on:

- Known: two settings only, one actuator, under .4 s and an axis behind the middle of the flaps (FIA C3.11.6), a turn reported as "180°" or "just under", and a link on the front edge that drives the flaps rearward, as on Red Bull's wing ([RacingNews365](https://racingnews365.com/mclaren-learns-vital-lessons-from-red-bull-with-new-h-wing)). GPblog says Red Bull's "pushes the leading edge of the second flap rearwards while pulling the trailing edge of the final flap forwards".
- Estimated: the bolt at (.528, .865) and a turn of 165°, which leaves the flaps as nearly level as drawings of the open Red Bull and Ferrari show. No clear photo of McLaren's own wing open was found.
- Checked: with those sizes the lever and link keep at least 25 mm clear of the flaps all the way round. The lever's tip passes through the gap between the two tabs on the trailing edge.
- The rear slider shows percentage of travel between the two settings. Intermediate loads, pressure and wake blend the two solutions while the airflow paths follow the turning blades. These are estimates during the transition.
- The load on an open wing leaves out the extra drag of blades running back to front, so its saving is on the high side.

The creases in the endplates shape the air beside them: `scripts/aero/endplateAir.ts` solves a thin layer along the painted face, so changing `creases`, `rearEndplate` or the rear wing's sections needs `bun run --cwd apps/web aero:bake body`. They change the pressure and the paths there, not the car's downforce. McLaren has not said what they are for.

The vortices off the halo blade, camera, shoulder blades, louvres, cooling exits and rear brake duct fins (`vortexSources.ts`) have estimated strengths, from the angle at which the solved flow meets each part. The louvres' and exits' pairs assume that air leaves there; the solve seals them. McLaren has published none of this.

After changing the outside shape, run `bun run --cwd apps/web aero:bake`.

## Driving at Silverstone

The centreline in `silverstone.ts` follows the [FIA circuit map](https://www.fia.com/sites/default/files/decision-document/2023%20Silverstone%20Event%20-%20Circuit%20Map%20Silverstone%202023.pdf), scaled to [5.891 km](https://www.formula1.com/en/information/great-britain-silverstone-circuit.2DtFVI1FjkYgLVdGhbAIv0). The circuit is flat. Corner speeds, racing line, track width and scenery are estimates. Steering assist keeps the car within the runoff.

The [Mercedes power unit specifications](https://www.mercedesamgf1.com/f1-w17-2026-technical-specifications) give the engine layout. `engineSound.ts` synthesizes the four-stroke V6 from simulated rpm. Exhaust harmonics, turbo pitch, shifts and road noise are approximations. No onboard recording is bundled.

## Best photos

Local copies of the best ones, with an index, are in `~/Projects/mcl40-photos` if this machine has it. Look there first.

- Whole side: [PlanetF1's Baku upgrades page](https://www.planetf1.com/f1-data/mclaren-mcl40-azerbaijan-grand-prix-2026-upgrades), 3000 pixels wide.
- Airbox, fin, louvres and sidepod inlet, old beside new: [The Race on the Baku package](https://www.the-race.com/formula-1/mclaren-brutal-f1-body-package-change-azerbaijan-gp/).
- Rear wing: @carpentiers_f1's comparisons from São Paulo, old beside new, saved in the folder above.
- Rear wing actuator: [Autosport on the H-Wing](https://www.autosport.com/f1/news/mclaren-to-deliver-rotating-rear-wing-at-italian-gp-but-calls-it-h-wing/10851401/) and [Gary Anderson at Monza](https://www.the-race.com/formula-1/gary-anderson-on-f1-2026s-low-drag-monza-special-aero-tweaks/). [GPblog](https://www.gpblog.com/en/tech/how-red-bulls-rear-wing-failure-caused-max-verstappens-high-speed-crashes) draws Red Bull's open.
- Rear wing endplates: [The Race on Zandvoort](https://www.the-race.com/formula-1/crinkled-mclaren-rear-wing-among-dutch-gp-f1-upgrades/).
- Front wing: [The Race](https://www.the-race.com/formula-1/mclaren-2027-f1-front-wing-breaks-cover-in-brazil/) and [PlanetF1](https://www.planetf1.com/features/mclarens-first-glimpse-f1-2027-deep-dive-new-front-wing) from São Paulo.
- Tail, rear suspension, brakes and diffuser: [McLaren's shot from straight behind in the Baku race](https://images.ctfassets.net/gy95mqeyjg28/2JT9z2XQMRFFmsQUXhK2hB/ec585842dfd9de36f3f6cda4502c7ea8/Image_-_Formula_1_-_2026_-_Azerbaijan_GP_-_Report_-_2.jpg), 3000 pixels wide.
- Rear brake ducts and cooling exits before Baku: [The Race on Hungary's package](https://www.the-race.com/formula-1/mclaren-race-winning-f1-upgrade-explained/).
- Cockpit, halo and headrest: McLaren's own 2026 galleries for Baku and Abu Dhabi.
- Declared parts: [Baku](https://www.gpblog.com/en/breaking-news/red-bull-racing-and-mclaren-roll-out-new-update-package-for-baku) and [São Paulo](https://www.crash.net/f1/news/1109390/1/mclaren-reveals-major-upgrade-package-brazil-gp), from the FIA's documents.

The engine's rules: [2026 Technical Regulations, Section C, issue 17](https://api.fia.com/system/files/documents/fia_2026_f1_regulations_-_section_c_technical_-_iss_17_-_2026-04-28.pdf).

Look at photos while you work, but never commit them.
