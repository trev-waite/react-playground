import { OUTLINE, SUN } from "./view";
import { RAYS } from "./air";
import { TABLE_LIGHT } from "./light";
import { FRAME, SPACE } from "./space";
import { LEANING } from "./water";

/** How many corners a shape that holds a circle has: enough to waste little round it, and few enough to draw as fast as a square. */
export const CORNERS = 12;

const SHOWN = /* wgsl */ `
fn corner(vertex: u32) -> vec2f {
  let turn = f32((i32(vertex) + 1) / 2 * ((i32(vertex) & 1) * 2 - 1)) * ${((2 * Math.PI) / CORNERS).toFixed(6)};
  return vec2f(cos(turn), sin(turn)) * ${(1 / Math.cos(Math.PI / CORNERS)).toFixed(6)};
}

/** A place on the picture, from the middle of the ball, in its radiuses. */
fn placed(q: vec2f) -> vec4f {
  let at = (frame.ball.xy + vec2f(q.x, -q.y) * frame.ball.z) / frame.size;
  return vec4f(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0.0, 1.0);
}

fn within(at: vec4f) -> vec2f {
  return vec2f(at.x - frame.ball.x, frame.ball.y - at.y) / frame.ball.z;
}

/** The table a ray from the eye comes down on, fading to the card's own color at the edges of the picture. */
fn beside(way: vec3f, kept: f32) -> vec3f {
  if (way.y >= -0.02) { return TABLE; }
  return mix(TABLE, table((-frame.forward * FAR + way * (FAR * -frame.forward.y + 1.0) / -way.y).xz, 1.0), kept);
}

/** How far a pixel is from the edges of the picture, from 0 to 1. */
fn keptAt(at: vec4f) -> f32 {
  let side = min(at.xy, frame.size - at.xy) / min(frame.size.x, frame.size.y);
  return smoothstep(0.0, 0.08, min(side.x, side.y));
}

/** Light as the screen takes it, with the steps between its shades broken up. */
fn shownAs(seen: vec3f, at: vec4f, kept: f32) -> vec3f {
  let root = sqrt(seen);
  // The sRGB curve to a tenth of a step, without its slow powers.
  let shown = -0.03229 + root * (1.3962 + root * (-0.77186 + root * (0.6196 - 0.21201 * root)));
  let grain = fract(52.9829189 * fract(dot(at.xy, vec2f(0.06711056, 0.00583715))));
  return shown + (grain - 0.5) * kept * 1.5 / 255.0;
}
`;

/** The part of the picture where the ball shades the table. The ball is drawn over the middle of it. */
export const TABLE_TOP = /* wgsl */ `${FRAME}${SPACE}${TABLE_LIGHT}
fn wayTo(q: vec2f) -> vec3f {
  return normalize(frame.forward + (frame.right * q.x + frame.up * q.y) * OUTLINE);
}
${SHOWN}
@vertex
fn shape(@builtin(vertex_index) vertex: u32) -> @builtin(position) vec4f {
  let on = corner(vertex) * SHADED;
  let to = vec3f(on.x, -1.0, on.y) + frame.forward * FAR;
  return placed(vec2f(dot(to, frame.right), dot(to, frame.up)) / (dot(to, frame.forward) * ${OUTLINE.toFixed(6)}));
}

@fragment
fn paint(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let q = within(at);
  if (dot(q, q) < 0.98) { return vec4f(CARD, 1.0); }
  let kept = keptAt(at);
  return vec4f(shownAs(beside(wayTo(q), kept), at, kept), 1.0);
}`;

function toward(x: number, y: number, z: number): string {
  const size = Math.hypot(x, y, z);
  return `vec3f(${[x, y, z].map(v => (v / size).toFixed(5)).join(", ")})`;
}
const level = Math.hypot(SUN[0], SUN[2]);

/**
 * The ball. Each pixel follows its light back from the eye: off the polished glass, through its clear wall and the
 * liquid air, on to the far side or the pool, and down through the water to the table under it.
 */
