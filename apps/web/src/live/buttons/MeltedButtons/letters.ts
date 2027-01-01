import { LETTERS, type Material } from "./materials";

/** Texels per button unit. Distances stay smooth between texels, so this is enough at any screen density. */
const DETAIL = 3;
/** Distances are only kept this far from an edge, in button units. */
const REACH = 8;
const FAR = 1e20;

export const LETTERS_WIDTH = LETTERS.width * DETAIL;
export const LETTERS_HEIGHT = LETTERS.height * DETAIL;

/** Squared distance to the nearest source along one line of `grid` (Felzenszwalb and Huttenlocher). */
function sweep(grid: Float64Array, offset: number, stride: number, length: number, line: Float64Array, roots: Int32Array, bounds: Float64Array) {
  for (let i = 0; i < length; i++) line[i] = grid[offset + i * stride]!;
  let last = 0;
  roots[0] = 0;
  bounds[0] = -FAR;
  bounds[1] = FAR;
  for (let i = 1; i < length; i++) {
    let meet: number;
    do {
      const root = roots[last]!;
      meet = (line[i]! - line[root]! + i * i - root * root) / (2 * (i - root));
    } while (meet <= bounds[last]! && --last > -1);
    last++;
    roots[last] = i;
    bounds[last] = meet;
    bounds[last + 1] = FAR;
  }
  for (let i = 0, k = 0; i < length; i++) {
    while (bounds[k + 1]! < i) k++;
    const root = roots[k]!;
    grid[offset + i * stride] = line[root]! + (i - root) ** 2;
  }
}

function spread(grid: Float64Array, width: number, height: number) {
  const longest = Math.max(width, height);
  const line = new Float64Array(longest);
  const roots = new Int32Array(longest);
  const bounds = new Float64Array(longest + 1);
  for (let x = 0; x < width; x++) sweep(grid, x, width, height, line, roots, bounds);
  for (let y = 0; y < height; y++) sweep(grid, y * width, 1, width, line, roots, bounds);
}

/** Signed distance to the edge of the covered area, in cells: positive inside. */
export function distances(coverage: ArrayLike<number>, width: number, height: number): Float32Array<ArrayBuffer> {
  const outside = new Float64Array(width * height);
  const inside = new Float64Array(width * height);
  for (let i = 0; i < outside.length; i++) {
    const covered = coverage[i]!;
    outside[i] = covered >= 1 ? 0 : covered <= 0 ? FAR : Math.max(0, 0.5 - covered) ** 2;
    inside[i] = covered >= 1 ? FAR : covered <= 0 ? 0 : Math.max(0, covered - 0.5) ** 2;
  }
  spread(outside, width, height);
  spread(inside, width, height);
  return Float32Array.from(outside, (out, i) => Math.sqrt(inside[i]!) - Math.sqrt(out));
}

/** The name's distance field: how far each point is inside (positive) or outside the letters, in button units. */
export function letterField(context: CanvasRenderingContext2D, { name, font, spacing }: Material): Float32Array<ArrayBuffer> {
  context.canvas.width = LETTERS_WIDTH;
  context.canvas.height = LETTERS_HEIGHT;
  context.scale(DETAIL, DETAIL);
  context.font = font;
  context.letterSpacing = spacing ?? "0px";
  context.textAlign = "center";
  const ink = context.measureText(name);
  context.fillText(name, LETTERS.width / 2, (LETTERS.height + ink.actualBoundingBoxAscent - ink.actualBoundingBoxDescent) / 2);
  const { data } = context.getImageData(0, 0, LETTERS_WIDTH, LETTERS_HEIGHT);
  const coverage = Float32Array.from({ length: LETTERS_WIDTH * LETTERS_HEIGHT }, (_, i) => data[i * 4 + 3]! / 255);
  return distances(coverage, LETTERS_WIDTH, LETTERS_HEIGHT).map(cells => Math.min(REACH, Math.max(-REACH, cells / DETAIL)));
}
