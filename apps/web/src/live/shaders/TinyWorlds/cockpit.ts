import { NORMAL_VERTEX, NORMAL_FRAGMENT } from "./surface";
import { flightSill } from "./carvings/flightSill";
import { steeringFork } from "./carvings/steeringFork";
import { carving, rod, stroke } from "./craft";
import type { Mesh, XYZ } from "./mesh";

// The right half of the dash. One unit is 100 marks on the instrument face.
const carbon = 0x091119,
  titanium = 0x344557,
  graphite = 0x162434;
const light = 0xffffff;

function rail(m: Mesh, points: XYZ[], radius: number) {
  m.material = 1;
  stroke(m, points, radius, light, 6);
  m.material = 0;
}

function bezel(m: Mesh) {
  function arc(r: number, z: number, i: number): XYZ {
    const a = (i * Math.PI) / 48;
    return [r * Math.sin(a), 0.416 + r * Math.cos(a), z];
  }
  const bands = [
    [0.866, -0.18, carbon],
    [0.865, 0.032, graphite],
    [0.833, 0.127, titanium],
    [0.818, 0.144, carbon],
    [0.788, 0.157, graphite],
    [0.773, 0.135, carbon],
    [0.761, 0.087, 0x030b11],
  ] as const;
  for (let i = 0; i < 30; i++) {
    for (let j = 1; j < bands.length; j++) {
      const [r, z] = bands[j - 1]!,
        [inner, depth, c] = bands[j]!;
      m.face(c, arc(r, z, i), arc(r, z, i + 1), arc(inner, depth, i + 1), arc(inner, depth, i));
    }
    m.face(0x030b11, [0, 0.416, 0.087], arc(0.761, 0.087, i), arc(0.761, 0.087, i + 1));
  }
  m.face(0x030b11, [0, 0.416, 0.086], [0.729, 0.139, 0.086], [0.665, -0.01, 0.086], [0, -0.01, 0.086]);
  // Recessed screens and the small hardware around the instrument cluster.
  m.face(carbon, [0.5, -0.32, -0.04], [0.5, 0.692, -0.04], [1.51, 0.616, -0.04], [1.93, -0.32, -0.04]);
  m.face(carbon, [1.36, -0.2, -0.18], [1.39, 0.52, -0.18], [1.8, 0.57, -0.18], [2.79, -0.2, -0.18]);
  m.face(0x040d14, [0.732, -0.07, 0.084], [0.812, 0.568, 0.084], [1.432, 0.514, 0.084], [1.644, -0.07, 0.084]);
  const border: XYZ[] = [
    [0.805, 0.589, 0.102],
    [1.44, 0.532, 0.102],
    [1.667, -0.08, 0.102],
  ];
  stroke(m, border, 0.032, graphite);
  rail(
    m,
    [
      [0.886, 0.607, 0.142],
      [1.413, 0.563, 0.142],
      [1.508, 0.35, 0.142],
    ],
    0.008,
  );
  for (const [x, y] of [
    [0.964, 0.529],
    [1.544, 0.237],
    [1.63, 0.084],
  ] as const) {
    rod(m, [x, y, 0.01], [x, y, 0.169], 0.039, titanium, 0.036, 10);
    rod(m, [x, y, 0.169], [x, y, 0.177], 0.02, carbon, 0.021, 8);
  }
}

