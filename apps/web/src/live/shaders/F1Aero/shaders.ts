import { airboxFoot, deck } from "./bodywork";
import { frontAxle, throatX } from "./car";
import { floorPlan, slotRoot } from "./floor";
import { roadPoints, roadSpacing } from "./raceCar";
import { particleRate, phasePeriod } from "./streamlines";
import { surfacePressure } from "./surfacePressure";
import { jointLimit } from "./suspension";
import { ember, pressureStops, rgb, toneColors } from "./tones";
import { frontTyre, hubHeight, rearTyre, wheelCenter } from "./tyres";
import { motionScale } from "./wakeData";
import { frontHalf, frontRise, span, sweep, wingEnd } from "./wings";

const toneUniforms = `
uniform bool painted;
uniform vec3 ${toneColors.map(name => name + "Tone").join(",")},glowTone;
uniform float followTone,baseTone,depthTone;`;

export const projection = `
uniform vec3 eye;
uniform vec3 across;
uniform vec3 up;
uniform vec3 forward;
uniform vec2 scale;
uniform float ride;
uniform float pitch;
uniform float time;
// The nearest it draws is 6 cm, which the headrest beside the driver's eyes needs on a wide stage.
const float twiceNear=.12;
// Metres rolled, metres rolled this frame, and whether to draw a track.
uniform vec3 road;
vec4 project(vec3 p){
  vec3 a=p-eye;
  float z=dot(a,forward);
  return vec4(scale*vec2(dot(a,across),dot(a,up)),z*1.01-twiceNear,z);
}
uniform vec4 lightFrame;
vec3 lightSpace(vec3 p){
  return vec3((p.xz-p.y*vec2(-.44,.63)+lightFrame.xy)*lightFrame.zw,-p.y);
}
`;

// Shadow updates need only the displaced position. A depth-only pass
// avoids material evaluation and interpolation of the lighting varyings.
const articulation = `
uniform mat4 mount;
uniform mat4 joints[${jointLimit}];
uniform vec3 shift;
mat4 frameOf(float travel){
  if(travel<0.)return joints[int(-travel)-1];
  return mount;
}
`;

export const shadowVertex = `#version 300 es
${projection}
layout(location=0) in vec3 pos;
layout(location=4) in float travel;
${articulation}
void main(){
  vec3 p=(frameOf(travel)*vec4(pos,1.)).xyz+shift;
  p.y+=(ride+pitch*(p.x+${-throatX}))*(travel<0.?1.:travel);
  gl_Position=vec4(lightSpace(p)*vec3(1.,1.,.75),1.);
}`;

export const shadowFragment = `#version 300 es
precision highp float;
void main(){}`;

export const vertex = `#version 300 es
${projection}
layout(location=0) in vec3 pos;
layout(location=1) in vec3 normal;
layout(location=2) in float kind;
layout(location=3) in vec2 tex;
layout(location=4) in float travel;
layout(location=5) in vec4 wing;
${articulation}
uniform int selectedGear;
out vec3 P,N;
out float lift;
out vec2 uv;
flat out int part;
out vec3 wingAt;
void main(){
  wingAt=wing.xyz*vec3(1.,255.,1.5);
  mat4 frame=frameOf(travel);
  lift=travel<0.?1.:travel;
  P=(frame*vec4(pos,1.)).xyz+shift;
  if(kind==11.&&road.z>0.)P.xz*=40.;
  P.y+=(ride+pitch*(P.x+${-throatX}))*lift;
  N=mat3(frame)*normal;
  part=kind>50.&&kind<60.?(int(kind)==50+selectedGear?46:41):int(kind);
  uv=tex;
  gl_Position=project(P);
  // The track runs past the far plane, behind everything else.
  if(kind==11.&&road.z>0.)gl_Position.z=.9999*gl_Position.w;
}`;

// Ambient skin keeps the surface tone. Suction cools to ice and pressure
// warms to ember, and both extremes lean towards the ink.
const stopColor = (hex: string) =>
  `vec3(${[1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(",")})`;

const pressurePaint = `
vec3 pressureTint(float cp){
  float s=pressureScale(cp);
  if(painted){
    vec3 c=${stopColor(pressureStops[0][1])};
    ${pressureStops
      .slice(1)
      .map(([at, hex], i) => `c=mix(c,${stopColor(hex)},smoothstep(float(${pressureStops[i]![0]}),float(${at}),s));`)
      .join("\n    ")}
    return c;
  }
  vec3 rest=mix(surfaceTone,backdrop(),followTone);
  vec3 cool=mix(mix(rest,iceTone,smoothstep(0.,.62,-s)),inkTone,.42*smoothstep(.62,1.1,-s));
  vec3 warm=mix(mix(rest,vec3(${rgb(ember)}),smoothstep(0.,.7,s)),inkTone,.22*smoothstep(.7,1.,s));
  return s<0.?cool:warm;
}`;

const halfWing = (at: (v: number) => number) => Array.from({ length: 33 }, (_, i) => at(i / 32));

export const fragment = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
${projection}
uniform vec3 shift;
uniform vec2 tireSpin;
uniform sampler2D marks;
uniform sampler2D art;
uniform sampler2D dash;
// The track's sideways offset and curvature at even distances ahead.
uniform vec2 lane[${roadPoints}];
uniform sampler2DShadow depthMap;
in vec3 P,N;
in float lift;
// Ride and pitch the shadow atlas trails the body by.
uniform vec2 shadowLag;
in vec2 uv;
flat in int part;
out vec4 color;
float sq(float a){return a*a;}
float soft(float d,float width){return exp(-sq(d/width));}
float rideAt(vec3 p){return ride+pitch*(p.x+${-throatX});}
// 1 paints the pressure field, 2 writes it out for the probe and -1 mutes the car.
uniform int paintMode;
${surfacePressure({
  half: frontHalf,
  sweep: halfWing(sweep),
  rise: halfWing(v => frontRise(v, -4.13)),
  rearHalf: span / 2,
  tyres: [frontTyre, rearTyre].map((tyre, i) => ({ x: i ? 0 : frontAxle, height: hubHeight(tyre), radius: tyre.radius })),
  floor: floorPlan,
  slots: [slotRoot(floorPlan.cut), slotRoot(floorPlan.corner)],
})}
float hash(vec2 p){
  vec3 p3=fract(p.xyx*.1031);
  p3+=dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}
