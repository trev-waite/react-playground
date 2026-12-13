import { pressureHull } from "./carvings";
import { boulder, carving, dice, ring, rod, strip, stroke, turn } from "./craft";
import type { Mesh, XYZ } from "./mesh";
import type { Diorama, Pose } from "./scene";

const porcelain = 0xdfe6f2,
  alloy = 0x91a1b8,
  graphite = 0x293545,
  joint = 0x0a1322,
  panel = 0x1c3a61;
const amber = 0xff9443,
  signal = 0x82eeff,
  ice = 0xd8fbff,
  saffron = 0xe98426;
const hub: XYZ = [-5.66, 5.19, -2.61];

const lunar = `
float noiseAt(vec2 p) { return textureLod(grain,p,0.).r; }
vec3 background(vec2 p) {
  // Stars stay fixed in the night sky when the observer changes elevation.
  vec2 tile=p*1.17;
  vec2 cell=floor(tile);
  vec2 star=vec2(noiseAt((cell+.5)/128.),noiseAt((cell.yx+31.5)/128.))*.66+.17;
  float r=length(fract(tile)-star);
  float mag=noiseAt((cell+68.5)/128.);
  float s=(1.-smoothstep(.006,.032+.049*mag*mag,r))*smoothstep(.48,1.,mag);
  vec3 sky=vec3(.008,.012,.027)+s*mix(vec3(.58,.78,1.),vec3(1.,.9,.72),star.y);
  vec2 v=(p-vec2(9.5,6.44))/2.24;
  float d=length(v);
  float limb=exp(-abs(d-1.)*16.);
  vec3 glow=vec3(.16,.55,.97)*limb*smoothstep(-1.,.68,dot(v,vec2(-.63,.63)));
  if(d>1.)return sky+glow;
  vec3 norm=vec3(v,sqrt(1.-d*d));
  vec2 uv=vec2(atan(norm.x,norm.z),asin(norm.y))*.092;
  vec2 coast=v+.16*(vec2(noiseAt(uv*.61),noiseAt(uv*.43+.5))-.5);
  float north=length((coast-vec2(-.51,.44))*vec2(2.63,3.48));
  float south=length((coast-vec2(-.32+.27*coast.y,-.15))*vec2(5.6,2.57));
  float east=length((coast-vec2(.48,.57))*vec2(2.61,3.94));
  float land=1.-smoothstep(.89,1.06,min(north,min(south,east)));
  uv.y+=.009*sin(uv.x*51.+uv.y*21.);
  float cloud=smoothstep(.87,1.23,noiseAt(uv*vec2(.69,2.8))+noiseAt(uv*3.8)*.36);
  float day=smoothstep(-.08,.57,dot(norm,vec3(-.77,.56,.018)));
  vec3 ocean=mix(vec3(.035,.27,.68),vec3(.33,.51,.32),land);
  return vec3(.013,.029,.066)+mix(ocean,vec3(.84,.93,.99),cloud)*day+glow;
}
vec4 surface(vec3 n, int k) {
  vec3 p=worldPos;
  if(k==1) return vec4(albedo,1.);
  vec3 toEye=vec3(view.y*view.z,view.w,view.x*view.z);
  vec3 light=normalize(vec3(-.55,1.,.38));
  float sunlit=rigid ? 1.:exposure(.78);
  float key=max(0.,dot(light,n))*sunlit;
  float fresnel=pow(1.-max(0.,dot(n,toEye)),3.);
  float kicker=max(0.,dot(n,normalize(vec3(.7,.32,-.7))));
  float shine=pow(max(0.,dot(normalize(toEye+light),n)),32.)*sunlit;
  if(k==5){
    vec3 reflected=reflect(-toEye,n);
    float sheen=smoothstep(-.14,.47,reflected.y);
    return vec4(mix(vec3(.089,.64,.95),vec3(.028,.063,.18),sheen)+.39*fresnel+shine,.52);
  }
  if(k==6) return vec4(mix(vec3(.29,.083,.01),vec3(1.,.66,.17),smoothstep(-.23,.33,n.y))+.47*shine,1.);
  vec3 c=albedo;
  if(k==4) {
    float d=noiseAt(vec2(p.x+p.z,p.y)*.086);
    float layer=sin(24.*p.y+2.*p.z+p.x+3.*d);
    return vec4(vec3(.051,.073,.118)*(.79+.18*layer+.44*d)+vec3(.045,.23,.36)*exp(-5.*abs(p.y+.83)),1.);
  }
  if(k==3){
    float rock=texture(grain,p.xz*.08).r+texture(grain,(p.xz+.14*p.y)*.46).r-1.;
    c*=1.+.45*rock;
  }
  vec3 fill=vec3(.057,.079,.162)+vec3(.071,.095,.14)*max(0.,n.y);
  vec3 paint=c*(fill+key*vec3(.83,.88,.99)+kicker*vec3(.14,.36,.62));
  paint+=vec3(.094,.26,.46)*fresnel+shine*(k==3?.018:.209);
  float lamp=exp(-.82*length(p-vec3(3.76,1.7,2.03)));
  float dome=exp(-.95*max(0.,distance(p.xz,vec2(-4.9,3.77))-2.41)-abs(p.y-.8)*.42);
  paint+=vec3(.93,.36,.047)*lamp+vec3(.014,.26,.39)*dome;
  if(k==3)paint=mix(paint,vec3(dot(paint,vec3(.29,.54,.17))),.57);
  if(k==3)paint+=vec3(.045,.32,.67)*exp(-1.2*abs(p.z-3.4)-.44*abs(p.x-1.));
  return vec4(paint,1.);
}`;

