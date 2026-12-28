import { FULLSCREEN_VERTEX, uniformsOf } from "@/live/kit/glCanvas";
import { createStore, linkPrograms, type Target } from "@/live/kit/glStore";
import { outlineBox, type Box } from "@/live/kit/MeasuredBox/outline";
import { shareOf, type Frame, type Painter } from "@/live/kit/MeasuredBox/startBox";
import { createStrokes, INK_FRAGMENT, STROKE_VERTEX } from "@/live/kit/MeasuredBox/strokes";
import { project } from "@/live/kit/MeasuredBox/view";
import { AWAY, DISH_RADIUS, pullOf, SIDE, type Pool } from "./pool";
import {
  DISH,
  FLOOR_FRAGMENT,
  FLOOR_VERTEX,
  GLASS_FRAGMENT,
  HALF,
  LATHE_VERTEX,
  LAY_FRAGMENT,
  LIQUID,
  LIQUID_FRAGMENT,
  LIQUID_VERTEX,
  MAGNET,
  MAGNET_FRAGMENT,
  SKIN,
  SKIN_FRAGMENT,
} from "./shaders";

const SOURCES = {
  skin: [FULLSCREEN_VERTEX, SKIN_FRAGMENT],
  liquid: [LIQUID_VERTEX, LIQUID_FRAGMENT],
  glass: [LATHE_VERTEX, GLASS_FRAGMENT],
  magnet: [LATHE_VERTEX, MAGNET_FRAGMENT],
  floor: [FLOOR_VERTEX, FLOOR_FRAGMENT],
  lay: [FULLSCREEN_VERTEX, LAY_FRAGMENT],
  stroke: [STROKE_VERTEX, INK_FRAGMENT],
} as const;

const INK = [0.36, 0.38, 0.42] as const;
/** Rings of the liquid's mesh, each with six points more than the last, so they are all as far apart. */
const RINGS = 80;
const TURNS = 128;
/** Most pixels for the dish's own picture, each of which is looked at `LOOKS` times. */
const MOST_PIXELS = 850_000;
const LOOKS = 4;
/** On a screen with big pixels, this many across each CSS pixel, or the glass's thin lines break into dots. */
const FINEST = 1.6;
/** Everything but the floor's shadow lies inside this: a radius, and how far up and down. */
const REACH = { radius: DISH_RADIUS + DISH.wall + 0.02, top: LIQUID + 1.15, bottom: -HALF };

type Outline = readonly (readonly [radius: number, height: number, out: number, up: number])[];

const glass: Outline = (() => {
  const [inner, outer] = [DISH_RADIUS, DISH_RADIUS + DISH.wall];
  const middle = (inner + outer) / 2;
  const lip = DISH.wall / 2;
  const round = Array.from({ length: 7 }, (_, i) => {
    const angle = (i / 6) * Math.PI;
    return [middle + Math.cos(angle) * lip, DISH.rim + Math.sin(angle) * lip, Math.cos(angle), Math.sin(angle)] as const;
  });
  return [[outer - 0.1, DISH.bottom, 0, -1], [outer - 0.03, DISH.bottom + 0.012, 0.6, -0.8], [outer, DISH.bottom + 0.06, 1, 0], ...round, [inner, LIQUID, -1, 0]];
})();

const magnet: Outline = [
  [0, MAGNET.tall, 0, 1],
  [MAGNET.radius - 0.06, MAGNET.tall, 0, 1],
  [MAGNET.radius - 0.018, MAGNET.tall - 0.018, 0.707, 0.707],
  [MAGNET.radius, MAGNET.tall - 0.06, 1, 0],
  [MAGNET.radius, 0.06, 1, 0],
  [MAGNET.radius - 0.018, 0.018, 0.707, -0.707],
  [MAGNET.radius - 0.06, 0, 0, -1],
];

