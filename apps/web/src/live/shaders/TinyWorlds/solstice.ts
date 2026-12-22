import { solsticeLight } from "./bakes/solsticeLight";
import { agaveBlade } from "./carvings/agaveBlade";
import { divanBack } from "./carvings/divanBack";
import { divanSeat } from "./carvings/divanSeat";
import { lanceLeaf } from "./carvings/lanceLeaf";
import { pathGlass } from "./carvings/pathGlass";
import { pathLight } from "./carvings/pathLight";
import { pathShade } from "./carvings/pathShade";
import { stoneware } from "./carvings/stoneware";
import { throwPillow } from "./carvings/throwPillow";
import { loungeLight } from "./loungeLight";
import { loungeChair, livingRoom } from "./pavilion";
import { boulder, carving, currentLines, curtain, dice, ring, pull, rod, slab, stairs, strip, turn } from "./craft";
import type { Mesh, XYZ } from "./mesh";
import type { Diorama } from "./scene";
import { paper, tabletop } from "./studio";

const sand = 0xe5c59d,
  walnut = 0x99532c,
  steel = 0x161918,
  ash = 0x685947,
  ivory = 0xffe3b1,
  rust = 0xd3632b;
const approach = stairs(12, 8.76, .26, .578, .267, .67, .24);
const spout = { x: 1.55, y: 2.64, z: 1.93, width: 2.63, run: 1.15, drop: 2.63 };

