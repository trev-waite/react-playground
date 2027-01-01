import { onsenLight } from "./bakes/onsenLight";
import { hinokiStave } from "./carvings/hinokiStave";
import { kawara } from "./carvings/kawara";
import { kumo } from "./carvings/kumo";
import { mapleLeaf } from "./carvings/mapleLeaf";
import { pailBand } from "./carvings/pailBand";
import { shelfStone } from "./carvings/shelfStone";
import { splitStone } from "./carvings/splitStone";
import { toroPost } from "./carvings/toroPost";
import { toroStone } from "./carvings/toroStone";
import { boulder, carving, currentLines, curtain, dice, disc, ring, pull, rod, slab, stairs, strip, stroke, turn } from "./craft";
import type { Mesh, XYZ } from "./mesh";
import type { Diorama } from "./scene";
import { paperGrain, tabletop } from "./studio";

const walnut = 0x824226,
  cedar = 0xbc6737,
  maple = 0xf6c080,
  red = 0xe13e21,
  brass = 0xffbc57;
const moss = 0x9c9d45,
  bark = 0x61311e,
  coal = 0x4d3836,
  cream = 0xffe2b6;
/** Materials shaded as a glossy coat over their paint. */
const lacquer = 3,
  tile = 5;
const porch = stairs(3, 4.57, 0, .36, .164, .49, .17);
const pail = { x: 5.87, z: 2.92 };
const falls = { x: 2.8, y: 5.98, z: -3.98, width: 1.88, run: 1.91, drop: 4.02 };

