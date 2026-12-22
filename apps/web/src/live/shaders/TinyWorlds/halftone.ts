import { halftoneLight } from "./bakes/halftoneLight";
import { basket, board, roof, support } from "./basketball";
import { basketball, freeThrows, net } from "./hoops";
import { carriage } from "./carvings/carriage";
import { halftoneBin } from "./carvings/halftoneBin";
import { halftoneCrook } from "./carvings/halftoneCrook";
import { halftoneGlass } from "./carvings/halftoneGlass";
import { halftoneGrate } from "./carvings/halftoneGrate";
import { halftoneLanding } from "./carvings/halftoneLanding";
import { halftonePost } from "./carvings/halftonePost";
import { halftoneRibs } from "./carvings/halftoneRibs";
import { halftoneShade } from "./carvings/halftoneShade";
import { halftoneStairs } from "./carvings/halftoneStairs";
import { carving, dice, ring, pull, rod, stroke, turn } from "./craft";
import type { Mesh, XYZ } from "./mesh";
import type { Diorama, RigidBody } from "./scene";

const ink = 0x16102f,
  iron = 0x302445,
  gold = 0xffa33a,
  azure = 0x26caff,
  pink = 0xff236e,
  walnut = 0x663020;
const press = `
float dots(vec2 p,float amount) {
  vec2 cell=fract(mat2(.8,.6,-.6,.8)*p)-.5;
  return 1.-smoothstep(amount,amount+.055,length(cell));
}
float hash(float x){return fract(sin(x*53.51)*2781.49);}
vec3 background(vec2 p) {
  if(riding){
    vec3 d=normalize(worldPos);
    float u=atan(d.x,d.z)*15.2789;
    float h=d.y;
    vec3 c=mix(vec3(.987,.143,.42),vec3(.107,.051,.257),smoothstep(.16,.89,h));
    c*=1.-dots(gl_FragCoord.xy*.185,.28*smoothstep(.16,.74,h))*.48;
    for(int i=0;i<3;i++){
      float j=float(i);
      float s=u*(1.-.25*j)+.86*j;
      float roof=.19-j*.137+.264*hash(floor(s)+j*7.);
      if(h>roof)continue;
      float floorY=h*51.;
      vec3 wall=mix(vec3(.56,.215,.49),vec3(.102,.078,.251),.48*j);
      if(fract(s*5.)<.35&&fract(floorY)<.49&&hash(floor(s*5.)+floor(floorY)*17.)>.68)
        wall+=vec3(.65,.291,.156);
      c=wall;
    }
    return mix(c,vec3(.114,.063,.203),1.-smoothstep(-.28,-.1,h));
  }
  vec3 c=vec3(.072,.054,.185)+.042*(1.-smoothstep(0.,17.,length(p)));
  vec2 q=vec2(p.x-.47*p.y,p.y);
  if(abs(q.x)<12.&&q.y>-.7) {
    float strip=floor(q.x/4.);
    float cut=7.1+hash(strip)*3.4+mod(q.x,4.)*.47;
    float screen=dots(p*4.4,.4*clamp(1.-(cut-q.y)*.25,0.,1.));
    if(p.y<cut) {
      c=mix(vec3(.5,.23,.65),vec3(1.,.035,.345),smoothstep(1.,10.,p.y));
      c*=1.-screen*.83;
      for(int i=0;i<2;i++){
        float u=(p.x+.41*float(i))*(.93-float(i)*.26);
        float h=1.28+hash(floor(u)+float(i)*40.)*5.85-float(i);
        if(i==0){
          float wall=abs(p.x-8.02);
          if(wall<.717)h=8.22;
          if(wall<.468)h=8.75;
          if(wall<.212)h=9.19;
          if(wall<.049)h=10.67;
        }
        if(p.y<h) {
          c=i==0?vec3(.408,.178,.498):vec3(.16,.11,.33);
          if(fract(u*4.)<.31 && fract(p.y*3.7)<.45 && hash(floor(u*4.)+floor(p.y*3.7)*23.)>.64)c+=vec3(.49,.254,.112);
        }
      }
    }
  }
  return c;
}
vec3 leather(vec3 n, vec3 eyeDir) {
  vec2 spin=albedo.rg*2.-1.;
  vec3 b=vec3(n.x,mat2(spin.x,-spin.y,spin.y,spin.x)*n.yz);
  b.xy=mat2(.819,.574,-.574,.819)*b.xy;
  b.xz=mat2(.98,.199,-.199,.98)*b.xz;
  b.yz=mat2(.94,.342,-.342,.94)*b.yz;

  // Two great circles and a bowed channel around each side divide the leather into eight panels.
  float arch=abs(b.x)-.48-.63*b.y*b.y;
  float slope=abs(b.x)-1.26*b.y*b.y;
  float bow=abs(arch)*inversesqrt(max(.24,1.+1.5876*b.y*b.y-slope*slope));
  float seam=min(min(abs(b.x),abs(b.y)),bow);
  vec2 grad=vec2(dFdx(seam),dFdy(seam));
  float aa=clamp(.63*length(grad),.002,.095);
  float channel=1.-smoothstep(.026-aa,.026+aa,seam);
  float bevel=1.-smoothstep(.025,.064+aa,seam);
  float lip=dot(grad,vec2(.46,.89))/max(.003,length(grad));

  // Stagger the pebbles on the spinning surface and filter them away below pixel scale.
  vec3 axis=abs(b);
  vec2 uv=axis.z>max(axis.x,axis.y)?b.xy:(axis.x>axis.y?b.zy:b.xz);
  vec2 st=uv*vec2(29.,33.);
  float detail=1.-smoothstep(.24,.62,max(length(dFdx(st)),length(dFdy(st))));
  st.x+=.5*mod(floor(st.y),2.);
  float grainValue=textureLod(grain,(floor(st)+.5)/128.,0.).r-.5;
  vec2 pebble=fract(st)-.5;
  float bump=(1.-smoothstep(.27,.5,length(pebble)))*detail;
  float key=dot(n,normalize(vec3(.38,.79,.48)));
  float front=clamp(dot(n,eyeDir),0.,1.);
  vec3 c=mix(vec3(.26,.036,.113),vec3(.78,.186,.042),smoothstep(-.42,.29,key));
  c+=vec3(.14,.157,.032)*smoothstep(.29,.83,key);
  c*=1.+detail*(.12*grainValue-.105)+bump*(.16+.35*pebble.y);
  float shine=pow(max(0.,dot(n,normalize(eyeDir+vec3(.42,.79,.48)))),19.);
  c+=vec3(.17,.143,.094)*shine*(1.+bump*.72);
  c*=1.-.33*dots(gl_FragCoord.xy*.23,.32-.22*key)*(1.-smoothstep(.02,.65,key));
  c+=vec3(.07,.38,.79)*smoothstep(.22,.85,-n.x)*(1.-front);
  c+=vec3(.51,.045,.143)*smoothstep(.4,.87,n.x)*(1.-front);
  c*=1.-bevel*(.38+.46*lip);
  c=mix(c,vec3(.055,.022,.067)+vec3(.083,.056,.077)*max(0.,key)*(1.-.42*lip),channel);
  return mix(vec3(.07,.022,.086),c,smoothstep(.14,.29,front));
}
vec4 surface(vec3 n,int k) {
  vec3 p=worldPos;
  if(k==11)return vec4(leather(n,directionToEye(p)),1.);
  if(k==1) {
    vec3 light=albedo;
    if(albedo.r>.95 && albedo.b<.48) light*=vec3(1.,.89,.76)+vec3(.22,.38,.28)*(1.-fract(p.y*.57));
    if(albedo.r>.91&&albedo.g>.4&&albedo.b<.53){
      float halfTone=texture(grain,p.xy*.133).r;
      light*=vec3(1.,.836,.622)*(.84+.26*halfTone);
    }
    return vec4(light,1.);
  }
  if(k==2) {
    vec2 d=gl_FragCoord.xy/resolution;
    float wave=texture(grain,p.xz*vec2(.046,.52)).r-.5;
    float pool=texture(grain,p.xz*.057).r;
    vec3 lit=texture(reflected,d+vec2(.005,.092)*wave).rgb;
    vec3 street=vec3(.065,.042,.165)+vec3(.26,.049,.21)*smoothstep(-7.,8.,p.x);
    float amber=exp(-abs(p.x+5.74)*.57-abs(p.z-6.)*.29);
    amber+=.58*exp(-.99*distance(p.xz,vec2(8.22,1.32)));
    amber+=.57*exp(-.91*distance(p.xz,vec2(-2.89,6.48)));
    if(max(abs(p.x),abs(p.z))>10.99||abs(p.z)>10.)return vec4(street*.59+vec3(.124,.06,.15)+.11*wave,1.);
    float skim=fifth(1.-clamp(directionToEye(p).y,0.,1.));
    float brush=smoothstep(.55,.66,pool+.18*wave);
    vec3 glaze=mix(street,lit,.413+.31*pool+.12*brush+.15*skim);
    glaze+=vec3(.068,.093,.177)*skim*(.38+.62*brush);
    return vec4(glaze+wave*.176+vec3(.95,.37,.043)*amber*(1.+wave),1.);
  }
  vec2 uv=vec2(p.x+p.z,p.y);
  vec2 st=gl_FragCoord.xy*min(.27,150./resolution.y);
  if(k==3) {
    vec3 c=mix(vec3(.023,.45,.98),vec3(.99,.036,.33),smoothstep(-6.,7.,p.x+p.z*.48));
    float slash=fract(.161*uv.x-.24*p.y);
    float mass=smoothstep(.16,.17,slash)*(1.-smoothstep(.24,.25,slash));
    float dotRadius=.137+.31*smoothstep(0.,1.44,-p.y);
    return vec4(c*(1.-.91*dots(st,dotRadius))*(1.-.62*mass),1.);
  }
  vec3 c=albedo;
  float tone=dot(n,vec3(-.52,.68,.39));
  float shop=exp(-.43*distance(p.xz,vec2(-6.58,6.12))-.46*abs(p.y-1.1));
  float court=exp(-.42*distance(p,vec3(-7.,6.21,1.4)));
  float side=step(.42,tone)*.26+step(.68,tone)*.27;
  float cyan=max(0.,dot(n,vec3(-.88,.41,-.02)));
  float magenta=max(0.,dot(n,vec3(.48,.26,.93)));
  float shadow=exposure(.94);
  float paper=texture(grain,(uv+p.zx*.11)*.13).r;
  if(k==4&&!mirror) {
    vec2 brick=uv*vec2(1.56,3.8);
    brick.x+=.5*floor(brick.y);
    vec2 joint=abs(fract(brick)-.5);
    c*=1.-.39*smoothstep(.429,.485,max(joint.x,joint.y));
    c*=.84+.25*texture(grain,(floor(brick)+.5)/128.).r;
  }
  // Ink gathers where the bake sees little sky, as a printer would hatch a recess.
  vec4 field=mirror?vec4(0.,0.,0.,1.):baked(p,n);
  vec3 fill=c*(.36+side*shadow)*(.62+.38*field.a)+c*field.rgb*.4+vec3(.036,.014,.098);
  fill+=vec3(.015,.135,.43)*cyan*cyan+vec3(.45,.016,.114)*magenta*magenta*(.42+.58*shadow);
  fill+=vec3(.23,.044,.036)*(1.-smoothstep(0.,2.1,abs(p.y-1.3)))*max(n.z,0.);
  float hatch=step(.77,fract((st.x-st.y)*1.32))*step(tone,.26+.45*(1.-field.a));
  float key=dots(st,.28-.14*side);
  if(k==5){
    fill=c*(.57+.26*n.y)+vec3(.24,.018,.091)*magenta;
    if(rigid)fill+=vec3(.098,.175,.425)*cyan+vec3(.164,.062,.025)*max(0.,n.z);
  }
  if(k==6)fill=c;
  if(k==7)fill*=.43;
  if(k==8) {
    float t=dot(n.xz,vec2(view.x,-view.y));
    t=floor(t*6.+.5)/6.;
    fill=mix(vec3(.06,.14,.84),vec3(.33,.063,.35),smoothstep(-1.,-.27,t));
    fill=mix(fill,vec3(.97,.069,.28),smoothstep(.13,.92,t));
    fill+=vec3(.7,.49,.078)*pow(max(t,0.),6.)+vec3(.06,.4,.51)*pow(max(-t,0.),7.);
  }
  if(k==10){
    vec2 q=p.zy-vec2(-5.11,3.59);
    float ray=atan(q.y,q.x);
    float cut=1.94+.57*cos(11.*ray+sin(ray*4.))+.26*sin(17.*ray);
    fill=mix(vec3(.153,.076,.337),vec3(.91,.069,.306),1.-smoothstep(cut,cut+.045,length(q)));
    fill*=1.-.71*dots(st*1.36,.34*smoothstep(.33,2.6,length(q)));
    return vec4(fill,1.);
  }
  if(k==9||k==12)fill=vec3(.63,.09,.11)+.85*court*vec3(1.,.68,.17);
  if(k!=7)fill+=vec3(.76,.283,.043)*shop+vec3(.69,.18,.03)*court*.35;
  const vec3 lamps[3]=vec3[3](vec3(-9.02,3.74,6.31),vec3(-2.75,3.74,6.48),vec3(8.41,3.53,1.32));
  for(int i=0;i<3;i++){
    vec3 d=lamps[i]-p;
    float r=length(d);
    fill+=(c+.06)*vec3(1.,.55,.16)*(.35+.65*max(0.,dot(n,d/r)))*3.2/(1.+r*r*.42);
  }
  if(k==4||k==8)fill*=1.-.45*smoothstep(.69,.929,paper);
  fill+=vec3(.62,.041,.28)*max(n.z,0.)*smoothstep(3.,8.,p.y)*.42;
  if(k==4||k==7)fill+=vec3(.063,.056,.158)*pow(max(0.,1.-abs(dot(n.xz,view.yx))),2.);
  if(k==12)fill*=1.-vec3(.77,.82,.36)*(1.-albedo.b)*(1.-smoothstep(.36,1.,length(albedo.rg*2.-1.)));
  return vec4(fill*(1.-.28*key-.355*hatch+.21*(paper-.5)),1.);
}`;

