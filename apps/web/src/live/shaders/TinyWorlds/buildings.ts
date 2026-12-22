import type { Mesh, XYZ } from "./mesh";

const slate = 0x061321;
const black = 0x010611;
const ice = 0x8dfaff;

function inlay(m: Mesh, x: number, y: number, z: number, width: number, height: number, color: number) {
  const l = x - width / 2,
    r = x + width / 2;
  m.face(color, [l, y, z], [r, y, z], [r, y + height, z], [l, y + height, z]);
}
function tier(m: Mesh, y: number, top: number, lower: number, upper: number, paint = slate) {
  for (let i = 0; i < 4; i++) {
    m.place(0, 0, (i * Math.PI) / 2);
    const a = lower * 0.67,
      b = upper * 0.67;
    m.face(paint, [-a, y, lower], [a, y, lower], [b, top, upper], [-b, top, upper]);
    m.face(black, [a, y, lower], [lower, y, a], [upper, top, b], [b, top, upper]);
    m.face(0x102635, [-b, top, upper], [b, top, upper], [upper, top, b], [0, top, 0]);
    m.face(0x102635, [-b, top, upper], [0, top, 0], [-upper, top, b]);
  }
}

function needle(m: Mesh) {
  tier(m, 0, 1.4, 4.1, 3.3);
  tier(m, 1.4, 2.6, 3.3, 2.36, black);
  tier(m, 2.6, 3.18, 2.08, 2.08);
  tier(m, 3.18, 4.38, 2.08, 2.59, black);
  tier(m, 4.38, 5.82, 2.59, 1.8);
  tier(m, 5.82, 7.59, 1.8, 1.8);
  tier(m, 7.59, 9.15, 1.8, 1.24);
  tier(m, 9.15, 18.35, 1.24, 1.24, 0x030b16);
  tier(m, 18.35, 19.78, 1.24, 0.46);
  tier(m, 19.78, 20.1, 0.46, 0.18);
  tier(m, 20.1, 22.62, 0.11, 0.035);
  m.oval(0, 22.68, 0, 0.099, 0.12, 0.099, 0xff6045);
  for (let i = 0; i < 4; i++) {
    m.place(0, 0, (i * Math.PI) / 2);
    for (let k = 0; k < 8; k++) {
      m.box((k - 3.5) * 0.126, 7.9 + Math.sin(k) * 0.37, 1.534, 0.034, 0.061, 0.031, 0x3d8191);
    }
    m.box(0, 20.1, 0.11, 0.106, 2.48, 0.046, 0x8dedfb);
    // Carry the spine across both sloping shoulders of the spire.
    for (const [a, b, z, end] of [
      [7.59, 9.15, 1.82, 1.26],
      [18.35, 19.78, 1.26, 0.48],
      [19.78, 20.1, 0.48, 0.2],
    ] as const) {
      m.face(0x60becf, [-0.061, a, z], [0.061, a, z], [0.061, b, end], [-0.061, b, end]);
    }
    for (let k = 0; k < 72; k++) {
      const y = 9.16 + k * 0.128;
      inlay(
        m,
        0,
        y,
        1.258,
        k % 13 === 0 ? 0.192 : 0.122,
        k % 11 === 4 ? 0.042 : 0.12,
        k % 13 === 0 ? ice : k < 28 ? 0x39778b : 0x86e9f4,
      );
    }
    for (const s of [-1, 1]) {
      m.box(s * 0.76, 9.12, 1.249, 0.083, 9.32, 0.08, 0x133042);
      for (let j = 0; j < 19; j++) {
        const height = 9.19 + j * 0.48;
        inlay(m, s * 0.593, height, 1.256, 0.056, j % 3 ? 0.26 : 0.079, j % 7 === 2 ? 0x387283 : 0x0d2532);
        inlay(m, s * 0.312, height, 1.257, 0.082, j % 4 ? 0.039 : 0.106, j % 6 === 3 ? 0x428497 : 0x102331);
      }
      m.box(s * 0.72, 17.74, 1.3, 0.021, 0.61, 0.03, 0x3a6b79);
      m.box(s * 1.08, 5.68, 1.81, 0.12, 1.92, 0.067, 0x0d2b39);
      for (let j = 0; j < 8; j++)
        m.box(s * (0.21 + j * 0.104), 5.86 + j * 0.062, 1.812, 0.043, j % 3 === 1 ? 0.53 : 0.125, 0.04, 0x2e8a98);
      for (let j = 0; j < 5; j++) {
        const x = s * (0.077 + j * 0.154);
        m.box(x, 3.04, 2.61, 0.078, 2.61 - 0.085 * j, 0.042, j < 2 ? 0xcfffff : 0x288999);
      }
      for (let j = 0; j < 4; j++) m.box(s * (0.16 + j * 0.42), 0.03, 4.13, 0.039, 1.08, 0.12, 0x58e6ee);
    }
    for (const s of [-1, 1]) {
      m.box(s * 1.26, 1.47, 3.25, 0.032, 0.74, 0.047, ice);
      for (let k = 0; k < 6; k++) m.box(s * (0.42 + 0.125 * k), 1.37, 3.34, 0.062, 0.31, 0.029, 0x1c5665);
    }
    m.box(0, 0.05, 4.11, 2.94, 1.06, 0.106, 0x0b3b4a);
    for (const s of [-1, 1]) {
      for (let k = 0; k < 5; k++) {
        const x = s * (1.5 + k * 0.18);
        m.box(x, 0.02, 4.14, 0.081, 0.88 - k * 0.12, 0.042, k % 2 ? 0x1d6a7c : 0x4aa4b8);
      }
      m.box(s * 0.61, 0.06, 4.19, 0.09, 1.04, 0.051, ice);
    }
    m.box(0, 1.12, 4.13, 3.32, 0.11, 0.14, ice);
    m.box(0, 2.61, 2.39, 2.68, 0.046, 0.08, 0x227384);
  }
}