const varnish = `${tabletop}
vec3 background(vec2 p) {
  if(riding){
    vec3 d=normalize(worldPos);
    float a=atan(d.x,d.z);
    vec3 c=mix(vec3(.974,.897,.735),vec3(.721,.856,.797),smoothstep(.05,.69,d.y));
    for(int i=0;i<4;i++){
      float k=float(i);
      float ridge=.12-.088*k+.094*cos(5.*a+k*1.97)+.051*sin(9.*a+.78*k)+.025*cos(14.*a-k);
      vec3 layer=mix(vec3(.841,.795,.644),vec3(.317,.391,.254),k*.306);
      layer+=.038*(textureLod(grain,vec2(a*.31,d.y*.47)+k*.26,0.).r-.5);
      c=mix(layer,c,smoothstep(ridge-.003,ridge+.003,d.y));
    }
    return c;
  }
  return vec3(.954,.922,.897)-vec3(.97,1.,1.)*tableShadow(p,-1.9);
}
vec4 surface(vec3 n,int k) {
  vec3 p=worldPos;
  if(k==8){
    float opacity=.21+.21*(1.-abs(n.y));
    return vec4(mix(vec3(.79,.88,.81),vec3(1.,.944,.805),smoothstep(2.,4.1,p.y)),opacity*(1.-smoothstep(2.68,4.6,p.y)));
  }
  float sunlit=exposure(1.24);
  float light=max(0.,dot(n,normalize(vec3(-.55,1.,.38))));
  vec2 chip=vec2(p.x+p.z*.57,p.y+.36*p.z-.18*p.x);
  float grainy=k==9?.147*(texture(grain,chip*vec2(.067,.098)).r-.5):timber(p,n);
  vec3 c=albedo;
  if(k==1) return vec4(vec3(1.,.65,.19)+vec3(.17,.29,.36)*max(0.,1.-abs(n.y)),1.);
  if(k==10){
    vec2 cut=vec2(atan(p.x-${pail.x},p.z-${pail.z}),p.y);
    grainy=.18*(texture(grain,cut*vec2(.49,.04)).r-.5)+.027*sin(72.*cut.x+.5*sin(5.*p.y));
  }
  if(k==6) {
    vec2 cut=vec2(atan(p.x-5.21,(p.z+6.45)*1.68),p.y);
    grainy=.22*(texture(grain,cut*vec2(.38,.023)).r-.5)+.034*sin(46.*cut.x+sin(p.y*2.));
  }
  if(k==2){
    vec2 uv=p.xz+vec2(.03,.69)*p.y;
    float flow=sin(uv.x*3.+uv.y+sin(uv.y*2.))+cos(uv.y*1.4+uv.x*.63);
    float ripple=smoothstep(.88,1.,cos(flow*6.+uv.x*3.));
    float curving=length(uv-vec2(2.73,8.2));
    ripple+=.77*smoothstep(.91,1.,sin(14.*curving+flow*2.))*exp(-curving*.53);
    c=mix(vec3(.031,.332,.328),vec3(.51,.815,.712),.33+.156*flow+.37*ripple);
    c*=.68+.32*sunlit;
    c+=vec3(.014,.084,.105)*max(0.,n.y);
    n=reliefNormal(p,n,.005*flow+.004*ripple);
    vec3 toEye=directionToEye(p);
    vec3 skyRay=reflect(-toEye,n);
    float fresnel=fifth(1.-clamp(dot(n,toEye),0.,1.));
    // The bake doubles as a reflection probe: where the bank hides the sky, the pool mirrors the lit bank.
    vec4 field=baked(p,vec3(0.,1.,0.));
    vec3 mirrored=mix(field.rgb*1.6+vec3(.07,.05,.04),vec3(.48,.62,.53),field.a*field.a);
    c+=mirrored*(.13+.55*fresnel)*smoothstep(-.28,.21,skyRay.y);
    return vec4(c,1.);
  }

  if(k==11){
    float dye=texture(grain,p.xy*vec2(.57,.11)).r-.5;
    float border=1.-smoothstep(.012,.028,abs(p.y-2.472-.018*round((p.x+5.64)/.58)));
    // Screen print follows the folds and breaks at each split in the noren.
    vec2 q=p.xy-vec2(-5.64,3.02);
    float bowl=abs(length(q*vec2(.356,1.))-.21);
    float steam=abs(q.x-.043*sin(16.*q.y)-.2*clamp(round((q.x-.043*sin(16.*q.y))/.2),-1.,1.));
    float mark=min(max(bowl-.031,q.y),max(steam-.026,abs(q.y-.23)-.205));
    float aa=max(.002,fwidth(mark)*.62);
    vec3 cloth=mix(c,vec3(.65,.53,.38),.66*border);
    cloth=mix(cloth,vec3(1.,.862,.63),1.-smoothstep(-aa,aa,mark));
    return vec4(cloth*(.86+.21*light+.13*dye)+vec3(.11,.044,.012)*sunlit,1.);
  }
  if(k==4)return vec4(c,1.);
  vec3 eyeDir=directionToEye(p);
  // Lacquer fills the grain of the wood beneath it.
  if(k==${lacquer})grainy*=.25;
  n=reliefNormal(p,n,.013*grainy);
  float ao=cover(p,n);
  vec4 field=baked(p,n);
  const vec3 L=normalize(vec3(-.55,1.,.38));
  const vec3 sunColor=vec3(1.27,1.04,.83);
  if(k==${lacquer}||k==${tile}){
    bool glazed=k==${tile};
    vec3 fill=(glazed?vec3(.53,.431,.383):vec3(.5,.31,.2))*(.55+.45*field.a)+.35*field.rgb;
    c=studioLight(albedo*(1.+grainy),n,eyeDir,L,sunColor*(glazed?1.:1.5)*sunlit,fill,glazed?.36:.19,0.);
    return vec4(c*(.67+.33*ao),1.);
  }
  float rim=pow(1.-clamp(dot(n,eyeDir),0.,1.),3.);
  c*=1.+grainy*(albedo.g>albedo.r*.91&&albedo.b<.4?.45:1.);
  c*=(vec3(.72,.62,.59)+.14*n.y)*(.55+.45*field.a)+.5*field.rgb+.33*light*sunlit+vec3(.05,.06,.08)*sunlit;
  c*=.73+.27*ao;
  vec3 lacquer=studioLight(albedo,n,eyeDir,L,sunColor*sunlit,vec3(.53,.431,.383),.414+.087*grainy,0.);
  c=mix(c,lacquer*(1.+grainy*.63)*(.67+.33*ao),.29);
  c+=vec3(.14,.095,.06)*rim+.018;
  vec3 porch=vec3(abs(p.x+5.64)-1.96,p.y-2.93,p.z-4.87);
  float lantern=exp(-1.87*length(porch))+exp(-1.66*length(p-vec3(6.91,3.88,.34)));
  c+=vec3(.85,.34,.046)*lantern;
  float bank=exp(-abs(length((p.xz-vec2(2.97,-.95))*vec2(.81,1.1))-2.169)-abs(p.y-1.93));
  c+=vec3(.016,.095,.082)*bank;
  return vec4(c,1.);
}`;

const evening = `${paperGrain}
vec3 finish(vec2 uv,vec3 c){
  float dusk=smoothstep(.0,.19,action)*(1.-smoothstep(.68,1.,action));
  float lit=smoothstep(.78,.97,c.r)*(1.-smoothstep(.42,.81,c.b));
  c*=mix(vec3(1.),vec3(.733,.733,.815),dusk*(1.-lit));
  return printWood(uv,c);
}`;