const print = `
vec3 finish(vec2 uv, vec3 c){
  vec2 texel=1./size;
  vec3 left=texture(picture,uv-texel*vec2(.74,.32)).rgb;
  vec3 right=texture(picture,uv+texel*vec2(.74,.32)).rgb;
  float edge=smoothstep(.24,.64,length(left-right));
  float sharp=1.-smoothstep(.09,.33,abs((uv.y-.5)*size.y/lens.x-mix(lens.z,0.,lens.y)));
  c.rb=mix(c.rb,vec2(left.r,right.b),.29*sharp);
  c*=1.-.49*sharp*edge*step(c.g,.45);
  float lod=log2(float(textureSize(picture,0).y));
  vec3 glow=textureLod(picture,uv,lod-6.7).rgb;
  c+=max(vec3(0.),glow-vec3(.54,.23,.4))*vec3(.59,.28,.32);
  c+=max(vec3(0.),textureLod(picture,uv,lod-4.6).rgb-.41)*.33;
  return c+.04*(fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5);
}`;

function tank(m: Mesh, x: number, h: number, z: number, s: number) {
  m.place(x, z, 0, h);
  m.material = 7;
  for (const a of [-1, 1])
    for (const b of [-1, 1]) {
      const p: XYZ = [a * 1.5 * s, 0, b * 1.5 * s];
      rod(m, p, [a * 1.2 * s, 2.96 * s, b * 1.2 * s], 0.119 * s, iron);
      rod(m, p, [-a * 1.2 * s, 2.96 * s, b * 1.2 * s], 0.067 * s, iron);
      rod(m, p, [a * 1.2 * s, 2.96 * s, -b * 1.2 * s], 0.06 * s, iron);
    }
  m.material = 0;
  const pole = (y: number): XYZ => [0, y * s, 0];
  m.material = 8;
  rod(m, pole(2.9), pole(5.68), 1.74 * s, 0x563455, 1.74 * s, 32);
  m.material = 7;
  for (let i = 0; i < 4; i++) rod(m, pole(2.91 + i * 0.9), pole(3 + i * 0.9), s * (i ? 1.8 : 1.94), ink, 1.8 * s, 32);
  for (let j = 0; j < 2; j++)
    rod(m, [-1.02 * s + j * 0.47 * s, 0.09 * s, 1.54 * s], [-1.02 * s + j * 0.47 * s, 5.71 * s, 1.54 * s], 0.045, ink);
  for (let j = 0; j < 20; j++)
    rod(m, [-1.02 * s, (0.16 + j * 0.27) * s, 1.54 * s], [-0.55 * s, (0.16 + j * 0.27) * s, 1.54 * s], 0.03, ink);
  m.material = 0;
  rod(m, pole(5.67), pole(5.78), 2.02 * s, ink, 2.04 * s, 32);
  rod(m, pole(5.78), pole(6.89), 2.03 * s, 0x41315c, 0.055 * s, 32);
  for (let i = 0; i < 16; i++) {
    const a = (i * turn) / 16;
    const seam = (r: number, y: number): XYZ => [r * s * Math.sin(a), y * s, r * s * Math.cos(a)];
    rod(m, seam(2.032, 5.79), seam(0.14, 6.86), 0.026 * s, i % 4 ? ink : 0x664977, 0.012 * s, 4);
  }
  rod(m, pole(6.798), pole(7.01), 0.224 * s, iron, 0.093 * s, 12);
  for (let i = 0; i < 22; i++) {
    const a = (i * turn) / 22,
      u = 1.751 * s * Math.cos(a),
      v = 1.751 * s * Math.sin(a);
    rod(m, [u, 2.99 * s, v], [u, 5.71 * s, v], 0.017, iron);
  }
  m.place(0, 0);
}

