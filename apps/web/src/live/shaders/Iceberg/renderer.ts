import { FULLSCREEN_VERTEX, uniformsOf } from "@/live/kit/glCanvas";
import { createStore, linkPrograms, type Target } from "@/live/kit/glStore";
import { outlineBox, type Box } from "@/live/kit/MeasuredBox/outline";
import { shareOf, type Frame, type Painter } from "@/live/kit/MeasuredBox/startBox";
import { createStrokes, INK_FRAGMENT, STROKE_VERTEX } from "@/live/kit/MeasuredBox/strokes";
import { rowsOf, type Body } from "./floating";
import { CELLS, type Sea } from "./sea";
import { LAY_FRAGMENT, NOISE, SEA, SLOTS, TRACE_FRAGMENT } from "./shaders";
import { GRID, type Shape } from "./shape";

const SOURCES = {
  trace: [FULLSCREEN_VERTEX, TRACE_FRAGMENT],
  lay: [FULLSCREEN_VERTEX, LAY_FRAGMENT],
  stroke: [STROKE_VERTEX, INK_FRAGMENT],
} as const;

const INK = [0.84, 0.91, 0.95] as const;
/** Most pixels to trace, before frames that come late lower it, and most to each CSS pixel each way. */
const MOST_PIXELS = 1_150_000;
const SHARPEST = 2;

/** `melted` is how far its surface has drawn in. */
type IceScene = { bodies: readonly ((Body & { melted: number }) | null)[]; sea: Sea; seconds: () => number };

const soft = (t: number) => t * t * (3 - 2 * t);

/** Noise that tiles, in four kinds, each a few octaves of blurred dice. Yields after each octave. */
function* tiledNoise(): Generator<undefined, Uint8Array, undefined> {
  const out = new Uint8Array(NOISE ** 3 * 4);
  let state = 20261228;
  const dice = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const sum = new Float32Array(NOISE ** 3);
  for (let kind = 0; kind < 4; kind++) {
    sum.fill(0);
    let weight = 1;
    for (const cells of [4, 8, 16]) {
      const knots = Float32Array.from({ length: cells ** 3 }, dice);
      const wide = NOISE / cells;
      let to = 0;
      for (let k = 0; k < NOISE; k++) {
        const c = Math.floor(k / wide);
        const w = soft((k % wide) / wide);
        for (let j = 0; j < NOISE; j++) {
          const b = Math.floor(j / wide);
          const v = soft((j % wide) / wide);
          for (let i = 0; i < NOISE; i++, to++) {
            const a = Math.floor(i / wide);
            const u = soft((i % wide) / wide);
            const row = (j: number, k: number) => {
              const from = cells * ((j % cells) + cells * (k % cells));
              return knots[from + a]! * (1 - u) + knots[from + ((a + 1) % cells)]! * u;
            };
            sum[to] = sum[to]! + weight * ((row(b, c) * (1 - v) + row(b + 1, c) * v) * (1 - w) + (row(b, c + 1) * (1 - v) + row(b + 1, c + 1) * v) * w);
          }
        }
      }
      weight *= 0.55;
      yield;
    }
    let least = Infinity;
    let most = -Infinity;
    for (const value of sum) {
      least = Math.min(least, value);
      most = Math.max(most, value);
    }
    for (let i = 0; i < sum.length; i++) out[i * 4 + kind] = Math.round(((sum[i]! - least) / (most - least)) * 255);
  }
  return out;
}

