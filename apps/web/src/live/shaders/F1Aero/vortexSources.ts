import { cameraBar, coverWidth, gillEdge, haloAt, louvres, shoulderBlade } from "./bodywork";
import { frontAxle, type Setup } from "./car";
import { boardCirculation, boardLine, fencePoint, floorFences, floorHalf, floorPlan } from "./floor";
import { diveSection, diveTip } from "./frontEndplate";
import { operatingLoads } from "./loads";
import { clamp, mix, table, type V } from "./maths";
import { finStack } from "./suspension";
import { frontTyre, rearTyre, tyreCirculation, wheelCenter } from "./tyres";
import type { VortexSource } from "./vortexFilaments";
import { chord, endplateBeam, flapRoot, foil, frontChord, frontPoint, plateFoot, rearEndplate, tipEdges } from "./wings";

// The vortices the solved loads shed, on the z > 0 half. Helmholtz's theorem
// ties each strength to the change in circulation where it leaves the car.
// The sign follows from the load: air spills round a free edge from the high
// pressure face to the low. Downforce makes every outboard tip positive.
export function vortexSources(setup: Setup, solution = operatingLoads(setup)): VortexSource[] {
  const { foreWing, locked, foreCirculation, dive, cl, floorCp } = solution;
  const ground = setup.ride / 1000;
  const sources: VortexSource[] = [];
  function shed(name: string, circulation: number, start: V, core: number, end: number, more: Partial<VortexSource> = {}) {
    if (Math.abs(circulation) < 0.004) return;
    const [x, y, z] = start;
    const strength = Math.abs(circulation);
    sources.push({
      name,
      spin: circulation > 0 ? 1 : -1,
      start: [x, y + ground, z],
      core,
      end,
      strength: () => strength,
      ...more,
    });
  }
  // A vortex gathers strength along the free edge that feeds it, then leaves.
  // Its core on departure is 6% of the edge length, an estimate.
  function along(name: string, circulation: number, edge: number[][], end: number) {
    const first = edge[0] as V,
      last = edge.at(-1) as V;
    const from = first[0],
      length = last[0] - from;
    const height = table(edge.map(([x, y]) => [x!, y!])),
      side = table(edge.map(([x, , z]) => [x!, z!]));
    shed(name, circulation, first, Math.max(0.01, 0.06 * length), end, {
      strength: x => Math.abs(circulation) * clamp((x - from) / length),
      edge: { length, at: x => [ground + height(x), side(x)] },
    });
  }
  const trace = (at: (u: number) => V) => Array.from({ length: 25 }, (_, i) => at(i / 24));
  const [over, round] = tipEdges.map(({ share, at }) => ({ circulation: share * foreCirculation, path: trace(at) }));
  along("Endplate top", over!.circulation, over!.path, -0.3);
  along("Endplate foot", round!.circulation, round!.path, -0.3);
  // Open flaps leave the fixed centre section carrying more than its neighbours.
  const [rootX, rootY, rootZ] = frontPoint(2, 1, flapRoot, 0, 1);
  shed("Flap root", ((locked.cl - foreWing.cl) * frontChord) / 2, [rootX, rootY, rootZ], 0.02, -0.9);
  // The endplate mirrors the winglet, so its whole load leaves at the free tip.
  const width = dive.reduce((sum, s) => sum + s.area / s.profile.c, 0);
  const winglet = dive.reduce((sum, s) => sum + s.area * s.cl, 0) / width / 2;
  along(
    "Endplate winglet",
    winglet,
    trace(u => {
      const [px, py] = foil(0, u, 0, 0, [diveSection(0.92)]);
      return [px, py, diveTip];
    }),
    -0.3,
  );
  // The board turns the tyre wake inboard, so air spills outboard over its
  // crown and under its foot.
  const crown = boardLine.map(([x, , top, z, cant]) => [x, top, z + cant]);
  const foot = boardLine.map(([x, base, , z]) => [x, base, z]);
  along("Bargeboard", boardCirculation, crown, -0.3);
  along("Bargeboard foot", -boardCirculation, foot, -0.3);
  // Each tyre leaves a counter-rotating pair beside its contact patch and
  // another off its shoulders. Air descends behind the tyre in both.
  for (const [tyre, axle, name, end] of [
    [frontTyre, frontAxle, "Front tyre", -0.3],
    [rearTyre, 0, "Rear tyre", 3.1],
  ] as const)
    for (const [part, back, height, offset, core] of [
      ["", tyre.radius, 0.145, 0.29, 0.051],
      [" shoulder", 0.27, 0.6, 0.36, 0.045],
    ] as const)
      for (const spin of [1, -1]) {
        const x = axle + back;
        shed(name + part, spin * tyreCirculation, [x, height - ground, wheelCenter(tyre) - spin * offset * tyre.width], core, end, {
          strength: at => tyreCirculation / (1 + 0.78 * (at - x)),
          growth: 0.0016,
          separated: 1,
        });
      }
  // Air drawn in under the floor edge rolls up along it. The share of the
  // leakage that gathers into one core is an estimate.
  const { lead, kick, exit, cut, step, wall } = floorPlan;
  function leakage(from: number, to: number) {
    const totals: [number, number][] = [[from, 0]];
    for (let i = 0; i < 64; i++) {
      const cp = floorCp(mix(from, to, (i + 0.5) / 64));
      totals.push([mix(from, to, (i + 1) / 64), totals[i]![1] + (0.15 * Math.max(0, -cp) * (to - from)) / 128]);
    }
    return { total: totals[64]![1], at: table(totals) };
  }
  const outer = leakage(lead, cut);
  shed("Floor edge", outer.total, [lead, step / 2, floorHalf(lead) - 0.05], 0.035, 1.9, {
    strength: outer.at,
    edge: { length: cut - lead, at: x => [ground + step / 2, floorHalf(x) - 0.05] },
  });
  const inner = leakage(kick, exit);
  shed("Diffuser", inner.total, [kick, step / 2, wall + 0.02], 0.03, 2.2, {
    strength: inner.at,
    edge: { length: exit - kick, at: () => [ground + 0.037, wall + 0.02] },
  });
  // The fences ahead of the rear tyre hold its spill off the floor, so their
  // crowns spin the other way. Their combined circulation is an estimate,
  // shared out by length.
  const length = ({ front, back }: (typeof floorFences)[number]) => back[1] - front[1];
  const fenced = floorFences.reduce((sum, fence) => sum + length(fence), 0);
  for (const fence of floorFences)
    along("Floor fences", (-0.04 * length(fence)) / fenced, trace(u => fencePoint(fence, u, 1)), 1.2);
  // The parts below are too small for the solved flow to load well. Each strength is half its chord times a lift
  // coefficient, estimated from the angle at which that flow meets it.
  // Air sinks behind the halo's crown onto the blade above it, which has two free tips.
  const [bladeX, bladeY, bladeZ, , rail] = haloAt(0.52);
  shed("Halo blade", 0.016, [bladeX, bladeY + rail + 0.009, bladeZ + 0.012], 0.01, -0.6);
  // The camera's bar sits in the air that climbs over the airbox.
  const { front, back, height, reach } = cameraBar;
  along("Camera", -0.016, trace(u => [mix(mix(front, back, 0.3), back, u), height, reach]), 0.6);
  along("Shoulder blades", 0.014, trace(u => shoulderBlade(u, 1)), 0.9);
  // Air leaving through the side of the cover pushes the stream outwards, which closes in again above and below it.
  // A raised edge ahead of each cooling exit does the same.
  const { ahead, pitch, count, foot: low, top } = louvres;
  for (const upper of [true, false]) {
    const turn = upper ? -1 : 1;
    along(
      "Louvres",
      0.032 * turn,
      trace(u => {
        const x = mix(ahead, ahead + pitch * count, mix(1 / count, 1, u)),
          y = upper ? top(x) : low;
        return [x, y, coverWidth(x, y) + 0.018];
      }),
      0.9,
    );
    along("Cooling exit", 0.028 * turn, trace(u => gillEdge(u, upper ? 0.85 : 0.2)), 1.4);
  }
  // Falling air meets the three fins beside the rear drum, which end in free tips towards the car.
  const { inner: tipZ, heights, from, to } = finStack;
  along("Brake duct fins", -0.045, trace(u => [mix(from, to, u), heights[1]! + 0.012 * u * u, tipZ]), 1.8);
  // The endplate spreads the rear tip load between its two free edges. The
  // wing sits close to the upper one. The split is an estimate.
  const rear = (cl * chord) / 2;
  const plate = ([x, y]: number[]) => [x!, y!, endplateBeam(y!)];
  along("Rear wing tip", 0.7 * rear, rearEndplate.map(([x, , top]) => plate([x!, top!])), 3.25);
  along("Rear endplate", 0.3 * rear, rearEndplate.slice(plateFoot).map(([x, base]) => plate([x!, base!])), 3.25);
  return sources;
}
