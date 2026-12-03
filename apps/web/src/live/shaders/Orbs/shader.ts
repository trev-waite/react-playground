export const ORBS_FRAGMENT = `#version 300 es
precision highp float;

uniform vec2 uSize;
uniform float uDpr;
uniform vec4 uOrbA;
uniform vec4 uOrbB;
uniform vec2 uAlong;
uniform float uRadius;
uniform float uBlend;
uniform vec2 uBlurA;
uniform vec2 uBlurB;
uniform int uSamples;
uniform vec3 uGround;
/** Which orb the arrow keys move, 0 or 1, and how strongly to ring it: 1 while the keyboard has focus. */
uniform vec2 uFocus;

out vec4 outColor;

const vec2 LIGHT_FROM = vec2(0.4, 0.92);
vec2 centerA;
vec2 centerB;

float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

float blob(vec2 p, vec2 center, vec2 axis, float along) {
  vec2 d = p - center;
  vec2 local = vec2(dot(d, axis), dot(d, vec2(-axis.y, axis.x))) * vec2(1.0 / along, along);
  return (length(local) - uRadius) * min(along, 1.0 / along);
}

vec3 blobWithSlope(vec2 p, vec2 center, vec2 axis, float along) {
  vec2 d = p - center;
  vec2 scale = vec2(1.0 / along, along);
  vec2 local = vec2(dot(d, axis), dot(d, vec2(-axis.y, axis.x))) * scale;
  float reach = max(length(local), 1e-4);
  float squash = min(along, 1.0 / along);
  vec2 slope = local * scale / reach;
  return vec3(reach - uRadius, axis * slope.x + vec2(-axis.y, axis.x) * slope.y) * squash;
}

float field(vec2 p) {
  return smin(blob(p, centerA, uOrbA.zw, uAlong.x), blob(p, centerB, uOrbB.zw, uAlong.y), uBlend);
}

vec3 fieldWithSlope(vec2 p) {
  vec3 a = blobWithSlope(p, centerA, uOrbA.zw, uAlong.x);
  vec3 b = blobWithSlope(p, centerB, uOrbB.zw, uAlong.y);
  float h = max(uBlend - abs(a.x - b.x), 0.0) / uBlend;
  float towardA = a.x < b.x ? 1.0 - h * 0.5 : h * 0.5;
  return vec3(min(a.x, b.x) - h * h * uBlend * 0.25, mix(b.yz, a.yz, towardA));
}

/** A dark, clear body: all of its light gathers toward the edge, a little more from above. */
vec3 shade(vec2 p) {
  vec3 surface = fieldWithSlope(p);
  float cover = clamp(0.5 - surface.x * uDpr, 0.0, 1.0);
  if (cover <= 0.0) return uGround;
  float inward = 1.0 - clamp(-surface.x / uRadius, 0.0, 1.0);
  float edge = 1.0 - sqrt(1.0 - inward * inward);
  float above = dot(surface.yz * inward, -LIGHT_FROM);
  float light = 0.02 + (pow(edge, 1.7) * 0.36 + pow(edge, 4.5) * 0.85) * (0.92 + 0.2 * above);
  return mix(uGround, vec3(light), cover);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y * uDpr - gl_FragCoord.y) / uDpr;
  centerA = uOrbA.xy;
  centerB = uOrbB.xy;
  float reach = 8.0 + max(length(uBlurA), length(uBlurB)) * 0.5;
  if (field(p) > reach) {
    outColor = vec4(uGround, 1.0);
    return;
  }
  vec3 sum = vec3(0.0);
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  for (int i = 0; i < 8; i++) {
    if (i >= uSamples) break;
    float t = uSamples > 1 ? (float(i) + jitter) / float(uSamples) - 0.5 : 0.0;
    centerA = uOrbA.xy - uBlurA * t;
    centerB = uOrbB.xy - uBlurB * t;
    sum += shade(p);
  }
  vec3 color = sum / float(max(uSamples, 1)) + (jitter - 0.5) / 255.0;
  if (uFocus.y > 0.0) {
    bool first = uFocus.x < 0.5;
    centerA = uOrbA.xy;
    centerB = uOrbB.xy;
    float gap = first ? blob(p, centerA, uOrbA.zw, uAlong.x) : blob(p, centerB, uOrbB.zw, uAlong.y);
    float ring = 1.0 - smoothstep(0.6, 1.4, abs(gap - 6.0));
    color = mix(color, vec3(1.0), ring * step(0.0, field(p)) * uFocus.y * 0.85);
  }
  outColor = vec4(color, 1.0);
}
`;
