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
// Half floats lose small deviations to subnormals; store them scaled.
const SCALE = 4096;
// Bricks per dispatch.
export const SLICE = 4096;
const mirror = (q: number, ay: number, az: number) => Q.find(r => CX[r] === CX[q] && CY[r] === CY[q]! * ay && CZ[r] === CZ[q]! * az)!;

// Link arithmetic shared by every shader that walks bricks. `n` is brick * 64 + x + 4y + 16z.
const walk = /* wgsl */ `
fn brickPos(b: u32) -> vec3u {
  let p = near[b * 28u + 27u];
  return vec3u(p & 4095u, (p >> 12u) & 1023u, p >> 22u);
}
fn readVel(e: u32, c: u32) -> vec4f {
  var k = c;
  if ((e & ${MIRROR_Y}) != 0u) { k ^= 12u; }
  if ((e & ${MIRROR_Z}) != 0u) { k ^= 48u; }
  let i = 3u * ((e & ${ID}) * 64u + k);
  let a = unpack2x16float(velIn[i]);
  let b = unpack2x16float(velIn[i + 1u]);
  var v = vec4f(a, b.x, bitcast<f32>(velIn[i + 2u]));
  if ((e & ${MIRROR_Y}) != 0u) { v.y = -v.y; }
  if ((e & ${MIRROR_Z}) != 0u) { v.z = -v.z; }
  return v;
}
`;

// Deviatoric second-order Hermite contribution of direction q to a stress (xx..yz).
const hermite = (q: number) => {
  const c = [CX[q]!, CY[q]!, CZ[q]!];
  const terms = ["xx", "yy", "zz"].map((n, a) => `${c[a]! * c[a]! - 1 / 3} * ${n}`);
  for (const [n, a, b] of [["xy", 0, 1], ["xz", 0, 2], ["yz", 1, 2]] as const) if (c[a]! * c[b]!) terms.push(`${2 * c[a]! * c[b]!}.0 * ${n}`);
  return terms.join(" + ");
};
const along = (q: number, v: string) => [CX[q] ? `${CX[q]}.0 * ${v}.x` : "", CY[q] ? `${CY[q]}.0 * ${v}.y` : "", CZ[q] ? `${CZ[q]}.0 * ${v}.z` : ""].filter(Boolean).join(" + ") || "0.0";

// Spalart-Allmaras closure: eddy viscosity from the transported nut, in lattice units.
const closure = /* wgsl */ `
fn eddy(nut: f32, nu: f32) -> f32 {
  let x = nut / nu;
  let x3 = x * x * x;
  return nut * x3 / (x3 + 357.911);
}
`;

/**
 * One collide-and-stream over a level's bricks. Wall bricks add links, records and mirrors.
 *
 * Populations stream in place (the AA pattern of Bailey et al. 2009). Even steps pull what
 * neighbours sent and leave their own in the very slots they emptied, which are the neighbours'.
 * Odd steps find everything at home, reversed, and put it back the usual way round. Each slot is
 * touched by one cell a step, so one copy is enough.
 */
