import { NONE } from "./pack";

export const MAX_LEVELS = 10;
// Each streak keeps this many points, a new one every few frames.
export const TRAIL = 24;
export const STRIDE = 3;
export const TRACERS = 9000;
// As many as a small picture has room for. Drawing them all there would take most of its time.
export const FEW_TRACERS = 1000;
// Points sampled for the hover probe (first) and the pressure taps.
export const TAPS = 257;
// Points spread over the whole surface, among which the strongest are found.
export const PLACES = 2048;

const camera = /* wgsl */ `
struct Cam {
  vp: mat4x4f, inv: mat4x4f,
  eye: vec4f, view: vec4f,
  lo: vec4f, hi: vec4f,
  // Section field, plane axis, plane position, mirrored model.
  mode: vec4f,
  // Vortex threshold, what the surface shows (0 nothing, then as the section's fields), model centre x, model length.
  look: vec4f,
  // Part to pick out (-1 none), solver ready, road, streaks coloured by speed.
  pick: vec4f,
  // While loading: how far down the model the colours have come, how strongly light runs along it, and where that light is.
  wash: vec4f,
};
@group(0) @binding(0) var<uniform> cam: Cam;
`;

// The solver's own cells, read at any point from the finest level that surrounds it.
const airShader = /* wgsl */ `
struct Grid { origin: vec4f, info: vec4u, lo: array<vec4i, ${MAX_LEVELS}>, n: array<vec4i, ${MAX_LEVELS}> };
@group(1) @binding(0) var<uniform> grid: Grid;
@group(1) @binding(1) var<storage, read> ids: array<i32>;
@group(1) @binding(2) var<storage, read> mean: array<vec2u>;
fn meanOf(n: u32) -> vec4f {
  let m = mean[n];
  if (m.y == ${NONE}) { return vec4f(0.0, 0.0, 0.0, -1.0); }
  return vec4f(vec4i(vec4u(m.x << 16u, m.x, m.y << 16u, m.y)) >> vec4u(16u)) / 65534.0;
}
// Mean velocity and density deviation of one cell; w is -1 in solids and -2 where the level has none.
fn cellAt(l: u32, at: vec3i) -> vec4f {
  let flip = at.z < 0 && cam.mode.w > 0.5;
  let g = vec3i(at.x, max(at.y, 0), select(at.z, -1 - at.z, flip));
  let b = (g >> vec3u(2u)) - grid.lo[l].xyz;
  if (any(b < vec3i(0)) || any(b >= grid.n[l].xyz)) { return vec4f(0.0, 0.0, 0.0, -2.0); }
  let id = ids[grid.lo[l].w + b.x + grid.n[l].x * (b.y + grid.n[l].y * b.z)];
  if (id == -1) { return vec4f(0.0, 0.0, 0.0, -2.0); }
  let c = u32((g.x & 3) + 4 * (g.y & 3) + 16 * (g.z & 3));
  var n = u32(id) * 64u + c;
  if (id < 0) {
    // At a seam only cells that stand for finer ones are held, in the order of the bits of a mask.
    let row = grid.info.w + 3u * u32(-2 - id);
    let bits = vec2u(vec2i(ids[row], ids[row + 1u]));
    if (((bits[c >> 5u] >> (c & 31u)) & 1u) == 0u) { return vec4f(0.0, 0.0, 0.0, -1.0); }
    let below = (1u << (c & 31u)) - 1u;
    n = u32(ids[row + 2u]) + select(countOneBits(bits.x) + countOneBits(bits.y & below), countOneBits(bits.x & below), c < 32u);
  }
  var v = meanOf(n);
  if (flip) { v.z = -v.z; }
  return v;
}
fn spacing(l: u32) -> f32 { return grid.origin.w / f32(1u << l); }
// Velocity over U and Cp; w is -99 in solids. off keeps only cells on that side of a surface.
struct Air { v: vec4f, dx: f32 };
fn air(p: vec3f, n: vec3f, lift: f32) -> Air {
  var l = grid.info.x;
  loop {
    if (l == 0u) { break; }
    l -= 1u;
    let dx = spacing(l);
    let q = (p + lift * dx * n - grid.origin.xyz) / dx - 0.5;
    let b = floor(q);
    let t = q - b;
    var acc = vec4f(0.0);
    var wet = 0.0;
    var dry = 0.0;
    var whole = true;
    for (var k = 0u; k < 8u; k++) {
      let o = vec3f(f32(k & 1u), f32((k >> 1u) & 1u), f32(k >> 2u));
      let s = cellAt(l, vec3i(b + o));
      if (s.w < -1.5) { whole = false; break; }
      let w3 = mix(1.0 - t, t, o);
      var w = w3.x * w3.y * w3.z;
      if (lift > 0.0) {
        let side = dot(grid.origin.xyz + (b + o + 0.5) * dx - p, n);
        if (side < -0.05 * dx) { continue; }
        // Cells the wall runs through carry its steps in their pressure, so they barely count.
        w = w * (0.02 + smoothstep(0.5, 1.2, side / dx)) + 1e-4;
      }
      if (s.w < -0.5) { dry += w; } else { acc += w * s; wet += w; }
    }
    // Unused corners of a fine level read as solid, so a coarser one gets the last word.
    let shut = wet <= 0.0 || (lift == 0.0 && dry > 0.6);
    if ((!whole || shut) && l > 0u) { continue; }
    if (shut) { return Air(vec4f(0.0, 0.0, 0.0, -99.0), dx); }
    let s = acc / wet;
    let u = bitcast<f32>(grid.info.z);
    return Air(vec4f(s.xyz / u, (s.w - meanOf(grid.info.y).w) / (1.5 * u * u)), dx);
  }
  return Air(vec4f(1.0, 0.0, 0.0, 0.0), 1.0);
}
fn airAt(p: vec3f) -> vec4f { return air(p, vec3f(0.0), 0.0).v; }
`;