function block(m: Mesh, x: number, z: number, w: number, d: number, floors: number, frontage: "shop" | "street" | "rear") {
  const shop = frontage === "shop";
  const rng = dice(724 + floors);
  const h = floors * 2.46;
  const rear = frontage === "rear";
  const angle = rear ? Math.PI : 0;
  m.place(x, z, angle);
  m.material = 4;
  m.box(0, 0, 0, w, h, d, shop ? 0x6a3657 : 0x413267);
  m.material = 7;
  m.box(0, h - 0.27, 0, w + 0.23, 0.14, d + 0.23, ink);
  m.box(0, h, 0, w + 0.39, 0.29, d + 0.39, iron);
  for (let j = 0; j < floors; j++) {
    const y = j * 2.46 + 0.47;
    for (const s of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const u = (i - 1) * w * 0.301,
          v = (i - 1) * d * 0.31;
        if (!shop || s < 0 || j > 0) {
          m.material = 7;
          m.box(u, y, d * 0.5 * s, 1.05, 1.61, 0.14, ink);
          m.material = 1;
          m.box(u, y + 0.1, (d * 0.5 + 0.086) * s, 0.84, 1.36, 0.061, rng() > 0.48 ? gold : 0x211b4b);
          m.material = 7;
          m.box(u, y + 0.11, (d * 0.5 + 0.131) * s, 0.048, 1.39, 0.041, ink);
          m.box(u, y + 0.91, (d * 0.5 + 0.134) * s, 1.01, 0.088, 0.066, ink);
          const sill = rear && s < 0 ? 0.18 : 0.3;
          m.box(u, y - 0.1, (d * 0.5 + sill * 0.5 - 0.04) * s, 1.21, 0.13, sill, iron);
        }
        m.material = 7;
        m.box(s * w * 0.5, y, v, 0.13, 1.62, 1, ink);
        m.material = 1;
        m.box(s * (w * 0.5 + 0.08), y + 0.11, v, 0.08, 1.36, 0.8, rng() > 0.61 ? 0xffc15a : 0x241c53);
        m.material = 7;
        m.box(s * (w * 0.5 + 0.125), y + 0.94, v, 0.06, 0.087, 0.86, ink);
      }
    }
    if (j === 0) continue;
    m.place(x + (rear ? -0.47 : 0.47), z + (rear ? -d : d) / 2, angle, y - 0.04);
    carving(m, halftoneLanding, iron, 1);
    carving(m, j > 1 ? halftoneStairs : halftoneGrate, iron, 1);
    m.place(x, z, angle);
  }
  if (shop) {
    m.material = 1;
    m.box(0, 0.16, d / 2 + 0.1, w - 0.85, 2.07, 0.24, 0xfb9320);
    for (let i = 0; i < 19; i++) {
      const u = (i - 9) * 0.278;
      m.material = i % 3 ? 0 : 1;
      m.box(u, 1.12, d / 2 + 0.239, 0.176, 0.12 + rng() * 0.31, 0.047, i % 3 ? 0xbc4816 : 0xffeb65);
    }
    m.material = 1;
    for (let i = 0; i < 14; i++) {
      m.box(-w * 0.4 + i * w * 0.061, 0.26, d / 2 + 0.238, 0.22, 0.26 + rng() * 0.7, 0.06, i % 2 ? 0xff7121 : 0xffdc7a);
    }
    m.material = 7;
    for (const u of [-0.44, -0.22, 0, 0.16, 0.44]) m.box(u * w, 0.05, d / 2 + 0.28, 0.134, 2.33, 0.17, ink);
    for (const y of [0.2, 1.12, 1.88]) m.box(0, y, d / 2 + 0.3, w * 0.91, 0.081, 0.08, walnut);
    const door = d / 2 + .39;
    const middle = w * .08;
    const width = w * .16 - .09;
    m.box(middle, .201, door, width, 1.68, .074, iron);
    m.material = 1;
    m.box(middle, .64, door + .044, width - .126, 1.135, .033, 0xffb336);
    m.material = 7;
    m.box(middle, .282, door + .042, width - .122, .246, .042, walnut);
    m.box(middle, .195, door + .084, width + .06, .038, .26, iron);
    m.box(middle, 1.422, door + .067, .482, .158, .025, ink);
    for (const y of [.41, 1.59]) m.box(width + .041, y, door + .05, .049, .146, .059, iron);
    pull(m, .161, .934, door + .060, .311, .024, 0x26173d);
    m.material = 1;
    const open = ["11101110111010001", "10101010100011001", "10101110111010101", "10101000100010011", "11101000111010001"];
    for (const [row, line] of open.entries()) {
      for (let i = 0; i < line.length; i++) {
        if (line[i] !== "1") continue;
        const x = middle + (i - 8.5) * .023, y = 1.444 + (4 - row) * .023, z = door + .081;
        m.face(0xff85a3, [x, y, z], [x + .023, y, z], [x + .023, y + .023, z], [x, y + .023, z]);
      }
    }
    m.material = 6;
    for (let i = 0; i < 11; i++) {
      const a = w * (i / 11 - 0.5),
        b = a + w / 11,
        v = d / 2;
      const color = i % 2 ? 0xffc3ab : 0xe92d50;
      m.face(color, [a, 2.48, v], [b, 2.48, v], [b, 1.99, v + 1.31], [a, 1.99, v + 1.31]);
      m.box((a + b) / 2, 1.79, v + 1.31, b - a, 0.21, 0.07, color);
    }
  }
  m.material = 0;
  m.place(0, 0);
}

