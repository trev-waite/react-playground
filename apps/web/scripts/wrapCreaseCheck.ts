import { checkedPage } from "./checkedPage.ts";
import { chromium } from "playwright";
import {
  boxCreases,
  boxLayout,
  boxPoint,
  envelopeCreases,
  envelopeLayout,
  envelopePoint,
  foldPoseAt,
  hemUniform,
  type FoldShape,
} from "../src/live/navigation/WrapScroll/fold.ts";
import { creaseMesh } from "../src/live/navigation/WrapScroll/mesh.ts";
import { BOX_VERTEX, ENVELOPE_VERTEX } from "../src/live/navigation/WrapScroll/shader.ts";
import { camera, type Frame } from "../src/live/navigation/WrapScroll/wrap.ts";

/**
 * Wrap Scroll's folded shapes cut their mesh along every crease, so a vertex on a crease has a copy in each piece it
 * borders, and each copy folds with its own piece. This runs the real vertex shaders in a browser, catching where
 * they write each vertex with transform feedback, and checks that a crease's copies land together, so the paper
 * never tears open along a fold, and that the shader folds the page where fold.ts says it does.
 */

const FRAMES: Frame[] = [
  { width: 1280, height: 860 },
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  // Short windows, whose long pages hem their bottom edge over and over.
  { width: 1360, height: 523 },
  { width: 1360, height: 333 },
  { width: 600, height: 600 },
];
// Through a long page's hems, then the tuck, where the box's gussets and back sheet fold over each other, and on to rest.
const MOMENTS = [0.1, 0.16, 0.3, 0.45, 0.52, 0.57, 0.58, 0.59, 0.64, 0.72, 0.8, 0.86, 0.93, 1];
// As the component cuts it.
const CELLS = 32;
// In page pixels, kept within a float's precision over the page's size.
const TORN = 0.05;
const DRIFT = 0.15;
const FOV = (38 * Math.PI) / 180;

/** One shape's mesh in one frame, and its folds at each moment; floats cross to the browser and back as base64. */
type Run = {
  shape: FoldShape;
  frame: Frame;
  turned: boolean;
  layout: number[];
  layout2: number[];
  hems: number[];
  folds: number[][];
  uv: string;
  key: string;
};

const encode = (values: Float32Array) => Buffer.from(values.buffer, values.byteOffset, values.byteLength).toString("base64");
const decode = (text: string) => {
  const bytes = Buffer.from(text, "base64");
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
};

function runs(): Run[] {
  const all: Run[] = [];
  for (const shape of ["box", "envelope"] as const) {
    for (const frame of FRAMES) {
      const cut = creaseMesh(frame, shape === "box" ? boxCreases(frame) : envelopeCreases(frame), CELLS);
      const box = boxLayout(frame);
      const envelope = envelopeLayout(frame);
      all.push({
        shape,
        frame,
        turned: shape === "box" ? box.turned : envelope.turned,
        layout: shape === "box" ? [box.width, box.height, box.depth, box.end] : [envelope.across, envelope.long, envelope.pocket, envelope.flap],
        layout2: shape === "box" ? [box.edge, box.tuck] : [envelope.corner, envelope.crease],
        hems: hemUniform(envelope),
        // Eight a moment, as the shaders' two vec4s take them; an envelope has four and one for each hem.
        folds: MOMENTS.map(moment => {
          const { folds } = foldPoseAt(shape, moment, frame, camera(frame, FOV).distance);
          return Array.from({ length: 8 }, (_, i) => folds[i] ?? 0);
        }),
        uv: encode(cut.uv),
        key: encode(cut.key),
      });
    }
  }
  return all;
}