// Blue is pulled or fast, orange is pushed or slow, and grey is air as it arrived. The legend repeats these colours.
const palette = /* wgsl */ `
const calm = vec3f(0.50, 0.53, 0.56);
const wind = vec3f(0.80, 0.84, 0.88);
const warm = vec3f(1.0, 0.36, 0.16);
const cool = vec3f(0.16, 0.47, 1.0);
const ice = vec3f(0.60, 0.92, 1.0);
fn cpColor(cp: f32) -> vec3f {
  if (cp > 0.0) { return mix(calm, warm, min(cp, 1.0)); }
  if (cp > -1.0) { return mix(calm, cool, -cp); }
  return mix(cool, ice, min((-cp - 1.0) / 1.5, 1.0));
}
fn speedColor(s: f32) -> vec3f {
  if (s < 1.0) { return mix(wind, warm, min(1.3 * (1.0 - s), 1.0)); }
  return mix(wind, cool, min(2.0 * (s - 1.0), 1.0));
}
fn lossColor(l: f32) -> vec3f {
  let x = clamp(l, 0.0, 1.0) * 2.0;
  if (x < 1.0) { return mix(vec3f(0.27, 0.18, 0.55), vec3f(0.93, 0.33, 0.45), x); }
  return mix(vec3f(0.93, 0.33, 0.45), vec3f(1.0, 0.93, 0.68), x - 1.0);
}
fn spinColor(w: f32) -> vec3f { return select(vec3f(0.18, 0.60, 1.0), vec3f(1.0, 0.45, 0.18), w > 0.0); }
`;

// Resamples the solver around the model for the vortex search, a few layers a frame.
export const compositeShader = /* wgsl */ `
${camera}
${airShader}
struct Region { lo: vec4f, dims: vec4u, slab: vec4u };
@group(0) @binding(1) var<uniform> region: Region;
@group(0) @binding(2) var out: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4, 4, 4)
fn composite(@builtin(global_invocation_id) g: vec3u) {
  let id = g + vec3u(0u, 0u, region.slab.x);
  if (any(id >= region.dims.xyz)) { return; }
  textureStore(out, id, airAt(region.lo.xyz + region.lo.w * vec3f(id)));
}
`;