const optics = `
vec3 finish(vec2 uv,vec3 c) {
  float lod=log2(float(textureSize(picture,0).y));
  vec3 core=textureLod(picture,uv,lod-7.).rgb;
  vec3 halo=textureLod(picture,uv,lod-5.2).rgb;
  vec3 sharp=texture(picture,uv).rgb;
  // Resolve the small stars where the surrounding field is black.
  c=mix(c,sharp,1.-smoothstep(.038,.096,halo.b));
  return c+max(vec3(0.),core-.55)*.51+max(vec3(0.),halo-.37)*.23;
}`;

const craters = [
  [-3.1, 8.08, 1.44],
  [4.96, 7.9, 1.06],
  [-9.02, -0.48, 1.36],
  [8.96, 2.33, 1.35],
  [0.72, -6.71, 2.03],
  [-6.9, 7.14, 0.71],
  [-0.34, 5.66, 0.72],
] as const;
function terrain(x: number, z: number) {
  const ridge = Math.max(0, Math.min(1, (-z - 5.11) * 0.233));
  const noise =
    Math.sin(1.34 * x + 0.5 * Math.cos(z * 4.7)) + 0.59 * Math.cos(1.33 * z + x) + 0.41 * Math.sin(z * 3.81 - x * 2.91);
  const rim = Math.max(0, Math.abs(x) - 9.05);
  let y = noise * (0.092 + ridge * 0.24) + 0.32 * rim ** 1.18;
  y +=
    ridge ** 1.52 *
    (2.18 + 0.71 * Math.sin(x * 0.79) + 0.67 * Math.sin(x * 0.43 - z * 1.23) + 0.31 * Math.cos(x * 3.74 + z));
  y += 0.24 * Math.sin(x + z * 2) * Math.min(1, rim);
  for (const [u, v, r] of craters) {
    const t = Math.hypot(x - u, z - v) / r;
    if (t < 1.64) y += r * (0.24 * Math.exp(-((t - 1) ** 2) * 23) - 0.39 * Math.max(0, 1 - t * t));
  }
  return y;
}

