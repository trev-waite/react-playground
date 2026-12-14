import { skiff, skiffGlass, skiffBrow, skiffDrive, runner } from "./carvings";
import { desertDash } from "./cockpit";
import { carving, rod, stroke, turn } from "./craft";
import type { Mesh, XYZ } from "./mesh";
import type { Pose, RigidBody } from "./scene";

const carbon = 0x242322,
  bronze = 0x766656,
  titanium = 0xa6957f;
export const landing = { x: 4.7, z: 4.52 };
const heading = -0.199;
const cruise = (a: number) => Math.max(0, Math.min(1, (a - 0.16) / 0.69));

export function flight(_time: number, a = 0): Pose {
  const t = cruise(a);
  const u = t * t * (3 - 2 * t) * turn;
  const lift = Math.sin(Math.PI * a) ** 2;
  return {
    x: landing.x - 5.58 + 5.58 * Math.cos(u) - 2.3 * Math.sin(u),
    z: landing.z + 3.26 * Math.sin(u),
    heading: heading - u,
    altitude: 0.808 + lift * 6.18 + Math.min(1, lift * 5) * 1.26,
    bank: -lift * 0.39,
    pitch: -0.16 * Math.sin(2 * Math.PI * a),
  };
}

function body(m: Mesh) {
  m.material = 5;
  carving(m, skiff, 0x342b23, 1);
  carving(m, skiffBrow, bronze, 1);
  m.material = 6;
  carving(m, skiffGlass, 0x172324, 1);
  m.material = 5;
  for (const s of [-1, 1]) {
    m.place(0.446 * s, 0);
    carving(m, skiffDrive, 0x433932, 1);
    m.place(0, 0);
    const chin: XYZ = [s * 0.126, -0.112, 1.751],
      crown: XYZ = [s * 0.143, 0.197, 1.759];
    stroke(
      m,
      [
        [s * 0.438, -0.076, 0.452],
        [s * 0.489, -0.043, 1.089],
        [s * 0.34, -0.112, 1.536],
        chin,
        crown,
        [s * 0.366, 0.259, 1.426],
        [s * 0.456, 0.338, 1.089],
        [s * 0.442, 0.318, 0.54],
      ],
      0.032,
      bronze,
      7,
    );
    stroke(
      m,
      [
        [s * 0.458, -0.041, 0.712],
        [s * 0.448, 0.31, 0.542],
        [s * 0.201, 0.439, 0.55],
        [0, 0.452, 0.55],
      ],
      0.039,
      carbon,
    );
    stroke(
      m,
      [
        [s * 0.469, -0.031, 1.14],
        [s * 0.448, 0.338, 1.093],
        [s * 0.201, 0.439, 1.086],
        [0, 0.457, 1.086],
      ],
      0.022,
      titanium,
    );
    rod(m, chin, [0, -0.114, 1.756], 0.025, carbon);
    rod(m, crown, [0, 0.204, 1.764], 0.027, bronze);
    for (const z of [-0.54, 0.77]) {
      const knee: XYZ = [s * 0.53, -0.492, z + 0.119];
      const heel: XYZ = [s * 0.614, -0.718, z - 0.162];
      rod(m, [s * 0.218, -0.196, z], knee, 0.077, bronze, 0.057, 8);
      rod(m, [s * 0.214, -0.186, z - 0.278], knee, 0.048, carbon, 0.043, 8);
      rod(m, knee, heel, 0.049, carbon, 0.059);
      rod(m, [s * 0.437, -0.331, z - 0.163], heel, 0.024, titanium, 0.021);
      rod(m, [s * 0.452, -0.492, z + 0.119], [s * 0.588, -0.492, z + 0.119], 0.08, carbon, 0.08, 12);
      m.place(s * 0.614, z - 0.16, 0, -0.746);
      carving(m, runner, 0x352e25, 1);
      m.place(0, 0);
    }
    for (let j = 0; j < 3; j++) {
      const z = 0.22 - 0.361 * j;
      rod(m, [s * 0.356, 0.171, z], [s * 0.561, 0.171, z], 0.142, carbon, 0.123, 12);
      rod(m, [s * 0.557, 0.171, z], [s * 0.602, 0.171, z], 0.096, bronze, 0.091, 10);
    }
    m.material = 5;
    m.box(s * 0.21, -0.306, 1.421, 0.157, 0.082, 0.167, carbon);
    m.material = 7;
    m.box(s * 0.21, -0.292, 1.508, 0.122, 0.045, 0.012, 0xffca82);
    m.material = 5;
    m.face(
      carbon,
      [s * 0.043, 0.112, -2.57],
      [s * 0.061, 0.168, -2.14],
      [s * 0.55, 0.427, -2.6],
      [s * 0.6, 0.427, -2.81],
    );
    m.face(bronze, [0, 0.12, -2.48], [s * 0.716, 0.136, -2.76], [s * 0.679, 0.136, -2.88], [0, 0.125, -2.61]);
    for (let j = 0; j < 7; j++) {
      const z = -1.201 + j * 0.083;
      rod(m, [s * 0.164, 0.031, z], [s * 0.273, 0.124, z], 0.019, titanium);
    }
    m.face(
      0xa02414,
      [s * 0.23, 0.245, -2.31],
      [s * 0.185, 0.212, -2.411],
      [s * 0.492, 0.364, -2.605],
      [s * 0.46, 0.373, -2.51],
    );
    rod(m, [s * 0.197, -0.154, 1.39], [s * 0.227, -0.139, 1.99], 0.016, carbon);
  }
  for (let i = 0; i < 9; i++) {
    const z = -0.849 + i * 0.081;
    rod(m, [-0.138, 0.292 + i * 0.013, z], [0.138, 0.292 + i * 0.013, z], 0.027, i === 4 ? 0x8c3613 : bronze, 0.027, 5);
  }
  m.material = 0;
}

