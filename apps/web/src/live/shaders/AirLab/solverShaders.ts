import { cellState, WORDS } from "./cellState";
import { FLOOR, GHOST_ROW, NONE, ROW, WALL } from "./pack";

// D3Q19: rest, then opposite pairs (q, q + 1).
const CX = [0, 1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0];
const CY = [0, 0, 0, 1, -1, 0, 0, 1, -1, -1, 1, 0, 0, 0, 0, 1, -1, 1, -1];
const CZ = [0, 0, 0, 0, 0, 1, -1, 0, 0, 0, 0, 1, -1, -1, 1, 1, -1, -1, 1];
const W = [1 / 3, ...Array<number>(6).fill(1 / 18), ...Array<number>(12).fill(1 / 36)];
const opp = (q: number) => (q === 0 ? 0 : q % 2 ? q + 1 : q - 1);
const Q = Array.from({ length: 19 }, (_, q) => q);
const SOLID = "0xffffffffu",
  GHOST = "0xfffffffeu",
  DIST = "0x80000000u",
  MIRROR_Y = "0x40000000u",
  MIRROR_Z = "0x80000000u",
  ID = "0x3fffffffu";

/**
 * What the cell at `i` sends along q. Density, momentum and the whole second moment are kept scaled so
 * that a straight link takes three of them and a diagonal one six: (cc - 1/3) : (rho uu + s), written out.
 */
const sent = (q: number, i: string) => {
  const c = [CX[q]!, CY[q]!, CZ[q]!];
  const axes = [0, 1, 2].filter(a => c[a]);
  const sign = (v: number) => (v > 0 ? "+" : "-");
  const terms = axes.map(a => `${sign(c[a]!)} push[${i}].${"xyz"[a]} + even[${i}].${"xyz"[a]}`);
  if (axes.length === 2) terms.push(`${sign(c[axes[0]!]! * c[axes[1]!]!)} skew[${i}].${"xyz"[axes[0]! + axes[1]! - 1]}`);
  return `(${W[q]} * (push[${i}].w ${terms.join(" ")}))`;
};
const along = (q: number, v: string) => [CX[q] ? `${CX[q]}.0 * ${v}.x` : "", CY[q] ? `${CY[q]}.0 * ${v}.y` : "", CZ[q] ? `${CZ[q]}.0 * ${v}.z` : ""].filter(Boolean).join(" + ") || "0.0";

/**
 * One copy of the state serves a whole level. Its bricks are numbered along one axis, and a step
 * writes each brick some places behind where it read it, over bricks nobody will read again. `head`
 * is where the first brick is now and `next` where the step puts it. Ghost bricks sit apart, as only
 * the exchange writes them.
 */
const common = /* wgsl */ `
struct Level {
  first: u32, own: u32, cap: u32, head: u32,
  next: u32, base: u32, ground: u32, X: u32,
  Y: u32, Z: u32, scale: f32, sigma: f32,
  inlet: f32, outlet: f32, band: f32,
};
// Kinematic viscosity at level 0, inlet speed and how far the walls have come to their own speed.
struct Live { nu: f32, uin: f32, rest: f32, floor: f32 };
// How many bricks levels solve, where the ghosts' rows start and where their cells do.
struct World { own: u32, rows: u32, held: u32 };
@group(0) @binding(0) var<storage, read_write> cells: array<u32>;
@group(0) @binding(1) var<storage, read> tagged: array<u32>;
@group(0) @binding(2) var<storage, read> near: array<u32>;
@group(0) @binding(3) var<storage, read> walls: array<u32>;
@group(0) @binding(4) var<storage, read_write> loads: array<f32>;
@group(0) @binding(5) var<uniform> live: Live;
@group(0) @binding(6) var<uniform> world: World;
@group(1) @binding(0) var<uniform> L: Level;
${cellState}
// A ghost cell's place among all that are held: those before its brick, then the bits set before it.
fn rankOf(row: u32, c: u32) -> u32 {
  let below = (1u << (c & 31u)) - 1u;
  let before = select(countOneBits(near[row]) + countOneBits(near[row + 1u] & below), countOneBits(near[row] & below), c < 32u);
  return near[row + 2u] + before;
}
fn ghostRow(id: u32) -> u32 { return world.rows + (id - world.own) * ${GHOST_ROW}u; }
// Where cell c of brick id is held when its level's first brick is at head, and how far apart its words are.
fn spotOf(v: Level, id: u32, c: u32, head: u32) -> vec2u {
  if (id < world.own) {
    let p = id - v.first + head;
    return vec2u((v.base + select(p, p - v.cap, p >= v.cap)) * ${64 * WORDS}u + c, 64u);
  }
  return vec2u(world.held + rankOf(ghostRow(id), c) * ${WORDS}u, 1u);
}
fn tagOf(id: u32, c: u32) -> u32 {
  if (id < world.own) {
    let at = near[id * ${ROW}u + 28u];
    return select(tagged[(at & 0x7fffffffu) * 64u * (1u - (at >> 31u)) + c], 0u, (at >> 31u) != 0u);
  }
  let row = ghostRow(id);
  return select(${SOLID}, ${GHOST}, ((near[row + (c >> 5u)] >> (c & 31u)) & 1u) != 0u);
}
// Where the neighbours of brick id are listed.
fn around(id: u32) -> u32 {
  if (id < world.own) { return id * ${ROW}u; }
  return near[ghostRow(id) + 3u];
}
fn put(at: vec2u, x: State, dither: f32) {
  let w = packState(x, dither);
  ${Array.from({ length: WORDS }, (_, i) => `cells[at.x + ${i}u * at.y] = w[${i}];`).join(" ")}
}
fn flowAt(at: vec2u) -> vec4f { return unpackFlow(cells[at.x], cells[at.x + at.y], cells[at.x + 2u * at.y]); }
// The smaller of two readings of one thing, or nothing where they disagree on its sign.
fn lesser(a: f32, b: f32) -> f32 { return select(0.0, sign(a) * min(abs(a), abs(b)), a * b > 0.0); }
// Spalart-Allmaras closure: eddy viscosity from the transported nut, in lattice units.
fn eddy(nut: f32, nu: f32) -> f32 {
  let x = nut / nu;
  let x3 = x * x * x;
  return nut * x3 / (x3 + 357.911);
}
`;

const SIDE = 6;
const spot = (x: number, y: number, z: number) => x + SIDE * (y + SIDE * z);
const MIDDLE = spot(1, 1, 1);
// The layer around a brick, but for its corners.
const RIM = Array.from({ length: SIDE ** 3 }, (_, i) => i).filter(i => {
  const ends = [i % SIDE, Math.floor(i / SIDE) % SIDE, Math.floor(i / SIDE ** 2)].filter(v => v === 0 || v === SIDE - 1).length;
  return ends === 1 || ends === 2;
});

