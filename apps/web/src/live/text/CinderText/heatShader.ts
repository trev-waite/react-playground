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
  if (any(p < box.xy - 14.0 * dpr) || any(p >= box.zw + 14.0 * dpr)) { return vec4f(0.0); }

  let local = (p - front.xy) / dpr;
  let time = params.time;
  let seed = grain.x;
  let shape = local / max(18.0, grain.y) * 3.7 + vec2f(seed, seed * 0.618);
  let warp = vec2f(valueNoise(shape * 0.82 + 11.7), valueNoise(shape * 0.93 + 93.1)) - 0.5;
  let cells = fbm(shape + warp * 0.87);
  let distance = length(local);
  let warped = distance + (cells - 0.44) * min(distance * 0.34, grain.y * 0.21);
  let turbulence = valueNoise(local / 8.1 + vec2f(seed * 2.8 - time * 5.1, time * 8.4));
  let ripples = valueNoise(local / 3.9 + vec2f(time * 4.0, seed + time * 10.2));
  let wick = smoothstep(0.0, 9.0, distance);
  let phase = front.z - warped + (turbulence * 3.0 + ripples * 1.35 - 2.15) * wick;
  let fade = 1.0 - smoothstep(0.94, 1.0, front.w);
  let rawInk = mix(vec3f(0.129, 0.106, 0.086), vec3f(0.9255, 0.8941, 0.8392), params.dark);
  if (phase < -13.0) {
    let coverage = ink(p, box);
    return vec4f(rawInk * coverage, coverage);
  }
  if (phase > 25.0) { return vec4f(0.0); }

  let fibre = valueNoise(local * vec2f(0.24, 0.16) + seed * 3.13);
  let crack = valueNoise(vec2f(local.x * 0.59 + local.y * 0.16, local.y * 0.22) + seed);
  let charTail = phase + (fibre - 0.5) * 5.0 + (crack - 0.5) * 2.6;
  let curled = smoothstep(7.0, 20.0, phase) * vec2f(1.8 * (fibre - 0.5), 3.15 * crack);
  let haze = vec2f(turbulence - 0.52, ripples - 0.55) * (1.7 * exp(-abs(phase + 1.4) * 0.32));
  let coverage = ink(p + (curled + haze) * dpr, box);
  let chip = mix(1.0, smoothstep(0.24, 0.55, crack), smoothstep(10.0, 17.0, phase));
  let erosion = (1.0 - smoothstep(13.3, 21.1, charTail)) * chip;
  let ashBrown = mix(vec3f(0.20, 0.116, 0.07), vec3f(0.32, 0.175, 0.103), params.dark);
  let coal = mix(rawInk, ashBrown, smoothstep(-3.1, 0.0, phase));
  let crust = mix(vec3f(0.36, 0.25, 0.164), vec3f(0.53, 0.34, 0.23), params.dark);
  let scorched = mix(coal, crust, smoothstep(7.2, 15.8, phase) * (0.46 + fibre * 0.52));
  let frontLight = smoothstep(-1.8, -0.12, phase) * (1.0 - smoothstep(4.2, 9.5, phase));
  let heatPhase = phase + 0.5 - turbulence * 0.9;
  let solid = mix(scorched, heatColor(heatPhase), frontLight);
  let alpha = coverage * erosion * fade;

  var glow = 0.0;
  if (phase > -12.0 && phase < 15.0) {
    let dx = vec2f(2.7 * dpr, 0.0);
    let dy = vec2f(0.0, 2.7 * dpr);
    let near = (ink(p + dx, box) + ink(p - dx, box) + ink(p + dy, box) + ink(p - dy, box)) * 0.25;
    let diagonal = (ink(p + dx + dy, box) + ink(p + dx - dy, box) + ink(p - dx + dy, box) + ink(p - dx - dy, box)) * 0.25;
    let spread = max(coverage * 0.21, near * 0.80 + diagonal * 0.30);
    let radiance = (phase - 0.9) / (4.2 + turbulence * 1.6);
    glow = spread * exp(-radiance * radiance) * (0.33 + 0.25 * turbulence) * fade;
  }

  let ambient = mix(vec3f(0.93, 0.31, 0.09), vec3f(1.0, 0.54, 0.18), clamp(turbulence, 0.0, 1.0));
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
