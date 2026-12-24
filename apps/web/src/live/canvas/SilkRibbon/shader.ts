import { NODES } from "./cloth";

export const FILAMENTS = 46;
/** Pieces each stretch between two points is drawn in, so the filaments curve. */
const PIECES = 4;
export const VERTICES = ((NODES - 1) * PIECES + 1) * 2;

/**
 * One instance is one filament: a hairline run along the ribbon at its own place across it, through the same points for
 * all of them. `uPlace` holds each point and the direction across the ribbon there; `uForm` how wide the ribbon shows,
 * how far its middle bows, and how brightly it is lit.
 */
export const FILAMENT_VERTEX = `#version 300 es
precision highp float;
uniform vec4 uPlace[${NODES}];
uniform vec3 uForm[${NODES}];
uniform vec2 uSize;
uniform float uHalf;
uniform float uDpr;
out float vSide;
out float vLight;

vec2 pointAt(int index, float across) {
  vec4 place = uPlace[index];
  return place.xy + place.zw * (across * uForm[index].x + (1.0 - across * across) * uForm[index].y);
}

void main() {
  float along = float(gl_VertexID >> 1) / ${PIECES}.0;
  int from = min(int(along), ${NODES - 2});
  float t = along - float(from);
  float across = float(gl_InstanceID) / ${FILAMENTS - 1}.0 * 2.0 - 1.0;
  vec2 a = pointAt(max(from - 1, 0), across);
  vec2 b = pointAt(from, across);
  vec2 c = pointAt(from + 1, across);
  vec2 d = pointAt(min(from + 2, ${NODES - 1}), across);
  vec2 bend = 2.0 * a - 5.0 * b + 4.0 * c - d;
  vec2 snap = 3.0 * (b - c) + d - a;
  vec2 at = b + 0.5 * t * (c - a + t * (bend + t * snap));
  vec2 heading = 0.5 * (c - a + t * (2.0 * bend + 3.0 * t * snap));
  vec2 normal = vec2(-heading.y, heading.x) / max(length(heading), 1e-4);

  float side = float(gl_VertexID & 1) * 2.0 - 1.0;
  float reach = uHalf + 0.75 / uDpr;
  vSide = side * reach * uDpr;
  // Each filament stops a little short of the end, by its own amount, so the ribbon frays instead of being cut.
  float length = 0.78 + 0.22 * pow(fract(float(gl_InstanceID) * 0.618034), 0.6);
  float reached = along / ${NODES - 1}.0;
  vLight = mix(uForm[from].z, uForm[from + 1].z, t) * (1.0 - smoothstep(length - 0.1, length, reached));
  vec2 clip = (at + normal * side * reach) / uSize * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

export const FILAMENT_FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 uColor;
uniform float uHalf;
uniform float uDpr;
in float vSide;
in float vLight;
out vec4 color;

void main() {
  float cover = clamp(uHalf * uDpr + 0.5 - abs(vSide), 0.0, 1.0) * vLight;
  color = vec4(uColor, 1.0) * cover;
}`;

export const UNIFORMS = ["uPlace", "uForm", "uSize", "uHalf", "uDpr", "uColor"] as const;
