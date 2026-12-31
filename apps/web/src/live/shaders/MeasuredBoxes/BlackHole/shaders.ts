import { CAMERA_DISTANCE, COLUMNS, CRITICAL, HALF_ROWS, MOST_SWEPT, WIDEST } from "./geodesic";
import { INNER_SPIN, PULL, SWALLOWED } from "./star";

/** The disc is worked out on a map of angle by log radius, whose cells are square everywhere in the disc. */
const MAP_NEAR = 1.2;
const MAP_FAR = 16;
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

const disc = `
const TAU=6.28318530718;
const NEAR=${float(MAP_NEAR)};
const SPAN=${float(Math.log(MAP_FAR / MAP_NEAR))};
`;

// Compression keeps the white-hot rim from aliasing against the black shadow.
const squeeze = `
fn squeeze(c:vec3f)->vec3f { return c/(1.+max(c.r,max(c.g,c.b))); }
fn release(c:vec3f)->vec3f { return c/max(.004,1.-max(c.r,max(c.g,c.b))); }
`;

/** The traced texture has an upward y axis so the disc, lens table and lensed wires share the same coordinates. */
export const TRACE = disc + squeeze + `
struct Camera {
  toward: vec3f, scale: f32,
  right: vec3f, halfSize: f32,
  up: vec3f, flare: f32,
  bodyCount: f32, torn: f32, since: f32, phase: f32,
  nudge: vec2f,
  bodies: array<vec4f,${MOST_BODIES}>,
  stretch: array<vec4f,${MOST_BODIES}>,
}
@group(0) @binding(0) var<uniform> cam: Camera;
@group(0) @binding(1) var edge: sampler;
@group(0) @binding(2) var ring: sampler;
@group(0) @binding(3) var paths: texture_2d<f32>;
@group(0) @binding(4) var spans: texture_2d<f32>;
@group(0) @binding(5) var gas: texture_2d<f32>;
@group(0) @binding(6) var light: texture_2d<f32>;
@group(0) @binding(7) var debris: texture_2d<f32>;
const PI: f32=3.14159265359;
const D: f32=${float(CAMERA_DISTANCE)};
const CRITICAL: f32=${float(CRITICAL)};
const OUT: f32=${float(DISC_EDGE)};
// No gas stands further off the plane than this, as a share of its distance out.
const CONE: f32=.16;
// Cells of the gas map to a radian.
const CELLS: f32=${float(MAP_WIDTH / (2 * Math.PI))};

fn rowOf(b: f32) -> f32 {
  if(b<CRITICAL){return (.5+(1.-pow(max(0.,1.-b/CRITICAL),1./3.))*${float(HALF_ROWS - 1)} )/${float(HALF_ROWS * 2)};}
  let t=${float(HALF_ROWS)}+pow((b-CRITICAL)/${float(WIDEST - CRITICAL)},1./3.)*${float(HALF_ROWS - 1)};
  return (t+.5)/${float(HALF_ROWS * 2)};
}
fn inverseRadius(swept: f32, row: f32) -> f32 {
  return textureSampleLevel(paths,edge,vec2f((swept*${float((COLUMNS - 1) / MOST_SWEPT)}+.5)/${float(COLUMNS)},row),0.).r;
}
// What a black body gives off at red, green and blue. Shifting its light by g is the same as heating it by g, brightness and all.
fn planck(kelvin: f32) -> vec3f {
  let wave=vec3f(.612,.549,.464);
  return vec3f(4.52)/(wave*wave*wave*wave*wave*(exp(vec3f(14388.)/(wave*max(kelvin,600.)))-vec3f(1.)));
}
// How dense a layer of thickness h is between two heights, against its middle. Summed exactly, so no step shows.
fn within(origin: f32, to: f32, h: f32) -> f32 {
  let x=vec2f(origin,to)/h;
  if(abs(to-origin)<=.0004){ let m=.5*(x.x+x.y); return .5/pow(1.+m*m,1.5); }
  let below=x/sqrt(vec2f(1.)+x*x);
  return max(0.,.5*(below.y-below.x)*h/(to-origin));
}
// The outer gas stands in clouds. What is read at a height leans over as it rises, so no two heights match; the light on them must lean alike.
fn leaning(uv: vec2f, y: f32) -> vec2f { return uv+vec2f(-.3,.06)*y; }
// Its top is softened by how much height a step covers, so a step that straddles it does not show.
fn cloudAt(g: vec4f, y: f32, dy: f32) -> f32 {
  let h=max(g.a,.004); let soft=.4*abs(dy)/h;
  return g.r*(1.-smoothstep(.55-soft,1.+soft,abs(y)/h));
}

// The direction a turn on from another, given that one and the one a quarter round from it. Cheaper than sin and cos, and good to a few millionths up to a quarter turn.
fn wayAt(origin: vec3f, quarter: vec3f, turn: f32) -> vec3f {
  let t=turn*turn;
  let s=turn*(1.+t*(-1./6.+t*(1./120.+t*(-1./5040.+t/362880.))));
  let c=1.+t*(-.5+t*(1./24.+t*(-1./720.+t*(1./40320.-t/3628800.))));
  return origin*c+quarter*s;
}
// Which way a direction points across the plane, in turns.
fn turnOf(way: vec2f) -> f32 {
  let a=abs(way);
  let t=min(a.x,a.y)/max(max(a.x,a.y),1e-6); let s=t*t;
  var turn=t*(.1591313+s*(-.0525378+s*(.0285588+s*(-.0134006+s*.0032499))));
  if(a.x>a.y){ turn=.25-turn; }
  if(way.y<0.){ turn=.5-turn; }
  return select(turn,-turn,way.x<0.);
}

struct Sight { color: vec3f, clear: f32, at: f32, by: f32 }

// Takes a share of the usual steps, starting a part of a step early, so several looks at a pixel fall between one another's steps.
fn look(q: vec2f, share: f32, ahead: f32) -> Sight {
  var s=Sight(vec3f(0.),1.,0.,0.);
  let tangent=max(length(q),1e-5);
  let sine=tangent*inverseSqrt(1.+tangent*tangent);
  let b=sine*${float(CAMERA_DISTANCE / Math.sqrt(1 - 1 / CAMERA_DISTANCE))};
  let aside=(cam.right*q.x+cam.up*q.y)/tangent;
  let row=rowOf(b);
  let slope=length(vec2f(cam.toward.y,aside.y));
  var node=atan2(-cam.toward.y,aside.y);
  if(node<0.){ node+=PI; }
  let reach=asin(min(1.,CONE/slope));
  let wide=smoothstep(.3,.8,reach);
  let moment=b*cross(cam.toward,aside).y;
  // How many cells a pixel spans at the hole's distance, and how many a step may, both squared.
  var fine=.7*CELLS/(cam.scale*D); var rough=CELLS*.2;
  fine*=fine; rough*=rough;
  let warmed=1.+.12*cam.flare; let lamp=1.+1.6*cam.flare;
  let lean=asin(sine);
  // Where round the hole it is within the disc's edge.
  let inside=textureSampleLevel(spans,edge,vec2f(.5,row),0.).rg;
  for(var crossing=0;crossing<3;crossing++){
    let middle=node+f32(crossing)*PI;
    let first=max(inside.x,middle-reach);
    let last=min(middle+reach,inside.y);
    if(first>=last){ continue; }
    // Light that has gone further round is blurred more, so it needs fewer.
    let steps=max(6.,(select(mix(24.,40.,smoothstep(.1,.4,reach)),16.,crossing>0))*share);
    // A steep ray needs its steps close to the plane, where the inner disc is thin; one that skims needs them evenly along its way.
    let x0=tan(clamp(first+lean,.06,PI-.06)-.5*PI); let x1=tan(clamp(last+lean,.06,PI-.06)-.5*PI);
    let even=last+lean<PI-.06;
    var before=first; var uBefore=inverseRadius(first,row);
    if(uBefore>=1.){ break; }
    // Which way the hole sees the ray cross the plane, and a quarter turn on. The steps go no further than that from it.
    let c0=cos(middle); let s0=sin(middle);
    let crossed=cam.toward*c0+aside*s0; let onward=aside*c0-cam.toward*s0;
    var wayBefore=wayAt(crossed,onward,first-middle);
    var outBefore=1./clamp(uBefore,.05,1.);
    for(var i=1.-ahead;i<steps+1.;i+=1.){
      let t=min(1.,i/steps);
      var after: f32;
      if(wide>=1.&&even){ after=atan(mix(x0,x1,t))+.5*PI-lean; }
      else {
        let c=t*2.-1.;
        after=middle+(last-first)*.5*c*(.25+.75*abs(c))+(.5*(first+last)-middle)*abs(c);
        if(wide>0.){ after=mix(after,select(mix(first,last,t),atan(mix(x0,x1,t))+.5*PI-lean,even),wide); }
      }
      after=clamp(after,before,last);
      let turned=after-before;
      if(turned<1e-5){ continue; }
      let uAfter=inverseRadius(after,row);
      let wayAfter=wayAt(crossed,onward,after-middle);
      let outAfter=1./clamp(uAfter,.05,1.);
      let u=.5*(uBefore+uAfter);
      if(u>=1.){ s.clear=0.; break; }
      {
        let r=1./u;
        let dr=outAfter-outBefore;
        let far=dr*dr+r*r*turned*turned; let run=sqrt(far);
        let way=wayBefore+wayAfter;
        var uv=vec2f(turnOf(way.xz),-log(u*NEAR)/SPAN);
        let y=.5*way.y; let dy=wayAfter.y-wayBefore.y;
        // Blurred to whichever is longer, a pixel's reach across the gas or the step just taken along it, so neither skips detail.
        let grazing=min(12.,run/max(.004,abs(dy)*r));
        let reached=D*u+1.;
        let lod=max(0.,.5*log2(max(fine*reached*reached*grazing,rough*far*u*u)))+(select(0.,f32(crossing)*1.35-.65,crossing>0));
        let outer=smoothstep(4.2,7.5,r);
        var gathered=0.; var stuff=0.; var heat=0.; var relief=0.;
        // Closer in than the map goes, its lowest row is what is read.
        if(cam.torn>0.){
          stuff=textureSampleLevel(debris,ring,uv,lod).r;
          // The star's stuff keeps to a thread about as deep as it is wide.
          if(stuff>0.){ stuff*=.7*run*within(wayBefore.y,wayAfter.y,.3*u); }
        }
        // The gas has gone on round since it was mapped, faster the closer in.
        uv.x-=cam.since*${float(INNER_SPIN / (2 * Math.PI))}*3.*u*sqrt(3.*u);
        if(outer<1.){
          let g=textureSampleLevel(gas,ring,uv,lod);
          heat=g.g*(1.-outer);
          // Close in, the gas is a thin softened layer.
          let h=max(.012,g.a);
          gathered=g.r*within(wayBefore.y,wayAfter.y,h)*2.3*run/max(.12,h*r)*(1.-outer);
        }
        let leant=leaning(uv,y);
        if(outer>0.){
          let g=textureSampleLevel(gas,ring,leant,lod);
          heat+=g.g*outer;
          let cloud=cloudAt(g,y,dy);
          // Denser toward the middle's light than here means this side is in shade.
          if(cloud>.01){
            let inward=y+.02*sign(y);
            relief=clamp(.42+1.5*(cloud-cloudAt(textureSampleLevel(gas,ring,leaning(uv+vec2f(0.,-.02),inward),lod+.5),inward,dy)),.05,1.7)*outer;
          }
          gathered+=cloud*run*1.5*outer;
        }
        let dark=gathered+stuff;
        if(dark>=.0005){
          // Nothing orbits as close in as a star's stuff falls, where this would divide by nothing. The gas stays above the limit.
          let shift=sqrt(max(.02,1.-1.5*u))/max(.3,1.+sqrt(.5*u*u*u)*moment);
          var color=gathered*planck(heat*warmed*shift)*(vec3f(4.4,3.0,2.0)*select(1.,1.5,crossing>0));
          if(relief>0.){ color+=gathered*mix(vec3f(1.,.46,.17),vec3f(1.,.27,.055),smoothstep(5.,12.,r))*lamp*textureSampleLevel(light,ring,leant,max(0.,lod-1.)).r*relief*(.3+.7*shift*shift); }
          if(stuff>0.){ color+=stuff*planck((8650.+950.*smoothstep(.03,.7,stuff))*shift*pow(7./max(r,3.),.3))*vec3f(2.1,2.65,3.6); }
          let passed=exp(-dark);
          let hid=s.clear*(1.-passed);
          s.color+=hid*color/dark;
          s.at+=hid*.5*(before+after); s.by+=hid;
          s.clear*=passed;
          if(s.clear<.01){ break; }
        }
      }
      before=after; wayBefore=wayAfter; uBefore=uAfter; outBefore=outAfter;
    }
    if(s.clear<.01){ break; }
  }
  if(b<CRITICAL){
    // Nothing comes back from the hole itself.
    s.at+=s.clear*2.2; s.by+=s.clear;
    s.clear=0.;
  }
  return s;
}

// The light of a whole star, whose middle may be behind what is seen here.
fn shine(q: vec2f, body: vec4f, drawn: vec4f, seen: f32, clear: f32) -> vec3f {
  let away=q-body.xy;
  let lengthwise=dot(away,drawn.xy);
  // How far out in its own widths, which are longer the way it is drawn out, squared.
  let d2=max(0.,dot(away,away)-lengthwise*lengthwise*drawn.z)*body.z;
  var ball=0.; var halo=.02/(1.+d2*1.4);
  if(d2<100.){
    let d=sqrt(d2);
    ball=(1.-smoothstep(.72,1.,d))*(1.1-.45*d2);
    halo+=.055*exp(-1.5*d);
  }
  return body.w*(select(clear,1.,drawn.w<seen))*(ball*vec3f(5.2,6.2,8.4)+halo*vec3f(2.6,3.6,6.4));
}

struct Image { @location(0) picture: vec4f, @location(1) depth: f32 }
@fragment fn main(@builtin(position) pixel: vec4f) -> Image {
  let q=(pixel.xy-vec2f(cam.halfSize))/cam.scale;
  let b=length(q)*D;
  // The light that circles the hole makes a ring thinner than a pixel, so pixels there take four looks.
  var looks=select(1,4,abs(b-CRITICAL-.12)<.3+1.5*D/cam.scale);
  let part=1./f32(looks); let share=select(.6,1.,looks==1);
  // Each pixel starts its steps somewhere else, so they leave no bands across the gas.
  let ahead=fract(cam.phase+52.982919*fract(dot(pixel.xy,vec2f(.06711056,.00583715))));
  var s=Sight(vec3f(0.),0.,0.,0.);
  if(b>OUT+1.){ s.clear=1.; looks=0; }
  for(var i=0;i<looks;i++){
    let o=select(cam.nudge*.5+vec2f(f32(i&1)-.5,f32(i>>1u)-.5)*mat2x2f(.5,-.25,.25,.5),cam.nudge,looks==1);
    let one=look(q+o/cam.scale,share,fract(ahead+f32(i)*part));
    s.color+=part*squeeze(one.color);
    s.clear+=part*one.clear; s.at+=one.at; s.by+=one.by;
  }
  s.color=release(s.color);
  let seen=select(9.,s.at/max(.004,s.by),s.by>.004);
  var color=s.color;

${Array.from({ length: MOST_BODIES }, (_, i) => `  if(cam.bodyCount>${i}.) {color+=shine(q,cam.bodies[${i}],cam.stretch[${i}],seen,s.clear);}`).join("\n")}
  return Image(vec4f(squeeze(color),s.clear),seen);
}`;