/**
 * One collide-and-stream over some of a level's bricks. A workgroup is a brick: it loads the brick
 * and the layer of cells around it, and every cell builds what its neighbours send from their state.
 * Wall bricks add links, records and end faces. A laminar step has no turbulence model and no law
 * of the wall: walls grip, and sit where the surface cuts each link.
 */
export function stepShader(wall: boolean, laminar: boolean) {
  const off = (q: number, s: number) => {
    const d = s * spot(CX[q]!, CY[q]!, CZ[q]!);
    return d < 0 ? `at - ${-d}u` : `at + ${d}u`;
  };
  const pull = Q.map(q => {
    if (!q) return `f[0] = ${sent(0, "at")};`;
    if (!wall) return `f[${q}] = ${sent(q, off(q, -1))};`;
    const o = opp(q);
    return `if ((links & ${1 << (q - 1)}u) != 0u) {
    let out = ${sent(o, "at")};
    var v = out + ${6 * W[q]!} * (${along(q, "body")});
    ${laminar ? `let lean = ${along(q, "nrm")};
    let cut = clamp(height / max(lean, 1e-3), 0.02, 1.0);
    // Where the wall cuts the link, by what the next cell out sends or this one sent (Bouzidi et al. 2001).
    if (plane && lean > 0.05) {
      let shove = ${6 * W[q]!} * (${along(q, "body")});
      if (cut >= 0.5) { v = (out + shove) / (2.0 * cut) + (1.0 - 0.5 / cut) * ${sent(q, "at")}; }
      else if (even[${off(q, 1)}].w >= 0.0) { v = 2.0 * cut * out + (1.0 - 2.0 * cut) * ${sent(o, off(q, 1))} + shove; }
    }` : ""}
    force -= (out + v) * vec3f(${CX[q]}.0, ${CY[q]}.0, ${CZ[q]}.0) + (out - v) * body;
    f[${q}] = v;
  } else { f[${q}] = ${sent(q, off(q, -1))}; }`;
  }).join("\n  ");
  const up = Q.filter(q => CY[q] === 1);
  const floorLinks = up.reduce((mask, q) => mask | (1 << (q - 1)), 0);
  const vertical = up.find(q => !CX[q] && !CZ[q])!;
  const traction = (axis: "x" | "z", c: number[]) => {
    const plus = up.find(q => c[q] === 1)!, minus = up.find(q => c[q] === -1)!;
    // Difference of the two outgoing populations (each weighted by 1/36).
    return `let d${axis} = 0.5 * ((push[at].${axis} - skew[at].${axis}) / 18.0 - force.${axis} - f[${plus}] + f[${minus}]);
      f[${plus}] += d${axis}; f[${minus}] -= d${axis};`;
  };
  const axis = (a: number, sign: number) => {
    const d = sign * SIDE ** a,
      i = d < 0 ? `at - ${-d}u` : `at + ${d}u`,
      side = sign > 0 ? "hi" : "lo",
      q = 1 + 2 * a + (sign > 0 ? 0 : 1);
    const get = `${side}[${a}] = vec4f(speed(${i}), even[${i}].w);`;
    return wall ? `if ((links & ${1 << (opp(q) - 1)}u) == 0u && even[${i}].w >= 0.0) { ${get} ${side}R[${a}] = skew[${i}].w; ${side}Solid[${a}] = false; }` : get;
  };
  return /* wgsl */ `
${common}
struct Slice { first: u32, count: u32 };
@group(1) @binding(1) var<uniform> S: Slice;
// Per cell around: three times the momentum, then density less half the trace; the second moment's
// diagonal by 4.5, then eddy viscosity, or -1 for ${laminar ? "a cell that is not solved" : "a solid cell"}; and its xy, xz and yz by 9, then density alone.
var<workgroup> push: array<vec4f, ${SIDE ** 3}>;
var<workgroup> even: array<vec4f, ${SIDE ** 3}>;
var<workgroup> skew: array<vec4f, ${SIDE ** 3}>;
fn speed(i: u32) -> vec3f { return push[i].xyz / (3.0 + 3.0 * skew[i].w); }
const desk = 0.65;
// Transport along one axis: central where smooth, upwind at extrema. up and down are the
// differences on the upwind and downwind sides.
fn sweep(v: f32, up: f32, down: f32) -> f32 {
  let k = select(0.0, min(up / down, 1.0), up * down > 0.0);
  return v * (up + 0.5 * k * (down - up));
}
fn wallLaw(up: f32, h: f32, nu: f32) -> f32 {
  // Spalding's law solved for u+ by Newton; returns the friction velocity.
  let R = max(h * up / nu, 1e-6);
  var s = max(select(sqrt(R), 6.367 * pow(R, 0.125), R > 140.0), 0.5);
  let e = 0.11856;
  for (var i = 0; i < 5; i++) {
    let k = 0.41 * s;
    let ek = exp(min(k, 40.0));
    let g = s + e * (ek - 1.0 - k - 0.5 * k * k - k * k * k / 6.0);
    let dg = 1.0 + e * 0.41 * (ek - 1.0 - k - 0.5 * k * k);
    s = max(0.05, s - (s * g - R) / (g + s * dg));
  }
  return up / s;
}
// Mean velocity against distance from a smooth wall (Reichardt), both in wall units.
fn profile(y: f32) -> f32 {
  return 2.439 * log(1.0 + 0.41 * y) + 7.8 * (1.0 - exp(-y / 11.0) - y / 11.0 * exp(-0.33 * y));
}
${wall && !laminar ? `// Velocity and density off this cell's centre, from the open cells around that point.
// p averages the cells clear of any wall, clear is their share.
struct Probe { v: vec3f, share: f32, p: f32, clear: f32 };
fn probe(b: u32, l: vec3u, off: vec3f) -> Probe {
  let p = vec3f(l) + off;
  let base = floor(p);
  let t = p - base;
  var out = Probe();
  for (var k = 0u; k < 8u; k++) {
    let far = vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u);
    let q = vec3i(base) + vec3i(far);
    let s = q >> vec3u(2u);
    let e = near[b * ${ROW}u + u32(13 + s.x + 3 * s.y + 9 * s.z)];
    var c = u32(q.x & 3) + 4u * u32(q.y & 3) + 16u * u32(q.z & 3);
    var turn = vec3f(1.0);
    if ((e & ${MIRROR_Y}) != 0u) { c ^= 12u; turn.y = -1.0; }
    if ((e & ${MIRROR_Z}) != 0u) { c ^= 48u; turn.z = -1.0; }
    let tag = tagOf(e & ${ID}, c);
    if (tag == ${SOLID}) { continue; }
    let w3 = mix(1.0 - t, t, vec3f(far));
    let w = w3.x * w3.y * w3.z;
    let m = flowAt(spotOf(L, e & ${ID}, c, L.head));
    out.v += w * m.xyz * turn;
    out.share += w;
    if (tag == 0u || tag >= ${DIST}) { out.p += w * m.w; out.clear += w; }
  }
  out.v /= max(out.share, 1e-6);
  out.p /= max(out.clear, 1e-6);
  return out;
}` : ""}
fn hold(i: u32, n: vec2u, turn: vec2f) {
  let w2 = cells[n.x + 2u * n.y]; let w4 = cells[n.x + 4u * n.y];
  let m = unpackFlow(cells[n.x], cells[n.x + n.y], w2) * vec4f(1.0, turn, 1.0);
  let s = unpackStress(cells[n.x + 3u * n.y], w4);
  let j = (1.0 + m.w) * m.xyz;
  let d = 4.5 * (j * m.xyz + vec3f(s.xy, -s.x - s.y));
  push[i] = vec4f(3.0 * j, m.w - (d.x + d.y + d.z) / 3.0);
  even[i] = vec4f(d, unpackNut(w2));
  skew[i] = vec4f(9.0 * (j.xxy * m.yzz + vec3f(s.zw, unpackYz(w2, w4)) * vec3f(turn, turn.x * turn.y)), m.w);
}
// A cell of the layer around brick b. The eight corners send nothing here.
fn load(b: u32, i: u32) {
  let g = vec3u(i % ${SIDE}u, (i / ${SIDE}u) % ${SIDE}u, i / ${SIDE ** 2}u) + 3u;
  let s = g >> vec3u(2u);
  let c = g & vec3u(3u);
  let e = near[b * ${ROW}u + s.x + 3u * s.y + 9u * s.z];
  var k = c.x + 4u * c.y + 16u * c.z;
  var turn = vec2f(1.0);
  if ((e & ${MIRROR_Y}) != 0u) { k ^= 12u; turn.x = -1.0; }
  if ((e & ${MIRROR_Z}) != 0u) { k ^= 48u; turn.y = -1.0; }
  hold(i, spotOf(L, e & ${ID}, k, L.head), turn);
  ${wall ? `if (tagOf(e & ${ID}, k) ${laminar ? ">= " + GHOST : "== " + SOLID}) { even[i].w = -1.0; }` : ""}
}
const RIM = array<u32, ${RIM.length}>(${RIM.map(i => i + "u").join(", ")});
@compute @workgroup_size(64)
fn step(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  // The bricks to step are listed after the neighbour table.
  let b = near[S.first + wg.x];
  let lx = li & 3u; let ly = (li >> 2u) & 3u; let lz = li >> 4u;
  let at = ${MIDDLE}u + lx + ${SIDE}u * ly + ${SIDE ** 2}u * lz;
  hold(at, spotOf(L, b, li, L.head), vec2f(1.0));
  ${wall ? `let tag = tagOf(b, li);
  if (tag ${laminar ? ">= " + GHOST : "== " + SOLID}) { even[at].w = -1.0; }` : ""}
  for (var i = li; i < ${RIM.length}u; i += 64u) { load(b, RIM[i]); }
  workgroupBarrier();
  let home = spotOf(L, b, li, L.next);
  let nu = live.nu * L.scale;
  ${wall ? `if (tag == ${SOLID}) { return; }
  if (tag == ${GHOST}) {
    // End faces: the inlet holds its speed and the outlet its pressure. The rest comes from the cell inside.
    let inlet = lx == 0u;
    let i = select(at - 1u, at + 1u, inlet);
    let rho = 1.0 + skew[i].w;
    var m = vec4f(speed(i), skew[i].w);
    let d = even[i].xy / 4.5 - rho * m.xy * m.xy;
    let o = skew[i].xyz / 9.0 - rho * m.xxy * m.yzz;
    if (inlet) { m = vec4f(live.uin, 0.0, 0.0, m.w); } else { m.w = 0.0; }
    put(home, State(m, vec4f(d, o.xy), o.z, select(even[i].w, 3.0 * nu, inlet)), 0.5);
    return;
  }` : ""}
  var f: array<f32, 19>;
  let me = vec4f(speed(at), even[at].w);
  ${wall ? `
  var links = 0u;
  var body = vec3f(0.0);
  var force = vec3f(0.0);
  let record = tag > 0u && tag < ${DIST};
  let w = (tag - 1u) * ${WALL}u;
  var nrm = vec3f(0.0);
  var height = 0.5;
  var plane = false;
  var along = vec3f(0.0);
  var drag = 0.0;
  var goal = vec3f(0.0);
  var open = 0.0;
  var clear = 0.0;
  var wallNut = 0.0;
  var slides = false;
  var crevice = false;
  if (record) {
    links = walls[w];
    let turned = unpack2x16snorm(walls[w + 5u]);
    // Walls start out moving with the air and are brought to their own speed, so nothing jolts.
    body = mix(vec3f(live.uin, 0.0, 0.0), live.uin * vec3f(unpack2x16float(walls[w + 6u]), 0.0), live.rest);
    nrm = vec3f(unpack2x16snorm(walls[w + 4u]), turned.x);
    height = 2.0 * turned.y;
    plane = ((links >> 18u) & 3u) == 1u;
  }` : ""}
  ${wall && !laminar ? `var far = Probe();
  // Cells up from this one that the air is read at: two, or one where another wall is that near.
  var reach = 2.0;
  if (record) {
    far = probe(b, vec3u(lx, ly, lz), reach * nrm);
    if (far.clear <= 0.05) {
      let nearer = probe(b, vec3u(lx, ly, lz), nrm);
      if (nearer.clear > 0.5) { reach = 1.0; far = nearer; }
    }
    // Slots with no open cell in reach just grip.
    crevice = !plane || far.clear <= 0.05;
    slides = !crevice && far.share > 0.5;
  }` : ""}
  ${laminar ? "" : `// Velocity and eddy-viscosity gradients from the last step.
  var lo = array<vec4f, 3>(me, me, me);
  var hi = lo;
  ${wall ? "var loSolid = array<bool, 3>(true, true, true); var hiSolid = loSolid; let meR = skew[at].w; var loR = vec3f(0.0); var hiR = vec3f(0.0);" : ""}
  ${[0, 1, 2].flatMap(a => [axis(a, -1), axis(a, 1)]).join("\n  ")}
  ${wall ? `var rise3 = vec3f(0.0);
  // Beyond a wall the profile carries on in a straight line, or through the wall if it grips.
  for (var a = 0; a < 3; a++) {
    let l = loSolid[a]; let g = hiSolid[a];
    rise3[a] = select(0.5, 1.0, l != g) * (select(hiR[a], meR, g) - select(loR[a], meR, l));
    if (l && !g) { lo[a] = vec4f(select(2.0 * body - me.xyz, 2.0 * me.xyz - hi[a].xyz, slides), me.w); }
    if (g && !l) { hi[a] = vec4f(select(2.0 * body - me.xyz, 2.0 * me.xyz - lo[a].xyz, slides), me.w); }
  }` : ""}
  let gx = 0.5 * (hi[0].xyz - lo[0].xyz);
  let gy = 0.5 * (hi[1].xyz - lo[1].xyz);
  let gz = 0.5 * (hi[2].xyz - lo[2].xyz);`}
  ${wall && !laminar ? `if (slides) {
    // A cell stands for the mean over its height, however close its centre is to the wall.
    let tall = max(height, 0.5);
    let rel = far.v - body;
    let rise = dot(rel, nrm);
    let t = rel - rise * nrm;
    let up = max(length(t), 1e-7);
    along = t / up;
    open = far.p;
    clear = far.clear;
    // Thin boundary-layer equation: the pressure gradient along the wall adds to the shear with
    // height, on top of the law of the wall. Rising pressure slows the lowest air until it stalls.
    let top = tall + reach;
    var ut = wallLaw(up, top, nu);
    // The layer answers over its own turnover time, so passing sound leaves it alone.
    let k = 6u * tag - 3u;
    let slope = mix(vec3f(loads[k], loads[k + 1u], loads[k + 2u]), rise3 / 3.0, 0.41 * ut / top);
    loads[k] = slope.x; loads[k + 1u] = slope.y; loads[k + 2u] = slope.z;
    // Inertia carries the share (u / U)^2 of it: all of it while the air keeps to the law.
    let pace = dot(me.xyz - body, along) * profile(ut * top / nu) / (up * profile(ut * tall / nu));
    let rate = dot(slope, along) * (1.0 - clamp(pace * abs(pace), 0.0, 1.0));
    let mix2 = 0.41 * sqrt(ut * ut + abs(rate) * top);
    let lag = clamp(rate * top / mix2, -0.5 * up, up);
    let law = up - lag;
    ut = wallLaw(max(abs(law), 1e-7), top, nu);
    let slow = law * profile(ut * tall / nu) / profile(ut * top / nu) + lag * tall / top;
    // That profile holds where the turbulent layer reaches the probe, judged by the thickness of
    // one that has run this far from where air met the surface. Under a thinner layer this cell
    // keeps more of its own speed, with only friction to slow it.
    let run = max(bitcast<f32>(walls[w + 1u]), 1.0);
    let edge = 0.37 * run * pow(up * run / nu, -0.2);
    let pick = mix(clamp(dot(me.xyz - body, along), slow, max(up, slow)), slow, min(edge / top, 1.0));
    goal = body + rise * height / (height + reach) * nrm + pick * along;
    // In the log layer the Spalart-Allmaras variable is kappa * u_tau * y.
    wallNut = 0.41 * ut * tall;
    // Air above a thin layer pulls on it no harder than at its edge.
    let grip = wallLaw(max(abs(law), 1e-7), min(top, edge), nu);
    drag = sign(law) * grip * grip * unpack2x16float(walls[w + 3u]).y;
  }` : ""}
  ${pull}
  ${wall && !laminar ? `// A complete stationary road face has just the five links pointing up.
  let floorFace = links == ${FLOOR | (1 << 18) | floorLinks}u && body.x == 0.0;
  if (slides) {
    force = drag * along;
    // Populations the wall hides come from their opposites and the velocity the wall law asks for.
    ${Q.slice(1).map(q => `if ((links & ${1 << (q - 1)}u) != 0u) {
      if ((links & ${1 << (opp(q) - 1)}u) != 0u) { f[${q}] = ${W[q]!} * (skew[at].w + 3.0 * (${along(q, "goal")})); }
      else { f[${q}] = f[${opp(q)}] + ${6 * W[q]!} * (${along(q, "goal")}); }
    }`).join("\n    ")}
    if (floorFace) {
      // Reflect the straight link. Preserve each diagonal pair's sum, but set its
      // tangential momentum to what left the cell less exactly the modelled shear.
      f[${vertical}] = ${sent(opp(vertical), "at")};
      ${traction("x", CX)}
      ${traction("z", CZ)}
    }
  }` : ""}
  var r = 0.0;
  var j = vec3f(0.0);
  var xx = 0.0; var yy = 0.0; var zz = 0.0; var xy = 0.0; var xz = 0.0; var yz = 0.0;
  ${Q.map(q => {
    const c = [CX[q]!, CY[q]!, CZ[q]!];
    const s = [`r += f[${q}];`];
    ["x", "y", "z"].forEach((a, k) => c[k] && s.push(`j.${a} += ${c[k]}.0 * f[${q}]; ${a}${a} += f[${q}];`));
    for (const [m, a, d] of [["xy", 0, 1], ["xz", 0, 2], ["yz", 1, 2]] as const) if (c[a]! * c[d]!) s.push(`${m} += ${c[a]! * c[d]!}.0 * f[${q}];`);
    return s.join(" ");
  }).join("\n  ")}
  let rho = 1.0 + r;
  var u = j / rho;
  ${wall && !laminar ? `if (slides && !floorFace) {
    // The cell keeps the momentum it has, less the wall's friction.
    u -= drag * along;
  }` : ""}
  // Non-equilibrium stress without its trace; the bulk part relaxes in one step.
  xx -= r / 3.0 + rho * u.x * u.x; yy -= r / 3.0 + rho * u.y * u.y; zz -= r / 3.0 + rho * u.z * u.z;
  xy -= rho * u.x * u.y; xz -= rho * u.x * u.z; yz -= rho * u.y * u.z;
  let tr = (xx + yy + zz) / 3.0;
  xx -= tr; yy -= tr; zz -= tr;
  ${wall && !laminar ? `var felt = r;
  if (slides) {
    // Pressure at the wall comes from the open cells above it, less what turns the flow along it.
    // Slots too narrow to hold open cells keep the pressure their own air makes.
    // A wall square to the grid is flat, and air that leaves past its edge says nothing about its bend.
    let flat = max(abs(nrm.x), max(abs(nrm.y), abs(nrm.z))) > 0.9999;
    let turn = select(-3.0 * dot(me.x * gx + me.y * gy + me.z * gz, nrm), 0.0, flat);
    felt = mix(r, open - reach * turn, clear) - height * turn;
    ${Q.slice(1).map(q => `if ((links & ${1 << (q - 1)}u) != 0u) { force -= ${2 * W[q]!} * felt * vec3f(${CX[q]}.0, ${CY[q]}.0, ${CZ[q]}.0); }`).join("\n    ")}
  }
  // What the model's own area adds to the area these links stand for.
  if (record) { force -= felt / 3.0 * vec3f(unpack2x16float(walls[w + 2u]), unpack2x16float(walls[w + 3u]).x); }` : ""}
  ${laminar ? `let next = 0.0;
  let tau = 0.5 + 3.0 * nu;` : `
  let Sxx = gx.x; let Syy = gy.y; let Szz = gz.z;
  let Sxy = 0.5 * (gx.y + gy.x); let Sxz = 0.5 * (gx.z + gz.x); let Syz = 0.5 * (gy.z + gz.y);
  // Wall distance in cells, the road included.
  var dist = 1e4;
  ${wall ? `if (record) { dist = max(height, 0.5); } else if (tag >= ${DIST}) { dist = f32(tag & 0x7fffffffu) / 4096.0; }` : `// Over open air the distance runs straight.
  let mid = near[b * ${ROW}u + 28u] & 0xffffu;
  if (mid != 0xffffu) {
    let slope = 4.0 * vec3f(unpack2x16snorm(near[b * ${ROW}u + 29u]), unpack2x16snorm(near[b * ${ROW}u + 30u]).x);
    dist = max(f32(mid) / 1024.0 + dot(slope, vec3f(vec3u(lx, ly, lz)) - 1.5), 0.5);
  }`}
  if (L.ground != 0u) { dist = min(dist, f32(((near[b * ${ROW}u + 27u] >> 12u) & 1023u) * 4u + ly) + 0.5); }

  // Spalart-Allmaras, delayed detached-eddy form, with production damped where rotation
  // outweighs strain so vortex cores survive.
  let nut = me.w;
  let nt0 = eddy(nut, nu);
  let curl = vec3f(gy.z - gz.y, gz.x - gx.z, gx.y - gy.x);
  let spin = length(curl);
  let strain = sqrt(2.0 * (Sxx * Sxx + Syy * Syy + Szz * Szz + 2.0 * (Sxy * Sxy + Sxz * Sxz + Syz * Syz)));
  let all = sqrt(dot(gx, gx) + dot(gy, gy) + dot(gz, gz));
  let k2d2 = 0.1681 * dist * dist;
  let rd = min((nt0 + nu) / (max(all, 1e-7) * k2d2), 10.0);
  let shield = 1.0 - tanh(512.0 * rd * rd * rd);
  let len = dist - shield * max(0.0, dist - desk);
  let k2l2 = 0.1681 * len * len;
  let chi = nut / nu;
  let fv1 = chi * chi * chi / (chi * chi * chi + 357.911);
  let fv2 = 1.0 - chi / (1.0 + chi * fv1);
  let turning = max(spin + 2.0 * min(0.0, strain - spin), 0.0);
  let Sm = max(turning + nut * fv2 / k2l2, 0.3 * turning + 1e-9);
  let rr = min(nut / (Sm * k2l2), 10.0);
  let g6 = rr + 0.3 * (pow(rr, 6.0) - rr);
  let fw = g6 * pow(65.0 / (pow(g6, 6.0) + 64.0), 1.0 / 6.0);
  var carry = 0.0;
  var gn = vec3f(0.0);
  var lap = 0.0;
  ${[0, 1, 2].map(a => `{
    let below = nut - lo[${a}].w; let above = hi[${a}].w - nut;
    gn[${a}] = 0.5 * (above + below); lap += above - below;
    carry += select(sweep(me[${a}], above, below), sweep(me[${a}], below, above), me[${a}] > 0.0);
  }`).join("\n  ")}
  var next = nut - carry + 0.1355 * Sm * nut - 3.2391 * fw * nut * nut / (len * len) + 1.5 * ((nu + nut) * lap + 1.622 * dot(gn, gn));
  next = clamp(next, 0.0, 0.2);`}

  // Sponges at the inlet, outlet and far sides ease the flow back to the free stream.
  var sig = 0.0;
  if (L.sigma > 0.0) {
    let p = near[b * ${ROW}u + 27u];
    let g = vec3f(vec3u(p & 4095u, (p >> 12u) & 1023u, p >> 22u) * 4u + vec3u(lx, ly, lz)) + 0.5;
    var s = max((L.inlet - g.x) / L.inlet, (g.x - (f32(L.X) - L.outlet)) / L.outlet);
    s = max(s, (g.y - (f32(L.Y) - L.band)) / L.band);
    s = max(s, (g.z - (f32(L.Z) - L.band)) / L.band);
    if (L.ground == 0u) { s = max(s, (L.band - g.y) / L.band); }
    s = clamp(s, 0.0, 1.0);
    sig = L.sigma * s * s;
    ${laminar ? "" : "next = mix(next, 3.0 * nu, sig);"}
  }
  ${laminar ? "" : `
  // Crevices are choked with slow air: thick enough to stay calm, and no slope to blend in.
  let tau0 = ${wall ? "max(0.5 + 3.0 * (nu + eddy(next, nu)), select(0.0, 0.65, crevice))" : "0.5 + 3.0 * (nu + eddy(next, nu))"};
  // A small Smagorinsky floor on the population stress, which also sees grid-scale modes.
  let norm = sqrt(2.0 * (xx * xx + yy * yy + zz * zz + 2.0 * (xy * xy + xz * xz + yz * yz)));
  let tau = 0.5 * (tau0 + sqrt(tau0 * tau0 + 18.0 * live.floor * norm / rho));
  // Near its least viscosity a collision pushes back against the diffusion that streaming brings, and too
  // hard a push makes waves grow. Shear reads twice here, from the populations and from the speeds around;
  // as a flux limiter would, the push takes the lesser, and nothing where the two disagree on its sign.
  let k = -2.0 / 3.0 * rho * tau;
  let t3 = (Sxx + Syy + Szz) / 3.0;
  let drawn = array<f32, 5>(k * (Sxx - t3), k * (Syy - t3), k * Sxy, k * Sxz, k * Syz);
  ${wall ? `if (slides) { xx = drawn[0]; yy = drawn[1]; xy = drawn[2]; xz = drawn[3]; yz = drawn[4]; }
  else if (!crevice) {` : "{"}
    xx = lesser(xx, drawn[0]); yy = lesser(yy, drawn[1]); xy = lesser(xy, drawn[2]); xz = lesser(xz, drawn[3]); yz = lesser(yz, drawn[4]);
  }`}
  let keep = (1.0 - 1.0 / tau) * (1.0 - sig);
  ${wall ? `if (record) {
    ${laminar ? "" : "if (slides) { next = wallNut; }"}
    let k = 6u * tag - 6u;
    loads[k] += force.x; loads[k + 1u] += force.y; loads[k + 2u] += force.z;
  }` : ""}
  // Rounding eddy viscosity up or down by chance keeps small steady changes to it alive.
  let chance = f32((bitcast<u32>(r) * 747796405u + (li ^ bitcast<u32>(u.x)) * 2891336453u) >> 8u) / 16777216.0;
  put(home, State(vec4f(mix(u, vec3f(live.uin, 0.0, 0.0), sig), r * (1.0 - sig)), keep * vec4f(xx, yy, xy, xz), keep * yz, next), chance);
}
`;
}

