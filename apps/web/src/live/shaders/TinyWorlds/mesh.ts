export type XYZ = [number, number, number];

export const STRIDE = 8;

/**
 * A direction as a point on an unfolded octahedron, twelve bits each way. Both fit exactly in a float's mantissa, and
 * steps this fine do not show as contour lines in a polished surface. A direction of no length packs to zero.
 */
export function packNormal(x: number, y: number, z: number) {
  const size = Math.abs(x) + Math.abs(y) + Math.abs(z);
  if (!size) return 0;
  let u = x / size, v = y / size;
  if (z < 0) [u, v] = [(1 - Math.abs(v)) * (u < 0 ? -1 : 1), (1 - Math.abs(u)) * (v < 0 ? -1 : 1)];
  return Math.round(u * 2047) + 2048 + 4096 * (Math.round(v * 2047) + 2048);
}
export function unpackNormal(code: number): XYZ {
  const u = ((code % 4096) - 2048) / 2047, v = (Math.floor(code / 4096) - 2048) / 2047, z = 1 - Math.abs(u) - Math.abs(v), over = Math.max(0, -z);
  const x = u - Math.sign(u) * over, y = v - Math.sign(v) * over, size = Math.hypot(x, y, z);
  return [x / size, y / size, z / size];
}

// Position, pigment, exposure/material and an optional normal share one buffer.
export class Mesh {
  private buffer: Float32Array;
  private cursor = 0;
  constructor(triangles: number) {
    this.buffer = new Float32Array(Math.max(1, triangles) * STRIDE * 3);
  }

  clear() {
    this.cursor = 0;
    this.material = 0;
    this.intensity = 1;
    this.place(0, 0);
  }

  vertices() {
    return this.buffer.subarray(0, this.cursor);
  }

  private grow(required: number) {
    const larger = new Float32Array(Math.max(required, this.buffer.length * 2));
    larger.set(this.buffer);
    this.buffer = larger;
  }

  // A translated, uniformly scaled copy keeps the original packed normals and lighting.
  stamp(source: Mesh, x: number, y: number, z: number, scale: number, red: number, green: number, blue: number) {
    const count = source.cursor;
    if (this.cursor + count > this.buffer.length) this.grow(this.cursor + count);
    const data = source.buffer, out = this.buffer;
    for (let i = 0, j = this.cursor; i < count; i += STRIDE, j += STRIDE) {
      out[j] = x + data[i]! * scale;
      out[j + 1] = y + data[i + 1]! * scale;
      out[j + 2] = z + data[i + 2]! * scale;
      out[j + 3] = red;
      out[j + 4] = green;
      out[j + 5] = blue;
      out[j + 6] = data[i + 6]!;
      out[j + 7] = data[i + 7]!;
    }
    this.cursor += count;
  }

  // The same, in the colors it was drawn with.
  copy(source: Mesh, x: number, y: number, z: number, scale: number) {
    const start = this.cursor;
    this.stamp(source, x, y, z, scale, 0, 0, 0);
    for (let i = start, j = 0; i < this.cursor; i += STRIDE, j += STRIDE) this.buffer.set(source.buffer.subarray(j + 3, j + 6), i + 3);
  }
  private x = 0;
  private y = 0;
  private z = 0;
  private xx = 1;
  private xy = 0;
  private xz = 0;
  private yx = 0;
  private yy = 1;
  private yz = 0;
  private zx = 0;
  private zy = 0;
  private zz = 1;
  intensity = 1;
  // Sun exposure lies in [-.13, 1.34]. Pack the material in the remaining range.
  material = 0;

  // Compose once per object. The same orthonormal basis transforms normals and vertices.
  place(x: number, z: number, angle = 0, height = 0, roll = 0, pitch = 0) {
    this.x = x;
    this.y = height;
    this.z = z;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const u = Math.cos(roll),
      v = Math.sin(roll);
    const a = Math.cos(pitch),
      b = Math.sin(pitch);
    this.xx = c * u + s * b * v;
    this.xy = -c * v + s * b * u;
    this.xz = s * a;
    this.yx = a * v;
    this.yy = a * u;
    this.yz = -b;
    this.zx = -s * u + c * b * v;
    this.zy = s * v + c * b * u;
    this.zz = c * a;
  }

  /** Stands wherever `other` was last placed. */
  follow(other: Mesh) {
    for (const key of ["x", "y", "z", "xx", "xy", "xz", "yx", "yy", "yz", "zx", "zy", "zz"] as const) this[key] = other[key];
  }

  writeTransform(out: Float32Array) {
    out[0] = this.xx;
    out[1] = this.yx;
    out[2] = this.zx;
    out[4] = this.xy;
    out[5] = this.yy;
    out[6] = this.zy;
    out[8] = this.xz;
    out[9] = this.yz;
    out[10] = this.zz;
    out[12] = this.x;
    out[13] = this.y;
    out[14] = this.z;
    out[3] = out[7] = out[11] = 0;
    out[15] = 1;
  }

  point(x: number, y: number, z: number): XYZ {
    return [
      this.x + this.xx * x + this.xy * y + this.xz * z,
      this.y + this.yx * x + this.yy * y + this.yz * z,
      this.z + this.zx * x + this.zy * y + this.zz * z,
    ];
  }

