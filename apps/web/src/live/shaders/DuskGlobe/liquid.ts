import type { createStore, Target } from "@/live/kit/glStore";
import { uniformsOf } from "@/live/kit/glCanvas";
import { SKY_SHADES, skyRamp } from "./sky";

const FLOW_CELLS = 192;
const STRAY_CELLS = 640;
const PRESSURE_ROUNDS = 22;
/** How hard a color is pulled back to its own height, for each globe's width it is away, a second a second. */
const PULL = 5.5;
const DRAG = 0.6;
/** Keeps small eddies turning that the grid would otherwise smooth away. */
const CURL = 1.2;
/** How fast colors that mixed come apart again, a second, just after a stir and once it has long been left alone. */
const HEAL = 0.1;
const HEAL_LATE = 0.9;
const HEAL_AFTER = 4.5;
/** Left alone this long, the sky is back where it was. */
const CALM_SECONDS = 15;

export type Stir = {
  /** Where the hand was and is, across the globe from 0 to 1, and how fast it moves, in globes a second. */
  from: readonly [number, number];
  to: readonly [number, number];
  speed: readonly [number, number];
  grip: number;
  reach: number;
};
export type Puff = { at: readonly [number, number]; size: number; speed: number };

type Programs = Record<"flow" | "divergence" | "pressure" | "settle" | "stray", WebGLProgram>;
type Pair = { now: Target; next: Target };

export function pourLiquid(gl: WebGL2RenderingContext, store: ReturnType<typeof createStore>, programs: Programs) {
  const pair = (cells: number, format: number): Pair => ({ now: store.target(cells, cells, format), next: store.target(cells, cells, format) });
  const flow = pair(FLOW_CELLS, gl.RG16F);
  const pressure = pair(FLOW_CELLS, gl.R16F);
  const divergence = store.target(FLOW_CELLS, FLOW_CELLS, gl.R16F);
  const stray = pair(STRAY_CELLS, gl.R16F);
  const ramp = store.texture(gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, SKY_SHADES, 1, 0, gl.RGBA, gl.FLOAT, skyRamp());

  const flowUniforms = uniformsOf(gl, programs.flow, ["uFlow", "uStray", "uSeconds", "uPull", "uDrag", "uCurl", "uHand", "uPush", "uReach", "uPuff"]);
  const divergenceUniforms = uniformsOf(gl, programs.divergence, ["uFlow"]);
  const pressureUniforms = uniformsOf(gl, programs.pressure, ["uPressure", "uDivergence"]);
  const settleUniforms = uniformsOf(gl, programs.settle, ["uPressure", "uFlow"]);
  const strayUniforms = uniformsOf(gl, programs.stray, ["uFlow", "uStray", "uSeconds", "uHeal"]);
  let alone = Infinity;

  function swap(of: Pair) {
    [of.now, of.next] = [of.next, of.now];
  }

  function still() {
    gl.clearColor(0, 0, 0, 0);
    for (const target of [flow.now, flow.next, pressure.now, pressure.next, stray.now, stray.next]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    alone = Infinity;
  }
  still();

  return {
    ramp,
    get stray() {
      return stray.now.texture;
    },
    get calm() {
      return alone === Infinity;
    },

    step(seconds: number, stir: Stir | null, puff: Puff | null) {
      if (stir || puff) alone = 0;
      else alone += seconds;
      if (alone === Infinity) return;
      if (alone > CALM_SECONDS) {
        still();
        return;
      }

      store.bind(programs.flow, flow.next, [flow.now.texture, stray.now.texture]);
      gl.uniform1i(flowUniforms.uStray, 1);
      gl.uniform1f(flowUniforms.uSeconds, seconds);
      gl.uniform1f(flowUniforms.uPull, PULL);
      gl.uniform1f(flowUniforms.uDrag, DRAG);
      gl.uniform1f(flowUniforms.uCurl, CURL);
      gl.uniform4f(flowUniforms.uHand, stir?.from[0] ?? 0, stir?.from[1] ?? 0, stir?.to[0] ?? 0, stir?.to[1] ?? 0);
      gl.uniform3f(flowUniforms.uPush, stir?.speed[0] ?? 0, stir?.speed[1] ?? 0, stir?.grip ?? 0);
      gl.uniform1f(flowUniforms.uReach, stir?.reach ?? 1);
      gl.uniform4f(flowUniforms.uPuff, puff?.at[0] ?? 0, puff?.at[1] ?? 0, puff?.size ?? 1, puff?.speed ?? 0);
      store.cover();
      swap(flow);

      store.bind(programs.divergence, divergence, [flow.now.texture]);
      gl.uniform1i(divergenceUniforms.uFlow, 0);
      store.cover();

      for (let round = 0; round < PRESSURE_ROUNDS; round++) {
        store.bind(programs.pressure, pressure.next, [pressure.now.texture, divergence.texture]);
        gl.uniform1i(pressureUniforms.uDivergence, 1);
        store.cover();
        swap(pressure);
      }

      store.bind(programs.settle, flow.next, [pressure.now.texture, flow.now.texture]);
      gl.uniform1i(settleUniforms.uFlow, 1);
      store.cover();
      swap(flow);

      store.bind(programs.stray, stray.next, [flow.now.texture, stray.now.texture]);
      gl.uniform1i(strayUniforms.uStray, 1);
      gl.uniform1f(strayUniforms.uSeconds, seconds);
      gl.uniform1f(strayUniforms.uHeal, HEAL + (HEAL_LATE - HEAL) * Math.min(1, alone / HEAL_AFTER) ** 2);
      store.cover();
      swap(stray);
    },
  };
}
