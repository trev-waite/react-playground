/** Where the horizon crosses the globe, from -1 at its foot to 1 at its crown. */
export const HORIZON = -0.3;

const HEAD = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
const float HORIZON = ${HORIZON};
`;

/** The liquid fills the globe down to the horizon. Outside that nothing flows. */
const WALLS = /* glsl */ `
bool liquid(vec2 uv) {
  vec2 q = uv * 2.0 - 1.0;
  return dot(q, q) < 1.0 && q.y > HORIZON;
}
`;

/** Carries the flow along itself, then pushes it: a color away from its own height is pulled back there. */
export const FLOW = HEAD + WALLS + /* glsl */ `
uniform sampler2D uFlow;
uniform sampler2D uStray;
uniform float uSeconds;
uniform float uPull;
uniform float uDrag;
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
  vec2 cells = vec2(textureSize(uFlow, 0));
  vec2 uv = gl_FragCoord.xy / cells;
  if (!liquid(uv)) {
    flow = vec2(0.0);
    return;
  }
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec2 back = uv - uSeconds * texelFetch(uFlow, at, 0).xy;
  flow = texture(uFlow, back).xy;
  flow.y += uSeconds * uPull * texture(uStray, uv).r;

  float here = spin(at);
  vec2 toward = vec2(
    abs(spin(at + ivec2(2, 0))) - abs(spin(at - ivec2(2, 0))),
    abs(spin(at + ivec2(0, 2))) - abs(spin(at - ivec2(0, 2))));
  toward /= length(toward) + 0.01;
  flow += uSeconds * uCurl * here * vec2(toward.y, -toward.x);
  flow *= exp(-uDrag * uSeconds);

  vec2 along = uHand.zw - uHand.xy;
  float t = clamp(dot(uv - uHand.xy, along) / max(dot(along, along), 1e-8), 0.0, 1.0);
  vec2 away = (uv - uHand.xy - along * t) / uReach;
  flow = mix(flow, uPush.xy, uPush.z * exp(-dot(away, away)));

  vec2 fromPuff = (uv - uPuff.xy) / uPuff.z;
  flow.y += uPuff.w * exp(-dot(fromPuff, fromPuff));
}`;

export const DIVERGENCE = HEAD + WALLS + /* glsl */ `
uniform sampler2D uFlow;
out float divergence;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  divergence = 0.5 * (
    texelFetch(uFlow, at + ivec2(1, 0), 0).x - texelFetch(uFlow, at - ivec2(1, 0), 0).x +
    texelFetch(uFlow, at + ivec2(0, 1), 0).y - texelFetch(uFlow, at - ivec2(0, 1), 0).y);
}`;

const NEIGHBORS = /* glsl */ `
uniform sampler2D uPressure;
float beside(ivec2 at, float here) {
  return liquid((vec2(at) + 0.5) / vec2(textureSize(uPressure, 0))) ? texelFetch(uPressure, at, 0).r : here;
}
`;

export const PRESSURE = HEAD + WALLS + NEIGHBORS + /* glsl */ `
uniform sampler2D uDivergence;
out float pressure;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  float here = texelFetch(uPressure, at, 0).r;
  pressure = 0.25 * (
    beside(at + ivec2(1, 0), here) + beside(at - ivec2(1, 0), here) +
    beside(at + ivec2(0, 1), here) + beside(at - ivec2(0, 1), here) -
    texelFetch(uDivergence, at, 0).r);
}`;

/** Takes the pressure's push out of the flow, which leaves it swirling without piling up anywhere. */
export const SETTLE = HEAD + WALLS + NEIGHBORS + /* glsl */ `
uniform sampler2D uFlow;
out vec2 flow;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  if (!liquid(gl_FragCoord.xy / vec2(textureSize(uPressure, 0)))) {
    flow = vec2(0.0);
    return;
  }
  float here = texelFetch(uPressure, at, 0).r;
  flow = texelFetch(uFlow, at, 0).xy - 0.5 * vec2(
    beside(at + ivec2(1, 0), here) - beside(at - ivec2(1, 0), here),
    beside(at + ivec2(0, 1), here) - beside(at - ivec2(0, 1), here));
}`;

/** Each texel holds how far above it its color belongs, so a sky at rest is exactly zero and never blurs. */
export const STRAY = HEAD + /* glsl */ `
uniform sampler2D uFlow;
uniform sampler2D uStray;
uniform float uSeconds;
uniform float uHeal;
out float stray;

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
  stray = (sharp(back) + back.y - uv.y) * exp(-uHeal * uSeconds);
}`;

/** The globe: the sky as it stands, the sea that mirrors it, and the glass around both. */
export const GLOBE = HEAD + /* glsl */ `
uniform sampler2D uStray;
uniform sampler2D uSky;
uniform vec3 uGlobe;
uniform float uGlow;
uniform float uTime;
/** Pixels to a CSS pixel while the ring round the globe shows, else 0. */
uniform float uFocus;
out vec4 color;

