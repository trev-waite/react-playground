import { surveyLight } from "./bakes/surveyLight";
import { butte } from "./carvings/butte";
import { hoodoo } from "./carvings/hoodoo";
import { spire } from "./carvings/spire";
import { carving, dice, ring, pull, rod, strip, disc, turn } from "./craft";
import type { Mesh, XYZ } from "./mesh";
import type { AnimationView, Diorama } from "./scene";
import { glider, flight, landing, wings } from "./skiff";
import { tabletop } from "./studio";

const sandstone = 0xb9a996,
  shale = 0x695344,
  iron = 0x392c23,
  basalt = 0x3c2d24,
  flag = 0x8b2415;
const powder = `${tabletop}
vec3 background(vec2 p){
  if(!riding){
    float haze=smoothstep(-10.,10.,p.y);
    return mix(vec3(.71,.611,.508),vec3(.952,.909,.841),haze)-tableShadow(p,-1.24)*vec3(.95,.828,.696);
  }
  vec3 ray=normalize(worldPos);
  float t=atan(ray.x,ray.z);
  float h=ray.y;
  vec3 c=mix(vec3(.995,.898,.749),vec3(.538,.643,.706),smoothstep(.016,.612,h));
  float glare=distance(ray,normalize(vec3(-1.35,.41,.52)));
  c+=vec3(.52,.346,.17)*exp(-glare*4.)+.6*(1.-smoothstep(.057,.064,glare));
  for(int i=0;i<4;i++){
    float j=float(i);
    float rise=.064+.013*sin(t*9.+j)+.008*cos(t*24.+j*5.)-.027*j;
    float mesa=clamp(1.84*cos(t*4.+j)-.42,0.,1.);
    float erosion=textureLod(grain,vec2(t*.47,j*.32),0.).r-.5;
    float ridge=rise+.017*sin(t*4.+j)+.009*sin(t*56.+j)+(.128+.05*erosion)*mesa*(1.-smoothstep(.0,2.,j));
    vec3 layer=mix(vec3(.875,.754,.631),vec3(.668,.453,.308),j*.33);
    layer+=.031*erosion-.047*smoothstep(.0,.071,ridge-h);
    layer=mix(layer,vec3(.891,.787,.665),.36);
    c=mix(layer,c,smoothstep(ridge-.001,ridge+.001,h));
  }
  return mix(c,vec3(.796,.63,.453),smoothstep(.049,.38,-h));
}

float grit(vec2 q){return texture(grain,q).r-.5;}
vec4 surface(vec3 n,int k){
  vec3 p=worldPos, v=directionToEye(p);
  vec3 L=normalize(vec3(-1.35,1.,.52));
  if(k==7)return vec4(vec3(1.,.699,.31),1.);
  if(k==11){
    float q=length(albedo.gb-.5);
    float turbulence=grit(p.xy*vec2(.131,.21)+p.z*.177);
    return vec4(vec3(.96,.798,.592),albedo.r*(1.-smoothstep(.02,.447,q+.101*turbulence)));
  }
  if(k==8)return vec4(vec3(.124,.062,.034),albedo.r);
  if(k==9)return vec4(vec3(.996,.836,.642),albedo.r);
  float vis=k==5||k==6||k==12?1.:exposure(1.39);
  float key=max(0.,dot(n,L));
  float ao=k==5||k==6||k==12?1.:cover(p,n);
  vec2 uv=vec2(p.x+.82*p.z,p.y+.093*p.z);
  float grainy=grit(uv*.226);
  vec3 c=albedo;
  if(k==1){
    float rim=pow(1.-clamp(dot(v,n),0.,1.),3.);
    c*=1.+.19*grainy+.067*sin(uv.y*257.+2.*grainy);
    c+=vec3(.132,.103,.072)*rim;
  }
  if(k==2||k==12){
    vec2 q=p.xz;
    float fine=grit(q*.93);
    float phase=q.x*.8+q.y+sin(q.x*.73+q.y*.27)*.36+.135*sin(q.x*1.74-q.y*.4);
    float grooves=sin(phase*57.+2.7*grit(q*.034))*max(0.,1.-fwidth(phase)*18.);
    float mottling=grit(q*.046);
    n=reliefNormal(p,n,.0013*grooves+.003*mottling);
    key=max(0.,dot(n,L));
    c*=1.+.086*mottling+.053*fine+.022*grooves;
    c+=vec3(.16,.104,.062)*fifth(1.-clamp(dot(n,v),0.,1.))*key;
    key=smoothstep(.034,1.,key);
    if(k==2){
      float contact=min(length(q-vec2(-2.67,4.64)),min(length(q-vec2(-3.43,5.31)),length(q-vec2(-3.04,5.93))));
      c*=.67+.33*smoothstep(.085,.36,contact);
    }
  }else if(k==10){
    float y=p.y+grit(uv*vec2(.014,.063))*.127+.13*sin(.84*uv.x);
    float seam=sin(y*22.)*.029+sin(y*7.)*.06;
    return vec4(vec3(.633,.469,.319)*(.73+.23*key+.34*grainy+seam),1.);
  }else if(k==3){
    float vein=grit(uv*vec2(.037,.343));
    key=max(0.,dot(reliefNormal(p,n,.027*vein+.007*grainy),L));
    c*=.97+.43*grainy+.253*vein+.133*grit(uv*.049);
    c*=1.-.134*smoothstep(.79,1.,cos(uv.y*15.+2.*vein+sin(uv.x*1.74)));
    // Blown sand settles on every ledge that faces the sky.
    float drift=smoothstep(.52,.78,n.y+.22*grit(p.xz*.61)+.12*grit(p.xz*2.9));
    c=mix(c,vec3(.894,.765,.592)*(.93+.14*grainy),.82*drift);
  }else if(k==0){
    vec2 tile=uv*vec2(.393,1.58);
    if(abs(n.y)>.95)tile=p.xz*.71;
    vec2 edge=abs(fract(tile)-.5);
    float cut=smoothstep(.483,.497,max(edge.x,edge.y))*(1.-smoothstep(.03,.24,fwidth(tile.y)));
    float blockTone=grit((floor(tile)+.5)/128.);
    key=max(0.,dot(reliefNormal(p,n,.005*grainy-.021*cut),L));
    c*=1.+.19*grainy+.25*grit(uv*.04)+.083*blockTone-.28*cut;
    // Pale, polished foot traffic between the darker ends of each tread.
    if(p.z>-.33 && p.z<3.63 && p.y<2.01 && n.y>.8){
      float wear=1.-smoothstep(.25,1.39,abs(p.x+2.74+.08*sin(3.*p.z))+.24*grainy);
      c*=.89+.19*wear;
      c+=vec3(.09,.068,.04)*wear*pow(max(0.,dot(reflect(-v,n),L)),14.);
    }
    c*=1.-.17*exp(-abs(p.y)*1.87);
  }else if(k==4){
    float seam=sin(p.y*21.+grit(uv*.031)*3.);
    return vec4(vec3(.246,.154,.117)*(.93+.071*seam+.38*grainy)+vec3(.029,.017,.012)*p.y,1.);
  }
  vec4 field=baked(p,n);
  vec3 fill=(vec3(.46,.422,.398)+max(0.,n.y)*vec3(.128,.133,.142))*(.5+.5*field.a)+.5*field.rgb;
  vec3 sunColor=vec3(.726,.667,.575);
  vec3 lit=c*(fill+sunColor*key*vis)*(.61+.39*ao);
  if(k==5||k==6){
    float glass=k==6?1.:0.;
    lit=studioLight(c,n,v,L,vec3(1.52,1.23,.89),vec3(.46,.382,.325),.38-.21*glass,.47);
    vec3 ray=reflect(-v,n);
    lit+=mix(vec3(.31,.148,.071),vec3(.289,.372,.399),smoothstep(-.19,.22,ray.y))*(.054+.42*glass);
    lit+=vec3(.48,.357,.211)*exp(-abs(ray.y-.29)*16.)*glass;
    lit+=.073*grainy*(1.-glass);
    if(k==5 && abs(p.x+2.74)<.6 && p.z< -3.5){
      vec3 seam=normalize(vec3(-2.74-p.x,.17,-3.78-p.z));
      lit+=vec3(.67,.33,.085)*pow(max(0.,dot(reflect(-v,n),seam)),5.);
    }
    lit+=.38*fifth(1.-abs(dot(v,n)));
    lit=printHighlights(lit);
  }
  if(k==0){
    float gate=length(vec2(p.x+2.74,p.z+3.83));
    lit+=vec3(.383,.181,.056)*exp(-gate*1.64)*smoothstep(1.77,2.23,p.y);
    lit+=vec3(.22,.101,.014)*exp(-5.*abs(abs(p.x+2.74)-.81)-3.*abs(p.z+.87));
  }
  float haze=riding?smoothstep(3.,30.,distance(eye,p))*.49:smoothstep(3.,17.,-p.z)*.19;
  if(k==12)haze+=.5*smoothstep(11.,36.,distance(eye,p));
  return vec4(mix(lit,vec3(.933,.767,.62),haze),1.);
}`;

