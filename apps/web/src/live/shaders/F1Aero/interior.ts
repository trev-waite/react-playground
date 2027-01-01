import { whenLinked } from "@/live/kit/glCanvas";
import { circuit, circuitFragment, circuitVertex } from "./circuit";
import type { Shot } from "./framing";
import { dot, minus } from "./maths";
import { meshBuffer } from "./meshBuffer";
import { bodyLayout, mesher, pack, stride } from "./mesher";
import { boundRuns, type Shape } from "./partRay";
import { powerUnitSteps } from "./powerUnitMesh";
import type { RaceCar } from "./raceCar";
import { wheelArt, wheelDisplay, wheelMesh, wheelPose, wheelTargets } from "./raceWheel";
import { slices } from "./slices";
import type { AxleRange } from "./suspension";
import { suspension } from "./suspensionMesh";

type PowerUnit = (ReturnType<typeof powerUnitSteps> extends Generator<void, infer Result> ? Result : never) & { mounts: AxleRange[]; shape: Shape; wheelShape: Shape };

/** Texture units the wheel's printed artwork and live display stay bound to. */
const ART = 11,
  DASH = 12;

/** Everything under the bodywork: the power unit, the suspension mounts, and the driver's wheel with its artwork and display. */
export function interior(gl: WebGL2RenderingContext, spots: HTMLElement) {
  const unitMesh = meshBuffer(gl, bodyLayout),
    wheel = meshBuffer(gl, bodyLayout);
  const dashboard = wheelDisplay();
  // The browser compiles the circuit's shaders while the rest is built here.
  let road: WebGLProgram | null | undefined;
  const stopLinking = whenLinked(gl, { road: [circuitVertex, circuitFragment] }, programs => {
    road = programs?.road ?? null;
  });
  let track: ReturnType<typeof circuit> | undefined;
  let unit: PowerUnit | undefined;
  let dashClock = -1,
    dashPresses = -1;
  const sheets = [ART, DASH].map(slot => {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
    const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return texture;
  });
  function print(slot: number, page: TexImageSource) {
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, page);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  function* build() {
    const car = mesher();
    const parts = yield* powerUnitSteps(car);
    // A ride below zero names the joint a vertex turns with.
    for (let i = 9; i < car.vertices.length; i += stride) car.vertices[i] = -1 - car.vertices[i]!;
    yield;
    suspension(car);
    yield;
    const shape: Shape = pack(car);
    car.vertices.length = car.indices.length = 0;
    unitMesh.upload(shape);
    yield;
    shape.runs = yield* boundRuns(shape);
    yield;
    const wheelShape: Shape = pack(wheelMesh(stride));
    wheel.upload(wheelShape);
    yield;
    wheelShape.runs = yield* boundRuns(wheelShape);
    unit = { ...parts, mounts: car.axleParts, shape, wheelShape };
    yield;
    print(ART, wheelArt());
    while (road === undefined) yield true;
  }
  const job = slices(build());
  let lastProjection: number[] = [];
  return {
    unitMesh,
    wheel,
    artUnit: ART,
    dashUnit: DASH,
    /** Builds a little more of it, and says whether all of it is there. */
    build: () => job.run(6),
    get unit() {
      return unit!;
    },
    pose: wheelPose,
    drawCircuit(shot: Shot, car: RaceCar, real: boolean, elapsed: number) {
      if (road) track ??= circuit(gl, road);
      track?.draw(shot, car, real, elapsed);
    },
    drawDash(car: RaceCar) {
      const { clock } = car.state;
      if (Math.abs(clock - dashClock) < 0.045 && car.presses() === dashPresses) return;
      dashClock = clock;
      dashPresses = car.presses();
      dashboard.draw(car);
      print(DASH, dashboard.page);
    },
    /** Keeps each clickable control over the part it stands for. */
    placeSpots(shot: Shot, base: number[], lift: number, { width: w, height: h, top }: { width: number; height: number; top: number }) {
      // On straights the dash keeps changing long after the wheel stops moving.
      const projection = [w, h, top, lift, ...shot.eye, shot.yaw, shot.pitch, shot.scale, ...base];
      if (projection.every((value, i) => Math.abs(value - lastProjection[i]!) < 0.00001)) return;
      lastProjection = projection;
      for (const [i, target] of wheelTargets(base).entries()) {
        const spot = spots.children[i] as HTMLElement;
        const d = minus([target.point[0], target.point[1] + lift, target.point[2]], shot.eye);
        const depth = dot(d, shot.forward);
        const seen = depth > 0.12 && (!target.facing || dot(target.facing, d) < 0);
        spot.style.visibility = seen ? "visible" : "hidden";
        if (!seen) continue;
        const pixels = (shot.scale * h) / 2 / depth,
          x = w / 2 + dot(d, shot.across) * pixels,
          y = top + h / 2 - dot(d, shot.up) * pixels;
        const kind = spot.dataset.kind;
        const size = Math.max(24, 2.3 * target.radius * pixels),
          height = kind === "screen" ? size * 0.68 : kind === "thumb" ? size * 1.24 : size;
        spot.style.width = Math.round(size) + "px";
        spot.style.height = Math.round(height) + "px";
        spot.style.transform = `translate(${x - size / 2}px,${y - height / 2}px)`;
        const edge = x < 128 ? "left" : x > w - 128 ? "right" : "";
        if (spot.dataset.edge !== edge) spot.dataset.edge = edge;
      }
    },
    dispose() {
      stopLinking();
      track?.dispose();
      gl.deleteProgram(road ?? null);
      unitMesh.dispose();
      wheel.dispose();
      for (const sheet of sheets) gl.deleteTexture(sheet);
    },
  };
}