function roof(m: Mesh, x: number, y: number, z: number, w: number, d: number, h: number, paint: number, tiled = false) {
  const point = (u: number, v: number, b: number): XYZ => [
    x + u * w * 0.5,
    y + h * (0.5 + 0.49 * Math.cos(Math.PI * u) + 0.14 * Math.pow(u, 6) + 0.065 * v * v) + b,
    z + v * d * 0.5,
  ];
  for (let i = 0; i < 24; i++) {
    const a = i / 12 - 1,
      b = (i + 1) / 12 - 1;
    const tilt = (u: number, v: number): XYZ => [
      (2 * h * (0.49 * Math.PI * Math.sin(Math.PI * u) - 0.84 * u ** 5)) / w,
      1,
      (-0.26 * h * v) / d,
    ];
    for (let j = 0; j < 5; j++) {
      const front = 1 - j * 0.4,
        back = front - 0.4;
      m.face(paint, point(a, front, 0), point(b, front, 0), point(b, back, 0), point(a, back, 0), [
        tilt(a, front),
        tilt(b, front),
        tilt(b, back),
        tilt(a, back),
      ]);
    }
    m.face(walnut, point(a, 1, -0.22), point(a, -1, -0.22), point(b, -1, -0.22), point(b, 1, -0.22));
    for (const v of [-1, 1]) {
      m.face(paint, point(a, v, 0), point(b, v, 0), point(b, v, -0.24), point(a, v, -0.24));
      rod(m, point(a, v, -0.22), point(b, v, -0.22), 0.085, cedar);
      m.face(
        maple,
        point(a, v * 0.72, -0.2),
        point(b, v * 0.72, -0.2),
        [x + b * w * 0.5, y - 0.2, z + v * d * 0.36],
        [x + a * w * 0.5, y - 0.2, z + v * d * 0.36],
      );
    }
    if (tiled) continue;
    for (let j = 1; j < 5; j++) {
      const v = j * 0.4 - 1;
      rod(m, point(a, v, 0.016), point(b, v, 0.016), 0.026, 0x372426);
    }
    if (i % 3 === 0)
      for (let j = 0; j < 5; j++) {
        const at = (k: number) => point(a, -1 + 0.4 * k, 0.012);
        rod(m, at(j), at(j + 1), 0.044, bark, 0.044, 4);
      }
  }
  if (tiled) m.material = tile;
  for (const u of [-1, 1]) rod(m, point(u, -1, -0.1), point(u, 1, -0.1), 0.15, paint, 0.15, 10);
  rod(m, point(0, -1.05, 0.03), point(0, 1.05, 0.03), 0.23, paint, 0.23, 14);
  m.material = 0;
  rod(m, point(0, 1.05, 0.03), point(0, 1.1, 0.03), 0.17, brass, 0.17, 14);
}

function lantern(m: Mesh, x: number, y: number, z: number, s: number) {
  m.material = 1;
  m.oval(x, y, z, 0.36 * s, 0.53 * s, 0.36 * s, brass, 16, 10);
  m.material = 0;
  for (const j of [-1, 1]) rod(m, [x, y + j * 0.45 * s, z], [x, y + j * 0.58 * s, z], 0.2 * s, bark, 0.2 * s, 10);
  for (let i = -2; i <= 2; i++) {
    const r = s * (0.36 - 0.016 * i * i);
    const rim = ring(x, y + i * 0.14 * s, z, r, r, 16);
    stroke(m, [...rim, rim[0]!], 0.018, cedar);
  }
}

