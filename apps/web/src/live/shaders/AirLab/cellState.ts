/**
 * What a cell holds between steps, in 20 bytes.
 *
 * After a regularised collision the 19 populations follow exactly from density, velocity and the
 * traceless stress, so only those are kept, with the eddy viscosity. Density and velocity get 20-bit
 * fixed point: what they lose is the same everywhere, and small, so mass and momentum do not drift.
 * Stress and eddy viscosity span many decades and take small floats of 13 and 15 bits.
 */
export const WORDS = 5;

export const cellState = /* wgsl */ `
// u and density deviation r; stress s as xx, yy, xy, xz and yz; eddy-viscosity variable nut.
struct State { m: vec4f, s: vec4f, yz: f32, nut: f32 };
fn fixed(v: f32) -> u32 { return u32(clamp(round(v * 1048576.0) + 524288.0, 0.0, 1048575.0)); }
fn unfixed(c: u32) -> f32 { return (f32(c & 0xfffffu) - 524288.0) / 1048576.0; }
// Five bits of exponent, for sizes from 2^-31 up to 1. dither is what rounding adds, in units of the last place.
fn small(v: f32, bits: u32, dither: f32) -> u32 {
  let drop = 23u - bits;
  let a = bitcast<u32>(abs(v)) + u32(dither * f32(1u << drop));
  let least = 95u << 23u;
  return min(max(a, least) - least, (32u << 23u) - 1u) >> drop;
}
fn unsmall(c: u32, bits: u32) -> f32 {
  return select(bitcast<f32>((c << (23u - bits)) + (95u << 23u)), 0.0, c == 0u);
}
fn signed13(v: f32) -> u32 { return small(v, 7u, 0.5) | select(0u, 4096u, v < 0.0); }
fn unsigned13(c: u32) -> f32 { let v = unsmall(c & 4095u, 7u); return select(v, -v, (c & 4096u) != 0u); }
fn packState(x: State, dither: f32) -> array<u32, ${WORDS}> {
  let r = fixed(x.m.w); let u = fixed(x.m.x); let v = fixed(x.m.y); let w = fixed(x.m.z);
  let a = signed13(x.s.x); let b = signed13(x.s.y); let c = signed13(x.s.z); let d = signed13(x.s.w); let e = signed13(x.yz);
  return array<u32, ${WORDS}>(
    r | (u << 20u),
    (u >> 12u) | (v << 8u) | (w << 28u),
    (w >> 4u) | (small(max(x.nut, 0.0), 10u, dither) << 16u) | (e << 31u),
    a | (b << 13u) | (c << 26u),
    (c >> 6u) | (d << 7u) | ((e >> 1u) << 20u),
  );
}
fn unpackFlow(a: u32, b: u32, c: u32) -> vec4f {
  return vec4f(unfixed((a >> 20u) | (b << 12u)), unfixed(b >> 8u), unfixed((b >> 28u) | (c << 4u)), unfixed(a));
}
fn unpackNut(c: u32) -> f32 { return unsmall((c >> 16u) & 0x7fffu, 10u); }
fn unpackStress(d: u32, e: u32) -> vec4f {
  return vec4f(unsigned13(d), unsigned13(d >> 13u), unsigned13((d >> 26u) | (e << 6u)), unsigned13(e >> 7u));
}
fn unpackYz(c: u32, e: u32) -> f32 { return unsigned13((c >> 31u) | ((e >> 20u) << 1u)); }
`;
