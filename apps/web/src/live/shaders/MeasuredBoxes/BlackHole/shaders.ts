import { CAMERA_DISTANCE, COLUMNS, CRITICAL, HALF_ROWS, MOST_SWEPT, WIDEST } from "./geodesic";
import { INNER_SPIN, PULL, SWALLOWED } from "./star";

/** The disc is worked out on a map of angle by log radius, whose cells are square everywhere in the disc. */
export const MAP_NEAR = 1.2;
export const MAP_FAR = 16;
export const MAP_WIDTH = 1536;
export const MAP_HEIGHT = Math.round((MAP_WIDTH * Math.log(MAP_FAR / MAP_NEAR)) / (2 * Math.PI));
export const LIGHT_WIDTH = MAP_WIDTH / 2;
export const LIGHT_HEIGHT = Math.round(MAP_HEIGHT / 2);
export const NOISE_WIDTH = 2048;
export const NOISE_HEIGHT = 1024;
/** No gas reaches further out than this. */
export const DISC_EDGE = 13.4;
/** Stars at once, each with a second image. */
export const MOST_BODIES = 8;

const float = (value: number) => (Number.isInteger(value) ? `${value}.` : `${value}`);

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
const float TAU=6.28318530718;
const float NEAR=${float(MAP_NEAR)};
const float SPAN=${float(Math.log(MAP_FAR / MAP_NEAR))};
`;

/** The traced picture is kept squeezed under 1, so blending a white-hot pixel with a black one gives a smooth edge, not a stair. */
const SQUEEZE = `
vec3 squeeze(vec3 c){ return c/(1.+max(c.r,max(c.g,c.b))); }
vec3 release(vec3 c){ return c/max(.004,1.-max(c.r,max(c.g,c.b))); }
`;

/** Tileable noise. R: long filaments. G: billows. B: broad drifts. A: fine grain. */
export const NOISE_FRAGMENT = `${HEAD}
out vec4 result;
vec2 hash(vec2 p,float seed){
  uvec3 q=uvec3(ivec3(ivec2(p),int(seed)))*uvec3(1597334673u,3812015801u,2798796415u);
  uint n=(q.x^q.y^q.z)*1597334673u;
  n^=n>>15; n*=2246822519u; n^=n>>13;
  float a=float(n)*(TAU/4294967295.);
  return vec2(cos(a),sin(a));
}
float grad(vec2 p,vec2 period,float seed){
  vec2 i=floor(p),f=p-i;
  vec2 u=f*f*f*(f*(f*6.-15.)+10.);
  vec2 o=vec2(0.,1.);
  float a=dot(hash(mod(i,period),seed),f);
  float b=dot(hash(mod(i+o.yx,period),seed),f-o.yx);
  float c=dot(hash(mod(i+o.xy,period),seed),f-o.xy);
  float d=dot(hash(mod(i+o.yy,period),seed),f-o.yy);
  return 1.41*mix(mix(a,b,u.x),mix(c,d,u.x),u.y);
}
float fbm(vec2 uv,vec2 cells,float seed,float keep){
  float sum=0.,weight=.5;
  for(int i=0;i<6;i++){
    sum+=weight*grad(uv*cells,cells,seed+float(i));
    cells*=2.; weight*=keep;
  }
  return sum;
}
float billow(vec2 uv,vec2 cells,float seed){
  float sum=0.,weight=.5;
  for(int i=0;i<6;i++){
    sum+=weight*abs(grad(uv*cells,cells,seed+float(i)));
    cells*=2.; weight*=.55;
  }
  return sum;
}
void main(){
  vec2 uv=gl_FragCoord.xy/vec2(${NOISE_WIDTH}.,${NOISE_HEIGHT}.);
  vec2 warp=vec2(fbm(uv,vec2(6.,4.),31.,.5),fbm(uv,vec2(6.,4.),47.,.5));
  vec2 bent=uv+warp*vec2(.05,.05);
  float threads=.5+.9*fbm(bent,vec2(7.,22.),3.,.62);
  float clouds=1.-1.9*billow(uv+warp*.035,vec2(18.,9.),71.);
  float drifts=.5+.9*fbm(uv,vec2(4.,3.),113.,.5);
  // Thin shear layers follow the same warped streamlines as the larger filaments.
  float fine=.5+.78*fbm(bent,vec2(14.,96.),151.,.69)+.32*grad(bent*vec2(26.,185.),vec2(26.,185.),211.);
  result=vec4(threads,clouds,drifts,fine);
}`;

/** The gas now. R: density. G: how hot it is, in kelvin. A: how far it stands off the plane. */
export const GAS_FRAGMENT = `${HEAD}
uniform sampler2D noise;
uniform float seconds;
out vec4 result;
const float LIFE=10.;
void main(){
  vec2 uv=gl_FragCoord.xy/vec2(${MAP_WIDTH}.,${MAP_HEIGHT}.);
  float r=NEAR*exp(uv.y*SPAN);
  float spin=${float(INNER_SPIN)}*pow(3./r,1.5);
  // Each orbit is faster than the one outside it, so a pattern winds up. Three, each dying before it is wound too tight, overlap.
  vec4 sum=vec4(0.);
  for(int i=0;i<3;i++){
    float turn=seconds/LIFE+float(i)/3.;
    float age=fract(turn);
    float seed=floor(turn)*3.+float(i);
    float wave=sin(age*3.14159265);
    vec2 at=vec2(uv.x-spin*(age-.35)*LIFE/TAU,uv.y)+fract(seed*vec2(.618034,.414214));
    float wind=1.5*spin*abs(age-.35)*LIFE;
    // Blurred to the longer way one cell of the map reaches across the noise: along the orbit, or outward and wound round it.
    float lod=.5*log2(max(${float((NOISE_WIDTH / MAP_WIDTH) ** 2)},wind*wind*${float((0.35 * NOISE_WIDTH) ** 2 / MAP_WIDTH ** 2)}+${float((NOISE_HEIGHT / MAP_HEIGHT) ** 2)}));
    vec4 n=textureLod(noise,at,lod);
    sum+=wave*wave*(n-.5);
  }
  vec4 n=.5+sum*.9428;
  float ragged=r+(n.b-.5)*7.5+(n.g-.5)*3.;
  float body=smoothstep(2.35,3.5,r+(n.r-.5)*.9)*(1.-smoothstep(9.4,13.,ragged));
  float outer=smoothstep(4.5,9.5,r);
  float lanes=smoothstep(.34,.68,n.r*.52+n.a*.48);
  float clouds=smoothstep(.32,.70,n.g*.70+n.b*.30+(n.a-.5)*.42);
  float density=body*mix(.08+1.7*lanes*lanes,.03+1.9*clouds*(.4+.8*lanes)*(.3+1.1*smoothstep(.34,.62,n.b)),outer);
  float seam=smoothstep(.42,.68,n.a+.16*(n.r-.5));
  density*=.78+.48*seam;
  float warmth=.79+.32*lanes+.17*(n.a-.5)+.065*seam;
  float height=mix(.022,.105,outer)*(.3+1.2*mix(lanes*.8,clouds,outer))*sqrt(body);
  result=vec4(density,5250.*pow(3./r,.66)*warmth,0.,height);
}`;

/** How much of the glow from the middle skims over the gas to light each place. */
export const LIGHT_FRAGMENT = `${HEAD}
uniform sampler2D gas;
out vec4 result;
void main(){
  vec2 uv=gl_FragCoord.xy/vec2(${LIGHT_WIDTH}.,${LIGHT_HEIGHT}.);
  float r=NEAR*exp(uv.y*SPAN);
  float top=textureLod(gas,uv,2.).a*r;
  float open=1.;
  float from=log(3.4/NEAR)/SPAN;
  for(int i=1;i<=14;i++){
    float y=mix(uv.y,from,pow(float(i)/15.,1.5));
    float s=NEAR*exp(y*SPAN);
    vec4 g=textureLod(gas,vec2(uv.x,y),2.);
    float ray=mix(.75,top,clamp((s-3.)/max(.01,r-3.),0.,1.));
    open*=1.-.55*smoothstep(-.02,.16,g.a*s-ray)*min(1.,g.r);
  }
  // A slope that rises outward faces the glow; one that falls away from it is dark.
  float lift=textureLod(gas,uv+vec2(0.,.006),1.).a-textureLod(gas,uv-vec2(0.,.006),1.).a;
  float facing=clamp(.5+17.*lift,.06,1.9);
  result=vec4(30./(r*r)*(.05+1.5*open*facing),0.,0.,1.);
}`;

export const ROW = 64;
export const ORBIT_FRAGMENT = `#version 300 es
precision highp float;
uniform highp sampler2D state;
uniform float since;
uniform float stepSize;
uniform int steps;
out vec4 moved;
const float pull=${float(PULL)};
void main(){
  vec4 grain=texelFetch(state,ivec2(gl_FragCoord.xy),0);
  vec2 p=grain.xy,v=grain.zw;
  moved=vec4(0.);
  if(dot(p,p)<1.) return;
  for(int i=0;i<steps;i++){
    float rr=dot(p,p),r=sqrt(rr);
    float h=p.y*v.x-p.x*v.y;
    v-=p*(stepSize*pull/(rr*r))*(1.+1.5*h*h/(pull*rr));
    float settling=clamp((since+float(i+1)*stepSize-2.)/9.,0.,1.);
    if(settling>0.){
      float drag=1.-exp(-settling*(rr<144.?.9:.315)*stepSize);
      vec2 orbit=(vec2(p.y,-p.x)-p*.045)*(sqrt(pull/max(1.6,r-1.5))/r);
      v=mix(v,orbit,drag);
    }
    p+=v*stepSize;
    if(dot(p,p)<${float(SWALLOWED ** 2)}) return;
  }
  moved=vec4(p,v);
}`;

export const GRAIN_VERTEX = `#version 300 es
layout(location=0) in vec2 position;
layout(location=1) in float alive;
uniform highp sampler2D state;
uniform bool resident;
uniform float glow;
uniform float size;
out float bright;
const float TAU=6.28318530718;
void main(){
  vec2 place=resident?texelFetch(state,ivec2(gl_VertexID%${ROW},gl_VertexID/${ROW}),0).xy:position;
  if((resident && dot(place,place)<1.)||(!resident && alive==0.)){
    gl_Position=vec4(2.,2.,2.,1.);
    gl_PointSize=1.;
    bright=0.;
    return;
  }
  float r=length(place);
  float x=fract(atan(place.x,place.y)/TAU);
  // A grain by the seam is drawn on both sides of it.
  if(gl_InstanceID==1) x+=x<.5?1.:-1.;
  float y=log(max(r,1.01)/${float(MAP_NEAR)})/${float(Math.log(MAP_FAR / MAP_NEAR))};
  float pixels=max(3.,${float(MAP_WIDTH / (2 * Math.PI))}*size/r);
  bool shown=abs(x-.5)<.5+pixels/${MAP_WIDTH}.;
  gl_Position=shown?vec4(x*2.-1.,y*2.-1.,0.,1.):vec4(2.,2.,2.,1.);
  gl_PointSize=pixels;
  // The same light, spread over however many cells the grain covers here.
  bright=glow/(size*size)*(1.-smoothstep(13.,15.6,r));
}`;

export const GRAIN_FRAGMENT = `#version 300 es
precision highp float;
in float bright;
out vec4 result;
void main(){
  vec2 p=gl_PointCoord*2.-1.;
  float fall=max(0.,1.-dot(p,p));
  result=vec4(bright*fall*fall*(.68+.64*fall*fall),0.,0.,1.);
}`;

/** Follows each pixel's light back from the camera to every place it crosses the disc. */
export const TRACE_FRAGMENT = `${HEAD}${SQUEEZE}uniform sampler2D paths;
uniform sampler2D spans;
uniform sampler2D gas;
uniform sampler2D light;
uniform sampler2D thread;
uniform vec2 center;
uniform float scale;
uniform vec3 toward;
uniform vec3 right;
uniform vec3 up;
uniform float flare;
uniform vec4 bodies[${MOST_BODIES}];
uniform vec4 stretch[${MOST_BODIES}];
uniform int bodyCount;
uniform bool torn;
// How far up the map torn stars' grains lie: the middle, and how far either side of it.
uniform vec2 band;
// Seconds since the gas was mapped.
uniform float since;
// Where in its pixel each ray goes this frame, and how far along a step it starts. Both change every frame, and the frames are blended.
uniform vec2 nudge;
uniform float phase;
layout(location=0) out vec4 result;
layout(location=1) out vec4 depth;
const float PI=3.14159265359;
const float D=${float(CAMERA_DISTANCE)};
const float CRITICAL=${float(CRITICAL)};
const float OUT=${float(DISC_EDGE)};
// No gas stands further off the plane than this, as a share of its distance out.
const float CONE=.16;
// Cells of the gas map to a radian.
const float CELLS=${float(MAP_WIDTH / (2 * Math.PI))};

