import { AWAY, DISH_RADIUS, NEAR, SIDE, SPACING, SPAN, SPIKE } from "./pool";

/** Where things stand in the box, whose middle is the origin, in centimetres. */
export const HALF = 2.5;
export const LIQUID = -0.42;
export const DISH = { bottom: LIQUID - NEAR + 0.02, rim: LIQUID + 0.2, wall: 0.07 } as const;
export const MAGNET = { radius: 0.95, tall: HALF - AWAY - 0.02 + LIQUID } as const;
/** Texels along each side of the surface's own map. */
export const SKIN = 384;

const float = (value: number) => (Number.isInteger(value) ? `${value}.` : `${value}`);

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
const float SPAN=${float(SPAN)};
const float RADIUS=${float(DISH_RADIUS)};
const float LIQUID=${float(LIQUID)};
const float FLOOR=${float(-HALF)};
`;

/**
 * The surface over the whole dish, from the pattern: how far each point has moved, and which way it faces. Points are
 * drawn in toward each tip, so the sides are hollow and the tip is sharp, and out from the magnet, as its field leans.
 */
export const SKIN_FRAGMENT = `${HEAD}
uniform sampler2D surface;
uniform vec3 magnet;
uniform vec4 field;
uniform float level;
layout(location=0) out vec4 moved;
layout(location=1) out vec4 facing;
const int SIDE=${SIDE};
float cell(ivec2 p){ return texelFetch(surface,clamp(p,ivec2(0),ivec2(SIDE-1)),0).r; }
void main(){
  vec2 uv=gl_FragCoord.xy/${float(SKIN)};
  vec2 x=(uv-.5)*SPAN;
  // A cubic spline through the pattern, with its slope and how that bends.
  vec2 g=uv*float(SIDE)-.5;
  ivec2 base=ivec2(floor(g))-1;
  vec2 f=fract(g),f2=f*f,f3=f2*f,r=1.-f;
  vec4 wx=vec4(r.x*r.x*r.x,3.*f3.x-6.*f2.x+4.,-3.*f3.x+3.*f2.x+3.*f.x+1.,f3.x)/6.;
  vec4 wy=vec4(r.y*r.y*r.y,3.*f3.y-6.*f2.y+4.,-3.*f3.y+3.*f2.y+3.*f.y+1.,f3.y)/6.;
  vec4 dx=vec4(-r.x*r.x,3.*f2.x-4.*f.x,-3.*f2.x+2.*f.x+1.,f2.x)*.5;
  vec4 dy=vec4(-r.y*r.y,3.*f2.y-4.*f.y,-3.*f2.y+2.*f.y+1.,f2.y)*.5;
  vec4 bx=vec4(r.x,3.*f.x-2.,1.-3.*f.x,f.x),by=vec4(r.y,3.*f.y-2.,1.-3.*f.y,f.y);
  float u=0.; vec2 du=vec2(0.); vec3 ddu=vec3(0.);
  for(int j=0;j<4;j++){
    vec4 row=vec4(cell(base+ivec2(0,j)),cell(base+ivec2(1,j)),cell(base+ivec2(2,j)),cell(base+ivec2(3,j)));
    float a=dot(row,wx),b=dot(row,dx),c=dot(row,bx);
    u+=a*wy[j]; du+=vec2(b*wy[j],a*dy[j]); ddu+=vec3(c*wy[j],b*dy[j],a*by[j]);
  }
  const float per=float(SIDE)/SPAN;
  du*=per; ddu*=per*per;

  // The pull here, and its slope.
  vec2 away=x-magnet.xy;
  float reach2=field.x*field.x,spread=1.+dot(away,away)/reach2;
  float pull=field.y/(spread*spread*spread);
  vec2 dpull=-6.*pull/(spread*reach2)*away;

  float share=max(0.,u+${float(SPIKE.floor)})/${float(SPIKE.top)};
  float tall=sqrt(pull)*${float(SPIKE.tall)};
  float s=pow(share,${float(SPIKE.power)});
  float s1=share>0.?s*${float(SPIKE.power / SPIKE.top)}/share:0.;
  float s2=share>1e-3?s1*${float((SPIKE.power - 1) / SPIKE.top)}/share:0.;
  float h=tall*s+${float(SPIKE.mound)}*pull+level;
  vec2 dh=tall*s1*du+(tall*s*.5/max(pull,1e-6)+${float(SPIKE.mound)})*dpull;
  vec3 ddh=tall*(s1*ddu+s2*vec3(du.x*du.x,du.x*du.y,du.y*du.y));

  // The wall holds the liquid's edge a little way up it.
  float out_=length(x),near=exp(min(0.,out_-RADIUS)/.07);
  vec2 way=x/max(out_,1e-4);
  float still=1.-smoothstep(RADIUS-.35,RADIUS-.05,out_);
  h+=.05*near; dh+=way*.05/.07*near;

  // Never so far that the surface would fold over at a tip.
  const float bend=${float((2 * Math.PI) / SPACING)}*${float((2 * Math.PI) / SPACING)};
  float draw=still*min(.0125,.62/(bend*max(tall,.05)));
  float lean=.16*still*max(0.,h-level);
  vec2 shift=draw*dh+lean*away;
  moved=vec4(shift.x,h,shift.y,share);
  vec3 px=vec3(1.+draw*ddh.x+lean,dh.x,draw*ddh.y);
  vec3 pz=vec3(draw*ddh.y,dh.y,1.+draw*ddh.z+lean);
  facing=vec4(normalize(cross(pz,px)),h);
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
  if(up_<0.) c=mix(vec3(.4),vec3(.5),smoothstep(0.,-.6,up_));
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

export const LIQUID_VERTEX = `${HEAD}${CAMERA}
layout(location=0) in vec2 place;
uniform sampler2D moved;
centroid out vec2 home;
centroid out vec3 point;
void main(){
  home=place;
  vec3 m=textureLod(moved,place/SPAN+.5,0.).xyz;
  point=vec3(place.x+m.x,LIQUID+m.y,place.y+m.z);
  gl_Position=seen(point);
}`;

export const LIQUID_FRAGMENT = `${HEAD}${STUDIO}
uniform vec3 eye;
uniform sampler2D moved;
uniform sampler2D facing;
centroid in vec2 home;
centroid in vec3 point;
out vec4 result;
void main(){
  vec2 uv=home/SPAN+.5;
  vec3 n=normalize(textureLod(facing,uv,0.).xyz);
  vec3 v=normalize(eye-point);
  float front=dot(n,v);
  // Edge on, a surface mirrors all it sees, in a line thinner than a pixel that would break into dots.
  if(front<.13) n=normalize(n+v*(.13-front));
  vec3 d=reflect(-v,n);
  // What it mirrors is often another spike, which is as black as it is.
  float clear=1.;
  float reach=.05;
  for(int i=0;i<7;i++){
    vec3 q=point+d*reach;
    if(q.y>LIQUID+1.6||dot(q.xz,q.xz)>RADIUS*RADIUS) break;
    float over=q.y-LIQUID-textureLod(moved,q.xz/SPAN+.5,0.).y;
    clear=min(clear,smoothstep(-.09,.05+.1*reach,over));
    reach*=1.55;
  }
  vec3 c=studio(point,d)*mix(.1,1.,clear);
  float f=mirror(dot(n,v),.05);
  result=vec4(shown(c*f+vec3(.0016,.0015,.0018)),1.);
}`;

/** A turned shape: each vertex is a radius and a height, with which way it faces, swept round. */
export const LATHE_VERTEX = `${HEAD}${CAMERA}
layout(location=0) in vec4 outline;
layout(location=1) in float turn;
uniform vec3 origin;
centroid out vec3 point;
centroid out vec3 normal;
void main(){
  vec2 way=vec2(cos(turn),sin(turn));
  point=origin+vec3(way.x*outline.x,outline.y,way.y*outline.x);
  normal=vec3(way.x*outline.z,outline.w,way.y*outline.z);
  gl_Position=seen(point);
}`;

/** Clear glass: seen by its edges and what it mirrors. Below the liquid's edge, what is behind it is black. */
export const GLASS_FRAGMENT = `${HEAD}${STUDIO}
uniform vec3 eye;
uniform sampler2D moved;
uniform bool filled;
centroid in vec3 point;
centroid in vec3 normal;
out vec4 result;
void main(){
  vec3 n=normalize(normal),v=normalize(eye-point);
  float facing=abs(dot(n,v));
  if(dot(n,v)<0.) n=-n;
  if(facing<.2) n=normalize(n+v*(.2-facing));
  float f=mirror(facing,.045);
  vec3 c=studio(point,reflect(-v,n))*f;
  float level=filled?LIQUID+textureLod(moved,normalize(point.xz)*(RADIUS-.012)/SPAN+.5,0.).y:0.;
  float full=filled?smoothstep(.012,-.012,point.y-level)*smoothstep(${float(DISH.bottom + 0.05)},${float(DISH.bottom + 0.075)},point.y):0.;
  // Glass seen along itself is grey-green and hides more.
  float body=mix(.05,.5,pow(1.-facing,2.5));
  vec3 lit=shown(c+vec3(.52,.58,.57)*body*.6);
  float cover=clamp(body+f*1.4+dot(c,vec3(.2)),0.,1.);
  vec3 dark=shown(c*.45+vec3(.002));
  result=mix(vec4(lit*cover,cover),vec4(dark,1.),full);
}`;

/** Nickel plate, darker the closer it lies under the dish. */
export const MAGNET_FRAGMENT = `${HEAD}${STUDIO}
uniform vec3 eye;
uniform float under;
centroid in vec3 point;
centroid in vec3 normal;
out vec4 result;
void main(){
  vec3 n=normalize(normal),v=normalize(eye-point);
  vec3 d=reflect(-v,n);
  vec3 c=studio(point,d);
  // The dish and what it holds stand between the magnet and the light overhead.
  float hidden=smoothstep(${float(DISH_RADIUS + 0.5)},${float(DISH_RADIUS - 0.5)},length(point.xz+d.xz*max(0.,${float(DISH.bottom)}-point.y)/max(d.y,.05)));
  c=mix(c,vec3(.05),d.y>0.?hidden*.93:0.);
  if(d.y<0.){
    // Its side mirrors the floor: dark close in, where the dish's shadow lies, and white beyond.
    vec2 floor_=point.xz+d.xz*(FLOOR-point.y)/min(d.y,-.02);
    c=mix(vec3(.05,.052,.058),vec3(1.05),smoothstep(1.,3.6,length(floor_)));
  }
  c*=mix(.55,1.,smoothstep(0.,1.2,under))*mix(.6,1.,smoothstep(FLOOR,FLOOR+.25,point.y+.12));
  result=vec4(shown(c*vec3(.72,.7,.67)*mix(.8,1.,mirror(dot(n,v),0.))),1.);
}`;

export const FLOOR_VERTEX = `${HEAD}${CAMERA}
out vec2 place;
void main(){
  place=(vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.-1.)*${float(HALF)};
  gl_Position=seen(vec3(place.x,FLOOR,place.y));
}`;

/** The soft shadows that the dish and the magnet leave on the box's floor. */
export const FLOOR_FRAGMENT = `${HEAD}
uniform vec3 magnet;
uniform vec2 thrown;
in vec2 place;
out vec4 result;
float disc(vec2 p,float radius,float soft){ return 1.-smoothstep(radius-soft,radius+soft,length(p)); }
void main(){
  float up_=magnet.z;
  float dark=.13*disc(place-thrown*2.2,RADIUS,1.05)+.1*disc(place-thrown,RADIUS,.6);
  float touch=mix(.62,.2,smoothstep(0.,1.1,up_));
  dark=1.-(1.-dark)*(1.-touch*disc(place-magnet.xy-thrown*up_*.6,${float(MAGNET.radius)},.09+.5*up_));
  // Gone before the box's own edges, which would otherwise cut it off.
  vec2 edge=smoothstep(${float(HALF)},${float(HALF - 0.7)},abs(place));
  dark*=edge.x*edge.y;
  result=vec4(vec3(.03,.035,.05)*dark,dark);
}`;

/** Lays the smoothed picture of the dish on the page. */
export const LAY_FRAGMENT = `${HEAD}
uniform sampler2D picture;
uniform vec4 frame;
out vec4 result;
void main(){
  vec2 uv=(gl_FragCoord.xy-frame.xy)*frame.zw;
  result=textureLod(picture,uv,0.);
}`;