const sun = { x: 5.54, y: 5.12, drop: 3.6, radius: 4.05 };
const poster = `${tabletop}

vec3 valley(vec3 ray, float dusk){
  vec3 dir=normalize(ray);
  float h=dir.y;
  vec3 peach=vec3(1.,.818,.577),sky=mix(vec3(.985,.885,.708),vec3(.162,.196,.301),dusk);
  vec3 c=mix(sky,peach,exp(-abs(h)*8.)*(.51+.45*dusk));
  float disk=length(dir-normalize(vec3(-.84,.277-.189*dusk,.55)));
  c+=vec3(.576,.176,.017)*exp(-disk*5.);
  c=mix(c,vec3(1.,.524,.125),1.-smoothstep(.118,.12,disk));
  float ang=atan(dir.z,dir.x);
  for(int i=0;i<4;i++){
    float j=float(i);
    float t=ang*(4.+2.*j)+2.7*j;
    float peaks=abs(fract(t/6.2831853)-.5);
    float hill=.198-.117*j-.314*peaks+.047*sin(t*1.5)+.026*cos(t*3.+j);
    hill+=.012*sin(t*5.)+.039*sin(ang*3.+j)+.006*cos(t*17.);
    vec3 pine=mix(vec3(.696,.618,.439),vec3(.164,.227,.163),j*.32);
    c=mix(c,pine*(1.-dusk*.61),1.-smoothstep(hill,hill+.003,h));
  }
  return c;
}

vec3 rug(vec3 p){
  vec2 q=p.xz+vec2(.74,1.45);
  vec3 cream=vec3(.95,.795,.572), clay=vec3(.693,.255,.117),olive=vec3(.44,.458,.246);
  vec3 wool=cream;
  vec2 a=q-vec2(1.19,.747);
  if(length(a)<1.12) wool=a.x>0.?clay:olive;
  vec2 b=q+vec2(1.6,.67);
  if(length(b)<.901)wool=clay;
  vec2 r=q-vec2(-.78,.43);
  float d=length(r);
  if(d<1.95 && d>1.05)wool=mix(wool,vec3(.209,.222,.153),smoothstep(.31,.46,fract(d*8.))*step(.04,r.x+r.y));
  vec2 border=abs(q)-vec2(2.687,1.96);
  if(max(border.x,border.y)>0.)wool=cream*.764;
  return wool;
}

vec3 roomLight(vec3 c,vec3 p,vec3 n,int k,float dusk){
  vec3 toEye=normalize(eye-p);
  float grainy=texture(grain,(p.xz+p.y)*1.83).r-.5;
  if(k==10||k==9){
    vec2 uv=(p.xz+p.y)*vec2(242.,161.);
    float weave=sin(uv.x)*sin(uv.y)*max(0.,1.-fwidth(uv.x)*.25);
    c=(k==10?rug(p):c)*(.952+.22*grainy+.093*weave);
  }
  if(k==5){
    vec3 board=(abs(n.z)>.6 && p.y<7.)?p.yxz:p;
    float seam=fract((board.z+7.016)/.312);
    float boards=step(.92,n.y)*step(p.y,3.51);
    c*=1.+timber(board,n)*.73+grainy*.059-boards*(.128*smoothstep(.95,1.,seam)+.039*sin(floor((board.z+7.016)/.312)*24.));
  }
  if(k==12){
    vec2 woven=p.xy*98.;
    c*=.79+.176*cos(woven.x*3.14)*cos(woven.y*3.14);
  }
  if(k==13){
    vec2 delta=p.xz-vec2(-5.877,-5.2);
    float gleam=abs(dot(normalize(delta),vec2(.55,.836)));
    return c*.44+(.14+.037*sin(length(delta)*834.))*pow(gleam,11.);
  }

  // Project the mullions and roof edge into the room in raking afternoon light.
  float windowX=p.x+.73*(1.14-p.z);
  float windowY=p.y+.328*(1.14-p.z);
  float pane=abs(fract((windowX+.96)/2.2+.5)-.5);
  float beam=smoothstep(.008,.049,pane)*(1.-smoothstep(6.72,7.04,windowY));
  beam*=smoothstep(-5.34,-5.07,windowX)*(1.-smoothstep(5.45,5.64,windowX));
  float edge=abs(dot(n,toEye));
  float bounce=.76+.18*n.y+.106*n.z-.075*n.x;
  float warm=exp(-distance(p,vec3(2.53,5.95,-2.47))*1.24)+exp(-distance(p,vec3(-4.22,5.81,-.46))*1.5);
  warm+=1.58*exp(-distance(p,vec3(-6.978,5.01,-5.13))*2.3);
  float ceiling=1.-.38*exp(-abs(p.y-7.127)*6.)*(1.-abs(n.y));
  float ambient=ceiling*(1.-.31*exp(-abs(p.y-3.51)*5.)*(1.-abs(n.y)));
  if(p.y<3.55){
    vec2 baked=texture(lightMap,(p.xz+vec2(8.,6.75))/vec2(16.,9.)).rg;
    ambient*=.12+.88*baked.r*baked.r;
    beam=baked.g;
  }
  if(p.z< -4.5&&p.x< -3.58){
    float shelf=abs(fract((p.y-5.5)/.942+.5)-.5);
    ambient*=1.-.55*exp(-13.*shelf)*smoothstep(4.8,5.52,-p.z);
    ambient*=1.-.6*exp(-abs(p.y-4.65)*8.)*smoothstep(4.78,5.35,-p.z);
  }
  vec3 golden=vec3(1.,.628,.25);
  vec3 fill=mix(vec3(.69,.656,.706),vec3(.098,.112,.196),dusk)*bounce;
  fill+=golden*(.112+.077*dusk+warm*(.82+2.19*dusk));
  vec3 sunColor=vec3(2.43,1.53,.804)*beam*(1.-dusk);
  vec3 l=normalize(vec3(.73,.328,1.));
  float rough=k==8?.405:k==14?.273:k==5?.56:.83;
  if(k==8)c+=grainy*.034;
  vec3 lit=studioLight(c,n,toEye,l,sunColor,fill,rough,0.);
  if(k==8)lit*=vec3(.764,.697,.668);
  if(k==8||k==14){
    vec3 r=reflect(-toEye,n);
    float streak=smoothstep(.38,.96,r.z)*smoothstep(.3,.84,abs(r.x));
    lit+=vec3(.32,.249,.181)*(streak+.43*fifth(1.-clamp(edge,0.,1.)))*(1.-.54*dusk);
  }
  return printHighlights(lit*ambient+.012+golden*.041*warm);
}

vec3 background(vec2 p){
  if(riding)return valley(worldPos,smoothstep(0.,1.,action));
  float dusk=smoothstep(0.,1.,action);
  vec3 paper=mix(vec3(.958,.887,.811),vec3(.144,.153,.24),dusk);
  float r=distance(p,vec2(${sun.x},${sun.y}-${sun.drop}*dusk));
  float warmth=exp(-.011*r*r)+.19*exp(-.0019*r*r);
  vec3 c=paper+vec3(.49,.192,.072)*warmth*dusk;
  float grainy=texture(grain,p*.22).r-.5;
  vec3 sun=mix(vec3(.928,.301,.035),vec3(1.,.173,.047),dusk);
  sun+=vec3(.041,.187,.006)*clamp((9.8-p.y)*.116,0.,1.)+grainy*.091;
  c=mix(c,sun,1.-smoothstep(${sun.radius}-.02,${sun.radius}+.02,r));
  return c-tableShadow(p,-1.36)*mix(1.,.34,dusk);
}
vec4 surface(vec3 n,int k) {
  vec3 p=worldPos;
  vec3 c=albedo;
  float dusk=smoothstep(0.,1.,action);
  vec3 cool=mix(vec3(1.),vec3(.31,.346,.48),dusk);
  if(k==1) return vec4(c,1.);
  if(k==11){
    float y=fract(p.y*29.);
    float paper=.13*smoothstep(.83,.99,y)*(1.-smoothstep(.024,.077,fwidth(p.y)));
    float broadside=abs(dot(n,normalize(eye-p)));
    return vec4(mix(vec3(1.,.64,.19),vec3(1.,.956,.697),broadside)-paper,1.);
  }
  if(k==7) {
    float r=texture(grain,p.xy*vec2(.49,.076)).r;
    vec3 rim=mix(vec3(.85,.84,.68),vec3(.98,.47,.127),dusk);
    return vec4(c*(cool*.65+.33)+rim*smoothstep(.55,.86,r)*.58,1.);
  }
  if(k==2){
    vec2 q=gl_FragCoord.xy/resolution;
    vec2 h=p.xz*vec2(.061,.54);
    float a=texture(grain,h).r-.5;
    float b=texture(grain,h*.41).r-.5;
    vec4 image=texture(reflected,q+vec2(a*.012,(a+b)*.049));
    vec3 water=vec3(.036,.256,.238)*cool;
    vec3 reflection=mix(vec3(.78,.64,.45)*cool,image.rgb,image.a);
    vec3 ripple=normalize(vec3(.13*b,1.,.34*a));
    float grazing=fifth(1.-clamp(dot(directionToEye(p),ripple),0.,1.));
    vec3 pool=mix(water,reflection,.49+.26*b+.35*grazing)+(.139*a+.055*sin(38.*p.z+5.*p.x))*cool;
    float path=abs(p.x-.54*(p.z-3.)-1.58);
    float fleck=smoothstep(.04,.42,a+.53*b);
    pool+=vec3(1.,.588,.198)*exp(-.7*path)*(.1+fleck*1.2)*(.74+.41*dusk);
    return vec4(pool,1.);
  }
  if(k==3){
    float band=fract(.14*p.x+.14*p.z-.18*p.y);
    float sheen=smoothstep(.91,.99,band)*smoothstep(1.67,4.2,abs(p.x));
    vec3 ray=reflect(-directionToEye(p),n);
    float edge=fifth(1.-clamp(abs(dot(n,directionToEye(p))),0.,1.));
    vec3 film=mix(vec3(.072,.146,.166),vec3(.749,.676,.528),smoothstep(-.31,.41,ray.y));
    return vec4(mix(film,vec3(.94,.85,.68),sheen),.063+.062*sheen+.317*edge);
  }
  if(k==4) {
    float wash=texture(grain,p.xy*.17).r-.5;
    return vec4(c*(.96+.13*n.y+.18*wash)*cool,1.);
  }
  if(!mirror && k!=6 && p.y>3.484 && p.y<7.23 && p.x> -8.1 && p.x<7.7 && p.z> -6.52 && p.z<2.09){
    return vec4(roomLight(c,p,n,k,dusk),1.);
  }
  float sunlight=exposure(1.32);
  // The bake adds what the overhead map cannot see: walls and planting beside a point, and their bounced color.
  vec4 field=mirror?vec4(0.,0.,0.,1.):baked(p,n);
  float occlusion=mirror?.81:cover(p,n);
  float grainy=mirror?0.:k==5?timber(p,n):.27*(texture(grain,(p.xz+.57*p.y)*.26).r-.5);
  if(p.y<3.3&&k==0&&!mirror)grainy+=.15*(texture(grain,(p.xz+p.y)*1.1).r-.5);
  if(!mirror&&(k==0||k==5))n=reliefNormal(p,n,.014*grainy);
  float light=max(0.,dot(n,normalize(vec3(-.55,1.,.38))))*sunlight;
  float lamp=length(vec3(abs(p.x+4.9)-1.37,p.y-2.52,p.z-7.71));
  vec3 warm=vec3(1.,.49,.12)*(1.1*exp(-lamp))*(.72+1.13*dusk);
  vec3 bounce=vec3(.034,.038,.048)+warm*.24;
  vec3 tone=(vec3(.535,.497,.462)+n.y*.09)*(.5+.5*field.a)+.55*field.rgb+vec3(.79,.637,.42)*light;
  if(k==6) tone+=vec3(.19,.124,.092)+.047*sin(42.*p.y+5.*p.x)+.101*(texture(grain,vec2(p.x+p.z,p.y)*vec2(.15,.41)).r-.5);
  c=c*(1.+grainy)*(tone*cool+warm)*(.61+.39*occlusion)+bounce;
  return vec4(c,1.);
}`;

