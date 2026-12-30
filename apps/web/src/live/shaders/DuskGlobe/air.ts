import { FRAME, SPACE } from "./space";
import { LEANING } from "./water";

/** The way of the light through the glass wall to the inside of the ball. */
export const RAYS = /* wgsl */ `
fn schlick(facing: f32, least: f32) -> f32 {
  let away = 1.0 - clamp(facing, 0.0, 1.0);
  let squared = away * away;
  return least + (1.0 - least) * squared * squared * away;
}

/** The way of the light to the eye through a place this far from the middle of the ball, in its radiuses. */
fn wayTo(q: vec2f) -> vec3f {
  return normalize(frame.forward + (frame.right * q.x + frame.up * q.y) * OUTLINE);
}

fn light(height: f32) -> vec3f {
  return textureSampleLevel(sky, smooth_, vec2f((clamp(height, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5), 0.0).rgb;
}

fn boxed(at: vec3f) -> vec3f {
  return (at - LOW) / BOX;
}

/**
 * The light of a place whose color strayed this far. Colors that mix would all end in the pale middle of the sky, so what
 * strayed leans to the ember below it or the blue above, and its folds catch the light like cloth.
 */
fn lightOf(y: f32, color: vec4f) -> vec3f {
  let far = abs(color.r);
  let from_ = max(heightAt(y) + color.r, min(0.12, far));
  let lean = clamp((from_ - 0.36) * 5.0, -1.0, 1.0) * far / (0.12 + far);
  return light(mix(from_, select(0.13, 0.82, lean > 0.0), 0.75 * abs(lean))) * (1.0 + 0.8 * color.g / (0.3 + abs(color.g)) * smoothstep(0.03, 0.25, far)) + color.b * vec3f(0.5, 0.3, 0.16);
}

/** The sky the pool mirrors, from the lean of the water. It leans toward the horizon, so more of the evening's warmth lies on the water than would. */
fn mirroredWay(at: vec3f, way: vec3f) -> vec3f {
  let rings = ringsLean(at.xz);
  let broad = textureSampleLevel(swell, tiled, at.xz * vec2f(0.3, 0.45), 4.5).xy;
  let tilted = broad * 0.16 + rings * 9.0 / (1.0 + 15.0 * length(rings)) * min(1.0, 0.1 - 1.4 * way.y);
  let up = reflect(way, normalize(vec3f(-tilted.x, 1.0, -tilted.y)));
  return normalize(vec3f(up.x, 0.6 * abs(up.y) + 0.01, up.z));
}
`;

/**
 * Follows the light of one pixel in several through the liquid air, front to back: how much each fold gives, and how much
 * of what is behind shows. The second picture is the sky the water mirrors.
 */
export const MARCH = /* wgsl */ `${FRAME}${SPACE}${LEANING}${RAYS}
const THICK = 42.0;

/** How much of the light behind it a stretch of air takes. What has all but settled is clear again, so the sky behind keeps its color. */
fn thickness(color: vec4f) -> f32 {
  return THICK * smoothstep(0.1, 0.42, abs(color.r)) + 2.0 * color.b;
}

struct Seen { light: vec3f, through: f32 }

fn along(start: vec3f, way: vec3f, far: f32, thin: f32, steps: i32, jitter: f32) -> Seen {
  var seen = Seen(vec3f(0.0), 1.0);
  let stride = far / f32(steps);
  for (var index = 0; index < steps; index++) {
    let at = start + way * stride * (f32(index) + jitter);
    var color = vec4f(0.0);
    if (frame.stirred > 0.0) { color = textureSampleLevel(colors, smooth_, boxed(at), 0.0); }
    let taken = 1.0 - exp(-stride * (thin + thickness(color)));
    seen.light += seen.through * taken * lightOf(at.y, color);
    seen.through *= 1.0 - taken;
    if (seen.through < 0.02) { break; }
  }
  return seen;
}

fn wall(at: vec3f) -> vec3f {
  var color = vec4f(0.0);
  if (frame.stirred > 0.0) { color = textureSampleLevel(colors, smooth_, boxed(at), 0.0); }
  return lightOf(at.y, color);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2f(textureDimensions(front));
  let q = (vec2f(id.xy) + 0.5) / size * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
  let out_ = dot(q, q);
  if (out_ > 1.04 || any(vec2f(id.xy) > size)) { return; }
  let way = wayTo(q * min(1.0, 0.985 / sqrt(max(out_, 0.0001))));
  let eye = -frame.forward * FAR;
  let outer = normalize(eye + way * meeting(eye, way, 1.0));
  let inGlass = refract(way, outer, 1.0 / BEND);
  let inner = outer + inGlass * meeting(outer, inGlass, INNER);
  let normal = inner / INNER;
  let inside = refract(inGlass, normal, min(BEND / AIR, 0.998 / max(0.001, length(cross(inGlass, normal)))));
  var far = -2.0 * dot(inner, inside);
  let level = (LEVEL - inner.y) / min(inside.y, -0.001);
  let onPool = inside.y < 0.0 && level > 0.0 && level < far;
  if (onPool) { far = level; }
  let grain = fract(52.9829189 * fract(dot(vec2f(id.xy), vec2f(0.06711056, 0.00583715))));
  let still = frame.stirred == 0.0;
  let seen = along(inner, inside, far, 0.05, select(16, 7, still), select(grain, 0.5, still));
  textureStore(front, id.xy, vec4f(seen.light, seen.through));
  // A little past the pool's edge too, for the picture is smoothed when it is drawn larger.
  let at = inner + inside * max(0.0, level);
  if (inside.y < 0.0 && dot(at.xz, at.xz) < 1.1) {
    let start = at.xz * min(1.0, 0.88 / max(0.001, length(at.xz)));
    let from_ = vec3f(start.x, LEVEL + 0.004, start.y);
    let up = mirroredWay(from_, inside);
    let reach = leaving(from_, up, INNER);
    let above = along(from_, up, reach, 0.02, select(10, 4, still), select(grain, 0.5, still));
    textureStore(mirror, id.xy, vec4f(above.light + above.through * wall(from_ + up * (reach - 0.01)), 1.0));
  }
}`;
