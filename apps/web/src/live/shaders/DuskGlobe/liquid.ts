import type { GlStore, Target } from "@/live/kit/glStore";
import { FULLSCREEN_VERTEX, uniformsOf } from "@/live/kit/glCanvas";
import { DISC, fillRound } from "./disc";
import { EVEN, FLOW, GATHER, PILE, PRESSURE, RINGS, SPREAD, STRAY, SWELL } from "./flow";
import { SKY_SHADES, skyRamp } from "./sky";

const FLOW_CELLS = 192;
const STRAY_CELLS = 640;
const RING_CELLS = 128;
const SWELL_CELLS = 256;
/** Broad pushes are found on fewer, wider cells, in many quick rounds, and four plain rounds then sharpen them: one as they are spread, two together, and one as the flow is evened. */
const BROAD_CELLS = 48;
const BROAD_ROUNDS = 18;
/** How slowly plain rounds would settle the wide cells: the nearer 1, the farther each round leaps. */
const STUBBORN = 0.985;
/** How hard a color is pulled back to its own height, when it is the whole sky's height away, a second a second. */
const PULL = 3.6;
const DRAG = 0.7;
/** Keeps small eddies turning that the grid would otherwise smooth away. */
const CURL = 0.25;
/** How fast colors that mixed come apart again, a second, just after a stir and once it has long been left alone. */
const HEAL = 0.22;
const HEAL_LATE = 0.9;
const HEAL_AFTER = 4.5;
/** Left alone this long, the sky is back where it was, to less than a shade, and the water flat. */
const CALM_SECONDS = 11;
const RINGS_SECONDS = 5;
/** Rings run at one speed however fast the screen draws. */
const RING_STEP = 1 / 60;

export type Stir = {
  /** Where the hand was and is on the sky's map, and how fast it crosses it, in maps a second. */
  from: readonly [number, number];
  to: readonly [number, number];
  speed: readonly [number, number];
  /** How much of the hand's speed the liquid under it takes on, from 0 to 1. */
  grip: number;
  reach: number;
};
export type Puff = { at: readonly [number, number]; size: number; speed: number };
export type Drop = { at: readonly [number, number]; size: number; depth: number };

export const LIQUID_SOURCES = {
  flow: [DISC, FLOW],
  pile: [FULLSCREEN_VERTEX, PILE],
  gather: [FULLSCREEN_VERTEX, GATHER],
  spread: [FULLSCREEN_VERTEX, SPREAD],
  pressure: [FULLSCREEN_VERTEX, PRESSURE],
  even: [DISC, EVEN],
  stray: [DISC, STRAY],
  rings: [DISC, RINGS],
  swell: [FULLSCREEN_VERTEX, SWELL],
} as const;

type Pair = { now: Target; next: Target };

/** How far each round of pressure leaps past the one before the last, after Chebyshev. */
export function leaps(rounds: number): number[] {
  const slow = STUBBORN * STUBBORN;
  const found = [1, 2 / (2 - slow)];
  while (found.length < rounds) found.push(4 / (4 - slow * found.at(-1)!));
  return found.slice(0, rounds);
}

const LEAPS = leaps(BROAD_ROUNDS);

export type Liquid = ReturnType<typeof pourLiquid>;

