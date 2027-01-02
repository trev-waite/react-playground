import { FULLSCREEN_VERTEX, uniformsOf, whenLinked } from "@/live/kit/glCanvas";
import { art, FACES, faces, GLYPHS, plan, PLAN } from "./dials";
import { packGeometry, STATIC_BYTES } from "./geometry";
import { cabinLight } from "./bakes/cabinLight";
import { charm, hanging, openings, panes, parts, seat, steering, stuff, wheel } from "./interior";
import { unpackLight } from "./light";
import { Mesh, packNormal, unpackNormal } from "./mesh";
import { EDGE } from "./metropolis";
import { filming, lightAt, polish, supply } from "./rainlight";
import type { Cabin, Outlook, Seated } from "./scene";
import { FINISHES, NORMAL_FRAGMENT, NORMAL_VERTEX } from "./surface";

const f = (v: number) => v.toFixed(4);
/** The nearest thing drawn, in metres. Depth runs from here to a half, where the city's own begins. */
const NEAR = 0.05;
/** How long the page may be held up at a time while the cabin is built, and how long it is left alone between. */
const SLICE_MS = 6;
const PROBE = [64, 32] as const, LOOK = 0.6;

const project = `
uniform mat3 sight;
uniform vec3 head;
uniform vec4 frame;
vec4 project(vec3 p){
  vec3 point=(p-head)*sight;
  return vec4((point.xy-frame.zw*point.z)*frame.xy,point.z-${f(NEAR * 2)},point.z);
}`;

const VERTEX_HEAD = `#version 300 es
precision highp float;
layout(location=0) in vec3 vertex;
layout(location=1) in vec4 pigment;
layout(location=2) in float light;
${NORMAL_VERTEX}
${project}
uniform mat3 turned;
uniform vec3 hub;
out vec3 place;`;
const VERTEX = `${VERTEX_HEAD}
void main(){
  place=turned*vertex+hub;
  sculpt=turned*unpackNormal();
  gl_Position=project(place);
}`;

/** The cabin in small cubes, so that whatever stands close to a surface can shade it. */
const CUBE = 0.014, ROOM = [112, 84, 192] as const, CORNER = [-0.784, 0.17, -1.75] as const;
const shade = `
uniform highp sampler3D cubes;
// Looks out from a surface in steps that grow, each over cubes as wide as the step.
float open_(vec3 p,vec3 d){
  float left=1.;
  ${[[0.021, 0, 0.5], [0.048, 1, 0.55], [0.110, 2, 0.6]].map(([far, lod, much]) => `left*=1.-${f(much!)}*min(1.,textureLod(cubes,(p+d*${f(far!)}-${`vec3(${CORNER.map(f).join(",")})`})/${`vec3(${ROOM.map(n => f(n * CUBE)).join(",")})`},${f(lod!)}).r*${f(2 ** lod! * 1.15)});`).join("\n  ")}
  return .2+.8*left;
}`;

/** The city as seen from where the car is, by direction in the car's own axes. */
const around = `
uniform sampler2D probe;
vec3 around(vec3 d,float soft){
  vec3 c=textureLod(probe,vec2(atan(d.x,d.z)*.1591549+.5,d.y*.5+.5),soft).rgb;
  return c*c*${f(LOOK)};
}`;