function court(m: Mesh) {
  m.place(roof.x, roof.z, 0, roof.deck);
  m.material = 9;
  m.box(0, 0, 0, 6.75, roof.slab, 6.71, 0xa54c5d);
  for (const side of [-1, 1]) {
    const height = side < 0 ? 3.42 : 2.48;
    for (let i = 0; i <= 6; i++) {
      const u = i * 1.1 - 3.3;
      m.material = 7;
      m.box(u, 0, side * roof.fence, roof.post, height + 0.03, roof.post, ink);
      m.box(side * roof.fence, 0, u, roof.post, 2.51, roof.post, ink);
    }
    m.box(0, height - 0.02, roof.fence * side, 6.71, 0.054, 0.065, ink);
    m.box(side * roof.fence, 2.46, 0, 0.065, 0.054, 6.71, ink);
    for (let i = -17; i < 15; i++) {
      const u = i * 0.3;
      for (const s of [-1, 1]) {
        const a = Math.max(0, (-3.3 - u) * 2),
          b = Math.min(height, (3.3 - u) * 2);
        if (a >= b) continue;
        rod(m, [s * (u + a * 0.5), a, roof.fence * side], [s * (u + b * 0.5), b, roof.fence * side], 0.013, iron, 0.013, 3);
        const top = Math.min(2.48, b);
        if (a < top) rod(m, [roof.fence * side, a, s * (u + a * 0.5)], [roof.fence * side, top, s * (u + top * 0.5)], 0.013, iron, 0.013, 3);
      }
    }
    m.material = 1;
    m.box(0, 0.079, side * 2.97, 5.87, 0.02, 0.059, 0xffce92);
    m.box(side * 2.91, 0.079, 0, 0.057, 0.02, 5.89, 0xffce92);
    m.box(side * 0.93, 0.079, -1.96, 0.057, 0.02, 2.06, 0xffce92);
  }
  for (const z of [-0.96, 2.93]) {
    const rim = ring(0, 0.096, z, 0.93, 0.93);
    stroke(m, [...rim, rim[0]!], 0.032, 0xffce92);
  }
  m.material = 7;
  m.box(0, support.bottom, support.z, support.width, support.height, support.depth, ink);
  m.material = 6;
  m.box(0, board.bottom, board.z, board.width, board.height, board.depth, 0xe69688);
  for (const x of [-0.848, 0.848]) m.box(x, 2.31, -2.83, 0.038, 1, 0.156, ink);
  for (const y of [2.29, 3.29]) m.box(0, y, -2.83, 1.735, 0.043, 0.156, ink);
  for (const x of [-0.33, 0.33]) m.box(x, 2.47, -2.76, 0.048, 0.48, 0.031, ink);
  m.box(0, 2.94, -2.76, 0.72, 0.04, 0.035, ink);
  for (const x of [-3.26, 3.26]) {
    rod(m, [x, 0, -1.64], [x, 3.67, -1.64], 0.066, ink);
    rod(m, [x, 3.67, -1.64], [x * 0.77, 3.67, -1.64], 0.061, ink);
    m.material = 1;
    m.box(x * 0.78, 3.51, -1.64, 0.54, 0.11, 0.33, 0xffdf8a);
    m.material = 7;
    m.box(x * 0.78, 3.62, -1.64, 0.58, 0.1, 0.35, ink);
  }
  m.material = 6;
  m.place(basket.x, basket.z, 0, basket.y);
  const hoop = ring(0, 0, 0, basket.radius, basket.radius, 32);
  stroke(m, [...hoop, hoop[0]!], basket.wire, pink);
  m.place(0, 0);
  m.material = 0;
}

