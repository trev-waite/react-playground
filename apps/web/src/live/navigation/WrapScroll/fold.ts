import type { Line } from "./mesh";
import { CARRY, clamp01, DEPTH, RESTING, smoothstep, sphereSpot, steady, TILT, type Frame } from "./wrap";

/**
 * The shapes the page can fold into rather than wrap round a ball. Each is paper folded along creases, flat
 * panels turning about rounded hinges, so nothing stretches; the vertex shaders' `bend`.
 */
export type FoldShape = "box" | "envelope";

export type Place = { x: number; y: number; z: number };
/** A point of the page, in page pixels from its middle with y up. */
type Key = readonly [number, number];

/**
 * Both shapes are laid out along the page's long side, so a landscape page is turned a quarter first: in its
 * own frame, the long side runs up.
 */
export type BoxLayout = {
  turned: boolean;
  /** The box's front, across and up, its depth back from the page, and the paper past each end of the front. */
  width: number;
  height: number;
  depth: number;
  end: number;
  /** Crease radii: round the box's edges, and the tucks at its ends, which stack in layers of this. */
  edge: number;
  tuck: number;
};

export type EnvelopeLayout = {
  turned: boolean;
  across: number;
  long: number;
  /** Where the pocket folds up and the flap folds down, up the page's long side from its middle. */
  pocket: number;
  flap: number;
  /** Where a page too long for its envelope first folds its bottom edge in, over and over, from the pocket down; none when it needn't. */
  hems: number[];
  /** How far down each side the flap's corners fold in. */
  corner: number;
  crease: number;
};

export type FoldPose = {
  /** Crease angles. Box: top, top back, bottom, bottom back, end sides, end triangles, top tuck, bottom tuck. Envelope: pocket, left corner, right corner, flap, then each hem. */
  folds: number[];
  /** The point of the folded paper the scene turns about, in page pixels, brought there as the shape forms. */
  center: Place;
  /** A landscape envelope turns a quarter as it closes so its flap ends up on top. */
  roll: number;
  /** The finished shape turns a little about its upright to show its sides, before it idles. */
  turn: number;
  tilt: number;
  scale: number;
  shiftY: number;
  depth: number;
  light: number;
  formed: number;
  under: number;
  rounded: number;
};

const R2 = Math.SQRT1_2;
/** A real envelope's width over its height, from a squarish card's to a long business envelope's. */
const ENVELOPE_ASPECT = { square: 1.5, wide: 1.8 };
/** The envelope's height as a share of the page, and its pocket and flap as shares of that height, when the page allows. */
const ENVELOPE_SHARE = { tall: 0.37, pocket: 0.95, flap: 0.757 };
/** How often the bottom edge may fold in, and how much of the paper it folds onto it may cover, clear of that paper's own crease. */
export const HEMS = 4;
const HEM_MOST = 0.95;
/** How far the folding sheet tips back on the way, less than the sphere since its flaps come toward you. */
const LEAN = 0.34;
/** The finished shape's largest width on screen, as a share of the frame's width. */
const WIDEST = 0.62;
/** The flap of an unsealed envelope never lies quite flat. */
const FLAP_REST = 0.985;
/** How the finished shape faces you: turned to show a side and an end, and tipped to show its top. */
const SETTLE = { box: { turn: -0.62, tilt: -0.46 }, envelope: { turn: -0.14, tilt: -TILT } } as const;
/** How far past its crease, in sheet thicknesses, the lower back sheet takes to stand off the upper. */
const LAP_RISE = 6;
/** How far into a corner triangle, as a share of the box's end, it gives to stay joined to its side flap. */
const MEND = 0.6;
/** How far either side of a crease, in page pixels, the mend reads where each side lies. */
const SEAM = 0.01;
/** The sides' turn, in radians, over which the mend comes in: before it the two sides still agree. */
const MEND_START = 0.002;
/** Once the paper has left the frame, the folding shape stays within this share of the frame's half height and width. */
const FIT = 0.94;
/** How quickly the shape may shrink to stay in frame and grow back, as the curvature of its scale against the wrap. */
const FIT_EASE = 24;
const FIT_STEPS = 48;
/** Points along each of the page's edges the fit checks, besides where each crease meets an edge. */
const FIT_POINTS = 12;

function ease(from: number, to: number, t: number): number {
  return smoothstep(from, to, t);
}

