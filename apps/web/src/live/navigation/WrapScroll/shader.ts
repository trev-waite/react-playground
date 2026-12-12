import { HEMS } from "./fold";

/** Wraps the page, a grid in page pixels with y up, onto a ball from its middle out, and places it on screen; wrap.ts `sheetPoint`. */
export const SHEET_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aUv;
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
out vec2 vFlat;
out vec3 vNormal;
out vec3 vWorld;

const float HALF_PI = 1.57079632679;
// wrap.ts SOFT and CURL_DOWN.
const float SOFT = 0.5;
const float CURL_DOWN = 0.4;

float latitude(float y) {
  return HALF_PI * tanh(uPoles.x * y / uRadius) / uPoles.y;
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
  vec2 free = vec2((q.x - held.x) * cosPhi, mix(q.y - held.y, uRadius * (latitude(q.y) - phi), uGather));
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
  vec3 p;
  // Paper already on the sphere needs no curl calculation. Its normal is radial even at the poles.
  vec2 hold = vec2(uHold.x, q.y > 0.0 ? uHold.y : uHold.z);
  if (all(lessThanEqual(abs(q), hold - SOFT * uRadius + 0.001))) {
    float phi = latitude(q.y);
    float lambda = q.x / uRadius + uSpin;
    vec3 radial = vec3(cos(phi) * sin(lambda), sin(phi), cos(phi) * cos(lambda));
    p = place(uRadius * (radial - vec3(0.0, 0.0, 1.0)));
    vNormal = normalize(p - place(vec3(0.0, 0.0, -uRadius)));
  } else {
    p = place(bend(q));
    vec3 across = place(bend(q + vec2(1.0, 0.0))) - p;
    vec3 down = place(bend(q + vec2(0.0, 1.0))) - p;
    vec3 normal = cross(across, down);
    vNormal = normal / max(length(normal), 1e-7);
  }
  vUv = aUv;
  vFlat = q;
  vWorld = p;
  gl_Position = uCamera * vec4(p, 1.0);
}`;

/**
 * The paper page and its words. The light comes in from the upper left once the sheet starts to bend,
 * measured against how the flat page faces it, so the first frames match the page exactly. The underside
 * is `uBackTone`, with the words showing faintly through, mirrored. Inside the ball (`uInside`) it is shaded
 * as the hollow it is; folded paper's underside is outside, lit like its face. The envelope's flap and the
 * box's tucks shade the layers beneath them.
 */
export const SHEET_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vFlat;
in vec3 vNormal;
in vec3 vWorld;
uniform sampler2D uSheet;
uniform float uDistance;
uniform float uLight;
uniform vec3 uPaper;
uniform vec3 uBackTone;
uniform float uInside;
uniform float uShowThrough;
uniform vec3 uInk;
uniform vec2 uPage;
uniform float uCorner;
uniform float uTurned;
uniform vec4 uContact;
uniform vec3 uContact2;
uniform vec2 uTucks;
uniform vec4 uLayout;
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

float contact() {
  if (uContact.x == 0.0 && max(uTucks.x, uTucks.y) == 0.0) return 0.0;
  vec2 q = uTurned > 0.5 ? vec2(-vFlat.y, vFlat.x) : vFlat;
  if (uContact.x > 0.0 && q.y < uLayout.w) {
    float up = q.y < uContact2.x ? uContact.y - q.y : q.y;
    float below = max(uContact.z - up, (abs(q.x) * uContact2.z + uContact.w - up) * 0.70710678);
    return uContact.x * (1.0 - smoothstep(-0.45, 1.0, below / uContact2.y));
  }

  // The box's end flaps meet along a diagonal. Their reach across the side changes as each tucks down.
  float reach = q.y > 0.0 ? uTucks.x : uTucks.y;
  if (reach <= 0.0) return 0.0;
  vec2 past = abs(q) - 0.5 * uLayout.xy;
  if (past.x <= 0.0 || (past.y > 0.0 && past.y < uLayout.z)) return 0.0;
  float distance = max(-past.y, past.y - uLayout.z);
  float below = distance - reach * min(past.x, uLayout.w);
  float width = uLayout.w * (0.06 + 0.32 * (1.0 - reach));
  return 0.18 * reach * (1.0 - smoothstep(-0.4, 1.0, below / width));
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
  if (!gl_FrontFacing) shade = mix(shade, 1.0 - uLight * (0.38 + 0.16 * (1.0 - facing)), uInside);
  vec3 color = page.rgb / page.a;
  if (!gl_FrontFacing) {
    float inkAmount = clamp(dot(uPaper - color, vec3(0.333)) / max(dot(uPaper - uInk, vec3(0.333)), 1e-3), 0.0, 1.0);
    color = mix(uBackTone, uInk, inkAmount * uShowThrough);
  }
  shade *= 1.0 - contact();
  outColor = vec4(clamp(color * shade, 0.0, 1.0), 1.0) * page.a;
}`;


