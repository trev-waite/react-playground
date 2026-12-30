import { FRAME, SPACE } from "./space";
import { SHADED, SUN } from "./view";
import { LEANING } from "./water";

export const CAUSTIC_CELLS = 512;
/** The light folds over at its brightest edge, finer than a cell, so each cell is covered by parts. */
export const CAUSTIC_SAMPLES = 4;
export const THROWN_CELLS = 64;
/** How far from the light's way through the middle of the ball its shadow ends, in its radiuses. */
const SHADOW_ENDS = 1.04;
/** The box of cells round that shadow, the only ones whose light is seen: its left, top, width, and height. */
export const SEEN_CELLS = shadowCells();
/** The net of rays is rings round the pool, so many of so many rays, sent from each of some spots on the light. */
const RINGS = 44;
const ROUND = 224;
/** Spots on the light in all, and how many of them are cast at a time. */
const SPOTS = 16;
export const CAST = 2;
/** Each cast is kept until the same spots are cast again, so the light on the table always comes from all of them. */
export const CASTS = SPOTS / CAST;

/**
 * Follows a net of rays from the light through the glass, the air, and the moving water, to where each comes down on
 * the table. Every other net goes past the water; both run on over its edge, and are cut there.
 */
export const CAUSTIC = /* wgsl */ `${FRAME}${SPACE}${LEANING}
/** How far from the middle of the light its spots are, in radians. */
const WIDTH = 0.045;
const EDGE = ${Math.sqrt(0.975 ** 2 - 0.42 ** 2).toFixed(6)};

struct Ray {
  @builtin(position) on: vec4f,
  @location(0) crossed: vec2f,
  @location(1) kept: f32,
  /** How far from the middle of the pool a ray meets its level, against the pool's edge. */
  @location(2) met: f32,
  @location(3) @interpolate(flat) wet: u32,
}

struct Bent { way: vec3f, kept: f32 }

/** Turns a ray at a surface, and takes off what is mirrored there instead. */
fn bend(way: vec3f, normal: vec3f, before: f32, after: f32) -> Bent {
  let bent = refract(way, normal, before / after);
  if (dot(bent, bent) < 0.5) { return Bent(way, 0.0); }
  let away = 1.0 - clamp(select(-dot(way, normal), -dot(bent, normal), before > after), 0.0, 1.0);
  let least = (before - after) / (before + after);
  return Bent(bent, (1.0 - least * least) * (1.0 - pow(away, 5.0)));
}

@vertex
fn send(@builtin(vertex_index) vertex: u32, @builtin(instance_index) net: u32) -> Ray {
  let corner = vec2f(f32(vertex % ${RINGS + 1}u) / ${RINGS}.0, f32(vertex / ${RINGS + 1}u) / ${ROUND}.0);
  let wet = net % 2u;
  // Spots far apart come one after the other.
  let from_ = f32((net / 2u * 5u) % ${SPOTS}u);
  // A sunflower's turn between one and the next spreads them evenly over the light.
  let far = WIDTH * sqrt((from_ + 0.5) / ${SPOTS}.0);
  let spot = far * vec2f(cos(from_ * 2.4), sin(from_ * 2.4));
  // Closest together at the pool's edge, where the light is gathered most.
  let ring = select(0.97 + 0.55 * corner.x, 1.03 * (1.0 - (1.0 - corner.x) * (1.0 - corner.x)), wet == 1u);
  // Each net is turned a little from the last, so their threads never line up.
  let angle = 6.2831853 * (corner.y + from_ * 0.618 / ${ROUND}.0);
  let aimed = vec3f(EDGE * ring * cos(angle), LEVEL, EDGE * ring * sin(angle));

  var ray: Ray;
  ray.wet = wet;
  ray.kept = 1.0;
  let across = normalize(vec3f(SUN.y, -SUN.x, 0.0));
  var way = -normalize(SUN + across * spot.x + cross(SUN, across) * spot.y);
  let side = normalize(across - way * dot(across, way));
  let other = cross(way, side);
  ray.crossed = vec2f(dot(aimed, side), dot(aimed, other));
  let out_ = dot(ray.crossed, ray.crossed);
  if (out_ >= 0.999) { ray.kept = 0.0; }
  var at = side * ray.crossed.x + other * ray.crossed.y - way * sqrt(max(0.0, 1.0 - out_));
  var bent = bend(way, normalize(at), 1.0, BEND);
  ray.kept *= bent.kept;
  let b = dot(at, bent.way);
  let gap = b * b - dot(at, at) + INNER * INNER;
  if (gap < 0.0) { ray.kept = 0.0; }
  at += bent.way * (-b - sqrt(max(0.0, gap)));
  bent = bend(bent.way, normalize(at), BEND, AIR);
  ray.kept *= bent.kept;
  let pool = at + bent.way * (LEVEL - at.y) / min(-0.05, bent.way.y);
  ray.met = length(pool.xz) / EDGE;
  if (wet == 1u) {
    at = pool;
    let lean = swellLean(at.xz, 2.4) * 0.1 + ringsLean(at.xz) * 16.0;
    bent = bend(bent.way, normalize(vec3f(-lean.x, 1.0, -lean.y)), AIR, WATER);
    ray.kept *= bent.kept;
  }
  at += bent.way * leaving(at, bent.way, INNER);
  bent = bend(bent.way, -at / INNER, select(AIR, WATER, wet == 1u), BEND);
  ray.kept *= bent.kept;
  at += bent.way * leaving(at, bent.way, 1.0);
  bent = bend(bent.way, -at, BEND, 1.0);
  ray.kept *= bent.kept;
  if (bent.way.y > -0.05) { ray.kept = 0.0; }
  at += bent.way * (at.y + 1.0) / max(0.05, -bent.way.y);
  ray.on = vec4f(at.x / SHADED, -at.z / SHADED, 0.0, 1.0);
  return ray;
}

/** Light is as bright as its rays are close: how much of the net lands on a texel, against what would with no ball there. */
@fragment
fn land(ray: Ray) -> @location(0) vec4f {
  let along = dpdx(ray.crossed);
  let up = dpdy(ray.crossed);
  if (ray.kept <= 0.0 || (ray.met < 1.0) != (ray.wet == 1u)) { discard; }
  let bright = min(8.0, abs(along.x * up.y - along.y * up.x) * ${(CAUSTIC_CELLS ** 2).toFixed(1)} / (4.0 * SHADED * SHADED * SUN.y));
  return vec4f(bright * ray.kept / ${SPOTS}.0, 0.0, 0.0, 1.0);
}`;

