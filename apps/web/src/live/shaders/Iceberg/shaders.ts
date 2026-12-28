import { HALF } from "./floating";
import { CELLS } from "./sea";
import { GRID, REACH } from "./shape";

/** How far above the box's middle the sea lies. */
export const SEA = 2;
/** Pieces of ice there can be at once, each with its own part of one block of distances. */
export const SLOTS = 7;
/** Texels along each side of the block of noise that roughens the ice. */
export const NOISE = 32;

const float = (value: number) => (Number.isInteger(value) ? `${value}.` : `${value}`);

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
`;

const each = (write: (slot: number) => string) => Array.from({ length: SLOTS }, (_, slot) => write(slot)).join("\n");

/**
 * One ray a pixel: through the air to ice or water, off the water, and down through it. The box's sides are cuts
 * and not glass, so light goes straight through them: bent there, the berg would show twice, once in each side.
 */
export const TRACE_FRAGMENT = `${HEAD}
uniform vec2 center;
uniform float scale;
uniform vec2 size;
uniform vec3 toward;
uniform vec3 right;
uniform vec3 up;
uniform float distant;
uniform float seconds;
uniform sampler3D ice;
uniform sampler3D noise;
uniform sampler2D sea;
${each(slot => `uniform mat3 turn${slot};
uniform vec4 place${slot};
uniform vec4 heart${slot};
uniform vec4 snow${slot};`)}
out vec4 result;

const float HALF=${float(HALF)};
const float SEA=${float(SEA)};
const float REACH=${float(REACH)};
const float SLOTS=${float(SLOTS)};
// Low in the sky, so the peak is lit from the side.
const vec3 SUN=vec3(-.545,.44,.713);
const vec3 SUNLIGHT=vec3(2.05,1.74,1.40);
const vec3 SKYLIGHT=vec3(.27,.41,.58);
const vec3 SINKS=vec3(.62,.155,.082);

// The card's own color, which the mist has thinned to before the picture ends, so it has no edge. preview.tsx gives it as shown.
const vec3 GROUND=vec3(.034,.066,.096);
vec3 mist(vec2 at){
  vec2 edge=smoothstep(vec2(0.),vec2(.3,.24),.5-abs(at-.5)),off=(at-vec2(.5,.66))/vec2(.33,.25);
  return mix(GROUND,vec3(.125,.19,.245),exp(-dot(off,off))*edge.x*edge.y);
}

vec2 seaAt(vec2 p){ return textureLod(sea,(p/HALF*.5+.5)*${float((CELLS - 1) / CELLS)}+${float(0.5 / CELLS)},0.).rg; }
float swell(vec2 p){
  return .016*sin(p.x*1.9+p.y*.7+seconds*1.5)+.012*sin(p.x*-1.1+p.y*2.6+seconds*1.9)+.007*sin(p.x*3.7+p.y*2.9-seconds*2.7);
}
float surfaceAt(vec2 p){ return SEA+seaAt(p).r+swell(p); }
vec3 waveNormal(vec2 p,float far){
  const float e=.11;
  float x=surfaceAt(p+vec2(e,0.))-surfaceAt(p-vec2(e,0.));
  float z=surfaceAt(p+vec2(0.,e))-surfaceAt(p-vec2(0.,e));
  vec3 a=textureLod(noise,vec3(p*.62+vec2(.05,.03)*seconds,seconds*.05),0.).rgb-.5;
  vec3 b=textureLod(noise,vec3(p.yx*1.9-vec2(.07,.04)*seconds,seconds*.08),0.).rgb-.5;
  vec2 ripple=a.rg*.13+b.rg*.10;
  return normalize(vec3(-x/(2.*e)-ripple.x*far,1.,-z/(2.*e)-ripple.y*far));
}

// What the ray is looking at: which part of the block, and how that ice lies.
float slotAt; mat3 turnAt; vec4 snowAt;
vec2 gridAt(vec3 b,float slot){
  vec3 uv=clamp(b/REACH*.5+.5,vec3(${float(0.5 / GRID)}),vec3(${float(1 - 0.5 / GRID)}));
  return textureLod(ice,vec3(uv.xy,(uv.z+slot)/SLOTS),0.).rg;
}
float rough(vec3 b){
  float broad=textureLod(noise,b*.21,0.).r-.5;
  float fine=textureLod(noise,b*.67+.3,0.).g-.5;
  return .17*broad+.075*fine;
}
float iceAt(vec3 b,float slot){
  float d=gridAt(b,slot).r;
  return d>.22?d:d+rough(b);
}

