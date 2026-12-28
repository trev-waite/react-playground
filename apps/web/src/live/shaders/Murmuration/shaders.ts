/** Half the box's side, in metres. */
export const HALF = 100;
/** Birds are drawn this much larger than life, or a starling would be less than a pixel wide. */
export const LARGER = 3;
/** Strokes that make a bird: two wings and a body. */
export const STROKES = 3;

const HEAD = `#version 300 es
precision highp float;
`;

/** The sky by which way it is seen, in the box's own directions; the sun has just gone down to one side. */
const DUSK = `
const vec2 SUN=vec2(.42,-.907);
vec3 dusk(vec3 d){
  float high=max(0.,d.y);
  vec2 flat_=d.xz/max(length(d.xz),1e-4);
  float sunward=dot(flat_,SUN);
  float warm=smoothstep(-.75,1.,sunward);
  vec3 low=mix(vec3(.76,.62,.63),vec3(.96,.72,.50),warm);
  vec3 middle=mix(vec3(.65,.57,.65),vec3(.87,.61,.54),warm);
  vec3 top=mix(vec3(.50,.485,.61),vec3(.58,.53,.64),warm);
  vec3 c=mix(low,middle,smoothstep(0.,.26,high));
  c=mix(c,top,smoothstep(.12,.72,high));
  // The glow where the sun went.
  float near=max(0.,dot(normalize(d),normalize(vec3(SUN.x,.015,SUN.y))));
  c+=vec3(.13,.09,.04)*pow(near,7.)+vec3(.11,.10,.07)*pow(near,70.);
  return c;
}
`;

export const SKY_FRAGMENT = `${HEAD}
uniform vec2 center;
uniform float scale;
uniform vec2 turn;
out vec4 result;
${DUSK}
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float noise(vec2 p){
  vec2 i=floor(p),f=p-i; f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
}
float drifts(vec2 p){
  float sum=0.,weight=.5;
  for(int i=0;i<4;i++){ sum+=weight*noise(p); p=mat2(1.6,1.2,-1.2,1.6)*p+7.3; weight*=.5; }
  return sum;
}
// Joins the two ends of the compass, which would otherwise meet in a seam.
float cloudAt(float compass,float high){
  float other=compass-sign(compass)*6.2831853,ends=.5*smoothstep(2.5,3.1415927,abs(compass));
  float bank=drifts(vec2(compass*2.2+3.,high*13.));
  return ends>0.?mix(bank,drifts(vec2(other*2.2+3.,high*13.)),ends):bank;
}
float ridgeAt(float compass){ return .008+.010*noise(vec2(compass*9.,2.))+.005*noise(vec2(compass*31.,5.)); }
void main(){
  // The box is seen from far off, through a narrow view. The sky behind it takes in more, or it would be one flat color.
  vec2 q=(gl_FragCoord.xy-center)/scale*2.6;
  float yaw=turn.x+3.14159265-atan(q.x),pitch=atan(q.y)-turn.y;
  vec3 d=vec3(sin(yaw)*cos(pitch),sin(pitch),cos(yaw)*cos(pitch));
  // Below the horizon is still water, which gives the sky back through a mist that lies on it.
  float under=smoothstep(.004,-.004,d.y);
  vec3 up_=vec3(d.x,abs(d.y),d.z);
  up_.y+=under*.02;
  vec3 c=dusk(up_);
  // Thin banks of cloud, lit from under on the sun's side.
  float compass=atan(d.x,d.z);
  float bank=smoothstep(.48,.82,cloudAt(compass,up_.y))*smoothstep(.03,.12,up_.y)*smoothstep(.75,.3,up_.y);
  float warm=smoothstep(-.6,1.,dot(normalize(d.xz),SUN));
  c=mix(c,mix(vec3(.42,.38,.47),vec3(.93,.52,.38),warm*smoothstep(.5,.1,up_.y)),bank*.42);
  c=mix(c,mix(c*vec3(.86,.86,.9),mix(vec3(.63,.585,.67),vec3(.80,.67,.64),warm),.62),under);
  // The far shore, lost in mist.
  float ridge=mix(ridgeAt(compass),ridgeAt(compass-sign(compass)*6.2831853),.5*smoothstep(2.9,3.1415927,abs(compass)));
  float shore=smoothstep(ridge,ridge-.004,abs(d.y))*(1.-.35*under);
  c=mix(c,mix(c,vec3(.33,.29,.37),.5),shore);
  c+=vec3(.05,.04,.03)*exp(-abs(d.y)*16.);
  result=vec4(c,1.);
}`;

/**
 * Lays the small sky over the canvas, with a grain too fine to see that keeps it from banding. It thins to the card's
 * own color, as preview.tsx gives it, before the picture ends, so it has no edge.
 */
