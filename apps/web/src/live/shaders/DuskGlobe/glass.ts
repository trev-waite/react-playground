import { HEIGHT } from "./flow";
import { EYE_DISTANCE, GLASS, LEVEL, OUTLINE, RIM, SUN, type Vector } from "./view";

/** #f4f2ee, the table and the card around it. */
const TABLE = [0xf4, 0xf2, 0xee] as const;

function direction(way: Vector): string {
  const size = Math.hypot(...way);
  return `vec3(${way.map(v => (v / size).toFixed(5)).join(", ")})`;
}

/**
 * The ball on its table. Each pixel follows its light back from the eye: off the polished glass, through its clear
 * wall, and on to the sky that lines the far side, or the pool, and down through the water to the table under it.
 */
export const BALL = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uStray;
uniform sampler2D uSky;
uniform sampler2D uSwell;
uniform sampler2D uRings;
uniform vec3 uBall;
uniform vec2 uSize;
uniform mat3 uView;
/** Pixels to a CSS pixel while the ring round the ball shows, else 0. */
uniform float uFocus;
out vec4 color;

const float INNER = ${GLASS.inner};
const float BEND = ${GLASS.bend.toFixed(2)};
const float AIR = ${GLASS.air};
const float WATER = ${GLASS.water};
const float LEVEL = ${LEVEL};
const float FAR = ${EYE_DISTANCE};
const float OUTLINE = ${OUTLINE};
const vec3 CARD = vec3(${TABLE.join(".0, ")}.0) / 255.0;
const vec3 TABLE = pow((CARD + 0.055) / 1.055, vec3(2.4));
/** Where the light over the table comes from, the way across it, and the way it leans. */
const vec3 SUN = ${direction(SUN)};
const vec3 ASIDE = ${direction([-SUN[2], 0, SUN[0]])};
const vec3 LEANS = ${direction([-SUN[0], 0, -SUN[2]])};
/** Half of a glazing bar, against the ball's radius. */
const float BAR = 0.09;