float best; vec3 bestAt;
void march(float slot,mat3 turn,vec4 place,vec4 heart,vec4 snow,vec3 o,vec3 d){
  if(place.w<=0.) return;
  vec3 off=o-place.xyz;
  float b=dot(off,d),c=dot(off,off)-heart.w*heart.w,h=b*b-c;
  if(h<=0.) return;
  h=sqrt(h);
  float t=max(0.,-b-h),end=min(best,h-b);
  if(t>=end) return;
  vec3 ro=off*turn+heart.xyz,rd=d*turn;
  float last=0.,step_=0.;
  for(int i=0;i<56;i++){
    float now=iceAt(ro+rd*t,slot)+place.w-1.;
    if(now<.004){
      // Back to where it crossed, so the steps leave no rings.
      if(i>0&&now<0.) t-=step_*now/min(-1e-4,now-last);
      best=t; bestAt=ro+rd*t; slotAt=slot; turnAt=turn; snowAt=snow;
      return;
    }
    last=now; step_=max(.012,now*.86); t+=step_;
    if(t>end) return;
  }
  if(last<.05){ best=t; bestAt=ro+rd*t; slotAt=slot; turnAt=turn; snowAt=snow; }
}

float shaded(vec3 b,vec3 way){
  float open=1.,t=.09;
  for(int i=0;i<9;i++){
    float d=gridAt(b+way*t,slotAt).r;
    open=min(open,.5+4.5*d/t);
    if(open<=0.) return 0.;
    t+=clamp(d,.12,.6);
  }
  return smoothstep(0.,1.,open);
}

// Ice and snow, by the light that reaches it. deep is how far under the surface it is, below 0 in the air.
vec3 lit(vec3 p,vec3 d,float deep,vec3 cut){
  vec3 b=bestAt;
  vec3 n;
  float skin=gridAt(b,slotAt).g;
  float fresh=smoothstep(.07,.22,-skin);
  if(dot(cut,cut)>0.){ n=cut; fresh=1.; }
  else{
    const vec2 e=vec2(1.,-1.)*.03;
    n=normalize(turnAt*(e.xyy*iceAt(b+e.xyy,slotAt)+e.yyx*iceAt(b+e.yyx,slotAt)+e.yxy*iceAt(b+e.yxy,slotAt)+e.xxx*iceAt(b+e.xxx,slotAt)));
  }
  vec3 inward=-n*turnAt;
  vec4 grain=textureLod(noise,b*1.7,0.),flecks=textureLod(noise,b*4.3+.5,0.);
  // Folds in the ice where it was pressed, and rubble where it broke.
  vec4 crumbs=textureLod(noise,b*9.7+.2,0.);
  float sawn=step(.5,dot(cut,cut));
  n=normalize(n+((grain.rgb-.5)*mix(.5,.34,fresh)+(flecks.rgb-.5)*.42+(crumbs.rgb-.5)*.30)*(1.-sawn*.85));
  float open=clamp(.5+gridAt(b-inward*.42,slotAt).r*1.35,.12,1.);
  float thin=smoothstep(-1.1,0.,gridAt(b+inward*.75,slotAt).r);

  float high=dot(snowAt.xyz,b)-snowAt.w+(grain.r-.5)*.24;
  float snowy=smoothstep(-.02,.10,high)*(1.-fresh);
  // Washed smooth while it was under: bare and blue.
  vec3 bare=mix(vec3(.30,.60,.75),vec3(.55,.80,.89),grain.g*.7+.3*thin);
  vec3 broken=mix(vec3(.26,.62,.80),vec3(.62,.86,.93),flecks.r*.6+grain.b*.4);
  vec3 white=mix(vec3(.80,.88,.94),vec3(.97,.98,1.),smoothstep(.1,.75,n.y));
  vec3 color=mix(mix(bare,broken,fresh),white,snowy);
  if(sawn>0.){
    // Where the box's side saws through it: old ice, bluer toward its heart, banded where each year's snow lay.
    float into=smoothstep(.02,.95,-gridAt(b,slotAt).r);
    float band=textureLod(noise,vec3(b.x*.10,b.y*1.35+(grain.r-.5)*.10,b.z*.10),0.).b;
    vec3 c=mix(vec3(.10,.48,.68),vec3(.012,.15,.34),into)*(.72+.56*band)*(.93+.14*flecks.r);
    return c*(deep<0.?1.25:.35+.75*exp(-deep*.45));
  }

  if(deep<0.){
    float sun=max(0.,dot(n,SUN))*shaded(b,SUN*turnAt);
    vec3 sky=SKYLIGHT*(.62+.38*n.y)*open;
    vec3 c=color*(SUNLIGHT*sun+sky*1.25);
    // Light that has gone through the ice comes out blue.
    c+=vec3(.05,.30,.42)*(1.-snowy*.75)*(thin*.7+.22)*open;
    c+=SUNLIGHT*.5*pow(max(0.,dot(reflect(d,n),SUN)),36.)*(1.-snowy)*step(.001,sun);
    // The sea keeps a band above it wet and dark.
    float wet=smoothstep(.13,.02,-deep+(grain.g-.5)*.1);
    return mix(c,c*vec3(.52,.68,.76),wet*.75);
  }
  vec3 reaching=exp(-deep*SINKS*.95);
  float above=.55+.45*n.y;
  // Light wavers near the surface, where the waves gather it.
  vec3 q=vec3(p.xz*.5+SUN.xz*deep*.4,seconds*.09);
  float gathered=pow(1.-abs(textureLod(noise,q,0.).r*2.-1.),4.)*exp(-deep*1.3)*max(0.,n.y+.2);
  vec3 c=mix(color,vec3(.62,.88,.96),.35)*reaching*(above*1.35+.18+gathered*1.6)*open;
  c+=vec3(.02,.27,.40)*exp(-deep*.32)*(.30+.55*thin)*(.5+.5*open);
  return c;
}