/** Placing the folded shape in the scene, from its layout's own frame; fold.ts `placeFolded`. */
const PLACE = `
uniform float uTurned;
uniform vec3 uCenter;
uniform float uRoll;
uniform float uYaw;
uniform float uTilt;
uniform float uScale;
uniform float uShiftY;
uniform float uDepth;
uniform mat4 uCamera;

vec3 outOfLayout(vec3 p) {
  return uTurned > 0.5 ? vec3(p.y, -p.x, p.z) : p;
}

vec3 place(vec3 p) {
  vec3 d = p - uCenter;
  float rc = cos(uRoll);
  float rs = sin(uRoll);
  d.xy = vec2(d.x * rc - d.y * rs, d.x * rs + d.y * rc);
  float yc = cos(uYaw);
  float ys = sin(uYaw);
  d = vec3(d.x * yc + d.z * ys, d.y, d.z * yc - d.x * ys);
  float tc = cos(uTilt);
  float ts = sin(uTilt);
  d = vec3(d.x, d.y * tc + d.z * ts, d.z * tc - d.y * ts);
  return d * uScale + vec3(0.0, uShiftY, uDepth);
}
`;

/** Shared by the folded shapes: a crease, and placing the folded paper; fold.ts `fold`. */
const FOLD_COMMON = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aUv;
layout(location = 1) in vec2 aKey;
uniform vec2 uPage;
uniform vec4 uLayout;
uniform vec4 uLayout2;
uniform vec4 uFolds;
uniform vec4 uFolds2;
out vec2 vUv;
out vec2 vFlat;
out vec3 vNormal;
out vec3 vWorld;
${PLACE}
const float R2 = 0.70710678;
const float HALF_PI = 1.57079632679;

vec3 fold(vec3 p, vec2 o, vec2 n, float turn, float radius, float toward) {
  float angle = abs(turn);
  float side = turn < 0.0 ? -toward : toward;
  vec2 t = vec2(-n.y, n.x);
  vec2 rel = p.xy - o;
  float d = dot(rel, n);
  float along = dot(rel, t);
  float h = side * p.z;
  // Paper standing well off the sheet, from a fold already made, can't roll round the cylinder; it turns with the crease as a whole.
  float rolled = clamp(d / radius, 0.0, angle);
  float a = mix(rolled, angle, smoothstep(radius, 2.5 * radius, abs(h)));
  float beyond = max(d - radius * angle, 0.0);
  float across = (radius - h) * sin(a) + beyond * cos(angle) + min(d, 0.0);
  float up = radius - (radius - h) * cos(a) + beyond * sin(angle);
  return vec3(o + t * along + n * across, side * up);
}

vec2 intoLayout(vec2 q) {
  return uTurned > 0.5 ? vec2(-q.y, q.x) : q;
}
`;

/**
 * Each shape's bend takes the point it folds and the middle of its mesh piece, which decides the panel it folds
 * with: a vertex on a crease belongs to both sides, and the neighbours sampled for the normal turn with it too.
 */
const FOLD_MAIN = `
void main() {
  vec2 q = vec2((aUv.x - 0.5) * uPage.x, (0.5 - aUv.y) * uPage.y);
  vec2 key = vec2((aKey.x - 0.5) * uPage.x, (0.5 - aKey.y) * uPage.y);
  vec3 p = place(bend(q, key));
  vec3 across = place(bend(q + vec2(1.0, 0.0), key)) - p;
  vec3 down = place(bend(q + vec2(0.0, 1.0), key)) - p;
  vUv = aUv;
  vFlat = q;
  vNormal = cross(across, down);
  vWorld = p;
  gl_Position = uCamera * vec4(p, 1.0);
}`;

/** Gift wrap round a box behind the page; fold.ts `boxPoint`. uLayout: width, height, depth, end. uLayout2: edge, tuck. */
export const BOX_VERTEX = `${FOLD_COMMON}
// fold.ts LAP_RISE, MEND, SEAM and MEND_START.
const float LAP_RISE = 6.0;
const float MEND = 0.6;
const float SEAM = 0.01;
const float MEND_START = 0.002;

