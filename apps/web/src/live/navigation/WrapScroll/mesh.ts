import type { Frame } from "./wrap";

/**
 * A line across the page, in page pixels from its middle with y up: the points p with (p − o) · n = 0. A line that
 * only matters in part of the page names that part, from `low` to `high`, and cuts nothing outside it. A line across
 * a crease's rounded band, rather than the crease itself, is `banded`.
 */
export type Line = { ox: number; oy: number; nx: number; ny: number; low?: [number, number]; high?: [number, number]; banded?: boolean };

export type CreaseMesh = {
  /** Each vertex's place on the page, 0 to 1 across and down, as the texture reads it. */
  uv: Float32Array;
  /** The middle of the piece each vertex belongs to, which decides the panel it folds with. */
  key: Float32Array;
  index: Uint32Array;
};

type Polygon = [number, number][];

/** A line in texture space, where v runs down: a u + b v + c is the distance from it in pixels. Only the part from `near` to `far` cuts. */
type Cut = { a: number; b: number; c: number; near: [number, number]; far: [number, number] };

/** How close to a line, in pixels, a corner may sit and still count as on it. */
const EDGE = 1e-4;

/**
 * A grid of `cells` across and down, cut along every line, so no triangle straddles a crease: folded paper then
 * breaks cleanly along it instead of in a staircase. Each piece keeps its own vertices and the key of its middle.
 * Each cell is cut on its own, so a line costs only the cells it crosses.
 */
export function creaseMesh(frame: Frame, lines: readonly Line[], cells: number): CreaseMesh {
  const cuts: Cut[] = lines.map(line => {
    const a = frame.width * line.nx;
    const b = -frame.height * line.ny;
    const c = -0.5 * frame.width * line.nx + 0.5 * frame.height * line.ny - line.ox * line.nx - line.oy * line.ny;
    const low = line.low ?? [-Infinity, -Infinity];
    const high = line.high ?? [Infinity, Infinity];
    return { a, b, c, near: [low[0] / frame.width + 0.5, 0.5 - high[1] / frame.height], far: [high[0] / frame.width + 0.5, 0.5 - low[1] / frame.height] };
  });
  const pieces: Polygon[] = [];
  for (let row = 0; row < cells; row++) {
    for (let column = 0; column < cells; column++) {
      const u0 = column / cells;
      const u1 = (column + 1) / cells;
      const v0 = row / cells;
      const v1 = (row + 1) / cells;
      let local: Polygon[] = [
        [
          [u0, v0],
          [u1, v0],
          [u1, v1],
          [u0, v1],
        ],
      ];
      for (const cut of cuts) {
        if (u1 < cut.near[0] || u0 > cut.far[0] || v1 < cut.near[1] || v0 > cut.far[1]) continue;
        const nearest = cut.c + cut.a * (cut.a > 0 ? u0 : u1) + cut.b * (cut.b > 0 ? v0 : v1);
        const furthest = cut.c + cut.a * (cut.a > 0 ? u1 : u0) + cut.b * (cut.b > 0 ? v1 : v0);
        if (nearest > -EDGE || furthest < EDGE) continue;
        const next: Polygon[] = [];
        for (const piece of local) next.push(...split(piece, cut));
        local = next;
      }
      pieces.push(...local);
    }
  }
  let vertices = 0;
  let triangles = 0;
  for (const piece of pieces) {
    vertices += piece.length;
    triangles += piece.length - 2;
  }
  const uv = new Float32Array(vertices * 2);
  const key = new Float32Array(vertices * 2);
  const index = new Uint32Array(triangles * 3);
  let vertex = 0;
  let at = 0;
  for (const piece of pieces) {
    let cu = 0;
    let cv = 0;
    for (const [u, v] of piece) {
      cu += u / piece.length;
      cv += v / piece.length;
    }
    const first = vertex;
    for (const [u, v] of piece) {
      uv[vertex * 2] = u;
      uv[vertex * 2 + 1] = v;
      key[vertex * 2] = cu;
      key[vertex * 2 + 1] = cv;
      vertex++;
    }
    // Wound as the sphere's grid is, so the page's face is the front face.
    for (let corner = 1; corner < piece.length - 1; corner++) {
      index[at++] = first;
      index[at++] = first + corner + 1;
      index[at++] = first + corner;
    }
  }
  return { uv, key, index };
}

/** A convex piece cut in two along a line, or left whole when the line misses it. */
function split(piece: Polygon, cut: Cut): Polygon[] {
  const sides = piece.map(([u, v]) => cut.a * u + cut.b * v + cut.c);
  if (sides.every(value => value > -EDGE) || sides.every(value => value < EDGE)) return [piece];
  const ahead: Polygon = [];
  const behind: Polygon = [];
  for (let i = 0; i < piece.length; i++) {
    const point = piece[i]!;
    const following = piece[(i + 1) % piece.length]!;
    const s = sides[i]!;
    const t = sides[(i + 1) % piece.length]!;
    if (s >= -EDGE) ahead.push(point);
    if (s <= EDGE) behind.push(point);
    if ((s > EDGE && t < -EDGE) || (s < -EDGE && t > EDGE)) {
      const k = s / (s - t);
      const cross: [number, number] = [point[0] + (following[0] - point[0]) * k, point[1] + (following[1] - point[1]) * k];
      ahead.push(cross);
      behind.push(cross);
    }
  }
  return [ahead, behind].filter(polygon => polygon.length >= 3);
}
