import { plan, type Plan } from "./grid";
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

/** The speed and detail each shape opens at. The reference shapes run as their published tests did. */
export function opening(model: Model, coarse: boolean) {
  const [speed, grid] = isAhmed(model) || model === "Wing" ? [144, 2] : model === "Sphere" ? [72, 1] : [240, 1];
  return { speed, grid: coarse ? grid - 1 : grid };
}

/** What published tunnel tests or theory give for the reference shapes. */
export const published: Partial<Record<Model, { cd: [number, number]; cl?: [number, number]; from: string; theory?: true }>> = {
  "Ahmed 25°": { cd: [0.285, 0.299], cl: [0.345, 0.345], from: "wind tunnels, Re 4.3M and 2.8M" },
  "Ahmed 35°": { cd: [0.257, 0.26], from: "wind tunnel, Re 4.3M" },
  Wing: { cd: [0.035, 0.037], cl: [0.6, 0.63], from: "lifting-line theory, aspect ratio 6, turbulent skin", theory: true },
  Sphere: { cd: [0.1, 0.2], from: "wind tunnel, turbulent boundary layer" },
};

function shape(c: Case) {
  if (c.model === "Race car") return carMesh(c.ride / 1000);
  if (c.model === "Your model" && c.raw) return prepareSTL(orient(c.raw, c.up, c.turns), c.length);
  if (c.model === "Wing") return wingMesh(8);
  if (c.model === "Sphere") return sphereMesh();
  return ahmedMesh(c.model === "Ahmed 35°" ? 35 : 25);
}

/** A case ready to draw: its model and the tunnel around it, before any grid. */
export type Laid = { mesh: Mesh; surface: Surface; plan: Plan; area: number };
export function layOut(c: Case): Laid {
  const mesh = shape(c);
  const vehicle = !!mesh.axles;
  const tunnel = plan(mesh, { speed: c.speed / 3.6, grid: c.grid, road: c.model !== "Wing" && c.model !== "Sphere", belt: vehicle });
  return {
    mesh,
    surface: dress(mesh, tunnel),
    plan: tunnel,
    area: isAhmed(c.model) ? 0.288 * 0.389 : c.model === "Wing" ? 0.24 : frontalArea(mesh),
  };
}
