import { startGlCanvas, uniformsOf } from "@/live/kit/glCanvas";

const LEVELS = [0.16, 0.36, 0.62, 0.92] as const;
export const LEVEL_COUNT = LEVELS.length;
/** Numbers a line takes: its middle, the way from there to its end, and how dark it is, as a level. */
export const LINE_FLOATS = 5;
const MAX_DPR = 1.5;

const VERTEX = `#version 300 es
layout(location = 0) in vec4 line;
layout(location = 1) in float level;
uniform vec2 resolution;
uniform float dpr;
out vec2 at;
flat out vec2 reach;
flat out float alpha;
const float LEVELS[${LEVEL_COUNT}] = float[](${LEVELS.join(", ")});
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  float extent = length(line.zw);
  vec2 along = line.zw / max(extent, 0.0001);
  reach = vec2(extent, 0.5) * dpr;
  at = corner * (reach + 1.0);
  alpha = LEVELS[int(level)];
  vec2 place = line.xy * dpr + along * at.x + vec2(-along.y, along.x) * at.y;
  gl_Position = vec4((place / resolution * 2.0 - 1.0) * vec2(1.0, -1.0), 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 at;
flat in vec2 reach;
flat in float alpha;
uniform vec3 ink;
out vec4 color;
void main() {
  vec2 cover = clamp(reach + 0.5 - abs(at), 0.0, 1.0);
  color = vec4(ink, 1.0) * alpha * cover.x * cover.y;
}`;

type Lines = {
  paint(lines: Float32Array, ink: string): void;
  stop(): void;
};

/** Draws thousands of short lines over `canvas`, sized to `stage`. `resize` runs for each size it takes, and must paint. */
export function startLines(canvas: HTMLCanvasElement, stage: HTMLElement, resize: (width: number, height: number) => void): Lines | undefined {
  let uniforms: Record<"resolution" | "dpr" | "ink", WebGLUniformLocation | null> | undefined;
  const surface = startGlCanvas(canvas, {
    maxDpr: MAX_DPR,
    depth: false,
    sizeFrom: stage,
    programs: { lines: [VERTEX, FRAGMENT] },
    build(gl, { lines }) {
      uniforms = uniformsOf(gl, lines, ["resolution", "dpr", "ink"]);
      gl.useProgram(lines);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      const stride = LINE_FLOATS * 4;
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0);
      gl.vertexAttribPointer(1, 1, gl.FLOAT, false, stride, 16);
      for (const location of [0, 1]) {
        gl.enableVertexAttribArray(location);
        gl.vertexAttribDivisor(location, 1);
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      return true;
    },
    resize: size => resize(size.width, size.height),
    lost: () => {},
  });
  if (!surface) return startFlatLines(canvas, stage, resize);
  const { gl } = surface;
  return {
    paint(lines, ink) {
      if (!surface.ready || !surface.size || !uniforms) return;
      const { pixelWidth, pixelHeight, dpr } = surface.size;
      const value = Number.parseInt(ink.slice(1), 16);
      gl.viewport(0, 0, pixelWidth, pixelHeight);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(uniforms.resolution, pixelWidth, pixelHeight);
      gl.uniform1f(uniforms.dpr, dpr);
      gl.uniform3f(uniforms.ink, (value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255);
      gl.bufferData(gl.ARRAY_BUFFER, lines, gl.STREAM_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lines.length / LINE_FLOATS);
    },
    stop: () => surface.dispose(),
  };
}

/** The same lines without WebGL. */
function startFlatLines(canvas: HTMLCanvasElement, stage: HTMLElement, resize: (width: number, height: number) => void): Lines | undefined {
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const observer = new ResizeObserver(([entry]) => {
    if (!entry) return;
    const { width, height } = entry.contentRect;
    const ratio = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    resize(width, height);
  });
  observer.observe(stage);
  return {
    paint(lines, ink) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.strokeStyle = ink;
      for (const [level, alpha] of LEVELS.entries()) {
        context.globalAlpha = alpha;
        context.beginPath();
        for (let at = 0; at < lines.length; at += LINE_FLOATS) {
          if (lines[at + 4] !== level) continue;
          const x = lines[at]!;
          const y = lines[at + 1]!;
          const dx = lines[at + 2]!;
          const dy = lines[at + 3]!;
          context.moveTo(x - dx, y - dy);
          context.lineTo(x + dx, y + dy);
        }
        context.stroke();
      }
    },
    stop: () => observer.disconnect(),
  };
}
