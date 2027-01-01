import { BUTTON, LETTERS, OVERHANG } from "./materials";

/**
 * One button: a soft pad of material that thins out to nothing, lit by one lamp above it.
 * The letters are part of `height`, so the lamp lights them as it lights the rest.
 */
export const MELTED_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform float uScale;
uniform vec2 uLamp;
uniform float uPress;
uniform int uMaterial;
uniform sampler2DArray uLetters;
out vec4 color;

const vec2 BUTTON = vec2(${BUTTON.width}.0, ${BUTTON.height}.0);
const vec2 LETTERS = vec2(${LETTERS.width}.0, ${LETTERS.height}.0);
const vec2 SIZE = BUTTON + ${OVERHANG * 2}.0;
const int RUBBER = 0;
const int WAX = 1;
const int STEEL = 2;
const int VELVET = 3;
const int OIL = 4;
const int GLAZE = 5;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return abs(fract((q.x + q.y) * q.z) * 2.0 - 1.0);
}
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 17.17)); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
/** Each layer is twice as fine. Any finer than a pixel would show as a weave, so grain asks for fewer; the rest count as their average. */
float fbm(vec2 p, int layers) {
  float gain = 0.5, sum = 0.0;
  for (int i = 0; i < layers; i++) {
    sum += gain * noise(p);
    p = p * 2.03 + 7.1;
    gain *= 0.5;
  }
  return sum + gain;
}
/** Slow rolling bumps. Sines, because value noise shows its grid at this size. */
float swell(vec2 p) {
  return 0.5 + 0.2 * sin(p.x * 0.075 + 1.4 * sin(p.y * 0.06 + 1.0) + 0.6)
    + 0.18 * sin(p.y * 0.11 + 1.7 * sin(p.x * 0.047 + 2.0) + 1.9)
    + 0.12 * sin(p.x * 0.13 - p.y * 0.09 + 1.2 * sin(p.x * 0.05 + p.y * 0.08));
}
/** How far to the nearest crack in the glaze. */
float crack(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  float nearest = 8.0, second = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 r = g + hash2(cell + g) * 0.9 - f;
    float d = dot(r, r);
    if (d < nearest) { second = nearest; nearest = d; } else if (d < second) second = d;
  }
  return sqrt(second) - sqrt(nearest);
}
/** Turned off the pixels' own axes, so the two grids never line up into a weave. */
const mat2 TURN = mat2(0.8, 0.6, -0.6, 0.8);
float pile(vec2 p) { return fbm(vec2(p.x * 1.1 + p.y * 0.35, p.y * 0.8), 2); }

/** Distance to the pad's edge: negative inside. Wax and oil run a little unevenly. */
float pad(vec2 p) {
  vec2 q = abs(p) - vec2(42.0, 4.0);
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 14.0;
  float run = uMaterial == OIL ? (swell(p) - 0.5) * 11.0 : uMaterial == WAX ? (swell(p * 1.2) - 0.5) * 9.0 : 0.0;
  return d + run * smoothstep(-6.0, 10.0, d);
}

/** Distance to the letters' edge: positive inside. They shrink with the press, and take on the grain they are made in. */
float letter(vec2 p) {
  p /= 1.0 - 0.035 * uPress;
  if (uMaterial == OIL) p += 0.8 * vec2(sin(p.y * 0.3 + 1.0), sin(p.x * 0.24));
  float s = texture(uLetters, vec3(p / LETTERS + 0.5, float(uMaterial))).r;
  if (uMaterial == RUBBER) return s + 0.15;
  if (uMaterial == WAX) return s + 0.55 + 0.4 * (noise(p * 0.5) - 0.5);
  if (uMaterial == VELVET) return s + 0.55 + 0.8 * (noise(vec2(p.x * 2.6 + p.y, p.y * 1.3)) - 0.5);
  if (uMaterial == GLAZE) return s + 0.5 + 0.5 * (noise(p * 0.6) - 0.5);
  return s + 0.15;
}

/** How much of the page the material covers: 1 on the pad, thinning to 0. */
float cover(vec2 p, float d) {
  if (uMaterial != VELVET) return pow(1.0 - smoothstep(0.0, 1.0, clamp((d + 3.0) / mix(26.0, 34.0, uPress), 0.0, 1.0)), 1.6);
  float soft = pow(1.0 - smoothstep(-4.0, 24.0 + uPress * 8.0, d), 1.15);
  if (soft <= 0.0) return 0.0;
  float fray = noise(p * 2.4) * 0.6 + noise(vec2(p.x * 3.6 + p.y, p.y * 1.5)) * 0.4;
  return mix(1.0, smoothstep(-0.10, 0.34, soft - fray * 0.72) * smoothstep(0.0, 0.55, soft) * 0.75 + 0.25 * soft * soft, smoothstep(-5.0, 2.0, d));
}