function bathhouse(m: Mesh) {
  m.place(-5.64, 1.3, 0, 1.02);
  slab(m, 0, 0, 0.34, 6.92, 0.51, 6.66, 0.2, 0xc28e69);
  slab(m, 0, 0.49, 0, 5.98, 3.08, 4.82, 0.15, maple);
  for (const z of [-2.42, 2.42]) {
    for (const y of [0.51, 1.05, 3.18]) m.box(0, y, z, 6.3, 0.24, 0.26, walnut);
    for (const x of [-2.96, -1.69, 0, 1.69, 2.96]) m.box(x, 0.53, z, 0.26, 3.1, 0.28, walnut);
  }
  for (const x of [-3, 3]) {
    for (const y of [0.51, 1.05, 3.18]) m.box(x, y, 0, 0.24, 0.24, 4.9, walnut);
    m.material = 1;
    m.box(x, 1.4, 0, 0.15, 1.35, 2.76, brass);
    m.material = 0;
    for (let j = -3; j <= 3; j++) m.box(x, 1.32, j * 0.46, 0.26, 1.49, 0.085, bark);
    for (const y of [1.34, 2, 2.72]) m.box(x, y, 0, 0.26, 0.094, 2.86, bark);
  }
  for (let i = 0; i < 12; i++) m.box((i - 5.5) * 0.26, 0.52, 2.57, 0.24, 2.4, 0.13, i % 2 ? cedar : walnut);
  for (const x of [-2.46, 2.46]) {
    slab(m, x, 0.51, 3.42, 0.39, 2.41, 0.39, 0.07, walnut);
    for (const y of [0.51, 2.65]) m.box(x, y, 3.42, 0.48, 0.23, 0.48, brass);
    lantern(m, x * 0.81, 2.01, 3.52, 1.11);
  }
  rod(m, [-1.8, 2.82, 3.46], [1.8, 2.82, 3.46], 0.07, bark);
  for (const s of [-1, 1]) {
    pull(m, s * .39, 1.29, 2.635, .391, .035, brass);
    rod(m, [s * 1.731, 2.815, 3.46], [s * 1.731, 2.921, 3.46], .038, brass);
  }
  m.box(0, .516, 2.756, 3.19, .064, .27, bark);
  m.material = 11;
  for (let j = -2; j <= 2; j++) {
    const center = j * .58;
    for (const s of [-1, 1]) m.box(center + s * .186, 2.599, 3.51, .092, .255, .089, 0x263757);
    const hem: XYZ[] = [], top: XYZ[] = [];
    for (let i = 0; i <= 12; i++) {
      const u = i / 12, x = center + (u - .5) * .548;
      const fold = Math.sin(u * 10 + j * 1.2);
      hem.push([x, 1.344 + .018 * j + .035 * fold, 3.541 + .018 * fold]);
      top.push([x, 2.65, 3.539 + .009 * fold]);
    }
    strip(m, 0x283853, hem, top, false);
  }
  m.material = 0;
  for (const x of [-2.53, 2.53]) {
    for (const z of [-1.86, -1.13, -0.4, 0.33, 1.06, 1.79]) m.box(x, 3.12, z, 1.54, 0.19, 0.17, bark);
  }
  for (let i = 0; i < porch.count; i++) slab(m, 0, porch.bottom(i), porch.center(i), 3.85, porch.thickness, porch.depth, 0.05, maple);
  roof(m, 0, 3.39, 0, 7.65, 6.24, 1.77, coal, true);
  m.material = tile;
  for (let i = -9; i <= 9; i++) {
    const v = i / 9;
    m.place(-5.64, 1.3 + v * 3.12, 0, 4.41 + .115 * v * v);
    carving(m, kawara, i % 2 ? 0x583e37 : 0x61463e, 1);
  }
  m.material = 0;
  m.place(-5.64, 1.3, 0, 1.02);
  roof(m, 0, 2.89, 3.17, 6, 1.9, 0.78, 0x754532);
  slab(m, -1.96, 3.87, 0.65, 1.04, 1.69, 1.04, 0.14, walnut);
  slab(m, -1.96, 5.48, 0.65, 1.31, 0.24, 1.31, 0.12, cedar);
  m.place(0, 0);
}

function tree(m: Mesh, x: number, y: number, z: number, s: number, color: number, pruned = false) {
  const p = (u: number, v: number, w: number): XYZ => [x + u * s, y + v * s, z + w * s];
  const wood = color === 0xffb32c ? 0xffda9e : walnut;
  rod(m, p(0, -0.17, 0), p(0.24, 1.18, 0.06), 0.46 * s, wood, 0.27 * s, 12);
  rod(m, p(0.24, 1.16, 0.06), p(-0.31, 2.23, 0), 0.3 * s, wood, 0.18 * s, 12);
  const rng = dice(673);
  for (let i = 0; i < 5; i++) {
    const a = i * 2.37,
      r = i === 4 ? 0 : 1.35 - i * 0.1;
    const u = r * Math.cos(a),
      w = r * Math.sin(a),
      v = 1.66 + i * 0.42;
    rod(m, p(i > 1 ? -0.21 : 0.23, i > 1 ? 2 : 1.1, 0), p(u, v, w), 0.217 * s, wood, 0.11 * s, 10);
    const [cx, cy, cz] = p(u, v, w);
    if (pruned) {
      // Scalloped pads, with each flute continuing from the lip to the crown.
      let lower: XYZ[] = [];
      for (const [height, width] of [
        [-0.24, 0.33],
        [-0.139, 0.96],
        [0.03, 1.07],
        [0.25, 0.91],
        [0.42, 0.59],
        [0.49, 0.23],
      ] as const) {
        const next = ring(cx, cy + height * s, cz, width * s, width * s * 0.87, 24);
        next.forEach((q, j) => {
          const ridge = Math.sin(2.4 * j) * 0.065 + Math.cos(j * Math.PI) * 0.048;
          q[0] += (q[0] - cx) * ridge;
          q[2] += (q[2] - cz) * ridge;
          q[1] += 0.03 * s * Math.cos(j * 1.31);
        });
        if (lower.length) strip(m, height < 0 ? color - 0x1a1808 : color, lower, next);
        else disc(m, color, next, [cx, cy - 0.26 * s, cz]);
        lower = next;
      }
      disc(m, color, lower, [cx, cy + 0.52 * s, cz]);
      continue;
    }
    for (let j = 0; j < 9; j++) {
      const t = (j * turn) / 9;
      const point = (l: number, b: number, h: number) =>
        p(u + l * Math.sin(t) + b * Math.cos(t), v + h, w + l * Math.cos(t) - b * Math.sin(t));
      const tip = point(1.11, 0, -0.16 - rng() * 0.31);
      const mid = point(0.57, 0, 0.32);
      const top = point(0.09, 0, 0.39);
      const notch = point(0.9, 0, 0.098);
      const normal = (a: number, b: number): XYZ => [
        a * Math.sin(t) + b * Math.cos(t),
        1,
        a * Math.cos(t) - b * Math.sin(t),
      ];
      for (const side of [-1, 1]) {
        const first = point(0.48, 0.195 * side, 0.23);
        const edge = point(0.82, 0.31 * side, 0.036);
        const flank = point(0.99, 0.168 * side, -0.134);
        const shade = j % 3 ? color : color - 0x0b0804;
        const crown = normal(0.03, 0.22 * side),
          n1 = normal(0.245, 0.41 * side),
          n2 = normal(0.796, 0.5 * side);
        const n3 = normal(1.84, 0.57 * side),
          n4 = normal(2.49, 0.51 * side);
        m.face(shade, top, mid, first, undefined, [crown, n1, normal(0.31, side)]);
        m.face(shade, mid, notch, edge, first, [n1, n2, normal(0.8, side), normal(0.31, side)]);
        m.face(shade, notch, tip, flank, edge, [n2, n4, n3, normal(0.8, side)]);
        const keel = point(0.51, 0.12 * side, -0.23);
        m.face(shade, first, edge, keel, top);
        m.face(shade, edge, flank, tip, keel);
      }
    }
    m.oval(cx, cy + 0.26 * s, cz, 0.48 * s, 0.25 * s, 0.48 * s, color, 12);
    m.place(cx, cz, i * 2.16, cy + 0.48 * s, 0.13);
    carving(m, mapleLeaf, color, 1.29 * s);
    m.place(0, 0);
  }
}