/** The state after collision that density, velocity and its gradient (columns d/dx_a) stand for. */
const drawnState = (laminar: boolean) => /* wgsl */ `
struct Drawn { x: State, tau: f32, shear: f32 };
fn drawn(m: vec4f, nut: f32, g: mat3x3f) -> Drawn {
  let nu = live.nu * L.scale;
  let xy = 0.5 * (g[0].y + g[1].x);
  let xz = 0.5 * (g[0].z + g[2].x);
  let yz = 0.5 * (g[1].z + g[2].y);
  let tr = (g[0].x + g[1].y + g[2].z) / 3.0;
  let shear = sqrt(2.0 * (g[0].x * g[0].x + g[1].y * g[1].y + g[2].z * g[2].z + 2.0 * (xy * xy + xz * xz + yz * yz)));
  let tau = 0.5 + 3.0 * ${laminar ? "nu" : "(nu + eddy(nut, nu) + live.floor * shear)"};
  let k = -2.0 / 3.0 * (1.0 + m.w) * (tau - 1.0);
  return Drawn(State(m, k * vec4f(g[0].x - tr, g[1].y - tr, xy, xz), k * yz, nut), tau, shear);
}`;

/** Everything around the step: start-up and the exchange between levels. */
export function sideShader(laminar: boolean) {
  return /* wgsl */ `
${common}
// The level the exchange reads from.
@group(1) @binding(1) var<uniform> F: Level;
struct Side { count: u32, blend: f32, done: u32, seed: u32, first: u32 };
// Set for the seams that have open air all round, which need not look for walls.
override clear = false;
@group(1) @binding(2) var<uniform> I: Side;
@group(1) @binding(3) var<storage, read> list: array<vec2u>;
fn placed(v: Level, n: u32) -> vec2u { return spotOf(v, n >> 6u, n & 63u, v.head); }
fn nutAt(at: vec2u) -> f32 { return unpackNut(cells[at.x + 2u * at.y]); }
${drawnState(laminar)}
// The same for a ghost. Its stress is held to what the cells it comes from hold themselves, with cells
// \`wide\` times as wide, so a seam cannot push harder than the air either side of it.
fn rebuild(m: vec4f, nut: f32, g: mat3x3f, held: vec4f, heldYz: f32, wide: f32) -> State {
  let d = drawn(m, nut, g);
  let s = d.x.s;
  ${laminar ? "let there = 3.0 * live.nu * F.scale - 0.5;" : "let there = 3.0 * (live.nu * F.scale + eddy(nut / wide, live.nu * F.scale) + live.floor * d.shear * wide) - 0.5;"}
  // With a relaxation time near one, those cells hold no stress to go by.
  if (abs(there) < 0.05) { return d.x; }
  let fit = (d.tau - 1.0) / (there * wide);
  return State(m, vec4f(lesser(fit * held.x, s.x), lesser(fit * held.y, s.y), lesser(fit * held.z, s.z), lesser(fit * held.w, s.w)), lesser(fit * heldYz, d.x.yz), nut);
}
// A cell of the level being read, \`by\` cells off cell n: whether it is open, its flow and its eddy viscosity.
struct Seen { open: bool, m: vec4f, nut: f32, s: vec4f, yz: f32 };
fn beside(n: u32, by: vec3i) -> Seen {
  let q = vec3i(vec3u(n & 3u, (n >> 2u) & 3u, (n >> 4u) & 3u)) + by;
  let step = q >> vec3u(2u);
  let e = near[around(n >> 6u) + u32(13 + step.x + 3 * step.y + 9 * step.z)];
  var c = u32(q.x & 3) + 4u * u32(q.y & 3) + 16u * u32(q.z & 3);
  var flip = vec4f(1.0);
  if ((e & ${MIRROR_Y}) != 0u) { c ^= 12u; flip.y = -1.0; }
  if ((e & ${MIRROR_Z}) != 0u) { c ^= 48u; flip.z = -1.0; }
  if (!clear && tagOf(e & ${ID}, c) == ${SOLID}) { return Seen(); }
  let at = spotOf(F, e & ${ID}, c, F.head);
  let w2 = cells[at.x + 2u * at.y]; let w4 = cells[at.x + 4u * at.y];
  return Seen(true, flowAt(at) * flip, unpackNut(w2), unpackStress(cells[at.x + 3u * at.y], w4) * vec4f(1.0, 1.0, flip.yz), unpackYz(w2, w4) * flip.y * flip.z);
}
const AXIS = array<vec3i, 3>(vec3i(1, 0, 0), vec3i(0, 1, 0), vec3i(0, 0, 1));
// Ghost cells of a finer level, interpolated from the parent in space, once for the two steps they serve.
// A blend b past 1 leans away from what the ghost held before, which puts it (b - 1) / b of a parent's step
// ahead: 4/3 meets the middle of the two, a quarter ahead, without holding a second state.
@compute @workgroup_size(64)
fn fill(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let i = I.first + (wg.x + wg.y * 32768u) * 64u + li;
  if (i >= I.first + I.count) { return; }
  let n = list[i].x;
  let p = list[i].y;
  let half = vec3u(n & 1u, (n >> 2u) & 1u, (n >> 4u) & 1u);
  let way = 2 * vec3i(half) - 1;
  var acc = vec4f(0.0);
  var held = vec4f(0.0);
  var heldYz = 0.0;
  var ns = 0.0;
  var wr = 0.0;
  var g = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
  // The ghost sits a quarter cell off its parent's centre. Walls slide, so a solid corner takes the
  // open ones' mean.
  var gap = vec3f(0.0);
  var here = Seen();
  var ahead: array<Seen, 3>;
  for (var k = 0u; k < 8u; k++) {
    let far = vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u);
    let v = beside(p, vec3i(far) * way);
    if (k == 0u) { here = v; } else if (k == 1u) { ahead[0] = v; } else if (k == 2u) { ahead[1] = v; } else if (k == 4u) { ahead[2] = v; }
    let w3 = mix(vec3f(0.75), vec3f(0.25), vec3f(far));
    let s = (2.0 * vec3f(far) - 1.0) * vec3f(way) * vec3f(w3.y * w3.z, w3.x * w3.z, w3.x * w3.y);
    if (!v.open) { gap += s; continue; }
    let w = w3.x * w3.y * w3.z;
    acc += w * v.m;
    ns += w * v.nut;
    held += w * v.s;
    heldYz += w * v.yz;
    wr += w;
    g[0] += s.x * v.m.xyz;
    g[1] += s.y * v.m.xyz;
    g[2] += s.z * v.m.xyz;
  }
  if (wr <= 0.0) { return; }
  acc /= wr;
  for (var a = 0; a < 3; a++) { g[a] += gap[a] * acc.xyz; }
  // A straight line between cells overshoots a curve, which would act as extra viscosity at every seam.
  // The bend along each axis, from the cell on the far side, takes that back out.
  for (var a = 0; a < 3; a++) {
    let behind = beside(p, -way * AXIS[a]);
    if (!behind.open || !here.open || !ahead[a].open) { continue; }
    let bend = ahead[a].m - 2.0 * here.m + behind.m;
    acc -= 3.0 / 32.0 * bend;
    g[a] -= 0.25 * f32(way[a]) * bend.xyz;
  }
  // One child cell is half a parent cell, so gradients halve and lattice viscosity doubles.
  var x = rebuild(acc, 2.0 * ns / wr, g * 0.5, held / wr, heldYz / wr, 2.0);
  let at = placed(L, n);
  if (I.blend != 1.0) {
    let last = cells[at.x + 4u * at.y];
    let was = unpackStress(cells[at.x + 3u * at.y], last);
    let wasYz = unpackYz(cells[at.x + 2u * at.y], last);
    x = State(mix(flowAt(at), x.m, I.blend), mix(was, x.s, I.blend), mix(wasYz, x.yz, I.blend), mix(nutAt(at), x.nut, I.blend));
  }
  put(at, x, 0.5);
}
// Ghost cells under a finer level, averaged from their eight children.
@compute @workgroup_size(64)
fn fold(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let i = I.first + (wg.x + wg.y * 32768u) * 64u + li;
  if (i >= I.first + I.count) { return; }
  let first = list[i].y;
  var us = vec4f(0.0);
  var held = vec4f(0.0);
  var heldYz = 0.0;
  var ns = 0.0;
  var cnt = 0.0;
  var gap = vec3f(0.0);
  var g = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
  for (var k = 0u; k < 8u; k++) {
    let o = vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u);
    let m = first + o.x + 4u * o.y + 16u * o.z;
    let s = 2.0 * vec3f(o) - 1.0;
    if (!clear && tagOf(m >> 6u, m & 63u) == ${SOLID}) { gap += s; continue; }
    let at = placed(F, m);
    let v = flowAt(at);
    us += v;
    let w2 = cells[at.x + 2u * at.y]; let w4 = cells[at.x + 4u * at.y];
    ns += unpackNut(w2);
    held += unpackStress(cells[at.x + 3u * at.y], w4);
    heldYz += unpackYz(w2, w4);
    cnt += 1.0;
    g[0] += s.x * v.xyz;
    g[1] += s.y * v.xyz;
    g[2] += s.z * v.xyz;
  }
  if (cnt == 0.0) { return; }
  us /= cnt;
  for (var a = 0; a < 3; a++) { g[a] += gap[a] * us.xyz; }
  // The mean of eight cells is not the value in their middle where the flow bends: the cells either side tell by how much.
  // Two of the four in a side's opposite corners have the same mean as all of them.
  if (cnt == 8.0) {
    let inside = us;
    for (var a = 0; a < 3; a++) {
      var bend = 8.0 * inside;
      var whole = true;
      for (var k = 0; k < 4; k++) {
        let side = k & 1;
        let o = select(vec3i(k >> 1u), vec3i(side), AXIS[a] == vec3i(1));
        let out = beside(first, o + (2 * side - 1) * AXIS[a]);
        whole = whole && out.open;
        bend -= 2.0 * out.m;
      }
      if (whole) { us += bend / 64.0; }
    }
  }
  put(placed(L, list[i].x), rebuild(us, 0.5 * ns / cnt, g * 0.5, held / cnt, heldYz / cnt, 0.5), 0.5);
}
// Every cell of a level starts as free stream; then the ghosts, which say for themselves whose they are.
@compute @workgroup_size(64)
fn start(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let b = L.first + wg.x + wg.y * 32768u;
  if (b >= L.first + I.count) { return; }
  put(spotOf(L, b, li, L.head), State(vec4f(live.uin, 0.0, 0.0, 0.0), vec4f(0.0), 0.0, 3.0 * live.nu * L.scale), 0.5);
}
@compute @workgroup_size(64)
fn settle(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let i = (wg.x + wg.y * 32768u) * 64u + li;
  if (i >= I.count) { return; }
  put(placed(L, list[i].x), State(vec4f(live.uin, 0.0, 0.0, 0.0), vec4f(0.0), 0.0, 3.0 * live.nu * L.scale), 0.5);
}
// Running mean of velocity and density in 16-bit fixed point, rounded up or down by chance so that small
// changes add up. Solid cells hold ${NONE}. Bricks come from a list, and the seams' ghosts follow them.
// A step may be part-way through the level: \`done\` bricks have moved.
@group(2) @binding(0) var<storage, read_write> mean: array<vec2u>;
@group(2) @binding(1) var<storage, read> shown: array<u32>;
fn blendIn(n: u32, x: vec4f) {
  let old = mean[n];
  let was = vec4f(vec4i(vec4u(old.x << 16u, old.x, old.y << 16u, old.y)) >> vec4u(16u));
  var h = (n ^ I.seed) * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  let chance = fract(vec4f(f32(h & 0xffffu), f32(h >> 16u), f32((h >> 8u) & 0xffffu), f32((h * 40503u) >> 16u)) / 65536.0);
  let now = vec4u(vec4i(clamp(floor(mix(was, x * 65534.0, I.blend) + chance), vec4f(-32767.0), vec4f(32767.0)))) & vec4u(0xffffu);
  mean[n] = vec2u(now.x | (now.y << 16u), now.z | (now.w << 16u));
}
@compute @workgroup_size(64)
fn average(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let k = I.first + wg.x + wg.y * 32768u;
  if (k >= I.first + I.count) { return; }
  let b = shown[k];
  let n = k * 64u + li;
  if (tagOf(b, li) == ${SOLID}) { mean[n] = vec2u(0u, ${NONE}); return; }
  blendIn(n, flowAt(spotOf(L, b, li, select(L.head, L.next, b - L.first < I.done))));
}
@compute @workgroup_size(64)
fn averageSeams(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let i = (wg.x + wg.y * 32768u) * 64u + li;
  if (i >= I.count) { return; }
  blendIn(I.first + i, flowAt(placed(L, list[i].x)));
}
`;
}