export function stepShader(f16: boolean, wall: boolean, home: boolean) {
  const T = f16 ? "f16" : "f32";
  // Source brick entry and cell for a pull from x - c.
  const code = (q: number, s: number) => `kx[${1 - s * CX[q]!}] + ky[${1 - s * CY[q]!}] + kz[${1 - s * CZ[q]!}]`;
  const spot = (q: number, s: number) => `px[${1 - s * CX[q]!}] + py[${1 - s * CY[q]!}] + pz[${1 - s * CZ[q]!}]`;
  const pop = (b: string, q: number, c: string) => `f32(pops[(${b} * 19u + ${q}u) * 64u + ${c}]) * ${1 / SCALE}`;
  const flips = [[-1, 1, MIRROR_Y], [1, -1, MIRROR_Z], [-1, -1, "0xc0000000u"]] as const;
  // Runs `act` with the brick, direction and cell of population k across a link, mirrored if need be.
  const across = (q: number, k: number, act: (b: string, q: number, c: string) => string) =>
    [
      `if (e < ${MIRROR_Y}) { ${act("e", k, "c")} }`,
      ...flips
        .filter(([y, z]) => (y > 0 || CY[q]) && (z > 0 || CZ[q]))
        .map(([y, z, bits]) => `else if ((e & 0xc0000000u) == ${bits}) { ${act(`(e & ${ID})`, mirror(k, y, z), `(c ^ ${(y < 0 ? 12 : 0) + (z < 0 ? 48 : 0)}u)`)} }`),
    ].join(" ");
  const pull = Q.slice(1)
    .map(q => {
      const o = opp(q);
      const plain = `let e = near[at + ${code(q, 1)}]; let c = ${spot(q, 1)};`;
      if (!wall) return home ? `f[${q}] = ${pop("b", o, "li")};` : `{ ${plain} f[${q}] = ${pop("e", q, "c")}; }`;
      return `{
  var v: f32;
  if ((links & ${1 << (q - 1)}u) != 0u) {
    let out = ${pop("b", o, "li")};
    v = out + ${6 * W[q]!} * (${along(q, "body")});
    force -= (out + v) * vec3f(${CX[q]}.0, ${CY[q]}.0, ${CZ[q]}.0) + (out - v) * body;
  } else {
    ${home ? `v = ${pop("b", o, "li")};` : `${plain} ${across(q, q, (b, k, c) => `v = ${pop(b, k, c)};`)}`}
  }
  f[${q}] = v;
}`;
    })
    .join("\n");
  const push = (q: number) => {
    const put = (b: string, k: number, c: string) => `pops[(${b} * 19u + ${k}u) * 64u + ${c}] = sent;`;
    if (home || !q) return put("b", q, "li");
    const o = opp(q),
      there = `let e = near[at + ${code(q, -1)}]; let c = ${spot(q, -1)};`;
    // What heads into a wall stays, for this cell to meet again.
    return wall ? `if ((links & ${1 << (o - 1)}u) != 0u) { ${put("b", q, "li")} } else { ${there} ${across(q, o, put)} }` : `${there} ${put("e", o, "c")}`;
  };
  const axis = (a: number, sign: number) => {
    const q = 1 + 2 * a + (sign > 0 ? 0 : 1);
    const get = `{ let e = near[at + ${code(q, -1)}]; let c = ${spot(q, -1)};`;
    const into = `${sign > 0 ? "hi" : "lo"}[${a}]`;
    return wall ? `if ((links & ${1 << (opp(q) - 1)}u) == 0u) ${get} if (cell[(e & ${ID}) * 64u + c] != ${SOLID}) { ${into} = readVel(e, c); ${sign > 0 ? "hi" : "lo"}R[${a}] = density(e, c); ${sign > 0 ? "hi" : "lo"}Solid[${a}] = false; } }` : `${get} ${into} = readVel(e, c); }`;
  };
  return /* wgsl */ `
${f16 ? "enable f16;" : ""}
struct Params {
  first: u32, count: u32, X: u32, Y: u32,
  Z: u32, ground: u32, inlet: f32, outlet: f32,
  band: f32, nu: f32, uin: f32, sigma: f32,
  hybrid: f32, cs2: f32, free: f32, desk: f32,
  rest: f32,
};
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(2) var<storage, read_write> pops: array<${T}>;
@group(0) @binding(3) var<storage, read> cell: array<u32>;
@group(0) @binding(4) var<storage, read> near: array<u32>;
@group(0) @binding(5) var<storage, read> velIn: array<u32>;
@group(0) @binding(6) var<storage, read_write> velOut: array<u32>;
${wall ? `@group(0) @binding(7) var<storage, read> walls: array<u32>;\n@group(0) @binding(8) var<storage, read_write> state: array<vec4f>;` : ""}
${walk}
${closure}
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
${wall ? `// Velocity and density off this cell's centre, from the open cells around that point.
// p averages the cells clear of any wall, clear is their share.
struct Probe { v: vec3f, share: f32, p: f32, clear: f32 };
fn density(e: u32, c: u32) -> f32 {
  var k = c;
  if ((e & ${MIRROR_Y}) != 0u) { k ^= 12u; }
  if ((e & ${MIRROR_Z}) != 0u) { k ^= 48u; }
  return unpack2x16float(velIn[3u * ((e & ${ID}) * 64u + k) + 1u]).y;
}
fn probe(at: u32, l: vec3u, off: vec3f) -> Probe {
  let p = vec3f(l) + off;
  let base = floor(p);
  let t = p - base;
  var out = Probe();
  for (var k = 0u; k < 8u; k++) {
    let far = vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u);
    let q = vec3i(base) + vec3i(far);
    let s = q >> vec3u(2u);
    let e = near[at + u32(13 + s.x + 3 * s.y + 9 * s.z)];
    let c = u32(q.x & 3) + 4u * u32(q.y & 3) + 16u * u32(q.z & 3);
    var own = c;
    if ((e & ${MIRROR_Y}) != 0u) { own ^= 12u; }
    if ((e & ${MIRROR_Z}) != 0u) { own ^= 48u; }
    let tag = cell[(e & ${ID}) * 64u + own];
    if (tag == ${SOLID}) { continue; }
    let w3 = mix(1.0 - t, t, vec3f(far));
    let w = w3.x * w3.y * w3.z;
    out.v += w * readVel(e, c).xyz;
    out.share += w;
    if (tag == 0u || tag >= ${DIST}) { out.p += w * density(e, c); out.clear += w; }
  }
  out.v /= max(out.share, 1e-6);
  out.p /= max(out.clear, 1e-6);
  return out;
}` : ""}
@compute @workgroup_size(64)
fn step(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let job = wg.x + wg.y * 32768u;
  if (job >= P.count) { return; }
  // The bricks to step are listed after the neighbour table.
  let b = near[P.first + job];
  let n = b * 64u + li;
  let tag = cell[n];
  ${wall ? `if (tag >= ${GHOST}) { return; }` : ""}
  let at = b * 28u;
  let lx = li & 3u; let ly = (li >> 2u) & 3u; let lz = li >> 4u;
  // Per axis: neighbour-table slot and wrapped coordinate one cell back, here and one ahead.
  let kx = array<u32, 3>(select(1u, 0u, lx == 0u), 1u, select(1u, 2u, lx == 3u));
  let ky = array<u32, 3>(select(3u, 0u, ly == 0u), 3u, select(3u, 6u, ly == 3u));
  let kz = array<u32, 3>(select(9u, 0u, lz == 0u), 9u, select(9u, 18u, lz == 3u));
  let px = array<u32, 3>((lx + 3u) & 3u, lx, (lx + 1u) & 3u);
  let py = array<u32, 3>(4u * ((ly + 3u) & 3u), 4u * ly, 4u * ((ly + 1u) & 3u));
  let pz = array<u32, 3>(16u * ((lz + 3u) & 3u), 16u * lz, 16u * ((lz + 1u) & 3u));
  var f: array<f32, 19>;
  f[0] = ${pop("b", 0, "li")};
  ${wall ? `
  var links = 0u;
  var body = vec3f(0.0);
  var force = vec3f(0.0);
  let record = tag > 0u && tag < ${DIST};
  let w = (tag - 1u) * 16u;
  var nrm = vec3f(0.0);
  var along = vec3f(0.0);
  var stress = 0.0;
  var goal = vec3f(0.0);
  var open = 0.0;
  var clear = 0.0;
  var wallNut = 0.0;
  var slides = false;
  var far = Probe();
  var crevice = false;
  if (record) {
    links = walls[w];
    // Walls start out moving with the air and are brought to their own speed, so nothing jolts.
    body = mix(vec3f(P.uin, 0.0, 0.0), vec3f(bitcast<f32>(walls[w + 10u]), bitcast<f32>(walls[w + 11u]), bitcast<f32>(walls[w + 12u])), P.rest);
    nrm = vec3f(bitcast<f32>(walls[w + 6u]), bitcast<f32>(walls[w + 7u]), bitcast<f32>(walls[w + 8u]));
    far = probe(at, vec3u(lx, ly, lz), 2.0 * nrm);
    // Slots with no open cell in reach just grip.
    crevice = walls[w + 15u] != 1u || far.clear <= 0.05;
    slides = !crevice && far.share > 0.5;
  }` : ""}
  // Velocity and eddy-viscosity gradients from the previous step.
  let me = readVel(b, li);
  let past = me;
  var lo = array<vec4f, 3>(past, past, past);
  var hi = lo;
  ${wall ? "var loSolid = array<bool, 3>(true, true, true); var hiSolid = loSolid; let meR = density(b, li); var loR = vec3f(0.0); var hiR = vec3f(0.0);" : ""}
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
  let gz = 0.5 * (hi[2].xyz - lo[2].xyz);
  ${wall ? `if (slides) {
    let h = bitcast<f32>(walls[w + 9u]);
    // A cell stands for the mean over its height, however close its centre is to the wall.
    let tall = max(h, 0.5);
    let rel = far.v - body;
    let rise = dot(rel, nrm);
    let t = rel - rise * nrm;
    let up = max(length(t), 1e-7);
    along = t / up;
    open = far.p;
    // Walls square to the grid have no steps to disturb the pressure.
    clear = select(far.clear, 0.0, max(abs(nrm.x), max(abs(nrm.y), abs(nrm.z))) > 0.9999);
    // Thin boundary-layer equation: the pressure gradient along the wall adds to the shear with
    // height, on top of the law of the wall. Rising pressure slows the lowest air until it stalls.
    let top = tall + 2.0;
    var ut = wallLaw(up, top, P.nu);
    // The layer answers over its own turnover time, so passing sound leaves it alone.
    let k = 2u * tag - 1u;
    let slope = mix(state[k].xyz, rise3 / 3.0, 0.41 * ut / top);
    state[k] = vec4f(slope, 0.0);
    // Inertia carries the share (u / U)^2 of it: all of it while the air keeps to the law.
    let pace = dot(me.xyz - body, along) * profile(ut * top / P.nu) / (up * profile(ut * tall / P.nu));
    let rate = dot(slope, along) * (1.0 - clamp(pace * abs(pace), 0.0, 1.0));
    let mix2 = 0.41 * sqrt(ut * ut + abs(rate) * top);
    let lag = clamp(rate * top / mix2, -0.5 * up, up);
    let law = up - lag;
    ut = wallLaw(max(abs(law), 1e-7), top, P.nu);
    let slow = law * profile(ut * tall / P.nu) / profile(ut * top / P.nu) + lag * tall / top;
    // That profile holds where the turbulent layer reaches the probe, judged by the thickness of
    // one that has run this far from where air met the surface. Under a thinner layer this cell
    // keeps more of its own speed, with only friction to slow it.
    let run = max(bitcast<f32>(walls[w + 1u]), 1.0);
    let edge = 0.37 * run * pow(up * run / P.nu, -0.2);
    let pick = mix(clamp(dot(me.xyz - body, along), slow, max(up, slow)), slow, min(edge / top, 1.0));
    goal = body + rise * h / (h + 2.0) * nrm + pick * along;
    // In the log layer the Spalart-Allmaras variable is kappa * u_tau * y.
    wallNut = 0.41 * ut * tall;
    stress = sign(law) * ut * ut * bitcast<f32>(walls[w + 14u]);
  }` : ""}
  ${pull}
  ${wall ? `if (slides) {
    force = stress * along;
    // Populations the wall hides come from their opposites and the velocity the wall law asks for.
    ${Q.slice(1).map(q => `if ((links & ${1 << (q - 1)}u) != 0u) {
      if ((links & ${1 << (opp(q) - 1)}u) != 0u) { f[${q}] = ${W[q]!} * (density(b, li) + 3.0 * (${along(q, "goal")})); }
      else { f[${q}] = f[${opp(q)}] + ${6 * W[q]!} * (${along(q, "goal")}); }
    }`).join("\n    ")}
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
  ${wall ? "var" : "let"} rho = 1.0 + r;
  ${wall ? `var u = j / rho;
  if (slides) {
    // The cell keeps the momentum it has, less the wall's friction.
    u -= stress * along;
  }` : "let u = j / rho;"}
  // Non-equilibrium stress without its trace; the bulk part relaxes in one step.
  xx -= r / 3.0 + rho * u.x * u.x; yy -= r / 3.0 + rho * u.y * u.y; zz -= r / 3.0 + rho * u.z * u.z;
  xy -= rho * u.x * u.y; xz -= rho * u.x * u.z; yz -= rho * u.y * u.z;
  let tr = (xx + yy + zz) / 3.0;
  xx -= tr; yy -= tr; zz -= tr;

  let Sxx = gx.x; let Syy = gy.y; let Szz = gz.z;
  let Sxy = 0.5 * (gx.y + gy.x); let Sxz = 0.5 * (gx.z + gz.x); let Syz = 0.5 * (gy.z + gz.y);

  ${wall ? `var felt = r;
  if (slides) {
    // Pressure at the wall comes from the open cells above it, less what turns the flow along it.
    // Slots too narrow to hold open cells keep the pressure their own air makes.
    let turn = -3.0 * dot(me.x * gx + me.y * gy + me.z * gz, nrm);
    felt = mix(r, open - 2.0 * turn, clear) - bitcast<f32>(walls[w + 9u]) * turn;
    ${Q.slice(1).map(q => `if ((links & ${1 << (q - 1)}u) != 0u) { force -= ${2 * W[q]!} * felt * vec3f(${CX[q]}.0, ${CY[q]}.0, ${CZ[q]}.0); }`).join("\n    ")}
  }
  // What the model's own area adds to the area these links stand for.
  if (record) { force -= felt / 3.0 * vec3f(bitcast<f32>(walls[w + 2u]), bitcast<f32>(walls[w + 3u]), bitcast<f32>(walls[w + 4u])); }` : ""}
  // Wall distance in cells, the road included.
  var dist = 1e4;
  ${wall ? `if (record) { dist = max(bitcast<f32>(walls[w + 9u]), 0.5); } else ` : ""}if (tag >= ${DIST}) { dist = f32(tag & 0x7fffffffu) / 4096.0; }
  let cy = f32(((near[at + 27u] >> 12u) & 1023u) * 4u + ly) + 0.5;
  if (P.ground != 0u) { dist = min(dist, cy); }

  // Spalart-Allmaras, delayed detached-eddy form, with production damped where rotation
  // outweighs strain so vortex cores survive.
  let nut = max(me.w, 0.0);
  let nt0 = eddy(nut, P.nu);
  let spin = sqrt(dot(vec3f(gy.z - gz.y, gz.x - gx.z, gx.y - gy.x), vec3f(gy.z - gz.y, gz.x - gx.z, gx.y - gy.x)));
  let strain = sqrt(2.0 * (Sxx * Sxx + Syy * Syy + Szz * Szz + 2.0 * (Sxy * Sxy + Sxz * Sxz + Syz * Syz)));
  let all = sqrt(dot(gx, gx) + dot(gy, gy) + dot(gz, gz));
  let k2d2 = 0.1681 * dist * dist;
  let rd = min((nt0 + P.nu) / (max(all, 1e-7) * k2d2), 10.0);
  let shield = 1.0 - tanh(512.0 * rd * rd * rd);
  let len = dist - shield * max(0.0, dist - P.desk);
  let k2l2 = 0.1681 * len * len;
  let chi = nut / P.nu;
  let fv1 = chi * chi * chi / (chi * chi * chi + 357.911);
  let fv2 = 1.0 - chi / (1.0 + chi * fv1);
  let turn = max(spin + 2.0 * min(0.0, strain - spin), 0.0);
  let Sm = max(turn + nut * fv2 / k2l2, 0.3 * turn + 1e-9);
  let rr = min(nut / (Sm * k2l2), 10.0);
  let g6 = rr + 0.3 * (pow(rr, 6.0) - rr);
  let fw = g6 * pow(65.0 / (pow(g6, 6.0) + 64.0), 1.0 / 6.0);
  var carry = 0.0;
  var gn = vec3f(0.0);
  var lap = 0.0;
  let v = me.xyz;
  ${[0, 1, 2].map(a => `{
    let below = nut - lo[${a}].w; let above = hi[${a}].w - nut;
    gn[${a}] = 0.5 * (above + below); lap += above - below;
    carry += select(sweep(v[${a}], above, below), sweep(v[${a}], below, above), v[${a}] > 0.0);
  }`).join("\n  ")}
  var next = nut - carry + 0.1355 * Sm * nut - 3.2391 * fw * nut * nut / (len * len) + 1.5 * ((P.nu + nut) * lap + 1.622 * dot(gn, gn));
  next = clamp(next, 0.0, 0.2);

  // Sponges at the inlet, outlet and far sides ease the flow back to the free stream.
  var sig = 0.0;
  if (P.sigma > 0.0) {
    let g = vec3f(brickPos(b) * 4u + vec3u(lx, ly, lz)) + 0.5;
    var s = max((P.inlet - g.x) / P.inlet, (g.x - (f32(P.X) - P.outlet)) / P.outlet);
    s = max(s, (g.y - (f32(P.Y) - P.band)) / P.band);
    s = max(s, (g.z - (f32(P.Z) - P.band)) / P.band);
    if (P.ground == 0u) { s = max(s, (P.band - g.y) / P.band); }
    s = clamp(s, 0.0, 1.0);
    sig = P.sigma * s * s;
    next = mix(next, P.free, sig);
  }

  let nt = eddy(next, P.nu);
  ${wall ? `// Crevices are choked with slow air: thick enough to stay calm, and no slope to blend in.
` : ""}
  let tau0 = ${wall ? "max(0.5 + 3.0 * (P.nu + nt), select(0.0, 0.65, crevice))" : "0.5 + 3.0 * (P.nu + nt)"};
  // A small Smagorinsky floor on the population stress, which also sees grid-scale modes.
  let norm = sqrt(2.0 * (xx * xx + yy * yy + zz * zz + 2.0 * (xy * xy + xz * xz + yz * yz)));
  let tau = 0.5 * (tau0 + sqrt(tau0 * tau0 + 18.0 * P.cs2 * norm / rho));
  // Hybrid regularisation: blend in the finite-difference strain so grid-scale shear dissipates.
  let hs = ${wall ? "select(select(P.hybrid, 1.0, crevice), 0.0, slides)" : "P.hybrid"};
  {
    let k = -2.0 / 3.0 * rho * tau * (1.0 - hs);
    let t3 = (Sxx + Syy + Szz) / 3.0;
    xx = hs * xx + k * (Sxx - t3); yy = hs * yy + k * (Syy - t3); zz = hs * zz + k * (Szz - t3);
    xy = hs * xy + k * Sxy; xz = hs * xz + k * Sxz; yz = hs * yz + k * Syz;
  }
  let keep = 1.0 - 1.0 / tau;
  let usq = 1.5 * dot(u, u);
  let ut2 = 1.5 * P.uin * P.uin;
  ${Q.map(
    q =>
      `{ let cu = ${along(q, "u")}; let ct = ${CX[q]}.0 * P.uin; let el = ${W[q]} * (r + rho * (3.0 * cu + 4.5 * cu * cu - usq)); let eb = mix(el, ${W[q]} * (3.0 * ct + 4.5 * ct * ct - ut2), sig); let sent = ${T}(${SCALE}.0 * (eb + keep * ${4.5 * W[q]!} * (${hermite(q)}))); ${push(q)} }`,
  ).join("\n  ")}
  ${wall ? `
  if (record) {
    if (slides) { next = wallNut; }
    state[2u * tag - 2u] += vec4f(force, 1.0);
  }` : ""}
  velOut[3u * n] = pack2x16float(u.xy);
  velOut[3u * n + 1u] = pack2x16float(vec2f(u.z, r));
  velOut[3u * n + 2u] = bitcast<u32>(next);
}
`;
}

/** Everything around the step: end faces, start-up, level exchange and load sums. */
export function sideShader(f16: boolean) {
  const T = f16 ? "f16" : "f32";
  const vec = (list: number[]) => list.map(q => `vec3i(${CX[q]}, ${CY[q]}, ${CZ[q]})`).join(", ");
  return /* wgsl */ `
