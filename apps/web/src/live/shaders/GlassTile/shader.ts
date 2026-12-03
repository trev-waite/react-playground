const HEADER = `#version 300 es
precision highp float;

uniform vec2 uSize;
uniform float uDpr;
uniform vec3 uGround;

out vec4 outColor;

const float SPACING = 17.0;
`;

const FIELD = `
vec3 tint(vec2 p) {
  float side = smoothstep(0.2, 0.8, p.x / max(uSize.x, 1.0) * 0.7 + p.y / max(uSize.y, 1.0) * 0.3);
  return mix(vec3(0.55, 0.86, 1.0), vec3(0.74, 0.64, 1.0), side);
}

float dots(vec2 p, float grow) {
  vec2 cell = vec2(SPACING, SPACING * 0.8660254);
  vec2 a = mod(p, cell * vec2(1.0, 2.0)) - cell * vec2(0.5, 1.0);
  vec2 b = mod(p - cell * vec2(0.5, 1.0), cell * vec2(1.0, 2.0)) - cell * vec2(0.5, 1.0);
  vec2 near = dot(a, a) < dot(b, b) ? a : b;
  float strength = glow(p - near);
  float radius = mix(0.7, SPACING * 0.3, pow(strength, 1.6)) * grow;
  return clamp((radius - length(near)) * uDpr + 0.5, 0.0, 1.0) * (0.35 + 0.65 * strength);
}

vec3 ground(vec2 p, vec3 lit) {
  vec3 wash = uGround + tint(p) * glow(p) * 0.06;
  return mix(wash, mix(vec3(1.0), tint(p), 0.5), lit * 0.85);
}
`;

/** Paints the dot field once per size: colour in rgb, and the glow that sizes the dots in alpha for the glass to read back. */
export const BACKDROP_FRAGMENT = `${HEADER}
float glow(vec2 p) {
  vec2 unit = p / max(uSize.y, 1.0);
  vec2 aspect = vec2(uSize.x / max(uSize.y, 1.0), 1.0);
  vec2 toA = unit - aspect * vec2(0.28, 0.32);
  vec2 toB = unit - aspect * vec2(0.78, 0.74);
  float swell = 0.5 + 0.5 * sin(unit.x * 5.0 + unit.y * 3.0);
  return clamp(exp(-dot(toA, toA) * 4.5) * 0.95 + exp(-dot(toB, toB) * 3.5) * 0.85 + swell * 0.05, 0.0, 1.0);
}
${FIELD}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y * uDpr - gl_FragCoord.y) / uDpr;
  outColor = vec4(ground(p, vec3(dots(p, 1.0))), glow(p));
}
`;

