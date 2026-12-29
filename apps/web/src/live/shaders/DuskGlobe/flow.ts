import { CROWD, RIM } from "./view";

const HEAD = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
`;

/** The sky's map is a disc, with the crown in the middle and the water round the rim. Outside that nothing flows. */
const WALLS = /* glsl */ `
bool liquid(vec2 uv) {
  vec2 q = uv * 2.0 - 1.0;
  return dot(q, q) < 1.0;
}
`;

/** How large the map draws things at a place, against the rim. */
const SCALE = /* glsl */ `
float scaleAt(vec2 uv) {
  vec2 q = uv * 2.0 - 1.0;
  return (1.0 + dot(q, q) * ${(RIM * RIM).toFixed(5)}) / ${(1 + RIM * RIM).toFixed(5)};
}
`;

/** How high a place on the sky's map is, from 0 at the water to 1 at the crown. */
export const HEIGHT = /* glsl */ `
float heightAt(vec2 q) {
  float out_ = min(dot(q, q), 1.0);
  float climb = (1.0 - out_) / (1.0 + out_ * ${(RIM * RIM).toFixed(5)});
  return climb / (climb + ${CROWD} * (1.0 - climb));
}
`;

/** Carries the flow along itself, then pushes it: a color away from its own height is pulled back there. */
export const FLOW = HEAD + WALLS + SCALE + /* glsl */ `
uniform sampler2D uFlow;
uniform sampler2D uStray;
uniform float uSeconds;
uniform float uPull;
uniform float uKept;
uniform float uCurl;
uniform vec4 uHand;
uniform vec3 uPush;
uniform float uReach;
uniform vec4 uPuff;
out vec2 flow;

float spin(ivec2 at) {
  float right = texelFetch(uFlow, at + ivec2(1, 0), 0).y;
  float left = texelFetch(uFlow, at - ivec2(1, 0), 0).y;
  float above = texelFetch(uFlow, at + ivec2(0, 1), 0).x;
  float below = texelFetch(uFlow, at - ivec2(0, 1), 0).x;
  return right - left - above + below;
}

void main() {
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(uFlow, 0));
  if (!liquid(uv)) {
    flow = vec2(0.0);
    return;
  }
  ivec2 at = ivec2(gl_FragCoord.xy);
  flow = texture(uFlow, uv - uSeconds * texelFetch(uFlow, at, 0).xy).xy;
  // Up is toward the crown, and the map draws all there smaller, so pushes are smaller too.
  vec2 q = uv * 2.0 - 1.0;
  vec2 up = -q / (length(q) + 0.05) * scaleAt(uv);
  flow += uSeconds * uPull * texture(uStray, uv).r * up;

  vec2 toward = vec2(
    abs(spin(at + ivec2(2, 0))) - abs(spin(at - ivec2(2, 0))),
    abs(spin(at + ivec2(0, 2))) - abs(spin(at - ivec2(0, 2))));
  toward /= length(toward) + 0.01;
  flow += uSeconds * uCurl * spin(at) * vec2(toward.y, -toward.x);
  // The water holds on to the sky that touches it.
  flow *= uKept * (1.0 - smoothstep(0.95, 1.0, length(q)));

  vec2 along = uHand.zw - uHand.xy;
  float t = clamp(dot(uv - uHand.xy, along) / max(dot(along, along), 1e-8), 0.0, 1.0);
  vec2 away = (uv - uHand.xy - along * t) / uReach;
  flow = mix(flow, uPush.xy, uPush.z * exp(-dot(away, away)));

  vec2 fromPuff = (uv - uPuff.xy) / uPuff.z;
  flow += uPuff.w * exp(-dot(fromPuff, fromPuff)) * up;
}`;

/**
 * Starts a frame's pressure from the last one's, in red and green, beside how much flow piles up, in blue. It is
 * counted by the area on the ball, not on the map, so a color that climbs to the crown grows no larger there.
 */
export const PILE = HEAD + SCALE + /* glsl */ `
uniform sampler2D uFlow;
uniform sampler2D uPressure;
out vec4 pressure;