export function* buildRenderer(gl: WebGL2RenderingContext, box: Box, { bodies, sea, seconds }: IceScene): Generator<undefined, Painter | null, undefined> {
  if (gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) < GRID * SLOTS) return null;
  const programs = yield* linkPrograms(gl, SOURCES);
  if (!programs) return null;
  const rough = yield* tiledNoise();
  const store = createStore(gl, programs);
  const slots = Array.from({ length: SLOTS }, (_, slot) => uniformsOf(gl, programs.trace, [`turn${slot}`, `place${slot}`, `heart${slot}`, `snow${slot}`]));
  const at = {
    trace: uniformsOf(gl, programs.trace, ["center", "scale", "size", "toward", "right", "up", "distant", "seconds", "ice", "noise", "sea"]),
    lay: uniformsOf(gl, programs.lay, ["picture", "size"]),
    stroke: uniformsOf(gl, programs.stroke, ["ink"]),
  };
  const lines = createStrokes(gl, store, programs.stroke);

  const ice = store.block(gl.CLAMP_TO_EDGE);
  gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RG16F, GRID, GRID, GRID * SLOTS);
  const noise = store.block(gl.REPEAT);
  gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGBA8, NOISE, NOISE, NOISE);
  gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, NOISE, NOISE, NOISE, gl.RGBA, gl.UNSIGNED_BYTE, rough);
  const waves = store.texture(gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG16F, CELLS, CELLS);
  yield;

  /** The shape each part of the block holds. */
  const held: (Shape | null)[] = Array.from({ length: SLOTS }, () => null);
  let picture: Target | null = null;

  function fit(width: number, height: number): Target {
    if (picture?.width === width && picture.height === height) return picture;
    if (picture) store.release(picture);
    picture = store.target(width, height, gl.RGBA8);
    return picture;
  }

  function send() {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, ice);
    for (let slot = 0; slot < SLOTS; slot++) {
      const shape = bodies[slot]?.shape ?? null;
      if (!shape || held[slot] === shape) continue;
      gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, slot * GRID, GRID, GRID, GRID, gl.RG, gl.HALF_FLOAT, shape.texels);
      held[slot] = shape;
    }
  }

  function draw({ size, view, scale, center, detail, labels }: Frame) {
    const share = shareOf(size, MOST_PIXELS, detail, SHARPEST);
    const into = fit(Math.max(1, Math.round(size.pixelWidth * share)), Math.max(1, Math.round(size.pixelHeight * share)));
    const strokes = outlineBox(box, view, scale, labels);

    gl.disable(gl.BLEND);
    store.bind(programs!.trace, into);
    send();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, noise);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, waves);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, CELLS, CELLS, gl.RG, gl.FLOAT, sea.drawn);
    gl.uniform1i(at.trace.ice, 0);
    gl.uniform1i(at.trace.noise, 1);
    gl.uniform1i(at.trace.sea, 2);
    gl.uniform2f(at.trace.center, (center[0] * into.width) / size.width, (center[1] * into.height) / size.height);
    gl.uniform1f(at.trace.scale, (scale * into.width) / size.width);
    gl.uniform2f(at.trace.size, into.width, into.height);
    gl.uniform3f(at.trace.toward, ...view.toward);
    gl.uniform3f(at.trace.right, ...view.right);
    gl.uniform3f(at.trace.up, ...view.up);
    gl.uniform1f(at.trace.distant, box.distance);
    gl.uniform1f(at.trace.seconds, seconds());
    slots.forEach((places, slot) => {
      const body = bodies[slot];
      const [turn, place, heart, snow] = Object.values(places) as (WebGLUniformLocation | null)[];
      if (!body) {
        gl.uniform4f(place!, 0, 0, 0, 0);
        return;
      }
      const [a, b, c] = rowsOf(body.turn);
      gl.uniformMatrix3fv(turn!, false, [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]]);
      gl.uniform4f(place!, body.place[0], body.place[1] + SEA, body.place[2], 1 + body.melted);
      gl.uniform4f(heart!, ...body.shape.center, body.shape.radius);
      gl.uniform4f(snow!, ...body.snow);
    });
    store.cover();

    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    store.bind(programs!.lay, null, [into.texture]);
    gl.uniform1i(at.lay.picture, 0);
    gl.uniform2f(at.lay.size, size.pixelWidth, size.pixelHeight);
    store.cover();

    // The edges behind are traced with the sea, which bends them.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(programs!.stroke);
    gl.uniform3f(at.stroke.ink, ...INK);
    lines.draw(strokes.before, size, center);
    gl.disable(gl.BLEND);
  }

  return { draw, dispose: store.dispose };
}