/** A tile of long filaments, billows, broad drifts and fine turbulence. */
export const NOISE = disc + `
fn hash(p: vec2f, seed:u32)->vec2f {
  let q=vec3u(vec2u(p),seed)*vec3u(1597334673u,3812015801u,2798796415u);
  var n=(q.x^q.y^q.z)*1597334673u;
  n^=n>>15u; n*=2246822519u; n^=n>>13u;
  let a=f32(n)*(TAU/4294967295.);
  return vec2f(cos(a),sin(a));
}
fn grad(p:vec2f,period:vec2f,seed:u32)->f32 {
  let i=floor(p); let f=p-i;
  let u=f*f*f*(f*(f*6.-vec2f(15.))+vec2f(10.));
  let o=vec2f(0.,1.);
  let ia=i-floor(i/period)*period;
  let ib=select(ia+o.yy,vec2f(0.),ia+o.yy>=period);
  let a=dot(hash(ia,seed),f);
  let b=dot(hash(vec2f(ib.x,ia.y),seed),f-o.yx);
  let c=dot(hash(vec2f(ia.x,ib.y),seed),f-o.xy);
  let d=dot(hash(ib,seed),f-o.yy);
  return 1.41*mix(mix(a,b,u.x),mix(c,d,u.x),u.y);
}
fn fbm(uv:vec2f,frequency:vec2f,seed:u32,keep:f32)->f32 {
  var sum=0.; var weight=.5; var cells=frequency;
  for(var i=0u;i<6u;i++){
    let g=grad(uv*cells,cells,seed+i);
    sum+=weight*select(g,abs(g),seed==71u);
    cells*=2.; weight*=keep;
  }
  return sum;
}
@fragment fn main(@builtin(position) pos:vec4f)->@location(0) vec4f {
  let uv=pos.xy/vec2f(${NOISE_WIDTH},${NOISE_HEIGHT});
  let warp=vec2f(fbm(uv,vec2f(6,4),31u,.5),fbm(uv,vec2f(6,4),47u,.5));
  let bent=uv+warp*.05;
  let threads=.5+.9*fbm(bent,vec2f(7,22),3u,.62);
  let clouds=1.-1.9*fbm(uv+warp*.035,vec2f(18,9),71u,.55);
  let drifts=.5+.9*fbm(uv,vec2f(4,3),113u,.5);
  let fine=.5+.78*fbm(bent,vec2f(14,96),151u,.69)+.32*grad(bent*vec2f(26,185),vec2f(26,185),211u);
  return vec4f(threads,clouds,drifts,fine);
}`;

