const PROJECT = `
uniform vec2 uSize;
uniform float uFocal;

vec2 toScreen(vec3 point) {
  vec2 center = uSize * 0.5;
  return center + (point.xy - center) * (uFocal / (uFocal - point.z));
}

vec2 toClip(vec2 screen) {
  return vec2(screen.x / uSize.x * 2.0 - 1.0, 1.0 - screen.y / uSize.y * 2.0);
}
`;

export const CLOTH_VERTEX = `#version 300 es
in vec3 aPosition;
in vec3 aNormal;
in vec2 aUv;
in vec2 aFlow;
uniform float uDepth;
out vec3 vNormal;
out vec2 vUv;
out vec2 vFlow;
out float vHeight;
${PROJECT}
void main() {
  gl_Position = vec4(toClip(toScreen(aPosition)), 0.5 - aPosition.z / uDepth, 1.0);
  vNormal = aNormal;
  vUv = aUv;
  vFlow = aFlow;
  vHeight = aPosition.z;
}`;

export const CLOTH_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec2 vUv;
in vec2 vFlow;
in float vHeight;
uniform vec3 uDeep;
uniform vec3 uMidA;
uniform vec3 uMidB;
uniform vec3 uHigh;
uniform vec3 uUnder;
uniform float uReach;
uniform float uHem;
out vec4 outColor;

const vec3 LIGHT = normalize(vec3(-0.42, -0.58, 0.7));
const vec3 RIGHTWARD = vec3(1.0, 0.42, 0.62);
const vec3 DOWNWARD = vec3(1.0, 0.8, 0.34);
const vec3 LEFTWARD = vec3(0.66, 0.5, 1.0);
const vec3 UPWARD = vec3(0.42, 0.72, 1.0);

vec3 heading(vec2 flow) {
  float turn = fract(atan(flow.y, flow.x) / 6.2831853) * 4.0;
  float f = smoothstep(0.0, 1.0, fract(turn));
  if (turn < 1.0) return mix(RIGHTWARD, DOWNWARD, f);
  if (turn < 2.0) return mix(DOWNWARD, LEFTWARD, f);
  if (turn < 3.0) return mix(LEFTWARD, UPWARD, f);
  return mix(UPWARD, RIGHTWARD, f);
}

void main() {
  vec3 normal = normalize(vNormal);
  float underside = step(normal.z, 0.0);
  normal *= normal.z < 0.0 ? -1.0 : 1.0;
  float diffuse = dot(normal, LIGHT) - LIGHT.z;
  diffuse = sign(diffuse) * max(abs(diffuse) - 0.035, 0.0);
  float t = clamp(0.5 + diffuse * 1.1 + vHeight / uReach * 0.1, 0.0, 1.0);
  vec3 mid = mix(uMidA, uMidB, smoothstep(0.1, 0.9, (vUv.x + vUv.y) * 0.5));
  mid = mix(mid, uUnder, underside);
  vec3 color = t < 0.5 ? mix(uDeep, mid, t * 2.0) : mix(mid, uHigh, (t - 0.5) * 2.0);
  float moving = smoothstep(30.0, 700.0, length(vFlow));
  color = mix(color, heading(vFlow) * (0.5 + 0.62 * t), moving * 0.62);
  vec2 edge = min(vUv, 1.0 - vUv);
  float inside = min(edge.x, edge.y);
  color *= mix(0.93, 1.0, smoothstep(0.0, 0.018, inside));
  color = mix(color, uDeep, uHem * (1.0 - smoothstep(0.004, 0.012, inside)));
  outColor = vec4(color, 1.0);
}`;

export const SHADOW_VERTEX = `#version 300 es
in vec3 aPosition;
uniform float uReach;
out float vStrength;
out float vSoft;
${PROJECT}
void main() {
  vec2 floorPoint = aPosition.xy + vec2(0.42, 0.62) * aPosition.z * 0.55;
  gl_Position = vec4(toClip(floorPoint), 0.0, 1.0);
  float rise = clamp(aPosition.z / uReach, 0.0, 1.0);
  vStrength = mix(0.2, 0.5, smoothstep(0.0, 0.08, rise)) * (1.0 - 0.55 * rise);
  vSoft = rise;
}`;

export const SHADOW_FRAGMENT = `#version 300 es
precision highp float;
in float vStrength;
in float vSoft;
out vec4 outColor;
void main() {
  outColor = vec4(vStrength, vSoft, 0.0, 1.0);
}`;

export const SOFTEN_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uShadow;
uniform vec2 uTarget;
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uTarget;
  vec2 center = texture(uShadow, uv).rg;
  float radius = mix(0.004, 0.03, center.g);
  vec2 aspect = vec2(uTarget.y / uTarget.x, 1.0) * radius;
  float sum = 0.0;
  float weight = 0.0;
  for (int i = 0; i < 16; i++) {
    float angle = float(i) * 2.39996;
    float reach = sqrt((float(i) + 0.5) / 16.0);
    float w = 1.0 - reach * 0.5;
    sum += texture(uShadow, uv + vec2(cos(angle), sin(angle)) * reach * aspect).r * w;
    weight += w;
  }
  outColor = vec4(sum / weight, 0.0, 0.0, 1.0);
}`;

export const SHADE_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uSoft;
uniform vec2 uCanvas;
uniform float uStrength;
out vec4 outColor;

void main() {
  outColor = vec4(0.0, 0.0, 0.0, texture(uSoft, gl_FragCoord.xy / uCanvas).r * uStrength);
}`;