/**
 * As an end's sides fold in through `sides`, the corner triangles between them and the top stay flat only if they fold
 * through `corners` = acos(1 − 2 sin sides) while the top stands up through atan(√2 tan(corners / 2)); paper does just
 * this. Fully in, the top stands straight up, and then tucks down over the end.
 */
function boxFolds(t: number): number[] {
  const quarter = Math.PI / 2;
  const sides = quarter * ease(0.42, 0.6, t);
  const corners = Math.acos(clampUnit(1 - 2 * Math.sin(sides)));
  const stand = Math.atan2(Math.SQRT2 * Math.sin(corners / 2), Math.cos(corners / 2));
  return [
    quarter * ease(0, 0.22, t),
    quarter * ease(0.14, 0.36, t),
    quarter * ease(0.04, 0.26, t),
    quarter * ease(0.2, 0.42, t),
    sides,
    corners,
    stand - Math.PI * ease(0.62, 0.78, t),
    stand - Math.PI * ease(0.74, 0.9, t),
  ];
}

function clampUnit(value: number): number {
  return Math.min(1, Math.max(-1, value));
}

/** The envelope's crease angles at `t`. The hems fold from the page's edge up, each starting before the last is done, and more of them hold the pocket back. */
function envelopeFolds(t: number, hems: number): number[] {
  const more = Math.max(hems - 1, 0);
  const done = 0.2 + 0.03 * more;
  const each = (2 * done) / (hems + 1);
  const wait = 0.05 * more;
  return [
    Math.PI * ease(wait, 0.3 + wait, t),
    Math.PI * ease(0.3, 0.5, t),
    Math.PI * ease(0.36, 0.56, t),
    FLAP_REST * Math.PI * ease(0.56, 0.86, t),
    ...Array.from({ length: hems }, (_, hem) => {
      const from = more > 0 ? ((more - hem) / more) * (done - each) : 0;
      return Math.PI * ease(from, from + each, t);
    }),
  ];
}

export function boxLayout(frame: Frame): BoxLayout {
  const turned = frame.width > frame.height;
  const long = Math.max(frame.width, frame.height);
  const across = Math.min(frame.width, frame.height);
  // The tucks only close if the paper past each end reaches half the front's height but not half the box's depth.
  const end = Math.min(0.115 * long, 0.3 * across);
  const height = Math.min(0.2 * long, 2 * end);
  // Each half of the paper covers the top or bottom and half the back, lapping the other half by a quarter of the height.
  const depth = long / 2 - 1.25 * height;
  return {
    turned,
    width: across - 2 * end,
    height,
    depth,
    end,
    edge: Math.max(1.5, 0.0024 * long),
    tuck: Math.max(0.6, 0.0007 * long),
  };
}

/** How much paper `count` hems take up, as a share of the pocket they fold onto. */
function hemmed(count: number): number {
  return (HEM_MOST * (1 - HEM_MOST ** count)) / (1 - HEM_MOST);
}

/** A hem's crease radius as a share of the pocket's: tighter the further down, so every layer rolled into the pocket lies at a height of its own. */
function hemRadius(hem: number): number {
  return (HEMS - hem) / (HEMS + 1);
}

/** Where each hem folds, as the shader takes them: past the page's edge for those the page doesn't need. */
export function hemUniform({ hems, long }: EnvelopeLayout): [number, number, number, number] {
  return [hems[0] ?? -long, hems[1] ?? -long, hems[2] ?? -long, hems[3] ?? -long];
}

export function envelopeLayout(frame: Frame): EnvelopeLayout {
  const turned = frame.width > frame.height;
  const long = Math.max(frame.width, frame.height);
  const across = Math.min(frame.width, frame.height);
  // As tall as the page's proportions give, within a real envelope's, and no shorter than the pocket, its hems and the flap can fill.
  const tall = Math.max(Math.min(Math.max(ENVELOPE_SHARE.tall * long, across / ENVELOPE_ASPECT.wide), across / ENVELOPE_ASPECT.square), long / (1 + ENVELOPE_SHARE.flap + (1 + hemmed(HEMS)) * ENVELOPE_SHARE.pocket));
  const rest = long - tall;
  const deep = ENVELOPE_SHARE.pocket * tall;
  const spare = rest - ENVELOPE_SHARE.flap * tall - deep;
  const bottom = spare > 0 ? deep + spare : (rest * ENVELOPE_SHARE.pocket) / (ENVELOPE_SHARE.pocket + ENVELOPE_SHARE.flap);
  const pocket = -long / 2 + bottom;
  const flap = pocket + tall;
  const hems: number[] = [];
  if (spare > 0) {
    let count = 1;
    while (count < HEMS && spare > deep * hemmed(count)) count++;
    // Each hem is a little shorter than the last, so it lies within it.
    for (let hem = 0; hem < count; hem++) hems.push(pocket - deep - (hem > 0 ? (spare * hemmed(hem)) / hemmed(count) : 0));
  }
  return { turned, across, long, pocket, flap, hems, corner: Math.min(across / 2, 0.85 * (long / 2 - flap)), crease: Math.max(0.8, 0.0012 * long) };
}