function bridge(m: Mesh) {
  m.place(1.81, 6.3);
  const p = (i: number, h: number, v: number): XYZ => [i * 3.21, 1.02 + 0.91 * (1 - i * i) + h, v];
  for (let i = -10; i < 10; i++) {
    const a = i / 10,
      b = (i + 1) / 10;
    m.face(i % 2 ? maple : 0xe5a161, p(a, 1e-3, 1.2), p(b - 0.003, 0, 1.2), p(b - 0.003, 0, -1.2), p(a, 0, -1.2));
    for (const v of [-1.2, 1.2]) {
      m.material = lacquer;
      m.face(red, p(a, 0, v), p(b, 0, v), p(b, -0.44, v), p(a, -0.44, v));
      rod(m, p(a, 0.9, v), p(b, 0.9, v), 0.112, red, 0.112, 8);
      rod(m, p(a, 0, v), p(b, 0, v), 0.075, red);
      if (i % 5 === 0 || i === 9) {
        const u = i === 9 ? 1 : a;
        rod(m, p(u, 0, v), p(u, 1.08, v), 0.14, red, 0.14, 10);
        m.material = 0;
        m.oval(...p(u, 1.15, v), 0.163, 0.163, 0.163, brass, 16, 8);
      }
      m.material = 0;
    }
  }
  m.place(0, 0);
}

