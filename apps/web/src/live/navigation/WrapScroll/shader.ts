/** Wraps the page, a grid in page pixels with y up, onto a ball from its middle out, and places it on screen; wrap.ts `sheetPoint`. */
export const SHEET_VERTEX = `#version 300 es
precision highp float;
in vec2 aUv;
uniform vec2 uPage;
uniform vec3 uHold;
uniform float uGather;
uniform float uCurl;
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

const float HALF_PI = 1.57079632679;
// wrap.ts SOFT and CURL_DOWN.
const float SOFT = 0.5;
const float CURL_DOWN = 0.4;

float latitude(float y) {
  return HALF_PI * tanh(uPoles.x * y / uRadius) / uPoles.y;
}

float gathered(float y) {
  return mix(y, uRadius * latitude(y), uGather);
}

float within(float value, float limit, float soft) {
  float k = min(soft, limit);
  float size = abs(value);
  float h = k > 0.0 ? clamp(0.5 + 0.5 * (limit - size) / k, 0.0, 1.0) : step(size, limit);
  return sign(value) * (limit + (size - limit) * h - k * h * (1.0 - h));
}

vec3 bend(vec2 q) {
  vec2 held = vec2(within(q.x, uHold.x, SOFT * uRadius), within(q.y, q.y > 0.0 ? uHold.y : uHold.z, SOFT * uRadius));
  float lambda = held.x / uRadius;
  float phi = latitude(held.y);
  float cosPhi = cos(phi);
  float sinPhi = sin(phi);
  float cosLambda = cos(lambda);
  float sinLambda = sin(lambda);
  vec3 out_ = vec3(cosPhi * sinLambda, sinPhi, cosPhi * cosLambda);
  vec3 p = uRadius * (out_ - vec3(0.0, 0.0, 1.0));
  // Paper leaving near a pole is pressed down round it, so the gather there closes rather than leaving a hole.
  float pressed = (phi / HALF_PI) * (phi / HALF_PI);
  float curlAcross = mix(uCurl, 1.0, pressed);
  float curlDown = mix(uCurl * CURL_DOWN, 1.0, pressed);
  // One over the way to the axis for paper curled by curlDown; wrap.ts shortnessAt.
  float s = abs(sinPhi);
  float c = max(cosPhi, 1e-4);
  float b = (2.0 - curlDown) * c * c / max(sqrt(s * s + curlDown * (2.0 - curlDown) * c * c) + s, 1e-12) + s;
  float x = min(curlDown * c * b, 1.0);
  float shortness = (x < 1e-4 ? 1.0 : x / asin(x)) / (uRadius * c * b);
  // A row's way round the ball narrows toward the poles, so the flap's run across does too.
  vec2 free = vec2((q.x - held.x) * cosPhi, gathered(q.y) - gathered(held.y));
  // A flap headed for a pole bunches up short of the axis rather than passing through its neighbours; wrap.ts bunched.
  float over = free.y * shortness;
  over *= over;
  over *= over;
  free.y /= sqrt(sqrt(sqrt(1.0 + over * over)));
  float run = length(free);
  if (run > 1e-6) {
    float curl = (curlAcross * free.x * free.x + curlDown * free.y * free.y) / (run * run);
    vec3 east = vec3(cosLambda, 0.0, -sinLambda);
    vec3 north = vec3(-sinPhi * sinLambda, cosPhi, -sinPhi * cosLambda);
    vec3 along = (east * free.x + north * free.y) / run;
    float turn = curl * run / uRadius;
    float fall = sin(0.5 * turn);
    p += curl > 1e-6 ? uRadius / curl * (along * sin(turn) - out_ * 2.0 * fall * fall) : along * run;
  }
  // The page's two halves meet in the middle and press together there, as paper does, rather than pass through each other.
  p.x = sign(q.x) * max(sign(q.x) * p.x, 0.0);
  float spinCos = cos(uSpin);
  float spinSin = sin(uSpin);
  p.z += uRadius;
  return vec3(p.x * spinCos + p.z * spinSin, p.y, p.z * spinCos - p.x * spinSin) - vec3(0.0, 0.0, uRadius);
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
