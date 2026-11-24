import { WGSL_HASH, WGSL_NOISE } from "@/gpu";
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
  grain: array<vec4f, ${MAX_FRONTS}>,
}

@group(0) @binding(0) var<uniform> params: HeatParams;
@group(0) @binding(1) var glyphMask: texture_2d<f32>;
@group(0) @binding(2) var glyphSampler: sampler;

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

fn heatAt(p: vec2f, box: vec4f, front: vec4f, grain: vec4f) -> vec4f {
  let dpr = params.dpr;
  if (any(p < box.xy - 19.0 * dpr) || any(p >= box.zw + 19.0 * dpr)) { return vec4f(0.0); }

  let local = (p - front.xy) / dpr;
  let time = params.time;
  let seed = grain.x;
  let shape = local / max(18.0, grain.y) * 3.7 + vec2f(seed, seed * 0.618);
  let warp = vec2f(valueNoise(shape * 0.82 + 11.7), valueNoise(shape * 0.93 + 93.1)) - 0.5;
  let cells = fbm(shape + warp * 0.87);
  let distance = length(vec2f(local.x * 1.24, local.y * select(1.49, 0.73, local.y < 0.0)));
  let warped = distance + (cells - 0.44) * min(distance * 0.34, grain.y * 0.21);
  let turbulence = valueNoise(local / vec2f(8.1, 10.5) + vec2f(seed * 2.8 - time * 4.1, time * 10.4));
  let ripples = valueNoise(local / 3.9 + vec2f(time * 4.0, seed + time * 10.2));
  let wick = smoothstep(0.0, 9.0, distance);
  let phase = front.z - warped + (turbulence * 3.0 + ripples * 1.35 - 2.15) * wick;
  let fade = 1.0 - smoothstep(0.94, 1.0, front.w);
  let rawInk = mix(vec3f(0.129, 0.106, 0.086), vec3f(0.9255, 0.8941, 0.8392), params.dark);
  if (phase < -13.0) {
    let coverage = ink(p, box);
    return vec4f(rawInk * coverage, coverage);
  }
  if (phase > 16.0) { return vec4f(0.0); }

  let fibre = valueNoise(local / vec2f(3.8, 3.2) + seed * 3.13);
  let crack = valueNoise(vec2f(local.x * 0.54 + local.y * 0.19, local.y * 0.53) + seed);
  let charTail = phase + (fibre - 0.5) * 2.6 + (crack - 0.5) * 2.2;
  let fold = smoothstep(3.3, 8.8, phase);
  let curled = fold * vec2f((fibre - 0.5) * 2.4, 0.35 + crack * 0.95);
  let haze = vec2f(turbulence - 0.52, ripples - 0.55) * (1.3 * exp(-abs(phase + 1.4) * 0.32));
  let coverage = ink(p + (curled + haze) * dpr, box);
  let chip = mix(1.0, smoothstep(0.24, 0.49, crack), smoothstep(6.8, 9.7, phase));
  let erosion = (1.0 - smoothstep(8.4, 12.4, charTail)) * chip;
  let ashBrown = mix(vec3f(0.17, 0.093, 0.052), vec3f(0.24, 0.128, 0.065), params.dark);
  let coal = mix(rawInk, ashBrown, smoothstep(-2.7, 0.0, phase));
  let crust = mix(vec3f(0.46, 0.29, 0.16), vec3f(0.66, 0.39, 0.20), params.dark);
  let scorched = mix(coal, crust, smoothstep(4.5, 8.5, phase) * (0.42 + fibre * 0.54));
  let frontLight = smoothstep(-1.9, -0.22, phase) * (1.0 - smoothstep(1.5, 5.6, phase));
  let heatPhase = phase + 0.4 - turbulence * 1.12;
  let solid = mix(scorched, heatColor(heatPhase), frontLight);
  let alpha = coverage * erosion * fade;

  var glow = 0.0;
  if (phase > -13.0 && phase < 10.0) {
    let w = (turbulence - 0.5) * 1.8;
    let near = ink(p + vec2f(w, 2.5) * dpr, box);
    let rising = ink(p + vec2f(w * 1.75, 5.8) * dpr, box) * 0.25;
    let shoulders = (ink(p + vec2f(-3.2, 2.4) * dpr, box) + ink(p + vec2f(3.2, 2.4) * dpr, box)) * 0.25;
    let wide = (ink(p + vec2f(-5.9, 3.9) * dpr, box) + ink(p + vec2f(5.9, 3.9) * dpr, box)) * 0.12;
    let inner = (ink(p + vec2f(-1.8, -0.9) * dpr, box) + ink(p + vec2f(1.8, -0.9) * dpr, box)) * 0.14;
    let spread = max(coverage * 0.27, near * 0.44 + rising + shoulders + wide + inner);
    let radiance = (phase + 2.5) / (4.8 + turbulence * 2.4);
    let plume = (0.54 + 0.63 * turbulence) * (0.80 + ripples * 0.34);
    glow = min(0.79, spread * exp(-radiance * radiance) * plume) * fade;
  }

  let amber = mix(vec3f(1.0, 0.61, 0.13), vec3f(1.0, 0.42, 0.075), params.dark);
  let ambient = mix(amber, vec3f(1.0, 0.74, 0.27), turbulence * 0.55);
  return vec4f(solid * alpha + ambient * glow * (1.0 - alpha), alpha + glow * (1.0 - alpha));
}

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let p = uv * params.resolution;
  var flame = vec4f(0.0);
  for (var index = 0u; index < params.count; index++) {
    let layer = heatAt(p, params.bounds[index], params.fronts[index], params.grain[index]);
    flame = layer + flame * (1.0 - layer.a);
  }
  return flame;
}
`;
