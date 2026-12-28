import { bodyAir } from "./bodyAir";
import { airDims } from "./carField";
import { floorPlan } from "./floor";
import { operatingLoads } from "./loads";
import { mix, smooth } from "./maths";
import type { MeshBuffer } from "./meshBuffer";
import { slices } from "./slices";
import { chordSamples, decodePressure, elementRows, floorSamples, washBoxes, washSize } from "./surfacePressure";
import type { Settings } from "./views";
import { wingCoordinates, wingPressures, wingWash } from "./wingPressure";
import { chord } from "./wings";

type Skin = { mesh: MeshBuffer; vertices: Float32Array };

/** The solved bodywork flow, the pressure painted on the car from it, and the reading under the pointer. */
export function pressurePaint(gl: WebGL2RenderingContext, solid: WebGLProgram, body: Skin, wings: Skin, drawCar: () => void) {
  const paintMode = gl.getUniformLocation(solid, "paintMode"),
    solvedAmount = gl.getUniformLocation(solid, "solved"),
    floorField = gl.getUniformLocation(solid, "floorField[0]"),
    rearCirculation = gl.getUniformLocation(solid, "rearCirculation");
  let air: Uint32Array | undefined,
    airState: "idle" | "loading" | "failed" = "idle";
  function sampler(name: string, unit: number, target: number) {
    const texture = gl.createTexture();
    gl.useProgram(solid);
    gl.uniform1i(gl.getUniformLocation(solid, name), unit);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, texture);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(target, filter, gl.LINEAR);
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
      gl.texParameteri(target, axis, gl.CLAMP_TO_EDGE);
    return texture;
  }
  const textures = [
    sampler("airField", 8, gl.TEXTURE_3D),
    sampler("wingField", 9, gl.TEXTURE_2D),
    sampler("washField", 10, gl.TEXTURE_2D),
  ];
  gl.activeTexture(gl.TEXTURE8);
  gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGB10_A2, ...airDims);
  const floorCurve = new Float32Array(floorSamples);
  let key = "",
    revealed = 0;
  // Where each vertex sits on the wings.
  function* place() {
    for (const { mesh, vertices } of [body, wings]) mesh.attach(yield* wingCoordinates(vertices));
  }
  const placing = slices(place());
  const probeTarget = gl.createFramebuffer(),
    probeColor = gl.createRenderbuffer(),
    probeDepth = gl.createRenderbuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, probeTarget);
  for (const [buffer, format, slot] of [
    [probeColor, gl.RGBA8, gl.COLOR_ATTACHMENT0],
    [probeDepth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
  ] as const) {
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
    gl.renderbufferStorage(gl.RENDERBUFFER, format, 1, 1);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, slot, gl.RENDERBUFFER, buffer);
  }
  const reading = new Uint8Array(4);
  return {
    /** Does a little of the work the first pressure view needs, and says whether it is done. */
    warm: () => placing.run(2),
    /** The solved flow around the bodywork, once it is here. The first call fetches it. */
    air() {
      if (airState === "idle") {
        airState = "loading";
        bodyAir().then(
          texels => (air = texels),
          () => (airState = "failed"),
        );
      }
      return air;
    },
    /** Without its solved flow, the bodywork goes unpainted and the wings still show their pressure. */
    get failed() {
      return airState === "failed";
    },
    /** Changes whenever the painted pressure looks different. */
    get state() {
      return `${key}/${revealed}`;
    },
    get settled() {
      return revealed === 1;
    },
    /** Brings the pressure textures up to date with the setup, and fades the bodywork in once its flow lands. */
    update(state: Settings, dt: number, reduced: boolean) {
      gl.useProgram(solid);
      placing.run();
      const next = [state.ride, state.frontRide, state.opening, state.frontOpening, state.speed].join("/");
      if (next !== key) {
        key = next;
        const solution = operatingLoads(state);
        gl.activeTexture(gl.TEXTURE9);
        const surface = wingPressures(solution, state);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, chordSamples, elementRows, 0, gl.RED, gl.FLOAT, surface);
        gl.activeTexture(gl.TEXTURE10);
        const [w, h] = washSize;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, w, h * washBoxes.length, 0, gl.RG, gl.FLOAT, wingWash(solution));
        gl.uniform1f(rearCirculation, (solution.cl * chord) / 2);
        const { lead, exit } = floorPlan;
        for (let i = 0; i < floorSamples; i++) floorCurve[i] = solution.floorCp(mix(lead, exit, i / (floorSamples - 1)));
        gl.uniform1fv(floorField, floorCurve);
      }
      if (!revealed) {
        if (!air) return;
        gl.activeTexture(gl.TEXTURE8);
        gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, ...airDims, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, air);
      }
      revealed = reduced ? 1 : Math.min(1, revealed + dt / 420);
    },
    /** Sets how the next draw paints the car: its own finish, muted behind the vortices, or its pressure. */
    apply(mode: "finish" | "muted" | "pressure") {
      gl.uniform1i(paintMode, { finish: 0, muted: -1, pressure: 1 }[mode]);
      gl.uniform1f(solvedAmount, smooth(revealed));
    },
    /** Draws the one pixel under the pointer, a share of the way across and down the canvas, and reads its pressure back. */
    probe(u: number, v: number) {
      const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, probeTarget);
      gl.viewport(-Math.floor(u * w), -Math.floor((1 - v) * h), w, h);
      gl.enable(gl.DEPTH_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(solid);
      gl.uniform1i(paintMode, 2);
      drawCar();
      gl.uniform1i(paintMode, 1);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, reading);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      return reading[3] ? decodePressure(reading) : null;
    },
    dispose() {
      for (const texture of textures) gl.deleteTexture(texture);
      gl.deleteFramebuffer(probeTarget);
      gl.deleteRenderbuffer(probeColor);
      gl.deleteRenderbuffer(probeDepth);
    },
  };
}