function buttress(m: Mesh, x: number, z: number, width: number, h: number) {
  m.place(x, z);
  const w = width / 2;
  // Recessed light well behind the four mitred parapets.
  m.box(0, h - 0.063, 0, width * 0.82, 0.063, 1.68, black);
  m.box(0, h, 0, 0.059, 0.014, 1.41, 0x26798a);
  for (let i = 0; i < 4; i++) {
    m.place(x, z, (i * Math.PI) / 2);
    const f = i % 2 ? w : 1.05,
      a = i % 2 ? 1.05 : w;
    const e = a - 0.136;
    m.face(slate, [-e, 0, f], [e, 0, f], [e, h, f], [-e, h, f]);
    m.face(0x102739, [e, 0, f], [a, 0, f - 0.136], [a, h, f - 0.136], [e, h, f]);
    m.face(0x174156, [-e, h, f], [e, h, f], [a * 0.66, h + 0.254, f * 0.78], [-a * 0.66, h + 0.254, f * 0.78]);
    m.face(0x0f2537, [e, h, f], [a, h, f - 0.136], [a * 0.78, h + 0.254, f * 0.66], [a * 0.66, h + 0.254, f * 0.78]);
    m.face(
      black,
      [-a * 0.66, h + 0.254, f * 0.78],
      [a * 0.66, h + 0.254, f * 0.78],
      [a * 0.66, h, f * 0.78],
      [-a * 0.66, h, f * 0.78],
    );
    m.face(
      0x29647a,
      [a * 0.66, h + 0.254, f * 0.78],
      [a * 0.78, h + 0.254, f * 0.66],
      [a * 0.78, h, f * 0.66],
      [a * 0.66, h, f * 0.78],
    );
    m.face(
      black,
      [-e, h * 0.13, f],
      [-e * 0.36, h * 0.13, f + 0.224],
      [-e * 0.36, h * 0.58, f + 0.224],
      [-e, h * 0.78, f],
    );
    m.face(
      0x144455,
      [-e * 0.36, h * 0.13, f + 0.224],
      [-e * 0.29, h * 0.13, f],
      [-e * 0.29, h * 0.58, f],
      [-e * 0.36, h * 0.58, f + 0.224],
    );
    m.face(0x245269, [-e, h * 0.78, f], [-e * 0.36, h * 0.58, f + 0.224], [-e * 0.29, h * 0.58, f]);
    inlay(m, e * 0.86, h * 0.51, f + 0.006, 0.041, h * 0.44, 0x387b8e);
    inlay(m, e * 0.86, h * 0.86, f + 0.009, 0.034, h * 0.051, ice);
    for (let j = 0; j < 18; j++) {
      const u = ((i * 7 + j * 17) % 29) / 29;
      inlay(
        m,
        (u - 0.5) * e * 1.76,
        0.22 + (j / 19) * h,
        f + 0.015,
        0.052,
        j % 5 === 1 ? 0.165 : 0.05,
        j % 6 === 2 ? ice : 0x25707e,
      );
    }
  }
}