function pine(m: Mesh, x: number, y: number, z: number, scale: number, autumn = false) {
  const rng = dice(autumn ? 58 : 32);
  const p = (u: number, v: number, w: number): XYZ => [
    x + scale * (u - (autumn ? 0 : v * 0.21)),
    y + scale * v,
    z + scale * w,
  ];
  const trunk = [
    p(0, -0.15, 0),
    p(-0.58, 1.69, 0.08),
    p(-0.8, 2.84, 0.36),
    p(-0.24, 4.04, 0.31),
    p(0.74, 5.17, 0.15),
    p(0.48, 6.37, 0.22),
    p(1.07, 7.38, 0.12),
  ];
  let last: XYZ[] = [];
  for (let i = 0; i < trunk.length; i++) {
    const [x, y, z] = trunk[i]!;
    const r = (7 - i) * 0.068 * scale;
    const next = ring(x, y, z, r, r * 0.91, 16);
    for (let j = 0; j < next.length; j++) {
      const pt = next[j]!,
        flute = 0.142 * Math.sin(2.39 * j + i * 0.483);
      pt[0] += (pt[0] - x) * flute;
      pt[2] += (pt[2] - z) * flute;
    }
    if (i) strip(m, 0x543624, last, next);
    last = next;
  }
  for (let j = 0; j < 6; j++)
    rod(
      m,
      p(-0.21, 0.82, 0.03),
      p(Math.sin(j) * 1.36, -0.17, Math.cos(j) * 1.15),
      0.23 * scale,
      0x533925,
      0.09 * scale,
    );
  for (const [u, v, w, stem, size] of [
    [-2.77, 5.62, -0.22, 3, 1.73],
    [3.86, 6.1, 0.04, 4, 2.07],
    [1.09, 7.68, 0.08, 5, 2.59],
    [-0.64, 6.88, -0.69, 4, 1.24],
    [2.45, 5.13, -1.02, 3, 1.08],
  ] as const) {
    const joint = p(u * 0.78, v - 0.94, w);
    rod(m, trunk[stem]!, joint, 0.19 * scale, 0x442b20, 0.12 * scale, 8);
    for (let j = 0; j < 9; j++) {
      const a = j * 2.399,
        r = Math.sqrt(j / 9) * size;
      const cx = u + Math.sin(a) * r,
        cy = v + 0.38 - r * 0.218 + rng() * 0.224,
        cz = w + Math.cos(a) * r * 0.72;
      rod(m, joint, p(cx, cy, cz), 0.102 * scale, 0x38281e, 0.037 * scale);
      for (let i = 0; i < 21; i++) {
        const b = rng() * turn,
          d = rng() * 0.73;
        const [px, py, pz] = p(cx + Math.cos(b) * d, cy - d * 0.32 + rng() * 0.37, cz + Math.sin(b) * d);
        const color = autumn ? [0xd44212, 0xf46426, 0x993016] : [0x8e862e, 0x616423, 0x393d18];
        const c = color[Math.floor(rng() * 3)]!;
        const t = (0.161 + rng() * 0.263) * scale;
        const leaf = ring(px, py, pz, t, t, 5);
        const top: XYZ = [px, py + t * (autumn ? 0.34 : 0.59), pz];
        for (let k = 0; k < 5; k++) {
          const end = leaf[k]!;
          m.face(c, end, leaf[(k + 1) % 5]!, top);
          if (i % 2) {
            const l = 1.14 + 0.51 * rng();
            m.face(c, top, leaf[(k + 1) % 5]!, [
              px + (end[0] - px) * l,
              py + (autumn ? -0.23 : 0.51 + rng() * 0.46) * t,
              pz + (end[2] - pz) * l,
            ]);
          }
        }
      }
    }
  }
}

