import type { GlStore } from "@/live/kit/glStore";

/** How many corners a shape that holds a circle has: enough to waste little round it, and few enough to draw as fast as a square. */
const CORNERS = 12;

/** Corners round a circle one across its radius, in the order of a strip that fills it. */
export const CORNER = /* glsl */ `
vec2 corner() {
  float turn = float((gl_VertexID + 1) / 2 * ((gl_VertexID & 1) * 2 - 1)) * ${((2 * Math.PI) / CORNERS).toFixed(6)};
  return vec2(cos(turn), sin(turn)) * ${(1 / Math.cos(Math.PI / CORNERS)).toFixed(6)};
}
`;

/** Covers a round map and leaves the corners of its texture as they are. */
export const DISC = /* glsl */ `#version 300 es
${CORNER}
void main() {
  gl_Position = vec4(corner() * 1.01, 0.0, 1.0);
}`;

/** Runs a program whose vertices are `CORNER`s. */
export function fillRound(gl: WebGL2RenderingContext, store: GlStore) {
  gl.bindVertexArray(store.empty);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, CORNERS);
}