/**
 * Starts a grid from the flow another has solved. Each cell looks up its own place in the finest cells
 * the other has there and takes the flow between them. `was` says how the other's cells lie, and `map`
 * holds which brick solves each place, and the bits of every brick's open cells.
 */
export const inheritShader = (laminar: boolean) => /* wgsl */ `
${common}
struct Was { first: u32, own: u32, cap: u32, head: u32, lo: vec3i, base: u32, n: vec3i, at: u32 };
struct Other { shift: vec3f, ratio: f32, levels: u32, masks: u32, pace: f32, wave: f32, was: array<Was, 12> };
@group(1) @binding(1) var<uniform> O: Other;
@group(1) @binding(2) var<storage, read> old: array<u32>;
@group(1) @binding(3) var<storage, read> map: array<u32>;
${drawnState(laminar)}
const SHAKE = 0.05;
struct Took { m: vec4f, nut: f32, share: f32, g: mat3x3f };
// The flow at x, in cells of the other's level l, from the open cells it solves around there.
fn take(l: u32, x: vec3f) -> Took {
  let v = O.was[l];
  let base = floor(x);
  let t = x - base;
  var out = Took();
  var gap = vec3f(0.0);
  for (var k = 0u; k < 8u; k++) {
    let far = vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u);
    let c = vec3i(base) + vec3i(far);
    let w3 = mix(1.0 - t, t, vec3f(far));
    let s = (2.0 * vec3f(far) - 1.0) * vec3f(w3.y * w3.z, w3.x * w3.z, w3.x * w3.y);
    let b = (c >> vec3u(2u)) - v.lo;
    var id = -1;
    if (all(b >= vec3i(0)) && all(b < v.n)) { id = bitcast<i32>(map[v.at + u32(b.x + v.n.x * (b.y + v.n.y * b.z))]); }
    let i = u32(c.x & 3) + 4u * u32(c.y & 3) + 16u * u32(c.z & 3);
    if (id < 0 || ((map[O.masks + 2u * u32(id) + (i >> 5u)] >> (i & 31u)) & 1u) == 0u) { gap += s; continue; }
    let p = u32(id) - v.first + v.head;
    let n = (v.base + select(p, p - v.cap, p >= v.cap)) * ${64 * WORDS}u + i;
    let m = unpackFlow(old[n], old[n + 64u], old[n + 128u]);
    let w = w3.x * w3.y * w3.z;
    out.m += w * m;
    out.nut += w * unpackNut(old[n + 128u]);
    out.share += w;
    out.g[0] += s.x * m.xyz; out.g[1] += s.y * m.xyz; out.g[2] += s.z * m.xyz;
  }
  if (out.share > 0.0) {
    out.m /= out.share;
    out.nut /= out.share;
    for (var a = 0; a < 3; a++) { out.g[a] += gap[a] * out.m.xyz; }
  }
  return out;
}
@compute @workgroup_size(64)
fn inherit(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let b = L.first + wg.x + wg.y * 32768u;
  if (b >= L.first + L.own) { return; }
  let p = near[b * ${ROW}u + 27u];
  // This cell's middle, in the other's cells at its level 0.
  let x = (vec3f(vec3u(p & 4095u, (p >> 12u) & 1023u, p >> 22u) * 4u + vec3u(li & 3u, (li >> 2u) & 3u, li >> 4u)) + 0.5) * O.ratio / L.scale + O.shift;
  var best = Took();
  var wide = 1.0;
  for (var l = i32(O.levels) - 1; l >= 0; l--) {
    let scale = f32(1u << u32(l));
    let t = take(u32(l), x * scale - 0.5);
    if (t.share > best.share + 0.25) { best = t; wide = scale; }
    if (best.share > 0.5) { break; }
  }
  // Beyond the other's tunnel is the free stream. Air that opens where it had a wall starts at rest.
  let beyond = any(x < vec3f(0.0)) || any(x > 4.0 * vec3f(O.was[0].n));
  // Cells are \`size\` of the other's wide.
  let size = O.ratio * wide / L.scale;
  var m = best.m * vec4f(vec3f(O.pace), O.pace * O.pace);
  // A coarse grid can hold a wake dead even, and a finer one then waits tens of lengths for it to break.
  // Eddies about as wide as the body break it at once. They grow with what the body has taken from the
  // stream, so clean air stays clean.
  let turn = O.wave * x;
  m += vec4f(SHAKE * distance(m.xyz, vec3f(live.uin, 0.0, 0.0)) * (sin(turn.zxy) + cos(turn.yzx)), 0.0);
  if (beyond) { m = vec4f(live.uin, 0.0, 0.0, 0.0); best.nut = 3.0 * live.nu * L.scale * size / O.pace; best.g = mat3x3f(); }
  put(spotOf(L, b, li, L.head), drawn(m, best.nut * O.pace / size, best.g * (size * O.pace)).x, 0.5);
}
`;