/** The liquid in the ball: a sky that flows and heals, and water that rings and rolls. Each part rests once it is calm. */
export function pourLiquid(gl: WebGL2RenderingContext, store: GlStore, programs: Record<keyof typeof LIQUID_SOURCES, WebGLProgram>) {
  const pair = (cells: number, format: number): Pair => ({ now: store.target(cells, cells, format), next: store.target(cells, cells, format) });
  const flow = pair(FLOW_CELLS, gl.RG16F);
  const pressure = pair(FLOW_CELLS, gl.RGBA16F);
  const broad = pair(BROAD_CELLS, gl.RGBA16F);
  const stray = pair(STRAY_CELLS, gl.R16F);
  const rings = pair(RING_CELLS, gl.RG16F);
  const swell = store.target(SWELL_CELLS, SWELL_CELLS, gl.RG16F, gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  const ramp = store.texture(gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, SKY_SHADES, 1, 0, gl.RGBA, gl.FLOAT, skyRamp());

  const at = {
    flow: uniformsOf(gl, programs.flow, ["uFlow", "uStray", "uSeconds", "uPull", "uKept", "uCurl", "uHand", "uPush", "uReach", "uPuff"]),
    pressure: uniformsOf(gl, programs.pressure, ["uLeaps"]),
    stray: uniformsOf(gl, programs.stray, ["uSeconds", "uKept"]),
    rings: uniformsOf(gl, programs.rings, ["uDrop", "uReach"]),
    swell: uniformsOf(gl, programs.swell, ["uTime"]),
  };
  // Which texture each input is on never changes, so it is said once.
  for (const [name, second] of [["flow", "uStray"], ["pile", "uPressure"], ["spread", "uBroad"], ["even", "uFlow"], ["stray", "uStray"]] as const) {
    gl.useProgram(programs[name]);
    gl.uniform1i(gl.getUniformLocation(programs[name], second), 1);
  }
  gl.useProgram(programs.flow);
  gl.uniform1f(at.flow.uPull, PULL);
  gl.uniform1f(at.flow.uCurl, CURL);
  gl.useProgram(programs.gather);
  gl.uniform1f(gl.getUniformLocation(programs.gather, "uCells"), BROAD_CELLS);

  /** Seconds since the sky, and the water, were last touched; endless once at rest. */
  let skyAlone = Infinity;
  let waterAlone = Infinity;
  let ringsOwed = 0;
  let moves = 0;
  /** The wide cells are smoothed between, so the pressure is found past the rim too; nothing else is wanted there. */
  const round = new Set([programs.flow, programs.even, programs.stray, programs.rings]);

  function empty(...pairs: Pair[]) {
    gl.clearColor(0, 0, 0, 0);
    for (const target of pairs.flatMap(of => [of.now, of.next])) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  }
  empty(flow, pressure, broad, stray, rings);

  /** Runs a program into the half of `of` that waits, and turns it over. */
  function run(program: WebGLProgram, of: Pair, inputs: readonly WebGLTexture[], set?: () => void) {
    store.bind(program, of.next, inputs);
    set?.();
    if (round.has(program)) fillRound(gl, store);
    else store.cover();
    [of.now, of.next] = [of.next, of.now];
  }

  function twoRounds(of: Pair, first: number, second: number) {
    run(programs.pressure, of, [of.now.texture], () => gl.uniform2f(at.pressure.uLeaps, first, second));
  }

  function flowOn(seconds: number, stir: Stir | null, puff: Puff | null) {
    run(programs.flow, flow, [flow.now.texture, stray.now.texture], () => {
      gl.uniform1f(at.flow.uSeconds, seconds);
      gl.uniform1f(at.flow.uKept, Math.exp(-DRAG * seconds));
      gl.uniform4f(at.flow.uHand, stir?.from[0] ?? 0, stir?.from[1] ?? 0, stir?.to[0] ?? 0, stir?.to[1] ?? 0);
      gl.uniform3f(at.flow.uPush, stir?.speed[0] ?? 0, stir?.speed[1] ?? 0, stir?.grip ?? 0);
      gl.uniform1f(at.flow.uReach, stir?.reach ?? 1);
      gl.uniform4f(at.flow.uPuff, puff?.at[0] ?? 0, puff?.at[1] ?? 0, puff?.size ?? 1, puff?.speed ?? 0);
    });
    run(programs.pile, pressure, [flow.now.texture, pressure.now.texture]);
    run(programs.gather, broad, [pressure.now.texture]);
    for (let done = 0; done < BROAD_ROUNDS; done += 2) twoRounds(broad, LEAPS[done]!, LEAPS[done + 1]!);
    run(programs.spread, pressure, [pressure.now.texture, broad.now.texture]);
    twoRounds(pressure, 1, 1);
    run(programs.even, flow, [pressure.now.texture, flow.now.texture]);
    run(programs.stray, stray, [flow.now.texture, stray.now.texture], () => {
      const heal = HEAL + (HEAL_LATE - HEAL) * Math.min(1, skyAlone / HEAL_AFTER) ** 2;
      gl.uniform1f(at.stray.uSeconds, seconds);
      gl.uniform1f(at.stray.uKept, Math.exp(-heal * seconds));
    });
  }

  return {
    ramp,
    swell: swell.texture,
    get stray() {
      return stray.now.texture;
    },
    get rings() {
      return rings.now.texture;
    },
    /** Whether any of the sky is away from where it belongs. */
    get stirred() {
      return skyAlone < Infinity;
    },
    /** Counts the sky's changes. */
    get moves() {
      return moves;
    },
    get calm() {
      return skyAlone === Infinity && waterAlone === Infinity;
    },

    /** Rolls the open water on to a time. */
    roll(time: number) {
      store.bind(programs.swell, swell);
      gl.uniform1f(at.swell.uTime, time);
      store.cover();
      gl.bindTexture(gl.TEXTURE_2D, swell.texture);
      gl.generateMipmap(gl.TEXTURE_2D);
    },

    step(seconds: number, stir: Stir | null, puff: Puff | null, drop: Drop | null) {
      skyAlone = stir || puff ? 0 : skyAlone + seconds;
      if (skyAlone < Infinity) moves++;
      if (skyAlone <= CALM_SECONDS) {
        flowOn(seconds, stir, puff);
      } else if (skyAlone < Infinity) {
        empty(flow, pressure, stray);
        skyAlone = Infinity;
      }

      waterAlone = drop ? 0 : waterAlone + seconds;
      if (waterAlone > RINGS_SECONDS) {
        if (waterAlone < Infinity) empty(rings);
        waterAlone = Infinity;
        return;
      }
      ringsOwed = drop ? Math.max(ringsOwed + seconds, RING_STEP) : ringsOwed + seconds;
      for (let due = drop; ringsOwed >= RING_STEP; due = null) {
        ringsOwed -= RING_STEP;
        run(programs.rings, rings, [rings.now.texture], () => {
          gl.uniform3f(at.rings.uDrop, due?.at[0] ?? 0, due?.at[1] ?? 0, due?.depth ?? 0);
          gl.uniform1f(at.rings.uReach, due?.size ?? 1);
        });
      }
    },
  };
}