/** Density, temperature (K), shear energy and thickness on a log-polar grid. */
export const FLOW = disc + `
struct Clock { seconds:f32, elapsed:f32 }
@group(0) @binding(0) var<uniform> clock:Clock;
@group(0) @binding(1) var tile:sampler;
@group(0) @binding(2) var ring:sampler;
@group(0) @binding(3) var noise:texture_2d<f32>;
@group(0) @binding(4) var history:texture_2d<f32>;
@group(0) @binding(5) var next:texture_storage_2d<rgba16float,write>;
const LIFE=10.;
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id:vec3u){
  let size=textureDimensions(next);
  if(any(id.xy>=size)){return;}
  let uv=(vec2f(id.xy)+vec2f(.5))/vec2f(size);
  let r=NEAR*exp(uv.y*SPAN);
  let spin=${float(INNER_SPIN)}*pow(3./r,1.5);
  // Replace each pattern before differential rotation winds it too tightly.
  var sum=vec4f(0.);
  for(var i=0;i<3;i++){
    let turn=clock.seconds/LIFE+f32(i)/3.;
    let age=fract(turn);
    let seed=floor(turn)*3.+f32(i);
    let wave=sin(age*3.14159265);
    let at=vec2f(uv.x-spin*(age-.35)*LIFE/TAU,uv.y)+fract(seed*vec2f(.618034,.414214));
    let wind=1.5*spin*abs(age-.35)*LIFE;
    let lod=.5*log2(max(${float((NOISE_WIDTH / MAP_WIDTH) ** 2)},wind*wind*${float((0.35 * NOISE_WIDTH) ** 2 / MAP_WIDTH ** 2)}+${float((NOISE_HEIGHT / MAP_HEIGHT) ** 2)}));
    sum+=wave*wave*(textureSampleLevel(noise,tile,at,lod)-vec4f(.5));
  }
  let n=vec4f(.5)+sum*.9428;
  let ragged=r+(n.b-.5)*7.5+(n.g-.5)*3.;
  let body=smoothstep(2.35,3.5,r+(n.r-.5)*.9)*(1.-smoothstep(9.4,13.,ragged));
  let outer=smoothstep(4.5,9.5,r);
  let lanes=smoothstep(.34,.68,n.r*.52+n.a*.48);
  let clouds=smoothstep(.32,.70,n.g*.70+n.b*.30+(n.a-.5)*.42);
  let seam=smoothstep(.42,.68,n.a+.16*(n.r-.5));
  let supply=body*mix(.08+1.7*lanes*lanes,.03+1.9*clouds*(.4+.8*lanes)*(.3+1.1*smoothstep(.34,.62,n.b)),outer)*(.78+.48*seam);
  // Backtrace angular motion and inward drift. The flow plunges inside the last stable orbit.
  let dt=clock.elapsed;
  let plunge=1.-smoothstep(2.5,4.,r);
  let inward=spin*(.012+.085*plunge+.012*n.b);
  let source=uv+dt*vec2f(-spin/TAU,inward/SPAN);
  let previous=textureSampleLevel(history,ring,source,0.);
  let memory=select(exp(-dt*(2.5+spin)),0.,dt==0.);
  let density=mix(supply,previous.r,memory);
  // A compressed stream heats, then cools on its own orbital timescale.
  let shear=abs(n.r-n.a)*spin*1.5;
  let shock=clamp(shear*seam+.45*max(0.,supply-previous.r),0.,1.);
  let energy=mix(shock,previous.b,memory);
  let warmth=.76+.32*lanes+.17*(n.a-.5)+.065*seam+.14*energy;
  let height=mix(.022,.105,outer)*(.3+1.2*mix(lanes*.8,clouds,outer))*sqrt(body);
  let thickness=mix(height,previous.a,memory*.72)*(1.+.055*energy);
  textureStore(next,id.xy,vec4f(density,5250.*pow(3./r,.66)*warmth,energy,thickness));
}`;

