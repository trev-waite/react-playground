import { FRAME, SPACE } from "./space";

export const SWELL_CELLS = 256;
export const SWELL_LEVELS = 7;
export const RING_CELLS = 128;

/** The slope of open water on a tile that repeats. Each smaller copy leaves out the waves too fine for it, so far water is already smooth. */
export const SWELL = /* wgsl */ `${FRAME}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let cells = vec2f(textureDimensions(level));
  let uv = (vec2f(id.xy) + 0.5) / cells;
  var slope = vec2f(0.0);
  var size = 2.0;
  for (var index = 0; index < 18; index++) {
    let angle = 1.05 * sin(f32(index) * 2.13 + 1.0);
    let wave = round(size * vec2f(sin(angle), cos(angle)));
    let seen = 1.0 - smoothstep(0.12, 0.4, size / cells.x);
    if (seen > 0.0) {
      let phase = 6.2831853 * dot(wave, uv) + frame.time * sqrt(size) * 1.1 + f32(index) * 2.4;
      slope += normalize(wave) * cos(phase + 0.8 * sin(phase)) * 0.085 * seen;
    }
    size *= 1.2;
  }
  textureStore(level, id.xy, vec4f(slope, 0.0, 0.0));
}`;

/** Rings on the water: its height, in red, and what that was a step ago, in green. */
export const RINGS = /* wgsl */ `${FRAME}${SPACE}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let at = vec2i(id.xy);
  let last = vec2i(textureDimensions(rings)) - 1;
  let q = (vec2f(at) + 0.5) / f32(last.x + 1) * 2.0 - 1.0;
  if (dot(q, q) > 1.05) { return; }
  let here = textureLoad(rings, at, 0).rg;
  let around = 0.25 * (
    textureLoad(rings, min(at + vec2i(1, 0), last), 0).r + textureLoad(rings, max(at - vec2i(1, 0), vec2i(0)), 0).r +
    textureLoad(rings, min(at + vec2i(0, 1), last), 0).r + textureLoad(rings, max(at - vec2i(0, 1), vec2i(0)), 0).r);
  var next = (2.0 * here.r - here.g + 1.9 * (around - here.r)) * 0.982;
  let away = (q * INNER - frame.drop) / frame.dropSize;
  next -= frame.dropDepth * exp(-dot(away, away));
  // They die out at the glass instead of ringing back and forth across the pool.
  next *= 1.0 - 0.3 * smoothstep(0.72, 0.95, dot(q, q));
  textureStore(rung, at, vec4f(next, here.r, 0.0, 0.0));
}`;

/** The water's lean where it is looked at, from the open swell and the rings on it. */
export const LEANING = /* wgsl */ `
fn ringsLean(at: vec2f) -> vec2f {
  let spot = at / INNER * 0.5 + 0.5;
  let cell = 1.0 / f32(textureDimensions(rings).x);
  return vec2f(
    textureSampleLevel(rings, smooth_, spot + vec2f(cell, 0.0), 0.0).r - textureSampleLevel(rings, smooth_, spot - vec2f(cell, 0.0), 0.0).r,
    textureSampleLevel(rings, smooth_, spot + vec2f(0.0, cell), 0.0).r - textureSampleLevel(rings, smooth_, spot - vec2f(0.0, cell), 0.0).r);
}
fn swellLean(at: vec2f, fine: f32) -> vec2f {
  return textureSampleLevel(swell, tiled, at * vec2f(0.5, 0.75), fine).xy + 0.6 * textureSampleLevel(swell, tiled, at.yx * vec2f(1.3, 0.9) + 0.37, fine + 0.4).yx;
}
`;