const film = `
vec3 finish(vec2 uv,vec3 c){
  float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  float edge=dot(uv-.5,uv-.5);
  return c*(1.026-edge*.147)+.028*noise;
}`;

const gate = -2.74;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
function dune(d: number, w: number, h: number) {
  const t = d / (w * (0.692 + 0.308 * Math.tanh(4 * d)));
  return h * Math.exp(-(Math.abs(t) ** 1.54));
}
function sand(x: number, z: number) {
  const east = dune(x - 8.79 + 1.37 * Math.cos(z * 0.476) + 0.034 * z * z, 3.69, 2.18);
  const front = dune(z - 8.53 + 0.146 * x - 0.94 * Math.sin(x * 0.57 + 0.41), 3.86, 0.87);
  const left = dune(x + 9.14 - 1.27 * Math.cos(z * 0.592), 3.89, 1.82);
  const drift = 0.28 * Math.sin(x * 0.607 + z * 0.79) + 0.092 * Math.sin(x * 1.18 - z * 0.33);
  const basin = clamp((Math.hypot((x - landing.x) * 0.776, (z - landing.z) * 0.91) - 1.67) * 0.354);
  const dock = basin * basin * (3 - 2 * basin);
  const path = clamp((Math.abs(x - gate) - 1.72) * 0.5 + Math.max(0, z - 2.3) * 0.36);
  return 0.021 + dock * path * (east * 0.853 + front + left + 0.19 + drift);
}