export const LIGHT = disc + `
@group(0) @binding(0) var ring:sampler;
@group(0) @binding(1) var gas:texture_2d<f32>;
@fragment fn main(@builtin(position) pos:vec4f)->@location(0) f32 {
  let uv=pos.xy/vec2f(${LIGHT_WIDTH},${LIGHT_HEIGHT});
  let r=NEAR*exp(uv.y*SPAN);
  let top=textureSampleLevel(gas,ring,uv,2.).a*r;
  var open=1.;
  let inner=log(3.4/NEAR)/SPAN;
  for(var i=1;i<=14;i++){
    let y=mix(uv.y,inner,pow(f32(i)/15.,1.5));
    let s=NEAR*exp(y*SPAN);
    let g=textureSampleLevel(gas,ring,vec2f(uv.x,y),2.);
    let ray=mix(.75,top,clamp((s-3.)/max(.01,r-3.),0.,1.));
    open*=1.-.55*smoothstep(-.02,.16,g.a*s-ray)*min(1.,g.r);
  }
  let lift=textureSampleLevel(gas,ring,uv+vec2f(0.,.006),1.).a-textureSampleLevel(gas,ring,uv-vec2f(0.,.006),1.).a;
  return 30./(r*r)*(.05+1.5*open*clamp(.5+17.*lift,.06,1.9));
}`;