vec3 wrapTop(vec3 p, vec4 half_) {
  return fold(p, vec2(0.0, 0.5 * uLayout.y), vec2(0.0, 1.0), half_.x, uLayout2.x, -1.0);
}

vec3 sideIn(vec3 p) {
  return fold(p, vec2(0.5 * uLayout.x, 0.0), vec2(1.0, 0.0), uFolds2.x, uLayout2.y, -1.0);
}

vec3 tuckDown(vec3 p, vec4 half_) {
  return fold(p, vec2(0.5 * uLayout.x, 0.0), vec2(1.0, 0.0), half_.z, half_.w, 1.0);
}

vec3 triangle(float x, float at, bool front, vec4 half_) {
  float hx = 0.5 * uLayout.x;
  float hy = 0.5 * uLayout.y;
  vec3 p = vec3(x, at, 0.0);
  p = front ? fold(p, vec2(hx, hy), vec2(R2, -R2), uFolds2.y, uLayout2.y, -1.0) : fold(p, vec2(hx, hy + uLayout.z), vec2(R2), uFolds2.y, uLayout2.y, -1.0);
  return wrapTop(tuckDown(p, half_), half_);
}

vec3 backSheet(float x, float at, bool flap, vec4 half_, float lap) {
  float hy = 0.5 * uLayout.y;
  float rise = uLayout2.x * HALF_PI;
  vec3 p = vec3(x, at, uLayout2.y * lap * (half_.y / HALF_PI) * smoothstep(rise, rise + LAP_RISE * uLayout2.y, at - hy - uLayout.z));
  if (flap) p = sideIn(p);
  return wrapTop(fold(p, vec2(0.0, hy + uLayout.z), vec2(0.0, 1.0), half_.y, uLayout2.x, -1.0), half_);
}

/** fold.ts halfPoint. half_: the half's wrap, back, tuck and tuck radius; lap: 1 where its back sheet laps over. */
vec3 halfPoint(vec2 q, vec2 k, vec4 half_, float lap) {
  float hx = 0.5 * uLayout.x;
  float hy = 0.5 * uLayout.y;
  float depth = uLayout.z;
  float u = k.x - hx;
  float v = k.y - hy;
  if (v > depth) return backSheet(q.x, q.y, u > 0.0, half_, lap);
  if (u <= 0.0) return wrapTop(vec3(q, 0.0), half_);
  bool front = u > v;
  vec3 p = front || u > depth - v ? triangle(q.x, q.y, front, half_) : wrapTop(tuckDown(vec3(q, 0.0), half_), half_);
  float moving = smoothstep(0.0, MEND_START, uFolds2.x);
  float along = q.y - hy;
  float frontGive = moving * (1.0 - smoothstep(0.0, MEND * uLayout.w, along));
  float backGive = moving * (1.0 - smoothstep(0.0, MEND * uLayout.w, depth - along));
  if (frontGive > 0.0) p += (sideIn(vec3(q.x, hy - SEAM, 0.0)) - triangle(q.x, hy + SEAM, true, half_)) * frontGive;
  if (backGive > 0.0) p += (backSheet(q.x, hy + depth + SEAM, true, half_, lap) - triangle(q.x, hy + depth - SEAM, false, half_)) * backGive;
  return p;
}