export function handlebars(m: Mesh) {
  bezel(m);
  carving(m, steeringFork, graphite, 1);
  rail(
    m,
    [
      [1.519, 0.694, 0.23],
      [1.668, 0.899, 0.346],
      [1.842, 0.975, 0.367],
      [2.11, 0.896, 0.316],
      [2.28, 0.67, 0.116],
    ],
    0.015,
  );
  rod(m, [1.796, 0.58, 0.181], [3.5, -0.12, 0.45], 0.24, carbon, 0.248, 20);
  for (let i = 0; i < 17; i++) {
    const x = 2.053 + 0.085 * i;
    const at = (k: number): XYZ => [x + k, 0.58 - (x + k - 1.796) * 0.411, 0.181 + (x + k - 1.796) * 0.158];
    const r = i < 2 ? 0.269 : 0.252;
    m.material = i === 1 ? 1 : 0;
    rod(m, at(0), at(i === 0 ? 0.079 : 0.041), r, i === 1 ? light : i ? 0x0c1722 : titanium, r, 12);
  }
  m.material = 0;
  rod(m, [1.772, 0.088, 0.263], [1.91, 0.445, 0.45], 0.218, graphite, 0.183, 16);
  rod(m, [1.913, 0.453, 0.452], [1.94, 0.517, 0.482], 0.18, carbon, 0.16, 16);
  rail(
    m,
    [
      [1.768, 0.617, 0.468],
      [1.88, 0.674, 0.487],
      [1.992, 0.628, 0.469],
    ],
    0.014,
  );
  for (let i = 0; i < 4; i++) {
    const a = i * 0.063;
    rail(
      m,
      [
        [1.705 + a, 0.153, 0.491],
        [1.803 + a, 0.373, 0.57],
      ],
      0.014,
    );
  }
  // Knuckles wrap around the grip, with a recessed luminous strip at the wrist.
  m.oval(2.66, 0.234, 0.536, 0.59, 0.282, 0.231, carbon, 16, 7);
  for (let j = 0; j < 4; j++) {
    const x = 2.341 + 0.172 * j,
      y = 0.752 - 0.067 * j;
    rod(m, [x + 0.062, y - 0.19, 0.309], [x, y - 0.096, 0.494], 0.113, graphite, 0.11, 10);
    rod(m, [x, y - 0.096, 0.494], [x - 0.054, y - 0.206, 0.653], 0.11, carbon, 0.112, 10);
    rod(m, [x - 0.054, y - 0.206, 0.653], [x + 0.077, y - 0.47, 0.68], 0.112, carbon, 0.102, 10);
    rail(
      m,
      [
        [x - 0.107, y - 0.196, 0.738],
        [x - 0.056, y - 0.214, 0.766],
        [x + 0.021, y - 0.26, 0.758],
      ],
      0.011,
    );
  }
  rod(m, [2.501, 0.2, 0.609], [2.87, -0.157, 0.766], 0.254, carbon, 0.335, 14);
  rail(
    m,
    [
      [2.493, 0.263, 0.865],
      [2.625, 0.121, 0.968],
      [2.78, 0.069, 0.996],
      [2.957, 0.044, 0.96],
    ],
    0.021,
  );
  stroke(
    m,
    [
      [1.925, 0.766, -0.11],
      [2.296, 0.921, -0.173],
      [2.91, 0.699, -0.23],
      [3.256, 0.527, -0.208],
    ],
    0.041,
    titanium,
    8,
  );
}

export function canopy(m: Mesh) {
  bezel(m);
  carving(m, flightSill, graphite, 1);
  const seam: XYZ[] = [
    [1.312, 0.433, 0.008],
    [1.743, 0.631, 0.26],
    [2.017, 1.017, 0.32],
    [2.305, 1.197, 0.294],
    [2.961, 1.634, 0.158],
    [3.87, 2.004, -0.11],
  ];
  rail(m, seam, 0.014);
  stroke(
    m,
    seam.map(([x, y, z]): XYZ => [x + 0.119, y - 0.123, z + 0.027]),
    0.029,
    titanium,
  );
  m.face(carbon, [1.41, -0.43, -0.138], [1.81, 0.44, -0.138], [4.4, 1.23, -0.138], [6, -0.43, -0.138]);
  for (let j = 0; j < 8; j++) {
    const x = 1.849 + j * 0.09;
    const h = 0.371 + j * 0.045;
    rod(m, [x, h, 0.31], [x + 0.114, h + 0.251, 0.31], 0.036, carbon);
    if (j < 5)
      rail(
        m,
        [
          [x, h, 0.36],
          [x + 0.077, h + 0.172, 0.36],
        ],
        0.011,
      );
  }
  for (let i = 0; i < 3; i++) {
    const y = 0.43 - i * 0.095;
    stroke(
      m,
      [
        [1.796, y, 0.327],
        [2.7, y + 0.341, 0.31],
        [4, y + 0.7, 0.12],
      ],
      0.022,
      graphite,
    );
  }
}

