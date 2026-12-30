import { DROPS, FLANK, HALF, REACH, SPIKES, TIP } from "./blob";

/** Texels along each side of the map of the surface. */
export const SKIN = 352;
/** And of the map of the shadow. */
export const SHADE = 256;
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
 * The studio, dark but for its lights: a big soft one overhead, a narrow one to each side, a low one behind, and a white
 * floor. The lights stay with the camera, as if the box were turned on a stand. `rough` is how wide a cone of
 * directions a pixel mirrors, which every edge is softened by, so that no glint is thinner than a pixel.
 */
const STUDIO = `
uniform vec3 toward;
uniform vec3 right;
uniform vec4 drop;
const float LIGHT_Y=6.5;
float panel(vec2 p,vec2 half_,vec2 soft){
  vec2 d=smoothstep(half_+soft,half_-soft,abs(p))*min(vec2(1.),half_*1.4/soft);
  return d.x*d.y;
}
vec3 studio(vec3 p,vec3 d,float rough){
  vec3 back=-normalize(vec3(toward.x,0.,toward.z));
  float side=dot(d,right),ahead=dot(d,back);
  vec3 c=vec3(.055,.061,.073)+vec3(.40,.43,.48)*exp(-7.*abs(d.y+.03));
  if(d.y<-.02){
    // The floor is lit from above, but for the liquid's own shadow on it.
    float far=(FLOOR-p.y)/d.y;
    vec2 at=p.xz+d.xz*far,off=at-drop.xz;
    float shadow=exp(-dot(off,off)*.42),lit=.8/(1.+dot(at,at)*.06);
    c=mix(c,vec3(.98,.99,1.)*lit*(1.-.86*shadow),smoothstep(-.02,-.16,d.y));
  }else if(d.y>.02){
    float far=(LIGHT_Y-p.y)/d.y;
    vec3 hit=p+d*far;
    vec2 q=vec2(dot(hit,right),dot(hit,back)-2.4);
    float box=panel(q,vec2(3.4,2.2),vec2(.22+rough*far));
    // Hottest where the lamp stands behind the cloth.
    c+=box*vec3(33.,33.6,34.5)*(.3+.7*exp(-.16*dot(q-vec2(.5,.3),q-vec2(.5,.3))));
  }
  float rise=d.y/max(length(vec2(side,ahead)),1e-3);
  float left=atan(ahead+.12*abs(side),-side),rite=atan(ahead+.12*abs(side),side);
  c+=panel(vec2(left-.42,rise-.55),vec2(.13,.85),vec2(.03,.25)+rough)*vec3(27.,29.,32.)*(1.-.45*smoothstep(-.3,1.4,rise));
  c+=panel(vec2(rite-.2,rise-.5),vec2(.055,.7),vec2(.02,.2)+rough)*vec3(27.,24.5,21.);
  c+=panel(vec2(left+.95,rise+.32),vec2(.5,.09),vec2(.2,.05)+rough)*vec3(4.6,4.9,5.6);
  // Long graduated bounce cards keep the curved flanks legible between strip lights.
  float bounce=panel(vec2(rite+.67,rise-.16),vec2(.38,.93),vec2(.21,.32)+rough);
  c+=vec3(1.4,1.64,1.94)*bounce*exp(-2.3*abs(rite+.42));
  c+=vec3(5.9,6.5,7.4)*panel(vec2(left-1.22,rise-.20),vec2(.065,.52),vec2(.04,.23)+rough);
  return c;
}
vec3 shown(vec3 c){
  c*=.92;
  c=c*(c+.022)/(c*(c*.94+.42)+.075);
  return pow(clamp(c,0.,1.),vec3(1./2.2));
}
`;

/** What a black liquid gives back of the light that falls on it: little of it but edge on. */
const INKY = `
const vec3 BASE=vec3(.055,.0535,.0525);
vec3 mirror(float facing){ return BASE+(1.-BASE)*pow(1.-clamp(facing,0.,1.),5.); }
// Edge on, a surface mirrors all it sees, in a line thinner than a pixel that would break into dots.
vec3 faced(vec3 n,vec3 v){
  float front=dot(n,v);
  return front<.13?normalize(n+v*(.13-front)):n;
}
`;

/** The other round things that a mirror sees: the nearest one a ray meets, given back as its light. */
const COMPANY = `
uniform vec4 beads[${BEADS}];
uniform int count;
bool company(vec3 p,vec3 d,int but,float rough,inout vec3 c){
  float nearest=1e3;
  int which=-1;
  for(int i=0;i<count;i++){
    if(i==but||beads[i].w<=0.) continue;
    vec3 to=beads[i].xyz-p;
    float along=dot(to,d);
    if(along<=0.) continue;
    float past=beads[i].w*beads[i].w-dot(to,to)+along*along;
    if(past<=0.) continue;
    float at=along-sqrt(past);
    if(at<nearest){ nearest=at; which=i; }
  }
  if(which<0) return false;
  vec3 q=p+d*nearest,n=(q-beads[which].xyz)/beads[which].w,e=reflect(d,n);
  c=studio(q,e,rough*3.+.05)*(which==0?vec3(.55,.56,.58):mirror(-dot(d,n)));
  return true;
}
`;