function village(m: Mesh) {
  const rng = dice(940);
  slab(m, 0, -1.92, 0, 22, 1.72, 20, 1.53, walnut);
  slab(m, 0, -0.24, 0, 21.96, 0.32, 19.96, 1.49, cedar);
  m.material = 2;
  slab(m, 0, 0.08, 0, 21.73, 0.21, 19.8, 1.46, 0x4cc1b2);
  m.material = 0;
  for (const [x, z, w, d] of [
    [-5.92, 0, 10.12, 19.98],
    [7.86, 0, 6.25, 19.98],
    [1.41, -4.1, 9, 11.6],
  ] as const) {
    slab(m, x, 0.06, z, w, 0.76, d, 1.36, maple);
    slab(m, x, 0.78, z, w, 0.27, d, 1.35, moss);
  }
  for (const [x, z, w, d, h] of [
    [-4.2, -5.96, 12.5, 7.61, 3.08],
    [-3.27, -6.77, 9.54, 6.38, 5.76],
    [6.3, -6.39, 8.89, 6.9, 3.49],
  ] as const) {
    for (let i = 0; i < 3; i++)
      slab(m, x, 1 + (i * (h - 1)) / 3, z, w, (h - 1) / 3, d, 1.36, [walnut, cedar, maple][i]!);
    slab(m, x, h, z, w, 0.46, d, 1.34, moss);
  }
  m.material = 6;
  let previous: XYZ[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const r = 5.11 * (1 - t) ** 1.13 + 0.73;
    const rim = ring(5.21, 3.09 + 8.62 * (1.12 * t - 0.12 * t ** 6), -6.45, r, r * 0.551, 64);
    rim.forEach((p, j) => {
      const a = (j * turn) / 64;
      p[1] += (0.65 * Math.sin(6 * a) + 0.46 * Math.cos(9 * a)) * Math.exp(-0.29 * (i - 8) ** 2);
      const fold = 0.061 * Math.cos(6 * a + 0.36 * t) + 0.037 * Math.sin(11 * a);
      p[0] += (p[0] - 5.21) * fold;
      p[2] += (p[2] + 6.45) * fold;
    });
    if (i) strip(m, i > 8 ? cream : i > 3 ? 0xae6338 : walnut, previous, rim);
    previous = rim;
  }
  disc(m, cream, previous, [5.21, 11.85, -6.45]);
  m.material = 0;
  for (const [x, y, z, s] of [
    [-0.6, 10.64, -7.8, 1.55],
    [8.71, 8.91, -3.47, 1.08],
  ] as const) {
    m.place(x, z, -0.47, y);
    carving(m, kumo, 0xe9ae6e, s);
  }
  m.place(0, 0);
  for (let i = 0; i < 26; i++) {
    const x = -7.11 + rng() * 7.72,
      z = -9.4 + rng() * 1.01;
    m.oval(x, 6.19, z, 0.24 + rng() * 0.49, 0.24 + rng() * 0.34, 0.41, i % 2 ? 0x858632 : 0x9d9936, 10);
  }
  tree(m, -6.2, 6.19, -6.24, 1.14, 0x747e2a, true);
  tree(m, -2.38, 6.19, -5.63, 0.92, 0x8f982f, true);
  tree(m, -8.66, 3.52, -3.79, 0.94, 0x727829, true);
  tree(m, 8.65, 3.91, -4.51, 1.01, 0x756f25, true);
  tree(m, 9.17, 1.03, -0.8, 1.32, 0xffb32c);
  tree(m, -9.48, 1, 2.05, 1.17, 0xed4420);
  tree(m, 8.16, 1, 7.45, 0.91, 0xea451b);
  bathhouse(m);
  m.material = 9;
  for (let i = 0; i < 13; i++) {
    const x = 0.02 + (i % 5) * 1.38;
    if (i >= 5 && Math.abs(x - 2.8) < 1.26) continue;
    boulder(
      m,
      x,
      1,
      -4.95 + Math.floor(i / 5) * 0.85,
      0.96,
      4.68 - Math.floor(i / 5) * 1.22,
      0.94,
      i % 2 ? 0x977666 : 0xb19077,
    );
  }
  for (let i = 0; i < 20; i++) {
    const a = (turn * i) / 20;
    const scale = 0.84 + 0.19 * rng();
    m.place(3.03 + 3.23 * Math.sin(a), -0.68 + 2.85 * Math.cos(a), a + i * 2.41, 2.34 - scale + .14 * Math.sin(3 * a) + .095 * Math.cos(7 * a));
    carving(m, i % 3 ? splitStone : shelfStone, [0x967563, 0xbc9579, 0xae866a, 0xc59e81][i % 4]!, scale);
  }
  m.place(0, 0);
  m.material = 2;
  m.box(2.8, 5.83, -4.65, 1.88, 0.15, 1.35, 0x3acbbc);
  rod(m, [3.03, 1, -0.68], [3.03, 1.97, -0.68], 3.1, 0x3acbbc, 3.1, 48);
  curtain(m, falls, 0x3acbbc);
  m.material = 0;
  for (const x of [5.17, 8.73]) for (const z of [-2.72, 0.25]) slab(m, x, 1, z, 0.31, 3.52, 0.31, 0.06, cedar);
  roof(m, 6.95, 4.42, -1.26, 5.03, 4.73, 1.27, cedar);
  lantern(m, 6.91, 3.88, 0.34, 0.96);
  rod(m, [-0.71, 1.1, -3.18], [-0.71, 4.11, -3.18], 0.221, cedar, 0.213, 12);
  rod(m, [-0.88, 4.01, -3.33], [-0.28, 3.89, -2.95], 0.25, maple, 0.25, 12);
  for (const u of [0.12, 0.24, 0.78, 0.91]) {
    const point = (v: number): XYZ => [-0.32 + 1.9 * v, 3.9 - 0.39 * v, -2.98 + 1.2 * v];
    rod(m, point(u), point(u + 0.034), 0.24, walnut, 0.24, 12);
  }
  rod(m, [-0.32, 3.9, -2.98], [1.58, 3.51, -1.78], 0.22, maple, 0.22, 12);
  rod(m, [1.58, 3.51, -1.78], [1.593, 3.508, -1.772], 0.177, bark, 0.177, 12);
  m.material = 4;
  const spout = (t: number): XYZ => [1.59 + 0.61 * t, 3.51 - 0.14 * t - 1.42 * t * t, -1.78 + 0.41 * t];
  for (let j = 0; j < 10; j++)
    rod(m, spout(j / 10), spout((j + 1) / 10), 0.12 - j * 0.003, 0x96efe1, 0.12 - (j + 1) * 0.003);
  m.material = 9;
  for (let i = 0; i < 11; i++) {
    const z = 2.96 + i * 0.63;
    for (const x of [-0.96, 4.83]) {
      boulder(
        m,
        x + 0.26 * Math.sin(i),
        0.17,
        z,
        0.58 + 0.34 * rng(),
        0.52 + 0.53 * rng(),
        0.62,
        i % 2 ? 0xa77d64 : 0x876453,
      );
    }
  }
  m.material = 0;
  for (let i = 0; i < 8; i++) {
    const x = 5.7 + Math.sin(i * 0.63) * 1.21;
    rod(m, [x, 1, 6.45 - i * 0.65], [x, 1.14, 6.45 - i * 0.65], 0.53, 0xe1bf98, 0.48, 10);
  }
  for (let i = 0; i < 7; i++) {
    const a = i * 0.29;
    slab(m, -2.12 - 3.61 * Math.sin(a), 1.046, 6.32 + 0.55 * Math.sin(2 * a), 1.12, 0.08, 1.09, 0.3, 0xe3b580);
  }
  m.material = 10;
  for (let j = 0; j < 12; j++) {
    m.place(pail.x, pail.z, (j * turn) / 12, 1.36);
    carving(m, hinokiStave, [maple, 0xe8a565, 0xf0b573, 0xe7ac70][j % 4]!, 1);
  }
  m.material = 0;
  m.place(pail.x, pail.z, 0, 1.36);
  rod(m, [0, 0, 0], [0, .065, 0], .36, cedar, .36, 20);
  for (const h of [.125, .505]) {
    m.place(pail.x, pail.z, 0, 1.36 + h);
    carving(m, pailBand, 0x9e5729, (.40 + h * .13) / .45);
  }
  m.place(0, 0);
  rod(m, [pail.x, 1.02, pail.z], [pail.x, 1.36, pail.z], 0.59, 0xba8f68, 0.54, 16);
  for (const [x, z, a, s] of [
    [-9.43, 6.18, 0.7, 0.61],
    [-7.84, 8.56, -0.42, 0.5],
    [6.28, 7.53, 2.11, 0.52],
    [8.12, 4.36, 3.1, 0.53],
    [-3.11, 7.44, 0.35, 0.46],
  ] as const) {
    m.place(x, z, a, 1.17);
    carving(m, mapleLeaf, 0xe84921, s);
  }
  m.place(0, 0);
  bridge(m);
  for (const [x, z] of [
    [-7.34, 7.41],
    [6.22, 8.56],
    [8.74, 3.29],
  ] as const) {
    m.material = 9;
    m.place(x, z, 0, 1);
    carving(m, toroStone, 0xb69779, 1);
    m.material = 1;
    m.box(0, .99, 0, .56, .61, .56, brass);
    for (let i = 0; i < 4; i++) {
      m.place(x, z, i * turn / 4, 1);
      m.material = 9;
      carving(m, toroPost, 0x977762, 1);
      m.material = 0;
      for (const u of [-.12, 0, .12]) m.box(u, .99, .314, .032, .61, .036, bark);
      for (const h of [1.1, 1.46]) m.box(0, h, .32, .54, .036, .036, bark);
    }
  }
  m.place(0, 0);
  // Brass inlay on the walnut plinth.
  for (const [x, y, r] of [
    [-4.1, -1.36, 0.67],
    [-5.09, -1.36, 0.43],
    [-3.11, -1.36, 0.43],
    [-4.1, -1.36, 0.38],
  ] as const) {
    const arc = Array.from({ length: 19 }, (_, i): XYZ => [
      x + r * Math.cos((i * Math.PI) / 18),
      y + r * Math.sin((i * Math.PI) / 18),
      10.014,
    ]);
    stroke(m, arc, 0.032, brass);
  }
  m.box(-4.1, -1.38, 10.014, 3.13, 0.05, 0.05, brass);
  for (const x of [-8.7, -7.74, -6.72, -5.75, -4.72, -3.68, -2.68]) {
    rod(m, [x, 1, 8.63], [x, 1.94, 8.63], 0.105, cedar, 0.105, 10);
    m.oval(x, 1.96, 8.63, 0.12, 0.09, 0.12, brass);
  }
  for (const y of [1.31, 1.77]) m.box(-5.73, y, 8.63, 6.09, 0.12, 0.1, walnut);
  for (let i = 0; i < 80; i++) {
    const x = rng() * 18 - 9,
      z = 2 + rng() * 7;
    if ((x < -0.91 || x > 5.71) && Math.abs(z - 6.29) > 1.35)
      m.oval(x, 1, z, 0.33, 0.24 * rng() + 0.1, 0.34, i % 2 ? 0x939524 : 0x788633);
  }
}

