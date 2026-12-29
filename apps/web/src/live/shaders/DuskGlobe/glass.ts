import { CORNER } from "./disc";
import { HEIGHT } from "./flow";
import { EYE_DISTANCE, GLASS, LEVEL, OUTLINE, RIM, SHADED, SUN, type Vector } from "./view";

/** #f4f2ee, the table and the card around it. */
export const TABLE = [0xf4, 0xf2, 0xee] as const;

function direction(way: Vector): string {
  const size = Math.hypot(...way);
  return `vec3(${way.map(v => (v / size).toFixed(5)).join(", ")})`;
}

/** What the ball and the table under it are both drawn with. */
const SHARED = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uStray;
uniform sampler2D uSky;
/** Where the glass and the water gather the light they let on to the table, from none at 0 to as much as falls beside the ball at 1. */
uniform sampler2D uCaustic;
/** Whether any color has strayed. At rest none has, and the picture need not look. */
uniform bool uStirred;
/** The middle of the ball on the picture, and its radius, in pixels. */
uniform vec3 uBall;
uniform vec2 uSize;
uniform mat3 uView;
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

vec3 light(float height) {
  return textureLod(uSky, vec2((clamp(height, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5), 0.0).rgb;
}

${HEIGHT}
float strayAt(vec2 q) {
  return uStirred ? textureLod(uStray, q * 0.5 + 0.5, 0.0).r : 0.0;
}

/** The light of a place on the map whose color strayed this far. What leaves the horizon's dusk warms as it goes. */
vec3 lightAt(vec2 q, float stray) {
  float far = abs(stray);
  return light(heightAt(q) + stray + 0.055 * far / (0.15 + far));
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
  vec3 bare = TABLE * (1.0 - grounded * (0.62 * exp(-touch * 9.0) + 0.16 * max(0.0, exp(-touch * 1.6) - ${Math.exp(-1.6 * SHADED ** 2).toFixed(4)})));
  // An edge of the shadow is sharp where the ball is near the table, and softens with the way the light has yet to fall.
  float soft = mix(0.05, 0.3, smoothstep(-0.8, 1.6, dot(at, LEANS.xz)));
  float shade = 1.0 - smoothstep(1.04 - soft, 1.04, length(passed));
  if (shade == 0.0) return bare;
  vec2 q = vec2(dot(passed, ASIDE), passed.y / 0.6) * 0.96;
  // Each spot shows the wall as someone standing in the light would see it, on the side the light leaves by.
  vec2 spot = onSky(INNER * (ASIDE * q.x + vec3(0.0, max(q.y, LEVEL), 0.0) + LEANS * sqrt(max(0.0, 1.0 - dot(q, q)))));
  vec3 thrown = lightAt(spot, strayAt(spot));
  thrown = mix(vec3(0.36, 0.5, 0.6), thrown, smoothstep(LEVEL - mix(0.5, 0.1, grounded), LEVEL + mix(0.4, 0.08, grounded), q.y));
  float gathered = textureLod(uCaustic, at / ${(2 * SHADED).toFixed(2)} + 0.5, 0.0).r;
  gathered /= 1.0 + 0.28 * gathered;
  float open = 0.35 * (1.0 - grounded);
  return bare * mix(vec3(1.0), thrown * (0.5 + open + 0.68 * gathered) / TABLE, shade * (0.86 - open));
}

/** The way of the light to the eye through a pixel this far from the middle of the ball, in its radiuses. */
vec3 wayTo(vec2 q) {
  return normalize(uView[2] + (uView[0] * q.x + uView[1] * q.y) * OUTLINE);
}

/** The table a ray from the eye comes down on, fading to the card's own color at the edges of the picture. */
vec3 beside(vec3 way, float kept) {
  if (way.y >= -0.02) return TABLE;
  return mix(TABLE, table((-uView[2] * FAR + way * (FAR * -uView[2].y + 1.0) / -way.y).xz, 1.0), kept);
}

/** How far a pixel is from the edges of the picture, from 0 to 1. */
float keptAt() {
  vec2 side = min(gl_FragCoord.xy, uSize - gl_FragCoord.xy) / min(uSize.x, uSize.y);
  return smoothstep(0.0, 0.08, min(side.x, side.y));
}

/** Light as the screen takes it, with the steps between its shades broken up. */
vec3 shownAs(vec3 seen, float kept) {
  vec3 root = sqrt(seen);
  // The sRGB curve to a tenth of a step, without its slow powers.
  vec3 shown = -0.03229 + root * (1.3962 + root * (-0.77186 + root * (0.6196 - 0.21201 * root)));
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  return shown + (grain - 0.5) * kept * 1.5 / 255.0;
}
`;

/** The light of the table with the ball's shade on it, so what mirrors or bends the table need not work it out again. */
export const SHADE = /* glsl */ `${SHARED}
uniform float uGrounded;
void main() {
  color = vec4(table((gl_FragCoord.xy / uSize - 0.5) * ${(2 * SHADED).toFixed(2)}, uGrounded), 1.0);
}`;

/** The part of the picture the ball is in, and the ring round it while that shows. */
export const BALL_SHAPE = /* glsl */ `#version 300 es
uniform vec3 uBall;
uniform vec2 uSize;
uniform float uFocus;
${CORNER}
void main() {
  gl_Position = vec4((uBall.xy + corner() * (uBall.z + 1.0 + 7.0 * uFocus)) / uSize * 2.0 - 1.0, 0.0, 1.0);
}`;

/** The part of the picture where the ball shades the table. */
export const TABLE_SHAPE = /* glsl */ `#version 300 es
uniform vec3 uBall;
uniform vec2 uSize;
uniform mat3 uView;
${CORNER}
void main() {
  vec2 on = corner() * ${SHADED};
  vec3 seen = (vec3(on.x, -1.0, on.y) + uView[2] * ${EYE_DISTANCE.toFixed(1)}) * uView;
  gl_Position = vec4((uBall.xy + seen.xy / seen.z * uBall.z / ${OUTLINE.toFixed(6)}) / uSize * 2.0 - 1.0, 0.0, 1.0);
}`;

export const TABLE_TOP = /* glsl */ `${SHARED}
void main() {
  vec2 q = (gl_FragCoord.xy - uBall.xy) / uBall.z;
  // The ball is drawn over the rest.
  if (dot(q, q) < 0.98) {
    color = vec4(CARD, 1.0);
    return;
  }
  float kept = keptAt();
  color = vec4(shownAs(beside(wayTo(q), kept), kept), 1.0);
}`;

/**
 * The ball. Each pixel follows its light back from the eye: off the polished glass, through its clear wall, and on to
 * the sky that lines the far side, or the pool, and down through the water to the table under it.
 */
export const BALL = /* glsl */ `${SHARED}
uniform sampler2D uSwell;
uniform sampler2D uRings;
/** The table with the ball's shade on it, as it is and as the water shows it. */
uniform sampler2D uShade;
uniform sampler2D uSunken;
/** Pixels to a CSS pixel while the ring round the ball shows, else 0. */
uniform float uFocus;

/** Half of a glazing bar, against the ball's radius. */
const float BAR = 0.09;

/** How far the water climbs the glass, and the light that shines in the curl of it. */
const float CLIMBS = 0.016;
const vec3 CURL = vec3(0.3, 0.29, 0.28);

/** Level, from the ball back toward the eye. */
vec2 toEye;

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

/** The room's two upright windows: the one the shadow falls away from, and across from it a narrower one. */
struct Window {
  /** The way to it from the ball, level. */
  vec2 toward;
  float far;
  float high;
  /** Half its width and height. */
  vec2 reach;
  vec2 panes;
  vec3 light;
};
const Window WIDE = Window(-LEANS.xz, 8.0, 9.0, vec2(3.7, 5.4), vec2(3.0, 4.0), vec3(10.0, 9.85, 9.6));
const Window NARROW = Window(vec2(0.94, -0.342), 13.0, 8.0, vec2(1.6, 5.6), vec2(1.0, 4.0), vec3(4.7, 4.85, 5.0));
const vec3 TO_WIDE = ${direction([SUN[0] * 8 / Math.hypot(SUN[0], SUN[2]), 9, SUN[2] * 8 / Math.hypot(SUN[0], SUN[2])])};
const vec3 TO_NARROW = ${direction([0.94 * 13, 8, -0.342 * 13])};

/** Whether a ray this way could meet a window, give or take what the ball's own size and glass turn it by. */
bool lit(vec3 way) {
  return dot(way, TO_WIDE) > 0.7 || dot(way, TO_NARROW) > 0.83;
}

/** The daylight a ray meets in the room. \`blur\` is how far apart the rays of one pixel lean. */
vec3 daylight(vec3 from, vec3 way, float blur) {
  Window at = WIDE;
  if (way.x > 0.0) at = NARROW;
  float gone = (at.far - dot(from.xz, at.toward)) / max(0.02, dot(way.xz, at.toward));
  vec2 spot = vec2(dot(from.xz + way.xz * gone, vec2(-at.toward.y, at.toward.x)), from.y + way.y * gone - at.high);
  float wide = min(blur * gone, 2.0) + 0.02;
  vec2 past = abs(spot) - at.reach;
  if (max(past.x, past.y) > wide) return vec3(0.0);
  vec2 within = clamp(0.5 - past / (2.0 * wide), 0.0, 1.0);
  vec2 pane = at.reach * 2.0 / at.panes;
  vec2 bar = abs(fract((spot + at.reach) / pane + 0.5) - 0.5) * pane;
  vec2 open = clearOf(bar, wide) * within;
  // Bright sky at the top, and duller toward the ground outside.
  return at.light * open.x * open.y * mix(0.3, 1.0, smoothstep(-1.1, 0.7, spot.y / at.reach.y));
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

/** All that is outside the ball but its windows: a white table with \`shade\` on it, a backdrop, and a dark room behind the eye. */
vec3 room(sampler2D shade, vec3 from, vec3 way) {
  vec3 seen = TABLE * mix(0.9, 0.05, smoothstep(-0.35, 0.3, dot(way, vec3(toEye * 0.95, 0.3).xzy)));
  if (way.y >= -0.02) return seen;
  vec2 at = from.xz - way.xz * (from.y + 1.0) / way.y;
  return mix(textureLod(shade, at / ${(2 * SHADED).toFixed(2)} + 0.5, 0.0).rgb, seen, smoothstep(1.5, 7.0, length(at)));
}

/** The sky on the far wall. Its folds stand off the glass toward the eye, and catch the light like cloth. */
vec3 sky(vec3 at, vec3 way) {
  vec2 q = onSky(at);
  if (!uStirred) return light(heightAt(q));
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
  vec3 below = room(uSunken, end, normalize(way + vec3(0.0, -0.05, 0.0)));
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
  vec3 seen = room(uShade, at, mirrored);
  bool bright = lit(mirrored);
  if (bright) seen += daylight(at, mirrored, blur);
  seen *= shine;
  vec3 inGlass = refract(way, at, 1.0 / BEND);
  vec3 inner = at + inGlass * meeting(at, inGlass, INNER);
  vec3 normal = inner / INNER;

  float wet = clamp((LEVEL - inner.y) / (spread * 1.5) + 0.5, 0.0, 1.0);
  vec3 held = vec3(0.0);
  if (wet < 1.0) {
    // How far out a ray gets into the air at all. Each color gives out at its own place, which fringes the wall's edge.
    float out_ = length(cross(way, at));
    vec3 enters = clamp((AIR * INNER * vec3(1.0015, 1.0, 0.9985) - out_) / spread + 0.5, 0.0, 1.0);
    vec3 again = vec3(0.0);
    if (bright || enters.b < 1.0) {
      // The wall's inner side turns some light back out into the room, and all of it from too far round to get in.
      vec3 turned = reflect(inGlass, normal);
      vec3 leaves = inner + turned * leaving(inner, turned, 1.0);
      vec3 away = refract(turned, -leaves, BEND);
      if (dot(away, away) < 0.5) away = turned;
      again = daylight(leaves, away, blur);
      if (enters.b < 1.0) held = (room(uShade, leaves, away) + again) * vec3(0.5, 0.54, 0.58) * (1.0 - enters);
    }
    if (enters.r > 0.0) {
      vec3 inside = refract(inGlass, normal, min(BEND / AIR, 0.998 / length(cross(inGlass, normal))));
      vec3 back = inner - inside * 2.0 * dot(inner, inside);
      // A pixel near the outline takes in more of the water's edge.
      float dry = clamp((back.y - LEVEL) * max(0.12, -dot(inside, normal)) / (spread * 2.0) + 0.5, 0.0, 1.0);
      vec3 air = vec3(0.0);
      if (dry > 0.0) air = sky(vec3(back.x, max(back.y, LEVEL + 0.002), back.z), inside) * dry;
      // Water climbs the glass a little way, and the curl of it shines. On the far wall it is seen from above, on the near one from the side.
      float plain = min(1.0, -3.0 * dot(inside, normal));
      if (dry > 0.0) air += CURL * dry * (1.0 - smoothstep(0.0, CLIMBS, back.y - LEVEL)) * plain;
      if (dry < 1.0) air += pool(inner + inside * ((LEVEL - inner.y) / min(inside.y, -0.001)), inside, spread) * (1.0 - dry);
      // The far wall is a hollow mirror: it gives the windows back small and upside down, and they cross the ball the other way.
      vec3 hollow = reflect(inside, -back / INNER);
      if (dry > 0.0 && lit(hollow) && back.y + hollow.y * leaving(back, hollow, INNER) > LEVEL) air += daylight(back, hollow, blur * 2.0) * 0.05 * dry;
      air += again * schlick(-dot(inside, normal), 0.04);
      float climbed = (inner.y - LEVEL) / CLIMBS;
      if (climbed < 1.0) air = mix(air, air * 0.72 + CURL * 1.2 * smoothstep(0.2, 0.9, climbed), (1.0 - smoothstep(0.75, 1.0, climbed)) * plain);
      held += air * enters;
    }
  }
  if (wet > 0.0) held = mix(held, under(inner, refract(inGlass, normal, BEND / WATER)), wet);
  return seen + held * (1.0 - shine);
}

void main() {
  vec2 q = (gl_FragCoord.xy - uBall.xy) / uBall.z;
  float r = length(q);
  float inside = clamp((1.0 - r) * uBall.z + 0.5, 0.0, 1.0);
  float kept = keptAt();
  vec3 way = wayTo(q);
  vec3 seen = vec3(0.0);
  if (inside > 0.0) {
    toEye = -normalize(uView[2].xz);
    vec3 eye = -uView[2] * FAR;
    seen = ball(normalize(eye + way * meeting(eye, way, 1.0)), way, 1.0 / uBall.z);
    // Lamps brighter than white roll off to it instead of clipping.
    seen = min(seen, 0.85) + 0.15 * (1.0 - exp(-max(seen - 0.85, 0.0) / 0.15));
  }
  if (inside < 1.0) seen = mix(beside(way, kept), seen, inside);
  float ring = uFocus == 0.0 ? 0.0 : 1.0 - smoothstep(0.75, 1.5, abs((r - 1.0) * uBall.z / uFocus - 5.0));
  color = vec4(mix(shownAs(seen, kept), vec3(0.09, 0.106, 0.137), ring), 1.0);
}`;