function regolith(m: Mesh) {
  const rng = dice(229);
  m.material = 3;
  let prev: XYZ[] = [];
  for (let j = 0; j <= 80; j++) {
    const z = j * 0.25 - 10;
    const row = Array.from({ length: 89 }, (_, i): XYZ => {
      const x = i * 0.25 - 11;
      return [x, terrain(x, z), z];
    });
    m.material = 3;
    if (j) {
      strip(m, 0x686974, prev, row, false);
      m.material = 4;
      for (const i of [0, 88])
        m.face(0x464958, prev[i]!, row[i]!, [row[i]![0], -1.01, z], [prev[i]![0], -1.01, z - 0.25]);
    }
    m.material = 4;
    if (j === 0 || j === 80)
      strip(
        m,
        0x464958,
        row,
        row.map(([x, , v]): XYZ => [x, -1.01, v]),
        false
      );
    prev = row;
  }
  m.material = 3;
  for (let j = 0; j < 224; j++) {
    const x = rng() * 20.85 - 10.425,
      z = rng() * 19 - 9.5;
    if (Math.abs(x) < 8.59 && z < 5.25 && z > -5.26) continue;
    if ((x > 5.93 && z < -1) || (z < -4 && Math.abs(x - 3.74) < 2.15)) continue;
    const r = 0.055 + 0.28 * rng() ** 3 + (z < -6 ? 0.59 * rng() : 0);
    boulder(m, x, terrain(x, z) - 0.094, z, r, r * 0.94, r * 0.8, j % 3 ? 0x6c6b79 : 0x4a495b, 6);
  }
  m.material = 0;
  m.box(0, -1.89, 0, 22, 0.91, 20, graphite);
  m.box(0, -1.61, 0, 22.04, 0.28, 20.04, joint);
  for (const s of [-1, 1]) {
    m.material = 1;
    m.box(0, -1.53, s * 10.028, 21.67, 0.052, 0.01, 0x5492c4);
    m.box(s * 11.028, -1.53, 0, 0.01, 0.052, 19.72, 0x5492c4);
    for (let j = -2; j <= 2; j++) m.box(j * 0.24 - 7.16, -1.66, s * 10.031, 0.105, 0.28, 0.027, j === -2 ? amber : ice);
    m.material = 0;
    for (let i = -4; i <= 4; i++) {
      m.box(i * 2.29, -1.84, s * 10.067, 0.079, 0.66, 0.061, graphite);
      m.box(s * 11.067, -1.84, i * 2.29, 0.061, 0.66, 0.079, graphite);
    }
  }
}

function band(m: Mesh, x: number, y: number, z: number, r: number, width: number, c: number, sides = 36) {
  const rim = ring(x, y, z, r, r, sides);
  stroke(m, [...rim, rim[0]!], width, c);
}

