import { FULLSCREEN_VERTEX, uniformsOf } from "@/live/kit/glCanvas";
import { createStore, linkPrograms } from "@/live/kit/glStore";
import { outlineBox, type Box } from "@/live/shaders/MeasuredBoxes/outline";
import { shareOf, type Frame, type Painter } from "@/live/shaders/MeasuredBoxes/startBox";
import { createStrokes, INK_FRAGMENT, STROKE_VERTEX } from "@/live/shaders/MeasuredBoxes/strokes";
import { project } from "@/live/shaders/MeasuredBoxes/view";
import { rowsOf, type Body } from "./floating";
import { STRIDE, type Mesh } from "./mesh";
import { CELLS, type Sea } from "./sea";
import {
  CUT_FRAGMENT,
  ICE_FRAGMENT,
  ICE_VERTEX,
  LAY_FRAGMENT,
  MIRRORED,
  MIST_FRAGMENT,
  NOISE,
  NOISE_FRAGMENT,
  RIM_FRAGMENT,
  RIM_VERTEX,
  SEA,
  SEA_FRAGMENT,
  SEA_VERTEX,
  SHADE_FRAGMENT,
  SHADE_VERTEX,
  SHAFTS_FRAGMENT,
  SIDES_FRAGMENT,
  SIDES_VERTEX,
  SQUARES,
  STRAIGHT,
  SUNK,
  SUNVIEW,
} from "./shaders";

const SOURCES = {
  noise: [FULLSCREEN_VERTEX, NOISE_FRAGMENT],
  shade: [SHADE_VERTEX, SHADE_FRAGMENT],
  ice: [ICE_VERTEX, ICE_FRAGMENT],
  cut: [ICE_VERTEX, CUT_FRAGMENT],
  shafts: [FULLSCREEN_VERTEX, SHAFTS_FRAGMENT],
  sides: [SIDES_VERTEX, SIDES_FRAGMENT],
  sea: [SEA_VERTEX, SEA_FRAGMENT],
  rim: [RIM_VERTEX, RIM_FRAGMENT],
  mist: [FULLSCREEN_VERTEX, MIST_FRAGMENT],
  lay: [FULLSCREEN_VERTEX, LAY_FRAGMENT],
  stroke: [STROKE_VERTEX, INK_FRAGMENT],
} as const;

const INK = [0.84, 0.91, 0.95] as const;
/** Pieces of ice there can be at once. */
export const SLOTS = 7;
/** Most pixels for the box, before frames that come late lower it. */
const MOST_PIXELS = 1_300_000;
/** On a screen with big pixels, this many across each CSS pixel, so far-off cracks do not shimmer. */
const FINEST = 1.5;
/** How large the pictures of mirrored ice, of sunk ice, and of the sun's beams are, as shares of the box's own. */
const MIRROR_SHARE = 0.4;
const SHAFTS_SHARE = 0.16;
/** Pictures of the sea's height, used in turn: writing over one the last frame is still drawn from holds everything up. */
const TURNS = 4;
/** Texels along each side of the picture of the mist, which is stretched over the canvas. */
const MISTY = 128;
/** Layers of noise made at a time. */
const LAYERS = 16;

const SHARED = ["toward", "right", "up", "distant", "window", "eye", "seconds", "sea", "noise", "sunlit", "shafts", "size", "share", "px", "frame", "mirrored", "sunk", "mist"] as const;
const ICY = ["turn", "place", "heart", "snow", "way"] as const;
/** The texture unit each picture stays on while the box is drawn. */
const UNITS = { noise: 0, sea: 1, sunlit: 2, shafts: 3, mirrored: 4, sunk: 5, mist: 6 } as const;

/** `melted` is how far its surface has drawn in. */
export type DrawnIce = Body & { melted: number; mesh: Mesh };
type IceScene = { bodies: readonly (DrawnIce | null)[]; sea: Sea; seconds: () => number };