/** Level, from the ball back toward the eye. */
vec2 toEye;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec3 light(float height) {
  return textureLod(uSky, vec2((clamp(height, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5), 0.0).rgb;
}

${HEIGHT}
float strayAt(vec2 q) {
  return textureLod(uStray, q * 0.5 + 0.5, 0.0).r;
}

float schlick(float facing, float least) {
  float away = 1.0 - clamp(facing, 0.0, 1.0);
  float squared = away * away;
  return least + (1.0 - least) * squared * squared * away;
}

/** How far along a ray from inside a ball this wide it is to the wall. */
float leaving(vec3 from, vec3 way, float wide) {
  float b = dot(from, way);
  return sqrt(max(0.0, b * b - dot(from, from) + wide * wide)) - b;
}

/** How far along a ray from outside. */
float meeting(vec3 from, vec3 way, float wide) {
  float b = dot(from, way);
  return -b - sqrt(max(0.0, b * b - dot(from, from) + wide * wide));
}

/** How much of a spot this wide is past the bars and the frame, from how far it is to the middle of the nearest. */
vec2 clearOf(vec2 bar, float wide) {
  return 1.0 - max(vec2(0.0), min(bar + wide, BAR) - max(bar - wide, -BAR)) / (2.0 * wide);
}

/** An upright window in a wall of the room, \`toward\` it from the ball, its middle \`far\` off and \`high\` up. \`blur\` is how far apart the rays of one pixel lean. */
float window(vec3 from, vec3 way, vec2 toward, float far, float high, vec2 reach, vec2 panes, float blur) {
  float facing = dot(way.xz, toward);
  if (facing < 0.02) return 0.0;
  float gone = (far - dot(from.xz, toward)) / facing;
  vec2 spot = vec2(dot(from.xz + way.xz * gone, vec2(-toward.y, toward.x)), from.y + way.y * gone - high);
  float wide = min(blur * gone, 2.0) + 0.02;
  vec2 past = abs(spot) - reach;
  if (max(past.x, past.y) > wide) return 0.0;
  vec2 within = clamp(0.5 - past / (2.0 * wide), 0.0, 1.0);
  vec2 pane = reach * 2.0 / panes;
  vec2 bar = abs(fract((spot + reach) / pane + 0.5) - 0.5) * pane;
  vec2 open = clearOf(bar, wide) * within;
  // Bright sky at the top, and duller toward the ground outside.
  float outside = mix(0.3, 1.0, smoothstep(-1.1, 0.7, spot.y / reach.y));
  return open.x * open.y * outside;
}

/** The daylight a ray meets in the room: the window the shadow falls away from, and a narrower one across from it. */
vec3 daylight(vec3 from, vec3 way, float blur) {
  return vec3(1.0, 0.985, 0.96) * 10.0 * window(from, way, -LEANS.xz, 8.0, 9.0, vec2(3.7, 5.4), vec2(3.0, 4.0), blur)
    + vec3(0.94, 0.97, 1.0) * 5.0 * window(from, way, vec2(0.94, -0.342), 13.0, 8.0, vec2(1.6, 5.6), vec2(1.0, 4.0), blur);
}

/** The light of a place on the map whose color strayed this far. What leaves the horizon's dusk warms as it goes. */
vec3 lightAt(vec2 q, float stray) {
  float far = abs(stray);
  return light(heightAt(q) + stray + 0.055 * far / (0.15 + far));
}

/** The stray smoothed over its texels from four looks, in x, and how it leans across the map. */
vec3 smoothAt(vec2 q) {
  vec2 cells = vec2(textureSize(uStray, 0));
  vec2 at = (q * 0.5 + 0.5) * cells - 0.5;
  vec2 f = fract(at);
  vec2 g = 1.0 - f;
  vec2 near = (4.0 - 3.0 * f * f * (2.0 - f)) / 6.0;
  vec2 low = g * g * g / 6.0 + near;
  vec2 a = (floor(at) - 0.5 + near / low) / cells;
  vec2 b = (floor(at) + 1.5 + f * f * f / 6.0 / (1.0 - low)) / cells;
  float below = textureLod(uStray, a, 0.0).r;
  float right = textureLod(uStray, vec2(b.x, a.y), 0.0).r;
  float left = textureLod(uStray, vec2(a.x, b.y), 0.0).r;
  float above = textureLod(uStray, b, 0.0).r;
  float foot = mix(right, below, low.x);
  float head = mix(above, left, low.x);
  vec2 wide = (b - a) * 2.0;
  return vec3(mix(head, foot, low.y), mix(above - left, right - below, low.y) / wide.x, (head - foot) / wide.y);
}

/** Where a place on the wall is on the sky's map. \`onSky\` in view.ts finds the same place for a hand. */
vec2 onSky(vec3 at) {
  return at.xz / ((INNER + max(at.y, LEVEL)) * ${RIM.toFixed(5)});
}

/** How far from the middle of the ball the light that lands on the table passed it. */
vec3 passing(vec2 at) {
  vec3 on = vec3(at.x, -1.0, at.y);
  return on - SUN * dot(on, SUN);
}

/** The table, \`grounded\` or as the water shows it: the ball's shadow, and in it the evening's own colors, thrown through the glass and moving as it does. */
vec3 table(vec2 at, float grounded) {
  vec3 passed = passing(at);
  float touch = dot(at, at);
  vec3 bare = TABLE * (1.0 - grounded * (0.62 * exp(-touch * 9.0) + 0.16 * exp(-touch * 1.6)));
  float shade = smoothstep(1.06, 0.8, length(passed));
  if (shade == 0.0) return bare;
  vec2 q = vec2(dot(passed, ASIDE), passed.y / 0.6) * 0.96;
  // Each spot shows the wall as someone standing in the light would see it, on the side the light leaves by.
  vec2 spot = onSky(INNER * (ASIDE * q.x + vec3(0.0, max(q.y, LEVEL), 0.0) + LEANS * sqrt(max(0.0, 1.0 - dot(q, q)))));
  vec3 thrown = lightAt(spot, strayAt(spot));
  thrown = mix(vec3(0.36, 0.5, 0.6), thrown, smoothstep(LEVEL - mix(0.5, 0.1, grounded), LEVEL + mix(0.4, 0.08, grounded), q.y));
  // The glass gathers what it lets through toward the middle of its shadow, and starves the edge.
  float gathered = exp(-dot(q - vec2(0.0, -0.05), q - vec2(0.0, -0.05)) * 5.0);
  float open = 0.35 * (1.0 - grounded);
  return bare * mix(vec3(1.0), thrown * (0.5 + open + 0.75 * gathered) / TABLE, shade * (0.82 - open));
}

/** All that is outside the ball but its windows: a white table and backdrop, and a dark room behind the eye. */
vec3 room(vec3 from, vec3 way, float grounded) {
  vec3 seen = TABLE * mix(0.9, 0.05, smoothstep(-0.35, 0.3, dot(way, vec3(toEye * 0.95, 0.3).xzy)));
  if (way.y < -0.02) {
    vec2 at = from.xz - way.xz * (from.y + 1.0) / way.y;
    return mix(table(at, grounded), seen, smoothstep(1.5, 7.0, length(at)));
  }
  return seen;
}

/** The sky on the far wall. Its folds stand off the glass toward the eye, and catch the light like cloth. */
vec3 sky(vec3 at, vec3 way) {
  vec2 q = onSky(at);
  float lifted = abs(strayAt(q));
  q = onSky(INNER * normalize(at - way * 0.12 * lifted / (0.5 + lifted)));
  vec3 stray = smoothAt(q);
  // The sun is under the horizon, so what light the folds catch comes from below.
  vec2 up = -q / (length(q) + 0.05);
  float lit = 0.64 * dot(stray.yz, up * 0.94 + vec2(up.y, -up.x) * 0.35);
  return lightAt(q, stray.x) * (1.0 + 0.08 * lit / (1.5 + abs(lit)));
}

/** Clear water: the table under it, dimmer and bluer the more water there is between, under a moving net of light. */
vec3 under(vec3 from, vec3 way) {
  float far = leaving(from, way, INNER);
  vec3 end = from + way * far;
  end.y = LEVEL - abs(end.y - LEVEL);
  way.y = -abs(way.y);
  vec3 through = exp(-vec3(0.95, 0.72, 0.6) * (far + 0.1));
  vec2 net = abs(textureLod(uSwell, end.xz * 0.3, 3.0).xy);
  float gathered = exp(-net.x * 7.0) + exp(-net.y * 7.0);
  vec3 below = room(end, normalize(way + vec3(0.0, -0.05, 0.0)), 0.0);
  return below * through * (0.8 + 0.3 * gathered) + vec3(0.13, 0.165, 0.2) * (1.0 - through);
}

/** The pool, from above: the sky it mirrors over the water you see into. */
vec3 pool(vec3 at, vec3 way, float spread) {
  float fine = 0.7 + log2(max(1.0, spread * 256.0 * 1.2 / sqrt(max(0.05, -way.y))));
  vec2 slope = textureLod(uSwell, at.xz * vec2(0.5, 0.75), fine).xy + 0.6 * textureLod(uSwell, at.zx * vec2(1.3, 0.9) + 0.37, fine + 0.4).yx;
  vec2 cell = 1.0 / vec2(textureSize(uRings, 0));
  vec2 spot = at.xz / INNER * 0.5 + 0.5;
  vec2 rings = vec2(
    textureLod(uRings, spot + vec2(cell.x, 0.0), 0.0).r - textureLod(uRings, spot - vec2(cell.x, 0.0), 0.0).r,
    textureLod(uRings, spot + vec2(0.0, cell.y), 0.0).r - textureLod(uRings, spot - vec2(0.0, cell.y), 0.0).r);
  vec3 normal = normalize(vec3(-slope.x * 0.14 - rings.x * 20.0, 1.0, -slope.y * 0.14 - rings.y * 20.0));
  // The mirror sways with the broad swell alone: small waves would tear the folds in it.
  vec2 broad = textureLod(uSwell, at.xz * vec2(0.3, 0.45), 4.5).xy;
  // Seen from low down, steep rings would mirror what is under the water.
  vec2 tilted = broad * 0.16 + rings * 9.0 / (1.0 + 15.0 * length(rings)) * min(1.0, 0.1 - 1.4 * way.y);
  vec3 up = reflect(way, normalize(vec3(-tilted.x, 1.0, -tilted.y)));
  // It leans toward the horizon, so more of the evening's warmth lies on the water than would.
  up = normalize(vec3(up.x, 0.6 * abs(up.y) + 0.01, up.z));
  vec2 q = onSky(at + up * leaving(at, up, INNER));
  vec3 mirrored = lightAt(q, strayAt(q)) * (0.98 + 0.5 * (normal.z + 0.3 * normal.x));
  // More of the sky than water this steep would give back, so the evening lies on it.
  float shine = 0.56 + 0.44 * schlick(-dot(way, normal), 0.02);
  return mix(under(at, refract(way, normal, 1.0 / WATER)), mirrored, shine);
}

/** What a ray sees of the ball where it meets the outside of the glass. */
vec3 ball(vec3 at, vec3 way, float spread) {
  float shine = schlick(-dot(way, at), 0.04);
  float blur = 2.0 * spread / max(0.1, -dot(way, at));
  vec3 mirrored = reflect(way, at);
  vec3 seen = (room(at, mirrored, 1.0) + daylight(at, mirrored, blur)) * shine;
  vec3 inGlass = refract(way, at, 1.0 / BEND);
  vec3 inner = at + inGlass * meeting(at, inGlass, INNER);
  vec3 normal = inner / INNER;

  float wet = clamp((LEVEL - inner.y) / (spread * 1.5) + 0.5, 0.0, 1.0);
  vec3 held = vec3(0.0);
  if (wet < 1.0) {
    // How far out a ray gets into the air at all. Each color gives out at its own place, which fringes the wall's edge.
    float out_ = length(cross(way, at));
    vec3 enters = clamp((AIR * INNER * vec3(1.0015, 1.0, 0.9985) - out_) / spread + 0.5, 0.0, 1.0);
    // The wall's inner side turns some light back out into the room, and all of it from too far round to get in.
    vec3 turned = reflect(inGlass, normal);
    vec3 leaves = inner + turned * leaving(inner, turned, 1.0);
    vec3 away = refract(turned, -leaves, BEND);
    if (dot(away, away) < 0.5) away = turned;
    vec3 again = daylight(leaves, away, blur);
    if (enters.b < 1.0) held = (room(leaves, away, 1.0) + again) * vec3(0.76, 0.8, 0.82) * (1.0 - enters);
    if (enters.r > 0.0) {
      vec3 inside = refract(inGlass, normal, min(BEND / AIR, 0.998 / length(cross(inGlass, normal))));
      vec3 back = inner - inside * 2.0 * dot(inner, inside);
      // A pixel near the outline takes in more of the water's edge.
      float dry = clamp((back.y - LEVEL) * max(0.12, -dot(inside, normal)) / (spread * 2.0) + 0.5, 0.0, 1.0);
      vec3 air = vec3(0.0);
      if (dry > 0.0) air = sky(vec3(back.x, max(back.y, LEVEL + 0.002), back.z), inside) * dry;
      if (dry < 1.0) air += pool(inner + inside * ((LEVEL - inner.y) / min(inside.y, -0.001)), inside, spread) * (1.0 - dry);
      // The far wall is a hollow mirror: it gives the windows back small and upside down, and they cross the ball the other way.
      vec3 hollow = reflect(inside, -back / INNER);
      if (dry > 0.0 && back.y + hollow.y * leaving(back, hollow, INNER) > LEVEL) air += daylight(back, hollow, blur * 2.0) * 0.05 * dry;
      air += again * schlick(-dot(inside, normal), 0.04);
      held += air * enters;
    }
  }
  if (wet > 0.0) held = mix(held, under(inner, refract(inGlass, normal, BEND / WATER)), wet);
  return seen + held * (1.0 - shine);
}

void main() {
  vec2 q = (gl_FragCoord.xy - uBall.xy) / uBall.z;
  float pixel = 1.0 / uBall.z;
  toEye = -normalize(uView[2].xz);
  float r = length(q);
  vec3 eye = -uView[2] * FAR;
  vec3 way = normalize(uView[2] + (uView[0] * q.x + uView[1] * q.y) * OUTLINE);

  float inside = clamp((1.0 - r) * uBall.z + 0.5, 0.0, 1.0);
  bool down = way.y < -0.02;
  vec2 at = down ? (eye - way * (eye.y + 1.0) / way.y).xz : vec2(9.0);
  float ring = uFocus == 0.0 ? 0.0 : 1.0 - smoothstep(0.75, 1.5, abs((r - 1.0) * uBall.z / uFocus - 5.0));
  // Most of the picture is bare table, which is the card's own color.
  if (inside + ring == 0.0 && dot(at, at) > 4.0 && length(passing(at)) > 1.06) {
    color = vec4(CARD, 1.0);
    return;
  }
  vec3 seen = vec3(0.0);
  if (inside > 0.0) seen = ball(normalize(eye + way * meeting(eye, way, 1.0)), way, pixel);
  vec2 side = min(gl_FragCoord.xy, uSize - gl_FragCoord.xy) / min(uSize.x, uSize.y);
  float kept = smoothstep(0.0, 0.08, min(side.x, side.y));
  // Lamps brighter than white roll off to it instead of clipping.
  seen = min(seen, 0.85) + 0.15 * (1.0 - exp(-max(seen - 0.85, 0.0) / 0.15));
  if (inside < 1.0) {
    vec3 beside = down ? table(at, 1.0) : TABLE;
    seen = mix(mix(TABLE, beside, kept), seen, inside);
  }
  vec3 shown = mix(seen * 12.92, 1.055 * pow(max(seen, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, seen));
  shown += (hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + 71.3) - 1.0) * kept * 1.5 / 255.0;
  color = vec4(mix(shown, vec3(0.09, 0.106, 0.137), ring), 1.0);
}`;