function habitat(m: Mesh, x: number, z: number, s: number) {
  m.place(x, z, 0, 0.23 + 1.84 * s);
  carving(m, pressureHull, porcelain, s);
  for (const sign of [-1, 1]) {
    for (const dz of [-1.92, 1.92]) {
      m.box(sign * 1.36 * s, -2.3 * s, dz * s, 0.36 * s, 1.68 * s, 0.41 * s, graphite);
      m.box(sign * 1.36 * s, -1.98 * s, dz * s, 0.71 * s, 0.27 * s, 0.77 * s, alloy);
    }
    for (let j = 0; j < 4; j++) {
      const u = (j - 1.5) * 1.12;
      m.box(sign * 1.807 * s, 0.03 * s, u * s, 0.1 * s, 0.61 * s, 0.98 * s, graphite);
      m.material = 1;
      m.box(sign * 1.872 * s, 0.13 * s, u * s, 0.061 * s, 0.28 * s, 0.8 * s, j % 3 === 0 ? ice : amber);
      m.material = 0;
    }
  }
  for (const z of [-2.46, -1.12, 1.12, 2.46]) {
    const rim = Array.from({ length: 27 }, (_, j): XYZ => {
      const a = (j / 26 - 0.5) * 4.96;
      return [1.844 * s * Math.sin(a), 1.776 * s * Math.cos(a), z * s];
    });
    stroke(m, rim, 0.066 * s, Math.abs(z) > 1.9 ? graphite : alloy);
  }
  m.box(0, 1.71 * s, 0, 0.94 * s, 0.18 * s, 4.82 * s, graphite);
  for (let i = -6; i < 7; i++) m.box(0, 1.89 * s, 0.34 * i * s, 0.88 * s, 0.046 * s, 0.12 * s, alloy);
  for (const [r, v, c] of [
    [1.22, 3.11, graphite],
    [1.1, 3.25, porcelain],
    [0.98, 3.36, amber],
    [0.898, 3.41, joint],
    [0.75, 3.49, alloy],
  ] as const) {
    m.material = c === amber ? 1 : 0;
    rod(m, [0, 0, (v - 0.22) * s], [0, 0, v * s], r * s, c, r * s, 32);
  }
  for (const [r, z, c] of [
    [1.08, 3.15, alloy],
    [0.92, 3.21, graphite],
    [0.79, 3.28, joint],
  ] as const)
    rod(m, [0, 0, -(z - 0.18) * s], [0, 0, -z * s], r * s, c, r * s, 24);
  for (let j = -4; j <= 4; j++)
    m.box(0, j * 0.146 * s, -3.29 * s, (1.33 - 0.04 * j * j) * s, 0.066 * s, 0.1 * s, alloy);
  for (const sign of [-1, 1]) {
    m.box(sign * 0.89 * s, 0.03 * s, -3.18 * s, 0.11 * s, 0.92 * s, 0.15 * s, saffron);
    m.material = 1;
    m.box(sign * 0.82 * s, 0.63 * s, -3.17 * s, 0.18 * s, 0.12 * s, 0.071 * s, amber);
    m.material = 0;
  }
  m.box(0, 0, 3.51 * s, 0.85 * s, 0.43 * s, 0.069 * s, joint);
  m.material = 1;
  m.box(0, 0.11 * s, 3.55 * s, 0.64 * s, 0.22 * s, 0.044 * s, signal);
  m.material = 0;
  for (let i = 0; i < 7; i++) {
    m.box(0, (-0.8 - 0.199 * i) * s, (3.51 + 0.29 * i) * s, 1.95 * s, 0.15 * s, 0.36 * s, graphite);
    m.box(0, (-0.74 - 0.199 * i) * s, (3.65 + 0.29 * i) * s, 1.96 * s, 0.078 * s, 0.068 * s, alloy);
  }
  for (const sign of [-1, 1]) {
    stroke(
      m,
      [
        [sign * s, -0.77 * s, 3.52 * s],
        [sign * s, 0.1 * s, 3.52 * s],
        [sign * s, -1.16 * s, 5.38 * s],
        [sign * s, -2 * s, 5.38 * s],
      ],
      0.052,
      saffron
    );
  }
  m.place(0, 0);
}