vec2 onGlass(ivec2 at) {
  float scale = scaleAt((vec2(at) + 0.5) / vec2(textureSize(uFlow, 0)));
  return texelFetch(uFlow, at, 0).xy / (scale * scale);
}

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  float piled = 0.5 * (
    onGlass(at + ivec2(1, 0)).x - onGlass(at - ivec2(1, 0)).x +
    onGlass(at + ivec2(0, 1)).y - onGlass(at - ivec2(0, 1)).y);
  float before = texelFetch(uPressure, at, 0).r;
  pressure = vec4(before, before, piled, 0.0);
}`;

const NEIGHBORS = /* glsl */ `
uniform sampler2D uPressure;
bool within(ivec2 at) {
  return liquid((vec2(at) + 0.5) / vec2(textureSize(uPressure, 0)));
}
float beside(ivec2 at, float here) {
  return within(at) ? texelFetch(uPressure, at, 0).r : here;
}
float around(ivec2 at, float here) {
  return beside(at + ivec2(1, 0), here) + beside(at - ivec2(1, 0), here) + beside(at + ivec2(0, 1), here) + beside(at - ivec2(0, 1), here);
}
`;

/**
 * Two rounds toward the pressure that evens out the flow, as a pass costs more than the little work in it. Where each
 * leaps past the last, a few do the work of many.
 */
export const PRESSURE = HEAD + WALLS + NEIGHBORS + /* glsl */ `
uniform vec2 uLeaps;
out vec4 pressure;

float once(ivec2 at) {
  vec4 here = texelFetch(uPressure, at, 0);
  return here.g + uLeaps.x * (0.25 * (around(at, here.r) - here.b) - here.g);
}

float onceBeside(ivec2 at, float here) {
  return within(at) ? once(at) : here;
}

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 here = texelFetch(uPressure, at, 0);
  float first = once(at);
  float near = onceBeside(at + ivec2(1, 0), first) + onceBeside(at - ivec2(1, 0), first) + onceBeside(at + ivec2(0, 1), first) + onceBeside(at - ivec2(0, 1), first);
  pressure = vec4(here.r + uLeaps.y * (0.25 * (near - here.b) - here.r), first, here.b, 0.0);
}`;

/**
 * What a frame's pressure still leaves piled up, gathered on to a grid of fewer, wider cells. There the broad pushes,
 * which would take the fine grid hundreds of rounds, are found in a few.
 */
export const GATHER = HEAD + WALLS + NEIGHBORS + /* glsl */ `
uniform float uCells;
out vec4 pressure;
void main() {
  int wide = textureSize(uPressure, 0).x / int(uCells);
  ivec2 corner = ivec2(gl_FragCoord.xy) * wide;
  float left = 0.0;
  for (int y = 0; y < wide; y++) {
    for (int x = 0; x < wide; x++) {
      ivec2 at = corner + ivec2(x, y);
      if (!liquid((vec2(at) + 0.5) / vec2(textureSize(uPressure, 0)))) continue;
      vec4 here = texelFetch(uPressure, at, 0);
      left += here.b + 4.0 * here.r - around(at, here.r);
    }
  }
  // The sum, not the mean: a wide cell's push is spread over all the cells it covers.
  pressure = vec4(0.0, 0.0, left, 0.0);
}`;

/** Adds the broad pushes found on the wide cells back on to the fine ones, and takes a round there. */
export const SPREAD = HEAD + WALLS + /* glsl */ `
uniform sampler2D uPressure;
uniform sampler2D uBroad;
out vec4 pressure;

float whole(ivec2 at) {
  return texelFetch(uPressure, at, 0).r + texture(uBroad, (vec2(at) + 0.5) / vec2(textureSize(uPressure, 0))).r;
}

float beside(ivec2 at, float here) {
  return liquid((vec2(at) + 0.5) / vec2(textureSize(uPressure, 0))) ? whole(at) : here;
}

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  float here = whole(at);
  float piled = texelFetch(uPressure, at, 0).b;
  float even = 0.25 * (beside(at + ivec2(1, 0), here) + beside(at - ivec2(1, 0), here) + beside(at + ivec2(0, 1), here) + beside(at - ivec2(0, 1), here) - piled);
  pressure = vec4(even, even, piled, 0.0);
}`;

/** Takes the pressure's push, after one last round, out of the flow, which leaves it swirling without piling up anywhere. */
export const EVEN = HEAD + WALLS + SCALE + NEIGHBORS + /* glsl */ `
uniform sampler2D uFlow;
out vec2 flow;

