import { axleLoads, heaveStiffness, settle } from "./aeroPlatform";
import { diffuserLayer } from "./boundaryLayer";
import { measured } from "./bodyShapeData";
import { airDensity, basePressure, baseline, type Setup, throatX } from "./car";
import { channelRise, floorHalf, floorPlan, floorStrips, keelHalf, plankContact } from "./floor";
import { diveSection, diveSpan, diveTip, tipWidth } from "./frontEndplate";
import { clamp, mix, pi, smooth, type V } from "./maths";
import { frontRelief, rearRelief } from "./spanLoading";
import { deflection, frontTyre, hubHeight, rearTyre, tyreArea } from "./tyres";
import { type FlowRegime, rearWing, referenceDisplacement, wing } from "./wingPanels";
import { chord, flapRoot, flapTip, foreArea, frontChord, frontHalf, frontSections, meanSweep, sections, span, tipLines } from "./wings";

// Kutta–Joukowski: each panel carries load in proportion to its circulation.
function centroid(panels: { x: number; y: number; strength: number }[]) {
  let sum = 0,
    x = 0,
    y = 0;
  for (const p of panels) {
    sum += p.strength;
    x += p.x * p.strength;
    y += p.y * p.strength;
  }
  return { x: x / sum, y: y / sum };
}

// Vertical velocity a straight vortex from a to b adds at p (Biot–Savart).
function lift(p: V, a: V, b: V, strength: number) {
  const ax = p[0] - a[0],
    ay = p[1] - a[1],
    az = p[2] - a[2];
  const bx = p[0] - b[0],
    by = p[1] - b[1],
    bz = p[2] - b[2];
  const x = b[0] - a[0],
    y = b[1] - a[1],
    z = b[2] - a[2];
  const tx = y * az - z * ay,
    ty = z * ax - x * az,
    tz = x * ay - y * ax;
  const from = 1 / Math.hypot(ax, ay, az),
    to = 1 / Math.hypot(bx, by, bz);
  const reach = x * (ax * from - bx * to) + y * (ay * from - by * to) + z * (az * from - bz * to);
  // The core keeps the velocity finite close to the line.
  const core = 0.02 ** 2 * (x * x + y * y + z * z);
  return (strength * reach * ty) / (4 * pi * (tx * tx + ty * ty + tz * tz + core));
}

// Vertical velocity the front wing's horseshoe of vortices puts at a point
// behind it, with its mirror image under the road.
function trailing([x, y, z]: V, circulation: number, gap: number) {
  let w = 0;
  for (const [level, sign] of [
    [y, 1],
    [-y - 2 * gap, -1],
  ] as const) {
    const p: V = [x, level, z];
    for (const { share, right, left, rightEnd, leftEnd } of tipLines) {
      const strength = sign * share * circulation;
      w += lift(p, right, rightEnd, strength) + lift(p, left, leftEnd, -strength) + lift(p, left, right, strength);
    }
  }
  return w;
}

/** Points along the rear wing's half span, where it reads the front wing's wake. */
const rearStations = Array.from({ length: 6 }, (_, i): V => [sections[1]!.x, sections[1]!.y, (span / 2) * ((i + 0.5) / 6)]);

// At fixed geometry Re varies with U. The turbulent flat-plate estimates for
// displacement thickness and skin friction both scale as Re^(-1/5).
const layerRatio = (speed: number) => (baseline.speed / speed) ** 0.2;

export function operatingLoads(setup: Setup) {
  const mach = setup.speed / (3.6 * 343);
  return loads(setup, airDensity, {
    speed: setup.speed,
    layerScale: layerRatio(setup.speed),
    beta: Math.sqrt(1 - mach * mach),
  });
}