/**
 * Folds the paper beyond a crease through `turn` toward `toward` (1 toward the viewer, -1 away; a negative turn goes the other way), rolling it
 * over a cylinder of `radius` at the crease. The crease runs through `o` with `n` pointing to the moving side.
 * Paper already lying `h` up on that side, from folds made earlier, rolls on the inside of the bend. Only paper on
 * the moving side is ever folded, so a point on the crease itself, a hair either side, folds as that side does.
 */
export function fold(p: Place, ox: number, oy: number, nx: number, ny: number, turn: number, radius: number, toward: number): Place {
  const angle = Math.abs(turn);
  const side = turn < 0 ? -toward : toward;
  const tx = -ny;
  const ty = nx;
  const rx = p.x - ox;
  const ry = p.y - oy;
  const d = rx * nx + ry * ny;
  const along = rx * tx + ry * ty;
  const h = side * p.z;
  // Paper standing well off the sheet, from a fold already made, can't roll round the cylinder; it turns with the crease as a whole.
  const rolled = Math.min(Math.max(d / radius, 0), angle);
  const a = rolled + (angle - rolled) * smoothstep(radius, 2.5 * radius, Math.abs(h));
  const beyond = Math.max(d - radius * angle, 0);
  const out = (radius - h) * Math.sin(a) + beyond * Math.cos(angle) + Math.min(d, 0);
  const up = radius - (radius - h) * Math.cos(a) + beyond * Math.sin(angle);
  return { x: ox + tx * along + nx * out, y: oy + ty * along + ny * out, z: side * up };
}

function intoLayout(x: number, y: number, turned: boolean): [number, number] {
  return turned ? [-y, x] : [x, y];
}

function outOfLayout(p: Place, turned: boolean): Place {
  return turned ? { x: p.y, y: -p.x, z: p.z } : p;
}

/** One half of the box's wrap, above the front or, mirrored, below it: its folds, and whether its back sheet laps over. */
type Half = { wrap: number; back: number; tuck: number; radius: number; lap: number };

/**
 * Gift wrap. The box sits behind the page's middle, its front against the paper. The paper above and below folds
 * back over its top and bottom and down its back, the lower sheet lapping over the upper. At each end the sides
 * fold in, which stands the top and bottom up with their corners folded flat behind them in triangles; then the
 * top tucks down and the bottom up over it. The tucks turn up, away from the box, when positive.
 */
export function boxPoint(x: number, y: number, folds: readonly number[], frame: Frame, key: Key = [x, y]): Place {
  const layout = boxLayout(frame);
  const [qx, qy] = intoLayout(x, y, layout.turned);
  const [kx, ky] = intoLayout(key[0], key[1], layout.turned);
  const [top, topBack, bottom, bottomBack, sides, corners, topTuck, bottomTuck] = folds as [number, number, number, number, number, number, number, number];
  const mirror = kx < 0 ? -1 : 1;
  const ax = mirror * qx;
  const akx = mirror * kx;
  let p: Place;
  if (ky > layout.height / 2) {
    p = halfPoint(ax, qy, akx, ky, { wrap: top, back: topBack, tuck: topTuck, radius: 4 * layout.tuck, lap: 0 }, sides, corners, layout);
  } else if (ky < -layout.height / 2) {
    p = halfPoint(ax, -qy, akx, -ky, { wrap: bottom, back: bottomBack, tuck: bottomTuck, radius: 7 * layout.tuck, lap: 1 }, sides, corners, layout);
    p.y = -p.y;
  } else {
    p = akx > layout.width / 2 ? fold({ x: ax, y: qy, z: 0 }, layout.width / 2, 0, 1, 0, sides, layout.tuck, -1) : { x: ax, y: qy, z: 0 };
  }
  p.x *= mirror;
  return outOfLayout(p, layout.turned);
}