function pavilion(m: Mesh) {
  slab(m, -0.67, 2.98, -2.48, 16.56, 0.48, 9.42, 0.052, sand);
  m.box(-1.64, 2.75, -2.69, 13.86, 0.25, 8.52, steel);
  m.material = 5;
  for (let i = 0; i < 29; i++) m.box(-0.65, 3.46, -6.86 + i * 0.312, 16.4, 0.036, 0.302, 0xdf9857);
  m.box(-2.26, 3.49, -5.91, 11.65, 3.87, 0.24, walnut);
  for (let i = 0; i < 43; i++) m.box(-7.91 + i * 0.27, 3.49, -5.74, 0.064, 3.84, 0.13, 0xb87542);
  m.box(-1.16, 3.49, -3.96, 4.78, 3.87, 0.32, 0xce8948);
  m.box(-0.36, 7.19, -2.58, 16.68, 0.226, 8.88, 0xd88a41);
  for (let j = 0; j < 53; j++) m.box(-8.52 + j * 0.314, 7.166, 1.84, 0.303, 0.164, 0.066, 0xffb152);
  m.material = 0;
  m.box(-0.36, 7.39, -2.57, 16.79, 0.16, 8.99, steel);
  slab(m, -0.36, 7.55, -2.57, 16.81, 0.075, 9.02, 0.032, 0x393930);
  for (const x of [-7.56, -5.36, -3.16, -0.96, 1.24, 3.44, 5.64]) {
    for (const z of [1.14, -5.93]) m.box(x, 3.49, z, 0.095, 3.78, 0.11, steel);
  }
  for (const x of [-7.56, 5.64]) {
    for (const z of [-0.62, -2.38, -4.14]) m.box(x, 3.49, z, 0.098, 3.78, 0.098, steel);
  }
  for (const y of [3.49, 7.11]) m.box(-0.95, y, 1.14, 13.25, 0.086, 0.15, steel);
  for (const z of [2.04, -6.42]) {
    rod(m, [4.17, 4.41, z], [7.47, 4.41, z], 0.044, walnut);
    for (const x of [4.17, 5.82, 7.47]) rod(m, [x, 3.49, z], [x, 4.41, z], 0.035, steel);
  }
  rod(m, [7.47, 4.41, 2.04], [7.47, 4.41, -6.42], 0.044, walnut);
  for (const z of [-4.3, -2.19, -0.1]) rod(m, [7.47, 3.49, z], [7.47, 4.41, z], 0.036, steel);
  // The sliding panel parks behind the fixed light to the right of the opening.
  for (const x of [-3.08, -1.04]) m.box(x, 3.57, 1.228, .069, 3.548, .062, steel);
  for (const y of [3.578, 7.034]) m.box(-2.06, y, 1.228, 2.08, .062, .066, steel);
  pull(m, -3.08, 4.34, 1.259, .652, .026, walnut);
  const rng = dice(27);
  m.material = 6;
  m.box(-6.57, 2.39, 0.5, 2.27, 6.47, 2.28, ash);
  for (let j = 0; j < 17; j++) {
    for (let i = 0; i < 3; i++) {
      const c = [0xab8a69, 0xdaae81, 0xd5ad89, 0xb69977][Math.floor(rng() * 4)]!;
      const k = i - 1;
      for (const s of [-1, 1]) {
        const offset = (j % 2 ? 0.16 : -0.16) * (i === 1 ? 1 : 0.5);
        const w = 0.76 + (i === 1 ? 0 : (j % 2 ? 0.16 : -0.16) * -k);
        m.box(-6.57 + k * 0.76 + offset, 2.39 + j * 0.38, 0.5 + s * 1.15, w - 0.018, 0.342, 0.19, c);
        m.box(-6.57 + s * 1.15, 2.39 + j * 0.38, 0.5 + k * 0.76 + offset, 0.19, 0.342, w - 0.018, c);
      }
    }
  }
  m.material = 0;
  m.box(-6.57, 8.85, 0.5, 2.58, 0.14, 2.58, steel);
  m.box(-1.23, 4.41, -3.684, 2.23, 2.13, 0.11, ivory);
  const badge = Array.from({ length: 49 }, (_, j): XYZ => [
    -1.23 + 0.88 * Math.cos((j * turn) / 48),
    5.46 + 0.88 * Math.sin((j * turn) / 48),
    -3.622,
  ]);
  for (let i = 0; i < 48; i++)
    m.face([rust, 0x713317, 0x42352c, 0xeb9437][Math.floor(i / 12)]!, [-1.23, 5.46, -3.622], badge[i]!, badge[i + 1]!);
  loungeChair(m, -2.46, -0.55, 1.19);
  loungeChair(m, 0.44, -2.27, -0.3);
  m.material = 9;
  for (const x of [2.62, 3.68, 4.74]) {
    m.place(x, -3.756, 0, 3.948);
    carving(m, divanSeat, ivory, 1);
    m.place(x, -4.466, 0, 4.398, 0, 1.417);
    carving(m, divanBack, 0xf1be7d, 1);
  }
  m.place(0, 0);
  for (const x of [2.07, 5.29]) slab(m, x, 3.76, -3.91, 0.213, 0.72, 1.64, 0.08, ivory);
  for (const [x, angle, color] of [
    [2.55, 0.29, rust],
    [4.81, -0.31, 0x909548],
  ] as const) {
    m.place(x, -4.074, 0, 4.45, angle, -0.23);
    carving(m, throwPillow, color, 1);
    m.place(0, 0);
  }
  m.material = 5;
  m.box(3.68, 3.79, -4.51, 3.16, 0.292, 0.287, walnut);
  m.box(3.68, 3.66, -3.9, 3.24, 0.15, 1.56, walnut);
  for (const x of [2.32, 5.05]) for (const z of [-4.5, -3.35]) rod(m, [x, 3.48, z], [x, 3.69, z], 0.06, steel);
  m.material = 0;
  // The patio set fits in the narrow strip between the glass and balustrade.
  for (const z of [-0.52, -2.47]) {
    m.place(6.58, z, -1.86, 3.5);
    for (const x of [-0.49, 0.49]) {
      rod(m, [x, 0, 0.61], [x, 0.91, 0.37], 0.032, steel);
      rod(m, [x, 0, -0.52], [x, 0.87, -0.48], 0.032, steel);
      rod(m, [x, 0.89, -0.61], [x, 0.89, 0.47], 0.048, walnut);
    }
    slab(m, 0, 0.38, 0, 1.025, 0.21, 1.08, 0.082, ivory);
    slab(m, 0, 0.53, -0.47, 1.03, 0.53, 0.21, 0.09, rust);
    m.place(0, 0);
  }
  for (const x of [-5.662, 5.08]) {
    const z = x < 0 ? -1.67 : -2.04;
    m.place(x, z, 0, 3.484);
    carving(m, stoneware, sand, 1);
    rod(m, [0, 0.54, 0], [0, 0.61, 0], 0.405, 0x423122, 0.41, 24);
    for (let j = 0; j < 18; j++) {
      const maturity = j / 17;
      m.place(x, z, j * 2.4 + x, 4.072, 0, 0.35 - maturity * 0.89);
      carving(m, lanceLeaf, [0x626a2e, 0x85873c, 0x445025][j % 3]!, 1.105 - maturity * 0.565 + rng() * 0.09);
    }
    m.place(0, 0);
  }
  livingRoom(m);
}