// Finds vortices with the Liutex vector: the rigid-rotation part of the velocity gradient, with
// shear taken out, so boundary and shear layers stay dark and only turning air shows.
export const vortexShader = /* wgsl */ `
${camera}
${airShader}
struct Region { lo: vec4f, dims: vec4u, slab: vec4u };
@group(0) @binding(1) var<uniform> region: Region;
@group(0) @binding(3) var field: texture_3d<f32>;
@group(0) @binding(4) var smp: sampler;
@group(0) @binding(5) var out: texture_storage_3d<rgba16float, write>;
@group(0) @binding(6) var<storage, read_write> peak: array<atomic<u32>>;
fn at(p: vec3f) -> vec4f {
  // Rows below the road or past the mirror plane repeat the first.
  return textureSampleLevel(field, smp, (max(p, vec3f(0.0)) + 0.5) / vec3f(region.dims.xyz), 0.0);
}
@compute @workgroup_size(4, 4, 4)
fn vortices(@builtin(global_invocation_id) g: vec3u) {
  let id = g + vec3u(0u, 0u, region.slab.x);
  if (any(id >= region.dims.xyz)) { return; }
  let m = textureLoad(field, id, 0);
  var r = vec4f(0.0);
  if (m.w > -5.0) {
    // Difference over the solver's own spacing, not the texture's.
    let world = region.lo.xyz + region.lo.w * vec3f(id);
    var level = grid.info.x - 1u;
    loop {
      if (level == 0u || cellAt(level, vec3i(floor((world - grid.origin.xyz) / spacing(level)))).w > -1.5) { break; }
      level -= 1u;
    }
    let e = max(1.0, spacing(level) / region.lo.w);
    var J: mat3x3f; // J[a] = d u / d x_a
    for (var a = 0; a < 3; a++) {
      var o = vec3f(0.0);
      o[a] = e;
      var hi = at(vec3f(id) + o);
      var lo = at(vec3f(id) - o);
      var span = 2.0;
      if (hi.w < -5.0) { hi = m; span -= 1.0; }
      if (lo.w < -5.0) { lo = m; span -= 1.0; }
      // At the mirror plane the cell below is this one reflected.
      if (a == 2 && cam.mode.w > 0.5 && f32(id.z) < e) { lo.z = -hi.z; lo.x = hi.x; lo.y = hi.y; }
      J[a] = select((hi.xyz - lo.xyz) / (span * e), vec3f(0.0), span < 0.5);
    }
    let w = vec3f(J[1].z - J[2].y, J[2].x - J[0].z, J[0].y - J[1].x);
    // Characteristic polynomial of J without its trace: x^3 + q x - d = 0.
    let tr = (J[0].x + J[1].y + J[2].z) / 3.0;
    J[0].x -= tr; J[1].y -= tr; J[2].z -= tr;
    let JJ = J * J;
    let q = -0.5 * (JJ[0].x + JJ[1].y + JJ[2].z);
    let d = determinant(J);
    let disc = q * q * q / 27.0 + d * d / 4.0;
    if (disc > 0.0) {
      let s = sqrt(disc);
      let a = d / 2.0 + s; let b = d / 2.0 - s;
      let real = sign(a) * pow(abs(a), 1.0 / 3.0) + sign(b) * pow(abs(b), 1.0 / 3.0);
      let ci2 = max(0.75 * real * real + q, 0.0);
      // The axis is the real eigenvector: any wide cross product of the rows of J^T - x I.
      let T = transpose(J);
      let r0 = T[0] - vec3f(real, 0.0, 0.0); let r1 = T[1] - vec3f(0.0, real, 0.0); let r2 = T[2] - vec3f(0.0, 0.0, real);
      let c0 = cross(r0, r1); let c1 = cross(r1, r2); let c2 = cross(r2, r0);
      var axis = c0;
      if (dot(c1, c1) > dot(axis, axis)) { axis = c1; }
      if (dot(c2, c2) > dot(axis, axis)) { axis = c2; }
      axis /= max(length(axis), 1e-12);
      var turn = dot(w, axis);
      if (turn < 0.0) { axis = -axis; turn = -turn; }
      let R = turn - sqrt(max(turn * turn - 4.0 * ci2, 0.0));
      let scale = cam.look.w / region.lo.w;
      // Air within two cells of a wall is too coarsely known to tell turning from shear.
      var open = R * scale > 1.0;
      for (var k = 0u; k < 14u && open; k++) {
        let o = select(vec3f(vec3u(k & 1u, (k >> 1u) & 1u, (k >> 2u) & 1u)) * 2.0 - 1.0, vec3f(0.0), k >= 8u);
        var c = 1.5 * e * o;
        if (k >= 8u) { c[(k - 8u) >> 1u] = select(-2.0, 2.0, (k & 1u) == 1u) * e; }
        open = at(vec3f(id) + c).w > -5.0;
      }
      if (open) { r = vec4f(R * axis, R) * scale; }
    }
  }
  textureStore(out, id, r);
  let blocks = (region.dims.xyz + 7u) / 8u;
  let b = id / 8u;
  let k = b.x + blocks.x * (b.y + blocks.y * b.z);
  // Ordered as integers, positive floats keep their order. Turning about the stream alone follows, for the labels.
  atomicMax(&peak[k], bitcast<u32>(r.w));
  atomicMax(&peak[k + blocks.x * blocks.y * blocks.z], bitcast<u32>(abs(r.x)));
}
`;