const spin = 0.412;
const patrolRadius = 15.4;
export const glider: RigidBody = {
  build: body,
  pose: flight,
  pilot: {
    kind: "skiff",
    height: 0.265,
    color: "#ffd291",
    cockpit: desertDash,
    cruise: patrolRadius * spin,
    period: turn / spin,
    phaseAt: (x, z) => Math.atan2(z, x) / spin,
    airspace: {
      radius: 31,
      ceiling: 19,
      entry: 1.18 / spin,
      minimum(x, z) {
        const edge = Math.hypot(Math.max(0, Math.abs(x + 0.77) - 9.8), Math.max(0, Math.abs(z + 5) - 5.7));
        return 4.12 + 6.63 * Math.max(0, 1 - edge / 6.7);
      },
      orbit(seconds) {
        const a = seconds * spin;
        return {
          x: patrolRadius * Math.cos(a),
          z: patrolRadius * Math.sin(a),
          heading: -a,
          altitude: 10.83 + 1.56 * Math.cos(2 * a),
          bank: 0.146 + 0.06 * Math.sin(a),
        };
      },
    },
  },
};

// Wings are built in local coordinates so all six pivots share the hull's bank and pitch.
export function wings(m: Mesh, time: number, a: number) {
  const p = flight(time, a);
  m.place(p.x, p.z, p.heading, p.altitude, p.bank, p.pitch);
  m.material = 5;
  const open = Math.min(1, Math.sin(Math.PI * a) * 3);
  for (const s of [-1, 1])
    for (let j = 0; j < 3; j++) {
      const angle = 0.084 + 0.097 * j + open * 0.35 * Math.sin(a * turn * 23 - 0.49 * j) + 0.016 * Math.sin(time * 1.7);
      const sweep = 0.141 + 0.325 * j - open * 0.235;
      const length = 3.74 - j * 0.29;
      const root = 0.22 - 0.361 * j;
      const at = (u: number, v: number): XYZ => [
        s * (0.52 + Math.cos(sweep) * length * u * Math.cos(angle)),
        0.18 + length * u * Math.sin(angle) + 0.174 * Math.sin(u * Math.PI) - 0.046 * v,
        root - Math.sin(sweep) * length * u + v,
      ];
      rod(m, [s * 0.312, 0.184, root], at(0.136, 0), 0.067, bronze, 0.041, 8);
      for (let i = 1; i < 13; i++) {
        const u = i / 13,
          b = (i + 1) / 13;
        const w = (k: number) => 0.066 + 0.294 * Math.sin(k * Math.PI) ** 0.66;
        m.face(
          i === 10 ? 0x9e2619 : j % 2 ? 0x4b443c : 0x392d21,
          at(u, 0.025),
          at(b, 0.025),
          at(b, -w(b) * 0.56),
          at(u, -w(u) * 0.56),
        );
        m.face(0x8f806c, at(u, -w(u) * 0.56), at(b, -w(b) * 0.56), at(b, -w(b)), at(u, -w(u)));
        m.face(titanium, at(u, 0.025), at(b, 0.025), at(b, 0.048), at(u, 0.048));
        rod(m, at(u, 0.017), at(b, 0.017), 0.018, carbon, 0.013, 4);
        if (i % 3 === 1) rod(m, at(u, 0.013), at(b, -w(b)), 0.01, carbon, 0.009, 3);
      }
    }
  m.place(0, 0);
  m.material = 0;
}