const count = 124;
function normal([x, , z]: XYZ, sample = sand): XYZ {
  return [sample(x - 0.049, z) - sample(x + 0.049, z), 0.098, sample(x, z - 0.049) - sample(x, z + 0.049)];
}

function outerSand(x: number, z: number) {
  const u = clamp((Math.max(Math.abs(x) / 11, Math.abs(z) / 10) - 1.022) * 2.26);
  const blend = u * u * (3 - 2 * u);
  const swell =
    1.11 +
    0.51 * Math.sin(z * 0.54 + x * 0.23) +
    0.83 * Math.cos(x * 0.43 + Math.sin(z * 0.4)) +
    0.58 * Math.sin(z * 0.45 + x * 0.29);
  return (1 - blend) * sand(x, z) + blend * swell;
}

function horizon(m: Mesh) {
  m.material = 12;
  // Share the boundary samples with the fine grid, then widen the spacing toward the horizon.
  for (let side = 0; side < 4; side++) {
    let prior: XYZ[] = [],
      below: XYZ[] = [];
    for (const scale of [
      1, 1.016, 1.034, 1.055, 1.081, 1.12, 1.17, 1.23, 1.31, 1.42, 1.56, 1.74, 1.96, 2.24, 2.6, 3.3, 4.2, 5.6,
    ]) {
      const row: XYZ[] = [],
        normals: XYZ[] = [];
      for (let i = 0; i <= count; i++) {
        const t = (2 * i) / count - 1;
        const u = side % 2 === 0 ? t : 1;
        const v = side % 2 === 0 ? 1 : -t;
        const x = 11 * u * scale * (side < 2 ? 1 : -1),
          z = 10 * v * scale * (side < 2 ? 1 : -1);
        const point: XYZ = [x, outerSand(x, z), z];
        row.push(point);
        normals.push(normal(point, outerSand));
        if (i && prior.length)
          m.face(0xe4c397, prior[i - 1]!, row[i - 1]!, point, prior[i]!, [
            below[i - 1]!,
            normals[i - 1]!,
            normals[i]!,
            below[i]!,
          ]);
      }
      prior = row;
      below = normals;
    }
  }
}

function desert(m: Mesh) {
  m.material = 4;
  m.box(0, -1.24, 0, 22, 1.056, 20, basalt);
  m.material = 2;
  const point = (i: number, j: number): XYZ => {
    const x = (22 * i) / count - 11,
      z = (20 * j) / count - 10;
    return [x, sand(x, z), z];
  };
  function side(a: XYZ, b: XYZ) {
    m.material = 10;
    m.face(0xb68962, a, b, [b[0], -0.2, b[2]], [a[0], -0.2, a[2]]);
    m.material = 2;
  }
  let prev: XYZ[] = [],
    normals: XYZ[] = [];
  for (let j = 0; j <= count; j++) {
    const row = Array.from({ length: count + 1 }, (_, i) => point(i, j));
    const next = row.map(p => normal(p));
    if (j)
      for (let i = 0; i < count; i++) {
        const a = prev[i]!,
          b = row[i]!,
          c = row[i + 1]!,
          d = prev[i + 1]!;
        m.face(0xe4c397, a, b, c, d, [normals[i]!, next[i]!, next[i + 1]!, normals[i + 1]!]);
        if (i === 0) side(a, b);
        if (i === count - 1) side(c, d);
        if (j === 1) side(a, d);
        if (j === count) side(b, c);
      }
    prev = row;
    normals = next;
  }
  m.material = 0;
}

