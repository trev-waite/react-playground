import { cross, dot, norm, sub, type V3 } from "./vectors";

export type Mat = Float32Array;
export function perspective(fov: number, aspect: number, near: number, far: number): Mat {
  const f = 1 / Math.tan(fov / 2);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, far / (near - far), -1, 0, 0, (near * far) / (near - far), 0]);
}
export function lookAt(eye: V3, at: V3): Mat {
  const f = norm(sub(at, eye));
  const s = norm(cross(f, [0, 1, 0]));
  const u = cross(s, f);
  return new Float32Array([s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -dot(s, eye), -dot(u, eye), dot(f, eye), 1]);
}
export function mul(a: Mat, b: Mat): Mat {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let v = 0;
      for (let k = 0; k < 4; k++) v += a[k * 4 + r]! * b[c * 4 + k]!;
      o[c * 4 + r] = v;
    }
  return o;
}
export function invert(m: Mat): Mat {
  const inv = new Float32Array(16);
  const a = Array.from(m);
  const s0 = a[0]! * a[5]! - a[4]! * a[1]!, s1 = a[0]! * a[6]! - a[4]! * a[2]!, s2 = a[0]! * a[7]! - a[4]! * a[3]!;
  const s3 = a[1]! * a[6]! - a[5]! * a[2]!, s4 = a[1]! * a[7]! - a[5]! * a[3]!, s5 = a[2]! * a[7]! - a[6]! * a[3]!;
  const c5 = a[10]! * a[15]! - a[14]! * a[11]!, c4 = a[9]! * a[15]! - a[13]! * a[11]!, c3 = a[9]! * a[14]! - a[13]! * a[10]!;
  const c2 = a[8]! * a[15]! - a[12]! * a[11]!, c1 = a[8]! * a[14]! - a[12]! * a[10]!, c0 = a[8]! * a[13]! - a[12]! * a[9]!;
  const det = 1 / (s0 * c5 - s1 * c4 + s2 * c3 + s3 * c2 - s4 * c1 + s5 * c0);
  inv[0] = (a[5]! * c5 - a[6]! * c4 + a[7]! * c3) * det;
  inv[1] = (-a[1]! * c5 + a[2]! * c4 - a[3]! * c3) * det;
  inv[2] = (a[13]! * s5 - a[14]! * s4 + a[15]! * s3) * det;
  inv[3] = (-a[9]! * s5 + a[10]! * s4 - a[11]! * s3) * det;
  inv[4] = (-a[4]! * c5 + a[6]! * c2 - a[7]! * c1) * det;
  inv[5] = (a[0]! * c5 - a[2]! * c2 + a[3]! * c1) * det;
  inv[6] = (-a[12]! * s5 + a[14]! * s2 - a[15]! * s1) * det;
  inv[7] = (a[8]! * s5 - a[10]! * s2 + a[11]! * s1) * det;
  inv[8] = (a[4]! * c4 - a[5]! * c2 + a[7]! * c0) * det;
  inv[9] = (-a[0]! * c4 + a[1]! * c2 - a[3]! * c0) * det;
  inv[10] = (a[12]! * s4 - a[13]! * s2 + a[15]! * s0) * det;
  inv[11] = (-a[8]! * s4 + a[9]! * s2 - a[11]! * s0) * det;
  inv[12] = (-a[4]! * c3 + a[5]! * c1 - a[6]! * c0) * det;
  inv[13] = (a[0]! * c3 - a[1]! * c1 + a[2]! * c0) * det;
  inv[14] = (-a[12]! * s3 + a[13]! * s1 - a[14]! * s0) * det;
  inv[15] = (a[8]! * s3 - a[9]! * s1 + a[10]! * s0) * det;
  return inv;
}

/** Camera orbit about the model centre; pan is in model lengths. */
export type View = { yaw: number; pitch: number; zoom: number; pan: [number, number] };