/**
 * A point of the half above the front, `x` from the middle and `y` up, in the piece of paper holding `kx`, `ky`.
 * Beside the box's top, the corner triangles
 * meet the side flaps along a crease each; the rounded creases carry the two sides along slightly different paths,
 * so the triangle gives a little near that crease to stay joined, the give fading over `MEND` of the end.
 */
function halfPoint(x: number, y: number, kx: number, ky: number, half: Half, sides: number, corners: number, layout: BoxLayout): Place {
  const { width, height, depth, edge, tuck, end } = layout;
  const hx = width / 2;
  const hy = height / 2;
  const u = kx - hx;
  const v = ky - hy;
  const along = y - hy;
  const wrap = (p: Place) => fold(p, 0, hy, 0, 1, half.wrap, edge, -1);
  const sideIn = (p: Place) => fold(p, hx, 0, 1, 0, sides, tuck, -1);
  const triangle = (at: number, front: boolean) => {
    const p = { x, y: at, z: 0 };
    const cornered = front ? fold(p, hx, hy, R2, -R2, corners, tuck, -1) : fold(p, hx, hy + depth, R2, R2, corners, tuck, -1);
    return wrap(fold(cornered, hx, 0, 1, 0, half.tuck, half.radius, 1));
  };
  const back = (at: number, flap: boolean) => {
    // The lower sheet across the back laps over the upper, standing off it a sheet's thickness once past its crease.
    const rise = (edge * Math.PI) / 2;
    let p: Place = { x, y: at, z: tuck * half.lap * (half.back / (Math.PI / 2)) * smoothstep(rise, rise + LAP_RISE * tuck, at - hy - depth) };
    if (flap) p = sideIn(p);
    return wrap(fold(p, 0, hy + depth, 0, 1, half.back, edge, -1));
  };
  if (v > depth) return back(y, u > 0);
  if (u <= 0) return wrap({ x, y, z: 0 });
  const front = u > v;
  const p = front || u > depth - v ? triangle(y, front) : wrap(fold({ x, y, z: 0 }, hx, 0, 1, 0, half.tuck, half.radius, 1));
  // The whole end strip gives together, so the triangles stay joined to the tuck between them as well.
  const moving = smoothstep(0, MEND_START, sides);
  const frontGive = moving * (1 - smoothstep(0, MEND * end, along));
  const backGive = moving * (1 - smoothstep(0, MEND * end, depth - along));
  // Each side of a crease is read just within its own piece.
  if (frontGive > 0) {
    const near = sideIn({ x, y: hy - SEAM, z: 0 });
    const far = triangle(hy + SEAM, true);
    p.x += (near.x - far.x) * frontGive;
    p.y += (near.y - far.y) * frontGive;
    p.z += (near.z - far.z) * frontGive;
  }
  if (backGive > 0) {
    const near = back(hy + depth + SEAM, true);
    const far = triangle(hy + depth - SEAM, false);
    p.x += (near.x - far.x) * backGive;
    p.y += (near.y - far.y) * backGive;
    p.z += (near.z - far.z) * backGive;
  }
  return p;
}

/**
 * A letter folded into its own envelope, over its words: the bottom folds up into the pocket, the top's corners
 * fold in, and the top comes down over the pocket as the flap.
 */
export function envelopePoint(x: number, y: number, folds: readonly number[], frame: Frame, key: Key = [x, y]): Place {
  const layout = envelopeLayout(frame);
  const [qx, qy] = intoLayout(x, y, layout.turned);
  const [kx, ky] = intoLayout(key[0], key[1], layout.turned);
  const { across, long, pocket, flap, hems, corner, crease } = layout;
  const [pocketFold, left, right, flapFold] = folds as [number, number, number, number];
  const mirror = kx < 0 ? -1 : 1;
  let p: Place = { x: mirror * qx, y: qy, z: 0 };
  if (ky < pocket) {
    // From the page's edge up, each hem rolls those before it in, and all end up between the pocket and the envelope's front.
    for (let hem = hems.length - 1; hem >= 0; hem--) if (ky < hems[hem]!) p = fold(p, 0, hems[hem]!, 0, -1, folds[4 + hem]!, crease * hemRadius(hem), 1);
    p = fold(p, 0, pocket, 0, -1, pocketFold, crease, 1);
  } else if (ky > flap) {
    const ox = across / 2;
    const oy = long / 2 - corner;
    if ((mirror * kx - ox) * R2 + (ky - oy) * R2 > 0) p = fold(p, ox, oy, R2, R2, mirror < 0 ? left : right, crease, 1);
    p = fold(p, 0, flap, 0, 1, flapFold, 3 * crease, 1);
  }
  p.x *= mirror;
  return outOfLayout(p, layout.turned);
}

