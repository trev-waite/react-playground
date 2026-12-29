import { FULLSCREEN_VERTEX, uniformsOf } from "@/live/kit/glCanvas";
import type { GlStore, Target } from "@/live/kit/glStore";
import { fillRound } from "./disc";
import { BALL, BALL_SHAPE, SHADE, TABLE, TABLE_SHAPE, TABLE_TOP } from "./glass";
import type { Liquid } from "./liquid";
import { ballIn, type View } from "./view";

export const PICTURE_SOURCES = {
  shade: [FULLSCREEN_VERTEX, SHADE],
  table: [TABLE_SHAPE, TABLE_TOP],
  ball: [BALL_SHAPE, BALL],
} as const;
/** The shade is seen small in the glass, and nearer to full size through the water. */
const MIRRORED = 96;
const SUNKEN = 224;
const INPUTS = ["uStray", "uSky", "uSwell", "uRings", "uShade", "uSunken", "uCaustic"] as const;

/** Draws the ball over the shade it throws. All else is the bare table, which costs nothing. */
export function framePicture(gl: WebGL2RenderingContext, store: GlStore, programs: Record<keyof typeof PICTURE_SOURCES, WebGLProgram>, caustic: WebGLTexture) {
  const part = (program: WebGLProgram) => {
    gl.useProgram(program);
    INPUTS.forEach((name, unit) => gl.uniform1i(gl.getUniformLocation(program, name), unit));
    return { program, at: uniformsOf(gl, program, ["uBall", "uSize", "uView", "uFocus", "uGrounded", "uStirred"]) };
  };
  const shade = part(programs.shade);
  const table = part(programs.table);
  const ball = part(programs.ball);
  const mirrored = store.target(MIRRORED, MIRRORED, gl.RGBA16F);
  const sunken = store.target(SUNKEN, SUNKEN, gl.RGBA16F);
  const [red, green, blue] = TABLE.map(channel => channel / 255) as [number, number, number];
  /** The sky the shades were last worked out from. */
  let shaded = -1;

  function shadeFrom({ stray, ramp, moves, stirred }: Liquid) {
    if (shaded === moves) return;
    shaded = moves;
    for (const target of [mirrored, sunken]) {
      store.bind(shade.program, target, [stray, ramp]);
      gl.activeTexture(gl.TEXTURE0 + INPUTS.indexOf("uCaustic"));
      gl.bindTexture(gl.TEXTURE_2D, caustic);
      gl.uniform2f(shade.at.uSize, target.width, target.height);
      gl.uniform1f(shade.at.uGrounded, Number(target === mirrored));
      gl.uniform1i(shade.at.uStirred, Number(stirred));
      store.cover();
    }
  }

  /** Draws into a target or, given null, a canvas this large. `focus` is how many pixels wide a CSS pixel of the ring round the ball is, or 0 without it. */
  return (into: Target | null, width: number, height: number, view: View, focus: number, liquid: Liquid) => {
    shadeFrom(liquid);
    const { x, y, radius } = ballIn(width, height, view);
    const turned = [...view.right, ...view.up, ...view.forward];
    const inputs = [liquid.stray, liquid.ramp, liquid.swell, liquid.rings, mirrored.texture, sunken.texture, caustic];
    gl.bindFramebuffer(gl.FRAMEBUFFER, into?.frame ?? null);
    gl.clearColor(red, green, blue, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.viewport(0, 0, width, height);
    for (const { program, at } of [table, ball]) {
      store.bind(program, into, inputs);
      gl.uniform3f(at.uBall, x, height - y, radius);
      gl.uniform2f(at.uSize, width, height);
      gl.uniformMatrix3fv(at.uView, false, turned);
      gl.uniform1f(at.uFocus, focus);
      gl.uniform1i(at.uStirred, Number(liquid.stirred));
      fillRound(gl, store);
    }
  };
}