/** Points spread evenly over the dish in rings about one in the middle, and the triangles between each ring and the next. */
function disc(rings: number): [Float32Array, number[], Uint32Array] {
  const places = [0, 0];
  const corners: number[] = [];
  const first = (ring: number) => (ring === 0 ? 0 : 1 + 3 * ring * (ring - 1));
  const point = (ring: number, k: number) => first(ring) + (ring === 0 ? 0 : k % (6 * ring));
  for (let ring = 1; ring <= rings; ring++) {
    for (let k = 0; k < 6 * ring; k++) {
      const turn = (k / (6 * ring)) * 2 * Math.PI;
      const radius = (ring / rings) * DISH_RADIUS;
      places.push(Math.cos(turn) * radius, Math.sin(turn) * radius);
      const side = Math.floor(k / ring);
      const inner = k - side;
      corners.push(point(ring, k), point(ring, k + 1), point(ring - 1, inner));
      if (k % ring < ring - 1) corners.push(point(ring - 1, inner), point(ring, k + 1), point(ring - 1, inner + 1));
    }
  }
  return [Float32Array.from(places), [2], Uint32Array.from(corners)];
}

export function* buildRenderer(gl: WebGL2RenderingContext, box: Box, pool: Pool): Generator<undefined, Painter | null, undefined> {
  const programs = yield* linkPrograms(gl, SOURCES);
  if (!programs) return null;
  const store = createStore(gl, programs);
  const camera = ["toward", "right", "up", "distant", "window"] as const;
  const at = {
    skin: uniformsOf(gl, programs.skin, ["surface", "magnet", "field", "level"]),
    liquid: uniformsOf(gl, programs.liquid, [...camera, "eye", "moved", "facing"]),
    glass: uniformsOf(gl, programs.glass, [...camera, "eye", "origin", "moved", "filled"]),
    magnet: uniformsOf(gl, programs.magnet, [...camera, "eye", "origin", "under"]),
    floor: uniformsOf(gl, programs.floor, [...camera, "magnet", "thrown"]),
    lay: uniformsOf(gl, programs.lay, ["picture", "frame"]),
    stroke: uniformsOf(gl, programs.stroke, ["ink"]),
  };
  const lines = createStrokes(gl, store, programs.stroke);

  const surface = store.texture(gl.CLAMP_TO_EDGE, gl.NEAREST, gl.NEAREST);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, SIDE, SIDE);
  const moved = store.target(SKIN, SKIN, gl.RGBA16F);
  const facing = store.target(SKIN, SKIN, gl.RGBA16F);
  gl.bindFramebuffer(gl.FRAMEBUFFER, moved.frame);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, facing.texture, 0);
  gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);

  /** Vertices as rows of numbers, `sizes` to each attribute, and the corners of the triangles that join them. */
  function mesh(vertices: Float32Array, sizes: readonly number[], corners: Uint32Array) {
    const array = store.array();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, store.buffer());
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    const width = sizes.reduce((sum, size) => sum + size, 0);
    let offset = 0;
    sizes.forEach((size, location) => {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, width * 4, offset * 4);
      offset += size;
    });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, store.buffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    return { array, count: corners.length };
  }

  const pond = mesh(...disc(RINGS));
  /** An outline swept round, as rows of points a turn apart. */
  function lathe(outline: Outline) {
    const across = TURNS + 1;
    const corners = outline.slice(1).flatMap((_, i) => Array.from({ length: TURNS }, (_, j) => i * across + j).flatMap(at => [at, at + 1, at + across, at + across, at + 1, at + across + 1]));
    return mesh(new Float32Array(outline.flatMap(point => Array.from({ length: across }, (_, i) => [...point, (i / TURNS) * 2 * Math.PI]).flat())), [4, 1], Uint32Array.from(corners));
  }
  const bowl = lathe(glass);
  const puck = lathe(magnet);

  /** The dish is drawn with several looks a pixel, on its own small picture: doing so for the whole canvas costs far more. */
  let smooth: { frame: WebGLFramebuffer; color: WebGLRenderbuffer; depth: WebGLRenderbuffer; picture: Target } | null = null;

  function drop() {
    if (!smooth) return;
    gl.deleteFramebuffer(smooth.frame);
    gl.deleteRenderbuffer(smooth.color);
    gl.deleteRenderbuffer(smooth.depth);
    store.release(smooth.picture);
    smooth = null;
  }

  function fit(width: number, height: number) {
    if (smooth && smooth.picture.width >= width && smooth.picture.height >= height && smooth.picture.width * smooth.picture.height < width * height * 2.2) return smooth;
    const [roomy, tall] = [Math.ceil((width * 1.08) / 32) * 32, Math.ceil((height * 1.12) / 32) * 32];
    drop();
    const picture = store.target(roomy, tall, gl.RGBA8);
    const [frame, color, depth] = [gl.createFramebuffer(), gl.createRenderbuffer(), gl.createRenderbuffer()];
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, LOOKS, gl.RGBA8, roomy, tall);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, LOOKS, gl.DEPTH_COMPONENT24, roomy, tall);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    smooth = { frame, color, depth, picture };
    return smooth;
  }

  /** The part of the canvas the dish and magnet can show in, in its own pixels from the lower left. */
  function crop({ size, view, scale, center }: Frame) {
    let [left, bottom, wide, high] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const y of [REACH.bottom, REACH.top]) {
      for (let i = 0; i < 16; i++) {
        const turn = (i / 16) * 2 * Math.PI;
        const seen = project(view, box.distance, [Math.cos(turn) * REACH.radius * 1.02, y, Math.sin(turn) * REACH.radius * 1.02]);
        const [x, z] = [center[0] + seen.x * scale, center[1] + seen.y * scale];
        [left, bottom, wide, high] = [Math.min(left, x), Math.min(bottom, z), Math.max(wide, x), Math.max(high, z)];
      }
    }
    const dpr = size.pixelWidth / size.width;
    const [x0, y0] = [Math.max(0, Math.floor(left * dpr) - 1), Math.max(0, Math.floor(bottom * dpr) - 1)];
    return { x: x0, y: y0, width: Math.max(1, Math.min(size.pixelWidth, Math.ceil(wide * dpr) + 1) - x0), height: Math.max(1, Math.min(size.pixelHeight, Math.ceil(high * dpr) + 1) - y0) };
  }

  /** The camera for a picture of part of the canvas, given where that part lies and its size. */
  function look(places: Record<(typeof camera)[number], WebGLUniformLocation | null>, { size, view, scale, center }: Frame, part: { x: number; y: number; width: number; height: number }) {
    const dpr = size.pixelWidth / size.width;
    gl.uniform3f(places.toward, ...view.toward);
    gl.uniform3f(places.right, ...view.right);
    gl.uniform3f(places.up, ...view.up);
    gl.uniform1f(places.distant, box.distance);
    gl.uniform4f(places.window, (2 * scale * dpr) / part.width, (2 * scale * dpr) / part.height, (2 * (center[0] * dpr - part.x)) / part.width - 1, (2 * (center[1] * dpr - part.y)) / part.height - 1);
  }

  function shapeLiquid() {
    gl.disable(gl.BLEND);
    store.bind(programs!.skin, moved, [surface]);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SIDE, SIDE, gl.RED, gl.FLOAT, pool.surface);
    gl.uniform1i(at.skin.surface, 0);
    gl.uniform3f(at.skin.magnet, pool.magnet.x, pool.magnet.z, pool.magnet.depth);
    gl.uniform4f(at.skin.field, pool.reach, pullOf(0, pool.magnet.depth), 0, 0);
    gl.uniform1f(at.skin.level, pool.level);
    store.cover();
  }

  function drawDish(frame: Frame, part: ReturnType<typeof crop>): Target & { used: readonly [number, number] } {
    const { size, view, detail } = frame;
    const share = shareOf({ ...size, width: (part.width * size.width) / size.pixelWidth, pixelWidth: part.width, pixelHeight: part.height }, MOST_PIXELS, detail, FINEST);
    const [width, height] = [Math.max(1, Math.round(part.width * share)), Math.max(1, Math.round(part.height * share))];
    const { frame: into, picture } = fit(width, height);
    const eye = view.toward.map(axis => axis * box.distance) as [number, number, number];
    const lifted = LIQUID - pool.magnet.depth - MAGNET.tall;

    gl.bindFramebuffer(gl.FRAMEBUFFER, into);
    gl.viewport(0, 0, width, height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);

    gl.useProgram(programs!.magnet);
    look(at.magnet, frame, part);
    gl.uniform3f(at.magnet.eye, ...eye);
    gl.uniform3f(at.magnet.origin, pool.magnet.x, lifted, pool.magnet.z);
    gl.uniform1f(at.magnet.under, DISH.bottom - lifted - MAGNET.tall);
    gl.bindVertexArray(puck.array);
    gl.drawElements(gl.TRIANGLES, puck.count, gl.UNSIGNED_INT, 0);

    gl.useProgram(programs!.liquid);
    look(at.liquid, frame, part);
    gl.uniform3f(at.liquid.eye, ...eye);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, moved.texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, facing.texture);
    gl.uniform1i(at.liquid.moved, 0);
    gl.uniform1i(at.liquid.facing, 1);
    gl.bindVertexArray(pond.array);
    gl.drawElements(gl.TRIANGLES, pond.count, gl.UNSIGNED_INT, 0);

    // The glass goes over what it holds, far side first.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.useProgram(programs!.glass);
    look(at.glass, frame, part);
    gl.uniform3f(at.glass.eye, ...eye);
    gl.uniform3f(at.glass.origin, 0, 0, 0);
    gl.uniform1i(at.glass.moved, 0);
    gl.bindVertexArray(bowl.array);
    gl.enable(gl.CULL_FACE);
    for (const [face, filled] of [[gl.BACK, 0], [gl.FRONT, 1]] as const) {
      gl.cullFace(face);
      gl.uniform1i(at.glass.filled, filled);
      gl.drawElements(gl.TRIANGLES, bowl.count, gl.UNSIGNED_INT, 0);
    }
    gl.disable(gl.CULL_FACE);
    gl.depthMask(true);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, into);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, picture.frame);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
    return { ...picture, used: [width, height] };
  }

  function draw(frame: Frame) {
    const { size, view, scale, center, labels } = frame;
    const part = crop(frame);
    shapeLiquid();
    const dish = drawDish(frame, part);
    const strokes = outlineBox(box, view, scale, labels);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.useProgram(programs!.stroke);
    gl.uniform3f(at.stroke.ink, ...INK);
    lines.draw(strokes.behind, size, center);

    gl.useProgram(programs!.floor);
    look(at.floor, frame, { x: 0, y: 0, width: size.pixelWidth, height: size.pixelHeight });
    gl.uniform3f(at.floor.magnet, pool.magnet.x, pool.magnet.z, AWAY - pool.magnet.depth);
    const flat = Math.hypot(view.toward[0], view.toward[2]) || 1;
    gl.uniform2f(at.floor.thrown, (view.toward[0] / flat) * 0.22, (view.toward[2] / flat) * 0.22);
    store.quad();

    store.bind(programs!.lay, null, [dish.texture]);
    gl.uniform1i(at.lay.picture, 0);
    gl.uniform4f(at.lay.frame, part.x, part.y, dish.used[0] / dish.width / part.width, dish.used[1] / dish.height / part.height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(part.x, part.y, part.width, part.height);
    store.cover();
    gl.disable(gl.SCISSOR_TEST);

    gl.useProgram(programs!.stroke);
    lines.draw(strokes.before, size, center);
    gl.disable(gl.BLEND);
  }

  return {
    draw,
    dispose() {
      drop();
      store.dispose();
    },
  };
}