/** How dark the closed flap's edge shades the pocket just below it, and how far below, as a share of the page's long side. */
const CONTACT = 0.14;
const CONTACT_WIDTH = 0.01;

/**
 * Where the closed flap's edge lies over the pocket, for the fragment shader's `contact`: in the layout's own frame,
 * a pocket point (x, y) lies at `up` = `from` − y once folded, and the flap covers it where `up` reaches both `top`
 * and |x| + `slant`. `strength` grows as the flap comes down.
 */
export function envelopeContact(frame: Frame, flapFold: number): { strength: number; from: number; top: number; slant: number; pocket: number; width: number } {
  const { across, long, pocket, flap, corner, crease } = envelopeLayout(frame);
  // Folded over, paper lands past its crease by its way from it, less the arc it rolls round.
  const flapArc = 3 * crease * Math.PI;
  const tip = across / 2 + long / 2 - corner;
  return {
    strength: CONTACT * smoothstep(0.8 * Math.PI, FLAP_REST * Math.PI, flapFold),
    from: 2 * pocket - crease * Math.PI,
    top: 2 * flap + flapArc - long / 2,
    slant: 2 * flap + flapArc - tip,
    pocket,
    width: CONTACT_WIDTH * long,
  };
}

/** A point of the folded paper; `key`, a point of the same mesh piece, picks the panel a point on a crease folds with. */
export function foldPoint(shape: FoldShape, x: number, y: number, pose: FoldPose, frame: Frame, key: Key = [x, y]): Place {
  return shape === "box" ? boxPoint(x, y, pose.folds, frame, key) : envelopePoint(x, y, pose.folds, frame, key);
}

/** The finished shape's size in page pixels, as it faces you: across, up, and deep. */
function finishedSize(shape: FoldShape, frame: Frame): { across: number; up: number; deep: number } {
  if (shape === "box") {
    const box = boxLayout(frame);
    return box.turned ? { across: box.height, up: box.width, deep: box.depth } : { across: box.width, up: box.height, deep: box.depth };
  }
  const envelope = envelopeLayout(frame);
  return { across: envelope.across, up: envelope.flap - envelope.pocket, deep: 0 };
}

/** The middle of the finished shape, in page pixels before it is placed. */
function finishedCenter(shape: FoldShape, frame: Frame): Place {
  if (shape === "box") return { x: 0, y: 0, z: -boxLayout(frame).depth / 2 };
  const envelope = envelopeLayout(frame);
  return outOfLayout({ x: 0, y: (envelope.pocket + envelope.flap) / 2, z: 0 }, envelope.turned);
}

/**
 * The fold for a point of the wrap, `m` from 0 (the flat page) to 1 (the finished shape above the page beneath).
 * Like the sphere, it recedes as it folds and settles where the sphere would, its crown tipped toward you.
 */
export function foldPoseAt(shape: FoldShape, m: number, frame: Frame, distance: number): FoldPose {
  const t = clamp01(m);
  const pose = rawPoseAt(shape, t, frame, distance);
  pose.scale *= fitAt(shape, t, frame, distance);
  return pose;
}

/** Works out a shape's fit for this frame ahead of the wrap, so its first frame needn't. */
export function readyFold(shape: FoldShape, frame: Frame, distance: number): void {
  fitAt(shape, 0, frame, distance);
}

let fits: { shape: FoldShape; width: number; height: number; distance: number; scale: Float64Array }[] = [];

/**
 * How much smaller than planned the shape is drawn at `t` so that, past the start, no part of it leaves the frame:
 * a landscape envelope's flap stands toward you as it turns. Worked out once per frame size across the whole wrap,
 * then eased, so the shape shrinks and grows back gently rather than tracking every corner.
 */
