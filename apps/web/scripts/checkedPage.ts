import type { Browser, BrowserContext, BrowserContextOptions } from "playwright";
import { SHADER_WAIT, watchShaderWaits } from "./shaderWaits.ts";

/**
 * Safari may end a page that holds about 1.5 GB on an iPhone, less on one with little memory: https://webkit.org/b/277848.
 * For each indexed draw with a `flat` shader value, it also writes the indices anew. Until WebKit mended it late in 2026,
 * each buffer reached from the start of the mesh's indices to the end of the draw. Several frames' worth are alive at
 * once: F1 Aero wrote 722 MB a frame, held 3.5 GB and crashed. This limit keeps them near a tenth of what a page may hold.
 */
const MAX_MB = 32;
const FAILURE = "[Safari index budget]";
/**
 * Chrome's flags for WebGPU without a physical GPU, as on a CI runner. Without a Vulkan of its own, Chrome on Linux cannot
 * back a WebGPU canvas, and drops every graphics context on the page when one is first drawn.
 */
export const SOFTWARE_WEBGPU = ["--enable-unsafe-webgpu", "--use-angle=swiftshader", "--use-vulkan=swiftshader", "--enable-features=Vulkan"];

const guarded = new WeakSet<BrowserContext>();

/** All built checks share the budget and the watch for shader waits, including those that do not otherwise collect page errors. */
export async function checkedPage(host: Browser | BrowserContext, options?: BrowserContextOptions, { parallelShaders = true } = {}) {
  const page = await host.newPage(options);
  const context = page.context();
  if (guarded.has(context)) return page;
  guarded.add(context);
  context.on("weberror", error => {
    if ([FAILURE, SHADER_WAIT].some(failure => error.error().message.includes(failure))) {
      console.error(error.error().message);
      process.exitCode = 1;
    }
  });
  await limitRewrittenIndices(context);
  await watchShaderWaits(context, parallelShaders);
  return page;
}

/** Raises a page error once a frame would have Safari rewrite too many indices. Any browser can count them, so the check needs no Mac. */
function limitRewrittenIndices(context: BrowserContext) {
  return context.addInitScript(({ maxMb, failure }) => {
    const flat = new WeakSet<WebGLShader | WebGLProgram>();
    const current = new WeakMap<WebGL2RenderingContext, WebGLProgram | null>();
    const gl = WebGL2RenderingContext.prototype;
    const { shaderSource, attachShader, useProgram, drawElements, drawElementsInstanced, drawRangeElements } = gl;
    let bytes = 0,
      draws = 0,
      reported = false;
    function count(context: WebGL2RenderingContext, mode: number, indices: number, type: number, offset: number) {
      const program = current.get(context);
      if (!program || !flat.has(program) || mode === gl.POINTS || reported) return;
      if (!draws++) requestAnimationFrame(() => (bytes = draws = 0));
      const size = type === gl.UNSIGNED_INT ? 4 : 2;
      // Strips and fans become separate triangles, up to three times the indices.
      bytes += mode === gl.TRIANGLES ? offset + indices * size : 3 * (offset + indices * size);
      if (bytes <= maxMb * 2 ** 20) return;
      reported = true;
      const card = context.canvas instanceof HTMLCanvasElement && context.canvas.closest("[data-deck-card]")?.getAttribute("data-deck-card");
      reportError(new Error(`${failure} ${card || "a canvas"} would have Safari rewrite over ${maxMb} MB of indices in a frame. Far more has crashed iPhones. Pass its flat shader values as plain ones, or draw fewer ranges of a large mesh.`));
    }
    gl.shaderSource = function (shader, source) {
      if (/^\s*flat\s+(in|out)\b/m.test(source)) flat.add(shader);
      shaderSource.call(this, shader, source);
    };
    gl.attachShader = function (program, shader) {
      if (flat.has(shader)) flat.add(program);
      attachShader.call(this, program, shader);
    };
    gl.useProgram = function (program) {
      current.set(this, program);
      useProgram.call(this, program);
    };
    gl.drawElements = function (mode, indices, type, offset) {
      count(this, mode, indices, type, offset);
      drawElements.call(this, mode, indices, type, offset);
    };
    gl.drawRangeElements = function (mode, start, end, indices, type, offset) {
      count(this, mode, indices, type, offset);
      drawRangeElements.call(this, mode, start, end, indices, type, offset);
    };
    gl.drawElementsInstanced = function (mode, indices, type, offset, instances) {
      count(this, mode, indices, type, offset);
      drawElementsInstanced.call(this, mode, indices, type, offset, instances);
    };
  }, { maxMb: MAX_MB, failure: FAILURE });
}
