/** Bends the page, a grid in page pixels with y up, into a ring and then a sphere, and places it on screen. */
export const SHEET_VERTEX = `#version 300 es
precision highp float;
in vec2 aUv;
uniform vec2 uPage;
uniform float uBendX;
uniform float uClose;
uniform float uRadius;
uniform vec2 uPoles;
uniform float uSpin;
uniform float uPivot;
uniform float uScale;
uniform float uTilt;
uniform float uShiftY;
uniform float uDepth;
uniform mat4 uCamera;
out vec2 vUv;
out vec3 vNormal;
out vec3 vWorld;

const float TAU = 6.28318530718;
const float HALF_PI = 1.57079632679;
// How far ahead of the middle rows the top and bottom edges close over the ball; wrap.ts EDGE_LEAD.
const float LEAD = 0.7;

vec3 bend(vec2 q) {
  float kx = max(uBendX * TAU / uPage.x, 1e-5);
  float lambda = kx * q.x + uSpin;
  float sag = sin(0.5 * lambda);
  // A ring curled from the flat page, every row keeping its length; written with sin so a page that is barely curled stays exact.
  vec3 ring = vec3(sin(lambda) / kx, q.y, -2.0 * sag * sag / kx);
  float phi = HALF_PI * tanh(uPoles.x * q.y / uRadius) / uPoles.y;
  vec3 ball = uRadius * vec3(cos(phi) * sin(lambda), sin(phi), cos(phi) * cos(lambda) - 1.0);
  float edge = abs(q.y) / (0.5 * uPage.y);
  float close = smoothstep(0.0, 1.0, uClose * (1.0 + LEAD) - LEAD * (1.0 - edge));
  return mix(ring, ball, close);
}

vec3 place(vec3 p) {
  vec3 d = p + vec3(0.0, 0.0, uPivot);
  float c = cos(uTilt);
  float s = sin(uTilt);
  // A positive tilt tips the top away from you.
  d = vec3(d.x, d.y * c + d.z * s, d.z * c - d.y * s);
  return d * uScale + vec3(0.0, uShiftY, uDepth);
}

void main() {
  vec2 q = vec2((aUv.x - 0.5) * uPage.x, (0.5 - aUv.y) * uPage.y);
  vec3 p = place(bend(q));
  vec3 across = place(bend(q + vec2(1.0, 0.0))) - p;
  vec3 down = place(bend(q + vec2(0.0, 1.0))) - p;
  vUv = aUv;
  vNormal = cross(across, down);
  vWorld = p;
  gl_Position = uCamera * vec4(p, 1.0);
}`;

/**
 * The paper page and its words. The light comes in from the upper left once the sheet starts to bend,
 * measured against how the flat page faces it, so the first frames match the page exactly. The underside
 * is a shade darker, with the words showing faintly through, mirrored.
 */
export const SHEET_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
in vec3 vNormal;
in vec3 vWorld;
uniform sampler2D uSheet;
uniform float uDistance;
uniform float uLight;
uniform vec3 uPaper;
uniform vec3 uBack;
uniform vec3 uInk;
uniform float uFade;
uniform vec2 uPage;
uniform float uCorner;
out vec4 outColor;

const vec3 KEY = vec3(-0.42, 0.62, 0.66);

/** Coverage of the frame's rounded corner at this point, in page pixels. */
float cornered(vec2 at) {
  vec2 inset = uCorner - min(at, uPage - at);
  if (uCorner <= 0.0 || inset.x <= 0.0 || inset.y <= 0.0) return 1.0;
  float past = length(inset) - uCorner;
  float soft = max(fwidth(past), 1e-3);
  return clamp(0.5 - past / soft, 0.0, 1.0);
}

void main() {
  vec4 page = texture(uSheet, vUv) * cornered(vUv * uPage);
  if (page.a < 0.002) discard;
  vec3 normal = normalize(vNormal);
  if (!gl_FrontFacing) normal = -normal;
  vec3 view = normalize(vec3(0.0, 0.0, uDistance) - vWorld);
  vec3 key = normalize(KEY);
  float facing = max(dot(normal, view), 0.0);
  float lit = max(dot(normal, key), 0.0) - key.z;
  float shade = 1.0 + uLight * (0.34 * lit - 0.22 * (1.0 - pow(facing, 0.6)));
  // Inside the ball the paper catches light through the opening, so it reads as paper rather than a hole.
  if (!gl_FrontFacing) shade = 1.0 - uLight * (0.2 + 0.12 * (1.0 - facing));
  vec3 color = page.rgb / page.a;
  if (!gl_FrontFacing) {
    float inkAmount = clamp(dot(uPaper - color, vec3(0.333)) / max(dot(uPaper - uInk, vec3(0.333)), 1e-3), 0.0, 1.0);
    color = mix(uBack, uInk, inkAmount * 0.14);
  }
  outColor = vec4(clamp(color * shade, 0.0, 1.0), 1.0) * page.a * uFade;
}`;