function fitAt(shape: FoldShape, t: number, frame: Frame, distance: number): number {
  let fit = fits.find(kept => kept.shape === shape && kept.width === frame.width && kept.height === frame.height && kept.distance === distance);
  if (!fit) {
    const raw = new Float64Array(FIT_STEPS + 1);
    const points = fitPoints(shape, frame);
    for (let step = 0; step <= FIT_STEPS; step++) raw[step] = fitNeeded(shape, step / FIT_STEPS, frame, distance, points);
    // Each step also takes its neighbours' need, so a corner that peaks between two steps is still caught.
    const needed = raw.map((_, step) => Math.min(raw[Math.max(step - 1, 0)]!, raw[step]!, raw[Math.min(step + 1, FIT_STEPS)]!));
    const scale = new Float64Array(FIT_STEPS + 1);
    for (let step = 0; step <= FIT_STEPS; step++) {
      let lowest = 1;
      for (let other = 0; other <= FIT_STEPS; other++) lowest = Math.min(lowest, needed[other]! + FIT_EASE * ((step - other) / FIT_STEPS) ** 2);
      scale[step] = lowest;
    }
    fit = { shape, width: frame.width, height: frame.height, distance, scale };
    fits = [fit, ...fits.filter(kept => kept.shape !== shape)];
  }
  const at = t * FIT_STEPS;
  const below = Math.min(Math.floor(at), FIT_STEPS - 1);
  return fit.scale[below]! + (fit.scale[below + 1]! - fit.scale[below]!) * (at - below);
}

/**
 * The points of the page whose reach decides the fit, and how far the drawing reaches. Flat panels reach furthest
 * at their corners, which lie on the page's edge, at the ends of its creases; points along each edge catch the
 * rounded creases between.
 */
export function fitPoints(shape: FoldShape, frame: Frame): Key[] {
  const halfWidth = frame.width / 2;
  const halfHeight = frame.height / 2;
  const points: Key[] = [];
  const add = (x: number, y: number) => {
    if (Math.abs(x) > halfWidth + 1e-6 || Math.abs(y) > halfHeight + 1e-6) return;
    if (!points.some(([px, py]) => Math.abs(px - x) + Math.abs(py - y) < 2)) points.push([x, y]);
  };
  for (let step = 0; step < FIT_POINTS; step++) {
    const along = step / FIT_POINTS - 0.5;
    add(along * frame.width, halfHeight);
    add(halfWidth, -along * frame.height);
    add(-along * frame.width, -halfHeight);
    add(-halfWidth, along * frame.height);
  }
  for (const line of shape === "box" ? boxCreases(frame) : envelopeCreases(frame)) {
    // The line runs along (−ny, nx) through its origin; where it crosses each edge, within the part it creases.
    const [lowX, lowY] = line.low ?? [-Infinity, -Infinity];
    const [highX, highY] = line.high ?? [Infinity, Infinity];
    const at = (s: number) => {
      const x = line.ox - line.ny * s;
      const y = line.oy + line.nx * s;
      if (x >= lowX - 1e-6 && x <= highX + 1e-6 && y >= lowY - 1e-6 && y <= highY + 1e-6) add(x, y);
    };
    if (Math.abs(line.ny) > 1e-9) for (const x of [-halfWidth, halfWidth]) at((line.ox - x) / line.ny);
    if (Math.abs(line.nx) > 1e-9) for (const y of [-halfHeight, halfHeight]) at((y - line.oy) / line.nx);
  }
  return points;
}

/**
 * Where the creases cross inside the page, each with a point a hair into every piece that meets there: a box's own
 * corners are such crossings, away from the page's edge, and each piece folds its corner its own way.
 */
export function creaseCorners(shape: FoldShape, frame: Frame): { at: Key; key: Key }[] {
  const lines = (shape === "box" ? boxCreases(frame) : envelopeCreases(frame)).filter(line => !line.banded);
  const within = (line: Line, x: number, y: number) => {
    const [lowX, lowY] = line.low ?? [-Infinity, -Infinity];
    const [highX, highY] = line.high ?? [Infinity, Infinity];
    return x >= lowX - 1e-6 && x <= highX + 1e-6 && y >= lowY - 1e-6 && y <= highY + 1e-6;
  };
  const crossings: Key[] = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i]!;
      const b = lines[j]!;
      const det = a.nx * b.ny - a.ny * b.nx;
      if (Math.abs(det) < 1e-9) continue;
      const ca = a.ox * a.nx + a.oy * a.ny;
      const cb = b.ox * b.nx + b.oy * b.ny;
      const x = (ca * b.ny - cb * a.ny) / det;
      const y = (a.nx * cb - b.nx * ca) / det;
      if (Math.abs(x) > frame.width / 2 || Math.abs(y) > frame.height / 2 || !within(a, x, y) || !within(b, x, y)) continue;
      if (!crossings.some(([px, py]) => Math.abs(px - x) + Math.abs(py - y) < 2)) crossings.push([x, y]);
    }
  }
  return crossings.flatMap(([x, y]) => [-1, 1].flatMap(sx => [-1, 1].map(sy => ({ at: [x, y] as Key, key: [x + sx * SEAM * 50, y + sy * SEAM * 50] as Key }))));
}

