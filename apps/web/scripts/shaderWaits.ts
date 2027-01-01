import type { BrowserContext } from "playwright";

export const SHADER_WAIT = "[Shader wait]";

/**
 * Raises a page error when a page stops for a shader that is still compiling: a big one holds every card for up to a
 * second the first time a browser meets it. It counts waits, never times them, so a fast machine fails as surely as a
 * slow one: a WebGL program is still compiling until the page has been told otherwise, which is never at the first
 * question, and a WebGPU pipeline must be asked for with an `Async` call. How a card goes about it is its own affair.
 */
export function watchShaderWaits(context: BrowserContext) {
  return context.addInitScript(failure => {
    const COMPLETION_STATUS = 0x91b1;
    /** What is compiling, and whether the page has been told it may still be. */
    const compiling = new WeakMap<WebGLProgram | WebGLShader, { told: boolean }>();
    const shaders = new WeakMap<WebGLProgram, WebGLShader[]>();
    const reported = new Set<string>();

    function report(where: string, what: string) {
      if (reported.has(where)) return;
      reported.add(where);
      reportError(new Error(`${failure} ${where} ${what}`));
    }

    for (const gl of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
      const { getExtension, compileShader, linkProgram, attachShader, getProgramParameter, getShaderParameter } = gl;

      function wait(context: WebGLRenderingContext | WebGL2RenderingContext, asked: WebGLProgram | WebGLShader | null, call: string) {
        if (!asked || !compiling.has(asked) || context.isContextLost()) return;
        compiling.delete(asked);
        const card = context.canvas instanceof HTMLCanvasElement && context.canvas.closest("[data-deck-card]")?.getAttribute("data-deck-card");
        report(card || "A canvas outside the page", `called ${call} on a shader that may still be compiling, which holds the whole page until it is done. ` +
          "Ask for COMPLETION_STATUS_KHR (KHR_parallel_shader_compile) on later tasks until it is true, or give the shaders to startGlCanvas as `programs`, which does.");
      }

      /** Whether it has compiled. The first answer is always no, as it would be on a slow machine. */
      function completed(asked: WebGLProgram | WebGLShader, answer: () => unknown) {
        const state = compiling.get(asked);
        if (!state) return true;
        if (!state.told) {
          state.told = true;
          return false;
        }
        if (answer() === false) return false;
        compiling.delete(asked);
        for (const shader of shaders.get(asked) ?? []) compiling.delete(shader);
        return true;
      }

      // Chrome has no such extension when it draws without a GPU, as on a CI runner, so there the page gets this one.
      const native = new WeakSet<object>();
      gl.getExtension = function (this: WebGLRenderingContext, name: string) {
        const extension = getExtension.call(this, name);
        if (name.toUpperCase() !== "KHR_PARALLEL_SHADER_COMPILE") return extension;
        if (extension) native.add(this);
        return extension ?? { COMPLETION_STATUS_KHR: COMPLETION_STATUS };
      } as typeof gl.getExtension;
      gl.compileShader = function (shader) {
        compiling.set(shader, { told: false });
        compileShader.call(this, shader);
      };
      gl.attachShader = function (program, shader) {
        shaders.set(program, [...(shaders.get(program) ?? []), shader]);
        attachShader.call(this, program, shader);
      };
      gl.linkProgram = function (program) {
        compiling.set(program, { told: false });
        linkProgram.call(this, program);
      };
      gl.getProgramParameter = function (program, name) {
        if (name === COMPLETION_STATUS) return completed(program, () => !native.has(this) || getProgramParameter.call(this, program, name));
        if (name === this.LINK_STATUS || name === this.ACTIVE_UNIFORMS || name === this.ACTIVE_ATTRIBUTES) wait(this, program, "getProgramParameter");
        return getProgramParameter.call(this, program, name);
      };
      gl.getShaderParameter = function (shader, name) {
        if (name === COMPLETION_STATUS) return completed(shader, () => !native.has(this) || getShaderParameter.call(this, shader, name));
        if (name === this.COMPILE_STATUS) wait(this, shader, "getShaderParameter");
        return getShaderParameter.call(this, shader, name);
      };
      for (const name of ["useProgram", "getUniformLocation", "getAttribLocation", "getProgramInfoLog", "getShaderInfoLog"] as const) {
        const call = gl[name] as (this: object, asked: WebGLProgram, ...rest: unknown[]) => unknown;
        Object.assign(gl, {
          [name](this: WebGLRenderingContext, asked: WebGLProgram, ...rest: unknown[]) {
            wait(this, asked, name);
            return call.call(this, asked, ...rest);
          },
        });
      }
    }

    if (typeof GPUDevice === "undefined") return;
    for (const name of ["createRenderPipeline", "createComputePipeline"] as const) {
      const create = GPUDevice.prototype[name] as (this: GPUDevice, descriptor: { label?: string }) => unknown;
      Object.assign(GPUDevice.prototype, {
        [name](this: GPUDevice, descriptor: { label?: string }) {
          report(`WebGPU pipeline ${descriptor.label || "without a label"}`, `was made with ${name}, which holds every animation on the page until its shaders compile. Await ${name}Async, or an effect's \`compile\`, before the first frame.`);
          return create.call(this, descriptor);
        },
      });
    }
  }, SHADER_WAIT);
}
