import { GLASS, LEVEL } from "./view";
import { FLOW_CELLS, FRAME, heightAt, SPACE } from "./space";

export const MOTES = 131_072;
const GROUP = 64;
export const MOTE_GROUPS = MOTES / GROUP;

/** Moves each mote with the liquid and back toward its own height, and counts it into the crowd the flow spreads out. */
export const DRIFT = /* wgsl */ `${FRAME}${SPACE}
const CELLS = vec3i(${FLOW_CELLS.join(", ")});

@compute @workgroup_size(${GROUP})
fn main(@builtin(global_invocation_id) id: vec3u) {
  let mote = motes[id.x];
  var place = mote.xyz;
  let home = fract(mote.w);
  let kind = floor(mote.w) / 64.0;
  let speed = select(vec3f(0.0), textureSampleLevel(flow, smooth_, flowing(place), 0.0).xyz, frame.stirred > 0.0);
  // Left alone they still wander a little, each its own way.
  let turn = frame.time * 0.35 + kind * 40.0;
  let wander = 0.012 * vec3f(sin(turn + place.z * 7.0), 0.5 * sin(turn * 1.3 + place.x * 9.0), cos(turn + place.y * 8.0));
  let due = clamp((home - heightAt(place.y)) * 0.9, -0.22, 0.22);
  place += frame.seconds * (speed + wander + vec3f(0.0, due, 0.0));
  place *= min(1.0, (INNER - 0.012) / length(place));
  place.y = max(place.y, LEVEL + 0.012);
  motes[id.x] = vec4f(place, mote.w);
  if (frame.stirred > 0.0) {
    let cell = clamp(vec3i((place - LOW) / BOX * vec3f(CELLS)), vec3i(0), CELLS - 1);
    atomicAdd(&crowd[u32(cell.x + CELLS.x * (cell.y + CELLS.y * cell.z))], 1u);
  }
}`;

export const UNCROWD = /* wgsl */ `
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  crowd[id.x] = 0u;
}`;

/** Each mote as a point on the picture, and again where the water mirrors it: plain among its own color, and brighter the farther it strayed from it. */
export const SPECKS = /* wgsl */ `${FRAME}${SPACE}
struct Speck { @builtin(position) at: vec4f, @location(0) @interpolate(flat) light: vec4f }

@vertex
fn place(@builtin(vertex_index) index: u32, @builtin(instance_index) mirrored: u32) -> Speck {
  let mote = motes[index];
  var place = mote.xyz;
  let home = fract(mote.w);
  let kind = floor(mote.w) / 64.0;
  var speck = Speck(vec4f(2.0, 2.0, 0.0, 1.0), vec4f(0.0));
  let strayed = smoothstep(0.08, 0.35, abs(home - heightAt(place.y)));
  // A few turn a bright face to the light now and then.
  let glint = pow(max(0.0, sin(frame.time * (0.5 + kind) + kind * 97.0 + dot(place, vec3f(31.0, 17.0, 23.0)))), 24.0) * step(0.86, kind);
  var cover = min(1.0, frame.inside / 860.0) * (0.07 + 0.75 * strayed + 0.9 * glint);
  if (mirrored == 1u) {
    place.y = 2.0 * LEVEL - place.y;
    let eye = -frame.forward * FAR;
    let meets = eye + (place - eye) * (eye.y - LEVEL) / (eye.y - place.y);
    if (dot(meets, meets) > INNER * INNER) { return speck; }
    place.y += textureSampleLevel(rings, smooth_, meets.xz / INNER * 0.5 + 0.5, 0.0).r * 1.5;
    cover *= 0.8;
  }
  let to = place + frame.forward * FAR;
  speck.at = vec4f(vec2f(dot(to, frame.right), dot(to, frame.up)) / (dot(to, frame.forward) * OUTLINE), 0.0, 1.0);
  let light = textureSampleLevel(sky, smooth_, vec2f((home * 255.0 + 0.5) / 256.0, 0.5), 0.0).rgb;
  speck.light = vec4f(min(light * (1.02 + 0.3 * strayed) + glint * vec3f(0.9, 0.84, 0.74), vec3f(1.0)), 1.0) * cover;
  return speck;
}

@fragment
fn paint(speck: Speck) -> @location(0) vec4f {
  return speck.light;
}`;

/** Motes spread evenly through the dome. After the whole of 64 comes each one's own height, which is where it is. */
export function scatter(): Float32Array<ArrayBuffer> {
  const motes = new Float32Array(MOTES * 4);
  let seed = 7;
  const next = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const wall = GLASS.inner - 0.015;
  for (let index = 0; index < MOTES; ) {
    const [x, y, z] = [(next() * 2 - 1) * wall, LEVEL + 0.012 + next() * (wall - LEVEL), (next() * 2 - 1) * wall];
    if (x * x + y * y + z * z > wall * wall) continue;
    motes.set([x, y, z, Math.floor(next() * 64) + heightAt(y)], index++ * 4);
  }
  return motes;
}