function fitNeeded(shape: FoldShape, t: number, frame: Frame, distance: number, points: readonly Key[]): number {
  const pose = rawPoseAt(shape, t, frame, distance);
  const halfHeight = (FIT * frame.height) / 2;
  const halfWidth = (FIT * frame.width) / 2;
  let fit = 1;
  for (const [x, y] of points) {
    const placed = placeFolded(foldPoint(shape, x, y, pose, frame), pose, 0);
    // Shrinking about the shape's own middle: the room it has above and below it, and either side, over how far it reaches.
    const reach = distance / (distance - placed.z);
    const up = (placed.y - pose.shiftY) * reach;
    const room = up > 0 ? halfHeight - pose.shiftY * reach : halfHeight + pose.shiftY * reach;
    if (Math.abs(up) > 1e-6) fit = Math.min(fit, Math.max(room, 0) / Math.abs(up));
    fit = Math.min(fit, halfWidth / Math.max(Math.abs(placed.x) * reach, 1e-6));
  }
  const away = smoothstep(0.2, 0.35, t);
  return 1 - away * (1 - fit);
}

function rawPoseAt(shape: FoldShape, t: number, frame: Frame, distance: number): FoldPose {
  const spot = sphereSpot(frame);
  const size = finishedSize(shape, frame);
  const finalTilt = SETTLE[shape].tilt;
  const tallest = size.up * Math.cos(finalTilt) + size.deep * Math.sin(-finalTilt);
  const widest = shape === "box" ? Math.hypot(size.across, size.deep) : size.across;
  const target = Math.min((2 * spot.radius) / tallest, (WIDEST * frame.width) / widest);
  const depth = -DEPTH * distance * steady(t / 0.9);
  const shown = 1 + (target - 1) * steady(t / 0.92);
  const lean = LEAN * Math.sin(Math.PI * clamp01(t / 0.64)) ** 1.4;
  const carry = CARRY * frame.height * Math.sin(Math.PI * clamp01(t / 0.34));
  const screenY = spot.centerY * steady(t) + carry;
  const center = finishedCenter(shape, frame);
  const gather = smoothstep(0.08, 0.9, t);
  const quarter = Math.PI / 2;
  const folds =
    shape === "box"
      ? boxFolds(t)
      : envelopeFolds(t, envelopeLayout(frame).hems.length);
  const turned = shape === "envelope" && envelopeLayout(frame).turned;
  return {
    folds,
    center: { x: center.x * gather, y: center.y * gather, z: center.z * gather },
    roll: turned ? quarter * ease(0.5, 0.92, t) : 0,
    turn: SETTLE[shape].turn * ease(0.3, 0.95, t),
    tilt: lean + finalTilt * smoothstep(0.45, 1, t),
    scale: (shown * (distance - depth)) / distance,
    shiftY: (screenY * (distance - depth)) / distance,
    depth,
    light: smoothstep(0.02, 0.35, t),
    formed: smoothstep(0.86, RESTING, t),
    under: smoothstep(0.28, 0.95, t),
    rounded: 1 - smoothstep(0, 0.3, t),
  };
}

/** The folded point placed in the scene, turned `yaw` about its own upright as well as its pose's turn: the vertex shader's `place`. */
export function placeFolded(p: Place, pose: FoldPose, yaw: number): Place {
  let x = p.x - pose.center.x;
  let y = p.y - pose.center.y;
  let z = p.z - pose.center.z;
  const rc = Math.cos(pose.roll);
  const rs = Math.sin(pose.roll);
  [x, y] = [x * rc - y * rs, x * rs + y * rc];
  const yc = Math.cos(pose.turn + yaw);
  const ys = Math.sin(pose.turn + yaw);
  [x, z] = [x * yc + z * ys, z * yc - x * ys];
  const tc = Math.cos(pose.tilt);
  const ts = Math.sin(pose.tilt);
  [y, z] = [y * tc + z * ts, z * tc - y * ts];
  return { x: x * pose.scale, y: y * pose.scale + pose.shiftY, z: z * pose.scale + pose.depth };
}