export const LAY_FRAGMENT = `${HEAD}
uniform sampler2D sky;
uniform vec2 size;
out vec4 result;
void main(){
  float grain=fract(52.982919*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  vec2 at=gl_FragCoord.xy/size,edge=smoothstep(vec2(0.),vec2(.34,.26),.5-abs(at-.5));
  result=vec4(mix(vec3(155.,143.,166.)/255.,textureLod(sky,at,0.).rgb+grain/170.,edge.x*edge.y),1.);
}`;

/** Each bird is three strokes, each as wide as that wing or body shows from here, so a bird banks dark and glides thin. */
export const BIRD_VERTEX = `${HEAD}
layout(location=0) in vec3 was;
layout(location=1) in vec3 now;
layout(location=2) in vec3 way;
layout(location=3) in vec2 look;
uniform float share;
uniform float seconds;
uniform float larger;
uniform vec3 toward;
uniform vec3 right;
uniform vec3 up;
uniform float distant;
uniform vec4 window;
uniform vec2 pixels;
out vec2 across;
out float taper;
flat out vec2 half_;
flat out float cover;
flat out float far;
vec3 seen(vec3 p){
  float depth=distant-dot(p,toward);
  return vec3((vec2(dot(p,right),dot(p,up))/depth*window.xy+window.zw)*pixels,depth);
}
void main(){
  int corner=gl_VertexID%6,part=gl_VertexID/6;
  vec2 at=vec2(corner==1||corner>2&&corner!=3?1.:0.,corner==2||corner==3||corner==5?1.:-1.);
  if(corner==4) at=vec2(1.,-1.);
  vec3 middle=mix(was,now,share);
  vec3 f=normalize(way);
  vec3 side=normalize(cross(f,vec3(0.,1.,0.)));
  vec3 over=cross(side,f);
  float s=sin(look.x),c=cos(look.x);
  vec3 wing=side*c-over*s,back=over*c+side*s;
  // They flap in bursts, and hold their wings out to glide between them.
  float beat=seconds*(9.+3.*look.y)+look.y*40.;
  float flapping=smoothstep(-.35,.25,sin(seconds*(1.1+look.y)+look.y*90.));
  float lift=sin(beat*6.2832)*.75*flapping+.12;
  float reach=.2*larger;
  vec3 a=middle,b;
  vec3 chord;
  if(part==2){
    a=middle-f*.11*larger; b=middle+f*.1*larger;
    chord=wing*.052*larger+back*.02*larger;
  }else{
    float hand=part==0?1.:-1.;
    b=middle+wing*hand*reach*cos(lift)+back*reach*sin(lift)-f*.07*larger;
    a=middle+f*.02*larger;
    chord=f*.085*larger;
  }
  vec3 A=seen(a),B=seen(b),C=seen(a+chord);
  vec2 run=B.xy-A.xy;
  float length_=length(run);
  vec2 along=length_>1e-3?run/length_:vec2(1.,0.);
  vec2 sideways=vec2(-along.y,along.x);
  // What is thinner than a pixel is drawn a pixel wide and that much fainter.
  float wide=abs(dot(C.xy-A.xy,sideways));
  float shown=max(wide,1.);
  float drawnLength=max(length_,1.);
  cover=(wide/shown)*(length_/drawnLength);
  if(part==2) cover=max(cover,.35);
  half_=vec2(shown*.5,drawnLength);
  float pad=.75;
  float t=at.x*(drawnLength+2.*pad)-pad;
  across=vec2(at.y*(shown*.5+pad),t);
  taper=part==2?0.:1.;
  vec2 p=A.xy+along*t+sideways*across.x;
  far=clamp((A.z-distant)/${HALF}.*.5+.5,0.,1.);
  gl_Position=vec4(p/pixels*2.-1.,0.,1.);
}`;

export const BIRD_FRAGMENT = `${HEAD}
uniform float strength;
uniform vec3 haze;
in vec2 across;
in float taper;
flat in vec2 half_;
flat in float cover;
flat in float far;
out vec4 result;
void main(){
  float along=clamp(across.y/half_.y,0.,1.);
  float wide=half_.x*mix(1.,mix(1.,.3,along*along),taper);
  float inside=clamp(wide+.5-abs(across.x),0.,1.)*clamp(across.y+.75,0.,1.)*clamp(half_.y+.75-across.y,0.,1.);
  float dark=inside*cover*strength*mix(1.,.84,far);
  vec3 ink=mix(vec3(.075,.065,.095),haze,.04+.17*far);
  result=vec4(ink*dark,dark);
}`;