export const meshShader = /* wgsl */ `
${camera}
${airShader}
${palette}
struct Out { @builtin(position) pos: vec4f, @location(0) world: vec3f, @location(1) normal: vec3f, @location(2) @interpolate(flat) part: u32 };
@vertex fn vs(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) part: u32, @builtin(instance_index) mirror: u32) -> Out {
  var o: Out;
  let s = select(vec3f(1.0), vec3f(1.0, 1.0, -1.0), mirror == 1u);
  o.world = p * s;
  o.normal = n * s;
  o.part = part;
  o.pos = cam.vp * vec4f(o.world, 1.0);
  return o;
}
@fragment fn fs(i: Out) -> @location(0) vec4f {
  var n = normalize(i.normal);
  let v = normalize(cam.eye.xyz - i.world);
  // The side in view is the side whose air matters.
  if (dot(n, v) < 0.0) { n = -n; }
  var base = vec3f(0.18, 0.21, 0.25);
  let along = (i.world.x - cam.look.z) / cam.look.w + 0.5;
  let shown = i32(cam.look.y) * i32(cam.pick.y);
  let come = 1.0 - smoothstep(1.2 * cam.wash.x - 0.2, 1.2 * cam.wash.x, along);
  if (shown > 0 && come > 0.0) {
    let A = air(i.world, n, 1.8);
    if (A.v.w > -50.0) {
      var c = cpColor(A.v.w);
      if (shown > 1) {
        // Beside a wall the air is always slow, so speed and losses are read a little way off it, the same everywhere.
        let off = airAt(i.world + 6.0 * spacing(grid.info.x - 1u) * n);
        if (shown == 2) { c = speedColor(length(off.xyz)); }
        else {
          let lost = 1.0 - off.w - dot(off.xyz, off.xyz);
          c = mix(base, lossColor(lost), smoothstep(0.02, 0.12, lost));
        }
      }
      base = mix(base, c, come);
    }
  }
  if (cam.pick.x >= 0.0 && u32(cam.pick.x) != i.part) { base = mix(base, vec3f(0.03), 0.82); }
  let key = normalize(vec3f(-0.4, 0.9, 0.5));
  let diff = max(dot(n, key), 0.0);
  let sky = 0.5 + 0.5 * n.y;
  let rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  let spec = pow(max(dot(reflect(-key, n), v), 0.0), 40.0);
  // Colours to be read off a scale are shaded only enough to show the form.
  let form = mix(0.3 + 0.5 * diff + 0.35 * sky, 0.7 + 0.24 * diff + 0.1 * sky, select(0.0, come, shown > 0));
  // Light runs from nose to tail while there is more to come.
  let gap = (along - 1.5 * cam.wash.z + 0.25) / select(0.05, 0.16, along < 1.5 * cam.wash.z - 0.25);
  let light = cam.wash.y * (0.55 * exp(-gap * gap) + 0.06);
  let c = mix(base, vec3f(0.80, 0.90, 1.0), light) * form + vec3f(0.12) * spec + vec3f(0.05, 0.06, 0.07) * rim;
  return vec4f(c, 1.0);
}
`;