function greenhouse(m: Mesh, windows: boolean) {
  const x = -4.9,
    z = 3.77;
  if (!windows) {
    rod(m, [x, -0.29, z], [x, 0.79, z], 2.97, graphite, 2.85, 36);
    rod(m, [x, 0.66, z], [x, 1.04, z], 2.89, porcelain, 2.79, 36);
    m.material = 1;
    band(m, x, 0.54, z, 2.942, 0.066, signal);
    rod(m, [x, 0.94, z], [x, 1.06, z], 2.59, 0x2daccb, 2.59, 36);
    m.material = 0;
    for (let j = 0; j < 20; j++) {
      const a = (j * turn) / 20;
      m.box(x + Math.sin(a) * 2.09, 1, z + Math.cos(a) * 2.09, 0.28, 0.49 + (j % 4) * 0.21, 0.28, 0x60aa80);
    }
    rod(m, [x, 0.99, z], [x, 2.94, z], 0.34, graphite, 0.16, 12);
    m.material = 1;
    band(m, x, 2.74, z, 0.92, 0.069, ice);
    m.material = 0;
  }
  let last: XYZ[] = [];
  for (let j = 0; j <= 5; j++) {
    const a = (turn * j) / 20;
    const rim = ring(0, 0, 0, 2.77 * Math.cos(a), 2.77 * Math.cos(a), 15).map(([u, , v]): XYZ => {
      const r = (j * turn) / 30;
      return [x + u * Math.cos(r) - v * Math.sin(r), 1.04 + 2.49 * Math.sin(a), z + v * Math.cos(r) + u * Math.sin(r)];
    });
    if (j) {
      for (let i = 0; i < 15; i++) {
        const k = (i + 1) % 15;
        if (windows) {
          m.material = 5;
          m.face(panel, last[i]!, last[k]!, rim[k]!);
          m.face(panel, last[i]!, rim[k]!, rim[i]!);
        } else {
          rod(m, last[i]!, last[k]!, 0.041, alloy);
          rod(m, last[i]!, rim[k]!, 0.039, alloy);
          rod(m, last[i]!, rim[i]!, 0.039, porcelain);
        }
      }
    }
    last = rim;
  }
  m.material = 0;
}

function collector(m: Mesh, x: number, z: number) {
  rod(m, [x, -0.23, z], [x, 2.06, z], 0.18, graphite, 0.12, 8);
  m.place(x, z, -0.12, 2.04, 0, 0.44);
  m.box(0, 0, 0, 3.43, 0.16, 2.57, porcelain);
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 4; j++)
      m.box((i - 2.5) * 0.56, 0.16, (j - 1.5) * 0.62, 0.52, 0.056, 0.58, (i + j) % 2 ? panel : 0x244773);
  m.place(0, 0);
}

function astronaut(m: Mesh, x: number, z: number, angle: number) {
  m.place(x, z, angle, terrain(x, z));
  for (const s of [-1, 1]) {
    rod(m, [s * 0.15, 0.13, 0], [s * 0.15, 0.69, 0], 0.138, porcelain, 0.12, 9);
    m.box(s * 0.15, 0.015, 0.038, 0.24, 0.18, 0.39, graphite);
    rod(m, [s * 0.31, 1.13, 0], [s * 0.452, 0.71, 0.1], 0.13, porcelain, 0.102, 8);
    m.oval(s * 0.45, 0.7, 0.12, 0.12, 0.14, 0.12, graphite);
    m.box(s * 0.16, 0.38, 0, 0.24, 0.099, 0.26, saffron);
  }
  m.oval(0, 0.96, 0, 0.37, 0.47, 0.25, porcelain, 12, 8);
  m.box(0, 0.62, -0.277, 0.58, 0.81, 0.34, alloy);
  m.oval(0, 1.53, 0, 0.361, 0.383, 0.366, porcelain, 16, 10);
  m.material = 6;
  m.oval(0, 1.54, 0.19, 0.317, 0.26, 0.24, amber, 16, 8);
  m.material = 0;
  m.place(0, 0);
}

function rover(m: Mesh) {
  m.place(1.41, 6.58, 0.97, 0.47);
  m.box(0, 0, 0, 1.59, 0.4, 2.66, alloy);
  m.box(0, 0.41, -0.21, 1.29, 0.51, 1.39, porcelain);
  m.box(0, 0.44, 0.79, 1.3, 0.39, 0.53, saffron);
  for (const s of [-1, 1]) {
    for (let j = -1; j <= 1; j++) {
      rod(m, [s * 0.714, 0, j * 1.04], [s * 1.17, 0, j * 1.04], 0.465, joint, 0.465, 14);
      rod(m, [s * 1.17, 0, j * 1.04], [s * 1.21, 0, j * 1.04], 0.259, alloy, 0.259, 12);
    }
    m.material = 1;
    m.box(s * 0.52, 0.52, 1.09, 0.23, 0.14, 0.12, ice);
    m.material = 0;
  }
  rod(m, [0, 0.87, 0.35], [0, 1.87, 0.35], 0.068, graphite);
  m.box(0, 1.79, 0.34, 0.69, 0.3, 0.24, porcelain);
  for (const x of [-0.19, 0.19]) m.box(x, 1.83, 0.49, 0.186, 0.19, 0.11, joint);
  m.place(0, 0);
}

