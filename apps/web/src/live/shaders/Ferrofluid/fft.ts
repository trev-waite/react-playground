/** Turns a square grid of `side` (a power of two) complex numbers into waves in place, or back again. */
export function gridWaves(side: number) {
  const half = side / 2;
  const cos = Float64Array.from({ length: half }, (_, i) => Math.cos((2 * Math.PI * i) / side));
  const sin = Float64Array.from({ length: half }, (_, i) => Math.sin((2 * Math.PI * i) / side));
  const bits = Math.log2(side);
  const mirrored = Uint16Array.from({ length: side }, (_, i) => {
    let out = 0;
    for (let bit = 0; bit < bits; bit++) if (i & (1 << bit)) out |= 1 << (bits - 1 - bit);
    return out;
  });

  function line(real: Float64Array, imaginary: Float64Array, start: number, stride: number, sign: number) {
    for (let i = 0; i < side; i++) {
      const j = mirrored[i]!;
      if (j <= i) continue;
      const [a, b] = [start + i * stride, start + j * stride];
      const [r, m] = [real[a]!, imaginary[a]!];
      real[a] = real[b]!;
      imaginary[a] = imaginary[b]!;
      real[b] = r;
      imaginary[b] = m;
    }
    for (let width = 1; width < side; width *= 2) {
      const step = half / width;
      for (let block = 0; block < side; block += width * 2) {
        for (let i = 0; i < width; i++) {
          const c = cos[i * step]!;
          const s = sign * sin[i * step]!;
          const a = start + (block + i) * stride;
          const b = a + width * stride;
          const r = real[b]! * c - imaginary[b]! * s;
          const m = real[b]! * s + imaginary[b]! * c;
          real[b] = real[a]! - r;
          imaginary[b] = imaginary[a]! - m;
          real[a] = real[a]! + r;
          imaginary[a] = imaginary[a]! + m;
        }
      }
    }
  }

  function both(real: Float64Array, imaginary: Float64Array, sign: number) {
    for (let i = 0; i < side; i++) line(real, imaginary, i * side, 1, sign);
    for (let i = 0; i < side; i++) line(real, imaginary, i, side, sign);
  }

  return {
    forward: (real: Float64Array, imaginary: Float64Array) => both(real, imaginary, -1),
    back(real: Float64Array, imaginary: Float64Array) {
      both(real, imaginary, 1);
      const share = 1 / (side * side);
      for (let i = 0; i < real.length; i++) {
        real[i] = real[i]! * share;
        imaginary[i] = imaginary[i]! * share;
      }
    },
  };
}
