import { FULLSCREEN_VERTEX, uniformsOf } from "@/live/kit/glCanvas";
import { createStore, linkPrograms, type Target } from "@/live/kit/glStore";
import type { Box } from "@/live/shaders/MeasuredBoxes/outline";
import { shareOf, type Frame, type Painter } from "@/live/shaders/MeasuredBoxes/startBox";
import { BOX_FRAGMENT, RIPPLES, RIPPLES_FRAGMENT, SHORE, SHORE_FRAGMENT, SKY, SKY_FRAGMENT } from "./shaders";

const SOURCES = {
  sky: [FULLSCREEN_VERTEX, SKY_FRAGMENT],
  shore: [FULLSCREEN_VERTEX, SHORE_FRAGMENT],
  ripples: [FULLSCREEN_VERTEX, RIPPLES_FRAGMENT],
  box: [FULLSCREEN_VERTEX, BOX_FRAGMENT],
} as const;

/** The box is first shown under a sky this share of its full size. That one is drawn over the next frames, a strip in each, so that none holds up the page. */
const FIRST_SKY = 1 / 3;
const STRIPS = 24;
/** Most pixels for the evening, before frames that come late lower it. The birds and edges are always as fine as the screen. */
const MOST_PIXELS = 5_000_000;

export function* buildRenderer(gl: WebGL2RenderingContext, box: Box, clock: () => number): Generator<undefined, Painter | null, undefined> {
  const programs = yield* linkPrograms(gl, SOURCES);
  if (!programs) return null;
  const store = createStore(gl, programs);
  const at = {
    sky: uniformsOf(gl, programs.sky, ["size"]),
    box: uniformsOf(gl, programs.box, ["sky", "shore", "ripples", "seconds", "center", "scale", "toward", "right", "up", "distant"]),
  };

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

  function draw({ size, view, scale, center, detail }: Frame) {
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

    return strips < STRIPS;
  }

  return { draw, dispose: store.dispose };
}