function dish(m: Mesh) {
  const at = (i: number, j: number): XYZ => {
    const r = i * 0.332;
    return [r * Math.sin((j * turn) / 48), 0.142 * r * r, r * Math.cos((j * turn) / 48)];
  };
  for (let i = 0; i < 10; i++)
    for (let j = 0; j < 48; j++) {
      const a = at(i, j),
        b = at(i, j + 1),
        c = at(i + 1, j + 1),
        d = at(i + 1, j);
      m.face(j % 3 ? porcelain : 0xcad6e8, a, b, c, d);
      if (j % 3 === 0) rod(m, a, d, 0.036, alloy);
      if (j % 6 === 0) rod(m, [a[0], a[1] - 0.08, a[2]], [d[0], d[1] - 0.08, d[2]], 0.097, graphite);
      if (i === 9) rod(m, c, d, 0.1, graphite);
    }
  rod(m, [0, -0.46, 0], [0, -0.025, 0], 0.47, alloy, 0.66, 16);
  m.material = 1;
  band(m, 0, 1.66, 0, 3.31, 0.054, signal, 48);
  m.material = 0;
  for (let j = 0; j < 4; j++) rod(m, at(9, j * 12), [0, 3.39, 0], 0.065, graphite);
  rod(m, [0, 3.03, 0], [0, 3.81, 0], 0.272, saffron, 0.19, 12);
  m.material = 1;
  rod(m, [0, 3.76, 0], [0, 3.91, 0], 0.206, ice, 0.18, 12);
  m.material = 0;
}

function aim(t: number, action = 0): Pose {
  const v = Math.min(1, action * 9, (1 - action) * 7);
  const lock = v * v * (3 - 2 * v);
  const drift = 1.18 + 0.65 * Math.sin(t * 0.28);
  return {
    x: hub[0],
    z: hub[2],
    altitude: hub[1],
    heading: drift + (0.97 - drift) * lock,
    bank: 0,
    pitch: 0.939 - 0.15 * lock,
  };
}