export const onsen: Diorama = {
  light: onsenLight,
  tint: "#ff8867",
  name: "Onsen",
  triangles: 105000,
  action: {
    label: "Release lanterns",
    icon: "M7 3h6M10 5a8 5.5 0 1 1 0 11 8 5.5 0 1 1 0-11M3 9h14M3 12h14M10 16v2.5",
    target: [1.81, 1.74, 6.3],
    radius: 2.6,
    duration: 6.7,
  },
  walk: {
    beyond(m) {
      m.material = 2;
      m.face(0x3acbbc, [-44, 0.24, 44], [44, 0.24, 44], [44, 0.24, -44], [-44, 0.24, -44]);
    },
    start: [7.43, 6.36],
    toward: [-4.45, 2.46, 3.01],
    height: 1.51,
    floor(x, z) {
      if (z > 9.38 || z < -2 || Math.abs(x) > 10) return;
      if (
        Math.hypot(x - 8.74, z - 3.29) < 0.8 ||
        Math.hypot(x + 7.34, z - 7.41) < 0.8 ||
        Math.hypot(x - 6.22, z - 8.56) < 0.8 ||
        Math.hypot(x - pail.x, z - pail.z) < 0.62
      )
        return;
      if (Math.abs(x - 1.81) < 3.21) {
        if (Math.abs(z - 6.3) > 1.01) return;
        return 1.02 + 0.91 * (1 - ((x - 1.81) / 3.21) ** 2);
      }
      if (x < 0) {
        if (z < 4.98 || z > 8.23) return;
        if (Math.abs(x + 5.64) < 1.925) {
          const step = porch.floor(z - 1.3);
          if (step !== undefined) return 1.02 + step;
        }
      } else {
        if (Math.hypot((x - 3.03) * 0.93, z + 0.68) < 3.85 || Math.hypot(x - 8.16, z - 7.45) < 0.58) return;
        if (z < 0.51 || (x > 8.7 && z < 4.6)) return;
      }
      return 1.1;
    },
  },
  camera: { yaw: -0.57, tilt: 0.416, centerY: 4.48, centerDepth: 1.32, focus: -0.058, frame: [32.9, 24.3] },
  art: { prepass: true, fragment: varnish, post: evening, blendAnimation: true },
  build: village,
  animate(m, t, action = 0) {
    m.material = 4;
    currentLines(m, falls, t, 24, 0xa5f2de, 0.033);
    for (let j = 0; j < 5; j++) {
      const r = 0.24 + ((t * 0.48 + j * 0.51) % 2.37);
      const rim = ring(2.97, 1.986, -0.95, r, r * 0.74, 36);
      stroke(m, [...rim, rim[0]!], 0.024, 0x90e1c5);
    }
    for (let j = 0; j < 3; j++) {
      const v = (0.333 * j + 1.32 * t) % 1;
      m.oval(1.59 + 0.61 * v, 3.558 - 0.14 * v - 1.42 * v * v, -1.68 + 0.41 * v, 0.046, 0.072, 0.047, 0xc7ffec, 5, 3);
    }
    for (const [x, y, z, s] of [
      [-7.6, 6.71, 1.95, 1],
      [2.47, 2, -0.44, 0.72],
      [4.27, 2, -1, 0.49],
    ] as const) {
      m.material = s === 1 ? 0 : 8;
      let prev: XYZ[] = [];
      for (let i = 0; i <= 22; i++) {
        const v = i / 22,
          w = s * (0.047 + 0.32 * Math.sin(v * Math.PI) ** 0.7);
        const layer = ring(
          x + s * (0.51 * Math.sin(9 * v - t * 0.87) * v + 0.41 * v),
          y + 3.72 * s * v,
          z,
          w,
          w * 0.68,
          9,
        );
        if (i) strip(m, i > 19 ? 0xf5e2cb : 0xffedcf, prev, layer);
        prev = layer;
      }
    }
    if (action)
      for (let i = 0; i < 5; i++) {
        const v = (action - i * 0.076) / 0.686;
        if (v <= 0 || v >= 1) continue;
        const s = Math.min(1, v * 8, (1 - v) * 9);
        const x = 0.17 + i * 0.84 + v * Math.sin(i * 1.51 + t) * 1.8;
        const z = 6.28 - 3.1 * v + v * Math.cos(i + t * 0.61);
        const y = 2.36 + v * 10.3;
        m.place(x, z, t * 0.38 + i, y, 0.094 * Math.sin(i + t * 2));
        m.material = 1;
        m.oval(0, 0, 0, 0.48 * s, 0.61 * s, 0.48 * s, brass, 10, 6);
        m.material = 0;
        for (const u of [-1, 1]) {
          rod(m, [0, u * 0.46 * s, 0], [0, u * 0.555 * s, 0], 0.32 * s, red, 0.26 * s, 10);
          m.box(0.44 * u * s, -0.36 * s, 0, 0.046 * s, 0.72 * s, 0.039 * s, cedar);
        }
        m.material = 4;
        m.box(0, -0.935 * s, 0, 0.092 * s, 0.48 * s, 0.059 * s, red);
      }
  },
};