export const reduceShader = /* wgsl */ `
@group(0) @binding(0) var<storage, read> near: array<u32>;
@group(0) @binding(1) var<storage, read> walls: array<u32>;
@group(0) @binding(2) var<storage, read_write> loads: array<f32>;
@group(0) @binding(3) var<storage, read_write> partial: array<vec4f>;
@group(0) @binding(4) var<storage, read> ranges: array<vec4u>;
var<workgroup> sf: array<vec4f, 128>;
var<workgroup> sm: array<vec4f, 128>;
// Sums record forces and moments over one part of one level, then clears them.
@compute @workgroup_size(128)
fn reduce(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let range = ranges[wg.y];
  var F = vec4f(0.0);
  var M = vec4f(0.0);
  var i = range.x + wg.x * 128u + li;
  loop {
    if (i >= range.y) { break; }
    let s = vec3f(loads[6u * i], loads[6u * i + 1u], loads[6u * i + 2u]);
    loads[6u * i] = 0.0; loads[6u * i + 1u] = 0.0; loads[6u * i + 2u] = 0.0;
    let w = i * ${WALL}u;
    let n = walls[w + 7u];
    let p = near[(n >> 6u) * ${ROW}u + 27u];
    let turned = unpack2x16snorm(walls[w + 5u]);
    let nrm = vec3f(unpack2x16snorm(walls[w + 4u]), turned.x);
    let at = vec3f(vec3u(p & 4095u, (p >> 12u) & 1023u, p >> 22u) * 4u + vec3u(n & 3u, (n >> 2u) & 3u, (n >> 4u) & 3u)) + 0.5 - 2.0 * turned.y * nrm;
    F += vec4f(s, 0.0);
    M += vec4f(cross(at, s), 0.0);
    i += 128u * range.z;
  }
  sf[li] = F;
  sm[li] = M;
  workgroupBarrier();
  for (var k = 64u; k > 0u; k >>= 1u) {
    if (li < k) { sf[li] += sf[li + k]; sm[li] += sm[li + k]; }
    workgroupBarrier();
  }
  if (li == 0u) {
    partial[(wg.y * range.z + wg.x) * 2u] = sf[0];
    partial[(wg.y * range.z + wg.x) * 2u + 1u] = sm[0];
  }
}
`;