/** The light of every spot together. */
export const GATHER = /* wgsl */ `
@vertex
fn all_(@builtin(vertex_index) vertex: u32) -> @builtin(position) vec4f {
  return vec4f(f32((vertex << 1u) & 2u) * 2.0 - 1.0, f32(vertex & 2u) * 2.0 - 1.0, 0.0, 1.0);
}
@fragment
fn together(@builtin(position) at: vec4f) -> @location(0) vec4f {
  var light = 0.0;
  for (var index = 0; index < ${CASTS}; index++) { light += textureLoad(casts, vec2i(at.xy), index, 0).r; }
  return vec4f(light, 0.0, 0.0, 1.0);
}`;

function shadowCells(): [number, number, number, number] {
  const [x, y, z] = SUN;
  const span = (lean: number) => {
    const middle = -lean / y;
    const reach = SHADOW_ENDS * Math.hypot(1, lean / y);
    const cellAt = (place: number) => (place / (2 * SHADED) + 0.5) * CAUSTIC_CELLS;
    // One more cell at each end, for its light is smoothed with its neighbors'.
    const first = Math.max(0, Math.floor(cellAt(middle - reach)) - 1);
    return [first, Math.min(CAUSTIC_CELLS, Math.ceil(cellAt(middle + reach)) + 1) - first] as const;
  };
  const [left, width] = span(x);
  const [top, height] = span(z);
  return [left, top, width, height];
}

/** The corners of the net's triangles, six to a cell. */
export function netCorners(): Uint16Array<ArrayBuffer> {
  const corners = new Uint16Array(RINGS * ROUND * 6);
  const across = RINGS + 1;
  for (let round = 0; round < ROUND; round++) {
    for (let ring = 0; ring < RINGS; ring++) {
      const at = round * across + ring;
      corners.set([at, at + 1, at + across + 1, at, at + across + 1, at + across], (round * RINGS + ring) * 6);
    }
  }
  return corners;
}

