/** Strips per letter: the mesh is cut only along the peel, since the curl bends nothing across it. */
export const SEGMENTS = 64;

/**
 * One instance per letter. Its strip spans the letter's box, laid along the peel direction, and is bent in
 * three dimensions: flat ahead of the hinge, rolled over the curl behind it, then a straight sheet. A freed
 * letter turns about its middle and rises toward a camera `uFocal` above the page. Pass 0 draws what lies on
 * the page, pass 1 the shadow the lifted parts cast onto it, pass 2 the lifted parts themselves.
 */
export const LETTER_VERTEX = `#version 300 es
uniform vec2 uSize;
uniform float uFocal;
uniform int uPass;
uniform vec3 uLight;
layout(location = 0) in vec4 aBox;
layout(location = 1) in vec4 aPeel;
layout(location = 2) in vec4 aTurn;
layout(location = 3) in vec4 aDrift;
layout(location = 4) in vec4 aLook;
out vec2 vHome;
out float vBehind;
out float vDepth;
out vec3 vNormal;
out vec3 vView;
out float vCrest;
flat out vec4 vBox;
flat out vec4 vLook;
flat out float vFade;

const int SEGMENTS = ${SEGMENTS};

vec3 bend(vec2 home, vec2 along, float hinge, float curl, float angle, out vec3 normal, out float crest) {
  float u = dot(home, along);
  float behind = hinge - u;
  crest = 0.0;
  if (behind <= 0.0) {
    normal = vec3(0.0, 0.0, 1.0);
    return vec3(home, 0.0);
  }
  float arc = curl * angle;
  float turned = min(behind, arc) / curl;
  float straight = max(behind - arc, 0.0);
  float facing = behind < arc ? turned : angle;
  crest = behind < arc ? sin(turned) : 0.0;
  normal = vec3(along * sin(facing), cos(facing));
  float reach = hinge - curl * sin(turned) - straight * cos(angle);
  return vec3(home + along * (reach - u), curl * (1.0 - cos(turned)) + straight * sin(angle));
}

vec3 turn(vec3 v, vec2 along, float spin) {
  float u = dot(v.xy, along);
  float c = cos(spin);
  float s = sin(spin);
  return vec3(v.xy + along * (u * c + v.z * s - u), -u * s + v.z * c);
}

void main() {
  vec2 along = aPeel.xy;
  vec2 across = vec2(-along.y, along.x);
  vec4 box = aBox;
  vec2 low = vec2(1e9);
  vec2 high = vec2(-1e9);
  for (int i = 0; i < 4; i++) {
    vec2 q = box.xy + box.zw * vec2(float(i % 2), float(i / 2));
    vec2 projected = vec2(dot(q, along), dot(q, across));
    low = min(low, projected);
    high = max(high, projected);
  }
  low += aDrift.z;
  high -= aDrift.z;
  int segment = gl_VertexID / 6;
  int corner = gl_VertexID % 6;
  float t = (float(segment) + (corner == 1 || corner == 4 || corner == 5 ? 1.0 : 0.0)) / float(SEGMENTS);
  float side = corner == 2 || corner == 3 || corner == 5 ? 1.0 : 0.0;
  vec2 home = along * mix(low.x, high.x, t) + across * mix(low.y, high.y, side);

  float hinge = aPeel.z;
  float curl = aPeel.w;
  float angle = aTurn.x;
  float spin = aTurn.y;
  vec3 normal;
  vec3 point = bend(home, along, hinge, curl, angle, normal, vCrest);
  if (spin != 0.0) {
    vec3 ignored;
    float unused;
    vec3 middle = bend(box.xy + box.zw * 0.5, along, hinge, curl, angle, ignored, unused);
    point = middle + turn(point - middle, along, spin);
    normal = turn(normal, along, spin);
  }
  point += vec3(aDrift.xy, aTurn.z);

  vHome = home;
  vBehind = hinge - dot(home, along);
  vDepth = point.z;
  vNormal = normal;
  vBox = box;
  vLook = aLook;
  vFade = aTurn.w;

  vec2 center = uSize * 0.5;
  vView = vec3(center, uFocal) - point;
  if (uPass == 1) point = vec3(point.xy - uLight.xy / uLight.z * point.z, 0.0);
  float w = (uFocal - point.z) / uFocal;
  vec2 shown = center + (point.xy - center) / w;
  gl_Position = vec4((shown.x / uSize.x * 2.0 - 1.0) * w, (1.0 - shown.y / uSize.y * 2.0) * w, 0.0, w);
}`;

export const LETTER_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uAtlas0;
uniform sampler2D uAtlas1;
uniform sampler2D uAtlas2;
uniform sampler2D uAtlas3;
uniform vec4 uLevels;
uniform vec2 uAtlasSize;
uniform float uFont;
uniform float uDpr;
uniform float uFrame;
uniform int uPass;
uniform vec3 uInk;
uniform vec3 uLight;
in vec2 vHome;
in float vBehind;
in float vDepth;
in vec3 vNormal;
in vec3 vView;
in float vCrest;
flat in vec4 vBox;
flat in vec4 vLook;
flat in float vFade;
out vec4 outColor;

