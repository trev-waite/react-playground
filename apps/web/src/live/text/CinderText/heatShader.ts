import { WGSL_HASH, WGSL_NOISE } from "@/gpu";
import { CHAR_DISTANCE } from "./burn";
import { MAX_FRONTS } from "./fuse";

export const HEAT_SHADER = WGSL_HASH + WGSL_NOISE + /* wgsl */ `
struct HeatParams {
  resolution: vec2f,
  pointer: vec2f,
  time: f32,
  dpr: f32,
  dark: f32,
  count: u32,
  bounds: array<vec4f, ${MAX_FRONTS}>,
  fronts: array<vec4f, ${MAX_FRONTS}>,
}

@group(0) @binding(0) var<uniform> params: HeatParams;
@group(0) @binding(1) var glyphMask: texture_2d<f32>;
@group(0) @binding(2) var glyphSampler: sampler;
@group(0) @binding(3) var burnTimes: texture_2d<f32>;

fn ink(p: vec2f, box: vec4f) -> f32 {
  if (any(p < box.xy) || any(p >= box.zw)) { return 0.0; }
  return textureSampleLevel(glyphMask, glyphSampler, p / params.resolution, 0.0).a;
}

fn heatColor(phase: f32) -> vec3f {
  let cream = vec3f(1.0, 0.963, 0.851);
  let amber = vec3f(1.0, 0.702, 0.278);
  let orange = vec3f(0.878, 0.337, 0.106);
  let red = vec3f(0.478, 0.114, 0.047);
  let gold = mix(cream, amber, smoothstep(0.4, 2.8, phase));
  let fire = mix(gold, orange, smoothstep(1.6, 5.2, phase));
  return mix(fire, red, smoothstep(4.3, 7.5, phase));
}

fn timingsAt(p: vec2f, box: vec4f, front: vec4f) -> vec2f {
  if (any(p < box.xy) || any(p >= box.zw)) { return vec2f(0.0); }
  return textureLoad(burnTimes, vec2i(p - box.xy) + vec2i(i32(front.z), 0), 0).rg;
}

fn radiation(p: vec2f, box: vec4f, front: vec4f, width: f32) -> f32 {
  let timing = timingsAt(p, box, front);
  if (timing.y == 0.0 || front.x >= timing.y) { return 0.0; }
  let phase = (front.x - timing.x) * front.y;
  if (phase < -12.0 || phase > 8.0) { return 0.0; }
  let falloff = (phase + 0.75) / width;
  return ink(p, box) * exp(-falloff * falloff);
}

fn heatAt(p: vec2f, box: vec4f, front: vec4f) -> vec4f {
  let dpr = params.dpr;
  if (any(p < box.xy - 9.0 * dpr) || any(p >= box.zw + 9.0 * dpr)) { return vec4f(0.0); }

  let local = (p - box.xy) / dpr;
  let timing = timingsAt(p, box, front);
  let phase = (front.x - timing.x) * front.y;
  let rawInk = mix(vec3f(0.129, 0.106, 0.086), vec3f(0.9255, 0.8941, 0.8392), params.dark);
  var alpha = 0.0;
  var solid = rawInk;

  if (timing.y > 0.0 && front.x < timing.y) {
    let charStart = timing.x + ${CHAR_DISTANCE} / front.y;
    let crumble = clamp((front.x - charStart) / (timing.y - charStart), 0.0, 1.0);
    alpha = textureLoad(glyphMask, vec2i(p), 0).a * (1.0 - crumble * crumble);
    if (phase < -17.0) { return vec4f(rawInk * alpha, alpha); }
  }

  let time = params.time;
  let seed = front.w;
  let turbulence = valueNoise(local / vec2f(8.1, 10.5) + vec2f(seed * 2.8 - time * 4.1, time * 10.4));
  let ripples = valueNoise(local / 3.9 + vec2f(time * 4.0, seed + time * 10.2));
  if (alpha > 0.0) {
    let heat = phase + (turbulence * 2.6 + ripples * 1.4 - 2.0);
    let fold = smoothstep(3.3, 8.8, phase);
    let fibre = valueNoise((local + fold * vec2f(ripples * 2.4, turbulence * 2.8)) / vec2f(3.8, 3.2) + seed * 3.13);
    let crack = valueNoise(vec2f(local.x * 0.54 + local.y * 0.19, local.y * 0.53) + seed);
    let ashBrown = mix(vec3f(0.17, 0.093, 0.052), vec3f(0.24, 0.128, 0.065), params.dark);
    let coal = mix(rawInk, ashBrown, smoothstep(-2.7, 0.0, heat));
    let crust = mix(vec3f(0.46, 0.29, 0.16), vec3f(0.66, 0.39, 0.20), params.dark);
    let scorched = mix(coal, crust, fold * (fibre * 0.67 + crack * 0.26));
    let frontLight = smoothstep(-1.9, -0.22, heat) * (1.0 - smoothstep(1.5, 5.6, heat));
    solid = mix(scorched, heatColor(heat + 0.4 - turbulence * 1.12), frontLight);
  }

  let width = 4.8 + turbulence * 2.4;
  let drift = (turbulence - 0.5) * 1.8;
  let close = radiation(p + vec2f(drift, 2.5) * dpr, box, front, width) * 0.44;
  let rising = radiation(p + vec2f(drift * 1.75, 5.8) * dpr, box, front, width) * 0.22;
  let shoulders = (radiation(p + vec2f(-3.3, 2.3) * dpr, box, front, width) +
    radiation(p + vec2f(3.3, 2.3) * dpr, box, front, width)) * 0.26;
  let wide = (radiation(p + vec2f(-5.9, 3.9) * dpr, box, front, width) +
    radiation(p + vec2f(5.9, 3.9) * dpr, box, front, width)) * 0.12;
  let plume = (0.54 + 0.63 * turbulence) * (0.80 + ripples * 0.34);
  let glow = min(0.79, (close + rising + shoulders + wide) * plume);

  let amber = mix(vec3f(1.0, 0.61, 0.13), vec3f(1.0, 0.42, 0.075), params.dark);
  let ambient = mix(amber, vec3f(1.0, 0.74, 0.27), turbulence * 0.55);
  return vec4f(solid * alpha + ambient * glow * (1.0 - alpha), alpha + glow * (1.0 - alpha));
}

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let p = uv * params.resolution;
  var flame = vec4f(0.0);
  for (var index = 0u; index < params.count; index++) {
    let layer = heatAt(p, params.bounds[index], params.fronts[index]);
    flame = layer + flame * (1.0 - layer.a);
  }
  return flame;
}
`;