/** How far the finished envelope sways either way as it idles; the box turns right round, as the sphere does. */
export const SWAY = 0.22;

/** The idle turn on top of the pose's own, unwinding as the shape opens. */
export function foldYaw(shape: FoldShape, spin: number, formed: number): number {
  return shape === "box" ? spin * formed : SWAY * Math.sin(spin) * formed;
}

/** Lines across each crease's rounded band, so the paper rolls over it smoothly rather than in one facet. */
const ROLL = 3;

/**
 * A crease through `o` with `n` toward its moving side, in a layout's own frame, with lines across the band it rolls
 * over. A crease that only runs across part of the page names that part, its corners `from` and `to` in the same frame.
 */
function crease(turned: boolean, ox: number, oy: number, nx: number, ny: number, band: number, rolls = ROLL, from?: [number, number], to?: [number, number]): Line[] {
  const lines: Line[] = [];
  let part: Pick<Line, "low" | "high"> = {};
  if (from && to) {
    const [ax, ay] = turned ? [from[1], -from[0]] : from;
    const [bx, by] = turned ? [to[1], -to[0]] : to;
    part = { low: [Math.min(ax, bx), Math.min(ay, by)], high: [Math.max(ax, bx), Math.max(ay, by)] };
  }
  for (let step = 0; step <= rolls; step++) {
    const at = rolls > 0 ? (band * step) / rolls : 0;
    const x = ox + nx * at;
    const y = oy + ny * at;
    const banded = step > 0 ? { banded: true } : {};
    lines.push(turned ? { ox: y, oy: -x, nx: ny, ny: -nx, ...part, ...banded } : { ox: x, oy: y, nx, ny, ...part, ...banded });
  }
  return lines;
}

/** Every line the box's paper folds along or parts at, for the mesh to follow. */
export function boxCreases(frame: Frame): Line[] {
  const { turned, width, height, depth, end, edge, tuck } = boxLayout(frame);
  const hx = width / 2;
  const hy = height / 2;
  const lines: Line[] = [];
  // The corner creases only cross the paper past the box's ends, beside its top and bottom.
  const reach = hx + end + 1;
  for (const y of [hy, hy + depth]) lines.push(...crease(turned, 0, y, 0, 1, (edge * Math.PI) / 2), ...crease(turned, 0, -y, 0, -1, (edge * Math.PI) / 2));
  for (const sign of [1, -1]) {
    // The ends' sides fold in over a tight crease, and the tucks over wider ones as they stack.
    lines.push(...crease(turned, sign * hx, 0, sign, 0, (7 * tuck * Math.PI) / 2, 6));
    const top: [[number, number], [number, number]] = [[sign * hx, hy], [sign * reach, hy + depth]];
    const bottom: [[number, number], [number, number]] = [[sign * hx, -hy - depth], [sign * reach, -hy]];
    lines.push(...crease(turned, sign * hx, hy, sign * R2, -R2, tuck * Math.PI, ROLL, ...top));
    lines.push(...crease(turned, sign * hx, hy + depth, sign * R2, R2, tuck * Math.PI, ROLL, ...top));
    lines.push(...crease(turned, sign * hx, -hy, sign * R2, R2, tuck * Math.PI, ROLL, ...bottom));
    lines.push(...crease(turned, sign * hx, -hy - depth, sign * R2, -R2, tuck * Math.PI, ROLL, ...bottom));
  }
  return lines;
}

/** Every line the envelope's paper folds along, for the mesh to follow. */
export function envelopeCreases(frame: Frame): Line[] {
  const { turned, across, long, pocket, flap, hems, corner, crease: radius } = envelopeLayout(frame);
  return [
    ...hems.flatMap((at, hem) => crease(turned, 0, at, 0, -1, radius * hemRadius(hem) * Math.PI)),
    ...crease(turned, 0, pocket, 0, -1, radius * Math.PI),
    ...crease(turned, 0, flap, 0, 1, 3 * radius * Math.PI),
    ...crease(turned, across / 2, long / 2 - corner, R2, R2, radius * Math.PI),
    ...crease(turned, -across / 2, long / 2 - corner, -R2, R2, radius * Math.PI),
    // The two corners fold at different moments, so the halves part down the middle.
    ...crease(turned, 0, 0, 1, 0, 0, 0),
  ];
}