export const groundShader = /* wgsl */ `
${camera}
struct Out { @builtin(position) pos: vec4f, @location(0) world: vec3f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> Out {
  let c = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1));
  let span = 40.0 * cam.look.w;
  var o: Out;
  o.world = vec3f(cam.look.z + c[i].x * span, 0.0, c[i].y * span);
  o.pos = cam.vp * vec4f(o.world, 1.0);
  return o;
}
@fragment fn fs(i: Out) -> @location(0) vec4f {
  // Faint grid fading with distance, and a soft contact shadow under the model.
  let L = cam.look.w;
  let g = i.world.xz / (0.2 * L);
  let a = abs(fract(g - 0.5) - 0.5) / fwidth(g);
  let line = 1.0 - min(min(a.x, a.y), 1.0);
  let r = (i.world.xz - vec2f(cam.look.z, 0.0)) / vec2f(1.6 * L, 0.9 * L);
  let fade = exp(-2.2 * dot(r, r));
  let e = (i.world.xz - vec2f(cam.look.z, 0.0)) / vec2f(0.62 * L, 0.24 * L);
  let shadow = 0.55 * exp(-2.5 * dot(e, e));
  let lineA = 0.07 * line * fade;
  return vec4f(vec3f(lineA), max(lineA, shadow));
}
`;

export const sliceShader = /* wgsl */ `
${camera}
${airShader}
${palette}
struct Out { @builtin(position) pos: vec4f, @location(0) world: vec3f, @location(1) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> Out {
  let c = array<vec2f, 6>(vec2f(0, 0), vec2f(1, 0), vec2f(1, 1), vec2f(0, 0), vec2f(1, 1), vec2f(0, 1));
  let lo = vec3f(cam.lo.xy, select(cam.lo.z, -cam.hi.z, cam.mode.w > 0.5));
  let hi = cam.hi.xyz;
  let ax = i32(cam.mode.y);
  let t = c[i];
  var p: vec3f;
  if (ax == 0) { p = vec3f(mix(lo.x, hi.x, t.x), mix(lo.y, hi.y, t.y), cam.mode.z); }
  else if (ax == 1) { p = vec3f(mix(lo.x, hi.x, t.x), cam.mode.z, mix(lo.z, hi.z, t.y)); }
  else { p = vec3f(cam.mode.z, mix(lo.y, hi.y, t.y), mix(lo.z, hi.z, t.x)); }
  var o: Out;
  o.world = p;
  o.uv = t;
  o.pos = cam.vp * vec4f(p, 1.0);
  return o;
}
@fragment fn fs(i: Out) -> @location(0) vec4f {
  let A = air(i.world, vec3f(0.0), 0.0);
  let s = A.v;
  if (s.w < -20.0) { discard; }
  // Undisturbed air stays clear so the model shows through.
  var c: vec3f;
  var a: f32;
  let m = i32(cam.mode.x);
  if (m == 0) { c = cpColor(s.w); a = smoothstep(0.015, 0.12, abs(s.w)); }
  else if (m == 1) { c = speedColor(s.x); a = smoothstep(0.01, 0.08, abs(length(s.xyz) - 1.0)); }
  else if (m == 2) {
    let head = s.w + dot(s.xyz, s.xyz);
    c = lossColor(1.0 - head);
    a = smoothstep(0.02, 0.12, 1.0 - head);
  } else {
    let h = A.dx;
    let wx = (airAt(i.world + vec3f(0.0, h, 0.0)).z - airAt(i.world - vec3f(0.0, h, 0.0)).z - airAt(i.world + vec3f(0.0, 0.0, h)).y + airAt(i.world - vec3f(0.0, 0.0, h)).y) / (2.0 * h) * cam.look.w;
    let k = clamp(abs(wx) / 60.0, 0.0, 1.0);
    c = spinColor(wx) * sqrt(k);
    a = smoothstep(0.02, 0.2, k);
  }
  let e = min(i.uv, 1.0 - i.uv) / fwidth(i.uv);
  let edge = 1.0 - smoothstep(0.5, 1.5, min(e.x, e.y));
  a = max(0.9 * a, 0.35 * edge);
  return vec4f(mix(c, vec3f(1.0), 0.6 * edge) * a, a);
}
`;

