import { COLOR_CELLS, FLOW_CELLS, FRAME, SPACE } from "./space";

const HEAD = /* wgsl */ `${FRAME}${SPACE}
const CELLS = vec3i(${FLOW_CELLS.join(", ")});
const WIDE = BOX.x / f32(CELLS.x);

fn indexOf(at: vec3i) -> u32 {
  return u32(at.x + CELLS.x * (at.y + CELLS.y * at.z));
}
fn placeOf(at: vec3i) -> vec3f {
  return LOW + (vec3f(at) + 0.5) * WIDE;
}
/** Whether a cell holds liquid, and not the glass or the water. */
fn liquid(at: vec3i) -> bool {
  let place = placeOf(at);
  return all(at >= vec3i(0)) && all(at < CELLS) && dot(place, place) < INNER * INNER;
}
`;

/** Carries the flow along itself, then pushes it: a color away from its own height is pulled back there, a crowd of motes spreads, and a hand drags what it holds. */
export const PUSH = /* wgsl */ `${HEAD}
const PULL = 3.4;
const CROWDED = 0.0014;
const CURL = 0.34;

fn flowAt(at: vec3i) -> vec3f {
  return textureLoad(flow, clamp(at, vec3i(0), CELLS - 1), 0).xyz;
}
fn spin(at: vec3i) -> vec3f {
  let x = flowAt(at + vec3i(1, 0, 0)) - flowAt(at - vec3i(1, 0, 0));
  let y = flowAt(at + vec3i(0, 1, 0)) - flowAt(at - vec3i(0, 1, 0));
  let z = flowAt(at + vec3i(0, 0, 1)) - flowAt(at - vec3i(0, 0, 1));
  return vec3f(y.z - z.y, z.x - x.z, x.y - y.x) / (2.0 * WIDE);
}
/** Motes in a cell past the few that are there by chance. */
fn motesAt(at: vec3i) -> f32 {
  return f32(max(crowd[indexOf(clamp(at, vec3i(0), CELLS - 1))], 9u) - 9u);
}

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let at = vec3i(id);
  if (!liquid(at)) {
    textureStore(pushed, at, vec4f(0.0));
    return;
  }
  let place = placeOf(at);
  let uv = (vec3f(at) + 0.5) / vec3f(CELLS);
  let back = uv - frame.flowed * flowAt(at) / BOX;
  var speed = textureSampleLevel(flow, smooth_, back, 0.0).xyz;
  let color = textureSampleLevel(colors, smooth_, uv, 0.0);
  speed.y += frame.flowed * (PULL * color.r + 1.6 * color.b);

  let twist = spin(at);
  let toward = vec3f(
    length(spin(at + vec3i(1, 0, 0))) - length(spin(at - vec3i(1, 0, 0))),
    length(spin(at + vec3i(0, 1, 0))) - length(spin(at - vec3i(0, 1, 0))),
    length(spin(at + vec3i(0, 0, 1))) - length(spin(at - vec3i(0, 0, 1))));
  speed += frame.flowed * CURL * cross(toward / (length(toward) + 0.05), twist);

  speed -= frame.flowed * CROWDED / WIDE * vec3f(
    motesAt(at + vec3i(1, 0, 0)) - motesAt(at - vec3i(1, 0, 0)),
    motesAt(at + vec3i(0, 1, 0)) - motesAt(at - vec3i(0, 1, 0)),
    motesAt(at + vec3i(0, 0, 1)) - motesAt(at - vec3i(0, 0, 1)));
  speed *= frame.kept;

  let along = dot(place - frame.handFrom, frame.handWay);
  let away = (place - frame.handFrom - frame.handWay * along) / frame.reach;
  let deep = (along - frame.depth) / 0.75;
  speed = mix(speed, frame.push, frame.grip * exp(-dot(away, away) - deep * deep));

  let fromPuff = (place - frame.puff) / frame.puffSize;
  speed.y += frame.puffSpeed * exp(-dot(fromPuff, fromPuff));
  textureStore(pushed, at, vec4f(speed, 0.0));
}`;

/** How much flow piles up in each cell, and in bits which of its neighbors hold liquid, or none if it holds none itself. */
export const PILE = /* wgsl */ `${HEAD}
@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let at = vec3i(id);
  if (!liquid(at)) {
    open[indexOf(at)] = 0u;
    return;
  }
  open[indexOf(at)] = 64u | u32(liquid(at + vec3i(1, 0, 0))) | (u32(liquid(at - vec3i(1, 0, 0))) << 1u) | (u32(liquid(at + vec3i(0, 1, 0))) << 2u) |
    (u32(liquid(at - vec3i(0, 1, 0))) << 3u) | (u32(liquid(at + vec3i(0, 0, 1))) << 4u) | (u32(liquid(at - vec3i(0, 0, 1))) << 5u);
  piled[indexOf(at)] = 0.5 * WIDE * (
    textureLoad(pushed, at + vec3i(1, 0, 0), 0).x - textureLoad(pushed, max(at - vec3i(1, 0, 0), vec3i(0)), 0).x +
    textureLoad(pushed, at + vec3i(0, 1, 0), 0).y - textureLoad(pushed, max(at - vec3i(0, 1, 0), vec3i(0)), 0).y +
    textureLoad(pushed, at + vec3i(0, 0, 1), 0).z - textureLoad(pushed, max(at - vec3i(0, 0, 1), vec3i(0)), 0).z);
}`;