function route(a: number, r = 0): XYZ {
  return [3.62 + (5.6 + r) * Math.cos(a), 3.91, (8.1 + r) * Math.sin(a)];
}

const pillars = Array.from({ length: 28 }, (_, i) => route((turn * Math.floor(i / 2)) / 14, i % 2 ? 0.89 : -0.89));
function railway(m: Mesh) {
  for (let i = 0; i < 112; i++) {
    const a = (i * turn) / 112,
      b = ((i + 1) * turn) / 112;
    const at = (t: number, r: number, y: number): XYZ => {
      const [x, h, z] = route(t, r);
      return [x, h + y, z];
    };
    m.material = 7;
    m.face(iron, at(a, -1.18, 0), at(a, 1.18, 0), at(b, 1.18, 0), at(b, -1.18, 0));
    rod(m, at(a, -1.25, 0.035), at(a, 1.25, 0.035), 0.095, iron);
    for (const s of [-1, 1]) {
      m.material = 0;
      m.face(iron, at(a, s * 1.17, 0), at(a, s * 1.17, -0.57), at(b, s * 1.17, -0.57), at(b, s * 1.17, 0));
      rod(m, at(a, s * 1.18, -0.57), at(b, s * 1.18, -0.57), 0.067, iron);
      m.material = 6;
      rod(m, at(a, s * 0.61, 0.155), at(b, s * 0.61, 0.155), 0.056, s > 0 ? 0xfe828e : 0x738dd5);
      if (i % 4 === 0) {
        m.material = 0;
        rod(m, at(a, s * 1.19, 0), at(a, s * 1.19, -0.57), 0.068, iron);
        m.material = 1;
        rod(m, at(a, s * 1.23, -0.041), at(b, s * 1.23, -0.041), 0.03, i % 8 ? pink : azure);
      }
      if (i % 8 === 0) {
        m.material = 7;
        const [x, , z] = route(a, s * 0.89);
        m.box(x, 0, z, 0.62, 0.55, 0.62, iron);
        m.box(x, 0.5, z, 0.35, 3.16, 0.35, ink);
        for (const j of [-1, 1]) rod(m, [x, 2.11, z], at(a + j * 0.18, s * 0.89, -0.39), 0.11, iron);
      }
    }
  }
  m.material = 0;
}

// Invert distance along the ellipse once. Equal angles would uncouple the cars on the straights.
const trackLength = new Float32Array(257);
for (let i = 1; i < trackLength.length; i++) {
  const a = ((i - 0.5) * turn) / 256;
  trackLength[i] = trackLength[i - 1]! + (Math.hypot(5.6 * Math.sin(a), 8.1 * Math.cos(a)) * turn) / 256;
}

function trackAngle(distance: number) {
  const length = trackLength[256]!;
  const s = ((distance % length) + length) % length;
  let lo = 0,
    hi = 256;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (trackLength[mid]! < s) lo = mid;
    else hi = mid;
  }
  return ((lo + (s - trackLength[lo]!) / (trackLength[hi]! - trackLength[lo]!)) * turn) / 256;
}