export const vortexDraw = /* wgsl */ `
${camera}
${palette}
struct Region { lo: vec4f, dims: vec4u, slab: vec4u };
@group(0) @binding(1) var<uniform> region: Region;
@group(0) @binding(2) var vort: texture_3d<f32>;
@group(0) @binding(3) var smp: sampler;
@group(0) @binding(4) var<storage, read> peak: array<u32>;
@group(0) @binding(5) var depth: texture_depth_multisampled_2d;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let c = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(c[i], 0.0, 1.0);
}
fn unproject(x: vec2f, z: f32) -> vec3f {
  let ndc = vec2f(x.x / cam.view.x * 2.0 - 1.0, 1.0 - x.y / cam.view.y * 2.0);
  let p = cam.inv * vec4f(ndc, z, 1.0);
  return p.xyz / p.w;
}
// In texels; mirrored halves fold onto the solved one.
fn swirl(q: vec3f) -> vec4f {
  let m = q.z < 0.0 && cam.mode.w > 0.5;
  var s = textureSampleLevel(vort, smp, (vec3f(q.xy, select(q.z, -q.z, m)) + 0.5) / vec3f(region.dims.xyz), 0.0);
  if (m) { s = vec4f(-s.x, -s.y, s.z, s.w); }
  return s;
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let d = textureLoad(depth, vec2i(pos.xy), 0);
  let h = region.lo.w;
  let a = (cam.eye.xyz - region.lo.xyz) / h;
  let dir = normalize(unproject(pos.xy, 1.0) - cam.eye.xyz);
  let stop = length(unproject(pos.xy, d) - cam.eye.xyz) / h;
  let mirrored = cam.mode.w > 0.5;
  let hi = vec3f(region.dims.xyz) - 1.0;
  let lo = vec3f(0.0, 0.0, select(0.0, -hi.z, mirrored));
  let t0 = (lo - a) / dir;
  let t1 = (hi - a) / dir;
  let near = max(max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z)), 0.0);
  let far = min(min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z)), stop);
  if (far <= near) { discard; }
  let thr = cam.look.x;
  let blocks = vec3i((region.dims.xyz + 7u) / 8u);
  // Two shells: a clear skin where rotation starts and a solid core at three times that.
  var col = vec3f(0.0);
  var alpha = 0.0;
  var t = near + fract(sin(dot(pos.xy, vec2f(12.9898, 78.233))) * 43758.5453);
  var was = 0.0;
  // The fastest turning met behind the skin sets how bright a tube is.
  var most = 0.0;
  var deep = 0;
  var along = 0.0;
  for (var k = 0; k < 420; k++) {
    if (t >= far) { break; }
    let q = a + dir * t;
    let f = vec3f(q.xy, select(q.z, abs(q.z), mirrored));
    let b = clamp(vec3i(f) / 8, vec3i(0), blocks - 1);
    // Filtering reaches one texel past a block, so its neighbours along the ray count too.
    if (bitcast<f32>(peak[b.x + blocks.x * (b.y + blocks.y * b.z)]) < thr) {
      let mn = vec3f(b) * 8.0;
      let zf = select(dir.z, -dir.z, mirrored && q.z < 0.0);
      let df = vec3f(dir.xy, zf);
      let x0 = (mn - f) / df;
      let x1 = (mn + 8.0 - f) / df;
      let leave = min(min(max(x0.x, x1.x), max(x0.y, x1.y)), max(x0.z, x1.z));
      t += max(leave, 0.0) + 0.05;
      was = 0.0;
      continue;
    }
    let s = swirl(q);
    if (alpha > 0.0) { most = max(most, s.w); }
    if (alpha > 0.96) {
      deep++;
      if (deep > 24 || s.w < thr) { break; }
      t += 1.0;
      continue;
    }
    for (var shell = 0; shell < 2; shell++) {
      let level = thr * select(1.0, 3.0, shell == 1);
      if (s.w > level && was <= level) {
        // Straight-line refinement between the last two samples.
        let back = clamp((s.w - level) / max(s.w - was, 1e-6), 0.0, 1.0);
        let p = q - dir * back;
        let g = vec3f(
          swirl(p + vec3f(1.0, 0.0, 0.0)).w - swirl(p - vec3f(1.0, 0.0, 0.0)).w,
          swirl(p + vec3f(0.0, 1.0, 0.0)).w - swirl(p - vec3f(0.0, 1.0, 0.0)).w,
          swirl(p + vec3f(0.0, 0.0, 1.0)).w - swirl(p - vec3f(0.0, 0.0, 1.0)).w);
        let n = -g / max(length(g), 1e-6);
        let face = abs(dot(n, dir));
        let key = max(dot(n, normalize(vec3f(-0.4, 0.9, 0.5))), 0.0);
        let sheen = pow(max(dot(reflect(normalize(vec3f(0.4, -0.9, -0.5)), n), -dir), 0.0), 24.0);
        // Rotation about the stream sets the colour; across it, the tube is grey.
        let axial = s.x / max(s.w, 1e-6);
        let streamwise = smoothstep(0.1, 0.55, abs(axial));
        if (alpha == 0.0) { along = streamwise; }
        let tint = mix(vec3f(0.24, 0.26, 0.29), spinColor(axial), streamwise);
        let lit = tint * (0.32 + 0.55 * key + 0.25 * (0.5 + 0.5 * n.y)) + vec3f(0.35) * sheen;
        let o = select(mix(0.75, 0.22, face), 0.94, shell == 1) * (1.0 - alpha);
        col += lit * o;
        alpha += o;
      }
    }
    was = s.w;
    t += 1.0;
  }
  if (alpha < 0.01) { discard; }
  let force = clamp(log(max(most, thr) / thr) / log(10.0), 0.0, 1.0);
  return vec4f(mix(col * mix(0.42, 1.15, min(1.0, 1.6 * force)), vec3f(alpha), 0.75 * along * smoothstep(0.55, 1.0, force)), alpha);
}
`;

