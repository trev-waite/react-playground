import { uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import type { GlStore } from "@/live/kit/glStore";
import { STROKE_FLOATS } from "./outline";

/** Draws each stroke of an outline as a line with soft sides. `mark` is the stroke's own number; `uv` is the picture's. */
export const STROKE_VERTEX = `#version 300 es
layout(location=0) in vec4 ends;
layout(location=1) in vec4 look;
uniform vec2 size;
uniform vec2 center;
uniform float dpr;
out float across;
out float bright;
out float mark;
out vec2 uv;
flat out float halfWidth;
void main(){
  vec2 a=ends.xy*dpr,b=ends.zw*dpr;
  vec2 run=b-a;
  vec2 way=run/max(length(run),1e-4);
  vec2 side=vec2(-way.y,way.x);
  float t=float(gl_VertexID&1),s=float(gl_VertexID>>1)*2.-1.;
  halfWidth=.5*look.w*max(dpr,1.);
  float pad=halfWidth+1.;
  vec2 p=mix(a,b,t)+way*(t*2.-1.)*.5+side*s*pad;
  across=s*pad;
  bright=mix(look.y,look.z,t);
  mark=look.x;
  gl_Position=vec4((p+center)/(.5*size)-1.,0.,1.);
  uv=gl_Position.xy*.5+.5;
}`;

/** For a box nothing bends or hides: plain lines in the card's ink. */
export const INK_FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 ink;
in float across;
in float bright;
flat in float halfWidth;
out vec4 result;
void main(){
  float cover=clamp(halfWidth+.5-abs(across),0.,1.)*min(1.,bright);
  result=vec4(ink*cover,cover);
}`;

/** Holds an outline's strokes on the GPU. Its `draw` needs a program with STROKE_VERTEX in use. */
export function createStrokes(gl: WebGL2RenderingContext, store: GlStore, program: WebGLProgram) {
  const at = uniformsOf(gl, program, ["size", "center", "dpr"]);
  const buffer = store.buffer();
  const array = store.array();
  gl.bindVertexArray(array);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const location of [0, 1]) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 4, gl.FLOAT, false, STROKE_FLOATS * 4, location * 16);
    gl.vertexAttribDivisor(location, 1);
  }
  let data = new Float32Array(0);
  return {
    draw(strokes: readonly number[], size: CanvasSize, center: readonly [number, number]) {
      if (strokes.length === 0) return;
      if (data.length < strokes.length) data = new Float32Array(Math.ceil(strokes.length * 1.5));
      data.set(strokes);
      gl.uniform2f(at.size, size.pixelWidth, size.pixelHeight);
      gl.uniform2f(at.center, (center[0] * size.pixelWidth) / size.width, (center[1] * size.pixelHeight) / size.height);
      gl.uniform1f(at.dpr, size.pixelWidth / size.width);
      gl.bindVertexArray(array);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW, 0, strokes.length);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, strokes.length / STROKE_FLOATS);
    },
  };
}