function train(index: number): RigidBody {
  return {
    pose(seconds) {
      const a = trackAngle(9.47 + seconds * 2.59 - index * 3.57);
      const [x, y, z] = route(a);
      return { x, z, altitude: y + 0.25, heading: Math.atan2(-5.6 * Math.sin(a), 8.1 * Math.cos(a)), bank: 0 };
    },
    build(m) {
      m.material = 6;
      m.face(0x140e25, [-0.866, -0.189, -1.47], [0.866, -0.189, -1.47], [0.866, -0.189, 1.47], [-0.866, -0.189, 1.47]);
      m.material = 5;
      m.place(0, 0, 0, 1.14);
      carving(m, carriage, 0x9382a9, 1);
      m.place(0, 0);
      for (let i = -2; i <= 2; i++) m.box(i * 0.21, 2.086, 0, 0.04, 0.05, 2.39, 0xcfc7da);
      m.box(0, 2.1, -0.39, 0.78, 0.14, 0.82, 0x635d92);
      for (let i = -2; i <= 2; i++) m.box(0, 2.24, -0.39 + i * 0.126, 0.63, 0.023, 0.046, iron);
      if (index > 0) m.box(0, 0.61, 1.79, 0.81, 1.02, 0.89, 0x241538);

      for (const s of [-1, 1]) {
        m.material = 7;
        m.box(0, 0, s * 0.91, 1.58, 0.32, 0.49, ink);
        m.box(s * 0.93, 0.96, 0, 0.061, 0.94, 2.86, ink);
        for (let i = 0; i < 3; i++) m.box(0.958 * s, 0.384 + 0.076 * i, 0, 0.053, 0.031, 2.62, iron);
        m.box(0.972 * s, 1.89, 0, 0.045, 0.042, 2.73, ink);
        m.material = 1;
        for (let i = 0; i < 5; i++)
          m.box(s * 0.974, 1.06, (i - 2) * 0.568, 0.036, 0.73, 0.408, i % 2 ? 0xffb23c : 0xffd458);
        m.box(s * 0.946, 0.63, 0, 0.045, 0.11, 2.86, s < 0 ? azure : pink);
        m.material = 7;
        for (const z of [-0.84, 0.84]) {
          m.box(s * 0.984, 0.33, z, 0.031, 1.48, 0.049, iron);
          rod(m, [0.57 * s, 0.164, z], [0.79 * s, 0.164, z], 0.191, ink, 0.191, 12);
        }
        m.box(0, 0.91, s * 1.48, 1.61, 0.86, 0.039, ink);
        m.material = 5;
        m.box(s * 0.59, 1.07, 1.512, 0.45, 0.63, 0.034, 0x332847);
        m.box(s * 0.88, 0.48, 1.42, 0.06, 1.42, 0.064, 0xf3b172);
        m.box(s * 0.306, 0.44, 1.529, 0.041, 1.366, 0.055, 0xb6aab7);
        m.box(s * 0.592, 0.46, 1.503, 0.538, 0.356, 0.043, 0x473050);
        m.box(s * 0.6, 0.247, 1.514, 0.667, 0.103, 0.054, 0x23183c);
        m.box(0, 0.45, s * 1.47, 0.58, 1.46, 0.04, iron);
        m.material = 5;
        m.box(0, 0.92, s * 1.5, 0.43, 0.76, 0.025, 0x22163e);
        m.material = 1;
        if (index === 0) {
          if (s === 1) {
            m.box(0, 1.85, 1.503, 0.58, 0.19, 0.051, 0xff411e);
            for (let j = 0; j < 5; j++) m.box(-0.17 + j * 0.084, 1.88, 1.535, 0.048, 0.108, 0.023, 0xffd794);
          }
          m.oval(s * 0.63, 0.64, 1.506, 0.157, 0.157, 0.079, 0xfffbb0, 10);
        }
      }
      m.material = 0;
    },
  };
}

