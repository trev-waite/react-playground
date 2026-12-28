import type { ArtDirection } from "./scene";
import { paperGrain, tabletop } from "./studio";

export const materials = { sand: 1, sea: 2, glass: 3, bulb: 4, halo: 5, timber: 6, straw: 7, leaf: 8, bark: 9, reef: 10, post: 11, brass: 12 };
const night = `${tabletop}
float noiseAt(vec2 p){return texture(grain,p/128.).r;}
float stars(vec2 p){
  vec2 id=floor(p);
  vec2 seed=textureLod(grain,(id+.5)/128.,0.).rr;
  seed.y=textureLod(grain,(id.yx+32.5)/128.,0.).r;
  float r=length(fract(p)-.12-.76*seed);
  float s=textureLod(grain,(id+19.5)/128.,0.).r;
  float w=max(.007,fwidth(p.x)*.58);
  return smoothstep(.74,1.,s)*(1.-smoothstep(.009,.016+w,r))*.022/(.022+w);
}

vec3 background(vec2 p){
  vec3 ray=normalize(worldPos);
  vec2 q=riding?16.*ray.xz/max(.1,1.+ray.y):p;
  vec2 lunar=riding?vec2(7.16,-7.61):vec2(6.98,6.48);
  vec2 v=q-lunar;
  float r=length(v)/(riding?.76:1.23);
  float h=riding?ray.y*19.:p.y+2.7;
  vec3 c=mix(vec3(.169,.329,.451),vec3(.024,.058,.16),smoothstep(-1.8,10.7,h));
  c=mix(c,vec3(.018,.043,.112),smoothstep(.3,6.6,-h));
  vec2 clouds=riding?vec2((ray.x+ray.z)*9.,h):q;
  float haze=noiseAt(clouds*vec2(.53,2.7))+.48*noiseAt(clouds*vec2(1.5,5.4));
  c+=vec3(.175,.081,.09)*smoothstep(.53,1.39,haze)*exp(-abs(h-1.2)*.45);
  c+=vec3(.74,.91,1.)*(stars(q*.82)*1.7+stars(q*1.57)*.71)*smoothstep(.2,4.,h);
  c+=vec3(.31,.514,.664)*(.34*exp(-.24*r)+.61*exp(-1.04*r));
  float maria=noiseAt(v*4.)+.5*noiseAt(v*12.);
  c=mix(c,vec3(.958,.898,.71)-.114*maria,1.-smoothstep(.982,1.018,r));
  if(riding){
    if(ray.y<0.)c=mix(vec3(.165,.332,.452),c,exp(49.*ray.y));
    return c;
  }
  float depth=((-1.42-center.x)*view.z-p.y)/view.w+center.y;
  float d=length(vec2(p.x,depth))-12.35;
  return c*(1.-.76*exp(-max(0.,d)*.59));
}

const vec3 gold=vec3(1.,.409,.084);
float lightsOn(){return 1.-smoothstep(.0,1.,action);}
vec4 ocean(vec3 p){
  float d=albedo.r*12.-1.2;
  float t=albedo.b>.5?0.:seconds;
  vec2 a=p.xz;
  vec2 uv=gl_FragCoord.xy/resolution;
  float drift=noiseAt(a*vec2(1.37,3.05)+vec2(.26,-.48)*t)-.5;
  vec2 ripple=a*vec2(2.18,12.4)+vec2(drift*.71,.8*sin(a.x*1.76)+drift*1.38);
  float h=noiseAt(ripple+vec2(t*.45,t*1.49))-.5;
  float cap=noiseAt(ripple*2.72-vec2(.31,t*1.64))-.5;
  float wave=drift*.32+h+.6*cap;
  float near=1.-smoothstep(-.41,4.71,d+.36*drift);
  vec3 c=mix(vec3(.024,.157,.252),vec3(.054,.478,.521),near);
  c=mix(c,vec3(.394,.623,.599),1.-smoothstep(-.36,.91,d));
  c+=vec3(.062,.121,.115)*(wave+p.y*2.);
  vec4 image=texture(reflected,uv+vec2(.009*drift,.066*wave));
  float edge=fifth(1.-clamp(directionToEye(p).y,0.,1.));
  c=mix(c,image.rgb,(.36+.19*edge)*image.a);
  float lane=abs(dot(a,vec2(view.x,-view.y))-6.98);
  if(riding)lane=abs(dot(a-eye.xz,vec2(.728,.686)));
  float glint=smoothstep(.19,.47,wave);
  c+=vec3(.64,.83,1.)*(.079+.83*glint)*exp(-.79*lane);
  c+=gold*(.071+glint*.53)*exp(-abs(p.x-3.1)*.89)*smoothstep(1.,4.,p.z);
  c+=.135*glint;
  // A receding lace edge and broken crests traveling towards the beach.
  float wet=d+p.y*3.44;
  float froth=noiseAt(a*37.+vec2(drift,t*.46))-.5;
  float foam=noiseAt(a*8.4+drift)+.49*noiseAt(a*19.4)+.49*froth;
  float wash=1.-smoothstep(.062,.46,wet+.34*(foam-.91));
  float comb=d*2.65+1.17*t+.68*sin(5.*atan(p.x,p.z))+.32*cos(11.*atan(p.x,p.z))+.46*drift;
  float breaker=smoothstep(.73,1.08,sin(comb)+.41*(foam-.84))*smoothstep(.08,.62,d)*(1.-smoothstep(1.4,4.,d));
  wash+=breaker*smoothstep(.34,1.13,foam)*.86;
  wash*=.73+.27*smoothstep(.16,.79,foam);
  c=mix(c,vec3(.732,.905,.92),min(1.,wash*(.61+.38*foam)));
  if(riding)c=mix(c,vec3(.165,.332,.452),smoothstep(12.,112.,length(p.xz-eye.xz)));
  float depth=smoothstep(-.024,.18,wet+froth*.121);
  return vec4(c,depth);
}

vec4 surface(vec3 n,int k){
  vec3 p=worldPos,v=directionToEye(p),c=albedo;
  float on=lightsOn();
  if(k==${materials.sea})return ocean(p);
  if(k==${materials.reef}){
    float wave=noiseAt(p.xz*3.+.32*p.y);
    float rim=smoothstep(-1.37,-.07,p.y);
    c=vec3(.017,.066,.139)+vec3(.018,.202,.289)*rim*(.51+.73*wave);
    c+=vec3(.11,.27,.27)*exp(p.y*18.);
    c+=vec3(.31,.168,.052)*(1.-smoothstep(.013,.031,abs(p.y+1.24)));
    return vec4(c,1.);
  }
  float facing=clamp(dot(v,n),0.,1.);
  if(k==${materials.glass}){
    vec2 panel=vec2(p.x+p.z,p.y);
    float weave=noiseAt(panel*vec2(167.,71.))-.5;
    float folds=cos(panel.x*32.+.43*sin(p.y*3.));
    float light=.78*(1.-smoothstep(2.06,3.7,p.y))+.084*folds+.1*weave;
    vec3 lamp=mix(vec3(.92,.334,.062),vec3(1.,.812,.468),light);
    vec3 ray=reflect(-v,n);
    float fresnel=.071+.57*fifth(1.-facing);
    vec3 skyTint=mix(vec3(.094,.134,.195),vec3(.59,.787,.938),smoothstep(-.41,.42,ray.y));
    return vec4(mix(lamp,skyTint,fresnel),1.);
  }
  if(k==${materials.bulb})return vec4(mix(c*.18,c*1.22+.78*pow(facing,3.),on),1.);
  if(k==${materials.halo}){
    float radius=length(cross(sculpt,v));
    float falloff=exp(-radius*radius*9.)*(1.-smoothstep(.55,.76,radius));
    return vec4(c,on*.46*falloff*float(gl_FrontFacing));
  }
  float grainy=noiseAt((p.xz+p.y)*16.)-.5;
  float variation=grainy*.131;
  if(k==${materials.timber}||k==${materials.post}){
    vec2 board=vec2(p.x+p.z,abs(n.y)>.68?p.z:p.y);
    if(k==${materials.post})board=board.yx;
    board.y+=.017*sin(board.x*3.+2.*board.y)+.036*noiseAt(board*vec2(1.63,8.));
    float fiber=noiseAt(board*vec2(4.,148.))-.5;
    variation=.34*fiber+.16*(noiseAt(board*vec2(2.,39.))-.5)+.034*grainy;
  }
  if(k==${materials.straw}){
    vec2 uv=vec2(abs(n.x)>.62?p.z:p.x,p.y);
    variation=(noiseAt(uv*vec2(37.,2.))-.5)*.32+grainy*.16;
  }
  float stem=clamp((p.y-.54)/8.88,0.,1.);
  vec2 trunk=p.xz-vec2(-3.47-3.45*stem+1.29*stem*stem,0.);
  if(k==${materials.bark}){
    vec2 fibers=vec2(atan(trunk.x,trunk.y)*.395+.014*sin(3.*p.y),p.y);
    float ridges=noiseAt(fibers*vec2(103.,19.))-.5;
    variation+=.36*ridges+.13*(noiseAt(fibers*vec2(26.,8.))-.5);
  }
  if(k==${materials.sand}){
    float bed=noiseAt(p.xz*1.52);
    float fine=noiseAt(p.xz*167.)-.5;
    float grit=noiseAt(p.xz*79.)-.5;
    variation+=.24*fine+.148*grit+.078*(bed-.5)+.032*sin(p.z*14.+bed*4.+2.*p.x);
    c=mix(vec3(.683,.496,.377),c,smoothstep(.039,.31+.086*bed,p.y));
  }
  n=reliefNormal(p,n,(k==${materials.sand}?.009:.018)*variation);
  c*=1.+variation;
  vec4 field=baked(p,n);
  float ambient=(.33+.67*field.a)*(.63+.37*cover(p,n));
  float sunlit=exposure(1.63);
  if(k==${materials.sand})sunlit=.36*sunlit+.36*exposure(3.)+.28*exposure(6.);
  vec3 moon=normalize(vec3(.82,1.,-.87));
  vec3 fill=vec3(.142,.187,.342)*ambient+field.rgb*.36;
  vec3 direct=vec3(.301,.437,.717)*sunlit;
  vec3 delta=abs(p-vec3(3.1,2.86,-1.64));
  float windows=length(vec3(max(delta.x-1.72,0.),delta.y,max(delta.z-1.57,0.)));
  float spill=1.11*exp(-windows*1.22);
  float porch=length(vec3(max(delta.x-2.54,0.),p.y-4.17,max(abs(p.z+1.07)-2.64,0.)));
  float tree=length(trunk);
  float glow=.59*exp(-1.22*tree)*(1.-smoothstep(8.3,10.6,p.y))+.51*exp(-1.88*porch);
  spill+=on*glow;
  if(k==${materials.sand}){
    float pool=length(vec2((p.x-2.96)*.72,p.z-1.87));
    spill+=.37*exp(-.58*pool)+.16*on*exp(-.14*dot(p.xz,p.xz));
    fill+=vec3(.088,.054,.04);
    float shade=length(max(vec2(abs(p.x-3.1)-2.82,abs(p.z+1.)-2.47),0.));
    float stair=length(max(vec2(abs(p.x-3.1)-.94,abs(p.z-2.25)-.67),0.));
    float contact=1.-.77*exp(-min(shade,stair)*3.4);
    fill*=contact;
    spill*=contact;
  }
  fill+=gold*spill;
  if(k==${materials.leaf})fill+=vec3(.064,.18,.103)+.21*direct*max(0.,dot(-n,moon));
  float rough=k==${materials.leaf}?.39:k==${materials.timber}||k==${materials.post}?.59:.84;
  if(k==${materials.sand})rough=mix(.29,.89,smoothstep(.02,.39,p.y));
  bool metal=k==${materials.brass};
  vec3 lit=studioLight(c,n,v,moon,direct,fill,metal?.26:rough,metal?.82:0.);
  if(metal)lit+=vec3(.88,.63,.32)*smoothstep(.33,.91,reflect(-v,n).y);
  lit+=gold*(.037*spill+.061*on*glow);
  return vec4(printHighlights(lit),1.);
}
`;

export const moonlight: ArtDirection = {
  sun: [.82, -.87], reflection: true, prepass: true, blendAnimation: true, fragment: night,
  post: `${paperGrain}
vec3 finish(vec2 uv,vec3 c){
  float lod=log2(float(textureSize(picture,0).y));
  vec3 glow=max(vec3(0.),textureLod(picture,uv,lod-7.6).rgb-.49);
  vec3 wide=max(vec3(0.),textureLod(picture,uv,lod-5.4).rgb-.37);
  return c+.24*glow+.14*wide+.018*tooth();
}`,
};