export const BALL = /* wgsl */ `${FRAME}${SPACE}${LEANING}${RAYS}${TABLE_LIGHT}${SHOWN}
/** Half of a glazing bar, against the ball's radius. */
const BAR = 0.09;
/** How far the water climbs the glass, and the light that shines in the curl of it. */
const CLIMBS = 0.016;
const CURL = vec3f(0.3, 0.29, 0.28);

/** How much of a spot this wide is past the bars and the frame, from how far it is to the middle of the nearest. */
fn clearOf(bar: vec2f, wide: f32) -> vec2f {
  return 1.0 - max(vec2f(0.0), min(bar + wide, vec2f(BAR)) - max(bar - wide, vec2f(-BAR))) / (2.0 * wide);
}

/** The room's two upright windows: the one the shadow falls away from, and across from it a narrower one. */
struct Window {
  /** The way to it from the ball, level. */
  toward: vec2f,
  far: f32,
  high: f32,
  /** Half its width and height. */
  reach: vec2f,
  panes: vec2f,
  light: vec3f,
}
const WIDE = Window(vec2f(${(SUN[0] / level).toFixed(5)}, ${(SUN[2] / level).toFixed(5)}), 8.0, 9.0, vec2f(3.7, 5.4), vec2f(3.0, 4.0), vec3f(10.0, 9.85, 9.6));
const NARROW = Window(vec2f(0.94, -0.342), 13.0, 8.0, vec2f(1.6, 5.6), vec2f(1.0, 4.0), vec3f(4.7, 4.85, 5.0));

/** Whether a ray this way could meet a window, give or take what the ball's own size and glass turn it by. */
fn lit(way: vec3f) -> bool {
  return dot(way, ${toward((SUN[0] * 8) / level, 9, (SUN[2] * 8) / level)}) > 0.7 || dot(way, ${toward(0.94 * 13, 8, -0.342 * 13)}) > 0.83;
}

/** The daylight a ray meets in the room. \`blur\` is how far apart the rays of one pixel lean. */
fn daylight(start: vec3f, way: vec3f, blur: f32) -> vec3f {
  var pane = WIDE;
  if (way.x > 0.0) { pane = NARROW; }
  let gone = (pane.far - dot(start.xz, pane.toward)) / max(0.02, dot(way.xz, pane.toward));
  let spot = vec2f(dot(start.xz + way.xz * gone, vec2f(-pane.toward.y, pane.toward.x)), start.y + way.y * gone - pane.high);
  let wide = min(blur * gone, 2.0) + 0.02;
  let past = abs(spot) - pane.reach;
  if (max(past.x, past.y) > wide) { return vec3f(0.0); }
  let covered = clamp(0.5 - past / (2.0 * wide), vec2f(0.0), vec2f(1.0));
  let each = pane.reach * 2.0 / pane.panes;
  let bar = abs(fract((spot + pane.reach) / each + 0.5) - 0.5) * each;
  let open = clearOf(bar, wide) * covered;
  // Bright sky at the top, and duller toward the ground outside.
  return pane.light * open.x * open.y * mix(0.3, 1.0, smoothstep(-1.1, 0.7, spot.y / pane.reach.y));
}

/** All that is outside the ball but its windows: a white table with the ball's shade on it, a backdrop, and a dark room behind the eye. */
fn backdrop(way: vec3f) -> vec3f {
  let toEye = -normalize(frame.forward.xz) * 0.95;
  return TABLE * mix(0.9, 0.05, smoothstep(-0.35, 0.3, dot(way, vec3f(toEye.x, 0.3, toEye.y))));
}
fn room(start: vec3f, way: vec3f) -> vec3f {
  let seen = backdrop(way);
  if (way.y >= -0.02) { return seen; }
  let at = start.xz - way.xz * (start.y + 1.0) / way.y;
  return mix(textureSampleLevel(shade, smooth_, at / (2.0 * SHADED) + 0.5, 0.0).rgb, seen, smoothstep(1.5, 7.0, length(at)));
}

/** Clear water: the table under it with the light the waves gather there, dimmer and bluer the more water there is between. */
fn under(start: vec3f, along: vec3f) -> vec3f {
  let far = leaving(start, along, INNER);
  var end = start + along * far;
  end.y = LEVEL - abs(end.y - LEVEL);
  let way = normalize(vec3f(along.x, -abs(along.y) - 0.05, along.z));
  let through = exp(-vec3f(0.95, 0.72, 0.6) * (far + 0.1));
  let at = end.xz - way.xz * (end.y + 1.0) / way.y;
  let below = mix(textureSampleLevel(sunken, smooth_, at / (2.0 * SHADED) + 0.5, 0.0).rgb, backdrop(way), smoothstep(1.5, 7.0, length(at)));
  return below * through + vec3f(0.13, 0.165, 0.2) * (1.0 - through);
}

/** The pool, from above: the sky it mirrors over the water you see into. */
fn pool(at: vec3f, way: vec3f, spread: f32, mirrored: vec3f) -> vec3f {
  let fine = 0.7 + log2(max(1.0, spread * 256.0 * 1.2 / sqrt(max(0.05, -way.y))));
  let lean = swellLean(at.xz, fine) * 0.14 + ringsLean(at.xz) * 20.0;
  let normal = normalize(vec3f(-lean.x, 1.0, -lean.y));
  // More of the sky than water this steep would give back, so the evening lies on it.
  let shine = 0.56 + 0.44 * schlick(-dot(way, normal), 0.02);
  return mix(under(at, refract(way, normal, 1.0 / WATER)), mirrored * (0.98 + 0.5 * (normal.z + 0.3 * normal.x)), shine);
}

/** The looks through the air start at scattered depths, which four of them side by side even out. */
fn evenly(looks: texture_2d<f32>, spot: vec2f) -> vec4f {
  let a = vec2f(0.75, 0.375) / f32(textureDimensions(looks).x);
  let b = vec2f(-a.y, a.x);
  return 0.25 * (textureSampleLevel(looks, smooth_, spot + a, 0.0) + textureSampleLevel(looks, smooth_, spot - a, 0.0) +
    textureSampleLevel(looks, smooth_, spot + b, 0.0) + textureSampleLevel(looks, smooth_, spot - b, 0.0));
}

/** What a ray sees of the ball where it meets the outside of the glass. */
fn ball(q: vec2f, at: vec3f, way: vec3f, spread: f32) -> vec3f {
  let shine = schlick(-dot(way, at), 0.04);
  let blur = 2.0 * spread / max(0.1, -dot(way, at));
  let glance = reflect(way, at);
  var seen = room(at, glance);
  let bright = lit(glance);
  if (bright) { seen += daylight(at, glance, blur); }
  seen *= shine;
  let inGlass = refract(way, at, 1.0 / BEND);
  let inner = at + inGlass * meeting(at, inGlass, INNER);
  let normal = inner / INNER;

  let wet = clamp((LEVEL - inner.y) / (spread * 1.5) + 0.5, 0.0, 1.0);
  var held = vec3f(0.0);
  if (wet < 1.0) {
    // How far out a ray gets into the air at all. Each color gives out at its own place, which fringes the wall's edge.
    let out_ = length(cross(way, at));
    let enters = clamp((AIR * INNER * vec3f(1.0015, 1.0, 0.9985) - out_) / spread + 0.5, vec3f(0.0), vec3f(1.0));
    var again = vec3f(0.0);
    if (bright || enters.b < 1.0) {
      // The wall's inner side turns some light back out into the room, and all of it from too far round to get in.
      let turned = reflect(inGlass, normal);
      let leaves = inner + turned * leaving(inner, turned, 1.0);
      var away = refract(turned, -leaves, BEND);
      if (dot(away, away) < 0.5) { away = turned; }
      again = daylight(leaves, away, blur);
      if (enters.b < 1.0) { held = (room(leaves, away) + again) * vec3f(0.5, 0.54, 0.58) * (1.0 - enters); }
    }
    if (enters.r > 0.0) {
      let inside = refract(inGlass, normal, min(BEND / AIR, 0.998 / length(cross(inGlass, normal))));
      let back = inner - inside * 2.0 * dot(inner, inside);
      let spot = vec2f(q.x, -q.y) * 0.5 + 0.5;
      // A pixel near the outline takes in more of the water's edge.
      let dry = clamp((back.y - LEVEL) * max(0.12, -dot(inside, normal)) / (spread * 2.0) + 0.5, 0.0, 1.0);
      let plain = min(1.0, -3.0 * dot(inside, normal));
      var air = vec3f(0.0);
      if (dry > 0.0) {
        var color = vec4f(0.0);
        if (frame.stirred > 0.0) { color = textureSampleLevel(colors, smooth_, boxed(back), 0.0); }
        // Water climbs the glass a little way, and the curl of it shines. On the far wall it is seen from above, on the near one from the side.
        air = (lightOf(max(back.y, LEVEL + 0.002), color) + CURL * (1.0 - smoothstep(0.0, CLIMBS, back.y - LEVEL)) * plain) * dry;
      }
      if (dry < 1.0) {
        air += pool(inner + inside * ((LEVEL - inner.y) / min(inside.y, -0.001)), inside, spread, evenly(mirror, spot).rgb) * (1.0 - dry);
      }
      let between = evenly(front, spot);
      air = between.rgb + air * between.a;
      let motes = textureSampleLevel(specks, smooth_, spot, 0.0);
      air = motes.rgb + air * (1.0 - motes.a);
      // The far wall is a hollow mirror: it gives the windows back small and upside down, and they cross the ball the other way.
      let hollow = reflect(inside, -back / INNER);
      if (dry > 0.0 && lit(hollow) && back.y + hollow.y * leaving(back, hollow, INNER) > LEVEL) { air += daylight(back, hollow, blur * 2.0) * 0.05 * dry; }
      air += again * schlick(-dot(inside, normal), 0.04);
      let climbed = (inner.y - LEVEL) / CLIMBS;
      if (climbed < 1.0) { air = mix(air, air * 0.72 + CURL * 1.2 * smoothstep(0.2, 0.9, climbed), (1.0 - smoothstep(0.75, 1.0, climbed)) * plain); }
      held += air * enters;
    }
  }
  if (wet > 0.0) { held = mix(held, under(inner, refract(inGlass, normal, BEND / WATER)), wet); }
  return seen + held * (1.0 - shine);
}

@vertex
fn shape(@builtin(vertex_index) vertex: u32) -> @builtin(position) vec4f {
  return placed(corner(vertex) * (1.0 + (1.0 + 7.0 * frame.focus) / frame.ball.z));
}

@fragment
fn paint(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let q = within(at);
  let r = length(q);
  let inside = clamp((1.0 - r) * frame.ball.z + 0.5, 0.0, 1.0);
  let kept = keptAt(at);
  let way = wayTo(q);
  var seen = vec3f(0.0);
  if (inside > 0.0) {
    let eye = -frame.forward * FAR;
    seen = ball(q, normalize(eye + way * meeting(eye, way, 1.0)), way, 1.0 / frame.ball.z);
    // Lamps brighter than white roll off to it instead of clipping.
    seen = min(seen, vec3f(0.85)) + 0.15 * (1.0 - exp(-max(seen - 0.85, vec3f(0.0)) / 0.15));
  }
  if (inside < 1.0) { seen = mix(beside(way, kept), seen, inside); }
  let ring = select(1.0 - smoothstep(0.75, 1.5, abs((r - 1.0) * frame.ball.z / max(frame.focus, 0.001) - 5.0)), 0.0, frame.focus == 0.0);
  return vec4f(mix(shownAs(seen, at, kept), vec3f(0.09, 0.106, 0.137), ring), 1.0);
}`;