  private vertex([x, y, z]: XYZ, color: number, light: number, normal?: XYZ) {
    if (this.cursor === this.buffer.length) this.grow(this.cursor + STRIDE);
    const out = this.buffer;
    const i = this.cursor;
    out[i] = this.x + this.xx * x + this.xy * y + this.xz * z;
    out[i + 1] = this.y + this.yx * x + this.yy * y + this.yz * z;
    out[i + 2] = this.z + this.zx * x + this.zy * y + this.zz * z;
    const scale = this.intensity / 255;
    out[i + 3] = (color >> 16) * scale;
    out[i + 4] = ((color >> 8) & 255) * scale;
    out[i + 5] = (color & 255) * scale;
    out[i + 6] = light + this.material * 4;
    // Zero selects a flat face.
    let packed = 0;
    if (normal) {
      const [u, v, w] = normal;
      packed = packNormal(this.xx * u + this.xy * v + this.xz * w, this.yx * u + this.yy * v + this.yz * w, this.zx * u + this.zy * v + this.zz * w);
    }
    out[i + 7] = packed;
    this.cursor += STRIDE;
  }

  face(
    color: number | readonly [number, number, number, number],
    a: XYZ,
    b: XYZ,
    c: XYZ,
    d?: XYZ,
    normals?: readonly XYZ[],
  ) {
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2];
    const vx = c[0] - a[0],
      vy = c[1] - a[1],
      vz = c[2] - a[2];
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    const side = this.xx * nx + this.xy * ny + this.xz * nz;
    const up = this.yx * nx + this.yy * ny + this.yz * nz;
    const depth = this.zx * nx + this.zy * ny + this.zz * nz;
    const sun = (-0.55 * side + up + 0.38 * depth) / length;
    const light = Math.max(0, sun) + (up / length) * 0.13;
    const ca = typeof color === "number" ? color : color[0];
    const cc = typeof color === "number" ? color : color[2];
    this.vertex(a, ca, light, normals?.[0]);
    this.vertex(b, typeof color === "number" ? color : color[1], light, normals?.[1]);
    this.vertex(c, cc, light, normals?.[2]);
    if (d) {
      // The second triangle shares A and C, including their transformed smooth normals.
      const start = this.cursor;
      if (start + STRIDE * 3 > this.buffer.length) this.grow(start + STRIDE * 3);
      for (let i = 0; i < STRIDE; i++) {
        this.buffer[start + i] = this.buffer[start - 3 * STRIDE + i]!;
        this.buffer[start + STRIDE + i] = this.buffer[start - STRIDE + i]!;
      }
      this.cursor += STRIDE * 2;
      this.vertex(d, typeof color === "number" ? color : color[3], light, normals?.[3]);
    }
  }

  box(x: number, y: number, z: number, width: number, height: number, depth: number, color: number, swing = 0) {
    const l = x - width / 2,
      r = x + width / 2,
      f = z + depth / 2,
      b = z - depth / 2,
      t = y + height;
    const a: XYZ = [l, y, f],
      e: XYZ = [r, y, f],
      g: XYZ = [r, y, b],
      h: XYZ = [l, y, b];
    const A: XYZ = [l, t, f],
      E: XYZ = [r, t, f],
      G: XYZ = [r, t, b],
      H: XYZ = [l, t, b];
    if (swing) {
      const cos = Math.cos(swing),
        sin = Math.sin(swing);
      for (const v of [a, e, g, h, A, E, G, H]) {
        const dy = v[1] - t,
          dz = v[2] - z;
        v[1] = t + cos * dy + sin * dz;
        v[2] = z - sin * dy + cos * dz;
      }
    }
    this.face(color, A, E, G, H);
    this.face(color, a, e, E, A);
    this.face(color, e, g, G, E);
    this.face(color, g, h, H, G);
    this.face(color, h, a, A, H);
    this.face(color, a, h, g, e);
  }

  oval(x: number, y: number, z: number, rx: number, ry: number, rz: number, color: number, sides = 8, rings = 5) {
    let previous: XYZ[] = [];
    let lower: XYZ[] = [];
    for (let j = 0; j <= rings; j++) {
      const v = Math.PI * (j / rings - 0.5);
      const ring: XYZ[] = [],
        upper: XYZ[] = [];
      for (let i = 0; i < sides; i++) {
        const a = (Math.PI * 2 * (i + j * 0.21)) / sides;
        if (sides >= 8)
          upper.push([(Math.sin(a) * Math.cos(v)) / rx, Math.sin(v) / ry, (Math.cos(a) * Math.cos(v)) / rz]);
        ring.push([x + Math.sin(a) * rx * Math.cos(v), y + Math.sin(v) * ry, z + Math.cos(a) * rz * Math.cos(v)]);
      }
      if (j > 0) {
        for (let i = 0; i < sides; i++) {
          const next = (i + 1) % sides;
          if (j === 1)
            this.face(
              color,
              previous[i]!,
              ring[next]!,
              ring[i]!,
              undefined,
              upper.length ? [lower[i]!, upper[next]!, upper[i]!] : undefined,
            );
          else if (j === rings)
            this.face(
              color,
              previous[i]!,
              previous[next]!,
              ring[i]!,
              undefined,
              upper.length ? [lower[i]!, lower[next]!, upper[i]!] : undefined,
            );
          else
            this.face(
              color,
              previous[i]!,
              previous[next]!,
              ring[next]!,
              ring[i]!,
              upper.length ? [lower[i]!, lower[next]!, upper[next]!, upper[i]!] : undefined,
            );
        }
      }
      lower = upper;
      previous = ring;
    }
  }
}
