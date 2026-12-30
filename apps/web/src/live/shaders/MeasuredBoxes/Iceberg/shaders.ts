import { HALF } from "./floating";
import { DEEPEST } from "./mesh";
import { CELLS } from "./sea";
import { REACH } from "./shape";

/** How far above the box's middle the sea lies. */
export const SEA = 1.55;
/** Texels along each side of the block of noise that gives ice and water their grain. */
export const NOISE = 128;
/** Texels along each side of the sun's view of the ice, and how far from the box's middle that reaches. */
export const SUNVIEW = 1024;
const SUNREACH = 8;
/** Squares along each side of the sea's surface. */
export const SQUARES = 110;
/** The three ways ice is drawn: as it stands, as the sea mirrors it, and as the sea's surface bends the sight of it. */
export const STRAIGHT = 0;
export const MIRRORED = 1;
export const SUNK = 2;

const float = (value: number) => (Number.isInteger(value) ? `${value}.` : `${value}`);
const vec3 = (parts: readonly number[]) => `vec3(${parts.map(part => part.toFixed(6)).join(",")})`;

const unit = (x: number, y: number, z: number) => {
  const size = Math.hypot(x, y, z);
  return [x / size, y / size, z / size] as const;
};
/** Low in the sky, so the peak is lit from the side. */
const SUN = unit(-0.545, 0.44, 0.713);
/** Where it stands as seen from under water, which bends its light down. */
const BENT = [SUN[0] / 1.333, Math.sqrt(1 - (1 - SUN[1] ** 2) / 1.333 ** 2), SUN[2] / 1.333] as const;
const SUN_RIGHT = unit(SUN[2], 0, -SUN[0]);
const SUN_UP = [SUN[1] * SUN_RIGHT[2], SUN[2] * SUN_RIGHT[0] - SUN[0] * SUN_RIGHT[2], -SUN[1] * SUN_RIGHT[0]] as const;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DShadow;
precision highp sampler3D;
const float HALF=${float(HALF)};
const float SEA=${float(SEA)};
const vec3 SUN=${vec3(SUN)};
const vec3 BENT=${vec3(BENT)};
`;

const CAMERA = `
uniform vec3 toward;
uniform vec3 right;
uniform vec3 up;
uniform float distant;
uniform vec4 window;
vec4 seen(vec3 p){
  float depth=distant-dot(p,toward);
  vec2 at=vec2(dot(p,right),dot(p,up))*window.xy;
  return vec4(at+window.zw*depth,(depth-distant)/10.*depth,depth);
}
`;

const WAVES = `
uniform float seconds;
uniform sampler2D sea;
vec2 seaAt(vec2 p){ return textureLod(sea,(p/HALF*.5+.5)*${float((CELLS - 1) / CELLS)}+${float(0.5 / CELLS)},0.).rg; }
float swell(vec2 p){
  return .016*sin(p.x*1.9+p.y*.7+seconds*1.5)+.012*sin(p.x*-1.1+p.y*2.6+seconds*1.9)+.007*sin(p.x*3.7+p.y*2.9-seconds*2.7);
}
float surfaceAt(vec2 p){ return SEA+seaAt(p).r+swell(p); }
`;

/** What the sun sees, which is where its light falls. Under water a place is moved to where the light that reaches it would have gone on to. */
const SUNSEEN = `
vec3 sunSeen(vec3 p){
  float deep=max(0.,SEA-p.y);
  p.xz+=deep*(BENT.xz/BENT.y-SUN.xz/SUN.y);
  return vec3(dot(p,${vec3(SUN_RIGHT)}),dot(p,${vec3(SUN_UP)}),-dot(p,SUN))/vec3(${float(SUNREACH)},${float(SUNREACH)},16.)*.5+.5;
}
`;

const LIGHT = `${SUNSEEN}
uniform sampler2DShadow sunlit;
uniform sampler3D noise;
const vec3 SUNLIGHT=vec3(2.02,1.68,1.30);
const vec3 SKYLIGHT=vec3(.27,.40,.56);
const vec3 SINKS=vec3(.40,.150,.080);