/** Points are drawn in toward each tip, where the surface bends most. */
export const LIQUID_VERTEX = `${HEAD}${FOLD}${CAMERA}
layout(location=0) in vec3 way;
uniform vec4 spikes[${SPIKES}];
uniform vec3 middle;
uniform sampler2D skin;
out vec3 point;
out float deep;
void main(){
  vec3 drawn=vec3(0.);
  for(int i=0;i<${SPIKES};i++){
    float c=dot(way,spikes[i].xyz);
    if(c>.7) drawn+=(spikes[i].xyz-way*c)*exp((c-1.)*22.)*min(1.,spikes[i].w*4.);
  }
  vec3 n=normalize(way+drawn*.55);
  point=n*textureLod(skin,flatten(n),0.).w;
  deep=dot(middle+point,toward);
  gl_Position=seen(middle+point);
}`;

/** Which way each surface faces, how near it is, and which it is: 1 for the big drop, 2 for the magnet, and on for the loose drops. */
export const LIQUID_FRAGMENT = `${HEAD}${FOLD}
uniform sampler2D skin;
in vec3 point;
in float deep;
out vec4 surface;
void main(){ surface=vec4(flatten(normalize(textureLod(skin,flatten(normalize(point)),0.).xyz)),deep,1.); }`;

export const BEAD_VERTEX = `${HEAD}${CAMERA}
layout(location=0) in vec3 way;
uniform vec4 beads[${BEADS}];
out vec3 normal;
out float deep;
flat out float which;
void main(){
  vec4 bead=beads[gl_InstanceID];
  which=float(gl_InstanceID)+2.;
  normal=way;
  vec3 point=bead.xyz+way*bead.w;
  deep=dot(point,toward);
  gl_Position=seen(point);
}`;

export const BEAD_FRAGMENT = `${HEAD}${FOLD}
in vec3 normal;
in float deep;
flat in float which;
out vec4 surface;
void main(){ surface=vec4(flatten(normalize(normal)),deep,which); }`;

/** Lights what the surfaces show, once for each pixel however many small triangles meet in it. */
export const LIGHT_FRAGMENT = `${HEAD}${FOLD}${STUDIO}${INKY}${COMPANY}
uniform vec3 up;
uniform float distant;
uniform vec4 window;
uniform vec2 size;
uniform vec3 middle;
uniform float tallest;
uniform sampler2D surface;
uniform sampler2D skin;
out vec4 result;
// How far a place is outside the liquid, along the way out from the middle.
float above(vec3 q){ float out_=length(q); return out_-textureLod(skin,flatten(q/out_),0.).w; }
// How much the surface turns from this pixel to the next, by the side that it goes on to.
float turned(ivec2 at,ivec2 step_,vec3 n,float which){
  vec4 a=texelFetch(surface,at+step_,0),b=texelFetch(surface,at-step_,0);
  float to=a.w==which?length(unfold(a.xy)-n):9.,from=b.w==which?length(unfold(b.xy)-n):9.;
  float least=min(to,from);
  return least>8.?0.:least;
}
vec3 mirrored(vec3 p,vec3 d,float rough){
  // What the liquid mirrors is often another of its spikes, which mirrors the lights in its turn.
  vec3 point=p-middle,c;
  float was=0.,far=.035,before=.01;
  for(int i=0;i<9;i++){
    vec3 q=point+d*far;
    if(dot(q,q)>tallest*tallest&&dot(q,d)>0.) break;
    float now=above(q);
    if(now<-.004){
      q=point+d*mix(was,far,before/(before-now));
      vec3 m=normalize(textureLod(skin,flatten(normalize(q)),0.).xyz),e=reflect(d,m);
      // Down between the spikes it is darker, for each stands in the others' light.
      float open=smoothstep(-.05,.3,above(q+e*.3));
      return studio(middle+q,e,rough*2.+.06)*mirror(max(.05,-dot(d,m)))*open;
    }
    before=max(now,.001); was=far; far+=clamp(now*.8,.035,.3);
  }
  return company(p,d,-1,rough,c)?c:studio(p,d,rough);
}
void main(){
  ivec2 at=ivec2(gl_FragCoord.xy);
  vec4 here=texelFetch(surface,at,0);
  if(here.w<.5){ result=vec4(0.); return; }
  vec2 sight=(gl_FragCoord.xy/size*2.-1.-window.zw)/window.xy;
  vec3 way=right*sight.x+up*sight.y-toward,p=toward*distant+way*(distant-here.z);
  vec3 v=-normalize(way),n=unfold(here.xy);
  float rough=min(.6,1.18*length(vec2(turned(at,ivec2(1,0),n,here.w),turned(at,ivec2(0,1),n,here.w))));
  n=faced(n,v);
  vec3 d=reflect(-v,n),c;
  int which=int(here.w)-2;
  if(which<0) c=mirrored(p,d,rough);
  else{
    if(!company(p,d,which,rough,c)) c=studio(p,d,rough);
    // The big drop, as a round thing in the way of what this mirrors.
    vec3 to=drop.xyz-p;
    float along=dot(to,d),past=length(to-d*max(along,0.));
    if(along>0.) c*=mix(.03,1.,smoothstep(drop.w*.92,drop.w*1.08,past));
  }
  if(which!=0){ result=vec4(shown(c*mirror(dot(n,v))+vec3(.0012,.001,.0009)),1.); return; }
  // The magnet is polished steel.
  result=vec4(shown(c*vec3(.60,.61,.63)+.02),1.);
}`;