float last(ivec2 at) {
  vec4 here = texelFetch(uPressure, at, 0);
  return 0.25 * (around(at, here.r) - here.b);
}

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(uPressure, 0));
  if (!liquid(uv)) {
    flow = vec2(0.0);
    return;
  }
  float here = last(at);
  float right = within(at + ivec2(1, 0)) ? last(at + ivec2(1, 0)) : here;
  float left = within(at - ivec2(1, 0)) ? last(at - ivec2(1, 0)) : here;
  float above = within(at + ivec2(0, 1)) ? last(at + ivec2(0, 1)) : here;
  float below = within(at - ivec2(0, 1)) ? last(at - ivec2(0, 1)) : here;
  float scale = scaleAt(uv);
  flow = texelFetch(uFlow, at, 0).xy - 0.5 * scale * scale * vec2(right - left, above - below);
}`;

/** Each texel holds how much higher its color belongs, so a sky at rest is exactly zero and never blurs. */
export const STRAY = HEAD + HEIGHT + /* glsl */ `
uniform sampler2D uFlow;
uniform sampler2D uStray;
uniform float uSeconds;
uniform float uKept;
out float stray;

/** Catmull-Rom from five smoothed samples, held between them, so folds stay fine and never ring. */
float sharp(vec2 uv) {
  vec2 cells = vec2(textureSize(uStray, 0));
  vec2 at = uv * cells - 0.5;
  vec2 base = floor(at);
  vec2 f = at - base;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 a = (base - 0.5) / cells;
  vec2 b = (base + 0.5 + w2 / w12) / cells;
  vec2 c = (base + 2.5) / cells;
  float middle = texture(uStray, b).r;
  float left = texture(uStray, vec2(a.x, b.y)).r;
  float right = texture(uStray, vec2(c.x, b.y)).r;
  float below = texture(uStray, vec2(b.x, a.y)).r;
  float above = texture(uStray, vec2(b.x, c.y)).r;
  float total = w12.x * w12.y + (w0.x + w3.x) * w12.y + (w0.y + w3.y) * w12.x;
  float value = (middle * w12.x * w12.y + (left * w0.x + right * w3.x) * w12.y + (below * w0.y + above * w3.y) * w12.x) / total;
  return clamp(value, min(middle, min(min(left, right), min(below, above))), max(middle, max(max(left, right), max(below, above))));
}

void main() {
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(uStray, 0));
  vec2 midway = uv - 0.5 * uSeconds * texture(uFlow, uv).xy;
  vec2 back = uv - uSeconds * texture(uFlow, midway).xy;
  stray = (sharp(back) + heightAt(back * 2.0 - 1.0) - heightAt(uv * 2.0 - 1.0)) * uKept;
}`;

/** Rings on the water: its height, in red, and what that was a step ago, in green. */
export const RINGS = HEAD + /* glsl */ `
uniform sampler2D uRings;
uniform vec3 uDrop;
uniform float uReach;
out vec2 rings;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(uRings, 0));
  vec2 here = texelFetch(uRings, at, 0).rg;
  float around = 0.25 * (
    texelFetch(uRings, at + ivec2(1, 0), 0).r + texelFetch(uRings, at - ivec2(1, 0), 0).r +
    texelFetch(uRings, at + ivec2(0, 1), 0).r + texelFetch(uRings, at - ivec2(0, 1), 0).r);
  float next = (2.0 * here.r - here.g + 1.9 * (around - here.r)) * 0.982;
  vec2 away = (uv - uDrop.xy) / uReach;
  next -= uDrop.z * exp(-dot(away, away));
  vec2 q = uv * 2.0 - 1.0;
  // They die out at the glass instead of ringing back and forth across the pool.
  next *= 1.0 - 0.3 * smoothstep(0.72, 0.95, dot(q, q));
  rings = vec2(next, here.r);
}`;

/** The slope of open water on a tile that repeats, so the picture reads many swells in one look, already smoothed far off. */
export const SWELL = HEAD + /* glsl */ `
uniform float uTime;
out vec2 slope;
const float TURN = 6.2831853;
void main() {
  vec2 uv = gl_FragCoord.xy / 256.0;
  slope = vec2(0.0);
  float size = 2.0;
  for (int index = 0; index < 18; index++) {
    float angle = 1.05 * sin(float(index) * 2.13 + 1.0);
    vec2 wave = round(size * vec2(sin(angle), cos(angle)));
    float phase = TURN * dot(wave, uv) + uTime * sqrt(size) * 1.1 + float(index) * 2.4;
    slope += normalize(wave) * cos(phase + 0.8 * sin(phase)) * 0.085;
    size *= 1.2;
  }
}`;
