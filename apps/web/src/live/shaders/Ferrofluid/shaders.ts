import { DROPS, FLANK, HALF, REACH, SPIKES, TIP } from "./blob";

/** Texels along each side of the map of the surface. */
export const SKIN = 288;
/** The magnet, and then each loose drop. */
export const BEADS = DROPS + 1;

const float = (value: number) => (Number.isInteger(value) ? `${value}.` : `${value}`);

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
const float HALF=${float(HALF)};
const float FLOOR=${float(-HALF)};
`;

/** Every way out from the drop's middle, folded flat onto a square. */
const FOLD = `
vec2 flatten(vec3 n){
  n/=abs(n.x)+abs(n.y)+abs(n.z);
  vec2 p=n.y>=0.?n.xz:(1.-abs(n.zx))*vec2(n.x<0.?-1.:1.,n.z<0.?-1.:1.);
  return p*${float(0.5 - 1 / SKIN)}+.5;
}
vec3 unfold(vec2 uv){
  vec2 p=(uv-.5)/${float(0.5 - 1 / SKIN)};
  vec3 n=vec3(p.x,1.-abs(p.x)-abs(p.y),p.y);
  if(n.y<0.) n.xz=(1.-abs(n.zx))*vec2(n.x<0.?-1.:1.,n.z<0.?-1.:1.);
  return normalize(n);
}
`;

/** The surface all the way round, worked out once a frame: which way it faces, and how far out it is. */
export const SKIN_FRAGMENT = `${HEAD}${FOLD}
uniform vec4 spikes[${SPIKES}];
uniform vec4 reach;
uniform float body;
uniform float egg[6];
uniform float pear[10];
out vec4 skin;
void main(){
  vec3 n=unfold(gl_FragCoord.xy/${float(SKIN)});
  float far=body;
  vec3 slope=vec3(0.);
  for(int i=0;i<${SPIKES};i++){
    float turned=2.-2.*dot(n,spikes[i].xyz);
    if(turned>.8) continue;
    float s=sqrt(max(0.,turned)+${float(TIP * TIP)});
    float h=spikes[i].w*exp((${float(TIP)}-s)*${float(1 / FLANK)});
    far+=h;
    slope+=spikes[i].xyz*(h*${float(1 / FLANK)}/s);
  }
  float s=sqrt(max(0.,2.-2.*dot(n,reach.xyz))+${float(REACH.tip ** 2)});
  float h=reach.w*exp((${float(REACH.tip)}-s)*${float(1 / REACH.flank)});
  far+=h;
  slope+=reach.xyz*(h*${float(1 / REACH.flank)}/s);
  vec3 q=n*n;
  far+=dot(vec3(egg[0],egg[1],egg[2]),q)+egg[3]*n.x*n.y+egg[4]*n.x*n.z+egg[5]*n.y*n.z;
  slope+=vec3(2.*egg[0]*n.x+egg[3]*n.y+egg[4]*n.z,2.*egg[1]*n.y+egg[3]*n.x+egg[5]*n.z,2.*egg[2]*n.z+egg[4]*n.x+egg[5]*n.y);
  far+=pear[0]*q.x*n.x+pear[1]*q.y*n.y+pear[2]*q.z*n.z+pear[3]*q.x*n.y+pear[4]*q.x*n.z+pear[5]*q.y*n.x+pear[6]*q.y*n.z+pear[7]*q.z*n.x+pear[8]*q.z*n.y+pear[9]*n.x*n.y*n.z;
  slope+=vec3(3.*pear[0]*q.x+2.*pear[3]*n.x*n.y+2.*pear[4]*n.x*n.z+pear[5]*q.y+pear[7]*q.z+pear[9]*n.y*n.z,
    3.*pear[1]*q.y+pear[3]*q.x+2.*pear[5]*n.y*n.x+2.*pear[6]*n.y*n.z+pear[8]*q.z+pear[9]*n.x*n.z,
    3.*pear[2]*q.z+pear[4]*q.x+pear[6]*q.y+2.*pear[7]*n.z*n.x+2.*pear[8]*n.z*n.y+pear[9]*n.x*n.y);
  slope-=n*dot(slope,n);
  skin=vec4(normalize(n*far-slope),far);
}`;

/** The camera, for anything drawn in the round. */
const CAMERA = `
uniform vec3 toward;
uniform vec3 right;
uniform vec3 up;
uniform float distant;
uniform vec4 window;
vec4 seen(vec3 p){
  float depth=distant-dot(p,toward);
  vec2 at=vec2(dot(p,right),dot(p,up))*window.xy;
  return vec4(at+window.zw*depth,(depth-distant)/6.*depth,depth);
}
`;

/**
 * The studio: a big soft light overhead, a narrow one to each side, and a white floor and walls that a black liquid
 * keeps dim. The lights stay with the camera, as if the box were turned on a stand.
 */
const STUDIO = `
uniform vec3 toward;
uniform vec3 right;
const float LIGHT_Y=6.5;
float panel(vec2 p,vec2 half_,float soft){
  vec2 d=smoothstep(half_+soft,half_-soft,abs(p));
  return d.x*d.y;
}
vec3 studio(vec3 p,vec3 d){
  vec3 back=-normalize(vec3(toward.x,0.,toward.z));
  float up_=d.y;
  vec3 c=mix(vec3(.4,.4,.41),vec3(.07,.073,.08),smoothstep(-.05,.6,up_));
  // Straight down is the liquid's own shadow.
  if(up_<0.) c=mix(vec3(.4),vec3(.1),smoothstep(0.,-.85,up_));
  if(up_>.02){
    vec3 hit=p+d*(LIGHT_Y-p.y)/up_;
    vec2 q=vec2(dot(hit,right),dot(hit,back)-2.6);
    float box=panel(q,vec2(3.6,2.3),.35);
    c+=box*vec3(15.,15.2,15.6)*(1.-.35*smoothstep(-2.3,2.3,q.y));
  }
  // The narrow lights stand well out to either side, a little behind.
  float side=dot(d,right),ahead=dot(d,back);
  vec2 flat_=vec2(side,ahead);
  float round_=max(length(flat_),1e-3);
  float rise=up_/round_;
  float left=atan(ahead+.12*abs(side),-side),rite=atan(ahead+.12*abs(side),side);
  c+=panel(vec2(left-.42,rise-.62),vec2(.085,.62),.035)*vec3(17.,18.,20.);
  c+=panel(vec2(rite-.2,rise-.5),vec2(.05,.5),.025)*vec3(11.,10.4,9.6);
  return c;
}
float mirror(float facing,float base){ return base+(1.-base)*pow(1.-clamp(facing,0.,1.),5.); }
vec3 shown(vec3 c){
  c=1.-exp(-c*1.15);
  return pow(c,vec3(1./2.2));
}
`;

/** What a black liquid mirrors, but for `clear`, the share of it that is not more of the same liquid. */
const INKY = `
vec3 inky(vec3 p,vec3 n,vec3 v,float clear){
  float front=dot(n,v);
  // Edge on, a surface mirrors all it sees, in a line thinner than a pixel that would break into dots.
  if(front<.13) n=normalize(n+v*(.13-front));
  vec3 c=studio(p,reflect(-v,n))*mix(.1,1.,clear);
  return c*mirror(dot(n,v),.05)+vec3(.0016,.0015,.0018);
}
`;

/** Points are drawn in toward each tip, where the surface bends most. */
export const LIQUID_VERTEX = `${HEAD}${FOLD}${CAMERA}
layout(location=0) in vec3 way;
uniform vec4 spikes[${SPIKES}];
uniform vec3 middle;
uniform sampler2D skin;
centroid out vec3 point;
void main(){
  vec3 drawn=vec3(0.);
  for(int i=0;i<${SPIKES};i++){
    float c=dot(way,spikes[i].xyz);
    if(c>.7) drawn+=(spikes[i].xyz-way*c)*exp((c-1.)*22.)*min(1.,spikes[i].w*4.);
  }
  vec3 n=normalize(way+drawn*.55);
  point=n*textureLod(skin,flatten(n),0.).w;
  gl_Position=seen(middle+point);
}`;

export const LIQUID_FRAGMENT = `${HEAD}${FOLD}${STUDIO}${INKY}
uniform vec3 eye;
uniform vec3 middle;
uniform sampler2D skin;
centroid in vec3 point;
out vec4 result;
void main(){
  vec3 n=normalize(textureLod(skin,flatten(normalize(point)),0.).xyz);
  vec3 v=normalize(eye-middle-point),d=reflect(-v,n);
  // What it mirrors is often another spike, which is as black as it is.
  float clear=1.,reach=.05;
  for(int i=0;i<6;i++){
    vec3 q=point+d*reach;
    float out_=length(q);
    clear=min(clear,smoothstep(-.09,.05+.1*reach,out_-textureLod(skin,flatten(q/out_),0.).w));
    reach*=1.6;
  }
  result=vec4(shown(inky(middle+point,n,v,clear)),1.);
}`;

export const BEAD_VERTEX = `${HEAD}${CAMERA}
layout(location=0) in vec3 way;
uniform vec4 beads[${BEADS}];
centroid out vec3 normal;
centroid out vec3 point;
flat out int which;
void main(){
  vec4 bead=beads[gl_InstanceID];
  which=gl_InstanceID;
  normal=way;
  point=bead.xyz+way*bead.w;
  gl_Position=seen(point);
}`;

/** The loose drops, and the magnet: a polished steel ball, which comes and goes at the box's sides. */
export const BEAD_FRAGMENT = `${HEAD}${STUDIO}${INKY}
uniform vec3 eye;
uniform vec4 beads[${BEADS}];
uniform vec4 drop;
centroid in vec3 normal;
centroid in vec3 point;
flat in int which;
out vec4 result;
void main(){
  vec3 n=normalize(normal),v=normalize(eye-point),d=reflect(-v,n);
  // The big drop, as a round thing in the way of what this mirrors.
  vec3 to=drop.xyz-point;
  float along=dot(to,d),past=length(to-d*max(along,0.));
  float clear=along>0.?smoothstep(drop.w*.85,drop.w*1.15,past):1.;
  if(which>0){ result=vec4(shown(inky(point,n,v,clear)),1.); return; }
  vec3 c=studio(point,d);
  if(d.y<0.) c=mix(vec3(.42),vec3(1.),smoothstep(0.,-.5,d.y));
  c=mix(vec3(.01),c*vec3(.6,.61,.63),clear)*mix(.62,1.,smoothstep(0.,.8,dot(n,v)));
  vec3 out_=abs(beads[0].xyz)-HALF;
  float there=1.-smoothstep(0.,.55,max(out_.x,max(out_.y,out_.z)));
  result=vec4(shown(c),1.)*there;
}`;

export const FLOOR_VERTEX = `${HEAD}${CAMERA}
out vec2 place;
void main(){
  place=(vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.-1.)*HALF;
  gl_Position=seen(vec3(place.x,FLOOR,place.y));
}`;

/** The soft shadows that all of it leaves on the box's floor, fainter and wider the higher it floats. */
export const FLOOR_FRAGMENT = `${HEAD}
uniform vec4 drop;
uniform vec4 beads[${BEADS}];
uniform vec2 thrown;
in vec2 place;
out vec4 result;
float shade(vec4 ball){
  if(ball.w<=0.) return 0.;
  float high=max(0.,ball.y-FLOOR-ball.w*.8),soft=.12+.42*high,wide=ball.w*ball.w;
  vec2 off=place-ball.xz-thrown*high;
  return .66*wide/(wide+soft*soft)*exp(-dot(off,off)/(wide+soft*soft));
}
void main(){
  float light=1.-shade(drop);
  for(int i=0;i<${BEADS};i++) light*=1.-shade(beads[i]);
  // Gone before the box's own edges, which would otherwise cut it off.
  vec2 edge=smoothstep(${float(HALF)},${float(HALF - 0.7)},abs(place));
  float dark=(1.-light)*edge.x*edge.y;
  result=vec4(vec3(.03,.035,.05)*dark,dark);
}`;

/** Lays the smoothed picture on the page. */
export const LAY_FRAGMENT = `${HEAD}
uniform sampler2D picture;
uniform vec4 frame;
out vec4 result;
void main(){
  vec2 uv=(gl_FragCoord.xy-frame.xy)*frame.zw;
  result=textureLod(picture,uv,0.);
}`;