function wing(m: Mesh, inner: number, outer: number, z: number, h: number) {
  const a: XYZ = [inner, h, z],
    b: XYZ = [outer, 0.54, z],
    c: XYZ = [outer, 0.54, z + 1.6],
    d: XYZ = [inner, h, z + 1.6];
  m.face(0x102738, a, b, c, d);
  m.face(slate, [inner, 0, z + 1.6], [outer, 0, z + 1.6], c, d);
  m.face(slate, [outer, 0, z], [outer, 0, z + 1.6], c, b);
  m.face(black, [inner, 0, z], [inner, 0, z + 1.6], d, a);
  m.face(black, [inner, 0, z], [outer, 0, z], b, a);
  for (const u of [0.09, 1.47]) {
    m.face(
      0x1c5765,
      [inner, h + 0.014, z + u],
      [outer, 0.554, z + u],
      [outer, 0.554, z + u + 0.051],
      [inner, h + 0.014, z + u + 0.051],
    );
  }
  for (let j = 0; j < 8; j++) {
    const f = j * 0.078 + 0.13;
    const x = inner + (outer - inner) * f;
    const y = h + (0.54 - h) * f + 0.02;
    m.face(
      j % 4 === 1 ? 0x59a3b1 : 0x1c4754,
      [x, y, z + 0.19],
      [x, y, z + 0.42],
      [x + (outer - inner) * 0.01, y + (0.54 - h) * 0.01, z + 0.42],
      [x + (outer - inner) * 0.01, y + (0.54 - h) * 0.01, z + 0.19],
    );
  }
  m.face(0x194455, [inner, h - 0.11, z + 1.61], [outer, 0.43, z + 1.61], c, d);
}

export function skyline(m: Mesh) {
  needle(m);
  for (const angle of [0, Math.PI]) {
    for (const s of [-1, 1]) {
      m.place(0, 0, angle);
      wing(m, s * 1.92, s * 6.86, 0.38, 3.65);
      wing(m, s * 1.4, s * 5.77, 2.19, 2.6);
      wing(m, s * 6.24, s * 10.82, -0.84, 3.72);
      const entry = s * 3.69;
      m.box(entry, 0, 3.812, 1.316, 1.31, .086, black);
      m.box(entry, 1.26, 3.88, 1.48, .091, .29, 0x103349);
      inlay(m, entry, 1.272, 4.028, 1.362, .022, ice);
      for (const side of [-1, 1]) {
        const panel = entry + side * .269;
        m.box(panel, .025, 3.867, .521, 1.168, .054, 0x124057);
        inlay(m, panel, .184, 3.897, .463, .938, 0x06263b);
        inlay(m, panel, .64, 3.901, .457, .022, 0x4cbbcf);
        inlay(m, entry + side * .584, .042, 3.858, .027, 1.161, ice);
      }
      m.box(entry, .002, 3.892, 1.28, .026, .164, 0x284c5a);
      m.box(entry + s * .714, .473, 3.813, .116, .255, .069, 0x1b4652);
      inlay(m, entry + s * .714, .629, 3.851, .076, .043, 0xffb35b);
      for (let j = 0; j < 4; j++) {
        const x = 4.6 + j * 0.26;
        inlay(m, s * x, 0.47, 3.82, 0.18, 0.039, j % 3 === 0 ? 0x5fe0eb : 0x174051);
      }
      wing(m, s * 9.65, s * 13.22, -1.74, 1.7);
      m.box(s * 7.61, 0, 1.13, 5.2, 0.76, 2.2, black);
      for (let j = 0; j < 18; j++)
        inlay(m, s * (5.24 + j * 0.27), 0.24 + (j % 3) * 0.077, 2.247, 0.19, 0.043, j % 5 === 0 ? ice : 0x1a5b67);
    }
    buttress(m, 6.14 * Math.cos(angle), 6.14 * Math.sin(angle), 1.63, 5.78);
  }
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      buttress(m, x * 6.82, z * 6.82, 1.38, 3.63);
      buttress(m, x * 8.34, z * 6.74, 1.01, 2.7);
      for (const j of [2, 3, 6]) {
        const w = 1.45 + (j % 3) * 0.38;
        m.place(x * (3.65 + (j % 4) * 2.44), z * (9.7 + Math.floor(j / 4) * 1.81));
        m.box(0, 0, 0, w, 0.41 + (j % 3) * 0.29, 1.48, slate);
        m.box(0, 0.17, 0, w + 0.025, 0.047, 1.52, j % 3 === 0 ? 0x418ca2 : 0x1c4a5e);
      }
    }
}

