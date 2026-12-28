import { FULLSCREEN_VERTEX, uniformsOf } from "@/live/kit/glCanvas";
import { createStore, linkPrograms, type Target } from "@/live/kit/glStore";
import { outlineBox, type Box } from "@/live/kit/MeasuredBox/outline";
import { shareOf, type Frame, type Painter } from "@/live/kit/MeasuredBox/startBox";
import { createStrokes, INK_FRAGMENT, STROKE_VERTEX } from "@/live/kit/MeasuredBox/strokes";
import { dot, project, type Vector } from "@/live/kit/MeasuredBox/view";
import { BALL, SPIKES, type Blob } from "./blob";
import {
  BEAD_FRAGMENT,
  BEAD_VERTEX,
  BEADS,
  FLOOR_FRAGMENT,
  FLOOR_VERTEX,
  LAY_FRAGMENT,
  LIQUID_FRAGMENT,
  LIQUID_VERTEX,
  SKIN,
  SKIN_FRAGMENT,
} from "./shaders";

const SOURCES = {
  skin: [FULLSCREEN_VERTEX, SKIN_FRAGMENT],
  liquid: [LIQUID_VERTEX, LIQUID_FRAGMENT],
  bead: [BEAD_VERTEX, BEAD_FRAGMENT],
  floor: [FLOOR_VERTEX, FLOOR_FRAGMENT],
  lay: [FULLSCREEN_VERTEX, LAY_FRAGMENT],
  stroke: [STROKE_VERTEX, INK_FRAGMENT],
} as const;

const INK = [0.36, 0.38, 0.42] as const;
/** How many triangles lie along each edge of the twenty sides a ball's mesh starts from. */
const FINE = 44;
const COARSE = 9;
/** Most pixels for the big drop and its spikes, each of which is looked at `LOOKS` times, and how wide that is in the box. */
const MOST_PIXELS = 700_000;
const ROOM = 3;
const LOOKS = 4;
/** On a screen with big pixels, this many across each CSS pixel, so bright edges do not break into dots. */
const FINEST = 1.6;

/** A ball of nearly even triangles: a twenty-sided solid with each side divided and pushed out round. */
function ball(across: number): [Float32Array, Uint32Array] {
  const long = (1 + Math.sqrt(5)) / 2;
  const points = [-1, 1].flatMap(a => [-long, long].flatMap(b => [[0, a, b], [a, b, 0], [b, 0, a]] as Vector[]));
  const near = (a: Vector, b: Vector) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 2.1;
  const places: number[] = [];
  const corners: number[] = [];
  points.forEach((a, i) =>
    points.slice(i + 1).forEach((b, j) => {
      if (!near(a, b)) return;
      for (const c of points.slice(i + j + 2)) {
        if (!near(a, c) || !near(b, c)) continue;
        const first = places.length / 3;
        const at = (row: number, column: number) => first + (row * (row + 1)) / 2 + column;
        for (let row = 0; row <= across; row++) {
          for (let column = 0; column <= row; column++) {
            const way = ([0, 1, 2] as const).map(axis => a[axis] * (across - row) + b[axis] * (row - column) + c[axis] * column);
            const size = Math.hypot(...way);
            places.push(...way.map(part => part / size));
            if (row < across) corners.push(at(row, column), at(row + 1, column), at(row + 1, column + 1));
            if (row < across && column < row) corners.push(at(row, column), at(row + 1, column + 1), at(row, column + 1));
          }
        }
      }
    }),
  );
  return [Float32Array.from(places), Uint32Array.from(corners)];
}