// Hold the reference coefficients fixed for pure dynamic-pressure comparisons.
export function loads(
  { ride, opening, speed, frontOpening = 0, frontRide = ride }: Setup,
  density = 1.225,
  regime: FlowRegime = { layerScale: 1, beta: 1 },
) {
  const { layerScale } = regime;
  const v = speed / 3.6,
    q = 0.5 * density * v * v,
    gap = ride / 1000,
    wingGap = frontRide / 1000;
  const fore = { groundGap: wingGap, onset: measured.upwash.front, relief: frontRelief(wingGap) };
  const foreWing = wing(frontOpening, frontSections, 2 * frontHalf, regime, fore);
  const locked = frontOpening === 0 ? foreWing : wing(0, frontSections, 2 * frontHalf, regime, fore);
  const lift = mix(locked.cl, foreWing.cl, flapTip - flapRoot);
  const inducedDrag = mix(locked.cl * locked.induced, foreWing.cl * foreWing.induced, flapTip - flapRoot);
  const foreCirculation = (foreWing.cl * frontChord) / 2;
  // The body turns the air down onto the rear wing and the front wing's wake turns it back up.
  const wake = rearStations.reduce((sum, at) => sum + trailing(at, (lift * frontChord) / 2, wingGap), 0) / rearStations.length;
  const rearSolution = rearWing(opening, span, regime, { onset: measured.upwash.rear + wake, relief: rearRelief });
  const { cl, induced, panels, field } = rearSolution;
  // Integrate the fixed diveplanes separately. Mirror each blade across its
  // endplate for the finite-span correction, then sum both physical sides.
  const dive = [0.16, 0.5, 0.84].map(v => {
    const profile = diveSection(v);
    const width = 2 * (diveTip - tipWidth(profile.x + profile.c * 0.5, profile.y));
    const area = (width * profile.c) / 3;
    const x = profile.x + profile.c / 2;
    const onset = trailing([x, profile.y, diveSpan(x, profile.y, v)], foreCirculation, wingGap);
    return { v, profile, area, onset, ...wing(0, [profile], width, regime, { groundGap: wingGap, onset }) };
  });
  const bladeLoad = dive.reduce((sum, s) => sum + s.area * s.cl, 0);
  const bladeDrag = dive.reduce((sum, s) => sum + s.area * (s.cl * s.induced + 0.008 * layerScale), 0);
  const wingLoad = q * span * chord * cl;
  // Quasi-1D moving-ground channel. Bernoulli with entrance and wall losses,
  // limited diffuser recovery and loss of attachment at excessive expansion.
  const { lead, kick, exit } = floorPlan;
  const runup = kick - lead;
  const displacementChange = referenceDisplacement(runup) * (layerScale - 1);
  const effective = gap - displacementChange;
  // The stepped outer floor gives the air more height than the throat does,
  // so wall friction acts over the clearance averaged across the floor.
  const { step } = floorPlan;
  const friction = (0.008 * layerScale * runup) / (2 * (effective + step * (1 - keelHalf(-1.2) / floorHalf(-1.2))));
  // Below the peak a diffuser in ground effect loses force progressively
  // (Senior & Zhang 2001; Ruhrmann & Zhang 2003): about a third
  // remains at skid-block contact rather than a complete stall.
  const efficiency = 0.77 / (1 + (0.009 / effective) ** 3 + (effective / 0.115) ** 2);
  const expansion = (height: number) => 1 - (effective / (effective + height)) ** 2;
  const coreVelocity = (exit: number) => 1 / Math.sqrt(1.06 + friction - efficiency * expansion(exit));
  // Predict attachment with the full roof, then use the released shear
  // layer as the effective expansion for both pressure recovery and flux.
  const predicted = coreVelocity(channelRise(exit));
  const diffuserFlow = diffuserLayer(
    regime.speed ?? baseline.speed,
    (_, rise) => (predicted * effective) / (effective + rise),
  );
  const core = coreVelocity(diffuserFlow.mean(exit));
  const throat = (core * effective) / gap;
  const floorCp = (x: number, rise?: number) => {
    const losses = 0.06 + friction * clamp((x - lead) / runup);
    const recovered = efficiency * expansion(diffuserFlow.mean(Math.min(exit, x), rise));
    // Suction builds behind the leading edge as the edge vortices seal the floor.
    return (smooth((x - lead) / 0.5) * (1 - core ** 2 * (1 + losses - recovered))) / regime.beta;
  };
  // Section mean includes the stagnant region above the separated core.
  const floorSpeed = (x: number) => (throat * gap) / (gap + channelRise(x));
  let floorLoad = 0,
    floorMoment = 0,
    pressureDrag = 0;
  let floorArea = 0;
  for (const { x, dx, width, rise, climb } of floorStrips) {
    const suction = -q * floorCp(x, rise);
    floorArea += width * dx;
    floorLoad += suction * width * dx;
    floorMoment += suction * width * dx * x;
    pressureDrag += suction * 2 * floorPlan.wall * climb;
  }
  // Only the skin-friction portion of profile drag follows the wall law.
  const profileDrag = 0.031 + 2 * 0.004 * (layerScale - 1);
  // The front wing's wake tilts the rear wing's force back. The body's air does not count: what it gives the wing, the
  // wing takes from the body.
  const wingDrag = wingLoad * (induced + wake) + q * span * chord * profileDrag;
  // Projected tyre drag is an estimate, not team data.
  const rearTyreDrag = q * 2 * tyreArea(rearTyre) * 0.56,
    frontTyreDrag = q * 2 * tyreArea(frontTyre) * 0.56;
  const skinFriction = 0.004 * layerScale;
  const floorFriction = q * skinFriction * floorArea * throat ** 2;
  // The rest of the car, by its measured size: friction along its skin, the
  // low pressure behind its steep backs and the suspension's bare frontal
  // area. The strut coefficient lies between a faired leg's and a round one's.
  const body = [
    { ...measured.skin, coefficient: skinFriction },
    { ...measured.base, coefficient: -basePressure },
    { ...measured.struts, coefficient: 0.15 },
  ].map(({ area, height, coefficient }) => ({ force: q * area * coefficient, height: gap + height }));
  const bodyDrag = body.reduce((sum, { force }) => sum + force, 0);
  const drag = wingDrag + pressureDrag + rearTyreDrag + floorFriction + bodyDrag;
  const frontWingDrag = q * (foreArea * (inducedDrag + profileDrag) + bladeDrag);
  const mainFrontLoad = q * foreArea * lift;
  // Load centres: the flap-weighted front sheet plus its mean sweep, each
  // diveplane section, the rear sheet and the integrated floor suction.
  const w = flapTip - flapRoot;
  const frontX =
    (mix(locked.cl * centroid(locked.panels).x, foreWing.cl * centroid(foreWing.panels).x, w) / lift || 0) + meanSweep;
  const rearCentre = centroid(panels);
  // Drag heights: tyres at the hub, the rear wing at its load centre, the
  // diffuser at half its exit height and the body at its measured centres.
  const axles = axleLoads(
    [
      { force: mainFrontLoad, x: frontX },
      ...dive.map(s => ({ force: q * s.area * s.cl, x: s.profile.x + 0.25 * s.profile.c })),
      { force: wingLoad, x: rearCentre.x },
      { force: floorLoad, x: floorLoad ? floorMoment / floorLoad : 0 },
    ],
    [
      { force: wingDrag, height: gap + rearCentre.y },
      { force: frontWingDrag, height: wingGap + frontSections[0]!.y + 0.05 },
      { force: pressureDrag + floorFriction, height: gap + channelRise(exit) / 2 },
      { force: rearTyreDrag, height: hubHeight(rearTyre) },
      { force: frontTyreDrag, height: hubHeight(frontTyre) },
      ...body,
    ],
  );
  return {
    axles,
    frontX,
    displacementChange,
    diffuserFlow,
    profileDrag,
    foreWing,
    locked,
    foreCirculation,
    wake,
    dive,
    mainFrontLoad,
    frontLoad: q * (foreArea * lift + bladeLoad),
    frontDrag: frontWingDrag + frontTyreDrag,
    down: wingLoad + floorLoad,
    drag,
    bodyDrag,
    wingLoad,
    floorLoad,
    wingDrag,
    cl,
    q,
    throat,
    panels,
    induced,
    field,
    rearParts: rearSolution.parts,
    floorCp,
    floorSpeed,
  };
}