/** One round toward the pressure that evens out the flow, over every other cell, as on a chessboard, so each round uses what the last one found. */
export const PRESS = /* wgsl */ `${HEAD}
override odd: i32 = 0;
const LEAP = 1.72;

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let row = vec3i(id);
  let at = vec3i(2 * row.x + ((row.y + row.z + odd) & 1), row.y, row.z);
  let index = indexOf(at);
  let sides = open[index];
  if (sides == 0u) { return; }
  let here = pressure[index];
  let level = u32(CELLS.x);
  let layer = level * u32(CELLS.y);
  let around = select(here, pressure[index + 1u], (sides & 1u) != 0u) + select(here, pressure[index - 1u], (sides & 2u) != 0u) +
    select(here, pressure[index + level], (sides & 4u) != 0u) + select(here, pressure[index - level], (sides & 8u) != 0u) +
    select(here, pressure[index + layer], (sides & 16u) != 0u) + select(here, pressure[index - layer], (sides & 32u) != 0u);
  pressure[index] = here + LEAP * ((around - piled[index]) / 6.0 - here);
}`;

/** Takes the pressure's push out of the flow, which leaves it swirling without piling up anywhere, and lets none through the glass. */
export const EVEN = /* wgsl */ `${HEAD}
fn beside(at: vec3i, here: f32) -> f32 {
  if (!liquid(at)) { return here; }
  return pressure[indexOf(at)];
}

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let at = vec3i(id);
  if (!liquid(at)) {
    textureStore(flow, at, vec4f(0.0));
    return;
  }
  let here = pressure[indexOf(at)];
  var speed = textureLoad(pushed, at, 0).xyz - 0.5 / WIDE * vec3f(
    beside(at + vec3i(1, 0, 0), here) - beside(at - vec3i(1, 0, 0), here),
    beside(at + vec3i(0, 1, 0), here) - beside(at - vec3i(0, 1, 0), here),
    beside(at + vec3i(0, 0, 1), here) - beside(at - vec3i(0, 0, 1), here));
  let place = placeOf(at);
  let near = smoothstep(INNER - 2.0 * WIDE, INNER, length(place));
  let out = normalize(place);
  speed -= out * dot(speed, out) * near;
  textureStore(flow, at, vec4f(speed * (1.0 - 0.1 * near), 0.0));
}`;

/**
 * Carries the colors. Red is how much higher a place's color belongs, so a sky at rest is exactly zero and never
 * blurs; green is the light its folds catch; blue is the glow a press leaves.
 */
export const COLORS = /* wgsl */ `${FRAME}${SPACE}
const CELLS = vec3i(${COLOR_CELLS.join(", ")});

fn strayAt(at: vec3i) -> f32 {
  return textureLoad(colors, clamp(at, vec3i(0), CELLS - 1), 0).r;
}

/** Catmull-Rom from seven smoothed samples, held between them, so folds stay fine and never ring. */
fn sharpAt(uv: vec3f) -> vec4f {
  let cells = vec3f(CELLS);
  let at = uv * cells - 0.5;
  let base = floor(at);
  let f = at - base;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w = 1.0 - w0 - w3;
  let low = (base - 0.5) / cells;
  let mid = (base + 0.5 + w2 / w) / cells;
  let high = (base + 2.5) / cells;
  let middle = textureSampleLevel(colors, smooth_, mid, 0.0);
  let left = textureSampleLevel(colors, smooth_, vec3f(low.x, mid.yz), 0.0).r;
  let right = textureSampleLevel(colors, smooth_, vec3f(high.x, mid.yz), 0.0).r;
  let below = textureSampleLevel(colors, smooth_, vec3f(mid.x, low.y, mid.z), 0.0).r;
  let above = textureSampleLevel(colors, smooth_, vec3f(mid.x, high.y, mid.z), 0.0).r;
  let near = textureSampleLevel(colors, smooth_, vec3f(mid.xy, low.z), 0.0).r;
  let far = textureSampleLevel(colors, smooth_, vec3f(mid.xy, high.z), 0.0).r;
  let m = w.x * w.y * w.z;
  let x = w.y * w.z;
  let y = w.x * w.z;
  let z = w.x * w.y;
  let total = m + (w0.x + w3.x) * x + (w0.y + w3.y) * y + (w0.z + w3.z) * z;
  let value = (middle.r * m + (left * w0.x + right * w3.x) * x + (below * w0.y + above * w3.y) * y + (near * w0.z + far * w3.z) * z) / total;
  let least = min(middle.r, min(min(min(left, right), min(below, above)), min(near, far)));
  let most = max(middle.r, max(max(max(left, right), max(below, above)), max(near, far)));
  return vec4f(clamp(value, least, most), middle.gba);
}

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let at = vec3i(id);
  let uv = (vec3f(at) + 0.5) / vec3f(CELLS);
  let place = LOW + uv * BOX;
  let out = length(place);
  if (out > INNER + 0.06) { return; }
  let speed = textureSampleLevel(flow, smooth_, flowing(place), 0.0).xyz;
  var from_ = place - frame.seconds * speed;
  // Past the glass, the nearest color inside it, so none of the outside shows at the wall.
  from_ *= min(1.0, (INNER - 0.01) / max(length(from_), 0.001));
  let back = (from_ - LOW) / BOX;
  let old = sharpAt(back);
  let stray = (old.r + heightAt(from_.y) - heightAt(place.y)) * frame.healed;
  // The sun is under the horizon, so what light the folds catch comes from below.
  let caught = 0.8 * (strayAt(at + vec3i(0, 1, 0)) - strayAt(at - vec3i(0, 1, 0))) + 0.45 * (strayAt(at + vec3i(1, 0, 0)) - strayAt(at - vec3i(1, 0, 0)));
  let fromPuff = (place - frame.puff) / frame.puffSize;
  let glow = old.b * frame.glowing + 0.9 * step(0.001, frame.puffSpeed) * exp(-dot(fromPuff, fromPuff));
  textureStore(carried, at, vec4f(stray, caught, glow, 0.0));
}`;