float visibility(vec3 p){
  vec3 q=lightSpace(p-vec3(0.,(shadowLag.x+shadowLag.y*(p.x+${-throatX}))*lift,0.))*vec3(.5,.5,.375)+.5;
  if(any(greaterThan(abs(q.xy-.5),vec2(.49))))return 1.;
  float result=0.;
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++)
    result+=texture(depthMap,q+vec3(vec2(i,j)*.00081,lightFrame.z>1.?-.00032:-.0011));
  return result/9.;
}
// The page gradient, sampled at this pixel: sky.x is the canvas top and
// sky.y its height as fractions of the page, sky.z the buffer height.
uniform vec3 sky;
uniform bool flaps;
uniform vec2 accent;
${toneUniforms}
vec3 backdrop(){
  float t=sky.x+(1.-gl_FragCoord.y/sky.z)*sky.y;
  return mix(paperTopTone,paperBottomTone,t);
}
${pressurePaint}
vec3 studio(vec3 r,float rough){
  float ceiling=soft(r.y-.69,.05+.27*rough);
  float stripe=soft(r.x+.31*r.z-.17,.051+.3*rough);
  float edge=soft(abs(r.z)-.88,.04+.22*rough);
  return vec3(.12,.15,.18)*(.51+.48*r.y)+
    vec3(.94,.965,1.)*(ceiling*(.62+.38*r.z)+stripe*.52*smoothstep(.02,.33,r.y)+edge*.29+.31*soft(r.x-.73,.04+.13*rough))
    +vec3(.45,.29,.17)*soft(r.y-.04,.056+.11*rough)*max(r.x,0.)
    +vec3(.43,.52,.63)*soft(r.y+.19*r.z-.23,.016+.19*rough)*smoothstep(.2,.82,-r.x);
}
// Two-over, two-under twill. Fade the tow relief before its projected
// period falls below the pixel footprint. Keep the resin reflection smooth.
float twill(vec3 p,vec3 r){
  vec2 q=vec2(p.x+.81*p.z,p.y-.73*p.z)*385.;
  q=mat2(.7071,-.7071,.7071,.7071)*q;
  float footprint=max(length(dFdx(q)),length(dFdy(q)));
  float warp=step(2.,mod(floor(q.x)+floor(q.y),4.));
  vec2 tow=fract(q)*2.-1.;
  float crown=1.-mix(tow.x*tow.x,tow.y*tow.y,warp);
  float lobe=mix(r.x+.61*r.z,r.y-.51*r.z,warp);
  return (crown*(.34+.94*soft(lobe,.45))-.47)*(1.-smoothstep(.20,.92,footprint));
}
// Where the cover's black panel starts, as a height, and where it ends.
float bandFront(float x){
  return .497+.168*smoothstep(-1.58,-1.25,x)+1.2*(.5*(x+1.17)+.5*sqrt(sq(x+1.17)+.0009));
}
float bandBack(float h){return -.41+(h<.665?1.2:.85)*(h-.665);}
void main(){
  int k=part>=40?part:part%20;
  vec3 p=P;
  bool frontAxle=p.x< -2.;
  // The rear wing shares its paint's materials with the endplates.
  bool wing=(k==15&&p.x>0.)||(k==18&&abs(p.z)<.566&&p.y>.7);
  float hubHeight=frontAxle?${hubHeight(frontTyre)}:${hubHeight(rearTyre)};
  if(k==11){
    if(eye.y<0.||paintMode==2)discard;
    vec2 g=abs(fract(p.xz*2.+.5)-.5);
    vec2 line=1.-smoothstep(vec2(0.),fwidth(p.xz)*2.1,g);
    float fade=1.-smoothstep(painted?.4:.89,painted?2.5:2.84,length(vec2(max(0.,abs(p.x+1.72)-1.54),p.z)));
    float halfWidth=frontAxle?${frontTyre.width / 2}:${rearTyre.width / 2};
    float wheelZ=frontAxle?${wheelCenter(frontTyre)}:${wheelCenter(rearTyre)};
    float contact=exp(-sq(min(abs(p.x),abs(p.x+${-frontAxle}))/.244)-sq((abs(p.z)-wheelZ)/halfWidth));
    float pool=exp(-sq((p.x+1.55)/2.)-sq(p.z/.735));
    float lit=visibility(p);
    float shade=painted?(.46+.54*lit)*(1.-.68*contact)*(1.-.51*pool):
      (1.-.38*(1.-lit)*(1.-smoothstep(1.4,2.6,length(vec2(p.x+1.72,p.z)))))*(1.-.5*contact)*(1.-.1*pool);
    vec3 ground=backdrop();
    if(road.z>0.){
      float ahead=max(0.,-1.8-p.x),along=road.x-1.8-p.x,at=min(ahead/${roadSpacing}.,${roadPoints - 1.01}),t=fract(at);
      vec2 from=lane[int(at)],to=lane[int(at)+1];
      float offset=mix(from.x,to.x,t)+${roadSpacing ** 2 / 2}.*mix(from.y,to.y,t)*t*(1.-t);
      float wide=abs(p.z-offset),px=fwidth(wide)+.01;
      // Marks across the road blur over the distance rolled in one frame.
      float blur=max(fwidth(along)*1.5,road.y);
      float stripe=clamp((abs(fract(along/2.)-.5)-.25)*2./max(blur,.02)+.5,0.,1.);
      stripe=mix(stripe,.5,smoothstep(.9,2.4,blur));
      float seam=(1.-smoothstep(.04,.04+blur*.5+px,abs(fract(along/12.)-.5)*12.))*.12/(.12+blur);
      float edge=1.-smoothstep(.09,.09+px,abs(wide-5.6));
      float kerb=smoothstep(5.7,5.7+px,wide)*(1.-smoothstep(6.7,6.7+px,wide))*smoothstep(.001,.004,abs(mix(from.y,to.y,t)));
      float verge=smoothstep(6.7,6.7+px,wide)*(1.-kerb);
      float rubber=exp(-sq((abs(p.z-offset)-.78)/.42));
      float grit=(hash(floor(vec2(along*3.,p.z*22.)))-.5)*(1.-smoothstep(.05,.5,max(blur*.6,px*6.)));
      float haze=exp(-sq(length(p.xz-eye.xz)/95.));
      if(painted){
        vec3 tone=vec3(.92,1.,1.08)*(.15-.045*rubber+.03*grit-.05*seam-.07*verge);
        tone=mix(tone,vec3(.62),edge);
        tone=mix(tone,mix(vec3(.86,.36,.04),vec3(.7),stripe),kerb);
        color=vec4(tone*shade*haze,haze);return;
      }
      float tone=.09+.05*rubber+.03*grit+.05*seam-.05*verge;
      tone=mix(tone,.5,edge*.8);
      vec3 mark=mix(mix(ground,inkTone,tone),mix(vec3(1.,.42,.12),surfaceTone,stripe),kerb*.85);
      color=vec4(mix(ground,mark*shade,haze),1.);return;
    }
    if(painted){
      float value=(.16+.035*max(line.x,line.y)+.07*pool)*shade;
      color=vec4(vec3(.92,1.,1.08)*value*fade,fade);return;
    }
    vec3 tone=ground*shade+(inkTone-ground)*.035*max(line.x,line.y);
    color=vec4(tone*fade,fade);return;
  }
  vec3 v=normalize(eye-p);
  vec3 n=normalize(dot(N,N)<.0001?cross(dFdx(p),dFdy(p)):N);
  if(dot(v,n)<0.)n=-n;
  float facing=max(0.,dot(n,v));
  vec3 key=normalize(vec3(-.44,1.,.63));
  if(paintMode>0){
    // The paint hides the materials, so skip their shading.
    int region;
    float cp=surfaceCp(p,n,k,lift,region);
    if(paintMode==2){color=encodePressure(cp,region);return;}
    float ao=eye.y<0.?1.:.57+.43*smoothstep(.0,.32,p.y);
    ao*=1.-.39*soft(length(vec2(p.x,p.y-${hubHeight(rearTyre)})),.394)*soft(abs(p.z)-.54,.21);
    vec3 tint=pressureTint(cp);
    if(painted){
      // Even light from every side keeps the scale readable, also from below.
      float form=.62+.22*n.y*n.y+.16*max(dot(key,n),0.)+.16*facing;
      vec3 c=tint*(form*mix(1.,ao,.45)+.4*pow(1.-min(facing,1.),4.))+.05*soft(reflect(-v,n).y-.69,.11);
      color=vec4(mix(c,vec3(1.),.34*isobars(cp)),1.);
      return;
    }
    float form=(.5+.5*dot(key,n))*(1.-.1*depthTone),rim=1.-min(facing,1.);
    vec3 c=tint*(eye.y<0.?.86+.14*facing:(.8+.3*form+.05*n.y)*mix(1.,ao,.4));
    c+=glowTone*(.2*pow(rim,2.6)+.34*pow(rim,7.)+.02)*.7*tint;
    color=vec4(mix(c,inkTone,.3*isobars(cp)),1.);
    return;
  }
  vec3 r=reflect(-v,n);
  float sun=visibility(p+n*(lightFrame.z>1.?.0007:.003));
  p-=shift;
  float ao=1.,z=abs(p.z);
  // Contact shade follows the bodywork. The power unit sets its own below.
  if(part<40){
    // A work light from below while the camera inspects the painted floor.
    ao=painted&&eye.y<0.?1.:.57+.43*smoothstep(.0,.32,p.y);
    ao*=1.-.39*soft(length(vec2(p.x,p.y-${hubHeight(rearTyre)})),.394)*soft(abs(p.z)-.54,.21);
    if(p.x< -3.64){
      ao*=1.-.39*soft(z-.715,.031)*soft(p.y-rideAt(p)-.136,.116);
      ao*=1.-.45*soft(z-.15,.038)*soft(p.x+4.105,.1)*soft(p.y-rideAt(p)-.11,.075);
    }
    ao*=1.-.39*soft(p.x+2.23,.43)*soft(z-.818,.068)*soft(p.y-rideAt(p)-.11,.09);
    ao*=1.-.34*soft(p.x+2.23,.38)*soft(z-.814,.125)*soft(p.y-rideAt(p)-.06,.055);
    ao*=1.-.58*soft(p.x+2.2,.2)*soft(z-.4,.1)*soft(p.y-rideAt(p)-.54,.105);
    ao*=1.-.35*soft(p.x+2.115,.046)*soft(z-.61,.029)*soft(p.y-rideAt(p)-.645,.025);
    ao*=1.-.32*soft(p.x+2.09,.059)*soft(z-.385,.04)*soft(p.y-rideAt(p)-.645,.035);
    ao*=1.-.43*soft(p.x+1.34,.61)*soft(z-.46,.22)*soft(p.y-rideAt(p)-.185,.21);
    ao*=1.-.41*soft(length(vec2(p.x+${-frontAxle},p.y-${hubHeight(frontTyre)})),.334)*soft(z-.61,.192);
    if(lightFrame.z>1.6&&lightFrame.w<1.)ao=mix(ao,1.,.54);
  }
  float grain=hash(floor(gl_FragCoord.xy))-.5;
  if(painted){
    float diffuse=.32+.293*max(n.y,0.)+.53*max(dot(key,n),0.)*sun+.09*max(n.x,0.);
    if(part<40&&lightFrame.z>1.6&&lightFrame.w<1.)
      diffuse+=.19*facing+.21*max(dot(n,normalize(vec3(-.8,.52,-.69))),0.);
    vec3 ink=vec3(.057,.058,.062);
    float rough=.24,shine=.36;
    if(part<40){
      if(k==1||k==13){
        ink=vec3(1.,.475,.047);
        rough=.165;shine=.25;
        if(k==1){
          float h=p.y-rideAt(p);
          float belt=.213+.147*(p.x+3.9)-.058*smoothstep(-2.59,-1.99,p.x);
          belt=mix(belt,.502,smoothstep(-2.29,-2.05,p.x));
          belt*=1.-smoothstep(-1.8,-1.5,p.x);
          float aa=max(.0005,.55*fwidth(h-belt));
          if(p.x< -1.28)ink=mix(vec3(.065,.069,.078),ink,smoothstep(-aa,aa,h-belt));
          if(p.x< -3.86)ink=vec3(.065,.069,.078);
          // Behind the bare lip the airbox is teal, down to its floor.
          if(p.x> -1.5){
            float band=h-.815,edge=.55*fwidth(band)+.0005;
            ink=mix(ink,vec3(.012,.185,.225),smoothstep(-edge,edge,band));
            // The opening under it is lined with bare carbon.
            if(p.x<${airboxFoot + 0.0002}&&h>.7&&h<.805)
              ink=mix(ink,vec3(.05,.051,.054),(1.-smoothstep(.128,.136,z))*(h<${deck + 0.001}?smoothstep(-.0035,-.0015,h-${deck}):1.-smoothstep(.6,.72,abs(n.z))));
          }
          // Baku's black panel rises from the pod in a step, climbs over the spine, and ends where the tail turns orange.
          float front=h-bandFront(p.x),back=p.x-bandBack(h);
          float fore=.55*fwidth(front)+.0005,aft=.55*fwidth(back)+.0005;
          float black=(1.-smoothstep(-fore,fore,front))*step(-1.62,p.x)*(1.-smoothstep(-aft,aft,back));
          ink=mix(ink,vec3(.06,.067,.086),black);
          // Photos show it satin beside the glossy orange and teal.
          rough=mix(rough,.5,black);
          if(p.x> -.7)ink=mix(ink,vec3(1.,.475,.047),smoothstep(-aft,aft,back));
          // The cover's shut line climbs from the pod beside the halo's foot, runs aft under the airbox, then turns up over it.
          float sill=h-.656+.33*sq(min(p.x+1.24,0.));
          vec2 shut=(p.x< -1.4?vec2(-1.652-p.x,sill):vec2(p.x+1.19,-sill))+.026;
          float gap=abs(length(max(shut,0.))+min(max(shut.x,shut.y),0.)-.026),px=max(fwidth(gap),.0001);
          if(p.x> -1.68&&p.x< -1.15&&z>(p.x< -1.4?.14:0.))ink*=1.-.77*(1.-smoothstep(.0006,.0006+px,gap))*min(1.,.0018/px);
          // The survival cell's lower side is satin weave, back to the floor's inlet.
          float satin=smoothstep(-2.95,-2.75,p.x)*(1.-smoothstep(-1.75,-1.6,p.x))*(1.-smoothstep(.26,.38,h));
          if(satin>0.){
            ink=mix(ink,vec3(.05,.051,.054)+.05*twill(p,r),satin);
            rough=mix(rough,.62,satin);
          }
          // Bare carbon below the sidepod overhang, and under the cover behind it.
          if(p.x> -1.8 && p.x<.4 && h<mix(.31,.41,smoothstep(-.7,-.45,p.x)))ink=vec3(.057,.058,.062);
        }
        if(k==13){
          float edge=p.y-rideAt(p)-.196-.11*(p.x+.84);
          if(abs(p.z)<.024)edge=p.y-rideAt(p)-.724+.239*(p.x+.78);
          ink=mix(vec3(.061,.071,.094),vec3(1.,.265,.046),smoothstep(.044,.05,edge));
          ink=mix(ink,vec3(1.,.475,.047),smoothstep(.156,.162,edge));
          ink*=1.-.68*soft(edge-.024,.007);
          if(abs(p.z)<.024){
            float h=p.y-rideAt(p);
            ink=mix(vec3(.054,.057,.06),vec3(1.,.475,.047),smoothstep(-.001,.001,p.x-bandBack(h)));
            ink=mix(ink,vec3(.012,.185,.225),smoothstep(-.001,.001,h-bandFront(p.x)));
          }
        }
      }
      if(k==14){
        float angle=fract(uv.y+.17);
        float bodyU=max(0.,(uv.x-.2)/.8);
        float split=sin(bodyU*10.+.35)*.023+.068;
        float paintMask=smoothstep(split,split+.002,angle)*(1.-smoothstep(.38,.382,angle));
        // Bare carbon wraps the leading shoulder, and the last of the tail behind its orange tip.
        paintMask*=smoothstep(.04,.042,bodyU+.24*(angle-.38))*(1.-smoothstep(.735,.737,bodyU));
        float slant=bodyU-.3*(angle-.18);
        paintMask*=1.-smoothstep(.195,.197,slant)+smoothstep(.41,.412,slant);
        ink=mix(vec3(.063,.072,.09),vec3(1.,.475,.047),paintMask);
        float panel=min(abs(bodyU-.12),abs(bodyU-.57));
        float footprint=max(fwidth(bodyU),.0001);
        float seam=(1.-smoothstep(.00045,.00045+footprint,panel))*min(1.,.0015/footprint);
        ink*=1.-.77*seam*(1.-smoothstep(.36,.414,angle));
        rough=.174;
      }
      if(k==18&&!wing){
        float h=p.y-rideAt(p);
        float line=min(h-.528-.07*(p.x-.3)-.01*sin(24.*p.x),p.x-.192-.8*max(0.,.64-h)-.012*soft(h-.665,.03));
        ink=mix(vec3(.054,.055,.057),vec3(1.,.46,.034),smoothstep(0.,.002,line));
        rough=.18;
      }
      if(wing){
        // Orange lies between a bare carbon nose and end strips. The middle flap carries the lettering.
        float chordwise=.5-.5*cos(uv.x*3.14159),across=abs(uv.y-.5);
        bool top=k==18&&(p.x>.45||p.y-rideAt(p)>.825);
        float paintAt=min(min(chordwise-(k==15?.3:top?.24:.17),(top?.84:k==15?.97:.82)-chordwise),(.478-across)*5.);
        float text=k==15?texture(marks,vec2(uv.y,.802+.194*clamp((.95-chordwise)/.62,0.,1.))).r:0.;
        ink=mix(vec3(.054,.055,.057)+.05*twill(p,r),vec3(1.,.46,.034),smoothstep(0.,.02,paintAt)*(1.-text));
        rough=.2;
        // The actuator's pod is carbon up its front, over the top and at its back corner.
        float h=p.y-rideAt(p);
        if(k==18&&abs(p.z)<.03&&p.x<.355&&h>.757){
          float edge=min(.02-length(max(.02-vec2(p.x-.204,.907-h-.12*(p.x-.2)),0.)),length(max(vec2(.301-p.x,h-.789),0.))-.014);
          ink=mix(vec3(.054,.055,.057)+.05*twill(p,r),vec3(1.,.46,.034),smoothstep(0.,.0015,edge));
        }
      }else if(k==15){
        float band=n.z*p.z<0.?-1.:min(min(min(uv.y-.124,.939-uv.y),uv.x-.048),.72-uv.x+.58*(uv.y-.5));
        ink=mix(vec3(.067,.073,.082),vec3(1.,.49,.054),smoothstep(0.,.007,band));
        rough=.155;shine=.29;
      }
      if(k==16){ink=vec3(.095,.097,.101);rough=.28;shine=.3;}
      if(k==17){
        float radius=length(vec2(frontAxle?p.x+${-frontAxle}:p.x,p.y-hubHeight));
        ink=mix(vec3(.12,.124,.128),vec3(1.,.48,.043),soft(radius-.181,.0017));
        shine=.61;
        rough=.197;
      }
      if(k==2||k==9){
        rough=.74;shine=.196;
        float wear=sin(840.*p.z+sin(p.y*55.)*.08)*(1.-smoothstep(.3,2.7,fwidth(p.z)*840.));
        ink=vec3(.083,.084,.087)+.036*grain+.034*soft(abs(n.z)-.49,.23)+.007*wear;
        if(k==9){
          vec2 d=vec2(p.x< -2.?p.x+${-frontAxle}:p.x,p.y-hubHeight);
          float angle=frontAxle?tireSpin.x:tireSpin.y;
          d=mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*d;
          vec2 st=vec2(d.x*sign(p.z),-d.y)/.7+.5;
          float mark=texture(marks,vec2(st.x,st.y*.80)).r;
          ink=mix(ink,vec3(.89,.901,.905),mark);
        }
      }
      if(k==3||k==7){
        ink=k==3?vec3(.32,.341,.366):vec3(.334,.328,.317);
        rough=k==3?.25:.185;shine=.86;
      }
      if(k==19){ink=vec3(.24,.295,.338);rough=.055;shine=1.12;}
      if(k==4)ink=vec3(.11,.125,.153);
      if(k==5){color=vec4(1.,.078+.28*pow(facing,6.),.02,1.);return;}
      if(k==6){ink=vec3(.18,.20,.223);shine=.323;}
      if(k==8){
        float stamp=texture(marks,vec2(uv.x,.802+.194*(1.-uv.y))).r;
        if(stamp<.25)discard;
        ink=abs(p.z)<.08?vec3(.96):vec3(.03,.04,.058);
        shine=.13;
      }
      if(k==0||k==12||k==10||k==16){
        float loom=twill(p,r);
        ink=(k==16?vec3(.078,.081,.086):vec3(.049,.05,.053))+loom*.05;
        rough=k==0?.31:.164;
        shine=(k==0?.178:.276)+.092*loom;
        // The floor is bare, satin weave, with no lacquer to glint.
        float h=p.y-rideAt(p);
        float bare=step(.5,lift)*step(-2.6,p.x)*(1.-smoothstep(.2,.24,h))*(1.-smoothstep(.3,.36,p.x))*max(1.-smoothstep(.66,.74,z),smoothstep(-1.95,-1.75,p.x));
        // So is the airbox's lip.
        bare=max(bare,step(.7,h)*step(abs(p.x+1.41),.11)*step(z,.13));
        rough=mix(rough,.62,bare);
        if(k==10){
          float t=.5+.5*cos(uv.x*3.14159);
          float text=texture(marks,vec2(1.-uv.y,.802+.194*t)).r;
          ink=mix(ink,vec3(1.95,2.,2.1),text);
        }
      }
    }else{
      float tool=.012*grain;
      diffuse=.34+.24*max(n.y,0.)+.61*max(dot(key,n),0.)*sun+.17*facing;
      ao=.82+.18*smoothstep(0.,.19,p.y);
      ink=vec3(.291,.309,.331);rough=.19;shine=.83;
      if(part==41){ink=vec3(.424,.437,.449);rough=.116;shine=.95;}
      if(part==60){ink=texture(art,uv).rgb*1.12;rough=.42;shine=.16;}
      if(part==61){
        vec3 lit=texture(dash,uv).rgb;
        color=vec4(lit+studio(r,.12)*(.018+.12*pow(1.-facing,4.)),1.);
        return;
      }
      if(part==62){
        float loom=twill(vec3(uv,0.),r);
        ink=vec3(.086,.09,.096)+.05*loom;rough=.2;shine=.25+.09*loom;tool*=.3;
      }
      if(part==50){ink=vec3(.012,.185,.225);rough=.18;shine=.3;tool=0.;}
      if(part==42){ink=vec3(.07,.078,.083);rough=.35;shine=.21;}
      if(part==49){
        float phase=uv.y*150.79645;
        float twillAmt=cos(phase)*sin(uv.x*760.+phase)*(1.-smoothstep(.7,2.8,fwidth(phase)));
        ink=vec3(.079,.082,.087)+.005*twillAmt;rough=.31;shine=.205+.009*twillAmt;
        tool*=.18;
      }
      if(part==51){ink=vec3(.92,.63,.2);rough=.2;shine=.8;}
      if(part==44||part==46){ink=vec3(.77,.322,.118);rough=.23;}
      if(part==45){ink=vec3(1.,.405,.043);rough=.22;shine=.29;}
      if(part==47){
        float heat=(1.-smoothstep(.31,.78,uv.x))*step(p.x,-.62);
        ink=mix(vec3(.114,.102,.098),vec3(.279,.191,.123),heat*.76);
        ink=mix(ink,vec3(.167,.146,.19),soft(heat-.55,.25));
        rough=.33;shine=.42;
      }
      if(part==48){ink=vec3(.279,.287,.295);rough=.34;shine=.49;tool*=2.4;}
      ink+=tool;
    }
    float fresnel=pow(1.-clamp(facing,0.,1.),4.);
    vec3 env=studio(r,rough);
    if(k==3||k==7||k==41||k==43||k==44||k==46||k==47||k==48||k==51){
      // Brushed metals broaden the strip light along the grinding direction.
      float brush=soft(r.y-.45*r.z-.31,.045+rough*.32)*(.27+.73*abs(r.x));
      env=(env+vec3(.42,.435,.45)*brush)*mix(vec3(1.),ink/max(.001,max(ink.r,ink.b)),k==47?.35:.78);
      env=env/(1.+.34*env);
      if(k==7)env*=vec3(1.,.995,.98);
    }
    vec3 c=ink*diffuse+env*(shine+.33*fresnel)*(part>=40?.55+.45*sun:.31+.69*sun);
    // Daylight fills the open cockpit.
    if(road.z>0.&&k!=1&&(k<13||k>18||k==16))c=c*1.3+ink*.14;
    c+=vec3(.26,.315,.407)*fresnel*(1.-rough*.64);
    if(k==1||k==13||k==14||k==15||k==18){
      float lacquer=1.-smoothstep(.31,.62,rough);
      c+=vec3(.255,.257,.26)*soft(r.y+.21*r.z-.45,.025)*smoothstep(.28,.81,-r.x)*(.48+.52*sun)*lacquer;
      c+=vec3(.119,.118,.111)*soft(r.x+.47*r.z-.35,.082)*smoothstep(.2,.7,r.y)*lacquer;
    }else if(k==0||k==12){
      c+=vec3(.264,.257,.242)*soft(r.z-.39*r.x-.275,.023)*smoothstep(-.06,.52,r.y)*(1.-smoothstep(.31,.62,rough));
    }
    if(eye.y<0.)c+=vec3(.44,.46,.49)*pow(max(dot(n,normalize(vec3(.42,-1.,.2*sign(p.z)))),0.),7.);
    c*=ao;
    // Vortices glow orange and blue. A quiet car keeps them apart from its paint.
    if(paintMode<0)c=mix(vec3(dot(c,vec3(.3,.59,.11))),c,.2)*.55;
    color=vec4(c+.012*grain,1.);
    return;
  }
  // Every line surface is one tone close to the ground. Form comes from a
  // wrapped key light and a thin falloff at grazing angles.
  float lift=.06,sheen=1.;
  if(k==2||k==9){lift=-.05;sheen=.6;}
  if(k==0||k==6||k==12||k==16){lift=.03;sheen=.9;}
  if(k==3||k==7||k==17||k==19){lift=.1;sheen=1.2;}
  if(part>=40){
    lift=part==42||part==49||part==62?.02:part==41?.14:.09;
    ao=.82+.18*smoothstep(0.,.19,p.y);
  }
  float form=(.5+.5*dot(key,n))*mix(1.-.4*depthTone,1.,sun);
  vec3 c=mix(surfaceTone,backdrop(),followTone)*(baseTone+lift+.2*(form-.55)+.06*n.y)*mix(1.,ao,.65*depthTone);
  float rim=1.-facing;
  float falloff=.2*pow(rim,2.6)+.34*pow(rim,7.);
  c+=glowTone*(falloff+.035*soft(r.y-.62,.22))*sheen*mix(.5,1.,ao);
  if(k==9){
    vec2 d=vec2(p.x< -2.?p.x+${-frontAxle}:p.x,p.y-hubHeight);
    float angle=frontAxle?tireSpin.x:tireSpin.y;
    d=mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*d;
    vec2 st=vec2(d.x*sign(p.z),-d.y)/.7+.5;
    c=mix(c,inkTone,.3*texture(marks,vec2(st.x,st.y*.80)).r);
  }
  if(k==10){
    float t=.5+.5*cos(uv.x*3.14159);
    c=mix(c,inkTone,.32*texture(marks,vec2(1.-uv.y,.802+.194*t)).r);
  }
  if(k==8){
    if(texture(marks,vec2(uv.x,.802+.194*(1.-uv.y))).r<.25)discard;
    c=mix(c,inkTone,.22);
  }
  if(k==5)c=mix(c,inkTone,.55);
  if(part==61){
    // Ink on paper: the display keeps its hues and inverts its greys.
    vec3 lit=texture(dash,uv).rgb;
    float top=max(lit.r,max(lit.g,lit.b)),hue=top-min(lit.r,min(lit.g,lit.b));
    c=mix(mix(surfaceTone,inkTone,smoothstep(.05,.9,top)),lit,smoothstep(.12,.4,hue));
  }
  if(part==60){
    vec3 paint=texture(art,uv).rgb;
    float top=max(paint.r,max(paint.g,paint.b)),hue=top-min(paint.r,min(paint.g,paint.b));
    c=mix(mix(c,inkTone,.86*smoothstep(.2,.85,top)),paint*(.72+.34*form)+glowTone*falloff*.5,smoothstep(.1,.34,hue));
  }
  // The one warm note: the flap last adjusted, brightest at its trailing
  // edge and fading forward, or the engaged gear in the power unit.
  vec3 ember=vec3(${rgb(ember)});
  float warm=0.;
  if(flaps&&(k==12||k==10||wing)){
    bool rearWing=p.x> -2.;
    float tip=smoothstep(rearWing?.45:.7,1.,uv.x);
    warm=(rearWing?accent.x*smoothstep(${(wingEnd - 0.07).toFixed(3)},${(wingEnd - 0.035).toFixed(3)},p.x):accent.y*.85)*tip*tip;
  }
  if(part==46)warm=1.;
  if(part==44||part==45)warm=.14;
  c=mix(c,ember*(.82+.22*facing)+vec3(.12,.1,.08)*falloff,warm);
  color=vec4(c+.008*grain,1.);
}`;

/** The car's own finish alone, painted or in line, with no pressure to show. */
export const finishFragment = (painted: boolean) =>
  fragment.replace("uniform bool painted;", `const bool painted=${painted};`).replace("uniform int paintMode;", "const int paintMode=0;");

const palette = `
${toneUniforms}
// Real runs blue, green and red. In line, suction cools to ice, pressure warms to ember,
// and air near ambient settles to a quiet tone close to the ground.
vec3 pressure(float cp){
  if(painted){
    vec3 green=vec3(.20,.909,.58);
    vec3 yellow=vec3(1.,.85,.16);
    return cp<0.?mix(green,vec3(.09,.564,1.),smoothstep(0.,1.36,-cp)):
      mix(mix(green,yellow,smoothstep(.0,.275,cp)),vec3(1.,.157,.048),smoothstep(.275,.75,cp));
  }
  return cp<0.?mix(calmTone,iceTone,smoothstep(0.,1.36,-cp)):
    mix(calmTone,vec3(${rgb(ember)}),smoothstep(.04,.75,cp));
}`;

export const dyeVertex = `#version 300 es
${projection}
${palette}
layout(location=0) in vec3 pos;
layout(location=1) in vec3 sampleData;
uniform float pixelHeight;
uniform bool volume;
uniform bool meanWake;
uniform int quiet;
uniform bool handoff;
uniform highp sampler3D motion;
uniform float cycle,gain;
// Pack x and time along texture depth, sampling strictly between cell
// centres of the same frame. The tunnel's lateral coordinate varies fastest.
vec4 residual(vec3 p,float t){
  float station=clamp((p.x-.75)*4.,0.,10.);
  vec3 cell=clamp(vec3(abs(p.z)*8.,p.y*8.,station+.5),vec3(.5),vec3(11.5,11.5,10.5));
  float frame=mod(t*5.,20.);
  vec3 uv=cell/vec3(12.,12.,220.);
  vec4 a=texture(motion,uv+vec3(0,0,floor(frame)/20.));
  vec4 b=texture(motion,uv+vec3(0,0,mod(floor(frame)+1.,20.)/20.));
  return (mix(a,b,fract(frame))*255.-128.)/127.*vec4(${motionScale.join(",")})*gain;
}
out vec3 dye;
out float distanceAlong;
out float edge;
out float fade;
void main(){
  float cp=sampleData.x;
  dye=pressure(cp);
  edge=sampleData.z;
  fade=smoothstep(-5.52,-4.39,pos.x)*(1.-smoothstep(.76,2.45,pos.x));
  distanceAlong=sampleData.y;
  vec3 location=pos;
  if((meanWake || !handoff) && pos.x>.75){
    float blend=smoothstep(.75,1.02,pos.x)*(1.-smoothstep(1.4375,1.6875,max(pos.y,abs(pos.z))));
    vec4 delta=residual(pos,cycle);
    // Short backward characteristic, trapezoidal integration of the
    // perturbation about the mean path. Preserve road and symmetry planes.
    float axial=meanWake&&!volume?cp:sqrt(max(.04,1.-cp));
    vec3 stepX=vec3(.2*axial,0,0);
    vec3 drift=.1*(delta.xyz+2.*residual(pos-stepX,cycle-.2).xyz+residual(pos-2.*stepX,cycle-.4).xyz);
    location+=blend*drift*vec3(1.,smoothstep(0.,.0625,pos.y),clamp(pos.z*16.,-1.,1.));
    cp+=blend*(meanWake&&!volume?delta.x:delta.w);
    dye=pressure(cp);
  }
  if(meanWake){
    fade=smoothstep(.75,1.02,pos.x)*(1.-smoothstep(2.52,3.25,pos.x));
    if(!volume){
      float speed=cp;
      // Slow air warms to sand; only stalled and reversed flow reaches the accent.
      float slow=1.-speed;
      dye=speed>1.?pressure(-2.72*slow):painted?pressure(.625*slow):mix(mix(calmTone,sandTone,smoothstep(.05,.9,slow)),vec3(${rgb(ember)}),smoothstep(.85,1.2,slow));
      fade*=(.48+.37*smoothstep(.0,.5,abs(1.-speed)))*mix(.26,1.,smoothstep(.02,.14,abs(1.-speed)));
    }else fade*=.6;
  }else if(volume){
    fade*=.19+.56*smoothstep(.06,.52,abs(cp));
  }else{
    if(!handoff)fade=.78*smoothstep(-5.52,-4.39,pos.x)*(1.-smoothstep(2.52,3.25,pos.x));
  }
  if(!volume || meanWake){
    // Synthetic sub-grid mixing, distinct from the solved residual. A
    // cross-plane streamfunction gives paired lateral and vertical motion.
    // Integer harmonics stay continuous when the particle clock wraps.
    float wheel=pos.x< -1.7?pos.x+${-frontAxle}:pos.x;
    float centre=pos.x< -1.7?${wheelCenter(frontTyre)}:${wheelCenter(rearTyre)};
    float lateral=abs(pos.z)-centre;
    float spread=.20+.085*max(wheel,0.);
    float tyre=smoothstep(.37,.95,wheel)*(1.-smoothstep(1.75,3.65,wheel))
      *exp(-pow(abs(lateral)/spread,2.))*(1.-smoothstep(.42,.87,pos.y));
    if(pos.x< -1.7)tyre*=smoothstep(.88,.96,abs(pos.z));
    float phase=6.2831853*(wheel*1.38-time)/${phasePeriod};
    float side=sign(pos.z);
    if(tyre>.0001){
      // Different wavelengths convect together at 0.72 free-stream speed.
      // Take the curl of each mode before tapering the sheet at its edges.
      vec4 wave=vec4(9.,17.,29.,47.)*phase+side*vec4(1.,-2.,1.7,.4)
        +vec4(4.,-7.,12.,20.)*pos.y+vec4(3.,8.,-14.,23.)*lateral;
      vec4 modes=sin(wave)*vec4(.010,.003,.0012,.0004);
      vec2 curl=vec2(dot(modes,vec4(3.,8.,-14.,23.)),dot(modes,vec4(-4.,7.,-12.,-20.))*side);
      location.yz+=tyre*curl*vec2(smoothstep(.03,.16,pos.y),smoothstep(.0,.25,abs(pos.z)));
      if(!meanWake)fade=max(fade,tyre*(1.-smoothstep(2.25,3.6,wheel)))*(1.+.24*tyre);
    }
    float tip=smoothstep(.58,1.22,pos.x)*smoothstep(.45,.78,pos.y)*(1.-smoothstep(.04,.18,abs(abs(pos.z)-.55)));
    if(tip>0.){
      float angle=6.2831853*(pos.x*1.12-time)/${phasePeriod};
      location.yz+=.011*tip*vec2(sin(39.*angle+side)+.41*sin(83.*angle),cos(47.*angle+side));
    }
  }
  if(handoff&&!meanWake){
    fade*=1.-smoothstep(.75,1.02,pos.x);
    if(!volume){dye=calmTone;fade*=.33;}
  }
  if(quiet>0){dye=vec3(.55,.62,.7);fade*=quiet>1?.18:.32;}
  // Paths are traced around the level car. Shear them with the pitched body.
  // Fade the shear out ahead of the nose, behind the gearbox and at the road.
  float onCar=smoothstep(-5.6,-4.9,location.x)*(1.-smoothstep(.8,1.5,location.x))*smoothstep(0.,.04,location.y);
  location.y+=pitch*(location.x+${-throatX})*onCar;
  gl_Position=project(location);
  vec2 normal=normalize(vec2(-up.x,across.x+.0001));
  float width=clamp(.0105/scale.y,.0035,.011);
  float pixels=width*scale.y*pixelHeight/(2.*gl_Position.w);
  float halfWidth=max(.95,pixels);
  fade*=min(1.,pixels/halfWidth);
  gl_Position.xy+=normal*edge*halfWidth*2.*gl_Position.w/pixelHeight*vec2(scale.x/scale.y,1.);
}`;

export const dyeFragment = `#version 300 es
precision highp float;
in vec3 dye;
in float distanceAlong,edge,fade;
uniform float time;
uniform highp sampler2D sceneDepth;
uniform bool hardwareDepth;
out vec4 color;
void main(){
  float advected=(distanceAlong-time)*${particleRate};
  float cell=mod(floor(advected),256.);
  float noise=fract(cell*.61803399+fract(cell*.037)*cell);
  float delta=fract(advected)-(.5+.345*noise);
  float aa=clamp(fwidth(advected)*.55,.018,.135);
  float head=1.-smoothstep(.025,.052+aa,abs(delta));
  float tail=smoothstep(-.49,0.,delta)*(1.-smoothstep(0.,.035+aa,delta));
  float radial=1.-smoothstep(.09,1.,abs(edge));
  float intensity=smoothstep(.055,.31,fract(noise*13.73));
  float alpha=(.126+intensity*(.54*tail+.33*head))*fade*radial;
  if(alpha<.004)discard;
  if(!hardwareDepth&&gl_FragCoord.z>texelFetch(sceneDepth,ivec2(gl_FragCoord.xy),0).r)discard;
  color=vec4(dye*alpha,alpha);
}`;

// Contours come from the resolved depth, like a pencil following a form:
// inked where a surface stands in front of something farther away, and
// fainter where the surface folds. The road and the empty ground draw none.
export const contourFragment = `#version 300 es
precision highp float;
${projection}
uniform sampler2D image;
uniform highp sampler2D sceneDepth;
uniform int reach;
uniform int stride;
${toneUniforms}
out vec4 color;
const float far=1e4;
ivec2 size;
// The camera never rolls, so height along a ray depends on the row alone.
float distanceAt(ivec2 q){
  q=clamp(q,ivec2(0),size-1);
  float d=texelFetch(sceneDepth,q,0).r;
  if(d>=1.)return far;
  float row=(float(q.y)+.5)/float(size.y)*2.-1.;
  float z=twiceNear/(2.01-2.*d);
  // Resolved depth loses precision with distance, and its sample sits up to half a pixel off centre, so the road's tolerance grows with both.
  return eye.y+z*(forward.y+up.y*row/scale.y)<.0015+z*max(.0012,up.y/(float(size.y)*scale.y))?far:z;
}
float c,gap;
float farther(ivec2 q){return smoothstep(gap,2.*gap,distanceAt(q)-c);}
void main(){
  ivec2 q=ivec2(gl_FragCoord.xy);
  size=textureSize(sceneDepth,0);
  vec4 base=texelFetch(image,q,0);
  c=distanceAt(q);
  if(c>=far){color=base;return;}
  gap=.03*c;
  float edge=.3*(farther(q+ivec2(1,0))+farther(q+ivec2(-1,0))+farther(q+ivec2(0,1))+farther(q+ivec2(0,-1)))
    +.2*(farther(q+ivec2(1,1))+farther(q+ivec2(-1,-1))+farther(q+ivec2(1,-1))+farther(q+ivec2(-1,1)));
  float east=distanceAt(q+ivec2(reach,0)),west=distanceAt(q-ivec2(reach,0));
  float north=distanceAt(q+ivec2(0,reach)),south=distanceAt(q-ivec2(0,reach));
  edge+=.2*(smoothstep(gap,2.*gap,east-c)+smoothstep(gap,2.*gap,west-c)+smoothstep(gap,2.*gap,north-c)+smoothstep(gap,2.*gap,south-c));
  float fold=0.;
  if(max(east,west)<far)fold=abs(east+west-2.*c)/c;
  if(max(north,south)<far)fold=max(fold,abs(north+south-2.*c)/c);
  // A soft falloff inside the outline: a golden-angle spiral of taps
  // finds nearby farther surfaces without the rings a fixed pattern leaves.
  // While a flap is dragged or the car drives past, every third tap stands in for the full set.
  float glow=0.,weight=0.;
  float turn=6.2831*fract(52.98*fract(.0671*gl_FragCoord.x+.00584*gl_FragCoord.y));
  for(int i=0;i<6;i+=stride){
    float radius=float(reach)*(1.6+float(i)),angle=2.39996*float(i)+turn,w=1.-float(i)/7.;
    glow+=farther(q+ivec2(round(radius*vec2(cos(angle),sin(angle)))))*w;
    weight+=w;
  }
  glow*=3.857/weight;
  float line=max(min(1.,edge*1.6),.5*smoothstep(.0035,.011,fold));
  vec3 lit=base.rgb+glowTone*base.a*.065*glow;
  color=vec4(mix(lit,inkTone*base.a,.92*line),base.a);
}`;
