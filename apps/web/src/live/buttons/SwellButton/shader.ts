/**
 * The label is ink that bleeds: each level is the word blurred wider, and lowering the cut through it
 * fattens the letters, bridges them, and rounds them into one pool, which then takes the button's shape.
 * The flood starts where the button was pressed and runs outward, so every pixel has its own progress;
 * a drifting noise keeps the front ragged, and the ink darkens a little where it is still wet at the edge.
 */
export const SWELL_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2DArray;

uniform sampler2D uSharp;
uniform sampler2DArray uLevels;
uniform float uLevelCount;
uniform float uCuts[6];
uniform float uPooledAt;
uniform vec2 uSize;
uniform float uCorner;
uniform float uDpr;
uniform float uProgress;
uniform vec2 uOrigin;
uniform float uReach;
uniform float uSpread;
uniform float uTime;
uniform float uGrain;
uniform float uFillSoftness;
uniform vec3 uColor;
uniform vec3 uWetColor;

out vec4 outColor;

float button(vec2 p, vec2 extent, float corner) {
  vec2 q = abs(p) - extent + corner;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
}

float level(vec2 uv, float index) {
  return index < 0.5 ? texture(uSharp, uv).r : texture(uLevels, vec3(uv, index - 1.0)).r;
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float ragged(vec2 p) {
  return noise(p) * 0.65 + noise(p * 2.3 + 7.1) * 0.28 + noise(p * 5.1 - 3.7) * 0.07 - 0.5;
}

float cutAt(float blur) {
  int below = int(min(floor(blur), uLevelCount - 1.0));
  return mix(uCuts[below], uCuts[below + 1], blur - float(below));
}

void main() {
  vec2 css = vec2(gl_FragCoord.x, uSize.y * uDpr - gl_FragCoord.y) / uDpr;
  vec2 uv = css / uSize;
  float local = clamp(uProgress * (1.0 + uSpread) - uSpread * distance(css, uOrigin) / uReach, 0.0, 1.0);
  float blur = uLevelCount * min(1.0, local / uPooledAt);
  float below = floor(blur);
  float ink = mix(level(uv, below), level(uv, min(below + 1.0, uLevelCount)), blur - below);
  float edge = button(css - uSize * 0.5, uSize * 0.5, uCorner);
  float fill = smoothstep(0.4, 1.0, local);
  float wet = sin(3.14159265 * local);
  float g = mix(ink - cutAt(blur), -edge / uFillSoftness, fill);
  g += ragged(css / uGrain + vec2(uTime * 0.35, -uTime * 0.22)) * 0.15 * wet;
  float width = max(fwidth(g), 1e-4);
  float inside = clamp(0.5 + g / width, 0.0, 1.0);
  float cover = min(inside, clamp(0.5 - edge * uDpr, 0.0, 1.0));
  float rim = wet * (1.0 - smoothstep(0.0, 3.0 * uDpr, g / width));
  vec3 color = mix(uColor, uWetColor, rim * 0.85);
  outColor = vec4(color * cover, cover);
}`;
