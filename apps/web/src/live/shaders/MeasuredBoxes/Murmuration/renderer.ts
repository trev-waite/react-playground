import { FULLSCREEN_VERTEX, uniformsOf } from "@/live/kit/glCanvas";
import { createStore, linkPrograms, type Target } from "@/live/kit/glStore";
import { outlineBox, type Box } from "@/live/shaders/MeasuredBoxes/outline";
import { shareOf, type Frame, type Painter } from "@/live/shaders/MeasuredBoxes/startBox";
import { createStrokes, INK_FRAGMENT, STROKE_VERTEX } from "@/live/shaders/MeasuredBoxes/strokes";
import { DRAWN, type Flock } from "./flock";
import { BIRD_FRAGMENT, BIRD_VERTEX, BOX_FRAGMENT, LARGER, RIPPLES, RIPPLES_FRAGMENT, SHORE, SHORE_FRAGMENT, SKY, SKY_FRAGMENT, STROKES } from "./shaders";

const SOURCES = {
  sky: [FULLSCREEN_VERTEX, SKY_FRAGMENT],
  shore: [FULLSCREEN_VERTEX, SHORE_FRAGMENT],
  ripples: [FULLSCREEN_VERTEX, RIPPLES_FRAGMENT],
  box: [FULLSCREEN_VERTEX, BOX_FRAGMENT],
  bird: [BIRD_VERTEX, BIRD_FRAGMENT],
  stroke: [STROKE_VERTEX, INK_FRAGMENT],
} as const;

const INK = [0.1, 0.09, 0.14] as const;
const HAZE = [0.62, 0.48, 0.46] as const;
/** A falcon's wings are two and a half times a starling's, and it is drawn larger still, to be seen among so many. */
const FALCON_LARGER = LARGER * 8;
/** The box is first shown under a sky this share of its full size. That one is drawn over the next frames, a strip in each, so that none holds up the page. */
const FIRST_SKY = 1 / 3;
const STRIPS = 24;
/** How dark birds are in the water, beside those in the air. */
const MIRRORED = 0.5;
/** Most pixels for the evening, before frames that come late lower it. The birds and edges are always as fine as the screen. */
const MOST_PIXELS = 5_000_000;

export function* buildRenderer(gl: WebGL2RenderingContext, box: Box, flock: Flock, clock: () => number, accelerated: () => boolean): Generator<undefined, Painter | null, undefined> {
  const programs = yield* linkPrograms(gl, SOURCES);
  if (!programs) return null;
  const store = createStore(gl, programs);
  const at = {
    sky: uniformsOf(gl, programs.sky, ["size"]),
    box: uniformsOf(gl, programs.box, ["sky", "shore", "ripples", "seconds", "center", "scale", "toward", "right", "up", "distant"]),
    bird: uniformsOf(gl, programs.bird, ["share", "seconds", "larger", "toward", "right", "up", "distant", "window", "pixels", "strength", "haze", "mirrored"]),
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

  const shore = store.target(SHORE, 1, gl.RGB10_A2, gl.REPEAT);
  store.bind(programs.shore, shore);
  store.cover();
  const ripples = store.target(RIPPLES, RIPPLES, gl.RGB10_A2, gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  store.bind(programs.ripples, ripples);
  store.cover();
  gl.bindTexture(gl.TEXTURE_2D, ripples.texture);
  gl.generateMipmap(gl.TEXTURE_2D);
  yield;
  const skies = [FIRST_SKY, 1].map(share => store.target(SKY[0] * share, SKY[1] * share, gl.RGB10_A2, gl.REPEAT)) as [Target, Target];
  let strips = 0;

  /** Draws strip `strip` of `strips` that make up a sky. */
  function drawSky(sky: Target, strip: number, strips: number) {
    store.bind(programs!.sky, sky);
    gl.uniform2f(at.sky.size, sky.width, sky.height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, (strip * sky.height) / strips, sky.width, sky.height / strips);
    store.cover();
    gl.disable(gl.SCISSOR_TEST);
  }
  drawSky(skies[0], 0, 1);
  yield;

  let coarse: Target | null = null;

  function fit(width: number, height: number) {
    if (coarse?.width === width && coarse.height === height) return coarse;
    if (coarse) store.release(coarse);
    return (coarse = store.target(width, height, gl.RGBA8));
  }

  function drawBirds(mirrored: boolean) {
    const dark = mirrored ? MIRRORED : 1;
    gl.uniform1i(at.bird.mirrored, mirrored ? 1 : 0);
    gl.uniform1f(at.bird.larger, LARGER);
    gl.uniform1f(at.bird.strength, 0.94 * dark);
    if (!accelerated()) { gl.bindVertexArray(starlings.array);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, STROKES * 6, flock.count); }
    if (!flock.falcon) return;
    gl.uniform1f(at.bird.larger, FALCON_LARGER * flock.falconShown);
    gl.uniform1f(at.bird.strength, dark);
    gl.bindVertexArray(hunter.array);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, STROKES * 6, 1);
  }

  function draw({ size, view, scale, center, detail, labels }: Frame) {
    const strokes = outlineBox(box, view, scale, labels);

    gl.disable(gl.BLEND);
    if (strips < STRIPS) drawSky(skies[1], strips++, STRIPS);
    const sky = skies[strips < STRIPS ? 0 : 1];
    const share = shareOf(size, MOST_PIXELS, detail);
    const evening = share < 1 ? fit(Math.max(1, Math.round(size.pixelWidth * share)), Math.max(1, Math.round(size.pixelHeight * share))) : null;
    const dpr = (evening?.width ?? size.pixelWidth) / size.width;
    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    store.bind(programs!.box, evening, [sky.texture, shore.texture, ripples.texture]);
    gl.uniform1i(at.box.sky, 0);
    gl.uniform1i(at.box.shore, 1);
    gl.uniform1i(at.box.ripples, 2);
    gl.uniform1f(at.box.seconds, clock());
    gl.uniform2f(at.box.center, center[0] * dpr, center[1] * dpr);
    gl.uniform1f(at.box.scale, scale * dpr);
    gl.uniform3f(at.box.toward, ...view.toward);
    gl.uniform3f(at.box.right, ...view.right);
    gl.uniform3f(at.box.up, ...view.up);
    gl.uniform1f(at.box.distant, box.distance);
    store.cover();
    if (evening) {
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, evening.width, evening.height, 0, 0, size.pixelWidth, size.pixelHeight, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    }

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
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
    if (!accelerated() && sent !== flock.flown) {
      gl.bindBuffer(gl.ARRAY_BUFFER, starlings.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, flock.drawn);
      sent = flock.flown;
    }
    const { falcon } = flock;
    if (falcon) {
      gl.bindBuffer(gl.ARRAY_BUFFER, hunter.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, falcon.drawn);
    }
    drawBirds(true);
    gl.useProgram(programs!.stroke);
    gl.uniform3f(at.stroke.ink, ...INK);
    lines.draw(strokes.behind, size, center);
    gl.useProgram(programs!.bird);
    drawBirds(false);

    gl.useProgram(programs!.stroke);
    lines.draw(strokes.before, size, center);
    gl.disable(gl.BLEND);
    return strips < STRIPS;
  }

  return { draw, dispose: store.dispose };
}
