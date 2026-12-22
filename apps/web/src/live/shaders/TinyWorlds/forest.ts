import { tabletop } from "./studio";

/** Materials The Reach tags its set with; 2 stays the renderer's water. */
export const FOREST = { bark: 1, stone: 3, leaf: 4, steel: 5, plank: 6, soil: 7 } as const;

// A low key and a warm sun, with materials that answer the light differently.
export const forest = `${tabletop}
float grit(vec2 q){return texture(grain,q).r-.5;}
vec3 background(vec2 p){
  if(!riding)return sky;
  vec3 ray=normalize(worldPos);
  float h=ray.y;
  float a=atan(ray.x,ray.z);
  vec2 st=ray.xz/max(.09,h+.15);
  float clouds=textureLod(grain,st*.035,0.).r*.65+textureLod(grain,st*.11,0.).r*.35;
  vec3 c=mix(vec3(1.,.917,.739),vec3(.398,.627,.75),smoothstep(-.06,.59,h));
  c+=.082*smoothstep(.29,.81,clouds)*smoothstep(.12,.49,h);
  for(int i=0;i<4;i++){
    float j=float(i);
    float ridge=.21-.073*j+.043*sin(7.*a+j)+.026*cos(13.*a-j*3.);
    ridge+=.012*cos(37.*a+j)+.009*sin(69.*a-j*5.)+.014*clouds;
    vec3 hue=mix(vec3(.678,.72,.674),vec3(.232,.332,.226),j/3.);
    c=mix(hue,c,smoothstep(ridge-.002,ridge+.002,h));
  }
  return c;
}
vec4 surface(vec3 n,int k){
  vec3 p=worldPos;
  if(p.y< -1.305){
    float penumbra=(exposure(8.)+exposure(19.)+exposure(34.))/3.;
    return vec4(mix(vec3(.778,.75,.72),sky,penumbra),1.);
  }
  const vec3 L=vec3(-.457,.831,.316);
  const vec3 sunColor=vec3(1.,.87,.68);
  vec3 v=directionToEye(p);
  float sun=exposure(1.28);
  vec4 field=baked(p,n);
  vec3 c=albedo;
  float gloss=0.,wrap=0.;
  if(k==1){
    // Bark splits into long plates along the grain.
    vec2 q=vec2(atan(n.x,n.z)*.7+(p.x+p.z)*1.1,p.y*.42);
    float plate=grit(q*vec2(.8,.09));
    float fissure=smoothstep(.04,.2,abs(plate));
    c*=.62+.46*fissure+.22*grit(q*vec2(3.1,.7));
    n=reliefNormal(p,n,.035*fissure);
  }else if(k==3){
    // Weathered stone: mottled, and lichen where rain and light reach the top.
    float mottle=grit(p.xz*.37+p.y*.21)+.6*grit((p.xy+p.zy)*1.9);
    float lichen=smoothstep(.12,.3,grit(p.xz*.83+p.y*.57))*smoothstep(.15,.75,n.y);
    c*=.82+.42*mottle;
    c=mix(c,vec3(.47,.5,.29),.6*lichen);
    n=reliefNormal(p,n,.022*mottle);
    gloss=.12;
  }else if(k==4){
    c*=.84+.34*grit(p.xz*2.3+p.y*1.7);
    wrap=.5;
  }else if(k==5){
    gloss=1.;
  }else if(k==6){
    float grainHeight=timber(p,n);
    float lane=abs(p.z+3.5+.053*sin(p.x*1.67));
    float wear=(1.-smoothstep(.22,.92,lane+.12*grainHeight))*smoothstep(.8,.98,n.y);
    c*=.91+.21*wear+(.98-.42*wear)*grainHeight;
    n=reliefNormal(p,n,.014*grainHeight*(1.-.66*wear));
    gloss=.12+.22*wear;
  }else if(k==7){
    // Strata: each bed keeps its own tone, parts on a dark seam and carries the odd pebble.
    float y=p.y*2.2+.35*grit((p.xz+p.y)*.23);
    float tone=textureLod(grain,vec2(floor(y)*.137,.31),0.).r;
    c=mix(c,vec3(.62,.5,.37),.35*smoothstep(.45,.7,tone))*(1.35+.9*tone+.25*grit(p.xz*2.2+p.y*.9));
    c*=1.-.4*smoothstep(.84,1.,fract(y));
    float pebble=smoothstep(.36,.44,grit((p.xz+p.zx)*3.1+p.y*4.3));
    c=mix(c,vec3(.66,.63,.57),.5*pebble);
    n=reliefNormal(p,n,.01*pebble);
  }else if(k!=2){
    // Meadow and trail: sun-bleached swathes, clumps and grit at three scales.
    float wide=grit(p.xz*.052),mid=grit(p.xz*.23),fine=grit(p.xz*2.1);
    bool grass=c.g>max(c.r,c.b)*1.04;
    c*=1.+(grass?.34*wide+.2*mid+.16*fine:.16*mid+.26*fine);
    if(grass)c=mix(c,c*vec3(1.05,1.02,.9),smoothstep(.04,.24,wide));
    n=reliefNormal(p,n,.007*fine);
  }
  float facing=dot(n,L);
  float diffuse=max(0.,(facing+wrap)/(1.+wrap))*sun;
  vec3 hemisphere=mix(vec3(.39,.37,.29),vec3(.55,.62,.72),.5+.5*n.y);
  vec3 ambient=hemisphere*(.3+.7*field.a)+.55*field.rgb;
  vec3 h=normalize(L+v);
  float rim=fifth(1.-clamp(dot(n,v),0.,1.));
  vec3 lit;
  if(k==5){
    // Steel shows what it faces: bright sky above, the meadow below, and a hard sun glint.
    vec3 r=reflect(-v,n);
    vec3 env=mix(vec3(.34,.37,.27),vec3(.8,.87,.95),smoothstep(-.25,.45,r.y));
    float glint=pow(max(0.,dot(n,h)),90.)*sun;
    lit=c*env*(.55+.45*rim)*(.45+.55*field.a)+sunColor*glint*2.4;
  }else{
    lit=c*(ambient+sunColor*diffuse*.62);
    if(k==4)lit+=c*sunColor*pow(max(0.,dot(-v,L)),3.)*.6*sun;
    float spec=pow(max(0.,dot(n,h)),12.+70.*gloss)*gloss*sun;
    lit+=sunColor*(spec*.6+gloss*rim*.12*field.a);
  }
  if(k==2){
    vec2 q=p.xz;
    float waves=texture(grain,q*vec2(.043,.37)).r-.5;
    float wake=texture(grain,q*vec2(.13,.051)).r-.5;
    vec3 incident=-v;
    vec3 ripple=normalize(vec3(.18*wake,1.,.38*waves));
    vec3 reflection=reflect(incident,ripple);
    float glancing=fifth(1.-clamp(-dot(incident,ripple),0.,1.));
    vec3 mirrored=mix(vec3(.203,.31,.241),vec3(.88,.887,.766),smoothstep(.08,.39,reflection.y));
    float sparkle=smoothstep(.985,.999,dot(reflection,L));
    mirrored=mix(mirrored,field.rgb+vec3(.097,.143,.081),.58*(1.-field.a));
    lit=mix(lit,mirrored,.12+.49*glancing)+(.046*waves+.62*sparkle)*sun;
  }
  lit=mix(lit,sky,clamp(-shade.z*.0045,0.,.11));
  if(riding)lit=mix(lit,vec3(.694,.738,.669),.82*smoothstep(11.,46.,length(eye-p)));
  return vec4(lit,1.);
}`;

// Roll off highlights instead of clipping them, and keep the default lens's soft frame.
export const daylight = `
vec3 finish(vec2 uv,vec3 c){
  vec3 over=max(c-.8,0.);
  c=c-over+over/(1.+2.4*over);
  vec2 edge=min(uv,1.-uv);
  float border=mix(smoothstep(0.,.023,min(edge.x,edge.y)),1.,lens.y);
  return mix(vec3(239.,236.,228.)/255.,c,border);
}`;
