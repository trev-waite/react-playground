import { beginLink, FULLSCREEN_VERTEX, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { STROKE_FLOATS } from "./box";
import { CAMERA_DISTANCE, COLUMNS, HALF_ROWS, spansWithin } from "./geodesic";
import {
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
  SHRINK_FRAGMENT,
  STROKE_FRAGMENT,
  STROKE_VERTEX,
  TRACE_FRAGMENT,
} from "./shaders";
import { glowOf, GRAINS, type Star } from "./star";
import type { View } from "./view";

const GLOW_LEVELS = 6;
const GRAIN_SIZE = 0.17;
/** The gas is mapped this often. In between, the trace turns the map as each orbit turns. */
const GAS_SECONDS = 0.06;
/** How far up the gas map a radius lies, as a share. */
const upMap = (radius: number) => Math.log(Math.min(MAP_FAR, Math.max(MAP_NEAR, radius)) / MAP_NEAR) / Math.log(MAP_FAR / MAP_NEAR);
const grainSize = (star: Star) => GRAIN_SIZE + Math.min(0.4, star.torn * 0.035);
/** How far from the hole the picture shows any gas, in tangents. */
const DISC_REACH = (DISC_EDGE + 1) / Math.sqrt(CAMERA_DISTANCE ** 2 - (DISC_EDGE + 1) ** 2);

type Target = { texture: WebGLTexture; frame: WebGLFramebuffer; width: number; height: number };

/** A whole star in the picture: where, how wide, which way it is drawn out, and how bright. */
export type Body = { x: number; y: number; radius: number; along: readonly [number, number]; length: number; strength: number; swept: number };

type Frame = {
  size: CanvasSize;
  /** CSS pixels per tangent of the angle from the hole. */
  scale: number;
  /** Where the hole is, in CSS pixels from the canvas's lower left. */
  center: readonly [number, number];
  /** The share of the canvas's own pixels the light is traced at. */
  detail: number;
  view: View;
  seconds: number;
  flare: number;
  stars: readonly Star[];
  bodies: readonly Body[];
  strokes: readonly number[];
  tint: readonly [number, number, number];
};

export type Renderer = { draw(frame: Frame): void; dispose(): void };

/** Whether a picture can hold light brighter than white. Older phones have only the half float extension; either will do. */
export function canGlow(gl: WebGL2RenderingContext): boolean {
  return Boolean(gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float"));
}

const SOURCES = {
  noise: [FULLSCREEN_VERTEX, NOISE_FRAGMENT],
  gas: [FULLSCREEN_VERTEX, GAS_FRAGMENT],
  light: [FULLSCREEN_VERTEX, LIGHT_FRAGMENT],
  grain: [GRAIN_VERTEX, GRAIN_FRAGMENT],
  trace: [FULLSCREEN_VERTEX, TRACE_FRAGMENT],
  shrink: [FULLSCREEN_VERTEX, SHRINK_FRAGMENT],
  grow: [FULLSCREEN_VERTEX, GROW_FRAGMENT],
  finish: [FULLSCREEN_VERTEX, FINISH_FRAGMENT],
  stroke: [STROKE_VERTEX, STROKE_FRAGMENT],
} as const;
type Name = keyof typeof SOURCES;

/** Yields while the shaders are still linking, off the page's thread where the browser can, then returns the renderer. */
export function* buildRenderer(gl: WebGL2RenderingContext, paths: Float32Array): Generator<undefined, Renderer | null, undefined> {
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const programs = {} as Record<Name, WebGLProgram>;
  let link: ReturnType<typeof beginLink> = null;
  let whole = false;
  try {
    // One at a time: given them all at once, Safari holds the page at the first question until every one is done.
    for (const name of Object.keys(SOURCES) as Name[]) {
      const [vertex, fragment] = SOURCES[name];
      link = beginLink(gl, vertex, fragment);
      while (link && parallel && !gl.getProgramParameter(link.program, parallel.COMPLETION_STATUS_KHR) && !gl.isContextLost()) yield;
      const program = link?.finish();
      link = null;
      if (!program) return null;
      programs[name] = program;
    }
    whole = true;
  } finally {
    if (!whole) {
      link?.dispose();
      for (const program of Object.values(programs)) gl.deleteProgram(program);
    }
  }

  const textures: WebGLTexture[] = [];
  const frames: WebGLFramebuffer[] = [];
  const buffers: WebGLBuffer[] = [];
  const arrays: WebGLVertexArrayObject[] = [];
  const empty = gl.createVertexArray();
  arrays.push(empty);

  function dispose() {
    for (const program of Object.values(programs)) gl.deleteProgram(program);
    for (const texture of textures) gl.deleteTexture(texture);
    for (const frame of frames) gl.deleteFramebuffer(frame);
    for (const buffer of buffers) gl.deleteBuffer(buffer);
    for (const array of arrays) gl.deleteVertexArray(array);
  }
  const uniforms = {
    gas: uniformsOf(gl, programs.gas, ["noise", "seconds"]),
    light: uniformsOf(gl, programs.light, ["gas"]),
    grain: uniformsOf(gl, programs.grain, ["glow", "size"]),
    trace: uniformsOf(gl, programs.trace, ["paths", "spans", "gas", "light", "center", "scale", "toward", "right", "up", "flare", "bodies", "stretch", "bodyCount", "torn", "band", "thread", "since", "coarse"]),
    shrink: uniformsOf(gl, programs.shrink, ["picture", "texel", "first"]),
    grow: uniformsOf(gl, programs.grow, ["picture", "size", "texel", "weight"]),
    finish: uniformsOf(gl, programs.finish, ["picture", "glow", "size"]),
    stroke: uniformsOf(gl, programs.stroke, ["picture", "depth", "size", "center", "dpr", "tint"]),
  };

  function texture(wrap: number, filter: number): WebGLTexture {
    const made = gl.createTexture();
    textures.push(made);
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return made;
  }

  function target(width: number, height: number, format: number, wrap: number, filter: number): Target {
    const made = texture(wrap, filter);
    const levels = filter === gl.LINEAR ? 1 : Math.floor(Math.log2(Math.max(width, height))) + 1;
    gl.texStorage2D(gl.TEXTURE_2D, levels, format, width, height);
    const frame = gl.createFramebuffer();
    frames.push(frame);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, made, 0);
    return { texture: made, frame, width, height };
  }

  function release(old: Target) {
    gl.deleteTexture(old.texture);
    gl.deleteFramebuffer(old.frame);
    textures.splice(textures.indexOf(old.texture), 1);
    frames.splice(frames.indexOf(old.frame), 1);
  }

  function bind(name: Name, into: Target | null, inputs: readonly WebGLTexture[] = []) {
    gl.useProgram(programs[name]);
    inputs.forEach((input, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, input);
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, into?.frame ?? null);
    if (into) gl.viewport(0, 0, into.width, into.height);
  }

  function cover() {
    gl.bindVertexArray(empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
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

  const grainBuffer = gl.createBuffer();
  const aliveBuffer = gl.createBuffer();
  const strokeBuffer = gl.createBuffer();
  buffers.push(grainBuffer, aliveBuffer, strokeBuffer);

  const grainArray = gl.createVertexArray();
  arrays.push(grainArray);
  gl.bindVertexArray(grainArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, grainBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, GRAINS * 16, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, aliveBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, GRAINS, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 1, gl.UNSIGNED_BYTE, false, 1, 0);

  const strokeArray = gl.createVertexArray();
  arrays.push(strokeArray);
  gl.bindVertexArray(strokeArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, strokeBuffer);
  for (const location of [0, 1]) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 4, gl.FLOAT, false, STROKE_FLOATS * 4, location * 16);
    gl.vertexAttribDivisor(location, 1);
  }

  let strokeData = new Float32Array(0);
  const bodyData = new Float32Array(MOST_BODIES * 4);
  const stretchData = new Float32Array(MOST_BODIES * 4);
  let picture: Target | null = null;
  let depth: Target | null = null;
  let glows: Target[] = [];

  function fit(width: number, height: number): { picture: Target; depth: Target } {
    if (picture && depth && picture.width === width && picture.height === height) return { picture, depth };
    for (const old of [picture, depth, ...glows]) if (old) release(old);
    depth = target(width, height, gl.R16F, gl.CLAMP_TO_EDGE, gl.LINEAR);
    picture = target(width, height, gl.RGBA16F, gl.CLAMP_TO_EDGE, gl.LINEAR);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, depth.texture, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    glows = [];
    for (let level = 1; level <= GLOW_LEVELS; level++) {
      glows.push(target(Math.max(1, width >> level), Math.max(1, height >> level), gl.RGBA16F, gl.CLAMP_TO_EDGE, gl.LINEAR));
    }
    return { picture, depth };
  }

  function blurred(map: Target) {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, map.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  function drawGas(seconds: number) {
    if (seconds >= mapped && seconds - mapped < GAS_SECONDS) return;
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

  function drawThread(torn: readonly Star[]) {
    bind("grain", thread);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(grainArray);
    for (const star of torn) {
      gl.bindBuffer(gl.ARRAY_BUFFER, grainBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, star.grains);
      gl.bindBuffer(gl.ARRAY_BUFFER, aliveBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, star.alive);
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
    draw({ size, scale, center, detail, view, seconds, flare, stars, bodies, strokes, tint }) {
      const { picture, depth } = fit(Math.max(1, Math.round(size.pixelWidth * detail)), Math.max(1, Math.round(size.pixelHeight * detail)));
      drawGas(seconds);
      const torn = stars.filter(star => star.torn >= 0);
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
        const low = upMap(Math.min(...torn.map(star => star.nearest - grainSize(star))));
        const high = upMap(Math.max(...torn.map(star => star.furthest + grainSize(star))));
        gl.uniform2f(at.band, (low + high) / 2, (high - low) / 2 + 2 / MAP_HEIGHT);
      }
      gl.uniform1f(at.since, seconds - mapped);
      gl.uniform1f(at.coarse, Math.min(1, Math.max(0, (1.5 - size.pixelWidth / size.width) * 2)));
      if (count > 0) {
        gl.uniform4fv(at.bodies, bodyData);
        gl.uniform4fv(at.stretch, stretchData);
      }
      if (count > 0) cover();
      else {
        // Without a star to glow across the picture, there is nothing to see beyond the disc.
        const reach = Math.ceil((DISC_REACH * scale * picture.width) / size.width) + 1;
        const [left, bottom] = [Math.floor((center[0] * picture.width) / size.width) - reach, Math.floor((center[1] * picture.height) / size.height) - reach];
        gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
        gl.clearBufferfv(gl.COLOR, 1, [9, 0, 0, 1]);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(left, bottom, reach * 2 + 1, reach * 2 + 1);
        cover();
        gl.disable(gl.SCISSOR_TEST);
      }

      drawGlow(picture);

      gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
      bind("finish", null, [picture.texture, glows[0]!.texture]);
      gl.uniform1i(uniforms.finish.picture, 0);
      gl.uniform1i(uniforms.finish.glow, 1);
      gl.uniform2f(uniforms.finish.size, size.pixelWidth, size.pixelHeight);
      cover();

      if (strokeData.length < strokes.length) strokeData = new Float32Array(Math.ceil(strokes.length * 1.5));
      strokeData.set(strokes);
      bind("stroke", null, [picture.texture, depth.texture]);
      gl.uniform1i(uniforms.stroke.picture, 0);
      gl.uniform1i(uniforms.stroke.depth, 1);
      gl.uniform2f(uniforms.stroke.size, size.pixelWidth, size.pixelHeight);
      gl.uniform2f(uniforms.stroke.center, (center[0] * size.pixelWidth) / size.width, (center[1] * size.pixelHeight) / size.height);
      gl.uniform1f(uniforms.stroke.dpr, size.pixelWidth / size.width);
      gl.uniform3f(uniforms.stroke.tint, ...tint);
      gl.bindVertexArray(strokeArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, strokeBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, strokeData, gl.DYNAMIC_DRAW, 0, strokes.length);
      gl.enable(gl.BLEND);
      // The brighter of the two, so where strokes meet or cross makes no bright spot.
      gl.blendEquation(gl.MAX);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, strokes.length / STROKE_FLOATS);
      gl.blendEquation(gl.FUNC_ADD);
      gl.disable(gl.BLEND);
    },
    dispose,
  };
}