const orbit = disc + `
struct Orbit { since:f32, stepSize:f32, steps:f32, glow:f32, width:f32 }
@group(0) @binding(0) var<uniform> motion:Orbit;
`;

export const DRIFT = orbit + `
@group(0) @binding(1) var<storage, read_write> state:array<vec4f>;
const pull=${float(PULL)};
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u){
  let grain=state[id.x];
  var p=grain.xy; var v=grain.zw;
  if(dot(p,p)<1.){return;}
  let dt=motion.stepSize;
  for(var i=0u;i<u32(motion.steps);i++){
    let rr=dot(p,p); let r=sqrt(rr);
    let h=p.y*v.x-p.x*v.y;
    v-=p*(dt*pull/(rr*r))*(1.+1.5*h*h/(pull*rr));
    let settling=clamp((motion.since+f32(i+1u)*dt-2.)/9.,0.,1.);
    if(settling>0.){
      let drag=1.-exp(-settling*select(.37,.9,rr<144.)*dt);
      let speed=(vec2f(p.y,-p.x)-p*.045)*(sqrt(pull/max(1.6,r-1.5))/r);
      v=mix(v,speed,drag);
    }
    p+=v*dt;
    if(dot(p,p)<${float(SWALLOWED ** 2)}){ state[id.x]=vec4f(0.);return; }
  }
  state[id.x]=vec4f(p,v);
}`;