// Keep the lane furniture below eye height so the horizon stays visible in first person.
export function guideway(m: Mesh) {
  for (let i = 0; i < 4; i++) {
    m.place(0, 0, (i * Math.PI) / 2);
    m.box(0, 0.001, 20.58, 30.92, 0.094, 0.24, 0x082235);
    m.box(0, 0.05, 20.451, 30.92, 0.041, 0.029, 0x31829a);
    for (let j = -5; j <= 5; j++) {
      const x = j * 2.98;
      const h = j % 3 ? 0.256 : 0.557;
      m.face(0x15324a, [x - 0.17, 0, 20.44], [x + 0.17, 0, 20.44], [x + 0.064, h, 20.44], [x - 0.077, h, 20.44]);
      inlay(m, x, h - 0.105, 20.42, 0.118, 0.084, j % 3 ? 0x528597 : ice);
      inlay(m, x - 0.81, 0.029, 20.427, 0.78, 0.045, 0x286b82);
      if (Math.abs(j) > 2) {
        inlay(m, x + Math.sign(j) * 0.107, 0.059, 20.398, 0.42, 0.49, slate);
        for (const s of [-1, 1]) {
          const y = 0.289;
          const u = x + Math.sign(j) * 0.21;
          m.face(
            j % 2 ? ice : 0x2c8ea4,
            [x, y, 20.382],
            [x, y + 0.066, 20.382],
            [u, y + 0.184 * s + 0.066, 20.382],
            [u, y + 0.184 * s, 20.382],
          );
        }
      }
    }
    // Service platforms at the four approaches to the bends.
    {
      const x = 11.7;
      m.box(x, 0, 12.66, 3.42, 0.51, 1.99, black);
      m.box(x, 0.51, 12.66, 3.44, 0.089, 2.02, 0x143646);
      m.box(x, 0.599, 12.21, 2.6, 0.37, 1.06, slate);
      for (let j = 0; j < 7; j++) {
        inlay(m, x + (j - 3) * 0.42, 0.372, 13.663, 0.311, 0.066, j % 4 === 2 ? ice : 0x24687c);
      }
      for (let j = 0; j < 3; j++) {
        const u = x + (j - 1) * 0.75;
        m.box(u, 0.596, 13.1, 0.61, 0.127, 0.52, 0x0d2333);
        inlay(m, u, 0.632, 13.365, 0.48, 0.027, 0x327f94);
      }
    }
  }
  for (const s of [-1, 1]) {
    buttress(m, s * 9.03, -s * 9.74, 1.57, 4.52);
    m.place(s * 9.03, -s * 9.74);
    m.box(0, 4.59, 0, 1.19, 0.369, 1.46, slate);
    m.box(0, 4.97, 0, 1.21, 0.049, 1.47, 0x438799);
    m.box(s * 0.33, 4.98, 0.15, 0.045, 1.11, 0.045, 0x35596b);
    m.oval(s * 0.33, 6.12, 0.15, 0.057, 0.062, 0.057, 0xff6932, 6, 4);
  }
  m.place(0, 0);
}
