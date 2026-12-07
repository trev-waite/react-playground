/** Pages in the book. Every motion below returns to where it began by the last page, so the book loops. */
export const PAGES = 96;
export const PAGES_PER_SECOND = 12;
/** A still page that shows the whole story: the worm risen, mouth open. */
export const KEY_PAGE = 58;

const ROWS = 15;
const HORIZON = 0.38;
const STEP = 5;
const BOIL = 0.55;

const SIGN_END = 40;
const RISE = [40, 50] as const;
const OPEN = [46, 54] as const;
const CLOSE = [64, 70] as const;
const SINK = [66, 80] as const;
const RIPPLE = [78, PAGES] as const;

export type Page = {
  sky: string;
  far: string;
  body: string;
  lines: string;
  bank: string;
  near: string;
  grains: string;
};

type Point = [number, number];

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const span = (t: number, [from, to]: readonly [number, number]) => clamp01((t - from) / (to - from));
const smooth = (t: number) => t * t * (3 - 2 * t);
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeIn = (t: number) => t * t * t;
const bell = (z: number) => Math.exp(-z * z);

function hash(n: number): number {
  const value = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

/** Smooth noise in -1..1 along a line, different on every page: the wobble of a hand redrawing each page. */
function wobble(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = smooth(x - i);
  return (hash(i + seed * 57.3) * (1 - f) + hash(i + 1 + seed * 57.3) * f) * 2 - 1;
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

function polyline(points: Point[]): string {
  return points.map(([x, y], index) => `${index ? "L" : "M"}${fmt(x)} ${fmt(y)}`).join("");
}

function ellipse(cx: number, cy: number, rx: number, ry: number, angle: number, from: number, to: number, steps: number, seed: number): Point[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const points: Point[] = [];
  for (let k = 0; k <= steps; k++) {
    const a = from + ((to - from) * k) / steps;
    const jitter = 1 + wobble(a * 1.5, seed) * 0.01;
    const ex = Math.cos(a) * rx * jitter;
    const ey = Math.sin(a) * ry * jitter;
    points.push([cx + ex * cos - ey * sin, cy + ex * sin + ey * cos]);
  }
  return points;
}

type Scene = { width: number; height: number; unit: number; horizon: number; rows: number[]; baseRow: number; baseX: number; baseY: number; girth: number };

function sceneOf(width: number, height: number): Scene {
  const unit = Math.min(width, height * 1.6);
  const horizon = height * HORIZON;
  const rows = Array.from({ length: ROWS }, (_, i) => horizon + (height * 1.06 - horizon) * ((i + 1) / ROWS) ** 1.65);
  const baseRow = Math.round(ROWS * 0.42);
  return {
    width,
    height,
    unit,
    horizon,
    rows,
    baseRow,
    baseX: width * 0.56,
    baseY: rows[baseRow]!,
    girth: Math.min(unit * 0.17, height * 0.21),
  };
}

function rise(page: number): number {
  if (page < RISE[0] || page >= SINK[1]) return 0;
  if (page < RISE[1]) return easeOut(span(page, RISE));
  if (page < SINK[0]) return 1;
  return 1 - easeIn(span(page, SINK));
}

function mouth(page: number): number {
  return smooth(span(page, OPEN)) * (1 - smooth(span(page, CLOSE)));
}

/** How far the sand stands up at a point on a ridge: the worm's wake, its heap, and the rings after it dives. */
function lift(scene: Scene, page: number, x: number, rowY: number): number {
  const { unit, baseX, baseY, width, girth } = scene;
  let up = 0;
  if (page < SIGN_END + 4) {
    const t = clamp01(page / SIGN_END);
    const at = -0.12 * width + (baseX + 0.12 * width) * smooth(t);
    const height = unit * (0.012 + 0.04 * t * t) * (1 - span(page, [SIGN_END, SIGN_END + 4]));
    up += height * bell((x - at) / (unit * 0.1)) * bell((rowY - baseY) / (unit * 0.06));
    up += height * 0.35 * bell((x - at + unit * 0.22) / (unit * 0.16)) * bell((rowY - baseY) / (unit * 0.05));
  }
  const heap = rise(page);
  if (heap > 0) up += girth * 0.5 * Math.sqrt(heap) * bell((x - baseX) / (girth * 1.25)) * bell((rowY - baseY) / (unit * 0.07));
  const ripple = span(page, RIPPLE);
  if (ripple > 0 && ripple < 1) {
    const reach = ripple * unit * 0.62;
    const distance = Math.hypot(x - baseX, (rowY - baseY) * 2.4);
    const fade = (1 - ripple) ** 2;
    up += unit * 0.022 * fade * Math.cos((distance - reach) / (unit * 0.025)) * bell((distance - reach) / (unit * 0.08));
  }
  return up;
}

function ridge(scene: Scene, page: number, row: number): Point[] {
  const { width, rows, unit } = scene;
  const y = rows[row]!;
  const depth = (row + 1) / ROWS;
  const gap = y - (row > 0 ? rows[row - 1]! : scene.horizon);
  const swell = Math.min(unit * (0.006 + 0.03 * depth ** 1.4), gap * 0.28);
  const wave = (Math.PI * 2) / (width * (0.22 + 0.32 * depth));
  const offset = hash(row * 3.1) * 10;
  const ripples = (Math.PI * 2) / (unit * (0.03 + 0.05 * depth));
  const flow = (page / PAGES) * Math.PI * 2;
  const points: Point[] = [];
  for (let x = -STEP; x <= width + STEP; x += STEP) {
    const theta = x * wave + offset;
    const dune = Math.sin(theta) + 0.32 * Math.sin(2 * theta + 0.9) + 0.4 * Math.sin(x * wave * 0.37 + offset * 2);
    const sand = 0.09 * Math.sin(x * ripples - flow + row);
    const hand = wobble(x / 38 + row * 7, page) * BOIL;
    points.push([x, y - swell * (dune + sand) - lift(scene, page, x, y) + hand]);
  }
  return points;
}

type Worm = { body: string; lines: string };

function worm(scene: Scene, page: number): Worm | null {
  const up = rise(page);
  if (up <= 0.001) return null;
  const { baseX, baseY, girth, height } = scene;
  const reach = (baseY - height * 0.1) * up;
  const age = (page - RISE[0]) / (SINK[1] - RISE[0]);
  const sway = -0.42 + 0.16 * Math.sin(age * Math.PI * 2);
  const radius = girth / 2;
  const spine = (s: number): Point => [
    baseX + sway * reach * s * s + reach * 0.05 * Math.sin(s * Math.PI * 1.6 + age * Math.PI * 2),
    baseY + radius * 0.6 - s * reach,
  ];
  const tangent = (s: number): Point => {
    const [ax, ay] = spine(s - 0.01);
    const [bx, by] = spine(s + 0.01);
    const length = Math.hypot(bx - ax, by - ay);
    return [(bx - ax) / length, (by - ay) / length];
  };
  const thickness = (s: number) => radius * (1.12 - 0.16 * s + 0.1 * s ** 8);
  const seed = page * 0.37;
  const side = (offset: number) => {
    const points: Point[] = [];
    for (let k = 0; k <= 24; k++) {
      const s = k / 24;
      const [px, py] = spine(s);
      const [tx, ty] = tangent(s);
      const r = thickness(s) * offset;
      points.push([px - ty * r + wobble(s * 6 + offset, seed) * BOIL, py + tx * r]);
    }
    return points;
  };
  const left = side(1);
  const right = side(-1);
  const [hx, hy] = spine(1);
  const [tx, ty] = tangent(1);
  const tilt = Math.atan2(tx, -ty);
  const open = mouth(page);
  const lip = thickness(1) * 1.02;
  const depth = radius * (0.18 + 0.46 * open);
  const rim = ellipse(hx, hy, lip, depth, tilt, 0, Math.PI * 2, 40, seed);
  const back = ellipse(hx, hy, lip, depth, tilt, Math.PI * 2, Math.PI, 20, seed);
  const outline = [...left, ...back.slice(1, -1), ...right.toReversed()];
  const below: Point[] = [
    [right[0]![0], baseY + girth],
    [left[0]![0], baseY + girth],
  ];
  const lines: string[] = [polyline(left), polyline(right), polyline(rim), polyline(side(0.42).slice(0, -2)), polyline(side(-0.6).slice(0, -2))];

  const gap = girth * 0.26;
  for (let along = gap * 0.9; along < reach; along += gap) {
    const s = 1 - along / reach;
    const [cx, cy] = spine(s);
    const [rx, ry] = tangent(s);
    lines.push(polyline(ellipse(cx, cy, thickness(s), girth * 0.12, Math.atan2(rx, -ry), 0, Math.PI, 16, seed + along)));
  }

  if (open > 0.02) {
    lines.push(polyline(ellipse(hx, hy, lip * 0.56, depth * 0.56, tilt, 0, Math.PI * 2, 28, seed + 3)));
    const teeth = 22;
    for (let k = 0; k < teeth; k++) {
      const a = (k / teeth) * Math.PI * 2;
      const edge = ellipse(hx, hy, lip * 0.97, depth * 0.97, tilt, a, a, 1, seed)[0]!;
      const tip = ellipse(hx, hy, lip * (0.97 - 0.26 * open), depth * (0.97 - 0.26 * open), tilt, a + 0.05, a + 0.05, 1, seed)[0]!;
      lines.push(polyline([edge, tip]));
    }
  } else {
    for (const a of [0.6, 1.57, 2.54]) {
      const edge = ellipse(hx, hy, lip, depth, tilt, a, a, 1, seed)[0]!;
      lines.push(polyline([[hx, hy], edge]));
    }
  }
  return { body: `${polyline([...outline, ...below])}Z${polyline(rim)}Z`, lines: lines.join("") };
}

type Grain = { from: number; x: number; vx: number; vy: number; life: number };

function grainsOf(scene: Scene): Grain[] {
  const { girth, unit } = scene;
  const burst = (count: number, start: number, length: number, power: number, salt: number) =>
    Array.from({ length: count }, (_, k): Grain => {
      const r = (n: number) => hash(k * 13.7 + salt + n);
      const side = r(1) * 2 - 1;
      return {
        from: start + r(2) * length,
        x: side * girth * 0.7,
        vx: side * unit * (0.002 + 0.007 * r(3)),
        vy: unit * power * (0.6 + 0.6 * r(4)),
        life: 8 + r(5) * 10,
      };
    });
  return [...burst(54, RISE[0] - 1, 8, 0.016, 1), ...burst(30, SINK[1] - 9, 7, 0.01, 2)];
}

function grains(scene: Scene, page: number, all: Grain[]): string {
  const fall = scene.unit * 0.0013;
  let path = "";
  for (const grain of all) {
    const t = page - grain.from;
    if (t < 0 || t > grain.life) continue;
    const y = scene.baseY - grain.vy * t + fall * t * t * 0.5;
    if (y > scene.baseY + scene.girth * 0.2 && t > 2) continue;
    path += `M${fmt(scene.baseX + grain.x + grain.vx * t)} ${fmt(y)}h0`;
  }
  return path;
}

function sky(scene: Scene, page: number): string {
  const { width, height, unit } = scene;
  const seed = page * 0.91;
  return [
    polyline(ellipse(width * 0.82, height * 0.17, unit * 0.04, unit * 0.04, 0, 0, Math.PI * 2, 48, seed)),
    polyline(ellipse(width * 0.89, height * 0.1, unit * 0.017, unit * 0.017, 0, 0, Math.PI * 2, 20, seed + 1)),
  ].join("");
}

/** Draws every page for a stage this size; each page is drawn afresh, so the lines wobble like a hand-drawn book. */
export function bookFor(width: number, height: number): (page: number) => Page {
  const scene = sceneOf(width, height);
  const all = grainsOf(scene);
  return page => {
    const at = ((Math.floor(page) % PAGES) + PAGES) % PAGES;
    const far: string[] = [];
    const near: string[] = [];
    let bank = "";
    scene.rows.forEach((_, row) => {
      const points = ridge(scene, at, row);
      (row <= scene.baseRow ? far : near).push(polyline(points));
      if (row === scene.baseRow + 1) bank = `${polyline(points)}L${fmt(scene.width + STEP)} ${fmt(scene.height + STEP)}L${-STEP} ${fmt(scene.height + STEP)}Z`;
    });
    const body = worm(scene, at);
    return {
      sky: sky(scene, at),
      far: far.join(""),
      body: body?.body ?? "",
      lines: body?.lines ?? "",
      bank,
      near: near.join(""),
      grains: grains(scene, at, all),
    };
  };
}