export const GLASS_FRAGMENT = `${HEADER}
uniform sampler2D uBackdrop;
uniform vec2 uCenter;
uniform float uAngle;
uniform float uHalf;
uniform float uCorner;
uniform vec2 uLean;
uniform vec2 uBlur;
uniform float uSpinBlur;
uniform int uSamples;
uniform vec3 uShade;

const vec3 LIGHT = normalize(vec3(-0.5, -0.7, 0.62));

float glow(vec2 p) {
  return texture(uBackdrop, vec2(p.x, uSize.y - p.y) / uSize).a;
}
${FIELD}
float box(vec2 q) {
  vec2 d = abs(q) - vec2(uHalf - uCorner);
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - uCorner;
}

vec3 boxWithSlope(vec2 q) {
  vec2 d = abs(q) - vec2(uHalf - uCorner);
  vec2 side = vec2(q.x < 0.0 ? -1.0 : 1.0, q.y < 0.0 ? -1.0 : 1.0);
  vec2 outer = max(d, 0.0);
  float reach = length(outer);
  vec2 slope = reach > 0.0 ? outer / reach : (d.x > d.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
  return vec3(reach + min(max(d.x, d.y), 0.0) - uCorner, slope * side);
}

vec3 shade(vec2 p, vec2 center, float angle, vec3 bare) {
  float c = cos(angle);
  float s = sin(angle);
  mat2 toLocal = mat2(c, -s, s, c);
  mat2 toWorld = mat2(c, s, -s, c);
  vec2 q = toLocal * (p - center);
  vec3 edge = boxWithSlope(q);
  float d = edge.x;
  float bevel = uHalf * 0.34;
  float thickness = uHalf * 0.22;
  float px = 1.0 / uDpr;

  vec2 lift = vec2(0.32, 0.5) * thickness;
  float shadowShape = box(toLocal * (p - center - lift));
  float shadow = 1.0 - smoothstep(-bevel * 0.5, bevel * 0.7, shadowShape);
  float caustic = exp(-pow((shadowShape + bevel * 0.42) / (bevel * 0.2), 2.0)) * (1.0 - smoothstep(-bevel * 0.1, bevel * 0.2, shadowShape));

  vec3 outside = bare;
  outside = mix(outside, uShade, shadow * 0.55);
  outside += vec3(0.75, 0.85, 1.0) * caustic * 0.28;

  if (d > px) return outside;

  vec2 grad = edge.yz;
  float t = clamp(-d / bevel, 0.0, 1.0);
  float slope = (1.0 - t) / max(sqrt(1.0 - (1.0 - t) * (1.0 - t)), 0.22) * (thickness / bevel);
  vec2 tiltLocal = grad * slope;
  vec3 normal = normalize(vec3(toWorld * tiltLocal + uLean * 1.6, 1.0));

  vec2 dome = (p - center) * (1.0 - 1.0 / 1.2);
  vec2 bend = normal.xy * thickness * 1.1 + dome;
  vec2 lean = uLean * thickness * 2.2;
  vec3 seen = vec3(dots(p - bend - lean, 1.0));
  if (uSamples == 1) seen = vec3(dots(p - bend * 0.99 - lean, 1.0), seen.g, dots(p - bend * 1.012 - lean, 1.0));
  vec3 inside = ground(p, seen);
  inside = mix(inside, vec3(1.0), 0.035);

  vec3 viewRay = reflect(vec3(0.0, 0.0, -1.0), normal);
  float fresnel = pow(1.0 - normal.z, 2.2);
  float glint = pow(max(dot(viewRay, LIGHT), 0.0), 48.0);
  float sheen = smoothstep(0.0, 1.0, dot(normalize(vec3(uLean, 1.0)).xy, vec2(-0.6, -0.8)) * 3.0 + 0.5);
  inside += vec3(1.0) * (fresnel * 0.4 + glint * 0.75);
  inside += vec3(0.85, 0.92, 1.0) * sheen * 0.05 * (1.0 - fresnel);
  float rim = exp(-pow((d + px * 0.8) / (px * 1.4), 2.0));
  float facing = dot(toWorld * normalize(grad + 1e-5), -normalize(LIGHT.xy));
  inside = mix(inside, vec3(1.0), rim * (0.62 + 0.3 * max(facing, 0.0)));
  inside *= 1.0 - 0.18 * fresnel * max(-facing, 0.0);

  float cover = clamp(0.5 - d / px, 0.0, 1.0);
  return mix(outside, inside, cover);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y * uDpr - gl_FragCoord.y) / uDpr;
  float sweep = length(uBlur) + abs(uSpinBlur) * uHalf * 1.5;
  vec3 bare = texelFetch(uBackdrop, ivec2(gl_FragCoord.xy), 0).rgb;
  if (length(p - uCenter) > uHalf * 1.95 + sweep) {
    outColor = vec4(bare, 1.0);
    return;
  }
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    if (i >= uSamples) break;
    float t = uSamples > 1 ? float(i) / float(uSamples - 1) - 0.5 : 0.0;
    sum += shade(p, uCenter - uBlur * t, uAngle - uSpinBlur * t, bare);
  }
  outColor = vec4(sum / float(max(uSamples, 1)), 1.0);
}
`;