/** A point on the surface. The color reads the same grain and letters that shape it, so neither is worked out twice. */
struct Surface {
  float height;
  float letter;
  /** Rubber's pebbles, velvet's pile, or how far the nearest crack in the glaze is. */
  float grain;
};

Surface surface(vec2 p, float d) {
  float z = (1.0 - smoothstep(-8.0, 15.0 + uPress * 5.0, d)) * mix(9.0, 5.5, uPress);
  float body = 1.0 - smoothstep(-2.0, 14.0, d);
  float s = letter(p);
  float grain = 0.0;
  if (uMaterial == RUBBER) {
    grain = fbm(TURN * p * 0.72, 2);
    z += body * (0.95 * grain + 0.22 * noise(TURN * p * 1.3)) + 1.1 * smoothstep(-1.5, 1.1, s);
  } else if (uMaterial == WAX) {
    z += body * (3.0 * swell(p * 1.5 + 40.0) + 0.07 * fbm(p * 0.6, 3)) - 1.3 * smoothstep(-2.4, 1.6, s);
  } else if (uMaterial == STEEL) {
    z += body * (0.13 * noise(vec2(p.x * 0.05, p.y * 3.1)) + 0.08 * noise(vec2(p.x * 0.11, p.y * 6.0))) - 1.3 * smoothstep(-0.5, 1.0, s);
  } else if (uMaterial == VELVET) {
    grain = pile(p);
    z += 0.75 * grain + 0.5 * noise(TURN * p * 2.0) + 0.9 * smoothstep(-1.6, 1.4, s);
  } else if (uMaterial == OIL) {
    z += body * 3.4 * swell(p * 1.25 + 20.0) + 1.5 * smoothstep(-1.4, 1.5, s);
  } else {
    grain = crack(p * 0.085);
    z += body * (0.9 * fbm(p * 0.06, 4) - 0.22 * (1.0 - smoothstep(0.0, 0.07, grain))) + 0.3 * smoothstep(-2.0, 1.6, s);
  }
  return Surface(z, s, grain);
}

vec3 film(float x) { return 0.5 + 0.5 * cos(6.2831 * (x + vec3(0.0, 0.33, 0.67))); }

