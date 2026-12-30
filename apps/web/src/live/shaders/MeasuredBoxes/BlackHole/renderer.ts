import { FULLSCREEN_VERTEX, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { createStore, linkPrograms, type Target } from "@/live/kit/glStore";
import { shareOf } from "@/live/shaders/MeasuredBoxes/startBox";
import { createStrokes, STROKE_VERTEX } from "@/live/shaders/MeasuredBoxes/strokes";
import { dot, type Vector, type View } from "@/live/shaders/MeasuredBoxes/view";
import { CAMERA_DISTANCE, COLUMNS, HALF_ROWS, spansWithin } from "./geodesic";
import {
  BLEND_FRAGMENT,
  DISC_EDGE,
  FINISH_FRAGMENT,
  GAS_FRAGMENT,
  GRAIN_FRAGMENT,
  GRAIN_VERTEX,
  GROW_FRAGMENT,
  LIGHT_FRAGMENT,
  LIGHT_HEIGHT,
  LIGHT_WIDTH,
  MAP_FAR,
  MAP_HEIGHT,
  MAP_NEAR,
  MAP_WIDTH,
  MOST_BODIES,
  NOISE_FRAGMENT,
  NOISE_HEIGHT,
  NOISE_WIDTH,
  ORBIT_FRAGMENT,
  ROW,
  SHRINK_FRAGMENT,
  STROKE_FRAGMENT,
  TRACE_FRAGMENT,
} from "./shaders";
import { glowOf, GRAINS, type Star } from "./star";

const GLOW_LEVELS = 6;
const GRAIN_SIZE = 0.14;
/** The gas is mapped this often, and less so at less detail. In between, the trace turns the map as each orbit turns. */
const GAS_SECONDS = 0.06;
/** How far up the gas map a radius lies, as a share. */
const upMap = (radius: number) => Math.log(Math.min(MAP_FAR, Math.max(MAP_NEAR, radius)) / MAP_NEAR) / Math.log(MAP_FAR / MAP_NEAR);
const grainSize = (star: Star) => GRAIN_SIZE + Math.min(0.4, star.torn * 0.03);
/** How far from the hole the picture shows any gas, in tangents. */
const DISC_REACH = (DISC_EDGE + 1) / Math.sqrt(CAMERA_DISTANCE ** 2 - (DISC_EDGE + 1) ** 2);

/** Most pixels to trace, before frames that come late lower it. */
const MOST_PIXELS = 1_600_000;
/** The share of each new frame in the picture, once it is blended with those before it. */
const FRESH = 0.14;
/** Looks taken at once for a still picture, and for the first of all, which has none before to blend with. */
const AT_ONCE = 12;
/** Radians the view may turn in a frame before what was seen is of no more use. */
const TURNED = 0.03;
/** A turn this far between still pictures leaves nothing worth blending. */
const LEAP = 0.1;
/** Seconds between pictures of one run of time, at most: a box that sits frames out still draws within this. */
const GAP = 0.25;
const TINT = [0.86, 0.9, 1] as const;

/** A whole star in the picture: where, how wide, which way it is drawn out, and how bright. */
export type Body = { x: number; y: number; radius: number; along: readonly [number, number]; length: number; strength: number; swept: number };

type Frame = {
  size: CanvasSize;
  /** CSS pixels per tangent of the angle from the hole. */
  scale: number;
  /** Where the hole is, in CSS pixels from the canvas's lower left. */
  center: readonly [number, number];
  /** The share of the usual detail to trace the light at. */
  detail: number;
  view: View;
  seconds: number;
  flare: number;
  stars: readonly Star[];
  bodies: readonly Body[];
  strokes: readonly number[];
};

type Renderer = { draw(frame: Frame): boolean; dispose(): void };

const SOURCES = {
  noise: [FULLSCREEN_VERTEX, NOISE_FRAGMENT],
  gas: [FULLSCREEN_VERTEX, GAS_FRAGMENT],
  light: [FULLSCREEN_VERTEX, LIGHT_FRAGMENT],
  orbit: [FULLSCREEN_VERTEX, ORBIT_FRAGMENT],
  grain: [GRAIN_VERTEX, GRAIN_FRAGMENT],
  trace: [FULLSCREEN_VERTEX, TRACE_FRAGMENT],
  blend: [FULLSCREEN_VERTEX, BLEND_FRAGMENT],
  shrink: [FULLSCREEN_VERTEX, SHRINK_FRAGMENT],
  grow: [FULLSCREEN_VERTEX, GROW_FRAGMENT],
  finish: [FULLSCREEN_VERTEX, FINISH_FRAGMENT],
  stroke: [STROKE_VERTEX, STROKE_FRAGMENT],
} as const;
type Name = keyof typeof SOURCES;

/** Yields while the shaders are still linking, then returns the renderer. */
export function* buildRenderer(gl: WebGL2RenderingContext, paths: Float32Array): Generator<undefined, Renderer | null, undefined> {
  const programs = yield* linkPrograms(gl, SOURCES);
  if (!programs) return null;
  const store = createStore(gl, programs);
  const { cover, target, texture } = store;
  const uniforms = {
    gas: uniformsOf(gl, programs.gas, ["noise", "seconds"]),
    light: uniformsOf(gl, programs.light, ["gas"]),
    orbit: uniformsOf(gl, programs.orbit, ["state", "since", "stepSize", "steps"]),
    grain: uniformsOf(gl, programs.grain, ["glow", "size", "state", "resident"]),
    trace: uniformsOf(gl, programs.trace, ["paths", "spans", "gas", "light", "center", "scale", "toward", "right", "up", "flare", "bodies", "stretch", "bodyCount", "torn", "band", "thread", "since", "nudge", "phase"]),
    blend: uniformsOf(gl, programs.blend, ["picture", "before", "fresh", "still"]),
    shrink: uniformsOf(gl, programs.shrink, ["picture", "texel", "first"]),
    grow: uniformsOf(gl, programs.grow, ["picture", "size", "texel", "weight"]),
    finish: uniformsOf(gl, programs.finish, ["picture", "blended", "glow", "size", "part"]),
    stroke: uniformsOf(gl, programs.stroke, ["picture", "depth", "tint"]),
  };

  function bind(name: Name, into: Target | null, inputs?: readonly WebGLTexture[]) {
    store.bind(programs![name], into, inputs);
  }

  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);

  const bent = texture(gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, COLUMNS, HALF_ROWS * 2, 0, gl.RED, gl.FLOAT, paths);
  const spans = texture(gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, 1, HALF_ROWS * 2, 0, gl.RG, gl.FLOAT, spansWithin(paths, DISC_EDGE));

  const noise = target(NOISE_WIDTH, NOISE_HEIGHT, gl.RGBA8, gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  bind("noise", noise);
  cover();
  gl.bindTexture(gl.TEXTURE_2D, noise.texture);
  gl.generateMipmap(gl.TEXTURE_2D);

  const gas = target(MAP_WIDTH, MAP_HEIGHT, gl.RGBA16F, gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR);
  const light = target(LIGHT_WIDTH, LIGHT_HEIGHT, gl.R16F, gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR);
  const thread = target(MAP_WIDTH, MAP_HEIGHT, gl.R16F, gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR);
  let mapped = -Infinity;

  const grainBuffer = store.buffer();
  const aliveBuffer = store.buffer();
  const grainArray = store.array();
  gl.bindVertexArray(grainArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, grainBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, GRAINS * 16, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, aliveBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, GRAINS, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 1, gl.UNSIGNED_BYTE, false, 1, 0);

  const lines = createStrokes(gl, store, programs.stroke);
  const bodyData = new Float32Array(MOST_BODIES * 4);
  const stretchData = new Float32Array(MOST_BODIES * 4);
  let picture: Target | null = null;
  let depth: Target | null = null;
  let glows: Target[] = [];
  /** The blended picture, and the one before it. */
  let blends: [Target, Target] | null = null;
  let frames = 0;
  let last: { seconds: number; toward: Vector } | null = null;
  /** Whether time runs from picture to picture, so the next will add to this one. */
  let running = false;
  /** Whether the still picture was only glanced at as it turned, and owes its looks once it stops. */
  let rough = false;

  function fit(width: number, height: number): { picture: Target; depth: Target; blends: [Target, Target]; anew: boolean } {
    if (picture && depth && blends && picture.width === width && picture.height === height) return { picture, depth, blends, anew: false };
    for (const old of [picture, depth, ...(blends ?? []), ...glows]) if (old) store.release(old);
    depth = target(width, height, gl.R16F, gl.CLAMP_TO_EDGE, gl.LINEAR);
    picture = target(width, height, gl.RGBA16F, gl.CLAMP_TO_EDGE, gl.LINEAR);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, depth.texture, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    glows = [];
    for (let level = 1; level <= GLOW_LEVELS; level++) {
      glows.push(target(Math.max(1, width >> level), Math.max(1, height >> level), gl.RGBA16F, gl.CLAMP_TO_EDGE, gl.LINEAR));
    }
    const blank = () => {
      const made = target(width, height, gl.RGBA16F);
      // Clear beyond the disc, where nothing is blended.
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
      return made;
    };
    blends = [blank(), blank()];
    return { picture, depth, blends, anew: true };
  }

  function blurred(map: Target) {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, map.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  function drawGas(seconds: number, detail: number) {
    if (seconds >= mapped && seconds - mapped < GAS_SECONDS / detail ** 3) return;
    mapped = seconds;
    bind("gas", gas, [noise.texture]);
    gl.uniform1i(uniforms.gas.noise, 0);
    gl.uniform1f(uniforms.gas.seconds, seconds);
    cover();
    blurred(gas);
    bind("light", light, [gas.texture]);
    gl.uniform1i(uniforms.light.gas, 0);
    cover();
    blurred(light);
  }

  const orbits = new Map<Star, { current: Target; next: Target; since: number }>();
  function particles() {
    const made = target(ROW, GRAINS / ROW, gl.RGBA32F, gl.CLAMP_TO_EDGE, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return made;
  }

  function orbit(star: Star) {
    if (!star.seed) return;
    let pair = orbits.get(star);
    if (!pair) {
      pair = { current: particles(), next: particles(), since: 0 };
      orbits.set(star, pair);
      gl.bindTexture(gl.TEXTURE_2D, pair.current.texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ROW, GRAINS / ROW, gl.RGBA, gl.FLOAT, star.seed);
    }
    // A reduced-motion tap or a restored context may owe several seconds at once.
    while (pair.since < star.torn) {
      const until = Math.min(star.torn, pair.since + 0.5);
      const elapsed = until - pair.since;
      const steps = Math.max(1, Math.round(elapsed * 120));
      bind("orbit", pair.next, [pair.current.texture]);
      gl.uniform1i(uniforms.orbit.state, 0);
      gl.uniform1f(uniforms.orbit.since, pair.since);
      gl.uniform1f(uniforms.orbit.stepSize, elapsed / steps);
      gl.uniform1i(uniforms.orbit.steps, steps);
      cover();
      [pair.current, pair.next] = [pair.next, pair.current];
      pair.since = until;
    }
  }

  function drawThread(torn: readonly Star[]) {
    for (const star of torn) orbit(star);
    bind("grain", thread);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniform1i(uniforms.grain.state, 0);
    gl.activeTexture(gl.TEXTURE0);
    for (const star of torn) {
      const pair = orbits.get(star);
      gl.uniform1i(uniforms.grain.resident, pair ? 1 : 0);
      gl.bindVertexArray(pair ? store.empty : grainArray);
      gl.bindTexture(gl.TEXTURE_2D, pair?.current.texture ?? noise.texture);
      if (!pair) {
        gl.bindBuffer(gl.ARRAY_BUFFER, grainBuffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, star.grains);
        gl.bindBuffer(gl.ARRAY_BUFFER, aliveBuffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, star.alive);
      }
      gl.uniform1f(uniforms.grain.glow, (16 * glowOf(star)) / GRAINS);
      gl.uniform1f(uniforms.grain.size, grainSize(star));
      gl.drawArraysInstanced(gl.POINTS, 0, GRAINS, 2);
    }
    gl.disable(gl.BLEND);
    blurred(thread);
  }

  function drawGlow(from: Target) {
    let source = from;
    for (const [level, next] of glows.entries()) {
      bind("shrink", next, [source.texture]);
      gl.uniform1i(uniforms.shrink.picture, 0);
      gl.uniform2f(uniforms.shrink.texel, 1 / source.width, 1 / source.height);
      gl.uniform1i(uniforms.shrink.first, level === 0 ? 1 : 0);
      cover();
      source = next;
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let level = glows.length - 1; level > 0; level--) {
      const [small, large] = [glows[level]!, glows[level - 1]!];
      bind("grow", large, [small.texture]);
      gl.uniform1i(uniforms.grow.picture, 0);
      gl.uniform2f(uniforms.grow.size, large.width, large.height);
      gl.uniform2f(uniforms.grow.texel, 1 / small.width, 1 / small.height);
      gl.uniform1f(uniforms.grow.weight, 0.72);
      cover();
    }
    gl.disable(gl.BLEND);
  }

  return {
    draw({ size, scale, center, detail, view, seconds, flare, stars, bodies, strokes }) {
      const share = shareOf(size, MOST_PIXELS, detail);
      const { picture, depth, blends, anew } = fit(Math.max(1, Math.round(size.pixelWidth * share)), Math.max(1, Math.round(size.pixelHeight * share)));
      drawGas(seconds, detail);
      const torn = stars.filter(star => star.torn >= 0);
      for (const [star, pair] of orbits) if (!torn.includes(star)) {
        store.release(pair.current);
        store.release(pair.next);
        orbits.delete(star);
      }
      if (torn.length > 0) drawThread(torn);

      bind("trace", picture, [bent, gas.texture, light.texture, spans, thread.texture]);
      const at = uniforms.trace;
      gl.uniform1i(at.paths, 0);
      gl.uniform1i(at.gas, 1);
      gl.uniform1i(at.light, 2);
      gl.uniform1i(at.spans, 3);
      gl.uniform1i(at.thread, 4);
      gl.uniform2f(at.center, (center[0] * picture.width) / size.width, (center[1] * picture.height) / size.height);
      gl.uniform1f(at.scale, (scale * picture.width) / size.width);
      gl.uniform3f(at.toward, ...view.toward);
      gl.uniform3f(at.right, ...view.right);
      gl.uniform3f(at.up, ...view.up);
      gl.uniform1f(at.flare, flare);
      const count = Math.min(MOST_BODIES, bodies.length);
      for (let i = 0; i < count; i++) {
        const body = bodies[i]!;
        bodyData.set([body.x, body.y, 1 / body.radius ** 2, body.strength], i * 4);
        stretchData.set([body.along[0], body.along[1], 1 - 1 / body.length ** 2, body.swept], i * 4);
      }
      gl.uniform1i(at.bodyCount, count);
      gl.uniform1i(at.torn, torn.length > 0 ? 1 : 0);
      if (torn.length > 0) {
        // Sampled radii cannot bound the outliers in a resident thread.
        const low = orbits.size ? 0 : upMap(Math.min(...torn.map(star => star.nearest - grainSize(star))));
        const high = orbits.size ? 1 : upMap(Math.max(...torn.map(star => star.furthest + grainSize(star))));
        gl.uniform2f(at.band, (low + high) / 2, (high - low) / 2 + 2 / MAP_HEIGHT);
      }
      gl.uniform1f(at.since, seconds - mapped);
      if (count > 0) {
        gl.uniform4fv(at.bodies, bodyData);
        gl.uniform4fv(at.stretch, stretchData);
      }

      // Without a star to glow across the picture, there is nothing to see beyond the disc.
      const reach = Math.ceil((DISC_REACH * scale * picture.width) / size.width) + 1;
      const [left, bottom] = [Math.floor((center[0] * picture.width) / size.width) - reach, Math.floor((center[1] * picture.height) / size.height) - reach];
      const passed = last ? seconds - last.seconds : 0;
      const turned = last ? Math.acos(Math.min(1, dot(last.toward, view.toward))) : 0;
      // A resize draws again in the same moment, which says nothing of whether time runs.
      if (passed !== 0) running = passed > 0 && passed <= GAP;
      const lost = anew || !last || passed < 0 || passed > GAP || (!running && (turned > LEAP || (rough && turned < 1e-6)));
      const still = !running && (lost || turned < 1e-6);
      const looks = !still ? 1 : lost ? AT_ONCE : 0;
      rough = !running && !still;
      last = { seconds, toward: view.toward };
      gl.enable(gl.SCISSOR_TEST);
      for (let look = 0; look < looks; look++) {
        frames++;
        bind("trace", picture, [bent, gas.texture, light.texture, spans, thread.texture]);
        gl.uniform2f(at.nudge, ((frames * 0.754878) % 1) - 0.5, ((frames * 0.56984) % 1) - 0.5);
        gl.uniform1f(at.phase, still ? look / looks : (frames * 0.618034) % 1);
        if (count > 0) gl.scissor(0, 0, picture.width, picture.height);
        else {
          gl.disable(gl.SCISSOR_TEST);
          gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
          gl.clearBufferfv(gl.COLOR, 1, [9, 0, 0, 1]);
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(left, bottom, reach * 2 + 1, reach * 2 + 1);
        }
        cover();
        blends.reverse();
        bind("blend", blends[0], [picture.texture, blends[1].texture]);
        gl.uniform1i(uniforms.blend.picture, 0);
        gl.uniform1i(uniforms.blend.before, 1);
        gl.uniform1f(uniforms.blend.fresh, lost ? 1 / (look + 1) : Math.min(1, FRESH + turned / TURNED));
        gl.uniform1i(uniforms.blend.still, still ? 1 : 0);
        gl.scissor(left, bottom, reach * 2 + 1, reach * 2 + 1);
        cover();
      }
      gl.disable(gl.SCISSOR_TEST);

      drawGlow(picture);

      gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
      bind("finish", null, [picture.texture, glows[0]!.texture, blends[0].texture]);
      gl.uniform1i(uniforms.finish.picture, 0);
      gl.uniform1i(uniforms.finish.glow, 1);
      gl.uniform1i(uniforms.finish.blended, 2);
      gl.uniform4f(uniforms.finish.part, (left + 1) / picture.width, (bottom + 1) / picture.height, (left + reach * 2) / picture.width, (bottom + reach * 2) / picture.height);
      gl.uniform2f(uniforms.finish.size, size.pixelWidth, size.pixelHeight);
      cover();

      bind("stroke", null, [blends[0].texture, depth.texture]);
      gl.uniform1i(uniforms.stroke.picture, 0);
      gl.uniform1i(uniforms.stroke.depth, 1);
      gl.uniform3f(uniforms.stroke.tint, ...TINT);
      gl.enable(gl.BLEND);
      // The brighter of the two, so where strokes meet or cross makes no bright spot.
      gl.blendEquation(gl.MAX);
      lines.draw(strokes, size, center);
      gl.blendEquation(gl.FUNC_ADD);
      gl.disable(gl.BLEND);
      return rough;
    },
    dispose: store.dispose,
  };
}