float rowOf(float b){
  float t=b<CRITICAL
    ?(1.-pow(max(0.,1.-b/CRITICAL),1./3.))*${float(HALF_ROWS - 1)}
    :${float(HALF_ROWS)}+pow((b-CRITICAL)/${float(WIDEST - CRITICAL)},1./3.)*${float(HALF_ROWS - 1)};
  return (t+.5)/${float(HALF_ROWS * 2)};
}
float inverseRadius(float swept,float row){
  return textureLod(paths,vec2((swept*${float((COLUMNS - 1) / MOST_SWEPT)}+.5)/${float(COLUMNS)},row),0.).r;
}
// What a black body gives off at red, green and blue. Shifting its light by g is the same as heating it by g, brightness and all.
vec3 planck(float kelvin){
  vec3 wave=vec3(.612,.549,.464);
  return 4.52/(wave*wave*wave*wave*wave*(exp(14388./(wave*max(kelvin,600.)))-1.));
}
// How dense a layer of thickness h is between two heights, against its middle. Summed exactly, so no step shows.
float within(float from,float to,float h){
  vec2 x=vec2(from,to)/h;
  if(abs(to-from)<=.0004){ float m=.5*(x.x+x.y); return .5/pow(1.+m*m,1.5); }
  vec2 below=x/sqrt(1.+x*x);
  return max(0.,.5*(below.y-below.x)*h/(to-from));
}
// The outer gas stands in clouds. What is read at a height leans over as it rises, so no two heights match; the light on them must lean alike.
vec2 leaning(vec2 uv,float y){ return uv+vec2(-.3,.06)*y; }
// Its top is softened by how much height a step covers, so a step that straddles it does not show.
float cloudAt(vec4 g,float y,float dy){
  float h=max(g.a,.004),soft=.4*abs(dy)/h;
  return g.r*(1.-smoothstep(.55-soft,1.+soft,abs(y)/h));
}