/** The way the light that throws the sharper shadow comes down, leaning a little toward the camera. */
const THROWN = `
uniform vec2 thrown;
vec2 landing(vec3 p){ return p.xz+thrown*(p.y-FLOOR); }
`;

/** All of it as the overhead light sees it, black on nothing, to be the shadow on the floor. */
export const SHADE_VERTEX = `${HEAD}${FOLD}${THROWN}
layout(location=0) in vec3 way;
uniform vec4 beads[${BEADS}];
uniform vec3 middle;
uniform sampler2D skin;
uniform bool loose;
void main(){
  vec4 bead=beads[gl_InstanceID];
  vec3 p=loose?bead.xyz+way*bead.w:middle+way*textureLod(skin,flatten(way),0.).w;
  gl_Position=vec4(landing(p)/HALF,0.,1.);
}`;

export const SHADE_FRAGMENT = `${HEAD}out vec4 result;
void main(){ result=vec4(1.); }`;

export const FLOOR_VERTEX = `${HEAD}${CAMERA}
out vec2 place;
void main(){
  place=(vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.-1.)*HALF;
  gl_Position=seen(vec3(place.x,FLOOR,place.y));
}`;

/** The shadows that all of it leaves on the box's floor: a wide faint one under the big light, and in it the shape itself. */
export const FLOOR_FRAGMENT = `${HEAD}
uniform sampler2D shade;
in vec2 place;
out vec4 result;
float around(vec2 uv,float lod,float wide){
  float sum=0.;
  for(int i=0;i<8;i++){
    float turn=float(i)*2.399963,out_=sqrt((float(i)+.5)/8.)*wide;
    sum+=textureLod(shade,uv+vec2(cos(turn),sin(turn))*out_,lod).r;
  }
  return sum/8.;
}
void main(){
  vec2 uv=place/(2.*HALF)+.5;
  float dark=.21*around(uv,3.,.046)+.32*around(uv,5.,.155);
  // Gone before the box's own edges, which would otherwise cut it off.
  vec2 edge=smoothstep(${float(HALF)},${float(HALF - 0.7)},abs(place));
  dark*=edge.x*edge.y;
  float grain=fract(52.982919*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  dark=max(0.,dark+grain/255.*step(.002,dark));
  result=vec4(vec3(.03,.034,.05)*dark,dark);
}`;

/** Lays the picture on the page. Where light and dark meet in a jagged line, looks along that line and blends what it finds. */
export const LAY_FRAGMENT = `${HEAD}
uniform sampler2D picture;
uniform vec4 frame;
out vec4 result;
// The page behind it is white.
float bright(vec4 c){ return dot(c.rgb,vec3(.3,.59,.11))+1.-c.a; }
void main(){
  vec2 at=(gl_FragCoord.xy-frame.xy)*frame.zw,e=1./vec2(textureSize(picture,0));
  vec4 here=textureLod(picture,at,0.);
  float a=bright(textureLod(picture,at+e*vec2(-.5,-.5),0.)),b=bright(textureLod(picture,at+e*vec2(.5,-.5),0.));
  float c=bright(textureLod(picture,at+e*vec2(-.5,.5),0.)),d=bright(textureLod(picture,at+e*vec2(.5,.5),0.)),m=bright(here);
  float least=min(m,min(min(a,b),min(c,d))),most=max(m,max(max(a,b),max(c,d)));
  result=here;
  if(most-least<max(.022,most*.07)) return;
  vec2 way=vec2(c+d-a-b,a+c-b-d);
  way=clamp(way/(min(abs(way.x),abs(way.y))+max((a+b+c+d)*.03,.008)),-8.,8.)*e;
  vec4 near=.5*(textureLod(picture,at-way/6.,0.)+textureLod(picture,at+way/6.,0.));
  vec4 wide=.5*near+.25*(textureLod(picture,at-way*.5,0.)+textureLod(picture,at+way*.5,0.));
  float found=bright(wide);
  result=found<least||found>most?near:wide;
}`;