export function* buildRenderer(gl: WebGL2RenderingContext, box: Box, blob: Blob): Generator<undefined, Painter | null, undefined> {
  const programs = yield* linkPrograms(gl, SOURCES);
  if (!programs) return null;
  const store = createStore(gl, programs);
  const camera = ["toward", "right", "up", "distant", "window"] as const;
  const at = {
    skin: uniformsOf(gl, programs.skin, ["spikes", "reach", "body", "egg", "pear"]),
    liquid: uniformsOf(gl, programs.liquid, [...camera, "eye", "spikes", "middle", "skin"]),
    bead: uniformsOf(gl, programs.bead, [...camera, "eye", "beads", "drop"]),
    floor: uniformsOf(gl, programs.floor, [...camera, "beads", "drop", "thrown"]),
    lay: uniformsOf(gl, programs.lay, ["picture", "frame"]),
    stroke: uniformsOf(gl, programs.stroke, ["ink"]),
  };
  const lines = createStrokes(gl, store, programs.stroke);
  const skin = store.target(SKIN, SKIN, gl.RGBA16F);
  const spikes = new Float32Array(SPIKES * 4);
  const beads = new Float32Array(BEADS * 4);

  function mesh([places, corners]: ReturnType<typeof ball>) {
    const array = store.array();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, store.buffer());
    gl.bufferData(gl.ARRAY_BUFFER, places, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, store.buffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    return { array, count: corners.length };
  }
  const fine = mesh(ball(FINE));
  yield;
  const coarse = mesh(ball(COARSE));

  /** The liquid is drawn with several looks a pixel, on a picture of only the part it is in: doing so for the whole canvas costs far more. */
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
    if (smooth && smooth.picture.width >= width && smooth.picture.height >= height && smooth.picture.width * smooth.picture.height < width * height * 9) return smooth;
    const [roomy, tall] = [Math.ceil((width * 1.2) / 128) * 128, Math.ceil((height * 1.2) / 128) * 128];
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

  /** The part of the canvas that any of it shows in, in its own pixels from the lower left. */
  function crop({ size, view, scale, center }: Frame, tallest: number) {
    let [left, bottom, wide, high] = [Infinity, Infinity, -Infinity, -Infinity];
    const add = (place: Vector, radius: number) => {
      if (radius <= 0) return;
      const seen = project(view, box.distance, place);
      const across = ((radius * 1.04) / (box.distance - dot(place, view.toward) - radius)) * scale;
      const [x, y] = [center[0] + seen.x * scale, center[1] + seen.y * scale];
      [left, bottom, wide, high] = [Math.min(left, x - across), Math.min(bottom, y - across), Math.max(wide, x + across), Math.max(high, y + across)];
    };
    add(blob.place, tallest);
    for (let i = 0; i < BEADS; i++) add([beads[i * 4]!, beads[i * 4 + 1]!, beads[i * 4 + 2]!], beads[i * 4 + 3]!);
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

  /** Takes down where everything is, and works out the surface. Gives the farthest that any of it stands from the middle. */
  function shape() {
    let tallest = 0;
    blob.spikes.forEach(({ way }, i) => {
      const height = blob.heightAt(i);
      spikes.set([...way, height], i * 4);
      if (height > 0.02) tallest = Math.max(tallest, blob.surfaceAt(way));
    });
    beads.fill(0);
    if (blob.magnet.state !== "away") beads.set([...blob.magnet.place, BALL]);
    blob.drops.forEach((drop, i) => beads.set([...drop.place, drop.radius], (i + 1) * 4));

    gl.disable(gl.BLEND);
    store.bind(programs!.skin, skin);
    gl.uniform4fv(at.skin.spikes, spikes);
    gl.uniform4f(at.skin.reach, ...blob.reach.way, blob.reach.height);
    gl.uniform1f(at.skin.body, blob.body);
    gl.uniform1fv(at.skin.egg, blob.egg);
    gl.uniform1fv(at.skin.pear, blob.pear);
    store.cover();
    const swell = [...blob.egg, ...blob.pear].reduce((sum, part) => sum + part * part, 0);
    return Math.max(tallest, blob.body + blob.reach.height + Math.sqrt(swell)) + 0.03;
  }

  function drawLiquid(frame: Frame, part: ReturnType<typeof crop>): Target & { used: readonly [number, number] } {
    const { size, view, scale, detail } = frame;
    // As fine wherever the drops have got to, or the picture would shift as they went.
    const room = (ROOM / box.distance) * scale;
    const dpr = size.pixelWidth / size.width;
    const share = shareOf({ ...size, width: room, height: room, pixelWidth: room * dpr, pixelHeight: room * dpr }, MOST_PIXELS, detail, FINEST);
    const [width, height] = [Math.max(1, Math.round(part.width * share)), Math.max(1, Math.round(part.height * share))];
    const { frame: into, picture } = fit(width, height);
    const eye = view.toward.map(axis => axis * box.distance) as [number, number, number];

    gl.bindFramebuffer(gl.FRAMEBUFFER, into);
    gl.viewport(0, 0, width, height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);

    gl.useProgram(programs!.liquid);
    look(at.liquid, frame, part);
    gl.uniform3f(at.liquid.eye, ...eye);
    gl.uniform3f(at.liquid.middle, ...blob.place);
    gl.uniform4fv(at.liquid.spikes, spikes);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, skin.texture);
    gl.uniform1i(at.liquid.skin, 0);
    gl.bindVertexArray(fine.array);
    gl.drawElements(gl.TRIANGLES, fine.count, gl.UNSIGNED_INT, 0);

    gl.useProgram(programs!.bead);
    look(at.bead, frame, part);
    gl.uniform3f(at.bead.eye, ...eye);
    gl.uniform4fv(at.bead.beads, beads);
    gl.uniform4f(at.bead.drop, ...blob.place, blob.size);
    gl.bindVertexArray(coarse.array);
    gl.drawElementsInstanced(gl.TRIANGLES, coarse.count, gl.UNSIGNED_INT, 0, blob.drops.length + 1);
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
    const tallest = shape();
    const part = crop(frame, tallest);
    const liquid = drawLiquid(frame, part);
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
    gl.uniform4f(at.floor.drop, ...blob.place, blob.size * 1.1);
    gl.uniform4fv(at.floor.beads, beads);
    const flat = Math.hypot(view.toward[0], view.toward[2]) || 1;
    gl.uniform2f(at.floor.thrown, (view.toward[0] / flat) * 0.1, (view.toward[2] / flat) * 0.1);
    store.quad();

    store.bind(programs!.lay, null, [liquid.texture]);
    gl.uniform1i(at.lay.picture, 0);
    gl.uniform4f(at.lay.frame, part.x, part.y, liquid.used[0] / liquid.width / part.width, liquid.used[1] / liquid.height / part.height);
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