float sunAt(vec3 p){
  vec3 q=sunSeen(p);
  q.z-=.0016;
  const vec2 e=vec2(1.,.38)/${float(SUNVIEW)};
  return .25*(texture(sunlit,q+vec3(e.x,e.y,0.))+texture(sunlit,q+vec3(-e.y,e.x,0.))+texture(sunlit,q+vec3(-e.x,-e.y,0.))+texture(sunlit,q+vec3(e.y,-e.x,0.)));
}
// Which way the noise climbs, and how high it is.
vec4 bump(vec3 p){ vec4 b=texture(noise,p); return vec4(b.xyz*2.-1.,b.w); }
// The bright net that waves gather light into, at a place under them.
float gathered(vec3 p,float deep){
  vec2 q=p.xz+BENT.xz/BENT.y*deep;
  float a=textureLod(noise,vec3(q*.52+vec2(.014,.008)*seconds,seconds*.024),1.).w;
  float b=textureLod(noise,vec3(q.yx*.61-vec2(.010,.016)*seconds,seconds*.029+.4),1.).w;
  float c=1.-min(1.,abs(a+b-1.)*3.4);
  return c*c*c;
}
// The sky a surface mirrors: pale low down, darker overhead, warm about the sun.
vec3 skyAt(vec3 d){
  vec3 c=mix(vec3(.27,.36,.43),vec3(.060,.115,.19),smoothstep(-.02,.62,d.y));
  float near=max(0.,dot(d,SUN));
  return c+vec3(.22,.17,.115)*pow(near,6.)+SUNLIGHT*.8*pow(near,90.);
}
// What the sea's near side gives back of the sky.
const float FILM=.03;
float mirror(float facing){ return .02+.98*pow(1.-clamp(facing,0.,1.),5.); }
// The sea's own light at a depth.
vec3 glowAt(float deep){ return mix(vec3(.004,.036,.095),vec3(.026,.239,.321),exp(-max(0.,deep)*.47)); }
`;

const SHOWN = `
vec3 shown(vec3 c){
  c=max(vec3(0.),c)*.72;
  c=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);
  return pow(clamp(c,0.,1.),vec3(1./2.2));
}
`;

/** Where a line of sight goes into the box and out of it. */
const THROUGH = `
vec2 through(vec3 eye,vec3 d){
  vec3 inv=1./d,a=(-HALF-eye)*inv,b=(HALF-eye)*inv,lo=min(a,b),hi=max(a,b);
  return vec2(max(lo.x,max(lo.y,lo.z)),min(hi.x,min(hi.y,hi.z)));
}
`;

/** One layer of a block of tiling noise: which way it climbs, and its height, smooth lumps creased along their tops. */
export const NOISE_FRAGMENT = `${HEAD}
uniform float layer;
out vec4 result;
float dice(ivec3 p,int cells){
  uvec3 q=uvec3((p%cells+cells)%cells);
  uint n=q.x*374761393u^q.y*668265263u^q.z*1274126177u^uint(cells)*1103515245u;
  n=(n^(n>>13))*1274126177u;
  return float((n^(n>>16))&0xffffffu)/16777215.;
}
// Height, then its slope each way.
vec4 lump(vec3 at,int cells){
  vec3 p=at*float(cells);
  ivec3 i=ivec3(floor(p));
  vec3 f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.),du=30.*f*f*(f*(f-2.)+1.);
  const ivec2 e=ivec2(0,1);
  float a=dice(i,cells),b=dice(i+e.yxx,cells),c=dice(i+e.xyx,cells),d=dice(i+e.yyx,cells);
  float g=dice(i+e.xxy,cells),h=dice(i+e.yxy,cells),j=dice(i+e.xyy,cells),k=dice(i+e.yyy,cells);
  float k1=b-a,k2=c-a,k3=g-a,k4=a-b-c+d,k5=a-c-g+j,k6=a-b-g+h,k7=-a+b+c-d+g-h-j+k;
  return vec4(a+k1*u.x+k2*u.y+k3*u.z+k4*u.x*u.y+k5*u.y*u.z+k6*u.z*u.x+k7*u.x*u.y*u.z,
    du*vec3(k1+k4*u.y+k6*u.z+k7*u.y*u.z,k2+k5*u.z+k4*u.x+k7*u.z*u.x,k3+k6*u.x+k5*u.y+k7*u.x*u.y)*float(cells));
}
void main(){
  vec3 at=vec3(gl_FragCoord.xy,layer+.5)/${float(NOISE)};
  vec4 sum=vec4(0.);
  float weight=.5;
  int cells=5;
  for(int i=0;i<5;i++){
    vec4 n=lump(at,cells)*2.-vec4(1.,0.,0.,0.);
    // Every other size is folded, which leaves a crease.
    if(i%2==1){ float s=sign(n.x); n=vec4(1.-2.*abs(n.x),-2.*s*n.yzw); }
    sum+=n*weight;
    weight*=.55; cells*=2;
  }
  result=vec4(clamp(sum.yzw/26.,-1.,1.)*.5+.5,clamp(sum.x*.62+.5,0.,1.));
}`;

const CORNER = `
layout(location=0) in vec4 spot;
layout(location=1) in vec4 facing;
uniform mat3 turn;
uniform vec4 place;
uniform vec3 heart;
vec3 shapeAt(){ return spot.xyz*${float(REACH)}-facing.xyz*place.w; }
`;

/** Ice as the sun sees it. */
export const SHADE_VERTEX = `${HEAD}${CORNER}${SUNSEEN}
void main(){ gl_Position=vec4(sunSeen(turn*(shapeAt()-heart)+place.xyz)*2.-1.,1.); }`;

export const SHADE_FRAGMENT = `${HEAD}
void main(){}`;

export const ICE_VERTEX = `${HEAD}${CAMERA}${CORNER}
layout(location=2) in vec4 traits;
uniform vec3 eye;
uniform int way;
out vec3 point;
out vec3 inside;
out vec3 normal;
out vec4 trait;
out float deep;
void main(){
  inside=shapeAt();
  vec3 p=turn*(inside-heart)+place.xyz;
  point=p;
  normal=turn*facing.xyz;
  trait=traits;
  deep=spot.w*${float(DEEPEST)};
  if(way==${MIRRORED}) p.y=2.*SEA-p.y;
  if(way==${SUNK}){
    // Sight that bends at the surface sees things under it raised, more so the flatter it comes in.
    float down=max(.05,eye.y-SEA),under=max(0.,SEA-p.y),flat_=length(p.xz-eye.xz),rise=.4;
    for(int i=0;i<3;i++){
      float s=flat_/length(vec2(flat_,down+under*rise))/1.333;
      rise=s/sqrt(1.-s*s)*(down+under*rise)/flat_;
    }
    p.y=SEA-under*rise;
  }
  gl_Position=seen(p);
}`;

const ICE = `${LIGHT}
uniform mat3 turn;
uniform vec4 snow;
in vec3 point;
in vec3 inside;
in vec3 normal;
in vec4 trait;
in float deep;