function garden(m: Mesh) {
  pavilion(m);
  m.material = 0;
  m.place(0, 0);
  const rng = dice(259);
  m.box(0, -1.36, 0, 22, 1.29, 20, 0xe4c399);
  m.material = 2;
  m.face(0x476058, [-10.95, 0, 9.95], [10.95, 0, 9.95], [10.95, 0, -9.95], [-10.95, 0, -9.95]);
  m.material = 0;
  for (const x of [-10.95, 10.95]) m.box(x, -0.07, 0, 0.1, 0.16, 20, sand);
  for (const z of [-9.95, 9.95]) m.box(0, -0.07, z, 21.98, 0.16, 0.1, sand);
  m.material = 5;
  const left = -11.03;
  for (let i = 0; i < 20; i++) {
    const y = (j: number) => Math.min(3.12, 0.09 + 0.278 * (20 - j));
    const z = i - 10;
    const a: XYZ = [left, y(i), z],
      b: XYZ = [left, y(i + 1), z + 1];
    m.material = i >= 14 ? 5 : 0;
    m.face(i >= 14 ? walnut : sand, [left, -1.35, z], [left, -1.35, z + 1], b, a);
    m.face(sand, a, b, [left + 0.64, y(i + 1), z + 1], [left + 0.64, y(i), z]);
  }
  m.box(-7.17, -1.35, 10.012, 7.62, 1.43, 0.056, walnut);
  m.material = 1;
  for (let i = 0; i < 12; i++) {
    const a = (i * turn) / 12;
    const p: XYZ = [-7.17 + Math.cos(a) * (i % 3 ? 0.61 : 1.08), -0.63 + Math.sin(a) * (i % 3 ? 0.36 : 0.57), 10.06];
    rod(m, [-7.17, -0.63, 10.06], p, 0.033, ivory, 0.012);
    m.oval(...p, 0.049, 0.049, 0.029, ivory);
  }
  m.material = 4;
  const ridges = [
    {
      z: -9.83,
      top: [5.1, 6.5, 6.2, 8.6, 7.53, 8.86, 10.24, 9.02, 9.56, 8.22, 7.92, 6.48],
      lit: 0xba9b6d,
      shade: 0x92835e,
    },
    {
      z: -9.35,
      top: [4.5, 6, 7.12, 6.01, 7.64, 6.89, 8.66, 10.98, 9.36, 8.31, 7.67, 6.17],
      lit: 0x818067,
      shade: 0x545f51,
    },
    {
      z: -8.87,
      top: [4, 4.71, 5.91, 6.63, 5.93, 7.29, 7.88, 8.43, 7.12, 8.19, 7.25, 6.12],
      lit: 0x596147,
      shade: 0x3e483c,
    },
  ];
  for (const { z, top, lit, shade } of ridges) {
    const peaks = top.map((h, j): XYZ => [-10.89 + j * 1.98, h, z]);
    const foot = peaks.map(([x], i): XYZ => [x + (i % 2 ? 0.8 : -0.8) * Math.sin((Math.PI * i) / 11), 0, z + 0.21]);
    strip(m, shade, foot, peaks, false);
    for (let i = 0; i < 11; i++) {
      const [x, y] = peaks[i]!;
      m.face(i % 2 ? lit : shade, [x, y, z + 0.015], [x + 1.98, top[i + 1]!, z + 0.015], [x + 1.4, 0, z + 0.27]);
    }
  }
  // A second range in silhouette on the reverse of the poster.
  for (let i = 0; i < 42; i++) {
    const x = -10.58 + i * 0.51,
      h = 2.73 + Math.sin(i * 0.32) * 0.84;
    const next = 2.73 + Math.sin((i + 1) * 0.32) * 0.84;
    m.face(0x414a39, [x, 0, -9.94], [x + 0.51, 0, -9.94], [x + 0.51, next, -9.94], [x, h, -9.94]);
    const height = 1.46 + 1.85 * (0.5 + 0.5 * Math.cos(i * 9.63));
    for (let j = 0; j < 4; j++) {
      const y = h - 0.4 + j * 0.18 * height,
        w = (0.17 - j * 0.023) * height;
      m.face(i % 3 ? 0x3b4536 : 0x4d553f, [x - w, y, -9.952], [x + w, y, -9.952], [x, y + 0.49 * height, -9.952]);
    }
  }
  m.material = 0;
  m.box(-0.09, 0, -8.32, 21.17, 2.73, 1.88, 0x474834);
  m.box(-0.67, 0, -4.46, 17.86, 2.78, 10.45, ash);
  for (let i = 0; i < 27; i++) {
    const x = -10.33 + i * 0.78,
      h = 3.29 + rng() * 3.14;
    const z = -8.28 + 0.12 * Math.cos(i * 5.2);
    const c = i % 3 ? 0x2f3c2f : 0x4c5130;
    rod(m, [x, 2.5, z], [x, 2.6 + h, z], 0.072, 0x57412c, 0.034, 5);
    for (let j = 0; j < 12; j++) {
      const q = j / 12,
        y = 2.68 + q * h;
      const w = h * (0.109 - 0.082 * q) * (0.87 + 0.2 * Math.sin(i + j * 2.7));
      for (let k = 0; k < 7; k++) {
        const a = (k * turn) / 7 + q;
        const d = w * (0.89 + 0.22 * Math.cos(3.7 * k + j));
        m.face(
          c,
          [x, y + 0.181 * h, z],
          [x + Math.sin(a) * d, y - 0.14, z + Math.cos(a) * d],
          [x + Math.sin(a + 0.93) * w, y + 0.14, z + Math.cos(a + 0.93) * w],
        );
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    const z = -8.31 + i * 0.78;
    boulder(m, 8.53 + 0.38 * rng(), -0.08, z, 1.41, 2.54 + 0.55 * rng(), 1.28, i % 2 ? 0x8b785e : 0x72614b);
    m.oval(8.31, 2.28, z, 1.45, 0.46, 1.22, i % 2 ? 0x736629 : 0x55521b, 9);
  }
  for (let i = 0; i < 62; i++) {
    const x = rng() * 19.21 - 9.6;
    const z = 1.26 + rng() * 7.21;
    const r = 1.01 + rng() * 0.47;
    if (
      (Math.abs(x + 4.9) < 1.84 && z > 2.79) ||
      Math.abs(x - (2.46 - 0.39 * z)) < 2.24 + z * 0.21 ||
      (x > 6.43 && z > 7.23)
    )
      continue;
    const h = Math.max(0.49, (9.67 - z) * 0.33);
    boulder(m, x, -0.17, z, r, h, r, [ash, 0xa28b70, 0x85745e][i % 3]!);
    for (let j = 0; j < 7; j++)
      m.oval(
        x + rng() * 1.6 - 0.8,
        h - 0.39 + rng() * 0.28,
        z + rng() * 1.3 - 0.65,
        r * 0.45,
        0.27,
        r * 0.41,
        j % 2 ? 0x777225 : 0x555421,
        8,
      );
    if (i % 4 === 0)
      for (let j = 0; j < 17; j++) {
        const a = (turn * j) / 17;
        m.face(
          j % 2 ? 0xa2a060 : 0x575b2d,
          [x - 0.17, h, z],
          [x + 0.17, h, z],
          [x + Math.sin(a) * 0.83, h + 0.62 + rng() * 0.65, z + Math.cos(a) * 0.83],
        );
      }
  }
  for (let i = 0; i < 10; i++) {
    const x = -9.25 + i * 2.04;
    boulder(m, x, -0.1, 1.18, 1.68, 2.89, 1.14, i % 2 ? ash : 0x897663);
  }
  for (let i = 0; i < 17; i++) {
    const z = -8.22 + i * 0.96,
      h = 2.99 - Math.max(0, z - 1.5) * 0.28;
    const x = -9.34 + 0.42 * rng();
    boulder(m, x, -0.2, z, 1.51, h, 1.32, i % 2 ? 0x978269 : 0x79644d);
    for (let j = 0; j < 8; j++)
      m.oval(
        x + rng() * 2 - 1,
        h - 0.24 + rng() * 0.21,
        z + rng() - 0.5,
        0.58,
        0.28,
        0.47,
        j % 2 ? 0x596022 : 0x727124,
      );
  }
  boulder(m, -8.61, 0, 2.37, 2.19, 3.29, 2.56, ash);
  boulder(m, 7.67, -0.12, 6.06, 2.13, 1.25, 2.18, ash);
  for (let i = 0; i < approach.count; i++) {
    slab(m, -4.9, approach.bottom(i), approach.center(i), 2.51, approach.thickness, approach.depth, 0.027, 0xe1bd90);
    m.box(-4.9, 0, approach.center(i) - .03, 2.18, approach.bottom(i), 0.6, ash);
  }
  const railX = -3.87;
  for (const i of [0, 3, 6, 9, 11]) {
    const z = approach.center(i), y = approach.top(i);
    rod(m, [railX, y, z], [railX, y + .984, z], .032, steel, .032, 8);
    rod(m, [railX, y - .003, z], [railX, y + .058, z], .093, steel, .079, 10);
  }
  m.material = 5;
  rod(m, [railX, 1.389, 8.96], [railX, 4.519, 2.184], .053, walnut, .053, 12);
  m.material = 0;
  m.box(-4.9, 0, 9.43, 2.82, 0.24, 0.95, sand);
  for (const x of [-6.27, -3.53]) {
    boulder(m, x, -0.06, 7.71, 0.57, 0.59, 0.8, ash);
    m.place(x, 7.71);
    carving(m, pathLight, steel, 1);
    carving(m, pathShade, steel, 1);
    m.material = 11;
    carving(m, pathGlass, ivory, 1);
    m.material = 0;
    for (let i = 0; i < 4; i++) {
      const a = i * turn / 4;
      const u = 0.219 * Math.cos(a), v = 0.219 * Math.sin(a);
      rod(m, [u, 2.254, v], [u, 2.765, v], 0.012, steel);
    }
    m.place(0, 0);
  }
  // The spillway drops between two stone shoulders. The underside stays visible in the gaps.
  m.box(1.56, 0.01, 1.68, 3.35, 2.52, 0.64, 0x493427);
  m.box(1.56, 2.504, 1.84, 3.12, 0.118, 0.41, 0x94805c);
  for (const [x, z, r, h] of [
    [-0.51, 2.47, 1.06, 2.74],
    [3.57, 2.61, 0.804, 2.55],
    [4.35, 3.24, 1.04, 1.86],
    [-1.186, 3.97, 1.28, 1.74],
    [-2.43, 5.15, 0.962, 1.09],
    [1.14, 8.84, 1.187, 0.69],
    [4.78, 7.09, 0.976, 0.51],
    [-1.17, 6.336, 0.51, 0.33],
    [5.21, 5.57, 0.82, 0.64],
    [7.36, 6.44, 1.72, 1.11],
  ] as const) {
    boulder(m, x, -0.18, z, r, h, r * 0.819, 0x89705a, 11);
    for (let j = 0; j < 6; j++) {
      const t = (turn * j) / 6;
      const u = x + Math.sin(t) * r,
        v = z + Math.cos(t) * r * 0.786;
      boulder(m, u, -0.162, v, 0.18 + rng() * 0.29, 0.27 + rng() * 0.29, 0.34, j % 2 ? 0x736457 : 0xae9a77, 6);
    }
  }
  for (const [x, y, z] of [
    [-7.47, 2.76, 2.54],
    [-7.386, 1.297, 6.36],
    [-2.47, 1.51, 4.28],
    [5.45, 1.06, 5.04],
    [8.61, 1.29, 4.03],
  ] as const) {
    for (let j = 0; j < 32; j++) {
      const maturity = j / 31;
      m.place(x, z, j * 2.4 + x, y - 0.29, 0, 0.39 - maturity * 1.23 + rng() * 0.14);
      carving(m, agaveBlade, [0x80823c, 0x565f2d, 0x929041][j % 3]!, 1.03 - maturity * 0.28 + rng() * 0.16);
    }
    m.place(0, 0);
  }
  pine(m, -9.42, 3.06, 1.59, 1.26);
  pine(m, 7.36, 0.96, 6.44, 0.61, true);
  m.material = 7;
  for (let i = 0; i < 29; i++) {
    const width = spout.width / 29;
    curtain(
      m,
      {
        ...spout,
        x: spout.x + width * (i - 14),
        width: width * (i % 7 < 2 ? 0.22 : 0.73 + 0.52 * rng()),
        run: spout.run + 0.34 * rng(),
      },
      [0x7e8678, 0x5d655c, 0xbfbda4, 0x929488][i % 4]!,
    );
  }
}

export const solstice: Diorama = {
  light: solsticeLight,
  tint: "#ffc069",
  name: "Solstice",
  triangles: 113000,
  action: {
    label: "Watch sunset",
    reverseIcon: "M2 14h16M5 17h10M5 14a5 5 0 1 1 10 0M10 6V1M7.5 3.5 10 1l2.5 2.5",
    reverseLabel: "Watch sunrise",
    icon: "M2 14h16M5 17h10M5 14a5 5 0 1 1 10 0M10 1v5M7.5 3.5 10 6l2.5-2.5",
    duration: 2.8,
    target: [-3.53, 2.5, 7.71],
    radius: 1.07,
    backdrop: amount => [sun.x, sun.y - sun.drop * amount * amount * (3 - 2 * amount), sun.radius],
  },
  walk: {
    start: [-4.7, 9.18],
    toward: [-2.6, 5.02, 0.38],
    height: 1.82,
    speed: 2.12,
    floor(x, z) {
      if (z > 2.16) {
        if (x < -6.07 || x > -4.01 || z > 9.63) return;
        return approach.floor(z) ?? .24;
      }
      if (x < -7.45 || x > 7.37 || z < -5.52) return;
      if (z > 1.26) return x > -5.27 ? 3.49 : undefined;
      if (z > 0.99 && (x < -5.28 || x > -3.24)) return;
      if (x > 5.44 || (x < -5.19 && z > -1.02) || (x > -3.64 && x < 1.34 && z < -3.6)) return;
      if ((x > 1.79 && z < -2.97) || (x < -4.24 && z < -4.51)) return;
      if (
        Math.hypot(x + 2.46, z + 0.55) < 0.79 ||
        Math.hypot(x - 0.44, z + 2.27) < 0.77 ||
        Math.hypot((x + 0.42) * 0.77, z + 0.54) < 0.81
      )
        return;
      return 3.51;
    },
  },
  camera: { yaw: -0.539, tilt: 0.213, centerY: 4.53, centerDepth: 0.62, focus: -0.086, frame: [32.46, 20.4] },
  art: { prepass: true, lightMap: loungeLight, fragment: poster, post: paper, reflection: true },
  build: garden,
  glass(m) {
    m.material = 3;
    for (const [a, b, z] of [
      [-7.56, 5.64, -5.93],
      [-7.56, -5.36, 1.14],
      [-3.16, 5.64, 1.14],
    ] as const)
      m.face(steel, [a, 3.49, z], [b, 3.49, z], [b, 7.25, z], [a, 7.25, z]);
    for (const x of [-7.56, 5.64]) m.face(steel, [x, 3.49, 1.14], [x, 3.49, -5.93], [x, 7.25, -5.93], [x, 7.25, 1.14]);
  },
  animate(m, t) {
    m.material = 7;
    currentLines(m, { ...spout, run: 1.393 }, t * 1.17, 41, 0xffebc4, 0.021);
    for (let i = 0; i < 123; i++) {
      const a = i * 2.4 + t * 0.14,
        h = (1 + Math.sin(13 * t + i * 9)) * 0.145;
      const x = 1.56 + 1.62 * Math.sin(a),
        z = 3.289 + 0.393 * Math.cos(a) * Math.sin(i * 3.11);
      m.face(i % 3 ? 0xfcf8dd : 0xbbc4ad, [x - 0.072, 0.02, z], [x + 0.12, 0.02, z], [x, h, z - 0.113]);
    }
    for (let i = 0; i < 66; i++) {
      const z = 3.56 + ((i * 0.53 + t * 0.44) % 6.1);
      const x = 1.12 + Math.cos(i * 74) * 2.83 + 0.16 * Math.sin(t + i);
      rod(m, [x, 0.013, z], [x + 0.43, 0.013, z + 0.017], 0.016, i % 2 ? 0xf5ca7d : 0x9ea798, 0.004, 4);
    }
  },
};