${f16 ? "enable f16;" : ""}
struct Side { count: u32, first: u32, now: u32, into: u32, alpha: f32, nu: f32, cs2: f32, uin: f32, gain: f32, free: f32, a: f32, b: f32 };
@group(0) @binding(0) var<uniform> I: Side;
@group(0) @binding(2) var<storage, read_write> pops: array<${T}>;
@group(0) @binding(3) var<storage, read> cell: array<u32>;
@group(0) @binding(4) var<storage, read> near: array<u32>;
@group(0) @binding(7) var<storage, read> walls: array<u32>;
@group(0) @binding(5) var<storage, read_write> velA: array<u32>;
@group(0) @binding(6) var<storage, read_write> velB: array<u32>;
@group(0) @binding(9) var<storage, read> list: array<vec2u>;
${closure}
struct M { v: vec4f, nut: f32 };
fn unpackM(a: u32, b: u32, c: u32) -> M { return M(vec4f(unpack2x16float(a), unpack2x16float(b)), bitcast<f32>(c)); }
fn fetch(which: u32, n: u32) -> M {
  if (which == 0u) { return unpackM(velA[3u * n], velA[3u * n + 1u], velA[3u * n + 2u]); }
  return unpackM(velB[3u * n], velB[3u * n + 1u], velB[3u * n + 2u]);
}
fn store(which: u32, n: u32, m: M) {
  let a = pack2x16float(m.v.xy);
  let b = pack2x16float(m.v.zw);
  let c = bitcast<u32>(m.nut);
  if (which == 0u) { velA[3u * n] = a; velA[3u * n + 1u] = b; velA[3u * n + 2u] = c; }
  else { velB[3u * n] = a; velB[3u * n + 1u] = b; velB[3u * n + 2u] = c; }
}
const C = array<vec3i, 19>(${vec(Q)});
// Directions seen as they are, then with y, z and both reversed.
const TURN = array<u32, 76>(${[[1, 1], [-1, 1], [1, -1], [-1, -1]].flatMap(([y, z]) => Q.map(q => `${mirror(q, y!, z!)}u`)).join(", ")});
fn slot(n: u32, q: u32) -> u32 { return ((n >> 6u) * 19u + q) * 64u + (n & 63u); }
fn back(q: u32) -> u32 { return select(((q - 1u) ^ 1u) + 1u, 0u, q == 0u); }
fn hidden(n: u32, q: u32) -> bool {
  let tag = cell[n];
  return tag > 0u && tag < ${DIST} && (walls[(tag - 1u) * 16u] & (1u << (q - 1u))) != 0u;
}
// The cell over the link along q and, in the top bits, how it is mirrored.
fn over(n: u32, q: u32) -> vec2u {
  let p = vec3i(vec3u(n & 3u, (n >> 2u) & 3u, (n >> 4u) & 3u)) + C[q];
  let s = p >> vec3u(2u);
  let e = near[(n >> 6u) * 28u + u32(13 + s.x + 3 * s.y + 9 * s.z)];
  let c = u32(p.x & 3) + 4u * u32(p.y & 3) + 16u * u32(p.z & 3);
  let way = e >> 30u;
  return vec2u((e & ${ID}) * 64u + (c ^ (12u * (way & 1u) + 48u * (way >> 1u))), way * 19u);
}
// What cell n sends along q, stored where the level's next step looks for it.
fn send(n: u32, q: u32, v: f32) {
  let x = ${T}(${SCALE}.0 * v);
  if (I.into == 0u || q == 0u) { pops[slot(n, q)] = x; return; }
  let to = over(n, q);
  if (cell[to.x] >= ${GHOST} || hidden(to.x, TURN[to.y + q])) { return; }
  pops[slot(to.x, TURN[to.y + back(q)])] = x;
}
fn sent(n: u32, q: u32) -> f32 {
  var i = slot(n, q);
  if (I.into != 0u && q != 0u && !hidden(n, back(q))) {
    let to = over(n, q);
    i = slot(to.x, TURN[to.y + back(q)]);
  }
  return f32(pops[i]) * ${1 / SCALE};
}
// Post-collision populations from density, velocity and velocity gradient (columns d/dx_a).
fn rebuild(n: u32, m: M, g: mat3x3f) {
  let u = m.v.xyz;
  let r = m.v.w;
  let rho = 1.0 + r;
  var xx = g[0].x; var yy = g[1].y; var zz = g[2].z;
  let xy = 0.5 * (g[0].y + g[1].x);
  let xz = 0.5 * (g[0].z + g[2].x);
  let yz = 0.5 * (g[1].z + g[2].y);
  let S = sqrt(2.0 * (xx * xx + yy * yy + zz * zz + 2.0 * (xy * xy + xz * xz + yz * yz)));
  let tr = (xx + yy + zz) / 3.0;
  xx -= tr; yy -= tr; zz -= tr;
  let tau = 0.5 + 3.0 * (I.nu + eddy(m.nut, I.nu) + I.cs2 * S);
  let k = -3.0 * rho * (tau - 1.0);
  let usq = 1.5 * dot(u, u);
  ${Q.map(q => `{ let cu = ${along(q, "u")}; send(n, ${q}u, ${W[q]} * (r + rho * (3.0 * cu + 4.5 * cu * cu - usq) + k * (${hermite(q)}))); }`).join("\n  ")}
}
// Ghost cells of a finer level, interpolated from the parent in space and time.
@compute @workgroup_size(64)
fn fill(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let i = (wg.x + wg.y * 32768u) * 64u + li;
  if (i >= I.count) { return; }
  let n = list[i].x;
  let p = list[i].y;
  let half = vec3u(n & 1u, (n >> 2u) & 1u, (n >> 4u) & 1u);
  let c = vec3i(vec3u(p & 3u, (p >> 2u) & 3u, (p >> 4u) & 3u));
  let b = p >> 6u;
  var acc = vec3f(0.0);
  var rs = 0.0;
  var ns = 0.0;
  var wr = 0.0;
  var g = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
  // The ghost sits a quarter cell off its parent's centre. Walls slide, so a solid corner takes the
  // open ones' mean.
  var gap = vec3f(0.0);
  for (var k = 0u; k < 8u; k++) {
    let far = vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u);
    let q = c + vec3i(far) * (2 * vec3i(half) - 1);
    let step = vec3i(q >> vec3u(2u));
    let slot = u32(13 + step.x + 3 * step.y + 9 * step.z);
    let e = near[b * 28u + slot];
    var loc = u32(q.x & 3) + 4u * u32(q.y & 3) + 16u * u32(q.z & 3);
    var flip = vec3f(1.0);
    if ((e & ${MIRROR_Y}) != 0u) { loc ^= 12u; flip.y = -1.0; }
    if ((e & ${MIRROR_Z}) != 0u) { loc ^= 48u; flip.z = -1.0; }
    let m = (e & ${ID}) * 64u + loc;
    let w3 = mix(vec3f(0.75), vec3f(0.25), vec3f(far));
    let s = (2.0 * vec3f(far) - 1.0) * (2.0 * vec3f(half) - 1.0) * vec3f(w3.y * w3.z, w3.x * w3.z, w3.x * w3.y);
    if (cell[m] == ${SOLID}) { gap += s; continue; }
    let old = fetch(1u - I.now, m);
    let new_ = fetch(I.now, m);
    let v = mix(old.v, new_.v, I.alpha) * vec4f(flip, 1.0);
    let w = w3.x * w3.y * w3.z;
    acc += w * v.xyz;
    rs += w * v.w;
    ns += w * mix(old.nut, new_.nut, I.alpha);
    wr += w;
    g[0] += s.x * v.xyz;
    g[1] += s.y * v.xyz;
    g[2] += s.z * v.xyz;
  }
  if (wr <= 0.0) { return; }
  acc /= wr;
  for (var a = 0; a < 3; a++) { g[a] += gap[a] * acc; }
  // One child cell is half a parent cell, so gradients halve and lattice viscosity doubles.
  let m = M(vec4f(acc, rs / wr), 2.0 * ns / wr);
  rebuild(n, m, g * 0.5);
  store(I.into, n, m);
}
// Ghost cells under a finer level, averaged from their eight children.
@compute @workgroup_size(64)
fn fold(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let i = (wg.x + wg.y * 32768u) * 64u + li;
  if (i >= I.count) { return; }
  let n = list[i].x;
  let first = list[i].y;
  var us = vec3f(0.0);
  var rs = 0.0;
  var ns = 0.0;
  var cnt = 0.0;
  var gap = vec3f(0.0);
  var g = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
  for (var k = 0u; k < 8u; k++) {
    let o = vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u);
    let m = first + o.x + 4u * o.y + 16u * o.z;
    let s = 2.0 * vec3f(o) - 1.0;
    if (cell[m] == ${SOLID}) { gap += s; continue; }
    let v = fetch(I.now, m);
    us += v.v.xyz;
    rs += v.v.w;
    ns += v.nut;
    cnt += 1.0;
    g[0] += s.x * v.v.xyz;
    g[1] += s.y * v.v.xyz;
    g[2] += s.z * v.v.xyz;
  }
  if (cnt == 0.0) { return; }
  us /= cnt;
  for (var a = 0; a < 3; a++) { g[a] += gap[a] * us; }
  let m = M(vec4f(us, rs / cnt), 0.5 * ns / cnt);
  rebuild(n, m, g * 0.5);
  store(I.into, n, m);
}
// Velocity inlet and pressure outlet, both carrying the non-equilibrium part across.
@compute @workgroup_size(64)
fn ends(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let i = (wg.x + wg.y * 32768u) * 64u + li;
  if (i >= I.count) { return; }
  let n = list[i].x;
  let outlet = (list[i].y & 0x80000000u) != 0u;
  let m = list[i].y & 0x7fffffffu;
  if (cell[m] == ${SOLID}) { return; }
  var f: array<f32, 19>;
  for (var q = 0u; q < 19u; q++) { f[q] = sent(m, q); }
  let inner = fetch(I.into, m);
  let r = inner.v.w;
  let u = inner.v.xyz;
  let R = select(r, 0.0, outlet);
  let U = select(vec3f(I.uin, 0.0, 0.0), u, outlet);
  let d0 = 1.5 * dot(u, u);
  let d1 = 1.5 * dot(U, U);
  // Only what heads into the box is ever read.
  ${Q.filter(q => CX[q])
    .map(q => `if (outlet == ${CX[q]! < 0}) { let a = ${along(q, "U")}; let c = ${along(q, "u")}; send(n, ${q}u, f[${q}] + ${W[q]} * (R - r + (1.0 + R) * (3.0 * a + 4.5 * a * a - d1) - (1.0 + r) * (3.0 * c + 4.5 * c * c - d0))); }`)
    .join("\n  ")}
  store(I.into, n, M(vec4f(U, R), select(I.free, inner.nut, outlet)));
}
@compute @workgroup_size(64)
fn start(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let b = I.first + wg.x + wg.y * 32768u;
  if (b >= I.first + I.count) { return; }
  let n = b * 64u + li;
  let solid = cell[n] == ${SOLID};
  // Solid cells keep density deviation -1 as a marker for whoever reads the fields.
  let m = M(vec4f(select(I.uin, 0.0, solid), 0.0, 0.0, select(0.0, -1.0, solid)), select(I.free, 0.0, solid));
  store(0u, n, m);
  store(1u, n, m);
  let u = m.v.x;
  ${Q.map(q => `pops[slot(n, ${q}u)] = select(${T}(${SCALE * W[q]!} * (${3 * CX[q]!}.0 * u + ${4.5 * CX[q]! ** 2 - 1.5} * u * u)), ${T}(0.0), solid);`).join("\n  ")}
}
`;
}

export const reduceShader = /* wgsl */ `
@group(0) @binding(0) var<storage, read> near: array<u32>;
@group(0) @binding(1) var<storage, read> walls: array<u32>;
@group(0) @binding(2) var<storage, read_write> state: array<vec4f>;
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
    let s = state[2u * i];
    state[2u * i] = vec4f(0.0);
    let w = i * 16u;
    let n = walls[w + 13u];
    let p = near[(n >> 6u) * 28u + 27u];
    let nrm = vec3f(bitcast<f32>(walls[w + 6u]), bitcast<f32>(walls[w + 7u]), bitcast<f32>(walls[w + 8u]));
    let at = vec3f(vec3u(p & 4095u, (p >> 12u) & 1023u, p >> 22u) * 4u + vec3u(n & 3u, (n >> 2u) & 3u, (n >> 4u) & 3u)) + 0.5 - bitcast<f32>(walls[w + 9u]) * nrm;
    F += s;
    M += vec4f(cross(at, s.xyz), 0.0);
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

// Running mean of velocity and density, kept in f32 so small increments survive.
export const averageShader = /* wgsl */ `
struct A { first: u32, count: u32, a: f32, pad: u32 };
@group(0) @binding(0) var<uniform> A_: A;
@group(0) @binding(1) var<storage, read> now: array<u32>;
@group(0) @binding(2) var<storage, read_write> mean: array<vec4f>;
@compute @workgroup_size(64)
fn average(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let b = A_.first + wg.x + wg.y * 32768u;
  if (b >= A_.first + A_.count) { return; }
  let n = b * 64u + li;
  let x = vec4f(unpack2x16float(now[3u * n]), unpack2x16float(now[3u * n + 1u]));
  // Solid cells carry their marker through unaveraged.
  mean[n] = select(mix(mean[n], x, A_.a), x, x.w < -0.5);
}
`;