type Solution = ReturnType<typeof operatingLoads>;
export const totals = ({ down, frontLoad, drag, frontDrag }: Solution) => ({
  down: down + frontLoad,
  drag: drag + frontDrag,
});

// The front wing reads its clearance at its load centre in the baseline setup.
export const platform = {
  contact: plankContact,
  stiffness: heaveStiffness(deflection),
  throat: throatX,
  wing: operatingLoads(baseline).frontX,
};

export type Platform = ReturnType<typeof settled>;

/** The car at speed, sunk and pitched on its springs until they carry its own downforce. */
export const settled = (setup: Setup) =>
  settle(
    { ...platform, rest: setup.ride },
    (ride, frontRide) => operatingLoads({ ...setup, ride, frontRide }),
    solution => solution.axles,
  );

/** The car standing still, level at its static ride height. */
export function parkedAt(setup: Setup): Platform {
  const { ride } = setup;
  return { ride, wing: ride, skid: ride, front: ride, rear: ride, rake: 0, plank: 0, plankDrag: 0, solution: operatingLoads(setup) };
}

/** The setup with the clearances the floor and the front wing have in that attitude. */
export const heavedBy = (setup: Setup, { ride, wing }: Platform) => ({ ...setup, ride, frontRide: wing });

/** What raising the whole car 1 mm about its loaded attitude does to downforce, in newtons, and to balance, in points. */
export function heaveSensitivity(setup: Setup, attitude: Platform) {
  const { ride, frontRide } = heavedBy(setup, attitude);
  const [low, high] = [-0.5, 0.5].map(dh => operatingLoads({ ...setup, ride: ride + dh, frontRide: frontRide + dh })) as [Solution, Solution];
  return { down: totals(high).down - totals(low).down, balance: 100 * (high.axles.balance - low.axles.balance) };
}

/** Downforce and drag per unit of dynamic pressure, with both wings opened that far. */
export function coefficients(setup: Setup, opening: number) {
  const solution = operatingLoads({ ...setup, opening, frontOpening: opening });
  const { down, drag } = totals(solution);
  return { downforce: down / solution.q, drag: drag / solution.q };
}
