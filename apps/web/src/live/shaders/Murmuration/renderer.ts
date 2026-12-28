import { FULLSCREEN_VERTEX, uniformsOf } from "@/live/kit/glCanvas";
import { createStore, linkPrograms, type Target } from "@/live/kit/glStore";
import { outlineBox, type Box } from "@/live/kit/MeasuredBox/outline";
import { shareOf, type Frame, type Painter } from "@/live/kit/MeasuredBox/startBox";
import { createStrokes, INK_FRAGMENT, STROKE_VERTEX } from "@/live/kit/MeasuredBox/strokes";
import { DRAWN, type Flock } from "./flock";
import { BIRD_FRAGMENT, BIRD_VERTEX, LARGER, LAY_FRAGMENT, SKY_FRAGMENT, STROKES } from "./shaders";

const SOURCES = {
  sky: [FULLSCREEN_VERTEX, SKY_FRAGMENT],
  lay: [FULLSCREEN_VERTEX, LAY_FRAGMENT],
  bird: [BIRD_VERTEX, BIRD_FRAGMENT],
  stroke: [STROKE_VERTEX, INK_FRAGMENT],
} as const;

const INK = [0.1, 0.09, 0.14] as const;
const HAZE = [0.62, 0.48, 0.46] as const;
/** A falcon's wings are two and a half times a starling's, and it is drawn larger still, to be seen among so many. */
const FALCON_LARGER = LARGER * 6;
/** The sky is so soft that this many pixels of it look the same as all of them, for a tenth of the work. */
const SKY_PIXELS = 360_000;

export function* buildRenderer(gl: WebGL2RenderingContext, box: Box, flock: Flock, clock: () => number): Generator<undefined, Painter | null, undefined> {
  const programs = yield* linkPrograms(gl, SOURCES);
  if (!programs) return null;
  const store = createStore(gl, programs);
  const at = {
    sky: uniformsOf(gl, programs.sky, ["center", "scale", "turn"]),
    lay: uniformsOf(gl, programs.lay, ["sky", "size"]),
    bird: uniformsOf(gl, programs.bird, ["share", "seconds", "larger", "toward", "right", "up", "distant", "window", "pixels", "strength", "haze"]),
    stroke: uniformsOf(gl, programs.stroke, ["ink"]),
  };
  const lines = createStrokes(gl, store, programs.stroke);

  function birds(length: number) {
    const array = store.array();
    const buffer = store.buffer();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, length * DRAWN * 4, gl.DYNAMIC_DRAW);
    for (const [location, size, offset] of [[0, 3, 0], [1, 3, 3], [2, 3, 6], [3, 2, 9]] as const) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, DRAWN * 4, offset * 4);
      gl.vertexAttribDivisor(location, 1);
    }
    return { array, buffer };
  }

  const starlings = birds(flock.count);
  const hunter = birds(1);
  let sent = -1;
  let sky: Target | null = null;

  function fit(width: number, height: number): Target {
    if (sky?.width === width && sky.height === height) return sky;
    if (sky) store.release(sky);
    sky = store.target(width, height, gl.RGB10_A2);
    return sky;
  }

  function draw({ size, view, scale, center, labels }: Frame) {
    const strokes = outlineBox(box, view, scale, labels);

    const share = shareOf(size, SKY_PIXELS, 1);
    const small = fit(Math.max(1, Math.round(size.pixelWidth * share)), Math.max(1, Math.round(size.pixelHeight * share)));
    const each = small.width / size.width;
    gl.disable(gl.BLEND);
    store.bind(programs!.sky, small);
    gl.uniform2f(at.sky.center, center[0] * each, center[1] * each);
    gl.uniform1f(at.sky.scale, scale * each);
    gl.uniform2f(at.sky.turn, Math.atan2(view.toward[0], view.toward[2]), Math.asin(view.toward[1]));
    store.cover();

    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    store.bind(programs!.lay, null, [small.texture]);
    gl.uniform1i(at.lay.sky, 0);
    gl.uniform2f(at.lay.size, size.pixelWidth, size.pixelHeight);
    store.cover();

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(programs!.stroke);
    gl.uniform3f(at.stroke.ink, ...INK);
    lines.draw(strokes.behind, size, center);

    gl.useProgram(programs!.bird);
    gl.uniform1f(at.bird.share, flock.share);
    gl.uniform1f(at.bird.seconds, clock());
    gl.uniform3f(at.bird.toward, ...view.toward);
    gl.uniform3f(at.bird.right, ...view.right);
    gl.uniform3f(at.bird.up, ...view.up);
    gl.uniform1f(at.bird.distant, box.distance);
    gl.uniform4f(at.bird.window, scale / size.width, scale / size.height, center[0] / size.width, center[1] / size.height);
    gl.uniform2f(at.bird.pixels, size.pixelWidth, size.pixelHeight);
    gl.uniform3f(at.bird.haze, ...HAZE);
    gl.uniform1f(at.bird.larger, LARGER);
    gl.uniform1f(at.bird.strength, 0.92);
    gl.bindVertexArray(starlings.array);
    if (sent !== flock.flown) {
      gl.bindBuffer(gl.ARRAY_BUFFER, starlings.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, flock.drawn);
      sent = flock.flown;
    }
    gl.drawArraysInstanced(gl.TRIANGLES, 0, STROKES * 6, flock.count);

    const { falcon } = flock;
    if (falcon) {
      gl.bindVertexArray(hunter.array);
      gl.bindBuffer(gl.ARRAY_BUFFER, hunter.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, falcon.drawn);
      gl.uniform1f(at.bird.larger, FALCON_LARGER);
      gl.uniform1f(at.bird.strength, 1);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, STROKES * 6, 1);
    }

    gl.useProgram(programs!.stroke);
    lines.draw(strokes.before, size, center);
    gl.disable(gl.BLEND);
  }

  return { draw, dispose: store.dispose };
}