export const tracerShader = /* wgsl */ `
${camera}
${airShader}
struct Sim { step: vec4f, head: vec4u };
@group(0) @binding(1) var<uniform> sim: Sim;
@group(0) @binding(2) var<storage, read_write> parts: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> trail: array<vec4f>;
@group(0) @binding(4) var<storage, read> seeds: array<vec4f>;
fn hash(n: u32) -> f32 {
  var x = n * 747796405u + 2891336453u;
  x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
  return f32((x >> 22u) ^ x) / 4294967295.0;
}
@compute @workgroup_size(128)
fn advect(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= sim.head.z) { return; }
  var p = parts[i];
  let h = sim.step.x;
  let v1 = airAt(p.xyz);
  let v2 = airAt(p.xyz + 0.5 * h * v1.xyz);
  var q = p.xyz + h * v2.xyz;
  var age = p.w + sim.step.y;
  let hi = cam.hi.xyz;
  let lost = any(q > hi) || q.x < cam.lo.x || q.y < cam.lo.y || abs(q.z) > hi.z || v2.w < -20.0;
  let spawn = age > sim.step.z || lost;
  if (spawn) {
    let k = i * 9781u + sim.head.y * 6271u;
    let s = seeds[u32(hash(k) * f32(arrayLength(&seeds))) % arrayLength(&seeds)];
    q = s.xyz + (vec3f(hash(k + 1u), hash(k + 2u), hash(k + 3u)) - 0.5) * s.w;
    q.y = max(q.y, cam.lo.y + 0.001 * cam.look.w);
    if (cam.mode.w > 0.5 && hash(k + 5u) > 0.5) { q.z = -q.z; }
    age = hash(k + 4u) * sim.step.z * 0.3;
  }
  parts[i] = vec4f(q, age);
  let s = airAt(q);
  trail[i * ${TRAIL}u + sim.head.x] = vec4f(q, length(s.xyz) * sign(s.x + 1e-6) + select(0.0, 10.0, s.x >= 0.0));
  // -100 breaks the streak behind a tracer that starts again.
  if (spawn) { trail[i * ${TRAIL}u + (sim.head.x + ${TRAIL}u - 1u) % ${TRAIL}u] = vec4f(q, -100.0); }
}
`;