// The direction a turn on from another, given that one and the one a quarter round from it. Cheaper than sin and cos, and good to a few millionths up to a quarter turn.
vec3 wayAt(vec3 from,vec3 quarter,float turn){
  float t=turn*turn;
  float s=turn*(1.+t*(-1./6.+t*(1./120.+t*(-1./5040.+t/362880.))));
  float c=1.+t*(-.5+t*(1./24.+t*(-1./720.+t*(1./40320.-t/3628800.))));
  return from*c+quarter*s;
}
// Which way a direction points across the plane, in turns.
float turnOf(vec2 way){
  vec2 a=abs(way);
  float t=min(a.x,a.y)/max(max(a.x,a.y),1e-6),s=t*t;
  float turn=t*(.1591313+s*(-.0525378+s*(.0285588+s*(-.0134006+s*.0032499))));
  if(a.x>a.y) turn=.25-turn;
  if(way.y<0.) turn=.5-turn;
  return way.x<0.?-turn:turn;
}

struct Sight { vec3 color; float clear; float at; float by; };

// Takes a share of the usual steps, starting a part of a step early, so several looks at a pixel fall between one another's steps.
Sight look(vec2 q,float share,float ahead){
  Sight s=Sight(vec3(0.),1.,0.,0.);
  float tangent=max(length(q),1e-5);
  float sine=tangent*inversesqrt(1.+tangent*tangent);
  float b=sine*${float(CAMERA_DISTANCE / Math.sqrt(1 - 1 / CAMERA_DISTANCE))};
  vec3 aside=(right*q.x+up*q.y)/tangent;
  float row=rowOf(b);
  float slope=length(vec2(toward.y,aside.y));
  float node=atan(-toward.y,aside.y);
  if(node<0.) node+=PI;
  float reach=asin(min(1.,CONE/slope));
  float wide=smoothstep(.3,.8,reach);
  float moment=b*cross(toward,aside).y;
  // How many cells a pixel spans at the hole's distance, and how many a step may, both squared.
  float fine=.7*CELLS/(scale*D),rough=CELLS*.2;
  fine*=fine; rough*=rough;
  float warmed=1.+.12*flare,lamp=1.+1.6*flare;
  float lean=asin(sine);
  // Where round the hole it is within the disc's edge.
  vec2 inside=textureLod(spans,vec2(.5,row),0.).rg;
  for(int crossing=0;crossing<3;crossing++){
    float middle=node+float(crossing)*PI;
    float first=max(inside.x,middle-reach);
    float last=min(middle+reach,inside.y);
    if(first>=last) continue;
    // Light that has gone further round is blurred more, so it needs fewer.
    float steps=max(6.,(crossing>0?13.:mix(14.,23.,smoothstep(.1,.4,reach)))*share);
    // A steep ray needs its steps close to the plane, where the inner disc is thin; one that skims needs them evenly along its way.
    float x0=tan(clamp(first+lean,.06,PI-.06)-.5*PI),x1=tan(clamp(last+lean,.06,PI-.06)-.5*PI);
    bool even=last+lean<PI-.06;
    float before=first,uBefore=inverseRadius(first,row);
    if(uBefore>=1.) break;
    // Which way the hole sees the ray cross the plane, and a quarter turn on. The steps go no further than that from it.
    float c0=cos(middle),s0=sin(middle);
    vec3 crossed=toward*c0+aside*s0,onward=aside*c0-toward*s0;
    vec3 wayBefore=wayAt(crossed,onward,first-middle);
    float outBefore=1./clamp(uBefore,.05,1.);
    for(float i=1.-ahead;i<steps+1.;i++){
      float t=min(1.,i/steps);
      float after;
      if(wide>=1.&&even) after=atan(mix(x0,x1,t))+.5*PI-lean;
      else {
        float c=t*2.-1.;
        after=middle+(last-first)*.5*c*(.25+.75*abs(c))+(.5*(first+last)-middle)*abs(c);
        if(wide>0.) after=mix(after,even?atan(mix(x0,x1,t))+.5*PI-lean:mix(first,last,t),wide);
      }
      after=clamp(after,before,last);
      float turned=after-before;
      if(turned<1e-5) continue;
      float uAfter=inverseRadius(after,row);
      vec3 wayAfter=wayAt(crossed,onward,after-middle);
      float outAfter=1./clamp(uAfter,.05,1.);
      float u=.5*(uBefore+uAfter);
      if(u>=1.){ s.clear=0.; break; }
      {
        float r=1./u;
        float dr=outAfter-outBefore;
        float far=dr*dr+r*r*turned*turned,run=sqrt(far);
        vec3 way=wayBefore+wayAfter;
        vec2 uv=vec2(turnOf(way.xz),-log(u*NEAR)/SPAN);
        float y=.5*way.y,dy=wayAfter.y-wayBefore.y;
        // Blurred to whichever is longer, a pixel's reach across the gas or the step just taken along it, so neither skips detail.
        float grazing=min(12.,run/max(.004,abs(dy)*r));
        float reached=D*u+1.;
        float lod=max(0.,.5*log2(max(fine*reached*reached*grazing,rough*far*u*u)))+(crossing>0?float(crossing)*1.35-.65:0.);
        float outer=smoothstep(4.2,7.5,r);
        float gathered=0.,stuff=0.,heat=0.,relief=0.;
        // Closer in than the map goes, its lowest row is what is read.
        if(torn&&abs(max(0.,uv.y)-band.x)<band.y+exp2(lod)*${float(3 / MAP_HEIGHT)}){
          stuff=textureLod(thread,uv,lod).r;
          // The star's stuff keeps to a thread about as deep as it is wide.
          if(stuff>0.) stuff*=.7*run*within(wayBefore.y,wayAfter.y,.3*u);
        }
        // The gas has gone on round since it was mapped, faster the closer in.
        uv.x-=since*${float(INNER_SPIN / (2 * Math.PI))}*3.*u*sqrt(3.*u);
        if(outer<1.){
          vec4 g=textureLod(gas,uv,lod);
          heat=g.g*(1.-outer);
          // Close in, the gas is a thin smooth layer.
          float h=max(.012,g.a);
          gathered=g.r*within(wayBefore.y,wayAfter.y,h)*2.3*run/max(.12,h*r)*(1.-outer);
        }
        vec2 leant=leaning(uv,y);
        if(outer>0.){
          vec4 g=textureLod(gas,leant,lod);
          heat+=g.g*outer;
          float cloud=cloudAt(g,y,dy);
          // Denser toward the middle's light than here means this side is in shade.
          if(cloud>.01){
            float inward=y+.02*sign(y);
            relief=clamp(.42+1.5*(cloud-cloudAt(textureLod(gas,leaning(uv+vec2(0.,-.02),inward),lod+.5),inward,dy)),.05,1.7)*outer;
          }
          gathered+=cloud*run*1.5*outer;
        }
        float dark=gathered+stuff;
        if(dark>=.0005){
          // Nothing orbits as close in as a star's stuff falls, where this would divide by nothing. The gas stays above the limit.
          float shift=sqrt(max(.02,1.-1.5*u))/max(.3,1.+sqrt(.5*u*u*u)*moment);
          vec3 color=gathered*planck(heat*warmed*shift)*(crossing>0?vec3(4.4,3.0,2.0)*1.5:vec3(4.4,3.0,2.0));
          if(relief>0.) color+=gathered*mix(vec3(1.,.46,.17),vec3(1.,.27,.055),smoothstep(5.,12.,r))*lamp*textureLod(light,leant,max(0.,lod-1.)).r*relief*(.3+.7*shift*shift);
          if(stuff>0.) color+=stuff*planck((8650.+950.*smoothstep(.03,.7,stuff))*shift*pow(7./max(r,3.),.3))*vec3(2.1,2.65,3.6);
          float passed=exp(-dark);
          float hid=s.clear*(1.-passed);
          s.color+=hid*color/dark;
          s.at+=hid*.5*(before+after); s.by+=hid;
          s.clear*=passed;
          if(s.clear<.01) break;
        }
      }
      before=after; wayBefore=wayAfter; uBefore=uAfter; outBefore=outAfter;
    }
    if(s.clear<.01) break;
  }
  if(b<CRITICAL){
    // Nothing comes back from the hole itself.
    s.at+=s.clear*2.2; s.by+=s.clear;
    s.clear=0.;
  }
  return s;
}