function brooklyn(m: Mesh) {
  m.material = 3;
  m.box(0, -1.44, 0, 22, 1.39, 20, 0x393c9c);
  m.material = 2;
  m.face(ink, [-11, 0, 10], [11, 0, 10], [11, 0, -10], [-11, 0, -10]);
  m.material = 5;
  for (let j = 0; j < 7; j++) m.box(-4.2 + j * 0.92, 0.005, 8.35, 0.51, 0.025, 2.62, 0xe39ea2);
  m.material = 0;
  m.box(-6.96, 0, 1.3, 7.78, 0.17, 11.74, 0x80608c);
  for (let i = 0; i < 12; i++) m.box(-10.52 + i * 0.64, 0.176, 6.13, 0.62, 0.028, 1.94, i % 3 ? 0xb77469 : 0x83425d);
  for (let i = 0; i < 4; i++) {
    m.box(-7.45 + i * 0.81, 7.65, -2.81, 0.74, 0.84, 0.78, 0x524258);
    for (let j = 0; j < 4; j++) m.box(-7.45 + i * 0.81, 7.79 + j * 0.14, -2.41, 0.61, 0.056, 0.04, ink);
  }
  block(m, -6.89, 1.59, 6.56, 6.62, 2, "shop");
  block(m, -6.84, -5.14, 6.44, 6.58, 3, "rear");
  block(m, 3.49, -1.77, 5.15, 6.27, 4, "street");
  tank(m, -6.21, 7.65, -4.61, 1.17);
  tank(m, 3.53, 10.13, -2.66, 0.63);
  court(m);
  railway(m);
  for (const x of [-8.93, -4.21]) {
    m.place(x, 6.66, 0, 0.215);
    m.material = 7;
    carving(m, halftoneBin, ink, 1);
    m.material = 0;
    carving(m, halftoneRibs, iron, 1);
  }
  m.place(0, 0);
  m.material = 0;
  for (let i = 0; i < 12; i++) {
    const x = -10.52 + i * 0.64;
    m.box(x, 0.03, 7.178, 0.63, 0.16, 0.09, 0xbd867a);
    m.box(x, 0.197, 6.13, 0.61, 0.018, 1.82, 0xab7777);
  }
  const rng = dice(9288);
  m.material = 6;
  // Two off-register screen prints under a hand-cut bolt on the party wall.
  m.material = 10;
  m.box(-10.227, 0.72, -5.11, 0.032, 5.84, 5.95, ink);
  m.material = 6;
  for (const [x, shift, height, c] of [
    [-10.26, -0.28, -0.15, azure],
    [-10.28, 0.082, -0.19, ink],
    [-10.31, 0, 0, 0xffc04b],
  ] as const) {
    const p = (u: number, v: number): XYZ => [x, 3.55 + v + height, -5.14 + u + shift];
    m.face(c, p(0.44, 2.47), p(1.5, 2.35), p(-0.07, 0.36), p(-1.59, -0.35));
    m.face(c, p(-1.59, -0.35), p(-0.07, 0.36), p(1.43, 0.56), p(0.12, -0.18));
    m.face(c, p(0.12, -0.18), p(1.43, 0.56), p(-1.55, -2.62));
  }
  for (let i = 0; i < 13; i++) {
    const a = (turn * i) / 13,
      x = -10.34;
    const at = (s: number, b: number): XYZ => [x, 3.55 + s * Math.cos(b), -5.11 + s * Math.sin(b)];
    m.face(i % 2 ? azure : 0xffebbc, at(1.93, a), at(2.77, a + 0.17), at(1.93, a + 0.055));
  }
  for (const [x, z, h] of [
    [-9.18, -3.21, 7.65],
    [4.71, -0.32, 10.13],
    [1.95, -3.09, 10.13],
  ] as const) {
    m.material = 7;
    m.box(x, h, z, 1.29, 0.81, 1.11, iron);
    m.material = 5;
    m.box(x, h + 0.79, z, 1.34, 0.083, 1.14, 0x57516c);
    for (let j = 0; j < 6; j++) m.box(x, h + 0.14 + 0.091 * j, z + 0.56, 1.11, 0.041, 0.081, 0x544a71);
  }
  for (const [x, z] of [
    [-9.65, 6.31],
    [-3.38, 6.48],
    [7.78, 1.32],
  ] as const) {
    m.place(x, z, 0, x < 0 ? 1.215 : 1);
    m.material = 0;
    carving(m, halftonePost, iron, 1);
    carving(m, halftoneCrook, ink, 1);
    carving(m, halftoneShade, iron, 1);
    m.material = 1;
    carving(m, halftoneGlass, 0xffdd69, 1);
  }
  m.place(0, 0);
  for (const [x, z] of [
    [-10.23, 4.52],
    [2.03, 3.12],
    [9.23, -8.23],
  ] as const) {
    m.material = 7;
    rod(m, [x, 0, z], [x + 0.13, 3.9, z], 0.233, ink, 0.083);
    for (let i = 0; i < 15; i++) {
      const a = i * 2.4,
        u = x + 1.21 * Math.sin(a),
        v = z + Math.cos(a) * 1.31,
        h = 2.74 + rng() * 2.43;
      m.material = 7;
      rod(m, [x, 1.71, z], [u, h, v], 0.09, ink, 0.03);
      m.material = 6;
      for (let j = 0; j < 54; j++) {
        const p = u + rng() * 1.88 - 0.94,
          q = v + rng() * 1.64 - 0.82,
          y = h + rng() * 0.86;
        const c = x < 0 ? [0xff4d23, 0xd81242, 0xff7029, 0xba1551] : [0xf67312, 0xffae21, 0xe3461d, 0xf99518];
        m.face(
          c[j % 4]!,
          [p - 0.27, y, q],
          [p + 0.29, y + 0.14, q + 0.12],
          [p + 0.17, y + 0.21, q - 0.25],
          [p - 0.12, y - 0.08, q - 0.27],
        );
      }
    }
  }
}

function jumper(m: Mesh, a: number) {
  const u = Math.max(0, Math.min(1, (a - 0.087) / 0.384));
  const lift = Math.sin(Math.min(1, a / 0.22) * Math.PI);
  const release = Math.min(1, a / 0.087);
  const landing = Math.max(0, (a - 0.471) / 0.529);
  const arc = (t: number): XYZ => [-5.87 - 1.02 * t, 7.51 + 0.17 * t + 9.9 * t * (1 - t), 3.16 - 3.98 * t];
  let [bx, y, bz] = arc(u);
  if (!u) y = 6.66 + 0.44 * lift + 0.44 * release;
  if (landing > 0) {
    const v = Math.max(0, (landing - 0.22) / 0.78);
    if (landing < 0.22) y = 7.68 - (2.15 * landing) / 0.22;
    else y = 5.53 + 1.43 * Math.abs(Math.sin(v * Math.PI * 2.5)) * (1 - v) ** 2;
    const catchTime = Math.max(0, (landing - 0.81) / 0.19);
    y += 1.13 * catchTime * catchTime * (3 - 2 * catchTime);
    bx += 1.02 * v;
    bz += 3.98 * v;
  }
  m.place(-5.74, 3.66, -2.89, 5.28 + 0.44 * lift);
  m.material = 7;
  const reach = release * Math.max(0, 1 - u * 1.76);
  const scoop = Math.sin(Math.PI * Math.max(0, (landing - 0.69) / 0.31));
  for (const s of [-1, 1]) {
    rod(m, [s * 0.13, 0.65, 0], [s * 0.21, 0.069, -0.14 * lift], 0.11, ink, 0.084);
    m.box(s * 0.2, 0.025, 0, 0.2, 0.113, 0.36, 0xd1a8b4);
    const elbow: XYZ = [s * 0.32, 1.07 + 0.31 * reach - 0.26 * scoop, 0.181];
    rod(m, [s * 0.185, 1.1, 0], elbow, 0.093, 0x542033, 0.076);
    rod(m, elbow, [s * 0.16, 1.31 + 0.46 * reach - 0.52 * scoop, 0.47], 0.076, 0x783535, 0.064);
  }
  m.material = 6;
  rod(m, [0, 0.61, 0], [0, 1.23, 0], 0.22, 0x25dffe, 0.26, 9);
  m.oval(0, 1.39, 0, 0.19, 0.231, 0.19, 0x482137);
  m.oval(0, 1.53, -0.036, 0.207, 0.145, 0.213, ink);
  basketball(m, bx, y, bz, turn * 3 * a, 0.224, false);
  m.place(0, 0);
  m.material = 1;
  if (u > 0 && u < 1)
    for (let j = 0; j < 7; j++) {
      const v = Math.max(0, u - j * 0.029);
      m.oval(...arc(v), 0.092 - 0.01 * j, 0.1 - 0.01 * j, 0.09, 0xffdc64, 5, 3);
    }
  const v = (a - 0.443) * 6;
  if (v > 0 && v < 1)
    for (let j = 0; j < 13; j++) {
      const b = (j * turn) / 13;
      const point = (r: number): XYZ => [-6.89 + r * Math.cos(b), 7.69 + r * Math.sin(b), -0.74];
      rod(
        m,
        point(0.33 + 1.57 * v),
        point(0.66 + 1.35 * v + (j % 2 ? 0.67 : 0.23) * (1 - v)),
        0.057 * (1 - v),
        j % 2 ? 0xffce32 : 0xffffff,
        0.006,
      );
    }
}