export const trailShader = /* wgsl */ `
${camera}
${palette}
struct Sim { step: vec4f, head: vec4u };
@group(0) @binding(1) var<uniform> sim: Sim;
@group(0) @binding(3) var<storage, read> trail: array<vec4f>;
struct Out { @builtin(position) pos: vec4f, @location(0) color: vec4f };
fn point(i: u32, k: u32) -> vec4f { return trail[i * ${TRAIL}u + (sim.head.x + ${2 * TRAIL}u - k) % ${TRAIL}u]; }
fn signed(w: f32) -> f32 { return select(w, w - 10.0, w > 5.0); }
// One strip per streak, two corners per point.
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) i: u32) -> Out {
  let k = vi / 2u;
  let last = min(sim.head.y, ${TRAIL}u) - 1u;
  let p = point(i, min(k, last));
  let a = point(i, min(max(k, 1u) - 1u, last));
  let b = point(i, min(k + 1u, last));
  let clip = cam.vp * vec4f(p.xyz, 1.0);
  let ca = cam.vp * vec4f(a.xyz, 1.0);
  let cb = cam.vp * vec4f(b.xyz, 1.0);
  var d = (cb.xy / cb.w - ca.xy / ca.w) * cam.view.xy;
  if (dot(d, d) < 1e-8) { d = vec2f(1.0, 0.0); }
  let side = select(-1.0, 1.0, (vi & 1u) == 1u);
  let n = normalize(vec2f(-d.y, d.x)) * cam.view.z / cam.view.xy;
  var o: Out;
  let fade = 1.0 - f32(k) / f32(${TRAIL - 1});
  // Tracers right in front of the camera would wash the view out.
  let close = smoothstep(0.12, 0.45, clip.w / cam.look.w);
  // Air the model has not yet touched stays faint so the disturbed flow reads.
  let run = a.xyz - b.xyz;
  let turned = length(run.yz) / max(length(run), 1e-9) + abs(signed(p.w) - 1.0);
  let stir = mix(0.12, 1.0, smoothstep(0.03, 0.3, turned));
  // A streak is clear on both sides of the jump to where it started again.
  let whole = p.w > -50.0 && a.w > -50.0;
  let alpha = select(0.0, fade * fade * cam.view.w * close * stir, whole);
  o.pos = clip + vec4f(n * side * clip.w, 0.0, 0.0);
  o.color = vec4f(select(vec3f(0.72, 0.76, 0.80), speedColor(signed(p.w)), cam.pick.w > 0.5), alpha);
  return o;
}
@fragment fn fs(i: Out) -> @location(0) vec4f {
  return vec4f(i.color.rgb * i.color.a, i.color.a);
}
`;

export const tapShader = /* wgsl */ `
${camera}
${airShader}
struct Tap { p: vec4f, n: vec4f };
@group(0) @binding(1) var<storage, read> taps: array<Tap>;
@group(0) @binding(2) var<storage, read_write> out: array<vec4f>;
@compute @workgroup_size(64)
fn tap(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&taps)) { return; }
  let t = taps[id.x];
  // On a surface, pressure reads at the wall and speed three cells off it.
  let A = air(t.p.xyz, t.n.xyz, t.p.w * 0.75);
  let B = airAt(t.p.xyz + t.n.xyz * t.p.w * 3.0 * A.dx);
  out[id.x] = vec4f(A.v.w, length(B.xyz), B.w + dot(B.xyz, B.xyz), select(0.0, 1.0, A.v.w > -50.0));
}
`;