// Ice and snow, by the light that reaches it. down is how far under the surface it is, below 0 in the air.
vec3 lit(vec3 v,float down){
  float open=trait.x,thin=trait.y,fresh=trait.z,crack=trait.w;
  vec3 smooth_=normalize(normal);
  vec4 broad=bump(inside*.19),middle=bump(inside*.53+.3),fine=bump(inside*1.7);
  float high=dot(snow.xyz,inside)-snow.w;
  float dry=smoothstep(-.03,.09,high+(middle.w-.5)*.12)*(1.-fresh);
  float level=dot(smooth_*turn,snow.xyz);
  // Snow lies where it is level enough, and drifts have soft edges.
  float snowy=dry*smoothstep(.12,.52,level+(middle.w-.5)*.75+(fine.w-.5)*.25);
  vec3 grain=turn*(middle.xyz*mix(.58,.30,snowy)+fine.xyz*mix(.66,.34,snowy)+broad.xyz*.16);
  if(down>0.) grain*=.62;
  vec3 n=normalize(smooth_-(grain-smooth_*dot(grain,smooth_)));
  float facing=clamp(dot(-v,n),0.,1.);

  // Old ice pressed clear is blue; ice full of air is nearly white. Each year's snow left a band.
  float year=high*3.4+(broad.w-.5)*1.3;
  float band=(1.-smoothstep(.02,.30,abs(fract(year)-.5)))*step(.62,fract(sin(floor(year)*12.9898)*43758.5453));
  vec3 white=mix(vec3(.80,.87,.92),vec3(.93,.95,.965),snowy);
  vec3 wall=mix(vec3(.56,.72,.81),vec3(.86,.915,.945),smoothstep(.20,.62,middle.w*.7+fine.w*.3));
  wall=mix(wall,vec3(.34,.58,.72),band*.5);
  vec3 washed=mix(vec3(.34,.57,.68),vec3(.68,.84,.90),middle.w*.75+fine.w*.25);
  vec3 core=mix(vec3(.10,.46,.66),vec3(.55,.83,.92),smoothstep(.2,.85,middle.w*.55+fine.w*.45));
  core=mix(core,vec3(.80,.91,.955),(1.-smoothstep(.05,.55,deep))*.6);
  vec3 color=mix(mix(mix(washed,wall,dry),white,snowy),core,fresh);
  // Light that gets into a crack comes out again blue.
  float into=smoothstep(.45,.95,crack+(fine.w-.5)*.2)*(1.-snowy*.7);
  // Compression exposes blue laminae in newly calved faces. Keep them in the ice's own coordinates.
  float fold=high*8.5+1.7*broad.w+.42*middle.w+.13*fine.w;
  float strata=1.-smoothstep(.018,.15,abs(fract(fold)-.5));
  float exposed=(1.-snowy)*max(fresh,.32+.68*into);
  color*=mix(vec3(1.),vec3(.31,.61,.79),into);
  color*=1.-vec3(.48,.25,.12)*strata*exposed;
  vec3 shut=pow(vec3(open),vec3(1.75,1.2,.95));

  float sun=sunAt(point+smooth_*.035);
  if(down<0.){
    float straight=dot(n,SUN);
    vec3 c=color*SUNLIGHT*max(0.,straight)*sun;
    // Snow passes light on under its skin, so its shaded side near the edge of the light is not black but blue.
    c+=color*vec3(.12,.25,.36)*smoothstep(-.55,.35,straight)*(.35+.65*sun)*mix(1.,.55,fresh);
    vec3 sky=mix(vec3(.10,.19,.24),SKYLIGHT*1.12,.5+.5*n.y)+vec3(.10,.09,.075)*max(0.,dot(n.xz,SUN.xz));
    c+=color*sky*shut;
    c+=vec3(.02,.13,.21)*(1.-snowy)*(thin*.5+into*.35)*(.3+.7*open);
    float back=max(0.,dot(-smooth_,SUN));
    float transmitted=thin*(.24+.76*back)*(.32+.68*open)*(1.-.78*snowy);
    c+=vec3(.038,.32,.42)*transmitted*(.55+.45*middle.w);
    float wet=1.-smoothstep(.03,.17,-down+(fine.w-.5)*.10);
    float gloss=mix(mix(.35,.9,fresh),.06,snowy);
    gloss=max(gloss,wet);
    c=mix(c,c*vec3(.50,.70,.80),wet*.8);
    vec3 r=reflect(v,n);
    c+=gloss*(mirror(facing)*skyAt(r)*open+SUNLIGHT*sun*(.55*pow(max(0.,dot(r,SUN)),60.)+.10*pow(max(0.,dot(r,SUN)),9.)));
    // The swash: a broken white line where waves work at the ice.
    float swash=(1.-smoothstep(0.,.045,abs(down+.012)-.022*fine.w))*smoothstep(.38,.62,middle.w*.6+fine.w*.4);
    return mix(c,(SUNLIGHT*.34*(.35+.65*sun)+SKYLIGHT*.8),swash*.75);
  }
  vec3 reaching=exp(-down*SINKS*vec3(.62,.80,.95));
  float straight=max(0.,dot(n,BENT));
  float net=gathered(point,down)*exp(-down*.58);
  vec3 pale=mix(color,vec3(.78,.88,.92),.35)*(.72+.5*middle.w);
  vec3 c=pale*reaching*SUNLIGHT*straight*sun*(.54+1.72*net);
  c+=pale*reaching*mix(vec3(.05,.12,.17),vec3(.33,.52,.66),.5+.5*n.y)*shut;
  c+=vec3(.005,.135,.185)*exp(-down*.42)*(.18+.78*thin+.47*into)*(.35+.65*open);
  return c;
}
`;

/** Ice from outside. Under water, the sea between dims it and glows in front of it. */
export const ICE_FRAGMENT = `${HEAD}${WAVES}${ICE}${SHOWN}${THROUGH}
uniform vec3 eye;
uniform int way;
uniform sampler2D shafts;
uniform vec2 share;
out vec4 result;
void main(){
  vec3 far=HALF-abs(point);
  float room=min(far.x,min(far.y,far.z));
  if(room<0.) discard;
  float down=surfaceAt(point.xz)-point.y;
  if(way==${MIRRORED}){
    if(down>.03) discard;
    result=vec4(sqrt(lit(normalize(point-vec3(eye.x,2.*SEA-eye.y,eye.z)),min(down,-.02))*.25),1.);
    return;
  }
  vec3 d=normalize(point-eye);
  if(way==${SUNK}){
    if(down<-.03) discard;
    down=max(down,.001);
    vec3 c=lit(d,down);
    vec2 run=point.xz-eye.xz;
    float s=length(run)/length(point-eye)/1.333,most=down/sqrt(1.-s*s);
    vec3 clear=exp(-most*SINKS);
    // Looking down through moving water, more of the sea's own blue gets into the sight of it.
    vec3 veil=exp(-(most+.30)*vec3(1.35,.44,.27));
    result=vec4(sqrt((c*clear*veil*.85+glowAt(down*.5)*(1.-clear*veil)*1.1)*.25),1.);
    return;
  }
  vec3 c=lit(d,down);
  if(down>0.){
    vec2 span=through(eye,d);
    vec3 from=eye+d*span.x;
    vec3 clear=exp(-max(0.,length(point-eye)-span.x)*SINKS);
    float beams=texture(shafts,gl_FragCoord.xy*share).r;
    c=c*clear+glowAt(SEA-(from.y+point.y)*.5)*beams*(1.-clear);
  }
  result=vec4(shown(c),1.);
}`;

/** Ice from inside, seen only where the box's side saws through it: the cut, drawn where sight goes into the box. */
export const CUT_FRAGMENT = `${HEAD}${WAVES}${ICE}${SHOWN}${THROUGH}
uniform vec3 eye;
uniform vec4 place;
uniform vec3 heart;
out vec4 result;
void main(){
  if(any(greaterThan(abs(point),vec3(HALF)))) discard;
  vec3 d=normalize(point-eye);
  vec3 at=eye+d*through(eye,d).x,b=(at-place.xyz)*turn+heart;
  float into=smoothstep(0.,1.5,length(point-at)),down=surfaceAt(at.xz)-at.y;
  vec4 broad=bump(b*.19),fine=bump(b*1.3);
  float high=dot(snow.xyz,b)-snow.w,year=high+(broad.w-.5)*.22;
  // Layers as uneven as the winters that laid them.
  float band=textureLod(noise,vec3(.37,year*.42,.11),0.).w*.6+textureLod(noise,vec3(.83,year*1.7,.52),0.).w*.4;
  vec3 c=mix(vec3(.24,.55,.70),vec3(.030,.19,.36),into);
  c=mix(c,vec3(.46,.72,.82),smoothstep(.46,.70,band)*.42)*(.72+.34*band+.22*fine.w);
  // Bubbles, trapped in threads.
  c+=vec3(.20,.26,.28)*smoothstep(.70,.86,fine.w)*(1.-into*.6);
  c*=down<0.?1.05:.30+.62*exp(-down*.5);
  result=vec4(shown(c),1.);
}`;

/** How much of the sun's light the water along each line of sight holds, against water in the open: beams, and the berg's own shade. */
export const SHAFTS_FRAGMENT = `${HEAD}${WAVES}${LIGHT}${THROUGH}
uniform vec3 toward;
uniform vec3 right;
uniform vec3 up;
uniform vec3 eye;
uniform vec4 window;
uniform vec2 size;
out vec4 result;
void main(){
  vec2 q=(gl_FragCoord.xy/size*2.-1.-window.zw)/window.xy;
  vec3 d=normalize(right*q.x+up*q.y-toward);
  vec2 span=through(eye,d);
  float from=span.x,to=span.y;
  if(d.y>1e-4) to=min(to,(SEA-eye.y)/d.y); else from=max(from,(SEA-eye.y)/d.y);
  if(from>=to){ result=vec4(1.); return; }
  to=min(to,from+7.);
  float stride=(to-from)/14.,off=fract(52.982919*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  vec2 sum=vec2(0.,1e-4);
  for(int i=0;i<14;i++){
    float t=(float(i)+off)*stride;
    vec3 p=eye+d*(from+t);
    float down=SEA-p.y,weight=exp(-t*.30-down*.34);
    vec2 beam=p.xz+BENT.xz/BENT.y*down;
    float shaft=smoothstep(.32,.73,textureLod(noise,vec3(beam*.27,seconds*.012),1.).w);
    sum+=vec2(texture(sunlit,sunSeen(p))*(.39+1.48*shaft*exp(-down*.26)),1.)*weight;
  }
  result=vec4(vec3(.36+.64*sum.x/sum.y),1.);
}`;

/** The box's near sides. */
export const SIDES_VERTEX = `${HEAD}${CAMERA}
uniform vec3 eye;
out vec3 point;
flat out vec3 face;
void main(){
  int side=gl_VertexID/6,axis=side%3;
  float out_=side<3?1.:-1.;
  int k=gl_VertexID%6;
  vec2 q=vec2(k==1||k==2||k==4?1.:-1.,k==2||k==4||k==5?1.:-1.);
  vec3 n=vec3(0.);
  n[axis]=out_;
  point=n;
  point[(axis+1)%3]=q.x; point[(axis+2)%3]=q.y;
  point*=HALF;
  face=n;
  gl_Position=dot(eye,n)>HALF?seen(point):vec4(2.,2.,2.,1.);
}`;

/** What is seen through the box's sides where there is no ice: mist through the air, and the sea's own light. */
export const SIDES_FRAGMENT = `${HEAD}${WAVES}${LIGHT}${SHOWN}${THROUGH}
uniform vec3 eye;
uniform sampler2D shafts;
uniform sampler2D mist;
uniform vec2 share;
uniform vec4 frame;
uniform float px;
in vec3 point;
flat in vec3 face;
out vec4 result;
float inkAt(vec3 p,float px){
  vec3 a=abs(p);
  float most=max(a.x,max(a.y,a.z)),least=min(a.x,min(a.y,a.z));
  return 1.-smoothstep(.3*px,1.4*px,HALF-(a.x+a.y+a.z-most-least));
}
void main(){
  vec3 d=normalize(point-eye);
  float most=through(eye,d).y-length(point-eye);
  float up_=point.y-SEA,under=face.y>.5||up_>.75?0.:up_<-.75?1.:clamp((surfaceAt(point.xz)-point.y)/px+.5,0.,1.);
  vec3 c=vec3(0.);
  if(under<1.) c=mix(textureLod(mist,frame.xy+gl_FragCoord.xy*frame.zw,0.).rgb,vec3(.84,.91,.95),inkAt(point+d*most,px)*.30);
  if(under>0.){
    bool roof=d.y>1e-4&&(SEA-point.y)/d.y<most;
    if(roof) most=max(0.,(SEA-point.y)/d.y);
    vec3 at=point+d*most,clear=exp(-most*SINKS);
    float beams=textureLod(shafts,gl_FragCoord.xy*share,0.).r;
    vec3 far=roof?vec3(.07,.32,.40):glowAt(SEA-at.y)*.55;
    if(!roof) far=mix(far,vec3(.50,.68,.78),inkAt(at,px*1.4)*.34*exp(-max(0.,SEA-at.y)*.1));
    vec3 water=far*clear+glowAt(SEA-(point.y+at.y)*.5)*beams*(1.-clear);
    c=mix(c,shown(water*(1.-FILM)+vec3(.12,.17,.21)*FILM),under);
  }
  result=vec4(c,1.);
}`;

export const SEA_VERTEX = `${HEAD}${CAMERA}${WAVES}
out vec3 point;
out vec2 slope;
void main(){
  vec2 q=vec2(gl_VertexID>>1,gl_InstanceID+(gl_VertexID&1))/${float(SQUARES)}*2.-1.;
  vec2 p=q*HALF;
  const float e=.09;
  slope=vec2(surfaceAt(p+vec2(e,0.))-surfaceAt(p-vec2(e,0.)),surfaceAt(p+vec2(0.,e))-surfaceAt(p-vec2(0.,e)))/(2.*e);
  point=vec3(p.x,surfaceAt(p),p.y);
  gl_Position=seen(point);
}`;

/** The sea's surface: sky and ice mirrored in it, the ice and deep water under it, and foam. */
export const SEA_FRAGMENT = `${HEAD}${WAVES}${LIGHT}${SHOWN}
uniform vec3 eye;
uniform vec3 right;
uniform sampler2D mirrored;
uniform sampler2D sunk;
uniform vec2 share;
in vec3 point;
in vec2 slope;
out vec4 result;
void main(){
  vec3 d=normalize(point-eye);
  vec2 p=point.xz;
  // Ripples on ripples, each running its own way; those too fine to see blur into the noise's smaller levels.
  vec4 a=bump(vec3(p*.21+vec2(.016,.010)*seconds,seconds*.017)),b=bump(vec3(p.yx*.57-vec2(.021,.013)*seconds,seconds*.028+.5)),c=bump(vec3(p*1.45+vec2(-.03,.026)*seconds,seconds*.05));
  float gust=smoothstep(.3,.7,texture(noise,vec3(p*.045+.01*seconds,.3)).w);
  vec2 ripple=(a.xy*.16+b.yx*.15+c.xy*.13)*(.55+.75*gust);
  vec3 n=normalize(vec3(-slope.x-ripple.x,1.,-slope.y-ripple.y));
  vec2 at=gl_FragCoord.xy*share;
  if(dot(d,n)>-.012) n=normalize(n-d*(dot(d,n)+.012));
  float f=mirror(dot(-d,n));
  vec3 r=reflect(d,n);
  r.y=abs(r.y);
  float sun=sunAt(point+vec3(0.,.02,0.));

  // The mirrored ice wavers across, and is drawn out toward whoever looks.
  vec2 push=vec2(dot(n.xz,right.xz)*.055,-dot(n.xz,d.xz)*.17);
  vec4 ice=vec4(0.);
  for(int i=0;i<3;i++) ice+=textureLod(mirrored,at+push*(.6+.4*float(i))+vec2(0.,(float(i)-1.)*.008),0.)/3.;
  ice.rgb*=ice.rgb*4.;
  vec3 sky=skyAt(r)*(.55+.45*sun);
  vec3 over=mix(sky,ice.rgb/max(ice.a*ice.a,1e-3),ice.a);

  vec2 sway=vec2(dot(n.xz,right.xz)*.035,dot(n.xz,d.xz)*.03);
  vec4 low=textureLod(sunk,at+sway,0.);
  low.rgb*=low.rgb*4./max(low.a*low.a,1e-3);
  float crest=smoothstep(-.03,.10,point.y-SEA+(a.w-.5)*.12);
  vec3 deep=mix(vec3(.003,.022,.038),vec3(.010,.066,.088),crest)*(.45+.75*sun);
  vec3 under=mix(deep,low.rgb,low.a*.94);
  vec3 total=under*(1.-f)+over*f;
  total+=SUNLIGHT*sun*(1.4*pow(max(0.,dot(r,SUN)),420.)+.06*pow(max(0.,dot(r,SUN)),24.));

  float churned=seaAt(p).g,froth=b.w*.55+c.w*.45;
  float foam=smoothstep(.80-churned*.62,.93-churned*.48,froth)*smoothstep(.02,.22,churned);
  // Breaking crests collect streaks of bubbles only where the moving ice stirred the surface.
  float crestFoam=smoothstep(.07,.35,churned)*smoothstep(.035,.19,length(slope));
  foam=max(foam,crestFoam*smoothstep(.33,.68,c.w*.7+a.w*.3));
  total=mix(total,SUNLIGHT*.30*(.25+.75*sun)+SKYLIGHT*.72,foam*.92);
  result=vec4(shown(total),1.);
}`;

/** A bright line along the top of the sea where the box's near sides cut it, with a little of its light under. */
export const RIM_VERTEX = `${HEAD}${CAMERA}${WAVES}
uniform vec3 eye;
uniform float px;
out float depth;
out float strength;
void main(){
  float along=float(gl_VertexID>>1)/${float(SQUARES)}*2.-1.;
  int axis=(gl_InstanceID&1)*2;
  float out_=gl_InstanceID<2?1.:-1.;
  vec3 p=vec3(along*HALF);
  p[axis]=out_*HALF;
  bool low=(gl_VertexID&1)==1;
  p.y=surfaceAt(p.xz)+(low?-9.*px:1.*px);
  depth=low?9.:-1.;
  float facing=eye[axis]*out_/HALF-1.;
  strength=smoothstep(0.,.8,facing);
  gl_Position=facing>0.?seen(p):vec4(2.,2.,2.,1.);
}`;

export const RIM_FRAGMENT = `${HEAD}
in float depth;
in float strength;
out vec4 result;
void main(){
  float line=clamp(1.4-abs(depth-.4),0.,1.)*.62+.16*exp(-max(0.,depth)*.42);
  result=vec4(vec3(.86,.96,.985),1.)*min(1.,line)*strength;
}`;

/** The mist behind it all, as shown, and so with no more to work out. */
export const MIST_FRAGMENT = `${HEAD}${SHOWN}
out vec4 result;
// The card's own color, which the mist has thinned to before the picture ends, so it has no edge. --ground, for .sea in MeasuredBoxes.module.css, gives it as shown.
const vec3 GROUND=vec3(.05602,.08612,.11148);
void main(){
  vec2 at=gl_FragCoord.xy/128.;
  vec2 edge=smoothstep(vec2(0.),vec2(.3,.24),.5-abs(at-.5)),off=(at-vec2(.5,.66))/vec2(.33,.25);
  result=vec4(shown(mix(GROUND,vec3(.120,.172,.212),exp(-dot(off,off))*edge.x*edge.y)),1.);
}`;

/** The mist, with the box's picture over it and a grain too fine to see that keeps it from banding. */
export const LAY_FRAGMENT = `${HEAD}
uniform sampler2D picture;
uniform sampler2D mist;
uniform vec4 frame;
uniform vec2 used;
uniform vec2 size;
out vec4 result;
float bright(vec4 c){ return dot(c.rgb,vec3(.3,.59,.11))+c.a*.2; }
// Where light and dark meet in a jagged line, looks along that line and blends what it finds.
vec4 smoothed(vec2 at){
  vec2 e=1./vec2(textureSize(picture,0));
  vec4 here=textureLod(picture,at,0.);
  float a=bright(textureLod(picture,at+e*vec2(-.5,-.5),0.)),b=bright(textureLod(picture,at+e*vec2(.5,-.5),0.));
  float c=bright(textureLod(picture,at+e*vec2(-.5,.5),0.)),d=bright(textureLod(picture,at+e*vec2(.5,.5),0.)),m=bright(here);
  float least=min(m,min(min(a,b),min(c,d))),most=max(m,max(max(a,b),max(c,d)));
  if(most-least<max(.022,most*.07)) return here;
  vec2 way=vec2(c+d-a-b,a+c-b-d);
  way=clamp(way/(min(abs(way.x),abs(way.y))+max((a+b+c+d)*.03,.008)),-8.,8.)*e;
  vec4 near=.5*(textureLod(picture,at-way/6.,0.)+textureLod(picture,at+way/6.,0.));
  vec4 wide=.5*near+.25*(textureLod(picture,at-way*.5,0.)+textureLod(picture,at+way*.5,0.));
  float w=bright(wide);
  return w<least||w>most?near:wide;
}
void main(){
  vec2 at=(gl_FragCoord.xy-frame.xy)*frame.zw;
  vec4 over=all(greaterThan(at,vec2(0.)))&&all(lessThan(at,used))?smoothed(at):vec4(0.);
  vec3 c=over.rgb;
  if(over.a<1.) c+=textureLod(mist,gl_FragCoord.xy/size,0.).rgb*(1.-over.a);
  float grain=fract(52.982919*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  result=vec4(c+grain/255.,1.);
}`;