// Wind-eroded columns. Each column has one persistent fracture pattern through its strata.
function tor(m: Mesh, x: number, z: number, w: number, d: number, h: number, seed: number, stone = butte) {
  m.material = 3;
  m.place(x, z, seed);
  carving(m, stone, 0x8a6f56, [4 * w, h, 4 * d]);
  m.place(0, 0);
  m.material = 0;
}

function mass(m: Mesh, x: number, y: number, z: number, w: number, h: number, d: number, cut: number, c: number) {
  const outline = (v: number, r: number): XYZ[] => {
    const a = w * 0.5 - r,
      b = d * 0.5 - r,
      bevel = Math.min(a * 0.38, b * 0.38, 0.16);
    return [
      [-a + bevel, b],
      [a - bevel, b],
      [a, b - bevel],
      [a, -b + bevel],
      [a - bevel, -b],
      [-a + bevel, -b],
      [-a, -b + bevel],
      [-a, b - bevel],
    ].map(([u, t]): XYZ => [x + u!, y + v, z + t!]);
  };
  const foot = outline(0, 0),
    lip = outline(h - 0.043, cut),
    top = outline(h, cut + 0.051);
  strip(m, c, foot, lip);
  strip(m, c, lip, top);
  disc(m, c, top, [x, y + h, z]);
}

