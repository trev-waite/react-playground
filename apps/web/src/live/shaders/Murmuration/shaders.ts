/** Half the box's side, in metres. */
export const HALF = 100;
/** Birds are drawn this much larger than life, or a starling would be less than a pixel wide. */
export const LARGER = 3;
/** Strokes that make a bird: two parts to each wing, and a body. */
export const STROKES = 5;
/** Texels round the sky and from its foot to its top. */
export const SKY = [3072, 768] as const;
/** Texels round the shore, and along each side of the patch of ripples that repeats over the water. */
export const SHORE = 4096;
export const RIPPLES = 512;

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
const float HALF=${HALF}.;
`;

/** Where the sun has just gone down, and how the sky is laid out flat: finer near the shore, where it is looked at most. */
const DUSK = `
const vec2 SUN=vec2(.42,-.907);
const float TURN=6.2831853;
`;

const NOISE = `
float hash(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float noise(vec3 p){
  vec3 i=floor(p),f=p-i; f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
    mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+1.),f.x),f.y),f.z);
}
`;

/** The whole sky as it is seen from the middle of the water, drawn once, a strip at a time. */
export const SKY_FRAGMENT = `${HEAD}${DUSK}${NOISE}
out vec4 result;
float drifts(vec3 p,int octaves){
  float sum=0.,weight=.5;
  for(int i=0;i<octaves;i++){ sum+=weight*noise(p); p=p.yzx*2.03+vec3(7.3,1.7,4.1); weight*=.52; }
  return sum;
}
vec3 between(float h,vec3 a,vec3 b,vec3 c,vec3 d,vec3 e){
  return h<.07?mix(a,b,h/.07):h<.2?mix(b,c,(h-.07)/.13):h<.45?mix(c,d,(h-.2)/.25):mix(d,e,min(1.,(h-.45)/.5));
}
// A broken sheet of small clouds, by where in it a line of sight passes.
float sheet(vec2 p,int octaves){
  vec2 bent=p+.5*vec2(drifts(vec3(p*1.3,3.),3),drifts(vec3(p*1.3,9.),3));
  float gaps=smoothstep(.33,.56,drifts(vec3(p*.55+11.,1.),3));
  float puffs=drifts(vec3(bent.x*3.4,bent.y*5.2,5.),octaves);
  return smoothstep(.66,1.,puffs+gaps*.42)*gaps;
}
void main(){
  vec2 uv=gl_FragCoord.xy/vec2(${SKY[0]}.,${SKY[1]}.);
  float compass=uv.x*TURN,high=uv.y*uv.y*1.5707963;
  vec2 level=vec2(sin(compass),cos(compass));
  vec3 d=vec3(level.x*cos(high),sin(high),level.y*cos(high));
  float sunward=dot(level,SUN),warm=smoothstep(-.55,.95,sunward);
  vec3 sun=normalize(vec3(SUN.x,-.02,SUN.y));
  float near=max(0.,dot(d,sun));
  // Away from the sun the earth's own shadow stands up as a grey band, with the last pink light over it.
  vec3 cool=between(d.y,vec3(.55,.545,.65),vec3(.66,.58,.67),vec3(.80,.64,.68),vec3(.68,.63,.74),vec3(.50,.53,.70));
  vec3 fire=between(d.y,vec3(1.,.74,.40),vec3(.99,.64,.40),vec3(.92,.57,.48),vec3(.78,.62,.68),vec3(.52,.54,.71));
  vec3 c=mix(cool,fire,warm);
  c+=vec3(.20,.17,.10)*pow(near,14.)+vec3(.25,.24,.17)*pow(near,130.);

  // High thin ice cloud, combed out by the wind and curling at its ends.
  vec2 far=d.xz/(d.y+.16);
  far+=.55*vec2(drifts(vec3(far*.9,2.),3),drifts(vec3(far*.9,6.),3));
  vec2 combed=mat2(.88,.47,-.47,.88)*far;
  float wisps=drifts(vec3(combed.x*1.1,combed.y*3.6,11.),6)*(.55+.9*drifts(vec3(far*.8,15.),2));
  wisps=smoothstep(.30,.72,wisps)*smoothstep(.05,.3,d.y);
  c=mix(c,mix(vec3(.72,.62,.72),vec3(.98,.73,.62),warm),wisps*.22);

  // The sheet, lit from under and from the sun's side: rosy where it is thin, slate where it is thick.
  vec2 place=d.xz/(d.y+.07)*1.25;
  float thick=sheet(place,6);
  if(thick>.001){
    float beside=sheet(place+SUN*.07,5);
    float lit=clamp(.55+1.5*(thick-beside),0.,1.);
    vec3 shade=mix(vec3(.47,.44,.56),vec3(.60,.42,.47),warm),glow=mix(vec3(.86,.67,.70),vec3(1.,.70,.45),warm);
    vec3 cloud=mix(shade,glow,lit*mix(1.,.55,thick));
    cloud+=vec3(.16,.11,.04)*pow(near,9.)*lit;
    c=mix(c,cloud,thick*.9*smoothstep(.02,.12,d.y));
  }

  // Long low banks beyond the shore, dark against the glow, with bright lower edges.
  vec3 along=vec3(level*2.6,0.);
  float bank=drifts(along+vec3(0.,0.,d.y*30.),5),under=drifts(along+vec3(0.,0.,d.y*30.-.35),4);
  float low=smoothstep(.50,.68,bank)*smoothstep(.012,.05,d.y)*smoothstep(.27,.10,d.y);
  vec3 bar=mix(vec3(.55,.50,.60),vec3(.67,.42,.43),warm)+vec3(.42,.27,.08)*warm*smoothstep(.02,.16,bank-under);
  c=mix(c,bar,low*.72);
  result=vec4(clamp(c,0.,1.),1.);
}`;

/** How high things stand round the shore, in shares of `TALLEST` metres: hills far off, then woods, then the reeds along the bank. */
const TALLEST = "32.";
export const SHORE_FRAGMENT = `${HEAD}${DUSK}${NOISE}
out vec4 result;
// Round crowns side by side, \`many\` places for one all the way round.
float crowns(float compass,float many,float seed){
  float x=compass*many,cell=floor(x),top=0.;
  for(float i=-1.;i<=1.;i++){
    float at=mod(cell+i,many),wide=.45+.5*hash(vec3(at,seed,1.)),off=(x-cell-i-hash(vec3(at,seed,2.)))/wide;
    top=max(top,(.45+.55*hash(vec3(at,seed,3.)))*sqrt(max(0.,1.-off*off)));
  }
  return top;
}
void main(){
  float compass=gl_FragCoord.x/${SHORE}.*TURN;
  vec2 level=vec2(sin(compass),cos(compass));
  float hills=0.,woods=0.,reeds=0.,weight=.5,fine=2.4;
  for(int i=0;i<6;i++){ hills+=weight*noise(vec3(level*fine,1.+float(i))); fine*=2.1; weight*=.42; }
  float copse=smoothstep(.25,.8,noise(vec3(level*6.,20.))),leaves=noise(vec3(level*300.,31.))*.6+noise(vec3(level*610.,33.))*.4;
  float trees=max(crowns(compass/TURN,64.,1.)*(.35+.65*copse),max(crowns(compass/TURN,117.,5.)*(.3+.5*copse),crowns(compass/TURN,211.,9.)*.36));
  woods=1.2+11.5*trees+2.*leaves*(.3+trees);
  float beds=noise(vec3(level*19.,40.));
  reeds=.7+1.7*beds+1.9*noise(vec3(level*560.,43.))*beds;
  result=vec4(vec3(6.+23.*hills,woods,reeds)/${TALLEST},1.);
}`;

/** Which way the water leans, from ripples of several sizes, on a patch that meets itself at its edges. */
export const RIPPLES_FRAGMENT = `${HEAD}${NOISE}
out vec4 result;
float round_(vec2 p,float cells,float seed){
  vec2 i=floor(p),f=p-i; f=f*f*(3.-2.*f);
  float a=hash(vec3(mod(i,cells),seed)),b=hash(vec3(mod(i+vec2(1.,0.),cells),seed)),c=hash(vec3(mod(i+vec2(0.,1.),cells),seed)),d=hash(vec3(mod(i+1.,cells),seed));
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
float height(vec2 p){
  float sum=0.,weight=1.,cells=9.;
  for(int i=0;i<4;i++){
    float seed=float(i)*7.+3.;
    vec2 bent=p*cells+.6*vec2(round_(p*cells,cells,seed+1.),round_(p*cells,cells,seed+2.));
    sum+=weight*round_(bent,cells,seed);
    cells*=2.; weight*=.44;
  }
  return sum;
}
void main(){
  vec2 p=gl_FragCoord.xy/${RIPPLES}.;
  float e=1./${RIPPLES}.,here=height(p);
  result=vec4(vec2(height(p+vec2(e,0.)),height(p+vec2(0.,e)))*22.-here*22.+.5,0.,1.);
}`;

/** The camera's rays through the box, and what is painted on the inside of it. */
const EVENING = `${DUSK}
uniform sampler2D sky;
uniform sampler2D shore;
/** The evening at a place on the box's sides, \`grain\` metres to a pixel there. */
vec3 evening(vec3 e,float grain){
  float high=max(0.,e.y+HALF),out_=1.18*max(abs(e.x),abs(e.z));
  vec2 level=normalize(e.xz);
  float compass=atan(level.x,level.y)/TURN;
  vec3 c=textureLod(sky,vec2(compass,sqrt(atan(high,out_)/1.5707963)),0.).rgb;
  if(high>${TALLEST}) return c;
  float warm=smoothstep(-.5,1.,dot(level,SUN)),soft=grain*.7+.04;
  vec3 mist=mix(vec3(.70,.63,.71),vec3(1.,.77,.52),warm),tops=textureLod(shore,vec2(compass,.5),0.).rgb*${TALLEST};
  // Each is darker for being nearer.
  c=mix(c,mix(mix(vec3(.55,.51,.62),vec3(.80,.55,.48),warm),mist,.55*exp(-high*.08)),.78*smoothstep(tops.x+soft,tops.x-soft,high));
  c=mix(c,mix(mix(vec3(.31,.29,.39),vec3(.42,.27,.30),warm),mist,.60*exp(-high*.28)),.94*smoothstep(tops.y+soft,tops.y-soft,high));
  c=mix(c,mix(vec3(.20,.18,.25),vec3(.27,.18,.21),warm),.92*smoothstep(tops.z+soft,tops.z-soft,high));
  return c+vec3(.13,.085,.035)*warm*warm*exp(-high*.085);
}
/** Where a ray inside the box comes out of it. */
vec3 leaving(vec3 from,vec3 d){
  vec3 to=(sign(d)*HALF-from)/d;
  return from+d*min(to.x,min(to.y,to.z));
}
`;

/** Fills the box with the evening: sky and shore on its far sides, and still water for its floor. */
export const BOX_FRAGMENT = `${HEAD}${EVENING}
uniform vec2 center;
uniform float scale;
uniform vec3 toward;
uniform vec3 right;
uniform vec3 up;
uniform float distant;
uniform float seconds;
uniform sampler2D ripples;
out vec4 result;
// How the water leans, from two sets of ripples that drift through each other. Those too small to be seen from here even out.
vec2 lean(vec2 p,float grain){
  float lod=log2(max(1.,grain*${RIPPLES}./38.));
  vec2 a=textureLod(ripples,p/38.+seconds*vec2(.0055,.0032),lod).rg,b=textureLod(ripples,vec2(p.y,-p.x)/23.+seconds*vec2(-.0061,.0070),lod+.72).rg;
  return (a+b-1.)*.046;
}
void main(){
  vec2 q=(gl_FragCoord.xy-center)/scale;
  vec3 eye=toward*distant,d=right*q.x+up*q.y-toward;
  d+=vec3(equal(d,vec3(0.)))*1e-6;
  vec3 a=(-HALF-eye)/d,b=(HALF-eye)/d,first=min(a,b),last=max(a,b);
  float enters=max(first.x,max(first.y,first.z)),leaves=min(last.x,min(last.y,last.z));
  float through=leaves-enters,edge=clamp(through/max(fwidth(through),1e-3)+.5,0.,1.);
  if(through<=0.){ result=vec4(0.); return; }
  vec3 e=eye+d*leaves;
  float grain=leaves/scale;
  vec3 c;
  if(d.y<0.&&last.y<=min(last.x,last.z)){
    vec3 way=normalize(d);
    float across=grain/max(.05,-way.y);
    vec2 slope=lean(e.xz,across*.6);
    vec3 n=normalize(vec3(-slope.x,1.,-slope.y)),r=reflect(way,n);
    r.y=max(r.y,.004);
    vec3 far=leaving(vec3(e.x,-HALF,e.z)*.9999,r+vec3(equal(r,vec3(0.)))*1e-6);
    // What it mirrors is drawn out up and down by ripples too small to see.
    float smear=.5+.012*length(far-e);
    c=.4*evening(far,grain+.2)+.3*evening(far+vec3(0.,smear,0.),grain+.3)+.3*evening(vec3(far.x,max(-HALF,far.y-smear),far.z),grain+.3);
    float facing=1.-abs(way.y),given=mix(.66,.93,pow(facing,4.));
    c=mix(mix(vec3(.30,.31,.42),vec3(.42,.32,.36),smoothstep(-.6,1.,dot(normalize(e.xz+1e-3),SUN))),c,given);
    // Mist lies on the water under the far bank.
    float bank=min(HALF-abs(e.x),HALF-abs(e.z));
    c=mix(c,evening(vec3(e.x,-HALF+5.,e.z),grain+2.),.35*exp(-bank*.10)*step(0.,dot(e.xz,-toward.xz)));
  }else c=evening(e,grain);
  float speck=fract(52.982919*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  result=vec4(c+speck/200.,1.)*edge;
}`;

/** Each bird is a few strokes, each as wide as that part of it shows from here, so a bird banks dark and glides thin. */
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
// Whether these are the birds or the birds in the water.
uniform bool mirrored;
out vec2 across;
flat out vec3 shape;
flat out float cover;
flat out float far;
vec3 seen(vec3 p){
  if(mirrored) p.y=-2.*HALF-p.y;
  float depth=distant-dot(p,toward);
  return vec3((vec2(dot(p,right),dot(p,up))/depth*window.xy+window.zw)*pixels,depth);
}
void main(){
  int corner=gl_VertexID%6,part=gl_VertexID/6;
  vec2 at=vec2(corner==1||corner>3?1.:0.,corner==2||corner==3||corner==5?1.:-1.);
  vec3 middle=mix(was,now,share);
  gl_Position=vec4(2.,2.,0.,1.);
  vec3 past=abs(middle)-HALF;
  float there=1.-smoothstep(0.,22.,max(past.x,max(past.y,past.z)));
  if(there<=0.) return;
  float ripple=0.;
  if(mirrored){
    // Only where the line of sight to it goes in through the box's floor.
    vec3 eye=toward*distant,to=vec3(middle.x,-2.*HALF-middle.y,middle.z)-eye;
    vec2 hit=eye.xz+to.xz*((-HALF-eye.y)/to.y);
    if(eye.y<-HALF||max(abs(hit.x),abs(hit.y))>HALF) return;
    ripple=sin(hit.x*.7+seconds*1.7)*sin(hit.y*.55-seconds*1.3)*.9;
  }
  vec3 f=normalize(way);
  vec3 side=normalize(cross(f,vec3(0.,1.,0.)));
  vec3 over=cross(side,f);
  float s=sin(look.x),c=cos(look.x);
  vec3 wing=side*c-over*s,back=over*c+side*s;
  // They flap in bursts, and hold their wings out to glide between them.
  float beat=(seconds*(9.+3.*look.y)+look.y*40.)*6.2832;
  float flapping=smoothstep(-.35,.25,sin(seconds*(1.1+look.y)+look.y*90.));
  float lift=sin(beat)*.62*flapping+.14,bend=lift+(sin(beat-.9)*.5*flapping-.08);
  middle.y+=ripple;
  vec3 a,b,wideA,wideB;
  if(part==4){
    a=middle-f*.115*larger; b=middle+f*.105*larger;
    wideA=wideB=wing*.056*larger+back*.024*larger;
  }else{
    float hand=(part&1)==0?1.:-1.,arm=.085*larger;
    vec3 shoulder=middle+f*.03*larger;
    vec3 wrist=shoulder+wing*hand*arm*cos(lift)+back*arm*sin(lift)+f*.022*larger;
    if(part<2){ a=shoulder; b=wrist; wideA=f*.088*larger; wideB=f*.074*larger; }
    else{
      a=wrist; b=wrist+(wing*hand*cos(bend)+back*sin(bend))*.125*larger-f*.088*larger;
      wideA=f*.074*larger; wideB=f*.006*larger;
    }
  }
  vec3 A=seen(a),B=seen(b);
  vec2 run=B.xy-A.xy;
  float length_=length(run);
  vec2 along=length_>1e-3?run/length_:vec2(1.,0.);
  vec2 sideways=vec2(-along.y,along.x);
  // The width of a part is what its breadth shows, from here, across its length.
  float broadA=abs(dot(seen(a+wideA).xy-A.xy,sideways)),broadB=abs(dot(seen(b+wideB).xy-B.xy,sideways));
  float drawnLength=max(length_,1.);
  cover=there*length_/drawnLength;
  if(part==4) cover=max(cover,.4*there);
  shape=vec3(.5*broadA,.5*broadB,part==4?-drawnLength:drawnLength);
  float reach=max(.5,.5*max(broadA,broadB))+.75;
  across=vec2(at.y*reach,at.x*(drawnLength+1.5)-.75);
  far=clamp((A.z-distant)/HALF*.5+.5,0.,1.);
  gl_Position=vec4((A.xy+along*across.y+sideways*across.x)/pixels*2.-1.,0.,1.);
}`;

export const BIRD_FRAGMENT = `${HEAD}
uniform float strength;
uniform vec3 haze;
in vec2 across;
flat in vec3 shape;
flat in float cover;
flat in float far;
out vec4 result;
void main(){
  float long_=abs(shape.z),along=clamp(across.y/long_,0.,1.);
  float wide=mix(shape.x,shape.y,along);
  // A body is fullest ahead of its middle, and its tail is square.
  if(shape.z<0.) wide*=along<.62?mix(.5,1.,along/.62):sqrt(max(0.,1.-(along-.62)*(along-.62)*6.9));
  // What is thinner than a pixel is drawn a pixel wide and that much fainter.
  float drawn=max(wide,.5);
  float inside=wide/drawn*clamp(drawn+.5-abs(across.x),0.,1.)*clamp(across.y+.5,0.,1.)*clamp(long_+.5-across.y,0.,1.);
  float dark=inside*cover*strength*mix(1.,.80,far);
  result=vec4(mix(vec3(.060,.050,.080),haze,.02+.20*far)*dark,dark);
}`;