const SHADOW = /* wgsl */ `
/** Where the light that lands on the table passed the middle of the ball. */
fn passing(at: vec2f) -> vec3f {
  let on = vec3f(at.x, -1.0, at.y);
  return on - SUN * dot(on, SUN);
}
/** The place on the wall, as someone standing in the light would see it. */
fn thrownFrom(passed: vec3f) -> vec2f {
  return vec2f(dot(passed, ASIDE), passed.y / 0.6) * 0.96;
}
`;

/** The evening's colors in the ball's shadow, gathered through the depth of the liquid. */
export const THROWN = /* wgsl */ `${FRAME}${SPACE}${SHADOW}
fn light(height: f32) -> vec3f {
  return textureSampleLevel(sky, smooth_, vec2f((clamp(height, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5), 0.0).rgb;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let at = ((vec2f(id.xy) + 0.5) / ${THROWN_CELLS}.0 - 0.5) * 2.0 * SHADED;
  let q = thrownFrom(passing(at));
  let wall = INNER * (ASIDE * q.x + vec3f(0.0, max(q.y, LEVEL), 0.0) + LEANS * sqrt(max(0.0, 1.0 - dot(q, q))));
  var stray = 0.0;
  var glow = 0.0;
  if (frame.stirred > 0.0) {
    for (var index = 0; index < 6; index++) {
      let color = textureSampleLevel(colors, smooth_, (wall - LEANS * f32(index) * 0.2 - LOW) / BOX, 0.0);
      stray += color.r / 4.0;
      glow += color.b / 6.0;
    }
  }
  textureStore(thrown, id.xy, vec4f(light(heightAt(wall.y) + stray + 0.055 * abs(stray) / (0.15 + abs(stray))) * (1.0 + glow), 1.0));
}`;

/** The table: the ball's shadow, and in it the evening's own colors and the light the glass and the water gather. */
export const TABLE_LIGHT = /* wgsl */ `${SHADOW}
fn table(at: vec2f, grounded: f32) -> vec3f {
  let passed = passing(at);
  let touch = dot(at, at);
  let bare = TABLE * (1.0 - grounded * (0.62 * exp(-touch * 9.0) + 0.16 * max(0.0, exp(-touch * 1.6) - exp(-1.6 * SHADED * SHADED))));
  // An edge of the shadow is sharp where the ball is near the table, and softens with the way the light has yet to fall.
  let soft = mix(0.05, 0.3, smoothstep(-0.8, 1.6, dot(at, LEANS.xz)));
  let shade = 1.0 - smoothstep(${SHADOW_ENDS} - soft, ${SHADOW_ENDS}, length(passed));
  if (shade == 0.0) { return bare; }
  let spot = at / (2.0 * SHADED) + 0.5;
  var colored = textureSampleLevel(thrown, smooth_, spot, 0.0).rgb;
  colored = mix(vec3f(0.36, 0.5, 0.6), colored, smoothstep(LEVEL - mix(0.5, 0.1, grounded), LEVEL + mix(0.4, 0.08, grounded), thrownFrom(passed).y));
  var gathered = textureSampleLevel(caustic, smooth_, spot, 0.0).r;
  gathered /= 1.0 + 0.28 * gathered;
  let open = 0.35 * (1.0 - grounded);
  return bare * mix(vec3f(1.0), colored * (0.5 + open + 0.68 * gathered) / TABLE, shade * (0.86 - open));
}
`;

/** The light of the table with the ball's shade on it, as it is or as the water shows it, so what mirrors or bends the table need not work it out again. */
export const SHADE = /* wgsl */ `${FRAME}${SPACE}${TABLE_LIGHT}
override grounded: f32 = 1.0;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let at = ((vec2f(id.xy) + 0.5) / vec2f(textureDimensions(shade_)) - 0.5) * 2.0 * SHADED;
  textureStore(shade_, id.xy, vec4f(table(at, grounded), 1.0));
}`;
