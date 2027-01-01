import { HALF } from "./floating";
import { DEEPEST } from "./mesh";
import { BIT } from "./debris";
import { CELLS, CURRENT, SWELL } from "./sea";
import { REACH } from "./shape";
import { PATCH_SPAN } from "./wind";

export const SEA = 1.55;
export const SUNVIEW = 1024;
export const SQUARES = CELLS - 1;
export const SLOTS = 7;

const unit = (x: number, y: number, z: number) => {
  const size = Math.hypot(x, y, z);
  return [x / size, y / size, z / size] as const;
};
const SUN = unit(-0.545, 0.44, 0.713);
const BENT = [SUN[0] / 1.333, Math.sqrt(1 - (1 - SUN[1] ** 2) / 1.333 ** 2), SUN[2] / 1.333] as const;
const SUN_RIGHT = unit(SUN[2], 0, -SUN[0]);
const SUN_UP = [SUN[1] * SUN_RIGHT[2], SUN[2] * SUN_RIGHT[0] - SUN[0] * SUN_RIGHT[2], -SUN[1] * SUN_RIGHT[0]] as const;

export const glacier = `
struct Camera {
  toward:vec3f, distant:f32,
  right:vec3f, seconds:f32,
  up:vec3f, px:f32,
  window:vec4f,
  waterShare:vec2f, share:vec2f,
  frame:vec4f,
  canvas:vec2f, used:vec2f,
  shaftsSize:vec2f, waterSpan:vec2f,
}
struct Body {
  turn:mat3x3f,
  place:vec4f,
  heart:vec3f,
  snow:vec4f,
}
@group(0) @binding(0) var<uniform> cam:Camera;
@group(0) @binding(1) var<storage,read> bodies:array<Body>;
@group(0) @binding(2) var sea:texture_2d<f32>;
@group(0) @binding(3) var linear:sampler;
@group(0) @binding(4) var noise:texture_3d<f32>;
@group(0) @binding(5) var repeat:sampler;
@group(0) @binding(6) var sunlit:texture_depth_2d;
@group(0) @binding(7) var shadow:sampler_comparison;
@group(0) @binding(8) var shafts:texture_2d<f32>;
@group(0) @binding(9) var mirrored:texture_2d<f32>;
@group(0) @binding(10) var sunk:texture_2d<f32>;
@group(0) @binding(11) var picture:texture_2d<f32>;
${BIT}
@group(0) @binding(12) var<storage,read> bits:array<Bit>;
@group(0) @binding(13) var wind:texture_2d<f32>;
@group(0) @binding(14) var slanted:sampler;
${SWELL}
const HALF = ${HALF};
const SEA = ${SEA};
const SUN = vec3f(${SUN.join(",")});
const BENT = vec3f(${BENT.join(",")});
const SUNLIGHT=vec3f(2.02,1.68,1.30);
const SKYLIGHT=vec3f(.27,.40,.56);
const SINKS=vec3f(.40,.150,.080);
const FILM=.03;
const SLOTS=${SLOTS}u;

fn eyeAt() -> vec3f { return cam.toward*cam.distant; }

// The intermediate pictures all have their origin at the lower left of the physical box.
fn seen(p:vec3f) -> vec4f {
  let depth=cam.distant-dot(p,cam.toward);
  let at=vec2f(dot(p,cam.right),dot(p,cam.up))*cam.window.xy;
  return vec4f((at+cam.window.zw*depth)*vec2f(1,-1),(.5+(depth-cam.distant)*.05)*depth,depth);
}
fn seaAt(p:vec2f) -> vec4f {
  let uv=(p/HALF*.5+.5)*${(CELLS - 1) / CELLS}+${0.5 / CELLS};
  return textureSampleLevel(sea,linear,uv,0.);
}
fn surfaceAt(p:vec2f) -> f32 { return SEA+seaAt(p).r+swell(p,cam.seconds); }
fn sunSeen(p:vec3f) -> vec3f {
  let offset=max(0.,SEA-p.y)*(BENT.xz/BENT.y-SUN.xz/SUN.y);
  let q=p+vec3f(offset.x,0,offset.y);
  return vec3f(dot(q,vec3f(${SUN_RIGHT.join(",")})),dot(q,vec3f(${SUN_UP.join(",")})),-dot(q,SUN))/vec3f(8,8,16)*.5+.5;
}
fn shadowAt(q:vec3f) -> f32 {
  return textureSampleCompareLevel(sunlit,shadow,q.xy,q.z);
}
fn sunAt(p:vec3f) -> f32 {
  let q=sunSeen(p)-vec3f(0.,0.,.0016);
  let e=vec2f(1.,.38)/${SUNVIEW}.;
  return .25*(shadowAt(q+vec3f(e.x,e.y,0.))+shadowAt(q+vec3f(-e.y,e.x,0.))+shadowAt(q+vec3f(-e.x,-e.y,0.))+shadowAt(q+vec3f(e.y,-e.x,0.)));
}
fn bump(p:vec3f) -> vec4f {
  let b=textureSample(noise,repeat,p);
  return vec4f(b.xyz*2.-1.,b.w);
}
fn gathered(p:vec3f, deep:f32) -> f32 {
  let q=p.xz+BENT.xz/BENT.y*deep;
  let a=textureSampleLevel(noise,repeat,vec3f(q*.52+vec2f(.014,.008)*cam.seconds,cam.seconds*.024),1.).w;
  let b=textureSampleLevel(noise,repeat,vec3f(q.yx*.61-vec2f(.010,.016)*cam.seconds,cam.seconds*.029+.4),1.).w;
  let c=1.-min(1.,abs(a+b-1.)*3.4);
  // Concave waves converge light on the submerged face. Attenuate with the distance to the focus.
  let focus=clamp(1.+seaAt(q).w*deep*65.,.38,2.6);
  return c*c*c*focus;
}
fn skyAt(d:vec3f) -> vec3f {
  let c=mix(vec3f(.27,.36,.43),vec3f(.060,.115,.19),smoothstep(-.02,.62,d.y));
  let near=max(0.,dot(d,SUN));
  return c+vec3f(.22,.17,.115)*pow(near,6.)+SUNLIGHT*.8*pow(near,90.);
}
// Broken water, by how much sun falls on it.
fn froth(sun:f32) -> vec3f { return vec3f(.80,.92,1.)*(.44+1.15*sun); }
fn mirror(facing:f32) -> f32 { return .02+.98*pow(1.-clamp(facing,0.,1.),5.); }
fn glowAt(deep:f32) -> vec3f { return mix(vec3f(.004,.036,.095),vec3f(.026,.239,.321),exp(-max(0.,deep)*.47)); }
fn shown(color:vec3f) -> vec3f {
  let c=max(vec3f(0.),color)*.72;
  let mapped=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);
  return pow(saturate(mapped),vec3f(1./2.2));
}
fn through(eye:vec3f,d:vec3f) -> vec2f {
  let a=(-HALF-eye)/d;
  let b=(HALF-eye)/d;
  let lo=min(a,b);
  let hi=max(a,b);
  return vec2f(max(lo.x,max(lo.y,lo.z)),min(hi.x,min(hi.y,hi.z)));
}
fn mist(uv:vec2f) -> vec3f {
  let edge=smoothstep(vec2f(0.),vec2f(.3,.24),.5-abs(uv-.5));
  let off=(uv-vec2f(.5,.66))/vec2f(.33,.25);
  return shown(mix(vec3f(.05602,.08612,.11148),vec3f(.120,.172,.212),exp(-dot(off,off))*edge.x*edge.y));
}

@vertex fn cover(@builtin(vertex_index) i:u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.,0,1);
}
struct Corner {
  @location(0) spot:vec4f,
  @location(1) facing:vec4f,
  @location(2) traits:vec4f,
  @builtin(instance_index) id:u32,
}
struct Crystal {
  @builtin(position) pos:vec4f,
  @location(0) point:vec3f,
  @location(1) inside:vec3f,
  @location(2) normal:vec3f,
  @location(3) traits:vec4f,
  @location(4) deep:f32,
  @location(5) @interpolate(flat) id:u32,
}
fn shapeAt(c:Corner,b:Body) -> vec3f { return c.spot.xyz*${REACH}-c.facing.xyz*b.place.w; }
@vertex fn shade(c:Corner) -> @builtin(position) vec4f {
  let b=bodies[c.id];
  let q=sunSeen(b.turn*(shapeAt(c,b)-b.heart)+b.place.xyz);
  return vec4f((q.xy*2.-1.)*vec2f(1,-1),q.z,1);
}
@vertex fn ice(c:Corner) -> Crystal {
  let b=bodies[c.id%SLOTS];
  let inside=shapeAt(c,b);
  let point=b.turn*(inside-b.heart)+b.place.xyz;
  var p=point;
  let eye=eyeAt();
  let way=c.id/SLOTS;
  if(way==1u){p.y=2.*SEA-p.y;}
  if(way==2u){
    let down=max(.05,eye.y-SEA);
    let under=max(0.,SEA-p.y);
    let span=max(.0001,length(p.xz-eye.xz));
    var rise=.4;
    for(var i=0;i<3;i++){
      let s=span/length(vec2f(span,down+under*rise))/1.333;
      rise=s/sqrt(1.-s*s)*(down+under*rise)/span;
    }
    p.y=SEA-under*rise;
  }
  return Crystal(seen(p),point,inside,b.turn*c.facing.xyz,c.traits,c.spot.w*${DEEPEST}.,c.id);
}

fn lit(input:Crystal,v:vec3f,down:f32) -> vec3f {
  let point=input.point;
  let inside=input.inside;
  let normal=input.normal;
  let nature=input.traits;
  let deep=input.deep;
  let body=bodies[input.id%SLOTS];
  let turn=body.turn;
  let snow=body.snow;
  let open=nature.x;
  let thin=nature.y;
  let fresh=nature.z;
  let crack=nature.w;
  let smoothNormal=normalize(normal);
  let broad=bump(inside*.19);
  let middle=bump(inside*.53+.3);
  let fine=bump(inside*1.7);
  let high=dot(snow.xyz,inside)-snow.w;
  let dry=smoothstep(-.03,.09,high+(middle.w-.5)*.12)*(1.-fresh);
  let level=dot(smoothNormal*turn,snow.xyz);
  // Snow lies where it is level enough, and drifts have soft edges.
  let snowy=dry*smoothstep(.12,.52,level+(middle.w-.5)*.75+(fine.w-.5)*.25);
  var grain=turn*(middle.xyz*mix(.58,.30,snowy)+fine.xyz*mix(.66,.34,snowy)+broad.xyz*.16);
  if(down>0.){grain*=.62;}
  let n=normalize(smoothNormal-(grain-smoothNormal*dot(grain,smoothNormal)));
  let facing=clamp(dot(-v,n),0.,1.);

  // Old ice pressed clear is blue; ice full of air is nearly white. Each year's snow left a band.
  let year=high*3.4+(broad.w-.5)*1.3;
  let band=(1.-smoothstep(.02,.30,abs(fract(year)-.5)))*step(.62,fract(sin(floor(year)*12.9898)*43758.5453));
  let white=mix(vec3f(.80,.87,.92),vec3f(.93,.95,.965),snowy);
  var wall=mix(vec3f(.56,.72,.81),vec3f(.86,.915,.945),smoothstep(.20,.62,middle.w*.7+fine.w*.3));
  wall=mix(wall,vec3f(.34,.58,.72),band*.5);
  let washed=mix(vec3f(.34,.57,.68),vec3f(.68,.84,.90),middle.w*.75+fine.w*.25);
  var core=mix(vec3f(.10,.46,.66),vec3f(.55,.83,.92),smoothstep(.2,.85,middle.w*.55+fine.w*.45));
  core=mix(core,vec3f(.80,.91,.955),(1.-smoothstep(.05,.55,deep))*.6);
  var color=mix(mix(mix(washed,wall,dry),white,snowy),core,fresh);
  // Light that gets into a crack comes out again blue.
  let into=smoothstep(.45,.95,crack+(fine.w-.5)*.2)*(1.-snowy*.7);
  // Compression exposes blue laminae in newly calved faces. Keep them in the ice's own coordinates.
  let fold=high*8.5+1.7*broad.w+.42*middle.w+.13*fine.w;
  let strata=1.-smoothstep(.018,.15,abs(fract(fold)-.5));
  let exposed=(1.-snowy)*max(fresh,.32+.68*into);
  color*=mix(vec3f(1.),vec3f(.31,.61,.79),into);
  color*=1.-vec3f(.48,.25,.12)*strata*exposed;
  // Vertical veins cut through the folded layers at shattered edges.
  let fault=abs(fract(dot(inside,vec3f(2.8,.34,1.1))+.43*middle.w+.8*broad.w)-.5);
  let vein=(1.-smoothstep(.006,.052,fault))*fresh*smoothstep(.36,.75,fine.w);
  color*=1.-vec3f(.68,.38,.21)*vein;
  let shut=pow(vec3f(open),vec3f(1.75,1.2,.95));

  let sun=sunAt(point+smoothNormal*.035);
  if(down<0.){
    let straight=dot(n,SUN);
    var c=color*SUNLIGHT*max(0.,straight)*sun;
    // Snow passes light on under its skin, so its shaded side near the edge of the light is not black but blue.
    c+=color*vec3f(.12,.25,.36)*smoothstep(-.55,.35,straight)*(.35+.65*sun)*mix(1.,.55,fresh);
    let sky=mix(vec3f(.10,.19,.24),SKYLIGHT*1.12,.5+.5*n.y)+vec3f(.10,.09,.075)*max(0.,dot(n.xz,SUN.xz));
    c+=color*sky*shut;
    c+=vec3f(.02,.13,.21)*(1.-snowy)*(thin*.5+into*.35)*(.3+.7*open);
    let back=max(0.,dot(-smoothNormal,SUN));
    let transmitted=thin*(.24+.76*back)*(.32+.68*open)*(1.-.78*snowy);
    c+=vec3f(.038,.32,.42)*transmitted*(.55+.45*middle.w);
    let wet=1.-smoothstep(.03,.17,-down+(fine.w-.5)*.10);
    var gloss=mix(mix(.35,.9,fresh),.06,snowy);
    gloss=max(gloss,wet);
    c=mix(c,c*vec3f(.50,.70,.80),wet*.8);
    let r=reflect(v,n);
    c+=gloss*(mirror(facing)*skyAt(r)*open+SUNLIGHT*sun*(.55*pow(max(0.,dot(r,SUN)),60.)+.10*pow(max(0.,dot(r,SUN)),9.)));
    // The swash: a broken white line where waves work at the ice.
    let swash=(1.-smoothstep(0.,.045,abs(down+.012)-.022*fine.w))*smoothstep(.38,.62,middle.w*.6+fine.w*.4);
    return mix(c,froth(.1+.3*sun),swash*.75);
  }
  let reaching=exp(-down*SINKS*vec3f(.62,.80,.95));
  let straight=max(0.,dot(n,BENT));
  let net=gathered(point,down)*exp(-down*.58);
  let pale=mix(color,vec3f(.78,.88,.92),.35)*(.72+.5*middle.w);
  var c=pale*reaching*SUNLIGHT*straight*sun*(.54+1.72*net);
  c+=pale*reaching*mix(vec3f(.05,.12,.17),vec3f(.33,.52,.66),.5+.5*n.y)*shut;
  c+=vec3f(.005,.135,.185)*exp(-down*.42)*(.18+.78*thin+.47*into)*(.35+.65*open);
  return c;
}

@fragment fn face(input:Crystal) -> @location(0) vec4f {
  let point=input.point;
  if(any(abs(point)>vec3f(HALF))){discard;}
  let eye=eyeAt();
  let down=surfaceAt(point.xz)-point.y;
  let way=input.id/SLOTS;
  // The mirror sees the ice from an eye as far under the water as the camera is over it.
  let d=normalize(point-select(eye,vec3f(eye.x,2.*SEA-eye.y,eye.z),way==1u));
  var depth=down;
  if(way==1u){depth=min(down,-.02);}
  if(way==2u){depth=max(.001,down);}
  // Shaded before anything branches, as its textures need their neighbours to pick a level.
  var c=lit(input,d,depth);
  if(way==1u){
    if(down>.03){discard;}
    return vec4f(sqrt(c*.25),1.);
  }
  if(way==2u){
    if(down<-.03){discard;}
    let s=length(d.xz)/1.333;
    let most=depth/sqrt(1.-s*s);
    let clear=exp(-most*SINKS);
    let veil=exp(-(most+.30)*vec3f(1.35,.44,.27));
    return vec4f(sqrt((c*clear*veil*.85+glowAt(depth*.5)*(1.-clear*veil)*1.1)*.25),1.);
  }
  if(down>0.){
    let span=through(eye,d);
    let entry=eye+d*span.x;
    let clear=exp(-max(0.,length(point-eye)-span.x)*SINKS);
    let beams=textureSampleLevel(shafts,linear,input.pos.xy*cam.share,0.).r;
    c=c*clear+glowAt(SEA-(entry.y+point.y)*.5)*beams*(1.-clear);
  }
  return vec4f(shown(c),1.);
}

// Cross section where the ice intersects a side of the box.
@fragment fn cut(input:Crystal) -> @location(0) vec4f {
  let point=input.point;
  if(any(abs(point)>vec3f(HALF))){discard;}
  let body=bodies[input.id%SLOTS];
  let eye=eyeAt();
  let d=normalize(point-eye);
  let at=eye+d*through(eye,d).x;
  let b=(at-body.place.xyz)*body.turn+body.heart;
  let into=smoothstep(0.,1.5,length(point-at));
  let down=surfaceAt(at.xz)-at.y;
  let broad=bump(b*.19);
  let fine=bump(b*1.3);
  let year=dot(body.snow.xyz,b)-body.snow.w+(broad.w-.5)*.22;
  let band=textureSampleLevel(noise,repeat,vec3f(.37,year*.42,.11),0.).w*.6+textureSampleLevel(noise,repeat,vec3f(.83,year*1.7,.52),0.).w*.4;
  var c=mix(vec3f(.24,.55,.70),vec3f(.030,.19,.36),into);
  c=mix(c,vec3f(.46,.72,.82),smoothstep(.46,.70,band)*.42)*(.72+.34*band+.22*fine.w);
  c+=vec3f(.20,.26,.28)*smoothstep(.70,.86,fine.w)*(1.-into*.6);
  c*=select(.30+.62*exp(-down*.5),1.05,down<0.);
  return vec4f(shown(c),1.);
}

// Integrate the sun's rays through the water in a lower-resolution view.
@fragment fn beams(@builtin(position) pos:vec4f) -> @location(0) vec4f {
  let q=(pos.xy/cam.shaftsSize*2.-1.-cam.window.zw)/cam.window.xy;
  let d=normalize(cam.right*q.x+cam.up*q.y-cam.toward);
  let eye=eyeAt();
  let span=through(eye,d);
  var entry=span.x;
  var to=span.y;
  if(d.y>1e-4){ to=min(to,(SEA-eye.y)/d.y); }else{ entry=max(entry,(SEA-eye.y)/d.y); }
  if(entry>=to){return vec4f(1.);}
  let stride=min(7.,to-entry)/14.;
  let off=fract(52.982919*fract(dot(pos.xy,vec2f(.06711056,.00583715))));
  var sum=vec2f(0.,1e-4);
  for(var i=0;i<14;i++){
    let t=(f32(i)+off)*stride;
    let p=eye+d*(entry+t);
    let down=SEA-p.y;
    let weight=exp(-t*.30-down*.34);
    let beam=p.xz+BENT.xz/BENT.y*down;
    let shaft=smoothstep(.32,.73,textureSampleLevel(noise,repeat,vec3f(beam*.27,cam.seconds*.012),1.).w);
    sum+=vec2f(shadowAt(sunSeen(p))*(.39+1.48*shaft*exp(-down*.26)),1.)*weight;
  }
  return vec4f(vec3f(.36+.64*sum.x/sum.y),1.);
}

struct Wall {
  @builtin(position) pos:vec4f,
  @location(0) point:vec3f,
  @location(1) @interpolate(flat) normal:vec3f,
}
@vertex fn walls(@builtin(vertex_index) i:u32) -> Wall {
  let side=i/6u;
  let axis=side%3u;
  let k=i%6u;
  var n=vec3f(0.);
  n[axis]=select(-1.,1.,side<3u);
  var point=n;
  point[(axis+1u)%3u]=select(-1.,1.,k==1u||k==2u||k==4u);
  point[(axis+2u)%3u]=select(-1.,1.,k==2u||k==4u||k==5u);
  point*=HALF;
  let pos=select(vec4f(2.,2.,2.,1.),seen(point),dot(eyeAt(),n)>HALF);
  return Wall(pos,point,n);
}
fn inkAt(p:vec3f,px:f32) -> f32 {
  let a=abs(p);
  let most=max(a.x,max(a.y,a.z));
  let least=min(a.x,min(a.y,a.z));
  return 1.-smoothstep(.3*px,1.4*px,HALF-(a.x+a.y+a.z-most-least));
}
@fragment fn sides(input:Wall) -> @location(0) vec4f {
  let point=input.point;
  let eye=eyeAt();
  let d=normalize(point-eye);
  var most=through(eye,d).y-length(point-eye);
  let px=cam.px;
  let depth=SEA-point.y;
  var under=0.;
  if(input.normal.y<.5&&depth>-.75){
    under=select(saturate((surfaceAt(point.xz)-point.y)/px+.5),1.,depth>.75);
  }
  var c=vec3f(0.);
  if(under<1.){
    c=mix(mist(cam.frame.xy+input.pos.xy*cam.frame.zw),vec3f(.84,.91,.95),inkAt(point+d*most,px)*.30);
  }
  if(under>0.){
    let roof=d.y>1e-4&&depth/d.y<most;
    if(roof){most=max(0.,depth/d.y);}
    let at=point+d*most;
    let clear=exp(-most*SINKS);
    let light=textureSampleLevel(shafts,linear,input.pos.xy*cam.share,0.).r;
    var far=vec3f(.07,.32,.40);
    if(!roof){far=mix(glowAt(SEA-at.y)*.55,vec3f(.50,.68,.78),inkAt(at,px*1.4)*.34*exp(-max(0.,SEA-at.y)*.1));}
    let water=far*clear+glowAt(SEA-(point.y+at.y)*.5)*light*(1.-clear);
    c=mix(c,shown(water*(1.-FILM)+vec3f(.12,.17,.21)*FILM),under);
  }
  return vec4f(c,1.);
}

struct Water {
  @builtin(position) pos:vec4f,
  @location(0) point:vec3f,
  @location(1) slope:vec2f,
}
@vertex fn ocean(@builtin(vertex_index) i:u32,@builtin(instance_index) row:u32) -> Water {
  let q=vec2f(vec2u(i>>1u,row+(i&1u)))/${SQUARES}.*2.-1.;
  let p=q*HALF;
  let e=2.*HALF/${SQUARES}.;
  let slope=vec2f(surfaceAt(p+vec2f(e,0.))-surfaceAt(p-vec2f(e,0.)),surfaceAt(p+vec2f(0.,e))-surfaceAt(p-vec2f(0.,e)))/(2.*e);
  let point=vec3f(p.x,surfaceAt(p),p.y);
  return Water(seen(point),point,slope);
}
@fragment fn surface(input:Water) -> @location(0) vec4f {
  let point=input.point;
  let p=point.xz;
  let d=normalize(point-eyeAt());
  let slope=input.slope;
  let right=cam.right;

  // The wind's waves twice over, the second smaller and turned, so that the patch is never seen to repeat.
  let gust=smoothstep(.3,.7,textureSample(noise,repeat,vec3f(p*.045+.01*cam.seconds,.3)).w);
  let a=textureSample(wind,slanted,p/${PATCH_SPAN}.);
  let b=textureSample(wind,slanted,vec2f(p.x*.970+p.y*.243,p.y*.970-p.x*.243)*${2.7 / PATCH_SPAN}+.37);
  let blown=mix(.5,1.15,gust);
  let ripple=(a.xy+.45*vec2f(b.x*.970-b.y*.243,b.y*.970+b.x*.243))*blown;
  let rough=(a.w+.3*b.w)*blown*blown;
  let pinch=(a.z+.3*b.z)*blown;
  var n=normalize(vec3f(-slope.x-ripple.x,1.,-slope.y-ripple.y));
  let at=input.pos.xy*cam.waterShare;
  if(dot(d,n)>-.012){n=normalize(n-d*(dot(d,n)+.012));}
  let f=mirror(dot(-d,n));
  var r=reflect(d,n);
  r.y=abs(r.y);
  let sun=sunAt(point+vec3f(0.,.02,0.));

  // The mirrored ice wavers across, and is drawn out toward whoever looks.
  let push=cam.waterSpan*vec2f(dot(n.xz,right.xz)*.055,-dot(n.xz,d.xz)*.17);
  let spread=push*.4+vec2f(0.,cam.waterSpan.y*.008);
  var ice=vec4f(0.);
  for(var i=0;i<3;i++){ice+=textureSampleLevel(mirrored,linear,at+push+spread*(f32(i)-1.),0.)/3.;}
  ice=vec4f(ice.rgb*ice.rgb*4.,ice.a);
  let sky=skyAt(r)*(.55+.45*sun);
  let over=mix(sky,ice.rgb/max(ice.a*ice.a,1e-3),ice.a);

  // What lies deep sways with the broad waves; the small ones only blur it.
  let bent=-slope-ripple*.4;
  let sway=vec2f(dot(bent,right.xz)*.035,dot(bent,d.xz)*.03);
  var low=textureSampleLevel(sunk,linear,at+cam.waterSpan*sway,0.);
  low=vec4f(low.rgb*low.rgb*4./max(low.a*low.a,1e-3),low.a);
  // Light goes in through the backs of the waves and comes out of their crests green.
  let churned=1.-exp(-seaAt(p).g*3.2);
  let crest=smoothstep(-.25,.65,pinch+(point.y-SEA)*2.);
  // The sides turned to the sun let more of it in.
  let lean=clamp(1.-dot(ripple+slope,SUN.xz)*2.4,.45,1.7);
  var deep=mix(vec3f(.005,.044,.066),vec3f(.010,.082,.104),crest)*lean*(.45+.75*sun);
  // Air beaten into the water turns it milky long after the foam on it has gone.
  deep=mix(deep,vec3f(.050,.300,.345)*(.35+.65*sun),smoothstep(.0,.8,churned)*.62);
  let under=mix(deep,low.rgb,low.a*.94);
  var total=under*(1.-f)+over*f;
  // Waves too small to be seen here still spread the sun's reflection.
  let shine=2./(.0045+rough*2.);
  total+=SUNLIGHT*sun*(shine*.0034*pow(max(0.,dot(r,SUN)),shine)+.06*pow(max(0.,dot(r,SUN)),24.));

  // Foam drifts with the current: whole where it is fresh, then a lace of strands, then specks.
  if(churned>.015||pinch>.40){
    let drift=p-vec2f(${CURRENT.join(",")})*cam.seconds+ripple*.05;
    let broad=textureSampleLevel(noise,repeat,vec3f(drift*.62,cam.seconds*.012),0.).w;
    let fine=textureSampleLevel(noise,repeat,vec3f(drift.yx*1.9,cam.seconds*.02+.4),1.).w;
    let strand=1.-min(1.,abs(broad*.62+fine*.38-.5)*5.5);
    let lace=strand*.72+fine*.28;
    var foam=smoothstep(.94-churned*1.05,1.20-churned*.80,lace)*smoothstep(.015,.12,churned);
    // The steepest crests of a gust break by themselves.
    foam=max(foam,smoothstep(.40,.62,pinch)*smoothstep(.30,.75,strand)*gust*.6);
    total=mix(total,froth(sun*max(0.,dot(n,SUN))),foam*.92);
  }
  return vec4f(shown(total),1.);
}

fn chance(n:u32) -> f32 {
  let m=(n^(n>>13u))*1274126177u;
  return f32((m^(m>>16u))&0xffffu)/65535.;
}
struct Chip {
  @builtin(position) pos:vec4f,
  @location(0) @interpolate(flat) color:vec3f,
}
const NOWHERE=vec4f(2.,2.,2.,1.);
// A corner of a lump with eight faces, no two lumps alike.
fn cornerOf(id:u32,axis:u32,far:bool) -> vec3f {
  var p=vec3f(0.);
  p[axis]=(.62+.66*chance(id*7u+axis*2u+u32(far)))*select(-1.,1.,far);
  p[(axis+1u)%3u]=chance(id*7u+axis+11u)*.5-.25;
  return p;
}
@vertex fn chip(@builtin(vertex_index) i:u32,@builtin(instance_index) id:u32) -> Chip {
  let bit=bits[id];
  if(bit.life<=0.){return Chip(NOWHERE,vec3f(0.));}
  let face=i/3u;
  let far=vec3<bool>((face&1u)!=0u,(face&2u)!=0u,(face&4u)!=0u);
  let a=cornerOf(id,0u,far.x);
  let b=cornerOf(id,1u,far.y);
  let c=cornerOf(id,2u,far.z);
  let corner=i%3u;
  // It tumbles by how far it has gone, so it comes to rest as it does.
  let turn=chance(id*3u)*6.283+bit.place.y*(4.+9.*chance(id+5u));
  let axis=normalize(vec3f(chance(id+17u),chance(id+29u),chance(id+43u))-.5);
  let s=sin(turn);
  let k=cos(turn);
  let made=select(select(c,b,corner==1u),a,corner==0u);
  let away=bit.size*min(1.,bit.life*.3);
  let point=bit.place+vec3f(0.,SEA,0.)+(made*k+cross(axis,made)*s+axis*dot(axis,made)*(1.-k))*away;
  var n=normalize(cross(b-a,c-a));
  n*=sign(dot(n,a+b+c));
  n=n*k+cross(axis,n)*s+axis*dot(axis,n)*(1.-k);
  let ice=mix(vec3f(.64,.83,.91),vec3f(.92,.96,.98),chance(id*5u+3u));
  let sun=shadowAt(sunSeen(point)-vec3f(0.,0.,.002));
  let down=surfaceAt(point.xz)-point.y;
  var color:vec3f;
  if(down<0.){
    // Light goes right through anything so small, so no side of it is dark.
    color=ice*(SUNLIGHT*(.3+.7*max(0.,dot(n,SUN)))*sun+mix(vec3f(.20,.33,.41),SKYLIGHT*1.3,.5+.5*n.y));
  }else{
    let eye=eyeAt();
    let d=normalize(point-eye);
    let clear=exp(-max(0.,length(point-eye)-through(eye,d).x)*SINKS);
    let reached=exp(-down*SINKS*vec3f(.62,.80,.95));
    color=ice*reached*(SUNLIGHT*max(0.,dot(n,BENT))*sun*.8+vec3f(.16,.34,.44));
    color=color*clear+glowAt(down*.5)*(1.-clear)*.7;
  }
  return Chip(seen(point),shown(color));
}
@fragment fn chipColor(input:Chip) -> @location(0) vec4f { return vec4f(input.color,1.); }

struct Drop {
  @builtin(position) pos:vec4f,
  @location(0) at:vec2f,
  @location(1) @interpolate(flat) color:vec4f,
}
@vertex fn drop(@builtin(vertex_index) i:u32,@builtin(instance_index) id:u32) -> Drop {
  let bit=bits[id];
  let at=vec2f(f32(i&1u),f32(i>>1u))*2.-1.;
  if(bit.life<=0.){return Drop(NOWHERE,at,vec4f(0.));}
  // Powder spreads as it hangs, and drops are drawn out the way they fly.
  let powder=smoothstep(.045,.06,bit.size);
  let wide=bit.size*mix(1.,1.+1.6/(.4+bit.life),powder);
  let middle=bit.place+vec3f(0.,SEA,0.);
  let run=vec2f(dot(bit.speed,cam.right),dot(bit.speed,cam.up));
  let fast=length(run);
  let way=select(vec2f(1.,0.),run/max(fast,1e-4),fast>1e-3);
  let long=1.+min(2.,fast)*.7*(1.-powder);
  let off=(way*at.x*long+vec2f(-way.y,way.x)*at.y)*wide;
  let sun=shadowAt(sunSeen(middle)-vec3f(0.,0.,.002));
  let light=SUNLIGHT*.42*(.25+.75*sun)+SKYLIGHT*.8;
  let alpha=mix(.6,.045,powder)*min(1.,bit.life*1.6);
  return Drop(seen(middle+cam.right*off.x+cam.up*off.y),at,vec4f(shown(light),alpha));
}
@fragment fn dropColor(input:Drop) -> @location(0) vec4f {
  let fall=max(0.,1.-dot(input.at,input.at));
  return vec4f(input.color.rgb,1.)*(input.color.a*fall*fall);
}

struct Edge {
  @builtin(position) pos:vec4f,
  @location(0) depth:f32,
  @location(1) strength:f32,
}
@vertex fn rim(@builtin(vertex_index) i:u32,@builtin(instance_index) side:u32) -> Edge {
  let along=f32(i>>1u)/${SQUARES}.*2.-1.;
  let axis=(side&1u)*2u;
  let signOut=select(-1.,1.,side<2u);
  var p=vec3f(along*HALF);
  p[axis]=signOut*HALF;
  let depth=select(-1.,9.,(i&1u)==1u);
  // As wide on the screen from above as from the side.
  p.y=surfaceAt(p.xz)-depth*cam.px/max(.2,cam.up.y);
  let facing=eyeAt()[axis]*signOut/HALF-1.;
  return Edge(select(vec4f(2.,2.,2.,1.),seen(p),facing>0.),depth,smoothstep(0.,.8,facing));
}
@fragment fn edge(input:Edge) -> @location(0) vec4f {
  let line=saturate(1.4-abs(input.depth-.4))*.62+.16*exp(-max(0.,input.depth)*.42);
  return vec4f(.86,.96,.985,1.)*min(1.,line)*input.strength;
}

fn bright(c:vec4f) -> f32 { return dot(c.rgb,vec3f(.3,.59,.11))+c.a*.2; }
fn smoothed(at:vec2f) -> vec4f {
  let e=1./vec2f(textureDimensions(picture));
  let here=textureSampleLevel(picture,linear,at,0.);
  let a=bright(textureSampleLevel(picture,linear,at+e*vec2f(-.5,-.5),0.));
  let b=bright(textureSampleLevel(picture,linear,at+e*vec2f(.5,-.5),0.));
  let c=bright(textureSampleLevel(picture,linear,at+e*vec2f(-.5,.5),0.));
  let d=bright(textureSampleLevel(picture,linear,at+e*vec2f(.5,.5),0.));
  let m=bright(here);
  let least=min(m,min(min(a,b),min(c,d)));
  let most=max(m,max(max(a,b),max(c,d)));
  if(most-least<max(.022,most*.07)){return here;}
  var way=vec2f(c+d-a-b,a+c-b-d);
  way=clamp(way/(min(abs(way.x),abs(way.y))+max((a+b+c+d)*.03,.008)),vec2f(-8.),vec2f(8.))*e;
  let near=.5*(textureSampleLevel(picture,linear,at-way/6.,0.)+textureSampleLevel(picture,linear,at+way/6.,0.));
  let wide=.5*near+.25*(textureSampleLevel(picture,linear,at-way*.5,0.)+textureSampleLevel(picture,linear,at+way*.5,0.));
  let w=bright(wide);
  return select(wide,near,w<least||w>most);
}
@fragment fn lay(@builtin(position) pos:vec4f) -> @location(0) vec4f {
  let p=vec2f(pos.x,cam.canvas.y-pos.y);
  let at=(p/cam.canvas-cam.frame.xy)/cam.frame.zw*cam.share;
  var over=vec4f(0.);
  if(all(at>vec2f(0.))&&all(at<cam.used)){over=smoothed(at);}
  var c=over.rgb;
  if(over.a<1.){c+=mist(p/cam.canvas)*(1.-over.a);}
  let grain=fract(52.982919*fract(dot(p,vec2f(.06711056,.00583715))))-.5;
  return vec4f(c+grain/255.,1.);
}`;