export const GRAIN_SPRITES = orbit + `
@group(0) @binding(1) var<storage, read> state:array<vec4f>;
struct Grain { @builtin(position) pos:vec4f, @location(0) offset:vec2f, @location(1) bright:f32 }
@vertex fn vertex(@builtin(vertex_index) vertexId:u32, @builtin(instance_index) instance:u32)->Grain {
  let p=state[instance>>1u].xy;
  let r=length(p);
  if(r<1. || r>15.6){return Grain(vec4f(2,2,0,1),vec2f(0.),0.);}
  var x=fract(atan2(p.x,p.y)/TAU);
  // Only grains crossing the seam need a second image.
  if((instance&1u)!=0u){ x+=select(-1.,1.,x<.5); }
  let pixels=max(3.,${float(MAP_WIDTH / (2 * Math.PI))}*motion.width/r);
  if(abs(x-.5)>.5+pixels/${MAP_WIDTH}.){return Grain(vec4f(2,2,0,1),vec2f(0.),0.);}
  let y=log(r/NEAR)/SPAN;
  let corner=vec2f(f32(vertexId&1u),f32(vertexId>>1u))*2.-vec2f(1.);
  let point=vec2f(x,y)+corner*pixels*.5/vec2f(${MAP_WIDTH},${MAP_HEIGHT});
  let bright=motion.glow/(motion.width*motion.width)*(1.-smoothstep(13.,15.6,r));
  return Grain(vec4f(point.x*2.-1.,1.-point.y*2.,0.,1.),corner,bright);
}
@fragment fn main(in:Grain)->@location(0) f32 {
  let fall=max(0.,1.-dot(in.offset,in.offset));
  return in.bright*fall*fall*(.68+.64*fall*fall);
}`;

