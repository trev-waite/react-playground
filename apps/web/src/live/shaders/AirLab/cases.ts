import { layTunnel, type Plan } from "./grid";
import { type Climb, ladder, type Rung, rungAt } from "./ladder";
import { frontalArea, type Mesh } from "./mesh";
import { ahmedMesh, carMesh, sphereMesh, wingMesh } from "./shapes";
import { orient, prepareSTL } from "./stl";
import { dress, type Surface } from "./surface";

export const models = ["Race car", "Ahmed 25°", "Ahmed 35°", "Wing", "Sphere", "Your model"] as const;
export type Model = (typeof models)[number];
export type Case = {
  model: Model;
  speed: number;
  ride: number;
  grid: number;
  // An imported file as read, which of its axes points up, its quarter turns and its length in metres.
  raw?: Mesh;
  name?: string;
  up: number;
  turns: number;
  length: number;
};

const isAhmed = (model: Model) => model.startsWith("Ahmed");

/** The most detail to give a shape unasked, if there is time for it. */
export function topDetail(model: Model, touch: boolean) {
  // A phone closes a page that takes too much memory, and gives no error to catch.
  if (touch) return 1;
  return published[model] ? 2 : 3;
}
/** The speed each shape opens at, in km/h, as its published tests ran. */
export const openingSpeed = (model: Model) => (isAhmed(model) || model === "Wing" ? 144 : model === "Sphere" ? 72 : 240);

/** Meile et al., Fig. 4. Cd and Cl at 40 m/s with the support forces subtracted. */
export const ahmedAt40: Record<25 | 35, [number, number]> = { 25: [0.299, 0.345], 35: [0.279, 0.004] };

/** The original benchmark ranges and, separately, the body-only comparison at the opening speed. */
export const published: Partial<Record<Model, { cd: [number, number]; cl?: [number, number]; absoluteLift?: true; from: string; theory?: true; body?: [number, number] }>> = {
  "Ahmed 25°": { cd: [0.285, 0.299], cl: [0.345, 0.345], from: "Cd at Re 4.3M and 2.8M, Cl at 2.8M", body: ahmedAt40[25] },
  "Ahmed 35°": { cd: [0.257, 0.26], cl: [0.004, 0.004], absoluteLift: true, from: "Cd at Re 4.3M, Cl at 2.8M", body: ahmedAt40[35] },
  Wing: { cd: [0.035, 0.037], cl: [0.6, 0.63], from: "lifting-line theory, aspect ratio 6, turbulent skin", theory: true },
  Sphere: { cd: [0.1, 0.2], from: "wind tunnel, turbulent boundary layer" },
};

function shapeOf(c: Case) {
  if (c.model === "Race car") return carMesh(c.ride / 1000);
  if (c.model === "Your model" && c.raw) return prepareSTL(orient(c.raw, c.up, c.turns), c.length);
  if (c.model === "Wing") return wingMesh(8);
  if (c.model === "Sphere") return sphereMesh();
  return ahmedMesh(c.model === "Ahmed 35°" ? 35 : 25);
}

/** A case ready to draw: its model, the tunnel around it at full detail, and the sizes of grid it climbs through to get there. */
export type Laid = { mesh: Mesh; surface: Surface; plan: Plan; area: number; climb: Climb };
const tunnelOf = (c: Case, mesh: Mesh, at?: Rung) => layTunnel(mesh, { speed: c.speed / 3.6, grid: c.grid, road: hasRoad(c), belt: !!mesh.axles, ...at });
const hasRoad = (c: Case) => c.model !== "Wing" && c.model !== "Sphere";
export function layOut(c: Case): Laid {
  const mesh = shapeOf(c);
  const tunnel = tunnelOf(c, mesh);
  return {
    mesh,
    surface: dress(mesh, tunnel),
    plan: tunnel,
    area: isAhmed(c.model) ? 0.288 * 0.389 : c.model === "Wing" ? 0.24 : frontalArea(mesh),
    climb: ladder(mesh, c.grid, hasRoad(c)),
  };
}
/** The tunnel of one grid on the way. */
export const planRung = (c: Case, { mesh, climb }: Laid, k: number, size: number) => tunnelOf(c, mesh, rungAt(climb, k, size));