export const halftone: Diorama = {
  light: halftoneLight,
  tint: "#ff83b6",
  name: "Halftone",
  triangles: 49000,
  action: {
    label: "Shoot hoops",
    firstPerson: { kind: "activity", create: freeThrows },
    icon: "M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM10 2v16M4.3 4.4c3.7 3.3 3.7 7.9 0 11.2M15.7 4.4c-3.7 3.3-3.7 7.9 0 11.2",
    target: [-6.89, 6.81, 1.59],
    radius: 3.1,
    duration: 2.87,
  },
  walk: {
    beyond(m) {
      m.material = 2;
      m.face(ink, [-60, -0.04, 60], [60, -0.04, 60], [60, -0.04, -60], [-60, -0.04, -60]);
      const rng = dice(489);
      for (let i = 0; i < 4; i++) {
        m.place(0, 0, (i * Math.PI) / 2);
        for (let j = -5; j < 6; j++) {
          const x = j * 3.72,
            h = 2.8 + rng() * 6;
          m.material = 7;
          m.box(x, 0, 18.9, 3.68, h, 4.8, 0x241b43);
          m.material = 6;
          for (let k = 0; k < 4; k++)
            for (let a = 0; a < 5 && a + 1.36 < h; a++) {
              const u = x - 1.19 + k * 0.811;
              m.face(
                rng() < 0.59 ? 0x43336c : rng() < 0.24 ? 0xffac50 : 0xc44677,
                [u, a + 0.87, 16.48],
                [u + 0.32, a + 0.87, 16.48],
                [u + 0.32, a + 1.36, 16.48],
                [u, a + 1.36, 16.48],
              );
            }
        }
      }
    },
    start: [-0.46, 9.1],
    toward: [-5.82, 2.53, 3.92],
    height: 1.71,
    floor(x, z) {
      if (Math.abs(x) > 10.54 || Math.abs(z) > 9.58) return;
      if ((x < -3.51 && z < 5.53 && z > -8.54) || (x > 0.83 && x < 6.16 && z < 1.46 && z > -5.04)) return;
      for (const pillar of pillars) if (Math.abs(x - pillar[0]) < 0.31 && Math.abs(z - pillar[2]) < 0.31) return;
      if (Math.abs(z - 6.66) < 0.37 && (Math.abs(x + 4.21) < 0.37 || Math.abs(x + 8.93) < 0.37)) return;
      if (
        Math.hypot(x + 3.38, z - 6.48) < 0.15 ||
        Math.hypot(x + 9.65, z - 6.31) < 0.15 ||
        Math.hypot(x - 7.78, z - 1.32) < 0.15 ||
        Math.hypot(x - 2.03, z - 3.12) < 0.29 ||
        Math.hypot(x - 9.23, z + 8.23) < 0.29
      )
        return;
      return x < -3.07 && z < 7.16 ? 0.2 : 0;
    },
  },
  camera: { yaw: -0.64, tilt: 0.31, centerY: 5.29, centerDepth: 1.51, focus: -0.052, frame: [32.5, 24.12] },
  art: { prepass: true, fragment: press, post: print, reflection: true },
  build: brooklyn,
  bodies: [train(0), train(1), train(2), train(3)],
  animate(m, t, a = 0, active) {
    if (active !== "pilot" && active?.activity) active.activity.draw(m);
    else {
      jumper(m, a);
      net(m, Math.max(0, 1 - Math.abs(a - 0.51) * 16));
    }
    const step = t * 5.23;
    m.place(6.13 * Math.sin(t * 0.21), 9.19, Math.PI * 0.5 * Math.tanh(14 * Math.cos(t * 0.21)), 0.02);
    m.material = 7;
    for (const side of [-1, 1]) {
      const foot = side * Math.sin(step) * 0.29;
      rod(
        m,
        [side * 0.088, 0.59, 0],
        [side * 0.083, 0.062 + Math.max(0, side * Math.cos(step)) * 0.109, foot],
        0.084,
        ink,
        0.058,
      );
      rod(m, [side * 0.15, 1.09, 0], [side * 0.2, 0.64, -foot], 0.077, iron, 0.052);
    }
    rod(m, [0, 0.53, 0], [0, 1.124, 0], 0.152, ink, 0.199);
    m.oval(0, 1.29, 0.024, 0.135, 0.164, 0.14, ink);
    m.material = 6;
    m.oval(0, 0.928, -0.162, 0.171, 0.223, 0.094, pink);
    m.place(0, 0);
    m.material = 6;
    const eye = active !== "pilot" ? active?.inside?.eye : undefined;
    for (let i = 0; i < 41; i++) {
      const y = 5.7 - (((t + i * 0.88) * 0.73) % 5.68);
      const x = (i % 2 ? -9.44 : 0.04) + Math.sin(i * 14.1 + t) * 1.46;
      const z = 4.97 + Math.cos(i * 8.56) * 2.16 + (5.7 - y) * 0.43;
      const size = eye ? Math.min(1, ((eye[0]! - x) ** 2 + (eye[1]! - y) ** 2 + (eye[2]! - z) ** 2) / 12) : 1;
      m.face(
        i % 2 ? 0xff9e13 : 0xff461a,
        [x - 0.125 * size, y, z],
        [x + 0.216 * size, y + 0.14 * size * Math.sin(t * 3 + i), z],
        [x + 0.02 * size, y + 0.04 * size, z + 0.194 * size],
      );
    }
  },
};