export const FULLSCREEN = `
struct Corner { @builtin(position) pos:vec4f, @location(0) uv:vec2f }
@vertex fn vertex(@builtin(vertex_index) i:u32)->Corner {
  let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return Corner(vec4f(uv.x*2.-1.,1.-uv.y*2.,0.,1.),uv);
}`;

const source = `
@group(0) @binding(0) var edge:sampler;
@group(0) @binding(1) var picture:texture_2d<f32>;
`;

export const DOWN = source + `
@fragment fn main(@location(0) uv:vec2f)->@location(0) vec4f {
  return textureSampleLevel(picture,edge,uv,0.);
}`;

export const SHRINK = source + squeeze + `
fn at(uv:vec2f)->vec3f {
  let color=release(textureSampleLevel(picture,edge,uv,0.).rgb);
  return color/(1.+.12*max(color.r,max(color.g,color.b)));
}
@fragment fn main(@location(0) uv:vec2f)->@location(0) vec4f {
  let texel=vec2f(1.)/vec2f(textureDimensions(picture));
  return vec4f(.25*(at(uv+texel*vec2f(-1,-1))+at(uv+texel*vec2f(1,-1))+at(uv+texel*vec2f(-1,1))+at(uv+texel)),1.);
}`;

export const GROW = source + `
@fragment fn main(@location(0) uv:vec2f)->@location(0) vec4f {
  let texel=vec2f(1.)/vec2f(textureDimensions(picture));
  var c=vec3f(0.);
  for(var y=-1;y<=1;y++){
    for(var x=-1;x<=1;x++){
      c+=f32((2-abs(x))*(2-abs(y)))*textureSampleLevel(picture,edge,uv+vec2f(f32(x),f32(y))*texel,0.).rgb;
    }
  }
  return vec4f(c*.72/16.,1.);
}`;

