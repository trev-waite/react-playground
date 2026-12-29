import { CROWD, EYE_DISTANCE, GLASS, LEVEL, OUTLINE, SHADED, SUN, type Vector } from "./view";
import { TABLE } from "./glass";

/** The liquid's box: the dome over the water, in cells as wide as they are high. */
export const FLOW_CELLS = [48, 36, 48] as const;
/** Colors are kept on finer cells than the flow that carries them. */
export const COLOR_CELLS = [88, 66, 88] as const;
const WIDE = 2 * GLASS.inner;

const vec = (v: Vector) => `vec3f(${v.map(n => n.toFixed(6)).join(", ")})`;
function unit(v: Vector): Vector {
  const size = Math.hypot(...v);
  return [v[0] / size, v[1] / size, v[2] / size];
}

/** What every shader knows of this frame. `writeFrame` in cloud.ts fills it in the same order. */
export const FRAME = /* wgsl */ `
struct Frame {
  right: vec3f, time: f32,
  up: vec3f, seconds: f32,
  forward: vec3f, stirred: f32,
  /** The middle of the ball on the picture and its radius, in pixels, and pixels to a CSS pixel while the ring round it shows. */
  ball: vec3f, focus: f32,
  /** Seconds since the flow last moved, which is not every frame. */
  size: vec2f, inside: f32, flowed: f32,
  /** The ray a hand holds the liquid by, and how far its grip reaches. */
  handFrom: vec3f, reach: f32,
  handWay: vec3f, depth: f32,
  push: vec3f, grip: f32,
  puff: vec3f, puffSize: f32,
  puffSpeed: f32, kept: f32, healed: f32, glowing: f32,
  drop: vec2f, dropSize: f32, dropDepth: f32,
}
`;

/** How high in the sky a place is, from 0 at the water to 1 at the crown. The shaders find it the same way. */
export function heightAt(y: number): number {
  const climb = Math.min(1, Math.max(0, (y - LEVEL) / (GLASS.inner - LEVEL)));
  return climb / (climb + CROWD * (1 - climb));
}

export const SPACE = /* wgsl */ `
const INNER = ${GLASS.inner};
const BEND = ${GLASS.bend.toFixed(2)};
const AIR = ${GLASS.air};
const WATER = ${GLASS.water};
const LEVEL = ${LEVEL};
const FAR = ${EYE_DISTANCE};
const OUTLINE = ${OUTLINE};
const SHADED = ${SHADED};
const CARD = vec3f(${TABLE.map(v => `${v}.0`).join(", ")}) / 255.0;
const TABLE = vec3f(${TABLE.map(v => ((v / 255 + 0.055) / 1.055) ** 2.4).join(", ")});
/** Where the light over the table comes from, the way across it, and the way it leans. */
const SUN = ${vec(SUN)};
const ASIDE = ${vec(unit([-SUN[2], 0, SUN[0]]))};
const LEANS = ${vec(unit([-SUN[0], 0, -SUN[2]]))};
const LOW = vec3f(-INNER, LEVEL, -INNER);
const BOX = vec3f(${WIDE}, ${(WIDE * FLOW_CELLS[1]) / FLOW_CELLS[0]}, ${WIDE});

fn heightAt(y: f32) -> f32 {
  let climb = clamp((y - LEVEL) / (INNER - LEVEL), 0.0, 1.0);
  return climb / (climb + ${CROWD} * (1.0 - climb));
}

/** Where to look up the flow at a place, never so near the glass that the stillness past it mixes in. */
fn flowing(place: vec3f) -> vec3f {
  return (place * min(1.0, ${(GLASS.inner - (1.3 * WIDE) / FLOW_CELLS[0]).toFixed(4)} / max(length(place), 0.001)) - LOW) / BOX;
}

/** How far along a ray from inside a ball this wide it is to the wall. */
fn leaving(origin: vec3f, way: vec3f, wide: f32) -> f32 {
  let b = dot(origin, way);
  return sqrt(max(0.0, b * b - dot(origin, origin) + wide * wide)) - b;
}

/** How far along a ray from outside. */
fn meeting(origin: vec3f, way: vec3f, wide: f32) -> f32 {
  let b = dot(origin, way);
  return -b - sqrt(max(0.0, b * b - dot(origin, origin) + wide * wide));
}
`;