// Only the outboard pieces move. The glass face stays aligned with its SVG marks.
export const COCKPIT_VERTEX = `#version 300 es
layout(location=0) in vec3 vertex;
layout(location=1) in vec3 pigment;
layout(location=2) in float light;
uniform vec4 mount;
${NORMAL_VERTEX}
out vec3 p;
out vec3 albedo;
flat out float strip;
void main(){
  sculpt=unpackNormal();
  sculpt.x*=gl_InstanceID==0?1.:-1.;
  p=vertex;
  p.x*=gl_InstanceID==0?1.:-1.;
  float weight=smoothstep(.88,2.2,abs(p.x));
  p.y+=weight*(p.x*mount.z*.057-.052*mount.w);
  p.x-=weight*mount.z*.132*(.7+p.z);
  vec2 screen=p.xy*(1.+.116*p.z*weight);
  gl_Position=vec4(screen*mount.xy-vec2(0.,1.),-p.z*.88,1.);
  albedo=pigment;
  strip=step(2.,light);
}`;

export const COCKPIT_FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 accent;
uniform vec4 mount;
in vec3 p;
${NORMAL_FRAGMENT}
in vec3 albedo;
flat in float strip;
out vec4 result;
void main(){
  vec3 n=surfaceNormal(p);
  vec3 ray=reflect(normalize(vec3(p.xy*.24,-1.)),n);
  float rim=pow(1.-abs(n.z),3.);
  float glint=pow(max(0.,1.-abs(ray.y-.45-mount.z*.32)),12.);
  float shine=clamp(albedo.g*4.,0.,1.);
  vec3 steel=albedo*(.48+.33*n.y)+shine*(vec3(.4,.53,.59)*glint+rim*.19);
  steel+=accent*(.15+.22*mount.w)*shine*pow(max(0.,ray.y),4.);
  steel+=accent*.05*exp(-abs(length(p.xy-vec2(0.,.416))-.82)*12.);
  result=vec4(mix(steel,accent*(1.+mount.w*.39),strip),1.);
}`;

export function desertDash(m: Mesh) {
  bezel(m);
  const copper = 0x856749,
    alloy = 0x39332d;
  m.face(alloy, [1.33, -0.38, 0], [1.61, 0.54, 0], [3.4, 1.06, 0], [5.3, -0.38, 0]);
  const frame: XYZ[] = [
    [1.43, 0.098, 0.22],
    [1.81, 0.704, 0.118],
    [2.79, 1.19, 0.093],
    [3.75, 3.8, 0.078],
  ];
  stroke(m, frame, 0.119, carbon, 8);
  stroke(
    m,
    frame.map(([x, y, z]): XYZ => [x - 0.071, y + 0.069, z + 0.068]),
    0.029,
    copper,
    6,
  );
  for (let j = 0; j < 6; j++) {
    const x = 1.748 + j * 0.143,
      y = 0.254 + j * 0.045;
    rod(m, [x, y, 0.11], [x + 0.06, y + 0.143, 0.112], 0.061, alloy, 0.053, 8);
    rod(m, [x + 0.06, y + 0.143, 0.112], [x + 0.085, y + 0.211, 0.129], 0.037, copper, 0.044, 7);
    if (j === 0 || j === 3)
      rail(
        m,
        [
          [x - 0.032, y - 0.085, 0.111],
          [x + 0.079, y - 0.052, 0.111],
        ],
        0.014,
      );
  }
  stroke(
    m,
    [
      [0.815, 0.68, 0.03],
      [1.42, 0.641, 0.036],
      [1.68, 0.374, 0.019],
    ],
    0.031,
    copper,
  );
  stroke(
    m,
    [
      [1.57, 0.094, 0.09],
      [2.75, 0.424, 0.102],
      [5, 0.52, 0.12],
    ],
    0.069,
    carbon,
  );
}