// Clamp history to the local range to avoid trails when the camera turns.
export const BLEND = `
@group(0) @binding(0) var<uniform> exposure:vec2f;
@group(0) @binding(1) var picture:texture_2d<f32>;
@group(0) @binding(2) var before:texture_2d<f32>;
@fragment fn main(@builtin(position) pos:vec4f)->@location(0) vec4f {
  let at=vec2i(pos.xy);
  let now=textureLoad(picture,at,0);
  if(exposure.x>=1.){return now;}
  let previous=textureLoad(before,at,0);
  if(exposure.y>0.){return mix(previous,now,exposure.x);}
  let a=textureLoad(picture,at+vec2i(1,0),0);
  let b=textureLoad(picture,at-vec2i(1,0),0);
  let c=textureLoad(picture,at+vec2i(0,1),0);
  let d=textureLoad(picture,at-vec2i(0,1),0);
  let mean=(now+a+b+c+d)*.2;
  // Each pixel steps from its own start. Its neighbours fill in the steps it missed.
  let settled=mix(now,mean,.6);
  let range=abs(now-mean)+abs(a-mean)+abs(b-mean)+abs(c-mean)+abs(d-mean);
  return mix(clamp(previous,mean-range,mean+range),settled,exposure.x);
}`;

const display = source + `
@group(0) @binding(2) var field:texture_2d<f32>;
struct Screen { size:vec2f, center:vec2f, dpr:f32, side:f32 }
@group(0) @binding(3) var<uniform> screen:Screen;
`;

export const FINISH = display + squeeze + `
@fragment fn main(@builtin(position) pixel:vec4f)->@location(0) vec4f {
  let uv=(vec2f(pixel.x,screen.size.y-pixel.y)-screen.center)/screen.side+vec2f(.5);
  var image=textureSampleLevel(picture,edge,uv,0.).rgb;
  if(image.r>.015){
    let px=vec2f(1.)/vec2f(textureDimensions(picture));
    let nearby=.25*(textureSampleLevel(picture,edge,uv+px.xy,0.).rgb+textureSampleLevel(picture,edge,uv-px.xy,0.).rgb+
      textureSampleLevel(picture,edge,uv+vec2f(px.x,-px.y),0.).rgb+textureSampleLevel(picture,edge,uv+vec2f(-px.x,px.y),0.).rgb);
    image+=.42*clamp(image-nearby,-.38*image,.38*image)*(1.-image.r);
  }
  let fade=1.-smoothstep(.42,.5,max(abs(uv.x-.5),abs(uv.y-.5)));
  var c=release(image)+textureSampleLevel(field,edge,uv,0.).rgb*vec3f(.052,.046,.042)*fade;
  if(max(c.r,max(c.g,c.b))>.0002){
    c*=.56;
    c=c*(2.51*c+vec3f(.02))/(c*(2.43*c+vec3f(.59))+vec3f(.14));
    c=pow(clamp(c,vec3f(0.),vec3f(1.)),vec3f(1./2.2));
  }
  let grain=fract(52.982919*fract(dot(pixel.xy,vec2f(.06711056,.00583715))))-.5;
  return vec4f(c+vec3f(grain/255.),1.);
}`;

export const STROKE = display + `
struct Wire { @builtin(position) pos:vec4f, @location(0) uv:vec2f, @location(1) look:vec4f }
@vertex fn vertex(@builtin(vertex_index) i:u32,@location(0) ends:vec4f,@location(1) ink:vec4f)->Wire {
  let a=ends.xy*screen.dpr;
  let b=ends.zw*screen.dpr;
  let way=(b-a)/max(length(b-a),.0001);
  let t=f32(i&1u);
  let width=.5*ink.w*max(screen.dpr,1.);
  let across=(f32(i>>1u)*2.-1.)*(width+1.);
  let p=mix(a,b,t)+way*(t-.5)+vec2f(-way.y,way.x)*across;
  let position=vec4f((p+screen.center)/screen.size*2.-vec2f(1.),0.,1.);
  return Wire(position,p/screen.side+vec2f(.5),vec4f(across,width,mix(ink.y,ink.z,t),ink.x));
}
@fragment fn main(in:Wire)->@location(0) vec4f {
  let cover=clamp(in.look.y+.5-abs(in.look.x),0.,1.);
  let behind=textureSampleLevel(field,edge,in.uv,0.).r<in.look.w;
  let hidden=select(1.,textureSampleLevel(picture,edge,in.uv,0.).a,behind);
  return vec4f(vec3f(.86,.9,1.)*in.look.z*cover*hidden,1.);
}`;