function sanctum(m: Mesh) {
  m.place(gate, 0);
  mass(m, 0, -0.18, -5.57, 12.83, 2.12, 7.91, 0.66, shale);
  for (const s of [-1, 1]) {
    mass(m, 3.22 * s, 1.91, -5.54, 5.17, 5.58, 5.95, 1.08, sandstone);
    mass(m, 3.22 * s, 7.46, -5.54, 3.08, 0.152, 3.94, 0.069, iron);
    mass(m, 3.22 * s, 7.58, -5.54, 3.14, 0.27, 3.98, 0.083, sandstone);
    for (let i = 0; i < 11; i++) {
      const x = s * (2.41 + i * 0.276);
      const high = 4.28 - i * 0.108;
      const foot = -1.37;
      m.face(basalt, [x, 1.94, foot], [x + 0.19 * s, 1.94, foot], [x + 0.19 * s, high, -3.13], [x, high, -3.13]);
      for (const [offset, color] of [
        [-0.089, shale],
        [0.041, sandstone],
      ] as const) {
        const u = x + offset * s;
        m.face(color, [u, 1.88, foot + 0.15], [x, 1.94, foot], [x, high, -3.13], [u, high + 0.07, -3.13]);
      }
    }
    // Buttresses flank a sunken passage. The side walls return behind the facade.
    for (let i = 0; i < 3; i++) {
      const a = 1.06 + i * 0.34,
        b = a + 0.266;
      const tip = 7.81 - i * 0.45;
      const front = 0.38 - i * 0.463;
      const edge = (u: number): XYZ[] => [
        [u * s, 1.92, front],
        [u * s, tip, -3.22],
        [u * s, tip, -5.66],
        [u * s, 1.92, -5.66],
      ];
      const l = edge(a),
        r = edge(b);
      strip(m, i === 1 ? 0x93775e : sandstone, l, r);
      m.face(shale, l[0]!, l[1]!, l[2]!, l[3]!);
      m.face(shale, r[0]!, r[1]!, r[2]!, r[3]!);
    }
    const x = s * 1.494;
    const railHeight = (z: number) => .675 + (3.506 - z) * .101 / .207;
    for (let i = 0; i <= 4; i++) {
      const z = 3.32 - i * .846;
      const h = railHeight(z);
      rod(m, [x, h - .259, z], [x, h, z], .022, iron);
      rod(m, [x, h - .214, z], [x, h - .183, z], .046, 0xb48c57);
    }
    rod(m, [x, railHeight(3.462), 3.462], [x, railHeight(-.2), -.2], .031, 0x886342, .031, 10);
    m.box(s * 0.935, 1.93, -3.12, 0.264, 5.74, 4.66, iron);
    m.box(s * 0.914, 1.93, -0.807, 0.091, 5.22, 0.097, 0xb58c61);
    m.material = 7;
    m.box(s * 0.784, 2.16, -0.852, 0.036, 4.57, 0.057, 0xffcd7e);
    m.material = 0;
    for (let j = 0; j < 4; j++) m.box(s * (2.44 + j * 0.56), 7.85, -5.72, 0.19, 0.08, 2.15, shale);
    const rail = (offset: number): XYZ[] => [
      [s * offset, -0.04, 3.69],
      [s * offset, 0.39, 3.69],
      [s * offset, 2.31, -0.24],
      [s * offset, 2.31, -0.91],
      [s * offset, -0.04, -0.91],
    ];
    const left = rail(1.46),
      right = rail(1.86);
    strip(m, sandstone, left, right);
    for (const points of [left, right]) {
      m.face(shale, points[0]!, points[1]!, points[2]!, points[4]!);
      m.face(shale, points[2]!, points[3]!, points[4]!);
    }
    for (let i = 0; i < 3; i++) {
      const z = 3.44 - i * 1.78,
        y = 0.525 + i * 0.874;
      m.box(s * 1.66, y - 0.084, z, 0.254, 0.123, 0.227, iron);
      m.material = 7;
      m.box(s * 1.66, y + 0.039, z, 0.187, 0.041, 0.143, 0xffbc78);
      m.material = 0;
    }
    for (let j = 0; j < 7; j++) {
      const x = s * (1.924 + 0.56 * j);
      m.box(x, 1.926, -2.617, 0.48, 0.089, 1.68, iron);
    }
    rod(m, [s * 1.53, 7.61, -3.72], [s * 1.53, 9.32, -3.72], 0.033, iron, 0.023);
  }
  mass(m, 0, 1.91, -6.94, 4.74, 5.57, 4.13, 0.55, shale);
  m.box(0, 1.931, -4.14, 1.91, 5.72, 0.38, 0x140e0c);
  for (let i = -6; i <= 6; i++) m.box(i * 0.118, 1.94, -3.91, 0.055, 4.81, 0.12, 0x503a27);
  for (const s of [-1, 1]) {
    const x = s * .354;
    for (const y of [2.19, 3.28, 5.84]) {
      m.box(s * .434, y, -3.832, .694, .067, .071, iron);
      for (const u of [.143, .695]) rod(m, [s * u, y + .033, -3.801], [s * u, y + .033, -3.776], .021, 0xb18a51, .016, 8);
    }
    m.box(x, 2.265, -3.805, .156, .919, .115, iron);
    m.material = 5;
    pull(m, x, 2.396, -3.748, .654, .033, 0xb78b53);
    m.material = 0;
  }
  m.box(0, 6.56, -3.11, 1.93, 1.07, 4.68, shale);
  mass(m, 0, 7.59, -4.96, 3.04, 0.78, 4.09, 0.189, sandstone);
  m.material = 7;
  m.box(0, 1.944, -3.807, 0.106, 4.67, 0.079, 0xffdb99);
  for (const s of [-1, 1]) {
    for (let j = 0; j < 4; j++) m.box(s * 0.74, 1.971, -1.25 - j * 0.723, 0.051, 0.078, 0.51, 0xffdb99);
  }
  m.material = 0;
  m.box(0, 1.71, -1.11, 3.2, 0.23, 1.62, 0xad906a);
  m.box(0, 1.831, -2.7, 1.62, 0.115, 2.65, 0x796253);
  // A recessed ventilation band and paired seams break up the sloping limestone faces.
  for (const s of [-1, 1]) {
    const at = (u: number, y: number, z: number): XYZ => [s * u, y, -2.565 - ((y - 1.91) * 1.08) / 5.537 + z];
    for (let i = 0; i < 9; i++) {
      const x = 2.055 + i * 0.292;
      m.face(iron, at(x, 7, 0.017), at(x + 0.17, 7, 0.017), at(x + 0.17, 7.29, 0.017), at(x, 7.29, 0.017));
    }
    for (const y of [4.68, 6.71]) {
      m.face(basalt, at(1.94, y, 0.023), at(4.659, y, 0.023), at(4.659, y + 0.082, 0.023), at(1.94, y + 0.082, 0.023));
      m.face(
        sandstone,
        at(1.94, y + 0.068, 0.096),
        at(4.659, y + 0.068, 0.096),
        at(4.659, y + 0.151, 0.01),
        at(1.94, y + 0.151, 0.01),
      );
    }
  }
  for (let j = 0; j < 19; j++) {
    const z = 3.506 - 0.207 * j;
    m.box(0, -0.14, z, 2.98, 0.26 + 0.101 * j, 0.216, 0xb0987d);
    m.box(0, 0.081 + 0.101 * j, z + 0.11, 2.98, 0.038, 0.028, 0xd1af84);
  }
  m.place(0, 0);
}

