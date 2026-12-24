import { mkdir } from "node:fs/promises";

/** Air Lab as it stood on main before this work: what every gain is measured against. */
export const BASELINE = "e8e4abc";
const home = "apps/web/src/live/shaders/AirLab/";
const files = ["grid.ts", "solver.ts", "solverShaders.ts", "mesh.ts", "vectors.ts"];

/**
 * The benchmark also holds the old solver to laminar flows, which it had no switch for. These let it
 * take a viscosity and a cell size, turn its turbulence off, and be read. With `laminar` off its
 * shaders are the ones that shipped, to the letter.
 */
const patches: Record<string, [string, string][]> = {
  "grid.ts": [
    ["o: { speed: number; grid: number; road: boolean; belt: boolean }", "o: { speed: number; grid: number; road: boolean; belt: boolean; nu?: number; laminar?: boolean; cell?: number }"],
    ["const dx = L * detail", "const dx = o.cell ?? L * detail"],
    ["    reynolds: (o.speed * L) / NU,", "    reynolds: (o.speed * L) / (o.nu ?? NU), nu: o.nu ?? NU, laminar: o.laminar ?? false, sponge: true,"],
    ["  reynolds: number;\n", "  reynolds: number; nu: number; laminar: boolean; sponge: boolean;\n"],
  ],
  "solver.ts": [
    ["solverPipelines(device: GPUDevice, f16: boolean) {", 'solverPipelines(device: GPUDevice, laminar = false) {\n  const f16 = device.features.has("shader-f16"); const stepShader = (a: boolean, b: boolean, c: boolean) => makeStep(a, b, c, laminar);'],
    ["SLICE, stepShader }", "SLICE, stepShader as makeStep }"],
    ["(NU * p.lattice)", "(p.nu * p.lattice)"],
    ["import { NU, type", "import { type"],
    ["const FLOOR = 0.15 ** 2;", "const FLOOR = p.laminar ? 0 : 0.15 ** 2;"],
    ["free = 3 * nu;", "free = p.laminar ? 0 : 3 * nu;"],
    ["l < 3 ? 0.1 / k : 0, 0.95,", "p.sponge && l < 3 ? 0.1 / k : 0, p.laminar ? 1 : 0.95,"],
    ["p.lattice, 0, 3 * nu0, 0, 0]", "p.lattice, 0, p.laminar ? 0 : 3 * nu0, 0, 0]"],
    // It could read the free stream from a brick that finer cells had replaced, which stops small grids.
    ["return g.id[x + g.n[0] * (y + g.n[1] * z)]! * 64;", "return Math.max(0, g.id[x + g.n[0] * (y + g.n[1] * z)] ?? 0) * 64;"],
    ["    mean,\n    memory", "    mean, pops, vels,\n    memory"],
  ],
  "solverShaders.ts": [
    ["export function stepShader(f16: boolean, wall: boolean, home: boolean) {", "export function stepShader(f16: boolean, wall: boolean, home: boolean, laminar = false) {"],
    ["    crevice = walls[w + 15u] != 1u || far.clear <= 0.05;", "    crevice = ${laminar ? 'false' : 'walls[w + 15u] != 1u || far.clear <= 0.05'};"],
    ["    slides = !crevice && far.share > 0.5;", "    slides = ${laminar ? 'false' : '!crevice && far.share > 0.5'};"],
    ["  next = clamp(next, 0.0, 0.2);", "  next = ${laminar ? '0.0' : 'clamp(next, 0.0, 0.2)'};"],
    // Links alone carry a gripping wall's whole force.
    ["  if (record) { force -= felt / 3.0", "  if (record && ${!laminar}) { force -= felt / 3.0"],
  ],
};

/** Writes the old solver into `dir` from git, patched. Needs the commit to be in the clone. */
export async function checkOut(dir: string) {
  await mkdir(dir, { recursive: true });
  for (const file of files) {
    const shown = Bun.spawnSync(["git", "show", `${BASELINE}:${home}${file}`]);
    if (!shown.success) throw new Error(`The baseline needs commit ${BASELINE}: ${shown.stderr}`);
    let text = shown.stdout.toString();
    for (const [from, to] of patches[file] ?? []) {
      if (text.split(from).length !== 2) throw new Error(`${file}: expected once: ${from}`);
      text = text.replace(from, () => to);
    }
    await Bun.write(`${dir}/${file}`, text);
  }
}