vec3 bend(vec2 at, vec2 key) {
  vec2 q = intoLayout(at);
  vec2 k = intoLayout(key);
  float hx = 0.5 * uLayout.x;
  float hy = 0.5 * uLayout.y;
  float tuck = uLayout2.y;
  float mirror = k.x < 0.0 ? -1.0 : 1.0;
  q.x *= mirror;
  k.x *= mirror;
  vec3 p;
  if (k.y > hy) {
    p = halfPoint(q, k, vec4(uFolds.x, uFolds.y, uFolds2.z, 4.0 * tuck), 0.0);
  } else if (k.y < -hy) {
    p = halfPoint(vec2(q.x, -q.y), vec2(k.x, -k.y), vec4(uFolds.z, uFolds.w, uFolds2.w, 7.0 * tuck), 1.0);
    p.y = -p.y;
  } else {
    p = k.x > hx ? sideIn(vec3(q, 0.0)) : vec3(q, 0.0);
  }
  p.x *= mirror;
  return outOfLayout(p);
}
${FOLD_MAIN}`;

/** A letter folded into its own envelope; fold.ts `envelopePoint`. uLayout: across, long, pocket, flap. uLayout2: corner, crease. uHems: where each hem folds, past the page's edge for those it hasn't, and uFolds2 their angles. */
export const ENVELOPE_VERTEX = `${FOLD_COMMON}
uniform vec4 uHems;
vec3 bend(vec2 at, vec2 key) {
  vec2 q = intoLayout(at);
  vec2 k = intoLayout(key);
  float mirror = k.x < 0.0 ? -1.0 : 1.0;
  float crease = uLayout2.y;
  vec3 p = vec3(mirror * q.x, q.y, 0.0);
  if (k.y < uLayout.z) {
    for (int hem = ${HEMS - 1}; hem >= 0; hem--) if (k.y < uHems[hem]) p = fold(p, vec2(0.0, uHems[hem]), vec2(0.0, -1.0), uFolds2[hem], crease * float(${HEMS} - hem) / ${HEMS + 1}.0, 1.0);
    p = fold(p, vec2(0.0, uLayout.z), vec2(0.0, -1.0), uFolds.x, crease, 1.0);
  } else if (k.y > uLayout.w) {
    vec2 o = vec2(0.5 * uLayout.x, 0.5 * uLayout.y - uLayout2.x);
    if (dot(vec2(mirror * k.x, k.y) - o, vec2(R2)) > 0.0) p = fold(p, o, vec2(R2), mirror < 0.0 ? uFolds.y : uFolds.z, crease, 1.0);
    p = fold(p, vec2(0.0, uLayout.w), vec2(0.0, 1.0), uFolds.w, 3.0 * crease, 1.0);
  }
  p.x *= mirror;
  return outOfLayout(p);
}
${FOLD_MAIN}`;

/**
 * The box the paper wraps, a little inside it, so the gaps the paper hasn't closed yet show cardboard rather
 * than nothing. A unit cube's corners, each with its face's outward normal. uBox: half width, half height, depth,
 * and how far behind the paper's front it starts.
 */
export const CORE_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aCorner;
layout(location = 1) in vec3 aFace;
uniform vec4 uBox;
${PLACE}
out vec3 vNormal;
out vec3 vWorld;

void main() {
  vec3 p = outOfLayout(vec3(aCorner.xy * uBox.xy, 0.5 * uBox.z * (aCorner.z - 1.0) - uBox.w));
  vec3 at = place(p);
  vNormal = place(p + outOfLayout(aFace)) - at;
  vWorld = at;
  gl_Position = uCamera * vec4(at, 1.0);
}`;

/** Plain cardboard, lit as the paper is. */
export const CORE_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vWorld;
uniform float uDistance;
uniform float uLight;
uniform vec3 uColor;
out vec4 outColor;

const vec3 KEY = vec3(-0.42, 0.62, 0.66);

void main() {
  vec3 normal = normalize(vNormal);
  vec3 view = normalize(vec3(0.0, 0.0, uDistance) - vWorld);
  vec3 key = normalize(KEY);
  float facing = max(dot(normal, view), 0.0);
  float lit = max(dot(normal, key), 0.0) - key.z;
  float shade = 1.0 + uLight * (0.34 * lit - 0.22 * (1.0 - pow(facing, 0.6)));
  outColor = vec4(clamp(uColor * shade, 0.0, 1.0), 1.0);
}`;
