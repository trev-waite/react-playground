const float = new Float32Array(1),
  word = new Uint32Array(float.buffer);
const fixed = (v: number) => Math.max(0, Math.min(1048575, Math.round(v * 1048576) + 524288));
function small(v: number, bits: number) {
  float[0] = Math.abs(v);
  const least = 95 * 2 ** 23;
  return (Math.min(Math.max(word[0]! + 2 ** (22 - bits), least) - least, 2 ** 28 - 1) >>> (23 - bits)) >>> 0;
}
/** A cell as the solver stores it: velocity and density deviation, stress as xx, yy, xy, xz and yz, and eddy viscosity. */
export function packCell(m: readonly [number, number, number, number], stress: readonly number[], nut: number) {
  const [u, v, w, r] = m.map(fixed) as [number, number, number, number];
  const [a, b, c, d, e] = stress.map(s => small(s, 7) | (s < 0 ? 4096 : 0)) as [number, number, number, number, number];
  return [r | (u << 20), (u >>> 12) | (v << 8) | (w << 28), (w >>> 4) | (small(nut, 10) << 16) | (e << 31), a | (b << 13) | (c << 26), (c >>> 6) | (d << 7) | ((e >>> 1) << 20)].map(k => k >>> 0);
}