const float UNDERSIDE = 0.64;
const vec3 WARM = vec3(1.0, 0.56, 0.16);
const vec3 COOL = vec3(0.26, 0.52, 1.0);
const float SHADOW = 0.62;

uint mixBits(uvec2 q) {
  q = q * uvec2(1597334673u, 3812015801u);
  uint n = (q.x ^ q.y) * 1597334673u;
  return n ^ (n >> 16u);
}

float random(vec2 p) {
  return float(mixBits(uvec2(ivec2(floor(p)) + 32768))) / 4294967295.0;
}

vec2 hash(vec2 p) {
  uint n = mixBits(uvec2(ivec2(p) + 32768));
  float angle = float(n) / 4294967295.0 * 6.2831853;
  return vec2(cos(angle), sin(angle));
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(hash(i), f);
  float b = dot(hash(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
  float c = dot(hash(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
  float d = dot(hash(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float grain() {
  vec2 shift = vec2(37.0, 91.0) * uFrame;
  float clump = noise(gl_FragCoord.xy / uDpr * 0.85 + shift);
  float speck = random(gl_FragCoord.xy + shift * 3.0) - 0.5;
  return clamp(0.5 + clump * 0.95 + speck * 0.4, 0.0, 1.0);
}

float ink(vec2 home, float blur) {
  vec2 uv = (home + vLook.xy) / uAtlasSize;
  if (blur <= 0.0) return texture(uAtlas0, uv).r;
  if (blur <= uLevels.y) return mix(texture(uAtlas0, uv).r, texture(uAtlas1, uv).r, blur / uLevels.y);
  if (blur <= uLevels.z) return mix(texture(uAtlas1, uv).r, texture(uAtlas2, uv).r, (blur - uLevels.y) / (uLevels.z - uLevels.y));
  float far = texture(uAtlas3, uv).r;
  if (blur <= uLevels.w) return mix(texture(uAtlas2, uv).r, far, (blur - uLevels.z) / (uLevels.w - uLevels.z));
  return far;
}

void main() {
  vec2 inside = min(vHome - vBox.xy, vBox.xy + vBox.zw - vHome);
  float rim = smoothstep(0.0, uFont * 0.3, min(inside.x, inside.y));
  if (rim <= 0.0) discard;
  bool lifted = vBehind > 0.0;
  if ((uPass == 0) == lifted) discard;

  float back = vLook.z;
  float settling = 1.0 - back * back * (3.0 - 2.0 * back);
  float gone = max(1.0 - vFade, settling);
  float haze = vLook.w + settling * uFont * 0.26;

  if (uPass == 1) {
    float soft = min(haze + vDepth * 0.35, uLevels.w);
    float reach = 1.0 - smoothstep(0.0, uFont * 3.5, vDepth);
    outColor = vec4(0.0, 0.0, 0.0, ink(vHome, soft) * SHADOW * reach * vFade * rim);
    return;
  }

  float blur = min(haze + min(vDepth * 0.045, uFont * 0.14), uLevels.w);
  float cover = ink(vHome, blur);
  float textured = smoothstep(0.0, 0.08, gone);
  float g = textured > 0.0 ? grain() : 0.5;
  float keep = mix(1.0, smoothstep(gone - 0.3, gone + 0.06, g), textured);
  float alpha = cover * keep * vFade * rim;
  vec3 fringe = vec3(0.0);
  float fringeAlpha = 0.0;
  if (settling > 0.0) {
    vec2 spread = vec2(0.8, -0.6) * uFont * (0.03 + 0.07 * settling);
    float warm = max(ink(vHome + spread, blur) - cover, 0.0);
    float cool = max(ink(vHome - spread, blur) - cover, 0.0);
    float strength = keep * rim * smoothstep(0.0, 0.35, settling) * 1.6;
    fringe = (WARM * warm + COOL * cool) * strength;
    fringeAlpha = max(warm, cool) * strength;
  }

  vec3 color = uInk;
  if (lifted) {
    vec3 normal = normalize(vNormal);
    vec3 view = normalize(vView);
    bool front = dot(normal, view) >= 0.0;
    vec3 face = front ? normal : -normal;
    float light = 0.42 + 0.58 * max(dot(face, uLight), 0.0) / uLight.z;
    float glint = pow(max(dot(reflect(-uLight, face), view), 0.0), 18.0) * 0.8;
    float crest = vCrest * vCrest * vCrest;
    color = (front ? uInk : uInk * UNDERSIDE) * light + glint + crest * 0.55;
  }
  color *= 1.0 + (g - 0.5) * 0.45 * textured;
  float dither = (random(gl_FragCoord.xy) - 0.5) / 255.0 * step(0.004, alpha);
  alpha = clamp(alpha + dither, 0.0, 1.0);
  outColor = vec4(min(color, vec3(1.0)) * alpha + fringe, min(alpha + fringeAlpha, 1.0));
}`;