const v3 = (v: readonly number[]) => `vec3(${v.map(f).join(",")})`;
const cross = (a: readonly number[], b: readonly number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const windows = `
uniform highp sampler3D clear;
// The share of each window that can be seen from a point: the screen, left, right, back.
vec4 views(vec3 p){return texture(clear,(p-${v3(cabinLight.origin)})/${v3(cabinLight.size.map(n => n * cabinLight.cell))});}
${openings.slice(0, 2).concat(openings[3]).map(({ at, along, up, half }, i) => `float pane${i}(vec3 p,vec3 r,float soft){
  const vec3 n=${v3(cross(along, up))};
  vec3 to=${v3(at)}-p;
  float t=dot(to,n)/dot(r,n),s=.012+soft*t;
  vec3 q=r*t-to;
  vec2 e=abs(vec2(dot(q,${v3(along)}),dot(q,${v3(up)})))-vec2(${half.map(f).join(",")}),in_=1.-smoothstep(vec2(-s),vec2(s),e);
  return t>0.?in_.x*in_.y:0.;
}`).join("\n")}
// How much of a soft cone about a ray leaves through the glass: at one end of the cabin, or at the side it leans to.
float leaves(vec3 p,vec3 r,float soft,vec4 seen){
  seen=min(vec4(1.),seen*1.7);
  vec3 side=vec3(r.x<0.?-1.:1.,1.,1.);
  return min(1.,(r.z>0.?pane0(p,r,soft)*seen.x:pane2(p,r,soft)*seen.w)+pane1(p*side,r*side,soft)*(r.x<0.?seen.z:seen.y));
}
uniform sampler2DArray weave;
// Water on the glass breaks the light that comes through it into soft patches that creep.
float wet(vec2 w){
  float a=textureLod(weave,vec3(w*vec2(.62,.27)+vec2(0.,running*.006),1.),3.5).a*.6+textureLod(weave,vec3(w.yx*vec2(.5,1.1)+.37,1.),3.).a*.4;
  return .30+.95*smoothstep(.67,.80,a);
}
// The same for one window alone, and a light that stands far off beyond it.
${openings.map(({ at, along, up, half }, i) => `float gate${i}(vec3 p,vec3 r,float soft){
  vec3 to=${v3(at)}-p;
  const vec3 n=${v3(cross(along, up))};
  float t=dot(to,n)/dot(r,n);
  vec3 q=r*t-to;
  vec2 w=vec2(dot(q,${v3(along)}),dot(q,${v3(up)})),e=abs(w)-vec2(${half.map(f).join(",")});
  float s=.012+soft*max(t,0.);
  vec2 in_=1.-smoothstep(vec2(-s),vec2(s),e);
  return t>0.?in_.x*in_.y*wet(w):0.;
}`).join("\n")}
// Adds what comes in by every window, and tells which way most of it comes from.
vec3 through(vec3 p,vec3 n,vec4 seen,inout vec4 lean){
  vec3 sum=vec3(0.);
  ${openings.map(({ at, along, up, half }, i) => `{
    vec3 to=${v3(at)}-p;
    float d2=dot(to,to);vec3 d=to*inversesqrt(d2);
    float area=${f(4 * half[0] * half[1])};
    vec3 c=around(d,3.2)*(seen[${i}]*area*(.15+abs(dot(d,${v3(cross(along, up))})))/(3.1416*d2+area))*${f(16)};
    sum+=c*max(0.,dot(n,d)*.82+.18);
    lean+=vec4(d,1.)*dot(c,vec3(.3,.5,.2));
  }`).join("\n  ")}
  return sum;
}`;

const SHARED = `#version 300 es
precision highp float;
precision highp sampler2DArray;
precision highp sampler3D;
in vec3 place;
uniform vec3 head;
uniform float running;
uniform float still;
out vec4 result;
${FINISHES}
${around}
${windows}
${filming.replace(/[\s\S]*?(?=\/\/ Narkowicz)/, "").replace(/\/\/ Blocks of a wet city[\s\S]*/, "")}
${polish}`;

const lamps = `
// What the cabin lights itself with: the dials, the screen, and the strips along the doors and the dash.
vec3 own(vec3 p,vec3 n){
  vec3 a=vec3(.36,.915,.715)-p,b=vec3(-.035,.825,.665)-p;
  float da=dot(a,a),db=dot(b,b);
  vec3 sum=vec3(1.,.78,.56)*.0060*max(0.,dot(n,a)/sqrt(da)+.12)*smoothstep(-.1,.6,dot(a,vec3(0.,-.21,.977))/sqrt(da))/(da+.012);
  sum+=vec3(.20,.62,.72)*.0050*max(0.,dot(n,b)/sqrt(db)+.12)*smoothstep(-.1,.6,dot(b,vec3(.1,-.17,.98))/sqrt(db))/(db+.016);
  // The strips are long, so they fall away slowly.
  vec2 left=vec2(.66-abs(p.x),.757-p.y),front=vec2(.716-p.z,.785-p.y),low=vec2(.11-abs(p.x),.47-p.y);
  float s=step(0.,p.x)*2.-1.;
  sum+=vec3(1.,.55,.30)*(.00016*max(0.,dot(n.xy*vec2(s,1.),left)/length(left)+.3)/(dot(left,left)+.0025)*smoothstep(.72,.55,p.z)
      +.00016*step(p.x,.0)*max(0.,dot(n.zy,front)/length(front)+.3)/(dot(front,front)+.0025)
      +.00016*max(0.,dot(n.xy*vec2(s,1.),low)/length(low)+.3)/(dot(low,low)+.004));
  // Amber lamps under the dash light the floor on either side.
  vec3 w=vec3((p.x>0.?.40:-.40),.50,.66)-p;
  float dw=dot(w,w);
  sum+=vec3(1.,.56,.28)*.0070*max(0.,dot(n,w)/sqrt(dw)*.8+.2)*smoothstep(-.05,.5,w.y/sqrt(dw))/(dw+.03);
  // A dim lamp in the roof picks out the console and the wheel.
  vec3 c=vec3(0.,1.22,.30)-p;
  float dc=dot(c,c);
  sum+=vec3(.62,.80,1.)*.0060*max(0.,dot(n,c)/sqrt(dc)*.85+.15)*smoothstep(.1,.9,c.y/sqrt(dc))/(dc+.05);
  return sum*7.;
}`;

/** How each material takes the light: how rough, how bright head on, how wide its weave lies, how deep, and which weave. */
const GRADES = [
  [0.40, 0.060, 0.150, 0.85, 0], [0.86, 0.035, 0.055, 0.80, 1], [0.50, 0.045, 0.05, 0.35, 1], [0.30, 0.60, 0.09, 0.05, 4], [0.10, 0.045, 0.2, 0, 1], [0.36, 0.045, 0.030, 0, 2], [1, 0.01, 0.09, 1.1, 1],
  [1, 0, 1, 0, 1], [0.16, 0.05, 0.30, 0.10, 0], [0.72, 0.03, 0.05, 0.25, 1], [0.60, 0.04, 0.02, 0.3, 1], [0.05, 0.9, 1, 0, 1], [0.88, 0.02, 0.046, 0.55, 3],
] as const;
/**
 * The cabin is made of small triangles, so light that changes slowly is worked out at their corners: what comes in by
 * the windows, what the lamps give, and the beams. What is left for each pixel is grain and the shine it breaks up.
 */
const trimVertex = (family: Family) => `${VERTEX_HEAD}
precision highp sampler2DArray;
precision highp sampler3D;
uniform float running;
${around}
${windows}
${lamps}
uniform highp sampler2D beams;
out vec3 local;
out vec4 albedo;
out vec4 grade;
out vec4 bathed;
out vec4 lean;
out vec4 gleam;
out vec4 seen_;
out vec3 front;
out vec3 frontHue;
out vec3 side;
out vec3 sideHue;
const vec4 GRADE[13]=vec4[13](${GRADES.map(([rough, shine, scale, lift]) => `vec4(${[rough, shine, 1 / scale, lift].map(f).join(",")})`).join(",")});
const float LAYER[13]=float[13](${GRADES.map(g => f(g[4])).join(",")});
void main(){
  local=vertex;
  place=turned*vertex+hub;
  sculpt=turned*unpackNormal();
  gl_Position=project(place);
  int m=int(light*.25+.5);
  albedo=vec4(pigment.rgb*(2.-pigment.a),float(m));
  grade=GRADE[m];
  vec3 v=normalize(head-place),n=sculpt;
  // Some sheets are open, and show their backs.
  if(dot(n,v)<-.3)n=-n;
  vec3 ahead=around(vec3(0.,0.,1.),6.);
  if(m==${stuff.paint}||place.z>1.02||abs(place.x)>.76){
    seen_=vec4(1.);
    bathed=vec4(around(n,4.)*(.55+.45*n.y)*.5,LAYER[m]);
    gleam=vec4(0.,0.,0.,1.);
    lean=vec4(0.,1.,0.,1.);
    // The brightest sign ahead and the one on the near side lie along the coat.
    ${["front", "side"].map((name, i) => `${name}=normalize(texelFetch(beams,ivec2(${i},0),0).xyz*2.-1.);
    ${name}Hue=texelFetch(beams,ivec2(${i},1),0).rgb;
    ${name}Hue*=${name}Hue*${f(LOOK)};
    ${name}Hue/=1.+dot(${name}Hue,vec3(.3,.5,.2))*9.;`).join("\n    ")}
    return;
  }
  vec4 seen=views(place+n*.035);
  float sky_=dot(seen,vec4(.34,.22,.22,.22));
  seen_=seen;
  vec3 fill=(ahead*.50+vec3(.034,.035,.041))*(.42+1.4*sky_);
  vec4 toward=vec4(0.);
  vec3 sum=through(place,n,seen,toward),glow_=own(place,n);
  toward.w+=dot(glow_+fill,vec3(.3,.5,.2));
  // The brightest thing beyond each window throws a beam in through it, with the shape of the window.
  vec4 gates=smoothstep(vec4(0.),vec4(.10),seen);
  vec4 one=vec4(0.),two=vec4(0.);
  frontHue=sideHue=vec3(0.);
  ${[0, 1, 2, 3].map(i => `{
    vec3 l=normalize(texelFetch(beams,ivec2(${i},0),0).xyz*2.-1.),c=texelFetch(beams,ivec2(${i},1),0).rgb;
    c=c*c*(gate${i}(place,l,.07)*gates[${i}]*${f(LOOK)});
    // Signs are wide, so their light reaches a little way round a corner.
    float bright=dot(c,vec3(.3,.5,.2)),wrap_=max(0.,(dot(n,l)+.45)/1.45);
    // A sign right outside is as bright as it gets, however close.
    c/=1.+bright*9.;
    sum+=c*wrap_*wrap_*54.;
    toward+=vec4(l,1.)*bright*30.;
    ${i % 3 ? "two" : "one"}+=vec4(l,1.)*(bright*bright+1.e-9);
    ${i % 3 ? "sideHue" : "frontHue"}+=c;
  }`).join("\n  ")}
  // However many signs crowd round, nothing in here is as bright as they are.
  sum/=1.+dot(sum,vec3(.3,.5,.2))*.45;
  front=one.xyz/one.w;
  side=two.xyz/two.w;
  lean=vec4(toward.xyz/max(toward.w,1.e-5),sky_);
  bathed=vec4(sum+glow_+fill,LAYER[m]);
  // What a dull surface gives back along its shine.
  vec3 r=reflect(-v,n);
  gleam=vec4(${family === "bright" ? ".55*own(place,r)" : ".3*glow_"}+fill,leaves(place,r,grade.x*grade.x*.9+.02,seen));
}`;

/** What is dull, what is polished, and the paint outside have a program each. */
const trim = (family: Family) => `${SHARED}
in vec3 local;
in vec4 albedo;
in vec4 grade;
in vec4 bathed;
in vec4 lean;
in vec4 gleam;
in vec4 seen_;
in vec3 front;
in vec3 frontHue;
in vec3 side;
in vec3 sideHue;
${NORMAL_FRAGMENT}
${family === "paint" ? "" : shade}
uniform sampler2D past;
uniform mat4 seen;
uniform vec3 eye;
uniform mat3 car;
uniform bool had;
uniform sampler2D drops;
// Where the city a ray looks at is on the screen already, it is taken from there, as sharp as the surface is smooth.
vec3 mirrored(vec3 r,float rough){
  vec3 c=around(r,rough*5.6);
  if(!had)return c;
  vec4 q=seen*vec4(eye+car*r*45.,1.);
  vec2 on=q.xy/q.w*.5+.5;
  vec2 in_=smoothstep(vec2(0.),vec2(.10),on)*(1.-smoothstep(vec2(.90),vec2(1.),on));
  float shown=q.w>0.?in_.x*in_.y:0.;
  if(shown<=0.)return c;
  return mix(c,unfilm(textureLod(past,on,1.+rough*9.).rgb)*1.5,shown);
}
vec3 glint(vec3 l,vec3 c,vec3 n,vec3 v,float a2,vec3 f0){
  float nl=dot(n,l);
  if(nl<=0.)return vec3(0.);
  vec3 h=normalize(l+v);
  float nh=dot(n,h),d=nh*nh*(a2-1.)+1.,lh=max(.1,dot(l,h));
  return c*(nl*min(2.2,a2/(3.1416*d*d))*.25/(lh*lh*(.5+.5*a2)+.05))*(f0+(1.-f0)*fifth(1.-lh));
}
// A sign in a lacquered curve: a hard core with a soft bloom round it.
vec3 streak(vec3 l,vec3 c,vec3 n,vec3 v){
  float nh=max(0.,dot(n,normalize(l+v))),wide=pow(nh,26.);
  return c*(wide*.5+pow(nh,420.)*4.);
}
void main(){
  int m=int(albedo.w+.5);
  vec3 base=albedo.rgb*albedo.rgb;
  ${family === "dull" ? `if(m==${stuff.lamp}){
    result=vec4(film(base*1.5+.5*base*max(albedo.r,max(albedo.g,albedo.b))),still);
    return;
  }` : ""}
  vec3 n=surfaceNormal(place),v=normalize(head-place),smooth_=n;
  float rough=grade.x,shine=grade.y;
  // Lay the weave along whichever axis the surface faces.
  vec3 q=abs(sculpt),s_,t_;
  vec2 uv,dx,dy;
  vec3 px=dFdx(local),py=dFdy(local);
  if(q.x>q.y&&q.x>q.z){uv=local.zy;dx=px.zy;dy=py.zy;s_=vec3(0.,0.,1.);t_=vec3(0.,1.,0.);}
  else if(q.y>q.z){uv=local.xz;dx=px.xz;dy=py.xz;s_=vec3(1.,0.,0.);t_=vec3(0.,0.,1.);}
  else{uv=local.xy;dx=px.xy;dy=py.xy;s_=vec3(1.,0.,0.);t_=vec3(0.,1.,0.);}
  vec4 w=textureGrad(weave,vec3(uv*grade.z,floor(bathed.w+.5)),dx*grade.z,dy*grade.z);
  n=normalize(n-(s_*(w.r-.5)+t_*(w.g-.5))*2.*grade.w);
  vec3 tint=base;
  ${{
    dull: `// Wear and folds on a larger scale keep a highlight from lying evenly.
  rough+=(textureLod(weave,vec3(uv*1.7+.2,1.),1.).a-.715)*1.1;
  tint*=m==${stuff.cloth}?mix(.05,1.,w.a):.72+.56*w.a;`,
    bright: `bool metal=m==${stuff.satin};
  if(metal){
    rough+=(textureLod(weave,vec3(uv*1.7+.2,1.),1.).a-.715)*.5;
    tint*=.72+.56*w.a;
  }else if(m==${stuff.carbon})tint*=.5+1.1*w.a;`,
    paint: `// Rain stands on it in beads.
  vec4 wetted=vec4(0.);
  for(int i=0;i<2;i++){
    vec4 drop=texture(drops,local.xz/(i==0?.0115:.0062)/64.+float(i)*.37);
    vec2 d=(drop.rg*2.-1.)*1.25;
    float in_=1.-dot(d,d);
    if(drop.a>.45&&in_>0.&&smooth_.y>.2)wetted=vec4(d.x,0.,d.y,in_);
  }`,
  }[family]}
  rough=clamp(rough+(w.b-.5)*.35,.05,1.);
  float nv=clamp(dot(n,v),.02,1.);
  vec3 r=reflect(-v,n);
  vec3 f0=${family === "bright" ? "metal?tint*1.1:vec3(shine)" : "vec3(shine)"};
  ${family === "paint" ? `// Flakes under a wet coat: what is dark keeps its color, and the city lies along the top of it.
  float flop=clamp(dot(smooth_,v),0.,1.);
  vec3 c=tint*bathed.rgb*.10+tint*mirrored(r,.30)*(.17+1.1*flop*flop);
  vec3 flat_=reflect(-v,smooth_),image=mirrored(flat_,.05);
  // Haze reflects as evenly as chalk, so only what stands out from it is given in full.
  float edge=fifth(1.-flop);
  image=max(image-around(flat_,5.)*.75,image*mix(.30,1.,edge));
  c+=(.07+.93*edge)*image*3.4+streak(front,frontHue,smooth_,v)+streak(side,sideHue,smooth_,v);
  // A bead adds its own small picture to the coat under it, and never takes from it.
  if(wetted.w>0.){
    vec3 bead=normalize(smooth_+wetted.xyz*.8);
    c+=mirrored(reflect(-v,bead),.05)*.40+(streak(front,frontHue,bead,v)+streak(side,sideHue,bead,v))*.5;
  }` : `float a2=rough*rough+.05;
  a2*=a2;
  // Grain turns toward the light or away from it.
  float open=open_(place,normalize(smooth_+lean.xyz*.5));
  vec3 in_=bathed.rgb*clamp(1.+1.25*dot(n-smooth_,lean.xyz),.25,2.)*open;
  vec3 hard=(glint(front,frontHue,n,v,a2,f0)+glint(side,sideHue,n,v,a2,f0))*20.*open;
  // Grain breaks a strong light up into sparks, so it only gets so bright.
  hard/=1.+hard*${family === "bright" ? "0." : "4."};
  vec3 c=${family === "bright" ? "(metal?.12:1.)*" : ""}tint*in_+hard;
  ${family === "dull" ? `c+=sheen(f0,rough,nv)*(around(r,rough*5.6)*gleam.w*5.+gleam.rgb)*(.25+.75*open);
  // Hide is finished with a thin coat, which shows the brightest of the street as long soft streaks.
  if(m==${stuff.hide})c+=(.030+.36*fifth(1.-nv))*around(reflect(-v,normalize(mix(smooth_,n,.25))),1.7)*gleam.w*3.2*open;`
    : `// Metal mirrors the city as roughly as it is brushed, and the rest wears a coat of lacquer.
  float coat=metal?rough:.12;
  vec3 image=mirrored(r,coat)*leaves(place,r,coat*coat*.9+.015,seen_);
  c+=sheen(f0,rough,nv)*((metal?image*5.:vec3(0.))+gleam.rgb)*(.25+.75*open);
  if(!metal)c+=(.04+.9*fifth(1.-nv))*image*2.;`}
  // A cool rim keeps what is dark apart from what lies behind it.
  float rim=fifth(1.-nv);
  c+=(gleam.rgb*.34+.0030)*rim*(.3+.7*lean.w)${family === "bright" ? "*(metal?0.:1.)" : ""};
  ${family === "dull" ? `// Nap catches the light along its edge.
  if(m==${stuff.suede}||m==${stuff.cloth})c+=(tint*.9+.02)*in_*rim;` : ""}`}
  result=vec4(film(c),still);
}`;

const FACE_VERTEX = `#version 300 es
layout(location=0) in vec3 vertex;
layout(location=1) in vec3 at;
layout(location=2) in vec3 right;
layout(location=3) in vec3 up;
${project}
out vec3 place;
out vec2 uv;
out vec3 across;
out vec3 high;
out float face;
void main(){
  place=vertex;
  uv=at.xy;
  face=at.z;
  across=right;
  high=up;
  gl_Position=project(vertex);
}`;
const FACE = `${SHARED}
in vec2 uv;
in vec3 across;
in vec3 high;
in float face;
${faces}
void main(){
  int id=int(face+.5);
  vec3 n=normalize(cross(across,high)),v=normalize(head-place);
  // The way the eye's line slides over the face for each length it goes in.
  vec2 slide=-vec2(dot(v,across),dot(v,high))/max(.15,dot(v,n));
  vec4 c=face_(id,uv,slide);
  if(c.a<.01)discard;
  // A cover of glass, a little domed on the dials.
  vec3 cover=id==${FACES.screen}?n:normalize(n+(across*uv.x+high*uv.y)*.16);
  vec3 r=reflect(-v,cover);
  float f_=.035+.965*fifth(1.-clamp(dot(v,cover),0.,1.));
  // A window behind the driver lies across them as a faint arc.
  if(id<6){
    float lie=length(uv-vec2(.35,-1.1)-slide*.06),arc=smoothstep(1.50,1.58,lie)*smoothstep(1.98,1.90,lie)*(.35+.65*smoothstep(1.5,1.9,lie));
    c.rgb+=(around(vec3(.75,.1,-.65),2.5)*.42+.0085)*arc*smoothstep(1.,.93,length(uv))*smoothstep(-.9,.3,uv.x+uv.y*.4);
  }
  c.rgb+=f_*around(r,1.4)*leaves(place,r,.02,views(place+n*.05));
  result=vec4(film(c.rgb),.35);
}`;

/** Follows a ray out into the city over the map of how high it is built, and colors what it meets by the light that is there. */
const beyond = `
uniform sampler2D grain;
uniform sampler3D bakedLight;
uniform vec3 bakedOrigin;
uniform vec3 bakedSpan;
uniform float seconds;
uniform vec3 eye;
uniform mat3 car;
uniform sampler2D map;
const float action=0.;
${supply.replace(/uniform highp sampler2DArray finishes;/, "").replace(/float skylight\(\)\{[\s\S]*?\n\}\n/, "").replace(/uniform mat4 model;[\s\S]*?\n(?=\/\/ What the street lamps)/, "")}
${filming}
${lightAt("field")}
float tall(vec2 q){return textureLod(map,q/${(2 * EDGE).toFixed(1)}+.5,0.).r*255.-24.;}
// Towers past the edge of the map, as far lights in the haze.
vec3 skyline(vec3 d,bool fine){
  vec2 far=vec2(atan(d.x,d.z)*80.,d.y*150.);
  float rise=.05+.10*pick(floor(far.xx*.12));
  return (vec3(.012,.018,.021)+mix(vec3(.9,.55,.26),vec3(.4,.7,.8),step(.6,pick(floor(far)+3.)))*step(fine?.86:2.,pick(floor(far)))*.30)*step(d.y,rise);
}
vec3 beyond(vec3 o,vec3 d,bool fine){
  float t=.6,was=0.;
  vec3 p=o;
  bool hit=false;
  for(int i=0;i<34;i++){
    p=o+d*t;
    if(p.y<0.)break;
    float h=tall(p.xz);
    if(h>-10.&&p.y<h){hit=true;break;}
    was=t;
    t+=max(.9,t*.11);
  }
  if(hit&&fine)for(int i=0;i<5;i++){
    float mid=.5*(t+was);
    p=o+d*mid;
    float h=tall(p.xz);
    if(h>-10.&&p.y<h)t=mid;else was=mid;
  }
  p=o+d*t;
  vec3 c,near=field(vec3(p.x,max(p.y,.3),p.z)-d*1.4).rgb;
  if(hit){
    c=near*.16+vec3(.006,.009,.011);
    vec2 a=vec2(tall(p.xz+vec2(1.2,0.))-tall(p.xz-vec2(1.2,0.)),tall(p.xz+vec2(0.,1.2))-tall(p.xz-vec2(0.,1.2)));
    vec2 pane=vec2((abs(a.x)>abs(a.y)?p.z:p.x)/1.5,p.y/1.6);
    float lit=pick(floor(pane)+floor(p.xz/21.)*7.);
    vec3 tint=mix(vec3(.95,.55,.24),vec3(.36,.66,.78),step(.6,pick(floor(pane*.5)+9.)));
    vec2 in_=abs(fract(pane)-.5);
    float shape=fine?step(.78,lit)*(1.-smoothstep(.20,.36,in_.x))*(1.-smoothstep(.16,.32,in_.y)):.10;
    // Slabs and piers break the wall up where no one is home.
    if(fine)c*=.55+.45*smoothstep(.30,.42,max(in_.x,in_.y));
    c+=tint*shape*(.10+.30*fract(lit*37.));
  }else if(d.y<0.){
    float far=o.y/-d.y;
    vec2 q=(o+d*far).xz;
    t=far;
    c=vec3(.010,.013,.015)+near*.11+lamplight(q)*.045;
  }else{
    c=cloud(d)*.4;
    c+=skyline(d,fine);
  }
  return mix(c,mist*1.6+near*.22+vec3(.010,.008,.007),1.-exp(-t*.011));
}`;

const REAR = `${SHARED.replace(filming.replace(/[\s\S]*?(?=\/\/ Narkowicz)/, "").replace(/\/\/ Blocks of a wet city[\s\S]*/, ""), "")}
${NORMAL_FRAGMENT}
${beyond}
uniform sampler2D rear;
uniform mat3 behind;
uniform bool had;
void main(){
  power=1.;
  vec3 n=surfaceNormal(place),v=normalize(head-place),r=reflect(-v,n);
  // The car shows in them too: its own flank in those on the doors, the seats and the frame of the glass in the one inside.
  vec3 c;
  bool out_=abs(place.x)>.76;
  float flank=out_?(sign(place.x)*.915-place.x)/r.x:-1.;
  vec3 at=place+r*flank;
  // Paint below the glass, dark glass above it, and the roof falling away to the tail.
  float roof=1.10-.34*smoothstep(-.5,-1.9,at.z),body=out_&&flank>0.&&at.y<roof&&at.z>-2.2?1.:0.;
  if(body>0.){
    float down=smoothstep(.0,.30,.85-at.y);
    c=at.y<.85?around(normalize(vec3(sign(place.x),mix(.9,-.2,down),-.3)),1.5)*mix(1.1,.35,down)+.012:around(normalize(vec3(sign(place.x),.25,-.3)),.6)*.7+.004;
    c*=1.-.8*(1.-smoothstep(.003,.008,abs(at.z+.42)))*step(at.y,.85);
  }else{
    vec4 q=vec4(behind*(car*r),0.);
    vec2 on=q.xy/q.z*.5+.5,in_=smoothstep(vec2(0.),vec2(.03),on)*(1.-smoothstep(vec2(.97),vec2(1.),on));
    float shown=had&&q.z>0.?in_.x*in_.y:0.;
    c=shown<1.?beyond(eye,car*r,true)*.8:vec3(0.);
    if(shown>0.){
      vec3 back=unfilm(textureLod(rear,on,.2).rgb);
      c=mix(c,max(vec3(0.),back-.006)*2.6,shown);
    }
    if(!out_){
      // The back glass is smaller than the mirror, with the lining round it and the hoop across it.
      vec3 glass=place+r*((-.80-place.z)/r.z),hoop=place+r*((-.66-place.z)/r.z);
      vec2 e=abs(glass.xy-vec2(0.,1.11))-vec2(.36,.115);
      float pane=1.-smoothstep(.050,.060,length(max(e,0.))+min(0.,max(e.x,e.y))),head_=1.;
      float bar=(hoop.y-1.250+.25*pow(max(0.,abs(hoop.x)-.20),2.))/.0165;
      vec3 seats=vec3(0.);
      for(int i=0;i<2;i++){
        vec3 o=vec3(i==0?.36:-.36,.99,-.45)-place;
        o-=r*dot(o,r);
        float in_=length(o/vec3(.095,.115,.1));
        head_*=smoothstep(.98,1.03,in_);
        // Dark hide with a bolster of the other color down its sides, turned toward the light in front.
        seats+=(1.-smoothstep(.98,1.03,in_))*mix(vec3(.020,.019,.021),vec3(.060,.018,.009),smoothstep(.62,.72,abs(o.x)/.095))*(1.10-in_*in_)*(.3+7.*around(vec3(0.,.1,1.),4.));
      }
      // Round the glass, the lining and the pads catch what comes in at the front.
      vec3 room=vec3(.030,.030,.034)+around(vec3(0.,0.,1.),5.)*(.05+.10*smoothstep(-.05,.12,r.y)+.05*smoothstep(-.1,-.3,r.y));
      c=mix(room,c+.004,pane);
      if(abs(bar)<1.)c=mix(c,vec3(.030,.031,.034)*(.4+1.6*max(0.,bar))+around(vec3(0.,.4,.9),3.)*(.05+.5*pow(max(0.,1.-abs(bar-.45)*2.),2.)),1.-smoothstep(.85,1.,abs(bar)));
      c=c*head_+seats;
    }
  }
  result=vec4(film(c*vec3(.94,.98,1.04)),.5);
}`;

const GATHER = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D past;
uniform highp sampler2D sceneDepth;
uniform mat4 seen;
uniform bool had;
uniform sampler2D rear;
uniform mat3 behind;
uniform bool back;
${beyond}
out vec4 result;
void main(){
  power=1.;
  vec2 uv=gl_FragCoord.xy/vec2(${PROBE.map(f).join(",")});
  float a=(uv.x-.5)*6.2831853,y=uv.y*2.-1.,c=sqrt(1.-y*y);
  vec3 way=car*vec3(sin(a)*c,y,cos(a)*c);
  vec3 sum=beyond(eye,way,false);
  // Light in the air grows toward whatever gives it.
  float s=2.2,left=1.;
  for(int i=0;i<5;i++){
    vec3 p=eye+way*s;
    p.y=max(p.y,.1);
    sum+=field(p).rgb*left*.20;
    left*=.76;
    s*=1.7;
  }
  if(had){
    vec4 q=seen*vec4(eye+way*40.,1.);
    vec2 on=q.xy/q.w*.5+.5;
    vec2 in_=smoothstep(vec2(0.),vec2(.03),on)*(1.-smoothstep(vec2(.97),vec2(1.),on));
    float shown=q.w>0.?in_.x*in_.y*step(.5,textureLod(sceneDepth,on,0.).x):0.;
    if(shown>0.)sum=mix(sum,unfilm(textureLod(past,on,4.5).rgb)*2.,shown*.9);
  }
  if(back){
    vec3 q=behind*way;
    vec2 on=q.xy/q.z*.5+.5,in_=smoothstep(vec2(0.),vec2(.12),on)*(1.-smoothstep(vec2(.88),vec2(1.),on));
    float shown=q.z>0.?in_.x*in_.y:0.;
    if(shown>0.)sum=mix(sum,unfilm(textureLod(rear,on,4.).rgb)*1.4,shown*.85);
  }
  result=vec4(sqrt(min(sum/${f(LOOK)},vec3(1.))),1.);
}`;

/** Finds the brightest thing beyond each window: below, the way to it; above, its color. */
const SEEK = `#version 300 es
precision highp float;
${around}
${filming.replace(/\/\/ Blocks of a wet city[\s\S]*/, "")}
uniform sampler2D past;
uniform highp sampler2D sceneDepth;
uniform mat4 seen;
uniform vec3 eye;
uniform mat3 car;
uniform bool had;
out vec4 result;
void main(){
  int i=int(gl_FragCoord.x);
  const vec3 AT[4]=vec3[4](${openings.map(o => v3(o.at)).join(",")}),U[4]=vec3[4](${openings.map(o => v3(o.along.map(v => v * o.half[0]))).join(",")}),V[4]=vec3[4](${openings.map(o => v3(o.up.map(v => v * o.half[1]))).join(",")});
  vec3 way=vec3(0.),sum=vec3(0.),mean=vec3(0.);
  float all_=1.e-5;
  for(int y=0;y<6;y++)for(int x=0;x<12;x++){
    vec2 q=(vec2(x,y)+.5)/vec2(12.,6.)*2.-1.;
    vec3 d=normalize(AT[i]+U[i]*q.x+V[i]*q.y*1.3-(i==0?vec3(0.,.93,.58):vec3(0.,.86,-.06))),c=around(d,1.);
    if(had){
      // Signs on the screen are taken from it, in their own full color.
      vec4 s=seen*vec4(eye+car*d*40.,1.);
      vec2 on=s.xy/s.w*.5+.5;
      if(s.w>0.&&all(lessThan(abs(on-.5),vec2(.49)))&&textureLod(sceneDepth,on,0.).x>.5)c=unfilm(textureLod(past,on,4.3).rgb)*2.;
    }
    // Neon counts for more than lamps of no color.
    float most=max(c.r,max(c.g,c.b)),k=dot(c,vec3(.40,.34,.40))*(.45+1.3*(most-min(c.r,min(c.g,c.b)))/(most+.02));
    k*=k;k*=k;
    way+=d*k;sum+=c*k;all_+=k;mean+=c/72.;
  }
  vec3 c=max(vec3(0.),sum/all_-mean*.3);
  c=max(vec3(0.),mix(vec3(dot(c,vec3(.34,.46,.20))),c,1.75));
  result=gl_FragCoord.y<1.?vec4(normalize(way+vec3(0.,1.e-5,0.))*.5+.5,1.):vec4(sqrt(min(c/${f(LOOK)},vec3(1.))),1.);
}`;

/** Rain on the glass. Every drop is a small lens over the picture behind it, and all between them is left alone. */
const GLAZE_VERTEX = `#version 300 es
layout(location=0) in vec3 vertex;
layout(location=1) in vec3 at;
layout(location=2) in vec3 right;
layout(location=3) in vec3 up;
${project}
out vec2 q;
out vec4 ways;
out float pane;
void main(){
  q=at.xy;
  pane=at.z;
  ways=vec4((right*sight).xy,(up*sight).xy);
  gl_Position=project(vertex);
}`;
const SWEEP = 1.5, CYCLE = 3.4, SWING = 1.78;
const GLAZE = `#version 300 es
precision highp float;
uniform sampler2D past;
uniform vec2 size;
uniform vec2 flow;
uniform float running;
uniform float grown;
in vec2 q;
in vec4 ways;
in float pane;
out vec4 result;
float pick(vec2 cell){
  vec3 q=fract(floor(cell).xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
// Slope across a drop and how near its rim, or nothing.
float lens=.045;
uniform sampler2D drops;
vec3 beads(vec2 p,float cell,float fewer,float seed,float age){
  vec4 here=textureLod(drops,p/(cell*${f(64)})+seed*.137,0.);
  if(here.a<fewer)return vec3(0.);
  float own=here.a,grown_=smoothstep(own*1.6,own*1.6+.5,age);
  if(grown_<.1)return vec3(0.);
  vec2 d=(here.rg*2.-1.)*${f(1.25)}/grown_;
  // Surface tension never leaves them quite round.
  d+=.16*sin(d.yx*2.4+own*40.);
  float l=dot(d,d);
  return l<1.?vec3(d,l):vec3(0.);
}
vec3 runs(vec2 p,float way,float age){
  float lane=floor(p.x/.021),own=pick(vec2(lane,pane*9.)),long_=.16+.14*own;
  float y=p.y-way*(.55+.9*own)+own*7.,k=floor(y/long_),f_=fract(y/long_);
  if(age<.35||pick(vec2(lane+.5,k))<.58)return vec3(0.);
  float x=p.x-(lane+.5)*.021-.0042*sin(p.y*31.+own*50.)-.0022*sin(p.y*83.+own*20.);
  // The head, drawn out behind, and the beads it leaves.
  vec2 d=vec2(x,(f_-.8)*long_)/vec2(.0036,.0052);
  if(d.y<0.)d.y*=.45;
  float l=dot(d,d);
  if(l<1.)return vec3(d,l);
  float n=floor(f_*long_/.0072);
  vec2 e=vec2(x-.0012*(pick(vec2(n,lane))-.5),(fract(f_*long_/.0072)-.5)*.0072)/(.0019*f_*pick(vec2(lane,n+k)));
  l=dot(e,e);
  return f_<.74&&l<1.?vec3(e,l):vec3(0.);
}
void main(){
  float age=9.;
  vec2 p=q;
  if(pane<.5){
    // Two blades sweep together. Each place on the glass fills again from when one last went by.
    float c=mod(running,${f(CYCLE)}),phase=c<${f(SWEEP)}?.5-.5*cos(6.2831853*c/${f(SWEEP)}):0.;
    for(int i=0;i<2;i++){
      vec2 from=q-vec2(i==0?-.60:-.02,-.012);
      float reach=length(from),a=3.14159-atan(from.y,-from.x);
      if(a<0.)a+=6.2831853;
      a-=.05;
      float long_=i==0?.56:.54;
      if(reach<long_+.01&&a>-.03){
        float off=(a-phase*${f(SWING)})*reach,along=min(1.,reach/.40),arm=abs(off+.007*(1.-along))-mix(.0062,.0026,along),blade=abs(off)-.0028*smoothstep(.10,.13,reach);
        float in_=reach>.10?min(blade,reach<.40?arm:1.):arm,fine=max(fwidth(q.x),fwidth(q.y));
        if(in_<fine&&reach<long_){
          result=vec4(vec3(.022,.024,.028)*(1.+3.5*smoothstep(.0014,0.,abs(off-.0010))*step(reach,.40)),1.-smoothstep(-fine,fine,in_));
          return;
        }
        if(reach>.10&&reach<long_&&a<${f(SWING)}&&grown<.5){
          float first=acos(1.-2.*clamp(a/${f(SWING)},0.,1.))*${f(SWEEP / (Math.PI * 2))},last=${f(SWEEP)}-first;
          age=min(age,c>last?c-last:c>first?c-first:c+${f(CYCLE)}-last);
        }
      }
    }
  }else p=vec2(q.x*.5+q.y*.866,q.y*.5-q.x*.866*(pane<1.5?1.:-1.)).yx*vec2(1.,-1.);
  vec3 drop=runs(p,pane<.5?flow.x:flow.y,age);
  if(drop.z==0.)drop=beads(q,.0090,.87,pane*13.,age);
  if(drop.z!=0.)lens=.30;
  if(drop.z==0.)drop=beads(q+.0031,.0052,.72,pane*13.+5.,age*1.4);
  if(drop.z==0.)drop=beads(q+.0017,.0026,.58,pane*13.+9.,age*2.);
  if(drop.z==0.)discard;
  // It turns the picture behind it upside down, and darkens where its edge turns away.
  vec2 bend=(ways.xy*drop.x+ways.zw*drop.y)*(.35+.65*drop.z);
  vec2 uv=gl_FragCoord.xy/size;
  vec3 c=textureLod(past,clamp(uv-bend*vec2(size.y/size.x,1.)*lens,.02,.98),lens>.1?.8:3.5).rgb;
  // Over something dark it keeps to what is right behind it.
  vec3 near_=textureLod(past,uv,2.).rgb;
  c=mix(c,near_,.25);
  c=min(min(c*1.15,.9),near_*2.6+.05);
  float lit=dot(c,vec3(.3,.5,.2));
  c=mix(vec3(lit),c,1.25)*mix(1.50,.80,smoothstep(-.75,.75,drop.y))+(.04+.45*lit)*smoothstep(.30,0.,length(drop.xy-vec2(-.25,.45)));
  // The smallest are barely there, so nothing dark turns to snow behind them.
  float edge=1.-smoothstep(.38,1.,drop.z);
  result=vec4(c,(lens>.1?.90:.20)*edge);
}`;

/** One drop to a cell, 64 cells to a side: RG the way out from its middle, A which drop it is. What is smooth within a cell stays exact between pixels. */
const DROPS = `#version 300 es
precision highp float;
out vec4 result;
float pick(vec2 cell){
  vec3 q=fract(cell.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
void main(){
  vec2 g=gl_FragCoord.xy/8.,id=floor(g);
  float big=pick(id+41.),r=.13+.28*big*big;
  vec2 d=(fract(g)-.5-(.43-r)*(vec2(pick(id+7.),pick(id+19.))*2.-1.))/r;
  result=vec4(clamp(d*${f(0.5 / 1.25)}+.5,0.,1.),big,pick(id));
}`;

/** Grain, nap, twill, houndstooth and brushing: RG the slope, B the roughness, A the tone. Every one wraps at its edge. */
const SIZE = 512, KINDS = 5;
const WEAVE = `#version 300 es
precision highp float;
uniform int layer;
out vec4 result;
float hash(vec2 p,float n){p=mod(p,n);vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float value(vec2 p,float n){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i,n),hash(i+vec2(1.,0.),n),f.x),mix(hash(i+vec2(0.,1.),n),hash(i+1.,n),f.x),f.y);}
// Distance to the nearest crease between pebbles of uneven size.
vec2 pebbles(vec2 p,float n){
  vec2 i=floor(p),f=fract(p);float a=9.,b=9.,own=0.;
  for(int y=-1;y<2;y++)for(int x=-1;x<2;x++){
    vec2 o=vec2(x,y),at=o+.5+.42*(vec2(hash(i+o,n),hash(i+o+17.,n))*2.-1.)-f;
    float d=length(at);
    if(d<a){b=a;a=d;own=hash(i+o+5.,n);}else if(d<b)b=d;
  }
  return vec2(b-a,own);
}
vec2 height(vec2 u){
  if(layer==0){
    vec2 bent=u+.006*vec2(value(u*24.,24.),value(u*24.+9.,24.));
    vec2 a=pebbles(bent*72.,72.),b=pebbles(bent*144.+3.,144.);
    float h=.75*smoothstep(.0,.30,a.x)+.25*smoothstep(0.,.3,b.x)+.12*a.y;
    return vec2(h,.35+.55*smoothstep(0.,.22,a.x)+.1*value(u*6.,6.));
  }
  if(layer==1){
    float h=.5*value(u*vec2(120.,150.),0.+30.)+.3*value(u*240.,240.)+.35*value(u*60.,60.);
    return vec2(h*.6,.35+.45*value(u*8.,8.)*.6+.4*h);
  }
  if(layer==2){
    // Two-by-two twill, each tow a shallow barrel with its own threads.
    vec2 p=u*16.,c=floor(p),q=fract(p);
    bool warp=mod(c.x+c.y,4.)<2.;
    float t=warp?q.x:q.y,l=warp?u.x:u.y;
    return vec2(.35*sin(3.14159*t),(warp?.75:.30)+.12*value(vec2(l*256.,2.),256.));
  }
  if(layer==3){
    // Houndstooth: two-up twill of four dark threads and four light ones each way.
    vec2 p=u*32.,c=floor(p),q=fract(p);
    bool warp=mod(c.x+c.y,4.)<2.;
    float band=warp?mod(c.x,8.):mod(c.y,8.);
    float t=warp?q.x:q.y;
    return vec2(.9*sin(3.14159*t)*(.8+.2*sin(3.14159*(warp?q.y:q.x))),step(4.,band)*(.85+.15*hash(c,32.))+.02);
  }
  float line=value(vec2(u.x*6.,u.y*256.),256.)*.6+value(vec2(u.x*14.,u.y*170.),170.)*.4;
  return vec2(line*.5,.35+.4*line);
}
void main(){
  vec2 u=gl_FragCoord.xy/${f(SIZE)},e=vec2(1./${f(SIZE)},0.);
  vec2 h=height(u);
  vec2 d=vec2(height(u+e).x-height(u-e).x,height(u+e.yx).x-height(u-e.yx).x);
  result=vec4(.5+d*.5,layer==0?.62-.28*h.x:layer==4?.3+.5*h.y:.5,h.y);
}`;

const families = ["dull", "bright", "paint"] as const;
type Family = (typeof families)[number];
const familyOf = (material: number): Family | "mirror" => (material === stuff.mirror ? "mirror" : material === stuff.paint ? "paint" : material === stuff.satin || material === stuff.gloss || material === stuff.carbon ? "bright" : "dull");

type Triangle = [number[], number[], number[]];
/** Halves a triangle across its longest edge until none is longer than `most`. Neighbors share their edges, so they halve alike. */
function split(corners: Triangle, most: number, into: (corners: Triangle) => void) {
  const edges = [0, 1, 2].map(i => Math.hypot(...[0, 1, 2].map(axis => corners[(i + 1) % 3]![axis]! - corners[i]![axis]!))), long = Math.max(...edges);
  if (long <= most) return into(corners);
  const i = edges.indexOf(long), a = corners[i]!, b = corners[(i + 1) % 3]!, c = corners[(i + 2) % 3]!;
  const m = a.map((v, j) => (j < 6 ? (v + b[j]!) / 2 : v)), from = unpackNormal(a[7]!), to = unpackNormal(b[7]!);
  m[7] = packNormal(from[0] + to[0], from[1] + to[1], from[2] + to[2]);
  split([a, m, c], most, into);
  split([m, b, c], most, into);
}

/** Where the cabin is cut across from front to back, in metres. */
const ZONES = [-0.7, -0.28, 0.2, 0.62, 1.05, Infinity];
type Bin = { kind: Family | "mirror"; moves: "wheel" | "charm" | undefined; size: number; data: Float32Array };
/** Ready to be drawn by parts: each one's range of the buffer, and the box it fits in. */
type Part = { first: number; size: number; low: readonly number[]; high: readonly number[]; kind: Family | "mirror"; moves: "wheel" | "charm" | undefined };

export function open(gl: WebGL2RenderingContext): Cabin {
  type Programs = Record<Family | "rear" | "face" | "gather" | "seek" | "weave" | "drops" | "glaze", WebGLProgram>;
  let programs: Programs | null | undefined;
  const stop = whenLinked(gl, {
    dull: [trimVertex("dull"), trim("dull")], bright: [trimVertex("bright"), trim("bright")], paint: [trimVertex("paint"), trim("paint")], rear: [VERTEX, REAR], face: [FACE_VERTEX, FACE], gather: [FULLSCREEN_VERTEX, GATHER], seek: [FULLSCREEN_VERTEX, SEEK], weave: [FULLSCREEN_VERTEX, WEAVE], drops: [FULLSCREEN_VERTEX, DROPS], glaze: [GLAZE_VERTEX, GLAZE],
  }, linked => {
    programs = linked;
  });

  const list: Part[] = [];
  let packed: { bytes: Uint8ClampedArray; indices: Uint32Array }[] = [], timer = 0;
  /** Builds the cabin, sorted by program and by where it stands, so that a view draws only what it faces. Stops often, for the page to draw between. */
  function* build() {
    const bins = new Map<string, Bin>();
    for (const [moves, part] of [["wheel", steering] as const, ["charm", hanging] as const, ...parts.map(part => [undefined, part] as const)]) {
      const mesh = new Mesh(20000);
      part(mesh);
      yield;
      yield* sort(mesh.vertices(), moves, bins);
    }
    let first = 0, used = 0;
    for (const { kind, moves, size, data } of bins.values()) {
      const low = [9, 9, 9], high = [-9, -9, -9];
      for (let i = 0; i < size; i += 8)
        for (let axis = 0; axis < 3; axis++) {
          low[axis] = Math.min(low[axis]!, data[i + axis]!);
          high[axis] = Math.max(high[axis]!, data[i + axis]!);
        }
      if (moves) {
        // However it turns, it stays within reach of its own middle.
        const reach = Math.hypot(...low.map((v, axis) => Math.max(high[axis]!, -v))), { at } = { wheel, charm }[moves];
        for (let axis = 0; axis < 3; axis++) [low[axis], high[axis]] = [at[axis]! - reach, at[axis]! + reach];
      }
      yield;
      for (let from = 0; from < size; from += 24 * 2048) {
        const { bytes, indices } = packGeometry(data.subarray(from, Math.min(size, from + 24 * 2048)));
        packed.push({ bytes, indices: Uint32Array.from(indices, i => i + used) });
        used += bytes.length / STATIC_BYTES;
        yield;
      }
      list.push({ first, size: size / 8, low, high, kind, moves });
      first += size / 8;
    }
  }
  function* sort(added: Float32Array, moves: Bin["moves"], bins: Map<string, Bin>) {
    for (let i = 0; i < added.length; i += 24) {
      yield;
      const corners = [0, 8, 16].map(at => Array.from(added.subarray(i + at, i + at + 8))) as Triangle, kind = familyOf(Math.floor(added[i + 6]! / 4 + 0.5));
      // Light is worked out at corners, so each of them needs to know which way it faces.
      if (corners.some(c => !c[7])) {
        const [a, b, c] = corners, u = [0, 1, 2].map(axis => b[axis]! - a[axis]!), v = [0, 1, 2].map(axis => c[axis]! - a[axis]!), face = cross(u, v);
        for (const corner of corners) corner[7] ||= packNormal(face[0]!, face[1]!, face[2]!);
      }
      const lit = kind === "dull" || kind === "bright";
      split(corners, lit ? 0.06 : 9, piece => {
        const middle = (axis: number) => (piece[0][axis]! + piece[1][axis]! + piece[2][axis]!) / 3;
        const key = `${kind} ${moves ?? `${middle(0) > 0} ${ZONES.findIndex(z => middle(2) < z)}`}`, bin = bins.get(key) ?? { kind, moves, size: 0, data: new Float32Array(24 * 512) };
        bins.set(key, bin);
        if (bin.size === bin.data.length) {
          const larger = new Float32Array(bin.size * 2);
          larger.set(bin.data);
          bin.data = larger;
        }
        for (const corner of piece) {
          bin.data.set(corner, bin.size);
          bin.size += 8;
        }
        if (lit && !moves) fillCubes(piece);
      });
    }
  }
  const cubes = new Uint8Array(ROOM[0] * ROOM[1] * ROOM[2]);
  function fillCubes(corners: Triangle) {
    const [p, a, b] = corners.map(corner => CORNER.map((low, axis) => (corner[axis]! - low) / CUBE)) as [number[], number[], number[]];
    const u = a.map((v, axis) => v - p[axis]!), v = b.map((v, axis) => v - p[axis]!), n = Math.ceil(Math.max(Math.hypot(...u), Math.hypot(...v), Math.hypot(...u.map((w, axis) => w - v[axis]!))) / 0.7) || 1;
    for (let i = 0; i <= n; i++)
      for (let j = 0; i + j <= n; j++) {
        const x = Math.floor(p[0]! + (u[0]! * i + v[0]! * j) / n), y = Math.floor(p[1]! + (u[1]! * i + v[1]! * j) / n), z = Math.floor(p[2]! + (u[2]! * i + v[2]! * j) / n);
        if (x >= 0 && y >= 0 && z >= 0 && x < ROOM[0] && y < ROOM[1] && z < ROOM[2]) cubes[(z * ROOM[1] + y) * ROOM[0] + x] = 255;
      }
  }
  const steps = build();
  let built = false;
  (function next() {
    const until = performance.now() + SLICE_MS;
    while (!built && performance.now() < until) built = !!steps.next().done;
    if (!built) timer = window.setTimeout(next, SLICE_MS);
  })();

  let made: ReturnType<typeof make> | undefined;
  function make(all: Programs) {
    const vao = gl.createVertexArray(), buffer = gl.createBuffer(), elements = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, packed.reduce((sum, { bytes }) => sum + bytes.length, 0), gl.STATIC_DRAW);
    for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 24, 12);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 24, 16);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 24, 20);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, packed.reduce((sum, { indices }) => sum + indices.byteLength, 0), gl.STATIC_DRAW);
    let corner = 0, element = 0;
    for (const { bytes, indices } of packed) {
      gl.bufferSubData(gl.ARRAY_BUFFER, corner, bytes);
      gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, element, indices);
      corner += bytes.length;
      element += indices.byteLength;
    }
    packed = [];

    /** Flat things: where each corner is, where it is on its own face and which face that is, and the way the face runs. */
    const flat = (corners: readonly number[]) => {
      const vao = gl.createVertexArray(), buffer = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW);
      for (let i = 0; i < 4; i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 48, i * 12);
      }
      return { vao, buffer, size: corners.length / 12 };
    };
    const live = flat(FACES.list.flatMap(({ id, panel: { at, right, up, half } }) =>
      ([[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const).flatMap(([x, y]) => [...[0, 1, 2].map(i => at[i]! + right[i]! * x * half[0] + up[i]! * y * half[1]), x, y, id, ...right, ...up])));
    const glazing = flat(panes.flatMap((rows, id) => rows.slice(1).flatMap((row, j) => row.slice(1).flatMap((_, i) => {
      const a = rows[j]![i]!, b = rows[j]![i + 1]!, c = row[i + 1]!, d = row[i]!;
      return [a, b, c, a, c, d].flatMap(({ p, at, right, up }) => [...p, ...at, id, ...right, ...up]);
    }))));
    gl.bindVertexArray(null);

    gl.activeTexture(gl.TEXTURE0);
    const texture = (target: number, wrap: number, min: number) => {
      const map = gl.createTexture();
      gl.bindTexture(target, map);
      gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(target, gl.TEXTURE_WRAP_T, wrap);
      gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, min);
      return map;
    };
    const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
    const print = texture(gl.TEXTURE_2D, gl.CLAMP_TO_EDGE, gl.LINEAR_MIPMAP_LINEAR), drawn = art();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, drawn);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (sharp) gl.texParameteri(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    const map = texture(gl.TEXTURE_2D, gl.CLAMP_TO_EDGE, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, PLAN, PLAN, 0, gl.RED, gl.UNSIGNED_BYTE, plan());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);

    const clear = gl.createTexture(), [nx, ny, nz] = cabinLight.size;
    gl.bindTexture(gl.TEXTURE_3D, clear);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, nx, ny, nz, 0, gl.RGBA, gl.UNSIGNED_BYTE, unpackLight(cabinLight));
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, wrap, gl.CLAMP_TO_EDGE);

    const crowd = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, crowd);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, ...ROOM, 0, gl.RED, gl.UNSIGNED_BYTE, cubes);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.generateMipmap(gl.TEXTURE_3D);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_NEAREST);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, wrap, gl.CLAMP_TO_EDGE);

    const probe = texture(gl.TEXTURE_2D, gl.CLAMP_TO_EDGE, gl.LINEAR_MIPMAP_LINEAR), target = gl.createFramebuffer();
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texStorage2D(gl.TEXTURE_2D, 7, gl.RGBA8, ...PROBE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, probe, 0);

    const beams = texture(gl.TEXTURE_2D, gl.CLAMP_TO_EDGE, gl.NEAREST), seeking = gl.createFramebuffer();
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB10_A2, 4, 2);
    gl.bindFramebuffer(gl.FRAMEBUFFER, seeking);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, beams, 0);

    const weave = texture(gl.TEXTURE_2D_ARRAY, gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR), loom = gl.createFramebuffer();
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(SIZE) + 1, gl.RGBA8, SIZE, SIZE, KINDS);
    if (sharp) gl.texParameteri(gl.TEXTURE_2D_ARRAY, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, loom);
    gl.viewport(0, 0, SIZE, SIZE);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(all.weave);
    for (let layer = 0; layer < KINDS; layer++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, weave, 0, layer);
      gl.uniform1i(gl.getUniformLocation(all.weave, "layer"), layer);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    const drops = texture(gl.TEXTURE_2D, gl.REPEAT, gl.LINEAR);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, SIZE, SIZE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, drops, 0);
    gl.useProgram(all.drops);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.deleteFramebuffer(loom);
    gl.enable(gl.DEPTH_TEST);

    const city = ["grain", "bakedLight", "bakedOrigin", "bakedSpan", "streetLight", "streetOrigin", "streetSpan", "seconds", "eye", "car", "map"] as const;
    const common = ["sight", "head", "frame", "probe", "running", "still", "clear", "beams"] as const;
    return {
      vao, live, glazing, print, map, probe, target, beams, seeking, weave, drops, clear, crowd, buffers: [buffer, elements, live.buffer, glazing.buffer], lit: false,
      ...(Object.fromEntries(families.map(family => [family, { program: all[family], at: uniformsOf(gl, all[family], [...common, "turned", "hub", "weave", "past", "seen", "eye", "car", "had", "drops", "cubes"] as const) }])) as Record<Family, { program: WebGLProgram; at: Record<(typeof common)[number] | "turned" | "hub" | "weave" | "past" | "seen" | "eye" | "car" | "had" | "drops" | "cubes", WebGLUniformLocation | null> }>),
      rear: { program: all.rear, at: uniformsOf(gl, all.rear, [...common, ...city, "turned", "hub", "weave", "rear", "behind", "had"] as const) },
      face: { program: all.face, at: uniformsOf(gl, all.face, [...common, "print", "map", "needles", "readout", "digits", "whereabouts", "attitude"] as const) },
      gather: { program: all.gather, at: uniformsOf(gl, all.gather, [...city, "past", "sceneDepth", "seen", "had", "rear", "behind", "back"] as const) },
      seek: { program: all.seek, at: uniformsOf(gl, all.seek, ["probe", "past", "sceneDepth", "seen", "eye", "car", "had"] as const) },
      glaze: { program: all.glaze, at: uniformsOf(gl, all.glaze, ["sight", "head", "frame", "past", "drops", "size", "flow", "running", "grown"] as const) },
    };
  }
  const bind = (unit: number, map: WebGLTexture, target: number = gl.TEXTURE_2D) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, map);
  };
  const car = new Float32Array(9), turned = new Float32Array(9), swung = new Float32Array(9), still = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), seen = new Float32Array(16);

  type Outside = "grain" | "bakedLight" | "bakedOrigin" | "bakedSpan" | "streetLight" | "streetOrigin" | "streetSpan" | "seconds" | "eye" | "car" | "map";
  /** Tells a program where the car is in the city, and where the city's light and its map are kept. */
  function outside(at: Record<Outside, WebGLUniformLocation | null>, eye: Float32Array, { seconds, light, street }: Outlook) {
    gl.uniform1i(at.grain, 2);
    gl.uniform1i(at.bakedLight, 6);
    gl.uniform1i(at.streetLight, 8);
    gl.uniform1i(at.map, 13);
    for (const [volume, origin, span] of [[light, at.bakedOrigin, at.bakedSpan], [street, at.streetOrigin, at.streetSpan]] as const) {
      if (!volume) continue;
      gl.uniform3fv(origin, volume.origin as number[]);
      gl.uniform3fv(span, volume.size.map(n => n * volume.cell));
    }
    gl.uniform1f(at.seconds, seconds);
    gl.uniform3fv(at.eye, eye);
    gl.uniformMatrix3fv(at.car, false, car);
  }
  /** How far the wind and its own weight have carried the rain over the screen and over the doors. */
  const flow = [0, 0];
  let ran = 0;

  /** Draws the cabin, or only what one of its programs draws of it. */
  function paint(driver: Seated, view: Outlook, only?: Family | "rear" | "face") {
    if (!made) return;
    const { frame } = view;
    const { head, sight, instruments, running } = driver;
    const set = ({ program, at }: { program: WebGLProgram; at: Record<"sight" | "head" | "frame" | "probe" | "running" | "still" | "clear" | "beams", WebGLUniformLocation | null> }) => {
      gl.useProgram(program);
      gl.uniformMatrix3fv(at.sight, false, sight);
      gl.uniform3fv(at.head, head);
      gl.uniform4f(at.frame, ...frame);
      gl.uniform1i(at.probe, 10);
      gl.uniform1i(at.clear, 14);
      gl.uniform1i(at.beams, 16);
      gl.uniform1f(at.running, running);
      gl.uniform1f(at.still, 1);
    };
    gl.depthRange(0, 0.5);
    const a = -instruments.steer * 2.1, c = Math.cos(a), s = Math.sin(a), ct = Math.cos(wheel.tilt), st = Math.sin(wheel.tilt);
    // Left, up in the wheel's plane, and away from the driver down the column.
    turned.set([c, s * ct, s * st, -s, c * ct, c * st, 0, -st, ct]);
    const [out = 0, fore = 0] = instruments.swing, co = Math.cos(out), so = Math.sin(out), cf = Math.cos(fore), sf = Math.sin(fore);
    swung.set([co, so * cf, so * sf, -so, co * cf, co * sf, 0, -sf, cf]);
    const sees = ({ low, high }: Part) => {
      // Out of view if all eight corners are past the same edge of it.
      const past = [0, 0, 0, 0, 0];
      for (let corner = 0; corner < 8; corner++) {
        const d = low.map((v, i) => ((corner >> i) & 1 ? high[i]! : v) - head[i]!), along = (i: number) => d[0]! * sight[i]! + d[1]! * sight[i + 1]! + d[2]! * sight[i + 2]!;
        const z = along(6), x = (along(0) - frame[2] * z) * frame[0], y = (along(3) - frame[3] * z) * frame[1];
        for (const [i, out] of [x > z, x < -z, y > z, y < -z, z < NEAR].entries()) past[i]! += Number(out);
      }
      return past.every(n => n < 8);
    };
    bind(11, made.weave, gl.TEXTURE_2D_ARRAY);
    bind(14, made.clear, gl.TEXTURE_3D);
    bind(17, made.drops);
    bind(18, made.crowd, gl.TEXTURE_3D);
    if (!only || only === "face") {
      // The faces first: what they lie on is never seen, so it is never shaded.
      const { at: own } = made.face, { kmh, metres, rpm, boost, gear, throttle, heading, bank, pitch } = instruments;
      set(made.face);
      bind(12, made.print);
      gl.uniform1i(own.print, 12);
      gl.uniform1i(own.map, 13);
      // How far round its scale each needle stands.
      gl.uniform1fv(own.needles, [0.42 + 0.12 * throttle + 0.05 * boost, metres / 700, rpm / 10000, kmh / 500, 0.30 + 0.25 * throttle + 0.42 * boost]);
      const digit = (v: number, n: number) => Math.floor(v / 10 ** n) % 10, fast = Math.round(kmh), blank = GLYPHS.indexOf(" ");
      gl.uniform1iv(own.digits, [fast > 99 ? digit(fast, 2) : blank, fast > 9 ? digit(fast, 1) : blank, digit(fast, 0), gear < 0 ? GLYPHS.indexOf("R") : kmh < 1 ? GLYPHS.indexOf("N") : gear]);
      const high = Math.round(metres), way = Math.round(heading) % 360;
      gl.uniform1iv(own.readout, [high > 99 ? digit(high, 2) : blank, high > 9 ? digit(high, 1) : blank, digit(high, 0), digit(way, 2), digit(way, 1), digit(way, 0)]);
      gl.uniform4f(own.whereabouts, driver.eye[0]!, driver.eye[1]!, driver.eye[2]!, Math.atan2(driver.frame[6]!, driver.frame[8]!));
      gl.uniform4f(own.attitude, bank, pitch, throttle, boost);
      gl.bindVertexArray(made.live.vao);
      gl.drawArrays(gl.TRIANGLES, 0, made.live.size);
    }
    for (const which of [...families, "rear"] as const) {
      if (only && which !== only) continue;
      const kit = made[which];
      set(kit);
      gl.uniform1i(kit.at.weave, 11);
      if (which === "rear") {
        const { at } = made.rear, { behind } = view;
        outside(at, driver.eye, view);
        gl.uniform1i(at.had, Number(!!behind));
        gl.uniform1i(at.rear, 15);
        if (behind) gl.uniformMatrix3fv(at.behind, false, behind.seen);
      }
      else {
        const { at } = made[which];
        gl.uniform1i(at.past, 9);
        gl.uniform1i(at.drops, 17);
        gl.uniform1i(at.cubes, 18);
        gl.uniform1i(at.had, Number(!!(view.past && view.seen)));
        gl.uniformMatrix4fv(at.seen, false, seen);
        gl.uniform3fv(at.eye, driver.eye);
        gl.uniformMatrix3fv(at.car, false, car);
      }
      gl.bindVertexArray(made.vao);
      for (const part of list) {
        if (part.kind !== (which === "rear" ? "mirror" : which) || !sees(part)) continue;
        const { moves } = part, moving = moves && (moves === "wheel" ? instruments.steer : instruments.swing[0] || instruments.swing[1]);
        gl.uniformMatrix3fv(kit.at.turned, false, moves ? { wheel: turned, charm: swung }[moves] : still);
        gl.uniform3fv(kit.at.hub, moves ? { wheel, charm }[moves].at : [0, 0, 0]);
        if (moving) gl.uniform1f(kit.at.still, 0.35);
        gl.drawElements(gl.TRIANGLES, part.size, gl.UNSIGNED_INT, part.first * 4);
        if (moving) gl.uniform1f(kit.at.still, 1);
      }
    }
    gl.depthRange(0, 1);
    gl.activeTexture(gl.TEXTURE0);
  }
  /** Someone who looks straight ahead through a lens that shows nothing. */
  const nobody: Seated = {
    head: new Float32Array(seat), sight: new Float32Array([-1, 0, 0, 0, 1, 0, 0, 0, 1]), frame: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), eye: new Float32Array([0, 30, 0]), running: 0,
    instruments: { kmh: 0, metres: 0, heading: 0, bank: 0, pitch: 0, steer: 0, boost: 0, rpm: 0, gear: 1, throttle: 0, brake: 0, swing: [0, 0] },
  };
  const unseen = (view: Outlook): Outlook => ({ ...view, frame: [0, 0, 0, 0] });
  let warmed = 0, rested = 0;

  const cabin: Cabin = {
    ready() {
      return programs === null ? false : warmed === warmth.length || undefined;
    },
    gather({ frame, eye }, view) {
      if (!made) return;
      const { past, seen: matrix } = view, { program, at } = made.gather;
      for (let i = 0; i < 9; i++) car[i] = i < 3 ? -frame[i]! : frame[i]!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, made.target);
      gl.viewport(0, 0, ...PROBE);
      gl.disable(gl.DEPTH_TEST);
      bind(13, made.map);
      gl.useProgram(program);
      outside(at, eye, view);
      gl.uniform1i(at.sceneDepth, 5);
      gl.uniform1i(at.past, 9);
      gl.uniform1i(at.had, Number(!!(past && matrix)));
      gl.uniform1i(at.back, Number(!!view.behind));
      gl.uniform1i(at.rear, 15);
      if (view.behind) {
        bind(15, view.behind.map);
        gl.uniformMatrix3fv(at.behind, false, view.behind.seen);
      }
      if (past && matrix) {
        bind(9, past);
        for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) seen[c * 4 + r] = matrix[r * 4 + c]!;
        gl.uniformMatrix4fv(at.seen, false, seen);
      }
      // Each picture of the light is laid over the last, so a lamp going by swells and fades.
      if (made.lit && past) {
        gl.enable(gl.BLEND);
        gl.blendColor(0, 0, 0, 0.3);
        gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
      }
      made.lit = true;
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      bind(10, made.probe);
      gl.generateMipmap(gl.TEXTURE_2D);
      // What lights the cabin glides from one sign to the next.
      gl.blendColor(0, 0, 0, 0.16);
      gl.bindFramebuffer(gl.FRAMEBUFFER, made.seeking);
      gl.viewport(0, 0, 4, 2);
      gl.useProgram(made.seek.program);
      gl.uniform1i(made.seek.at.probe, 10);
      gl.uniform1i(made.seek.at.past, 9);
      gl.uniform1i(made.seek.at.sceneDepth, 5);
      gl.uniform1i(made.seek.at.had, Number(!!(past && matrix)));
      gl.uniformMatrix4fv(made.seek.at.seen, false, seen);
      gl.uniform3fv(made.seek.at.eye, eye);
      gl.uniformMatrix3fv(made.seek.at.car, false, car);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      bind(16, made.beams);
      gl.activeTexture(gl.TEXTURE0);
    },
    draw(driver, view) {
      paint(driver, view);
    },
    warm(view, hurry) {
      if (!programs || !built || warmed === warmth.length || performance.now() < rested) return;
      if (!made) {
        made = make(programs);
        return;
      }
      warmth[warmed++]!(view);
      // No one saw it, so the next to look starts afresh.
      if (warmed > 1) made.lit = false;
      rested = performance.now() + (hurry ? 50 : 400);
    },
    glaze({ head, sight, running, instruments: { kmh } }, { frame, past, width, height }) {
      if (!made || !past) return;
      const { program, at } = made.glaze, swift = kmh / 245, dt = Math.min(0.1, Math.max(0, running - ran));
      ran = running;
      flow[0]! += dt * (0.55 * swift ** 1.5 - 0.045);
      flow[1]! += dt * (0.60 * swift ** 1.5 + 0.03);
      gl.useProgram(program);
      gl.uniformMatrix3fv(at.sight, false, sight);
      gl.uniform3fv(at.head, head);
      gl.uniform4f(at.frame, ...frame);
      bind(9, past);
      gl.uniform1i(at.past, 9);
      bind(17, made.drops);
      gl.uniform1i(at.drops, 17);
      gl.uniform2f(at.size, width, height);
      gl.uniform2f(at.flow, flow[0]!, flow[1]!);
      gl.uniform1f(at.running, running);
      // Blades at rest leave the whole screen to the rain.
      gl.uniform1f(at.grown, Number(!running));
      gl.depthRange(0, 0.5);
      // What is on the glass takes half the alpha away, so the past counts for less there.
      gl.enable(gl.BLEND);
      gl.blendColor(0, 0, 0, 0.5);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.CONSTANT_ALPHA);
      gl.bindVertexArray(made.glazing.vao);
      gl.drawArrays(gl.TRIANGLES, 0, made.glazing.size);
      gl.disable(gl.BLEND);
      gl.depthRange(0, 1);
      gl.activeTexture(gl.TEXTURE0);
    },
    dispose() {
      stop();
      clearTimeout(timer);
      for (const program of Object.values(programs ?? {})) gl.deleteProgram(program);
      if (!made) return;
      for (const map of [made.print, made.map, made.probe, made.weave, made.drops, made.clear, made.crowd, made.beams]) gl.deleteTexture(map);
      for (const buffer of made.buffers) gl.deleteBuffer(buffer);
      for (const vao of [made.vao, made.live.vao, made.glazing.vao]) gl.deleteVertexArray(vao);
      gl.deleteFramebuffer(made.target);
      gl.deleteFramebuffer(made.seeking);
    },
  };
  const warmth: ((view: Outlook) => void)[] = [
    view => cabin.gather(nobody, view), view => cabin.gather(nobody, view),
    ...([...families, "rear", "face"] as const).map(only => (view: Outlook) => paint(nobody, unseen(view), only)),
    view => cabin.glaze(nobody, unseen(view)),
  ];
  return cabin;
}
