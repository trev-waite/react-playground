import type { BrowserContext } from "playwright";

export const SHADER_WAIT = "[Shader wait]";

/**
 * Raises a page error when a page stops for a shader that is still compiling: a big one holds every card for up to a
 * second the first time a browser meets it. It counts waits, never times them, so a fast machine fails as surely as a
 * slow one. A WebGL program is still compiling until the page has been told otherwise, which it never is in the task
 * that first asks. How a card goes about it is its own affair, but for one call: making a WebGPU pipeline without
 * `Async` may or may not wait, and the page cannot tell which, so here it always counts.
 *
 * With `parallel` off, the browser has no way to compile WebGL shaders off the page's thread, as some have not. Waiting
 * is then all a page can do, so only WebGPU is watched.
 */
export function watchShaderWaits(context: BrowserContext, parallel: boolean) {
  return context.addInitScript(({ failure, parallel }) => {
    const EXTENSION = "KHR_parallel_shader_compile";
    const COMPLETION_STATUS = 0x91b1;
    /** More questions than this in one task, and the page is holding itself up to ask them. */
    const MAX_ASKED = 50;
    const wanted = (name: string) => name.toLowerCase() === EXTENSION.toLowerCase();
    const reported = new Set<string>();

    function report(where: string, what: string) {
      if (reported.has(where)) return;
      reported.add(where);
      reportError(new Error(`${failure} ${where} ${what}`));
    }

    function watchPipelines() {
      if (typeof GPUDevice === "undefined") return;
      for (const name of ["createRenderPipeline", "createComputePipeline"] as const) {
        const create = GPUDevice.prototype[name] as (this: GPUDevice, descriptor: { label?: string }) => unknown;
        Object.assign(GPUDevice.prototype, {
          [name](this: GPUDevice, descriptor: { label?: string }) {
            report(`WebGPU pipeline ${descriptor.label || "without a label"}`, `was made with ${name}, which can hold every animation on the page until its shaders compile. Await ${name}Async, or an effect's \`compile\`, before the first frame.`);
            return create.call(this, descriptor);
          },
        });
      }
    }

    function watchPrograms(gl: WebGLRenderingContext | WebGL2RenderingContext) {
      /** What is compiling, how often this task has asked after it, and whether a later task may hear that it is done. */
      const compiling = new WeakMap<WebGLProgram | WebGLShader, { asked: number; told: boolean }>();
      const shaders = new WeakMap<WebGLProgram, WebGLShader[]>();
      const native = new WeakSet<object>();
      const { getExtension, getSupportedExtensions, compileShader, linkProgram, attachShader, getProgramParameter, getShaderParameter } = gl;

      function wait(context: WebGLRenderingContext | WebGL2RenderingContext, asked: WebGLProgram | WebGLShader | null, how: string) {
        if (!asked || !compiling.has(asked) || context.isContextLost()) return;
        compiling.delete(asked);
        const card = context.canvas instanceof HTMLCanvasElement && context.canvas.closest("[data-deck-card]")?.getAttribute("data-deck-card");
        report(card || "A canvas outside the page", `${how} a shader that may still be compiling, which holds the whole page until it is done. ` +
          `Ask for COMPLETION_STATUS_KHR (${EXTENSION}) once in each of several tasks until it is true, or give the shaders to startGlCanvas as \`programs\`, or to whenLinked, which do.`);
      }

      /** Whether it has compiled. Nothing has in the task that first asks, as it would not have on a slow machine. */
      function completed(context: WebGLRenderingContext | WebGL2RenderingContext, asked: WebGLProgram | WebGLShader, answer: () => unknown) {
        const state = compiling.get(asked);
        if (!state) return true;
        if (!state.told) {
          // A message arrives in a task of its own, and a check that stops the page's clock does not stop it.
          if (!state.asked++) {
            const { port1, port2 } = new MessageChannel();
            port1.onmessage = () => {
              state.told = true;
              port1.close();
            };
            port2.postMessage(null);
          }
          if (state.asked <= MAX_ASKED) return false;
          wait(context, asked, "asked over and over, without letting the page go on, after");
        }
        if (answer() === false) return false;
        compiling.delete(asked);
        for (const shader of shaders.get(asked) ?? []) compiling.delete(shader);
        return true;
      }

      // Chrome has no such extension when it draws without a GPU, as on a CI runner, so there the page gets this one.
      gl.getExtension = function (this: WebGLRenderingContext, name: string) {
        const extension = getExtension.call(this, name);
        if (!wanted(name)) return extension;
        if (extension) native.add(this);
        return extension ?? { COMPLETION_STATUS_KHR: COMPLETION_STATUS };
      } as typeof gl.getExtension;
      gl.getSupportedExtensions = function () {
        const names = getSupportedExtensions.call(this);
        return names && [...new Set([...names, EXTENSION])];
      };
      gl.compileShader = function (shader) {
        compiling.set(shader, { asked: 0, told: false });
        compileShader.call(this, shader);
      };
      gl.attachShader = function (program, shader) {
        shaders.set(program, [...(shaders.get(program) ?? []), shader]);
        attachShader.call(this, program, shader);
      };
      gl.linkProgram = function (program) {
        compiling.set(program, { asked: 0, told: false });
        linkProgram.call(this, program);
      };
      gl.getProgramParameter = function (program, name) {
        if (name === COMPLETION_STATUS) return completed(this, program, () => !native.has(this) || getProgramParameter.call(this, program, name));
        // The page set these two itself, so they need no compiler.
        if (name !== this.DELETE_STATUS && name !== this.ATTACHED_SHADERS) wait(this, program, "called getProgramParameter on");
        return getProgramParameter.call(this, program, name);
      };
      gl.getShaderParameter = function (shader, name) {
        if (name === COMPLETION_STATUS) return completed(this, shader, () => !native.has(this) || getShaderParameter.call(this, shader, name));
        if (name === this.COMPILE_STATUS) wait(this, shader, "called getShaderParameter on");
        return getShaderParameter.call(this, shader, name);
      };
      // Everything else that asks about a linked program, or needs it. WebGL 1 lacks some.
      const calls = gl as unknown as Record<string, ((this: object, asked: WebGLProgram, ...rest: unknown[]) => unknown) | undefined>;
      for (const name of [
        "useProgram", "validateProgram", "getProgramInfoLog", "getShaderInfoLog",
        "getUniformLocation", "getUniform", "getActiveUniform", "getActiveUniforms", "getUniformIndices",
        "getUniformBlockIndex", "getActiveUniformBlockName", "getActiveUniformBlockParameter", "uniformBlockBinding",
        "getAttribLocation", "getActiveAttrib", "getFragDataLocation", "getTransformFeedbackVarying",
      ]) {
        const call = calls[name];
        if (!call) continue;
        calls[name] = function (this: object, asked, ...rest) {
          wait(this as WebGLRenderingContext, asked, `called ${name} on`);
          return call.call(this, asked, ...rest);
        };
      }
    }

    watchPipelines();
    for (const gl of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
      if (parallel) {
        watchPrograms(gl);
        continue;
      }
      const { getExtension, getSupportedExtensions } = gl;
      gl.getExtension = function (this: WebGLRenderingContext, name: string) {
        return wanted(name) ? null : getExtension.call(this, name);
      } as typeof gl.getExtension;
      gl.getSupportedExtensions = function () {
        return getSupportedExtensions.call(this)?.filter(name => !wanted(name)) ?? null;
      };
    }
  }, { failure: SHADER_WAIT, parallel });
}