void main() {
  vec2 p = (gl_FragCoord.xy / uScale - SIZE * 0.5) * vec2(1.0, -1.0);
  float d = pad(p);
  float alpha = cover(p, d);
  if (alpha <= 0.0) {
    color = vec4(0.0);
    return;
  }
  /** About two pixels. Any closer, and the finest grain is all the slope sees. */
  const vec2 STEP = vec2(0.7, 0.0);
  Surface here = surface(p, d);
  float across = surface(p + STEP.xy, pad(p + STEP.xy)).height - here.height;
  float down = surface(p + STEP.yx, pad(p + STEP.yx)).height - here.height;
  vec3 normal = normalize(vec3(-across, -down, STEP.x));
  vec3 toLamp = normalize(vec3(uLamp - p, 58.0));
  vec3 halfway = normalize(toLamp + vec3(0.0, 0.0, 1.0));
  float lit = max(dot(normal, toLamp), 0.0);
  float shine = max(dot(normal, halfway), 0.0);
  float graze = 1.0 - normal.z;

  float thin = 1.0 - alpha;
  float s = here.letter;
  /** Shade in the crease around a raised letter. */
  float crease = smoothstep(-2.6, -0.4, s) * (1.0 - smoothstep(-0.4, 0.5, s));
  /** Glints dim around the word, so it stays readable. */
  float glint = 1.0 - 0.72 * (1.0 - smoothstep(0.55, 1.15, length(p / vec2(40.0, 15.0))));
  vec3 c;

  if (uMaterial == RUBBER) {
    float ink = smoothstep(-0.7, 0.8, s);
    /** Rubbed pale on the high spots of the grain. */
    vec3 body = mix(vec3(0.105, 0.118, 0.145), vec3(0.56, 0.60, 0.67) * (0.62 + 0.75 * here.grain), ink);
    c = body * (0.45 + 0.95 * lit) * (1.0 - 0.25 * crease) + vec3(0.55, 0.62, 0.75) * pow(shine, 10.0) * 0.17;
    c = mix(c, vec3(0.24, 0.29, 0.40), thin * 0.5);
  } else if (uMaterial == WAX) {
    float ink = smoothstep(-1.3, 1.3, s);
    float soak = pow(thin, 0.8) * 0.85 + 0.12 * exp(-length(uLamp - p) * 0.022);
    c = mix(vec3(0.36, 0.035, 0.06), vec3(0.93, 0.16, 0.13), clamp(soak + 0.16 * smoothstep(-5.0, 0.0, s), 0.0, 1.0));
    c = mix(c, vec3(1.0, 0.70, 0.55), ink) * (0.55 + 0.62 * lit);
    c += vec3(1.0, 0.88, 0.82) * glint * (1.0 - 0.7 * ink) * (pow(shine, 70.0) * 0.55 + pow(shine, 12.0) * 0.10);
  } else if (uMaterial == STEEL) {
    float ink = smoothstep(-0.45, 0.55, s);
    vec3 along = vec3(1.0, 0.0, 0.0);
    /** The brushing hides the pad's own ends, so the streak has no step where they begin. */
    vec3 brushed = normalize(vec3(normal.x * 0.15, normal.yz));
    float turn = dot(normalize(along - brushed * dot(along, brushed)), halfway);
    float streak = pow(sqrt(max(1.0 - turn * turn, 0.0)), 90.0) * pow(shine, 3.0);
    float brush = noise(vec2(p.x * 0.045, p.y * 3.1)) * 0.6 + noise(vec2(p.x * 0.12 + 9.0, p.y * 6.3)) * 0.4;
    c = vec3(0.235, 0.25, 0.28) * (0.5 + 0.55 * lit) * (0.78 + 0.44 * brush) + vec3(0.86, 0.90, 0.97) * glint * streak * (0.14 + 0.34 * brush);
    /** Fresh metal at the bottom of the cut, in the shade of the wall on the lamp's side. */
    float wall = dot(normal.xy, normalize(uLamp - p));
    vec3 cut = vec3(0.80, 0.84, 0.90) * (0.62 + 0.5 * brush) * clamp(0.95 + 1.1 * wall, 0.3, 1.25);
    c = mix(mix(c, vec3(0.36, 0.40, 0.47), thin * 0.45), cut, ink);
  } else if (uMaterial == VELVET) {
    float ink = smoothstep(-1.0, 1.1, s);
    float fibre = here.grain;
    float sheen = pow(graze, 0.9) * 0.85;
    c = vec3(0.135, 0.055, 0.24) * (0.5 + 0.75 * fibre) * (0.6 + 0.6 * lit) * (1.0 - 0.25 * crease);
    c += vec3(0.62, 0.42, 0.95) * sheen * (0.35 + 0.9 * lit) * (0.45 + fibre) * (1.0 - 0.6 * ink);
    c = mix(c, vec3(0.86, 0.74, 1.0) * (0.55 + 0.8 * fibre) * (0.55 + 0.6 * lit), ink);
  } else if (uMaterial == OIL) {
    float ink = smoothstep(-0.7, 0.9, s);
    vec3 rainbow = film((1.0 - smoothstep(-5.0, 22.0, d)) * 1.56 + 0.69 * swell(p * 1.1 + 9.0) + graze * 0.5);
    rainbow = mix(vec3(dot(rainbow, vec3(0.33))), rainbow, 0.72);
    c = vec3(0.022, 0.026, 0.036) + rainbow * smoothstep(-10.0, 10.0, d) * (0.34 + 0.26 * lit) + rainbow * pow(shine, 6.0) * 0.13;
    vec3 sheet = mix(film(p.x * 0.012 + 0.9 * swell(p * 1.6) + graze * 0.7), vec3(1.0), 0.45);
    c = mix(c, sheet * (0.5 + 0.5 * lit), ink);
    c += glint * (pow(shine, 160.0) * 0.95 + pow(shine, 26.0) * 0.10);
  } else {
    float ink = smoothstep(-1.4, 1.1, s);
    float cracked = 1.0 - smoothstep(0.0, 0.055, here.grain);
    c = mix(vec3(0.022, 0.182, 0.168), vec3(0.19, 0.56, 0.48), clamp(thin * 0.9 + 0.22 * fbm(p * 0.07, 4), 0.0, 1.0));
    c = mix(c, mix(vec3(0.66, 0.88, 0.76), vec3(0.90, 0.96, 0.86), smoothstep(-0.4, 1.2, s)), ink * 0.92) * (0.58 + 0.58 * lit);
    c = mix(c, vec3(0.01, 0.09, 0.085), cracked * 0.55 * (1.0 - thin));
    c += vec3(0.95, 1.0, 0.98) * glint * (pow(shine, 120.0) * 0.85 + pow(shine, 18.0) * 0.09);
  }
  float dither = (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  color = vec4(clamp(c, 0.0, 1.0) * alpha + dither * alpha, alpha);
}`;
