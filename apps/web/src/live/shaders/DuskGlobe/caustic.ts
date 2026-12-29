import { uniformsOf } from "@/live/kit/glCanvas";
import type { GlStore } from "@/live/kit/glStore";
import { GLASS, LEVEL, SHADED, SUN } from "./view";

const CELLS = 256;
/** The light folds over at its brightest edge, finer than a texel, so it is cast on a larger map and shrunk. */
const FINE = CELLS * 4;
/** The net of rays is rings round the pool, so many of so many rays, sent from each of some spots on the light. */
const RINGS = 48;
const ROUND = 160;
const SPOTS = 32;
/** How many of them are cast before the page gets a turn. */
const AT_ONCE = 4;
/** How far from the middle of the light its spots are, in radians. */
const WIDTH = 0.06;

/** Follows a net of rays from the light through the glass, the air, and the water, to where each comes down on the table. */
const NET = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uSpot;
/** Whether this net's rays go on through the water, or past it. Both run on over its edge, and are cut there. */
uniform bool uWet;
out vec2 crossed;
out float kept;
/** How far from the middle of the pool a ray meets its level, against the pool's edge. */
out float met;
const float INNER = ${GLASS.inner};
const float BEND = ${GLASS.bend.toFixed(2)};
const float AIR = ${GLASS.air};
const float WATER = ${GLASS.water};
const float LEVEL = ${LEVEL};
const float EDGE = ${Math.sqrt(GLASS.inner ** 2 - LEVEL ** 2).toFixed(6)};

float leaving(vec3 from, vec3 way, float wide) {
  float b = dot(from, way);
  return sqrt(max(0.0, b * b - dot(from, from) + wide * wide)) - b;
}

/** Turns a ray at a surface, and takes off what is mirrored there instead. */
vec3 through(vec3 way, vec3 normal, float from, float to) {
  vec3 bent = refract(way, normal, from / to);
  float away = 1.0 - clamp(max(from, to) == from ? -dot(bent, normal) : -dot(way, normal), 0.0, 1.0);
  float least = (from - to) / (from + to);
  least *= least;
  kept *= dot(bent, bent) > 0.5 ? (1.0 - least) * (1.0 - pow(away, 5.0)) : 0.0;
  return dot(bent, bent) > 0.5 ? bent : way;
}

void main() {
  int cell = gl_VertexID / 6;
  int turn = gl_VertexID % 6;
  vec2 corner = vec2(turn == 1 || turn == 2 || turn == 4, turn == 2 || turn == 4 || turn == 5);
  corner = (vec2(cell % ${RINGS}, cell / ${RINGS}) + corner) / vec2(${RINGS}, ${ROUND});
  // Closest together at the pool's edge, where the light is gathered most.
  float ring = uWet ? 1.03 * (1.0 - (1.0 - corner.x) * (1.0 - corner.x)) : 0.97 + 0.55 * corner.x;
  float angle = 6.2831853 * corner.y;
  vec3 aimed = vec3(EDGE * ring * cos(angle), LEVEL, EDGE * ring * sin(angle));
  kept = 1.0;

  vec3 sun = vec3(${SUN.map(v => v.toFixed(6)).join(", ")});
  vec3 side = normalize(vec3(sun.y, -sun.x, 0.0));
  vec3 way = -normalize(sun + side * uSpot.x + cross(sun, side) * uSpot.y);
  side = normalize(side - way * dot(side, way));
  vec3 other = cross(way, side);
  crossed = vec2(dot(aimed, side), dot(aimed, other));

  float out_ = dot(crossed, crossed);
  if (out_ >= 0.999) kept = 0.0;
  vec3 at = side * crossed.x + other * crossed.y - way * sqrt(max(0.0, 1.0 - out_));
  way = through(way, at, 1.0, BEND);
  float b = dot(at, way);
  float gap = b * b - 1.0 + INNER * INNER;
  if (gap < 0.0) kept = 0.0;
  at += way * (-b - sqrt(max(0.0, gap)));
  way = through(way, at / INNER, BEND, AIR);
  vec3 pool = at + way * (LEVEL - at.y) / min(-0.05, way.y);
  met = length(pool.xz) / EDGE;
  if (uWet) {
    at = pool;
    way = through(way, vec3(0.0, 1.0, 0.0), AIR, WATER);
  }
  at += way * leaving(at, way, INNER);
  way = through(way, -at / INNER, uWet ? WATER : AIR, BEND);
  at += way * leaving(at, way, 1.0);
  way = through(way, -at, BEND, 1.0);
  if (way.y > -0.05) kept = 0.0;
  at += way * (at.y + 1.0) / max(0.05, -way.y);
  gl_Position = vec4(at.xz / ${SHADED}, 0.0, 1.0);
}`;

/** Light is as bright as its rays are close: how much of the net lands on a texel, against what would with no ball there. */
const LANDED = /* glsl */ `#version 300 es
precision highp float;
in vec2 crossed;
in float kept;
in float met;
uniform bool uWet;
out float light;
void main() {
  vec2 along = dFdx(crossed);
  vec2 up = dFdy(crossed);
  if (kept <= 0.0 || (met < 1.0) != uWet) discard;
  light = min(8.0, abs(along.x * up.y - along.y * up.x) * ${(((FINE / (2 * SHADED)) ** 2) / SUN[1]).toFixed(3)}) * kept / ${SPOTS}.0;
}`;

export const CAUSTIC_SOURCES = { caustic: [NET, LANDED] } as const;

/** The light the ball throws on the table, as a map of it. The two never move against each other, so it is worked out once, a little each frame. */
export function* castCaustic(gl: WebGL2RenderingContext, store: GlStore, program: WebGLProgram): Generator<undefined, WebGLTexture, undefined> {
  let cast = store.target(FINE, FINE, gl.R16F);
  const at = uniformsOf(gl, program, ["uSpot", "uWet"]);
  store.bind(program, cast);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.bindVertexArray(store.empty);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.enable(gl.BLEND);
  for (let spot = 0; spot < SPOTS; spot++) {
    // A sunflower's turn between one and the next spreads them evenly over the light.
    const far = WIDTH * Math.sqrt((spot + 0.5) / SPOTS);
    gl.uniform2f(at.uSpot, far * Math.cos(spot * 2.4), far * Math.sin(spot * 2.4));
    for (const wet of [0, 1]) {
      gl.uniform1i(at.uWet, wet);
      gl.drawArrays(gl.TRIANGLES, 0, RINGS * ROUND * 6);
    }
    if (spot % AT_ONCE === AT_ONCE - 1) yield;
  }
  gl.disable(gl.BLEND);
  // By halves, as each texel of a smaller map is drawn from only four.
  while (cast.width > CELLS) {
    const half = store.target(cast.width / 2, cast.width / 2, gl.R16F);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, cast.frame);
    gl.blitFramebuffer(0, 0, cast.width, cast.width, 0, 0, half.width, half.width, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    store.release(cast);
    cast = half;
  }
  return cast.texture;
}