// The light of a whole star, whose middle may be behind what is seen here.
vec3 shine(vec2 q,vec4 body,vec4 drawn,float seen,float clear){
  vec2 away=q-body.xy;
  float lengthwise=dot(away,drawn.xy);
  // How far out in its own widths, which are longer the way it is drawn out, squared.
  float d2=max(0.,dot(away,away)-lengthwise*lengthwise*drawn.z)*body.z;
  float ball=0.,halo=.02/(1.+d2*1.4);
  if(d2<100.){
    float d=sqrt(d2);
    ball=(1.-smoothstep(.72,1.,d))*(1.1-.45*d2);
    halo+=.055*exp(-1.5*d);
  }
  return body.w*(drawn.w<seen?1.:clear)*(ball*vec3(5.2,6.2,8.4)+halo*vec3(2.6,3.6,6.4));
}

void main(){
  vec2 q=(gl_FragCoord.xy-center)/scale;
  float b=length(q)*D;
  // The light that circles the hole makes a ring thinner than a pixel, so pixels there take four looks.
  int looks=abs(b-CRITICAL-.12)<.3+1.5*D/scale?4:1;
  float part=1./float(looks),share=looks==1?1.:.6;
  // Each pixel starts its steps somewhere else, so they leave no bands across the gas.
  float ahead=fract(phase+52.982919*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  Sight s=Sight(vec3(0.),0.,0.,0.);
  if(b>OUT+1.){ s.clear=1.; looks=0; }
  for(int i=0;i<looks;i++){
    vec2 o=looks==1?nudge:nudge*.5+vec2(float(i&1)-.5,float(i>>1)-.5)*mat2(.5,-.25,.25,.5);
    Sight one=look(q+o/scale,share,fract(ahead+float(i)*part));
    s.color+=part*squeeze(one.color);
    s.clear+=part*one.clear; s.at+=one.at; s.by+=one.by;
  }
  s.color=release(s.color);
  float seen=s.by>.004?s.at/s.by:9.;
  vec3 color=s.color;
  // Written out one by one, since looking a uniform up by a loop's count doubles what this costs.
${Array.from({ length: MOST_BODIES }, (_, i) => `  if(bodyCount>${i}) color+=shine(q,bodies[${i}],stretch[${i}],seen,s.clear);`).join("\n")}
  result=vec4(squeeze(color),s.clear);
  depth=vec4(seen,0.,0.,1.);
}`;

/** Blends this frame's picture into those before it, held to what lies around each pixel now so that nothing leaves a trail. */
export const BLEND_FRAGMENT = `${HEAD}
uniform sampler2D picture;
uniform sampler2D before;
uniform float fresh;
// Nothing moved since the picture before, so all of it holds.
uniform bool still;
out vec4 result;
void main(){
  ivec2 at=ivec2(gl_FragCoord.xy);
  vec4 now=texelFetch(picture,at,0);
  if(fresh>=1.){ result=now; return; }
  if(still){ result=mix(texelFetch(before,at,0),now,fresh); return; }
  vec4 a=texelFetch(picture,at+ivec2(1,0),0),b=texelFetch(picture,at-ivec2(1,0),0),c=texelFetch(picture,at+ivec2(0,1),0),d=texelFetch(picture,at-ivec2(0,1),0);
  vec4 mean=(now+a+b+c+d)*.2,far=abs(now-mean)+abs(a-mean)+abs(b-mean)+abs(c-mean)+abs(d-mean);
  vec4 old=clamp(texelFetch(before,at,0),mean-far,mean+far);
  result=mix(old,now,fresh);
}`;

export const SHRINK_FRAGMENT = `${HEAD}${SQUEEZE}uniform sampler2D picture;
uniform vec2 texel;
uniform bool first;
out vec4 result;
vec3 at(vec2 uv){
  vec3 c=textureLod(picture,uv,0.).rgb;
  if(!first) return c;
  c=release(c);
  // One very bright pixel would flicker as it moves, so its weight is held down on the way in.
  return c/(1.+.12*max(c.r,max(c.g,c.b)));
}
void main(){
  vec2 uv=gl_FragCoord.xy*texel*2.;
  result=vec4(.25*(at(uv+texel*vec2(-1.,-1.))+at(uv+texel*vec2(1.,-1.))+at(uv+texel*vec2(-1.,1.))+at(uv+texel)),1.);
}`;

export const GROW_FRAGMENT = `${HEAD}
uniform sampler2D picture;
uniform vec2 size;
uniform vec2 texel;
uniform float weight;
out vec4 result;
void main(){
  vec2 uv=gl_FragCoord.xy/size;
  vec3 c=vec3(0.);
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++)
    c+=float((2-abs(x))*(2-abs(y)))*textureLod(picture,uv+vec2(x,y)*texel,0.).rgb;
  result=vec4(c*weight/16.,1.);
}`;

export const FINISH_FRAGMENT = `${HEAD}${SQUEEZE}uniform sampler2D picture;
uniform sampler2D blended;
uniform sampler2D glow;
uniform vec2 size;
// The part of the picture that frames are blended in.
uniform vec4 part;
out vec4 result;
void main(){
  vec2 uv=gl_FragCoord.xy/size;
  bool within=all(greaterThan(uv,part.xy))&&all(lessThan(uv,part.zw));
  vec3 image=within?textureLod(blended,uv,0.).rgb:textureLod(picture,uv,0.).rgb;
  // Restore contrast lost to temporal filtering without ringing against the shadow.
  if(within && image.r>.015){
    vec2 px=1./vec2(textureSize(blended,0));
    vec3 nearby=.25*(textureLod(blended,uv+px.xy,0.).rgb+textureLod(blended,uv-px.xy,0.).rgb+
      textureLod(blended,uv+vec2(px.x,-px.y),0.).rgb+textureLod(blended,uv+vec2(-px.x,px.y),0.).rgb);
    image+=.42*clamp(image-nearby,-.38*image,.38*image)*(1.-image.r);
  }
  vec3 c=release(image)+textureLod(glow,uv,0.).rgb*vec3(.052,.046,.042);
  if(max(c.r,max(c.g,c.b))>.0002){
    c*=.56;
    c=c*(2.51*c+.02)/(c*(2.43*c+.59)+.14);
    c=pow(clamp(c,0.,1.),vec3(1./2.2));
  }
  float grain=fract(52.982919*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  result=vec4(c+grain/255.,1.);
}`;

export const STROKE_FRAGMENT = `${HEAD}
uniform sampler2D picture;
uniform sampler2D depth;
uniform vec3 tint;
in float across;
in float bright;
in float mark;
in vec2 uv;
flat in float halfWidth;
out vec4 result;
void main(){
  float cover=clamp(halfWidth+.5-abs(across),0.,1.);
  float hidden=textureLod(depth,uv,0.).r<mark?textureLod(picture,uv,0.).a:1.;
  result=vec4(tint*bright*cover*hidden,1.);
}`;