const browser = await chromium.launch();
const failures: string[] = [];
try {
  const page = await checkedPage(browser);
  const all = runs();
  const placed = await page.evaluate(
    ({ all, sources }) => {
      const gl = document.createElement("canvas").getContext("webgl2");
      if (!gl) throw new Error("This browser has no WebGL2.");
      const fragment = `#version 300 es
precision highp float;
out vec4 color;
void main() { color = vec4(1.0); }`;
      const programs: Record<string, WebGLProgram> = {};
      for (const [shape, vertex] of Object.entries(sources)) {
        const program = gl.createProgram()!;
        for (const [type, source] of [
          [gl.VERTEX_SHADER, vertex],
          [gl.FRAGMENT_SHADER, fragment],
        ] as const) {
          const shader = gl.createShader(type)!;
          gl.shaderSource(shader, source);
          gl.compileShader(shader);
          if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`${shape}: ${gl.getShaderInfoLog(shader)}`);
          gl.attachShader(program, shader);
        }
        gl.transformFeedbackVaryings(program, ["vWorld"], gl.INTERLEAVED_ATTRIBS);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`${shape}: ${gl.getProgramInfoLog(program)}`);
        programs[shape] = program;
      }
      gl.enable(gl.RASTERIZER_DISCARD);
      const decode = (text: string) => new Float32Array(Uint8Array.from(atob(text), letter => letter.charCodeAt(0)).buffer);
      const encode = (values: Float32Array) => {
        const bytes = new Uint8Array(values.buffer);
        let text = "";
        for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
        return btoa(text);
      };
      return all.map(run => {
        const program = programs[run.shape]!;
        gl.useProgram(program);
        const at = (name: string) => gl.getUniformLocation(program, name);
        gl.uniform2f(at("uPage"), run.frame.width, run.frame.height);
        gl.uniform1f(at("uTurned"), run.turned ? 1 : 0);
        gl.uniform4f(at("uLayout"), run.layout[0]!, run.layout[1]!, run.layout[2]!, run.layout[3]!);
        gl.uniform4f(at("uLayout2"), run.layout2[0]!, run.layout2[1]!, 0, 0);
        gl.uniform4fv(at("uHems"), run.hems);
        // Placed where it was folded, so what comes back is the fold alone.
        gl.uniform1f(at("uScale"), 1);
        gl.uniformMatrix4fv(at("uCamera"), false, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
        const vertexArray = gl.createVertexArray();
        gl.bindVertexArray(vertexArray);
        const buffers = [gl.createBuffer(), gl.createBuffer()];
        const uv = decode(run.uv);
        for (const [location, data] of [uv, decode(run.key)].entries()) {
          gl.bindBuffer(gl.ARRAY_BUFFER, buffers[location]!);
          gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
          gl.enableVertexAttribArray(location);
          gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
        }
        const count = uv.length / 2;
        const out = gl.createBuffer();
        gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, out);
        gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, count * 12, gl.STREAM_READ);
        const placed = run.folds.map(folds => {
          gl.uniform4fv(at("uFolds"), folds.slice(0, 4));
          gl.uniform4fv(at("uFolds2"), folds.slice(4, 8));
          gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, out);
          gl.beginTransformFeedback(gl.POINTS);
          gl.drawArrays(gl.POINTS, 0, count);
          gl.endTransformFeedback();
          gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
          const world = new Float32Array(count * 3);
          gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, out);
          gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, world);
          return encode(world);
        });
        gl.deleteBuffer(out);
        for (const buffer of buffers) gl.deleteBuffer(buffer);
        gl.deleteVertexArray(vertexArray);
        return placed;
      });
    },
    { all, sources: { box: BOX_VERTEX, envelope: ENVELOPE_VERTEX } },
  );

  for (const [index, run] of all.entries()) {
    const uv = decode(run.uv);
    const key = decode(run.key);
    for (const [step, moment] of MOMENTS.entries()) {
      const world = decode(placed[index]![step]!);
      const folds = run.folds[step]!;
      const name = `${run.shape} in ${run.frame.width}×${run.frame.height} at ${moment}`;
      const copies = new Map<string, number[]>();
      let torn = 0;
      let drift = 0;
      let lost = 0;
      for (let vertex = 0; vertex < uv.length / 2; vertex++) {
        const [u, v, ku, kv] = [uv[2 * vertex]!, uv[2 * vertex + 1]!, key[2 * vertex]!, key[2 * vertex + 1]!];
        const [x, y, z] = [world[3 * vertex]!, world[3 * vertex + 1]!, world[3 * vertex + 2]!];
        const { width, height } = run.frame;
        const fold = run.shape === "box" ? boxPoint : envelopePoint;
        const expected = fold((u - 0.5) * width, (0.5 - v) * height, folds, run.frame, [(ku - 0.5) * width, (0.5 - kv) * height]);
        if (![x, y, z, expected.x, expected.y, expected.z].every(Number.isFinite)) {
          lost++;
          continue;
        }
        drift = Math.max(drift, Math.hypot(x - expected.x, y - expected.y, z - expected.z));
        const at = `${u} ${v}`;
        const first = copies.get(at);
        if (first) torn = Math.max(torn, Math.hypot(x - first[0]!, y - first[1]!, z - first[2]!));
        else copies.set(at, [x, y, z]);
      }
      if (lost > 0) failures.push(`${name}, ${lost} vertices fold to a place that is not a finite number.`);
      if (torn > TORN) failures.push(`${name}, two copies of a crease vertex land ${torn.toFixed(3)} px apart.`);
      if (drift > DRIFT) failures.push(`${name}, the shader folds a point ${drift.toFixed(3)} px from where fold.ts does.`);
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`Wrap Scroll's folds on the GPU:\n${failures.map(line => `  ${line}`).join("\n")}`);
  process.exit(1);
}
console.log(`Wrap Scroll's box and envelope fold on the GPU as fold.ts does, every crease closed, in ${FRAMES.length} frames at ${MOMENTS.length} moments.`);