export function* buildRenderer(gl: WebGL2RenderingContext, box: Box, { bodies, sea, seconds }: IceScene): Generator<undefined, Painter | null, undefined> {
  const programs = yield* linkPrograms(gl, SOURCES);
  if (!programs) return null;
  const store = createStore(gl, programs);
  const at = {
    noise: uniformsOf(gl, programs.noise, ["layer"]),
    lay: uniformsOf(gl, programs.lay, ["picture", "mist", "size", "frame", "used"]),
    stroke: uniformsOf(gl, programs.stroke, ["ink"]),
  };
  const places = {
    shade: uniformsOf(gl, programs.shade, [...SHARED, ...ICY]),
    ice: uniformsOf(gl, programs.ice, [...SHARED, ...ICY]),
    cut: uniformsOf(gl, programs.cut, [...SHARED, ...ICY]),
    shafts: uniformsOf(gl, programs.shafts, SHARED),
    sides: uniformsOf(gl, programs.sides, SHARED),
    sea: uniformsOf(gl, programs.sea, SHARED),
    rim: uniformsOf(gl, programs.rim, SHARED),
  };
  const lines = createStrokes(gl, store, programs.stroke);

  const noise = store.block(gl.REPEAT);
  const levels = Math.log2(NOISE) + 1;
  gl.texStorage3D(gl.TEXTURE_3D, levels, gl.RGBA8, NOISE, NOISE, NOISE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const maker = gl.createFramebuffer();
  gl.disable(gl.BLEND);
  for (let layer = 0; layer < NOISE; layer++) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, maker);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, noise, 0, layer);
    gl.viewport(0, 0, NOISE, NOISE);
    gl.useProgram(programs.noise);
    gl.uniform1f(at.noise.layer, layer);
    store.cover();
    if (layer % LAYERS === LAYERS - 1) yield;
  }
  gl.deleteFramebuffer(maker);
  gl.bindTexture(gl.TEXTURE_3D, noise);
  gl.generateMipmap(gl.TEXTURE_3D);
  const waves = Array.from({ length: TURNS }, () => {
    const made = store.texture(gl.CLAMP_TO_EDGE, gl.LINEAR);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG16F, CELLS, CELLS);
    return made;
  });
  let drawn = 0;

  const sunlit = store.depth(SUNVIEW, SUNVIEW);
  gl.bindTexture(gl.TEXTURE_2D, sunlit.texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);

  const mist = store.target(MISTY, MISTY, gl.RGBA16F);
  gl.viewport(0, 0, MISTY, MISTY);
  store.bind(programs.mist, mist);
  store.cover();

  const skins = Array.from({ length: SLOTS }, () => {
    const [corners, triangles, array] = [store.buffer(), store.buffer(), store.array()];
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triangles);
    for (const [location, type, offset] of [[0, gl.SHORT, 0], [1, gl.BYTE, 8], [2, gl.UNSIGNED_BYTE, 12]] as const) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 4, type, true, STRIDE, offset);
    }
    gl.bindVertexArray(null);
    return { corners, triangles, array, held: null as Mesh | null };
  });
  yield;

  let room: ReturnType<typeof makeRoom> | null = null;

  /** Everything the box is drawn into, at one size. */
  function makeRoom(width: number, height: number) {
    const share = (part: number) => [Math.max(1, Math.round(width * part)), Math.max(1, Math.round(height * part))] as const;
    const picture = store.withDepth(store.target(width, height, gl.RGBA8));
    const ice = () => store.withDepth(store.target(...share(MIRROR_SHARE), gl.RGBA8));
    return { width, height, picture, mirrored: ice(), sunk: ice(), shafts: store.target(...share(SHAFTS_SHARE), gl.RGBA8) };
  }

  function fit(width: number, height: number) {
    if (room && room.width >= width && room.height >= height && room.width * room.height < width * height * 2.5) return room;
    if (room) for (const old of [room.picture, room.mirrored, room.sunk, room.shafts]) store.release(old);
    room = makeRoom(Math.ceil((width * 1.06) / 64) * 64, Math.ceil((height * 1.06) / 64) * 64);
    return room;
  }

  /** The part of the canvas the box shows in, in its own pixels from the lower left. */
  function crop({ size, view, scale, center }: Frame) {
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(i => project(view, box.distance, [(i & 1 ? 1 : -1) * box.half, (i & 2 ? 1 : -1) * box.half, (i & 4 ? 1 : -1) * box.half]));
    const dpr = size.pixelWidth / size.width;
    const spread = (values: number[], middle: number, most: number) => {
      const from = Math.max(0, Math.floor((middle + Math.min(...values) * scale) * dpr) - 2);
      return [from, Math.max(1, Math.min(most, Math.ceil((middle + Math.max(...values) * scale) * dpr) + 2) - from)] as const;
    };
    const [x, width] = spread(corners.map(corner => corner.x), center[0], size.pixelWidth);
    const [y, height] = spread(corners.map(corner => corner.y), center[1], size.pixelHeight);
    return { x, y, width, height };
  }

  function aim(name: keyof typeof places, frame: Frame, part: ReturnType<typeof crop>, wide: number, high: number) {
    const [spot, { size, view, scale, center }] = [places[name], frame];
    const dpr = size.pixelWidth / size.width;
    gl.useProgram(programs![name]);
    gl.uniform3f(spot.toward, ...view.toward);
    gl.uniform3f(spot.right, ...view.right);
    gl.uniform3f(spot.up, ...view.up);
    gl.uniform3f(spot.eye, view.toward[0] * box.distance, view.toward[1] * box.distance, view.toward[2] * box.distance);
    gl.uniform1f(spot.distant, box.distance);
    gl.uniform4f(spot.window, (2 * scale * dpr) / part.width, (2 * scale * dpr) / part.height, (2 * (center[0] * dpr - part.x)) / part.width - 1, (2 * (center[1] * dpr - part.y)) / part.height - 1);
    gl.uniform1f(spot.seconds, seconds());
    gl.uniform2f(spot.size, wide, high);
    gl.uniform2f(spot.share, 1 / room!.width, 1 / room!.height);
    gl.uniform1f(spot.px, ((box.distance - box.half) * part.width) / (scale * dpr * wide));
    gl.uniform4f(spot.frame, part.x / size.pixelWidth, part.y / size.pixelHeight, part.width / wide / size.pixelWidth, part.height / high / size.pixelHeight);
    for (const [picture, unit] of Object.entries(UNITS)) gl.uniform1i(spot[picture as keyof typeof UNITS], unit);
  }

  function hold(unit: keyof typeof UNITS, texture: WebGLTexture, kind: number = gl.TEXTURE_2D) {
    gl.activeTexture(gl.TEXTURE0 + UNITS[unit]);
    gl.bindTexture(kind, texture);
  }

  /** Draws every piece of ice, or those `chosen`, with the program in use. */
  function drawIce(spot: Record<(typeof ICY)[number], WebGLUniformLocation | null>, way: number, chosen: (body: DrawnIce) => boolean = () => true) {
    gl.uniform1i(spot.way, way);
    bodies.forEach((body, slot) => {
      const skin = skins[slot]!;
      if (!body || !chosen(body)) return;
      gl.bindVertexArray(skin.array);
      if (skin.held !== body.mesh) {
        gl.bindBuffer(gl.ARRAY_BUFFER, skin.corners);
        gl.bufferData(gl.ARRAY_BUFFER, body.mesh.corners, gl.STATIC_DRAW);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, body.mesh.triangles, gl.STATIC_DRAW);
        skin.held = body.mesh;
      }
      const [a, b, c] = rowsOf(body.turn);
      gl.uniformMatrix3fv(spot.turn, false, [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]]);
      gl.uniform4f(spot.place, body.place[0], body.place[1] + SEA, body.place[2], body.melted);
      gl.uniform3f(spot.heart, ...body.shape.center);
      gl.uniform4f(spot.snow, ...body.snow);
      gl.drawElements(gl.TRIANGLES, body.mesh.triangles.length, gl.UNSIGNED_INT, 0);
    });
  }

  /** Whether one of the box's sides may saw through it. */
  const sawn = ({ place, shape }: DrawnIce) => [place[0], place[1] + SEA, place[2]].some(axis => Math.abs(axis) + shape.radius > box.half);

  function into(target: { frame: WebGLFramebuffer }, width: number, height: number, clears: number) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
    gl.viewport(0, 0, width, height);
    gl.scissor(0, 0, width, height);
    if (clears) gl.clear(clears);
  }

  function draw(frame: Frame) {
    const { size, view, scale, center, detail, labels } = frame;
    const part = crop(frame);
    const share = shareOf({ ...size, width: part.width / (size.pixelWidth / size.width), height: part.height / (size.pixelWidth / size.width), pixelWidth: part.width, pixelHeight: part.height }, MOST_PIXELS, detail, FINEST);
    const [width, height] = [Math.max(1, Math.round(part.width * share)), Math.max(1, Math.round(part.height * share))];
    const held = fit(width, height);
    const strokes = outlineBox(box, view, scale, labels);

    hold("noise", noise, gl.TEXTURE_3D);
    hold("sea", waves[drawn++ % TURNS]!);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, CELLS, CELLS, gl.RG, gl.FLOAT, sea.drawn);
    hold("sunlit", sunlit.texture);
    hold("shafts", held.shafts.texture);
    hold("mirrored", held.mirrored.texture);
    hold("sunk", held.sunk.texture);
    hold("mist", mist.texture);
    gl.disable(gl.BLEND);
    gl.enable(gl.SCISSOR_TEST);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 0);

    into(sunlit, SUNVIEW, SUNVIEW, gl.DEPTH_BUFFER_BIT);
    aim("shade", frame, part, 1, 1);
    drawIce(places.shade, STRAIGHT);

    const [wide, high] = [Math.max(1, Math.round(width * MIRROR_SHARE)), Math.max(1, Math.round(height * MIRROR_SHARE))];
    aim("ice", frame, part, wide, high);
    into(held.sunk, wide, high, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    drawIce(places.ice, SUNK);
    into(held.mirrored, wide, high, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.frontFace(gl.CW);
    drawIce(places.ice, MIRRORED);
    gl.frontFace(gl.CCW);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    const [few, low] = [Math.max(1, Math.round(width * SHAFTS_SHARE)), Math.max(1, Math.round(height * SHAFTS_SHARE))];
    into(held.shafts, few, low, 0);
    aim("shafts", frame, part, few, low);
    store.cover();

    into(held.picture, width, height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    aim("sides", frame, part, width, height);
    gl.bindVertexArray(store.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 36);

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    aim("ice", frame, part, width, height);
    drawIce(places.ice, STRAIGHT);
    if (bodies.some(body => body && sawn(body))) {
      // Marks each cut, so that the sea's surface is not drawn inside the ice.
      gl.enable(gl.STENCIL_TEST);
      gl.stencilFunc(gl.ALWAYS, 1, 255);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      gl.cullFace(gl.FRONT);
      aim("cut", frame, part, width, height);
      drawIce(places.cut, STRAIGHT, sawn);
      gl.cullFace(gl.BACK);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      gl.stencilFunc(gl.EQUAL, 0, 255);
    }
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(store.empty);
    aim("sea", frame, part, width, height);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SQUARES + 1) * 2, SQUARES);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    aim("rim", frame, part, width, height);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SQUARES + 1) * 2, 4);
    gl.disable(gl.BLEND);

    gl.disable(gl.SCISSOR_TEST);

    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    store.bind(programs!.lay, null, [held.picture.texture]);
    gl.uniform1i(at.lay.picture, 0);
    gl.uniform1i(at.lay.mist, UNITS.mist);
    gl.uniform2f(at.lay.size, size.pixelWidth, size.pixelHeight);
    gl.uniform4f(at.lay.frame, part.x, part.y, width / part.width / held.width, height / part.height / held.height);
    gl.uniform2f(at.lay.used, width / held.width, height / held.height);
    store.cover();

    // The edges behind are drawn with the sea, which dims them.
    gl.enable(gl.BLEND);
    gl.useProgram(programs!.stroke);
    gl.uniform3f(at.stroke.ink, ...INK);
    lines.draw(strokes.before, size, center);
    gl.disable(gl.BLEND);
  }

  return { draw, dispose: store.dispose };
}