// The sea's own light at a depth.
vec3 glowAt(float deep){ return mix(vec3(.002,.022,.060),vec3(.018,.205,.335),exp(-max(0.,deep)*.42)); }

float inkAt(vec3 p,float px){
  vec3 a=abs(p);
  float most=max(a.x,max(a.y,a.z)),least=min(a.x,min(a.y,a.z));
  return smoothstep(1.4*px,.3*px,HALF-(a.x+a.y+a.z-most-least));
}

float mirror(float facing){ return .02+.98*pow(1.-clamp(facing,0.,1.),5.); }

vec3 shown(vec3 c){
  c=1.-exp(-c*1.18);
  c=mix(c,c*c*(3.-2.*c),.22);
  return pow(c,vec3(1./2.2));
}

void main(){
  vec2 q=(gl_FragCoord.xy-center)/scale;
  vec3 behind=mist(gl_FragCoord.xy/size);
  vec3 d=normalize(right*q.x+up*q.y-toward);
  vec3 eye=toward*distant;
  vec3 inv=1./d,a=(-HALF-eye)*inv,b=(HALF-eye)*inv;
  vec3 lo=min(a,b),hi=max(a,b);
  float in_=max(lo.x,max(lo.y,lo.z)),out_=min(hi.x,min(hi.y,hi.z));
  if(in_>=out_){ result=vec4(shown(behind),1.); return; }
  float px=in_/scale;
  vec3 p=eye+d*in_;
  vec3 face=-sign(d)*step(vec3(in_-1e-4),lo);
  float level=surfaceAt(p.xz);
  bool under=p.y<level&&face.y<.5;

  vec3 total=vec3(0.),bounced=vec3(0.),o=p,way=d;
  float left=1.,most=out_-in_,rim=0.,deepest=0.;
  bool wet=false,off=false;
  vec3 cut=vec3(0.);
  if(under){
    // In through the side of the sea.
    float f=mirror(dot(-d,face));
    total+=f*vec3(.06,.20,.32);
    left=1.-f; wet=true;
    cut=face;
    rim=smoothstep(2.6*px,.4*px,level-p.y)*smoothstep(0.,.3,dot(-d,face));
  }else{
    cut=face;
    if(d.y<-1e-4){
      float t=max(0.,(SEA-p.y)/d.y);
      for(int i=0;i<3;i++) t=max(0.,(surfaceAt(clamp(p.xz+d.xz*t,-HALF,HALF))-p.y)/d.y);
      if(t<most){ most=t; off=true; }
    }
  }

  // The air first, then what the water mirrors, then the water.
  for(int leg=0;leg<3;leg++){
    if(leg==0&&wet) continue;
    if(leg==1&&!off) continue;
    if(left<=.003) break;
    vec3 from=o,go=way;
    if(leg==1){
      o=p+d*most;
      vec3 n=waveNormal(o.xz,1.);
      float f=mirror(dot(-d,n));
      vec2 foamy=seaAt(o.xz);
      float froth=textureLod(noise,vec3(o.xz*1.3,.2),0.).r*.6+textureLod(noise,vec3(o.xz*3.7,.7),0.).g*.4;
      float foam=smoothstep(.62-foamy.g*.62,.86-foamy.g*.5,froth)*smoothstep(.02,.2,foamy.g);
      vec3 white=(SUNLIGHT*.36+SKYLIGHT*.7)*.86;
      total+=left*foam*white; left*=1.-foam;
      from=o; go=reflect(d,n); go.y=max(go.y,.02);
      total+=left*(1.-f)*vec3(.012,.036,.046);
      total+=left*SUNLIGHT*1.1*pow(max(0.,dot(go,SUN)),240.);
      way=refract(d,n,1./1.333);
      cut=vec3(0.); wet=true;
      vec3 e=(sign(go)*HALF-from)/go;
      most=min(e.x,min(e.y,e.z));
      deepest=f;
    }else if(leg==2){
      vec3 e=(sign(way)*HALF-o)/way;
      most=min(e.x,min(e.y,e.z));
      if(way.y>1e-4) most=min(most,max(0.,(SEA-o.y)/way.y));
    }
    best=most;
${each(slot => `    march(${slot}.,turn${slot},place${slot},heart${slot},snow${slot},from,go);`)}
    bool met=best<most;
    vec3 at=from+go*best;
    if(leg==0){
      if(met){ total+=lit(at,go,SEA-at.y>0.?-.01:SEA-at.y,best<.02?cut:vec3(0.)); left=0.; }
      else if(!off){ total+=mix(behind,vec3(.62,.70,.76),inkAt(at,px)*.30); left=0.; }
    }else if(leg==1){
      vec3 c=met?lit(at,go,min(-.02,SEA-at.y),vec3(0.)):mix(behind*1.25,vec3(.34,.42,.48),.62-.3*go.y);
      total+=left*deepest*c;
      left*=1.-deepest;
    }else{
      vec3 clear=exp(-best*SINKS*vec3(1.,.95,.95));
      float mean=SEA-(from.y+at.y)*.5;
      vec3 c;
      if(met) c=lit(at,go,max(0.,SEA-at.y),best<.02?cut:vec3(0.));
      else{
        c=way.y>1e-4&&at.y>SEA-.02?vec3(.10,.42,.50):behind*vec3(.35,.72,.95)*exp(-max(0.,SEA-at.y)*.12);
        c=mix(c,vec3(.55,.70,.78),inkAt(at,px*1.4)*.42*exp(-max(0.,SEA-at.y)*.1));
      }
      // Beams from between the waves, leaning with the sun.
      vec3 mid=from+go*min(best,1.6)*.5;
      vec2 beam=mid.xz-SUN.xz/SUN.y*.42*(SEA-mid.y)*-1.;
      float shaft=textureLod(noise,vec3(beam*.33,seconds*.03),0.).r;
      vec3 haze=glowAt(mean)*(.82+.62*smoothstep(.42,.75,shaft)*exp(-max(0.,mean)*.4));
      total+=left*(c*clear+haze*(1.-clear));
      left=0.;
    }
  }
  total=mix(total,vec3(.80,.93,.96),rim*.62);
  result=vec4(shown(total),1.);
}`;

/** Fits the traced picture to the canvas, with a grain too fine to see that keeps the mist from banding. */
export const LAY_FRAGMENT = `${HEAD}
uniform sampler2D picture;
uniform vec2 size;
out vec4 result;
void main(){
  vec3 c=textureLod(picture,gl_FragCoord.xy/size,0.).rgb;
  float grain=fract(52.982919*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  result=vec4(c+grain/255.,1.);
}`;