const vec3 DEEP = vec3(0.0085, 0.0115, 0.0125);
const vec3 SHORE = vec3(0.028, 0.017, 0.0165);

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec3 light(float height) {
  return texture(uSky, vec2((clamp(height, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5)).rgb;
}

float heightOf(float y) {
  return (y - HORIZON) / (1.0 - HORIZON);
}

float strayAt(vec2 q) {
  return texture(uStray, q * 0.5 + 0.5).r * 2.0;
}

vec3 sky(vec2 q) {
  vec2 cell = 2.5 / vec2(textureSize(uStray, 0));
  float stray = strayAt(q);
  vec2 lean = vec2(
    strayAt(q + vec2(cell.x, 0.0)) - strayAt(q - vec2(cell.x, 0.0)),
    strayAt(q + vec2(0.0, cell.y)) - strayAt(q - vec2(0.0, cell.y))) / (2.0 * cell);
  // The sun is under the horizon, so what light the folds catch comes from below.
  float lit = dot(lean, normalize(vec2(0.35, 0.94)));
  vec3 base = light(heightOf(q.y + stray));
  return base * (1.0 + 0.055 * lit / (1.5 + abs(lit)));
}

/** The slope of the water at a place on it, from many crossing swells, the finest lost with distance. */
vec2 swell(vec2 at, float footprint) {
  vec2 slope = vec2(0.0);
  float wave = 2.6;
  float share = 0.09;
  at += 0.3 * vec2(sin(at.y * 1.1 + uTime * 0.13), sin(at.x * 1.3 - uTime * 0.11));
  for (int index = 0; index < 17; index++) {
    float angle = 0.95 * sin(float(index) * 2.13 + 1.0);
    vec2 way = vec2(sin(angle), cos(angle));
    float seen = exp(-pow(wave * footprint * 0.4, 2.0));
    float phase = dot(at, way) * wave + uTime * sqrt(wave) * 0.8 + float(index) * 2.4;
    slope += way * share * cos(phase + 1.1 * sin(phase * 0.31 + angle * 3.0)) * seen;
    wave *= 1.42;
    share *= 1.05;
  }
  return slope;
}

vec3 sea(vec2 q, float pixel) {
  float below = HORIZON - q.y;
  float away = 0.62 / (below + 0.02);
  vec2 at = vec2(q.x * away * 1.5, away * 4.2);
  float footprint = 4.2 * 0.62 * pixel / ((below + 0.02) * (below + 0.02));
  vec2 slope = swell(at, footprint);
  float near = smoothstep(0.0, 0.5, below);
  // A crest leaning toward the eye mirrors high sky, dimly; one leaning away mirrors the bright band, strongly.
  float lift = 0.06 + 0.5 * below + 0.4 * max(0.0, -slope.y);
  vec2 mirrored = vec2(q.x * (1.0 - 0.25 * below) + 0.04 * slope.x, HORIZON + max(0.01, lift));
  vec3 seen = light(heightOf(mirrored.y + strayAt(mirrored)));
  // Far off, no one wave shows: only the whole sky's light, spread over all of them.
  vec3 far = light(0.62) * vec3(0.86, 0.92, 1.0);
  seen = mix(far, seen, mix(0.35, 1.0, near));
  float facing = mix(0.2, 0.27, near) + 0.34 * slope.y;
  vec3 water = DEEP + seen * clamp(facing, 0.02, 0.62);
  return mix(water, SHORE, smoothstep(0.42, 0.72, below) * 0.9);
}

void main() {
  vec2 q = (gl_FragCoord.xy - uGlobe.xy) / uGlobe.z;
  float pixel = 1.0 / uGlobe.z;
  float r = length(q);
  float inside = clamp((1.0 - r) * uGlobe.z + 0.5, 0.0, 1.0);
  float grain = hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + 71.3) - 1.0;

  vec2 rim = q / max(r, 1e-4);
  vec3 halo = light(heightOf(rim.y * 0.9)) * mix(0.12, 1.0, smoothstep(HORIZON - 0.45, HORIZON + 0.25, rim.y));
  float beyond = clamp((r - 1.0) / uGlow, 0.0, 1.0);
  vec3 glow = halo * 0.03 * pow(1.0 - beyond, 3.0);

  vec3 seen = vec3(0.0);
  if (inside > 0.0) {
    float depth = sqrt(max(0.0, 1.0 - r * r));
    float shore = clamp((q.y - HORIZON) * uGlobe.z + 0.5, 0.0, 1.0);
    vec3 above = shore > 0.0 ? sky(vec2(q.x, max(q.y, HORIZON + 0.002))) : vec3(0.0);
    vec3 under = shore < 1.0 ? sea(vec2(q.x, min(q.y, HORIZON)), pixel) : vec3(0.0);
    seen = mix(under, above, shore);
    float edge = pow(1.0 - depth, 3.0);
    seen *= 1.0 - 0.55 * edge;
    // Glass carries the brightest light round its whole edge.
    seen += light(mix(0.13, 0.3, smoothstep(-0.8, 0.8, rim.y))) * mix(0.42, 0.22, smoothstep(-0.6, 0.6, rim.y)) * pow(1.0 - depth, 8.0);
  }
  vec3 shown = mix(glow, seen, inside);
  shown = mix(shown * 12.92, 1.055 * pow(max(shown, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, shown));
  shown += grain * mix(1.0, 2.2, inside) / 255.0;
  float ring = uFocus == 0.0 ? 0.0 : 1.0 - smoothstep(0.75, 1.5, abs((r - 1.0) * uGlobe.z / uFocus - 5.0));
  color = vec4(mix(shown, vec3(1.0), ring), 1.0);
}`;