// Interpolate the same diagonal as the desert mesh so small prints follow the pitch of the dunes.
function surfaceHeight(x: number, z: number) {
  const dx = 22 / count,
    dz = 20 / count;
  const u = (x + 11) / dx,
    v = (z + 10) / dz;
  const a = u - Math.floor(u),
    b = v - Math.floor(v);
  const l = x - a * dx,
    t = z - b * dz;
  return (
    (1 - Math.max(a, b)) * sand(l, t) +
    Math.min(a, b) * sand(l + dx, t + dz) +
    Math.abs(a - b) * (a > b ? sand(l + dx, t) : sand(l, t + dz))
  );
}

function tracks(m: Mesh, x: number, z: number) {
  for (let i = 0; i < 12; i++) {
    const side = i % 2 ? 1 : -1;
    const u = x + side * 0.061 - 0.131 * i + 0.094 * Math.sin(0.51 * i + z),
      v = z + 0.337 * i + 0.29;
    if (v > 9.86) break;
    const yaw = 0.267 + 0.154 * side + 0.11 * Math.cos(i);
    const at = (a: number, b: number, dy: number): XYZ => {
      const px = u + a * Math.cos(yaw) - b * Math.sin(yaw),
        pz = v + a * Math.sin(yaw) + b * Math.cos(yaw);
      return [px, surfaceHeight(px, pz) + dy, pz];
    };
    const footprint = (scale: number, y: number) =>
      Array.from({ length: 10 }, (_, j) => {
        const angle = (j * turn) / 10;
        return at(Math.sin(angle) * (0.049 - 0.01 * Math.cos(angle)) * scale, Math.cos(angle) * 0.101 * scale, y);
      });
    const sole = footprint(0.71, 0.006),
      rim = footprint(1, 0.014);
    disc(m, 0xbd976e, sole, at(0, 0, 0.005));
    strip(m, 0xd7b68a, sole, rim);
    strip(m, 0xe5c696, rim, footprint(1.28, 0.005));
  }
}

const caravan = [
  [-2.67, 4.64, 0.927],
  [-3.43, 5.31, 0.826],
  [-3.04, 5.93, 0.89],
] as const;
function travellers(m: Mesh) {
  for (const [x, z, h] of caravan) {
    const pale = x === -3.43;
    const cloak = pale ? 0xb4916b : 0x463a31,
      linen = pale ? 0xd1b088 : 0x655340;
    m.place(x, z, Math.PI + 0.24, surfaceHeight(x, z));
    m.material = 1;
    let prev: XYZ[] = [];
    for (const [y, w] of [
      [0.033, 0.158],
      [0.167, 0.139],
      [0.391, 0.104],
      [0.505, 0.095],
      [0.65, 0.121],
      [0.745, 0.129],
      [0.797, 0.061],
    ] as const) {
      const rim = ring(0, y * h, -0.066 * (1 - y), w * h, w * 0.73 * h, 18);
      rim.forEach((p, i) => {
        const ripple = Math.sin(i * 2.1 + 0.76 * y) * (0.036 - 0.04 * y);
        p[2] += ripple;
        p[0] += 0.053 * (1 - y) ** 3;
        if (y < 0.1) {
          const at = m.point(...p);
          p[1] = surfaceHeight(at[0], at[2]) - surfaceHeight(x, z) + 0.014 + 0.043 * (1 + Math.sin(i * 1.183));
        }
      });
      if (prev.length) strip(m, cloak, prev, rim);
      prev = rim;
    }
    m.oval(0, 0.888 * h, -0.013, 0.078, 0.111 * h, 0.089, cloak, 12, 7);
    m.oval(0, 0.881 * h, 0.049, 0.056, 0.054, 0.046, 0x1a1613, 10);
    for (let j = 0; j < 4; j++) {
      const layer = ring(0, h * (0.76 + 0.031 * j), 0.013, 0.132 - 0.016 * j, 0.102, 14);
      layer.forEach((p, i) => {
        p[1] += 0.017 * Math.sin((i * turn) / 14 + j * 0.61);
      });
      const next = layer.map(([x, y, z]): XYZ => [x * 0.94, y + 0.039, z * 0.96]);
      strip(m, j % 2 ? cloak : linen, layer, next);
    }
    for (const s of [-1, 1]) {
      const elbow: XYZ = [s * 0.137, 0.559 * h, s * 0.04];
      rod(m, [s * 0.103, 0.704 * h, 0], elbow, 0.048, cloak, 0.039, 9);
      rod(m, elbow, [s * 0.147, 0.409 * h, 0.052 + s * 0.086], 0.043, cloak, 0.028, 8);
      rod(
        m,
        [s * 0.147, 0.416 * h, 0.052 + s * 0.086],
        [s * 0.145, 0.366 * h, 0.057 + s * 0.089],
        0.021,
        0x382a21,
        0.018,
        7,
      );
      rod(m, [s * 0.043, -0.058, s * 0.081], [s * 0.04, 0.25, 0], 0.035, 0x271c17);
    }
    const pleat = (j: number, t: number): XYZ => [
      0.113 * (j / 4 - 1) * (1 + 0.4 * t) + t * t * 0.213,
      h * (0.762 - 0.646 * t) + 0.02 * t * Math.sin(j + z),
      -0.093 - 0.242 * t * t + (0.018 + 0.031 * t) * Math.sin(j * 2.39 + t * 1.81),
    ];
    for (let j = 0; j < 8; j++)
      for (let i = 0; i < 6; i++) {
        const a = i / 6,
          b = (i + 1) / 6;
        m.face(j === 0 ? linen : cloak, pleat(j, a), pleat(j + 1, a), pleat(j + 1, b), pleat(j, b));
      }
    m.place(0, 0);
    m.material = 0;
    tracks(m, x, z);
  }
}