function station(m: Mesh) {
  regolith(m);
  const [x, , z] = hub;
  for (const [a, b, r, c] of [
    [-0.32, 0.64, 2.56, graphite],
    [0.64, 0.86, 2.36, porcelain],
    [0.86, 1.46, 1.62, graphite],
    [1.46, 1.68, 1.73, saffron],
    [1.68, 3.98, 1.13, porcelain],
    [3.98, 4.36, 0.62, graphite],
  ] as const)
    rod(m, [x, a, z], [x, b, z], r, c, r * 0.94, 24);
  for (let i = 0; i < 12; i++) {
    const a = (turn * i) / 12;
    rod(
      m,
      [x + 1.97 * Math.sin(a), 0.82, z + 1.97 * Math.cos(a)],
      [x + 0.86 * Math.sin(a), 3.89, z + 0.86 * Math.cos(a)],
      0.105,
      graphite
    );
  }
  m.oval(x, 4.38, z, 0.47, 0.49, 0.47, alloy, 12);
  rod(m, [x, 4.38, z], [x, 5.21, z], 0.26, graphite, 0.14, 12);
  habitat(m, 3.74, -1.94, 1.09);
  habitat(m, -0.53, -2.11, 0.77);
  greenhouse(m, false);
  collector(m, 7.98, -5.41);
  collector(m, 7.98, -1.96);
  for (let j = 0; j < 18; j++) {
    const x = -1.89 + j * 0.334;
    m.box(x, 0.17, 3.53, 0.32, 0.12, 1.34, j % 2 ? alloy : graphite);
    for (const s of [-1, 1]) {
      m.material = 1;
      m.box(x, 0.27, 3.53 + s * 0.67, 0.31, 0.051, 0.059, j % 4 ? signal : ice);
      m.material = 0;
    }
  }
  for (const x of [-1.62, 5.81]) {
    const z = -5.78;
    rod(m, [x, 0, z], [x, 6.66, z], 0.174, alloy, 0.057, 8);
    m.box(x, 4.72, z, 0.32, 0.97, 0.41, porcelain);
    for (let i = 0; i < 4; i++) rod(m, [x - 0.52, 5.1 + i * 0.24, z], [x + 0.52, 5.1 + i * 0.24, z], 0.037, graphite);
    m.material = 1;
    m.oval(x, 6.67, z, 0.096, 0.14, 0.096, amber);
    m.material = 0;
  }
  for (let i = 0; i < 5; i++) {
    const x = -1.77 + i * 1.64,
      z = 4.74;
    const y = terrain(x, z);
    rod(m, [x, y - 0.11, z], [x, y + 0.54, z], 0.051, graphite);
    m.material = 1;
    rod(m, [x, y + 0.46, z], [x, y + 0.73, z], 0.078, i === 4 ? amber : ice, 0.074, 8);
    m.material = 0;
  }
  rover(m);
  astronaut(m, 5.34, 4.59, -0.67);
  astronaut(m, -1.55, 5.14, 0.74);
  for (let j = 0; j < 18; j++) {
    const x = -0.04 - j * 0.073 + (j % 2) * 0.19,
      z = 8.96 - j * 0.21;
    m.box(x, terrain(x, z) + 0.019, z, 0.14, 0.034, 0.23, graphite);
  }
}

export const survey: Diorama = {
  name: "Survey",
  triangles: 44000,
  camera: { yaw: 0.47, tilt: 0.404, centerY: 3.16, centerDepth: 1.55, focus: -0.043, frame: [34.2, 22.7] },
  art: { fragment: lunar, post: optics },
  action: {
    label: "Send signal",
    icon: "M4 4a8.5 8.5 0 0 0 12 12L4 4Zm6 6 4-4m-1-4a5 5 0 0 1 5 5M7 15l-2 3h9",
    target: [-5.66, 6.38, -2.61],
    radius: 3.51,
    duration: 4.8,
  },
  bodies: [{ build: dish, pose: aim, shadowAtRest: true }],
  build: station,
  glass: m => greenhouse(m, true),
  animate(m, t, a = 0) {
    m.material = 1;
    for (let j = 0; j < 2; j++) {
      const x = j ? 5.81 : -1.62;
      const r = 0.076 + 0.11 * Math.max(0, Math.cos(t * 3.7 + j)) ** 8;
      m.oval(x, 6.71, -5.78, r, r, r, 0xff5134);
    }
    for (let j = 0; j < 4; j++) {
      const v = (t * 0.44 + 0.25 * j) % 1;
      m.box(-1.91 + v * 5.62, 0.307, 3.54, 0.31, 0.045, 1.22, signal);
    }
    if (!a) return;
    const pose = aim(t, a);
    m.place(pose.x, pose.z, pose.heading, pose.altitude, 0, pose.pitch);
    for (let j = 0; j < 4; j++) {
      const v = (a - 0.103 - j * 0.115) * 2.32;
      if (v > 0 && v < 1) band(m, 0, 3.93 + v * 3.69, 0, 0.33 + v * 2.45, 0.082 * (1 - v) + 0.036, signal, 40);
    }
    m.place(0, 0);
    if (a > 0.71) {
      const r = 10.83 * (a - 0.71);
      band(m, -4.9, 1.1 + 2.45 * Math.cos(r * 0.52), 3.77, 2.84 * Math.sin(r * 0.52), 0.09 * Math.sin(r), amber);
    }
  },
};