function outpost(m: Mesh) {
  desert(m);
  const rng = dice(583);
  for (const [x, z, w, d, h] of [
    [-8.11, -6.9, 2.61, 2.53, 8.42],
    [-7.51, -7.74, 1.29, 1.61, 9.13],
    [-5.95, -7.9, 1.79, 1.55, 9.64],
    [-9.07, -3.89, 1.51, 1.86, 5.92],
    [-8.36, -1.11, 1.96, 1.59, 3.88],
    [0.84, -8.21, 2.16, 1.26, 8.67],
    [3.57, -6.96, 1.96, 2.11, 6.59],
    [5.26, -6.79, 2.08, 2.48, 5.16],
    [7.05, -6.89, 1.55, 1.67, 4.54],
    [8.37, -7.46, 1.46, 1.95, 3.71],
  ] as const)
    tor(m, x, z, w, d, h, rng() * 23, h > 8.5 && w < 2 ? spire : butte);
  for (let j = 0; j < 21; j++) {
    const x = 3.51 + rng() * 4.12,
      z = -4.12 + rng() * 2.01;
    tor(m, x, z, 0.31 + rng() * 0.66, 0.38 + rng() * 0.59, 1.27 + rng() * 1.69, j, hoodoo);
  }
  sanctum(m);
  travellers(m);
}

function wind(m: Mesh, time: number, a = 0, mode?: AnimationView) {
  if (mode !== "pilot") wings(m, time, a);
  m.material = 0;
  for (const side of [-1, 1]) {
    const edge = (i: number, k: number): XYZ => [
      gate + side * 1.53 + 0.052 * Math.sin(i * 0.57 + time * 2.8),
      9.265 - i * 0.045 - k * (0.41 - (0.136 * i) / 20) + 0.099 * Math.sin(i * 0.36 - time * 3),
      -3.72 + i * 0.157,
    ];
    for (let j = 0; j < 20; j++) m.face(flag, edge(j, 0), edge(j, 1), edge(j + 1, 1), edge(j + 1, 0));
  }
  if (mode === "pilot") return;
  const p = flight(time, a);
  const z = p.z - 0.256 * p.altitude,
    x = p.x + 0.462 * p.altitude;
  const width = 2.31 - 0.086 * p.altitude;
  const opacity = 0.95 * Math.exp(-p.altitude * 0.33);
  m.material = 8;
  const at = (t: number, r: number): XYZ => {
    const u = x + Math.sin(t) * width * r,
      v = z + Math.cos(t) * 1.28 * r;
    return [u, sand(u, v) + 0.033, v];
  };
  for (let i = 0; i < 24; i++) {
    const l = (turn * i) / 24,
      r = (turn * (i + 1)) / 24;
    const center = Math.round(255 * opacity) << 16;
    m.face([center, 0, 0, center], at(l, 0), at(l, 1), at(r, 1));
  }
  if (p.altitude < 1.47) {
    const darkness = Math.round(186 * clamp((1.47 - p.altitude) * 1.55)) << 16;
    const point = (u: number, v: number): XYZ => [
      landing.x + u * 0.98 - 0.198 * v,
      0.031,
      landing.z + v * 0.98 + 0.198 * u,
    ];
    for (const side of [-1, 1])
      for (const v of [-0.54, 0.77]) {
        for (let i = 0; i < 9; i++) {
          const at = (angle: number) =>
            point(side * 0.614 + 0.124 * Math.sin(angle), v - 0.16 + 0.426 * Math.cos(angle));
          m.face([darkness, 0, 0, 0], point(side * 0.614, v - 0.16), at((i * turn) / 9), at(((i + 1) * turn) / 9));
        }
      }
  }
}

function drift(m: Mesh, time: number, a: number) {
  // Translucent downwash separates into turbulent lobes as the skiff leaves the sand.
  const proximity = Math.min(a, 1 - a);
  if (proximity > 0 && proximity < 0.245) {
    m.material = 11;
    const u = proximity / 0.245;
    const alpha = Math.round(147 * Math.sin(u * Math.PI)) << 16;
    for (let i = 0; i < 31; i++) {
      const t = i * 2.4;
      const r = 0.36 + (1.35 + 0.83 * Math.sin(i * 8)) * Math.sqrt(u);
      const x = landing.x + Math.cos(t) * r + 0.21 * Math.sin(time * 4 + i),
        z = landing.z + Math.sin(t) * r;
      const y = sand(x, z) + 0.066 + (0.106 + 0.14 * Math.sin(i)) * u;
      const size = 0.38 + 0.7 * u + 0.15 * Math.cos(i * 15);
      const dx = Math.cos(t + 0.86) * size,
        dz = Math.sin(t + 0.86) * size;
      m.face(
        [alpha, alpha + 255, alpha + 65535, alpha + 65280],
        [x - dx, y - 0.29, z - dz],
        [x + dx, y - 0.29, z + dz],
        [x + dx + 0.11, y + size, z + dz],
        [x - dx + 0.11, y + size, z - dz],
      );
    }
  }
  m.material = 9;
  for (let i = 0; i < 91; i++) {
    const u = ((i * 1.567 + time * 0.44) % 19) - 9.51,
      v = 8.51 * Math.sin(54.21 * i);
    const y = sand(u, v) + 0.139 + 0.105 * Math.sin(i + 0.73 * time);
    const r = 0.021 + 0.028 * Math.sin(i) ** 2;
    m.face(0x760000, [u, y, v], [u + r * 3, y + r * 0.21, v], [u + r, y + r * 0.35, v]);
  }
}

export const survey: Diorama = {
  light: surveyLight,
  tint: "#f1c78a",
  name: "Survey",
  triangles: 86000,
  art: { prepass: true, sun: [-1.35, 0.52], fragment: powder, post: film, blendAnimation: true },
  camera: { yaw: -0.523, tilt: 0.41, centerY: 4.11, centerDepth: 1.54, focus: -0.039, frame: [31.4, 22.1] },
  walk: {
    start: [8.12, 9.06],
    height: 0.914,
    speed: 2.37,
    toward: [-0.28, 1.87, 1.24],
    beyond: horizon,
    floor(x, z) {
      if (Math.abs(x) > 10.17 || Math.abs(z) > 9.3) return;
      const d = Math.abs(x - gate);
      if (d < 1.42 && z < 3.61) {
        if (z < -3.43 || (z < 0.41 && d > 0.754)) return;
        return 0.12 + 0.101 * Math.min(18, Math.floor((3.61 - z) / 0.207));
      }
      if (z < -1.51 || (x < -6.29 && z < 0.66) || (d >= 1.42 && d < 1.92 && z < 3.69)) return;
      if (
        Math.hypot((x - landing.x) * 1.52, z - landing.z) < 1.97 ||
        (Math.abs(x - landing.x) < 2.94 && Math.abs(z - landing.z + 0.71) < 0.94)
      )
        return;
      for (const [u, v] of caravan) if (Math.hypot(x - u, z - v) < 0.245) return;
      return sand(x, z);
    },
  },
  action: {
    label: "Fly skiff",
    firstPerson: { kind: "pilot", body: 0, landing: 0.825 },
    duration: 8.62,
    radius: 2.49,
    target: [landing.x, 0.96, landing.z],
    icon: "M10 2c-2 1-2 9 0 16 2-7 2-15 0-16ZM8.5 6 1 3l.6 2.5L8.5 9m3-3L19 3l-.6 2.5L11.5 9M8.5 10 2 14m9.5-4 6.5 4",
  },
  build: outpost,
  bodies: [glider],
  animate: wind,
  mist: drift,
};
