import type { ArtDirection } from "./scene";
import { LAYERS, weathering } from "./weathering";

export const materials = {
  concrete: 0, brick: 1, street: 2, pane: 3, neon: 4, steel: 5, plating: 6, paving: 7, cloth: 8,
  paint: 9, glass: 10, paper: 11, screen: 12, rain: 13, steam: 14, lamp: 15, rubber: 16, skyline: 17, vinyl: 18,
} as const;
const k = materials;

/** How strongly each glowing material shines, in linear light. The baker and the shader share it. */
export const radiance: Readonly<Record<number, number>> = {
  [k.pane]: 0.85, [k.neon]: 7.5, [k.paper]: 2.3, [k.screen]: 2.4, [k.lamp]: 9,
};
/** The bake stores the square root of light over this, so dim corners keep their steps. */
export const GLOW = 3;

const f = (v: number) => v.toFixed(3);

const shading = `
uniform highp sampler2DArray finishes;
const vec3 dome=vec3(.042,.070,.086);
const vec3 mist=vec3(.0135,.0245,.0300);
float grit(vec2 p){return texture(grain,p/128.).r;}
// A number for each cell of a grid. Arithmetic costs a third of a texture read here.
float pick(vec2 cell){
  vec3 q=fract(floor(cell).xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float skylight(){
  vec3 q=uvShadow-vec3(0.,0.,.0042),b=vec3(.0009,.0004,0.);
  return .5*(texture(sun,q+b)+texture(sun,q-b));
}
float power;
// A failing supply stutters before it drops out.
float supply(){
  if(action<=0.)return 1.;
  if(action>=.82)return 0.;
  float beat=pick(vec2(floor(action*23.),71.));
  return mix(1.,step(.46,beat)*(.3+.7*beat),smoothstep(0.,.08,action));
}
vec4 field(vec3 p){
  vec4 t=texture(bakedLight,(p-bakedOrigin)/bakedSpan);
  return vec4(t.rgb*t.rgb*${f(GLOW)}*power,t.a);
}
// Narkowicz's fit to the ACES film curve, written for display with a square root.
vec3 film(vec3 c){
  c*=1.9;
  return sqrt(clamp(c*(2.51*c+.03)/(c*(2.43*c+.59)+.14),0.,1.));
}
vec3 unfilm(vec3 c){
  c*=c;
  return c*(.14+.5*c)/(1.9*(1.06-c));
}
// Blocks of a wet city going away into its own glow.
vec3 cloud(vec3 ray){
  float h=ray.y;
  vec3 c=mix(vec3(.052,.092,.108),vec3(.010,.017,.025),smoothstep(-.02,.62,h));
  return c+vec3(.075,.030,.040)*exp(-7.*abs(h-.02))*(.6+.4*ray.x);
}
vec3 city(vec3 ray){
  float h=ray.y;
  float a=atan(ray.x,ray.z);
  vec3 c=cloud(ray);
  for(int i=0;i<3;i++){
    float j=float(i);
    vec2 lot=vec2(a*(9.+5.*j)+j*7.,j);
    float own=pick(lot+vec2(0.,11.*j));
    float top=.50-.11*j-.30*own*own+.05*step(.3,fract(lot.x))*step(fract(lot.x),.7);
    float solid=1.-smoothstep(top-.003,top+.003,h);
    vec3 wall=mix(vec3(.040,.071,.084),vec3(.013,.022,.028),(j+1.)/3.5);
    wall+=vec3(.03,.045,.05)*exp(-9.*max(h,0.));
    vec2 pane=vec2(lot.x*17.,h*(128.-22.*j));
    vec2 in2=abs(fract(pane)-.5);
    float on=step(.83,pick(pane+j*31.))*step(in2.x,.30)*step(in2.y,.24);
    vec3 tint=mix(vec3(.9,.52,.22),vec3(.34,.62,.72),step(.6,pick(pane+9.)));
    wall+=tint*on*(.07+.09*j)*(.4+pick(pane+63.))*power;
    c=mix(c,wall,solid);
  }
  return c;
}
vec3 background(vec2 p){
  power=supply();
  if(riding){
    vec3 ray=normalize(worldPos);
    if(ray.y<-.02)return film(mist*2.2);
    return film(city(ray));
  }
  float h=(p.y+.4)*mix(.35,1.,view.z*view.z);
  float drift=texture(grain,p*vec2(.0011,.0023)).r*.6+texture(grain,p*vec2(.0031,.0062)).r*.4;
  vec3 c=mix(vec3(.030,.055,.066),vec3(.0065,.0115,.017),smoothstep(-2.,15.,h));
  c=mix(c,vec3(.006,.009,.0125),smoothstep(1.,9.,-h));
  c*=.78+.5*drift;
  // Light the signs throw into the rain around the model.
  float on=power;
  c+=on*vec3(.030,.011,.016)*exp(-.016*dot(p-vec2(3.,-1.),p-vec2(3.,-1.)));
  c+=on*vec3(.006,.030,.032)*exp(-.014*dot(p-vec2(-7.,6.),p-vec2(-7.,6.)));
  float depth=((-1.72-center.x)*view.z-p.y)/view.w+center.y;
  vec2 q=abs(p.x*vec2(view.x,-view.y)+depth*view.yx)-vec2(11.5,10.5);
  float d=length(max(q,0.))+min(max(q.x,q.y),0.);
  c*=1.-.86*exp(-max(d,0.)*.5)*step(p.y,4.);
  return film(c);
}

float ggx(float nh,float a2){float b=nh*nh*(a2-1.)+1.;return a2/(3.14159*b*b);}
vec3 glint(vec3 n,vec3 v,vec3 l,float rough,vec3 f0){
  vec3 h=normalize(v+l);
  float nl=max(dot(n,l),0.),nv=max(dot(n,v),.02),a=rough*rough;
  float vis=.5/max(.02,nl*mix(nv,1.,a)+nv*mix(nl,1.,a));
  return (f0+(1.-f0)*fifth(1.-max(dot(h,v),0.)))*min(ggx(max(dot(n,h),0.),max(a*a,.0009))*vis*nl,24.);
}
// Karis's fit for how much of the surroundings a rough surface returns.
vec3 sheen(vec3 f0,float rough,float nv){
  vec4 r=rough*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04);
  float a=min(r.x*r.x,exp2(-9.28*nv))*r.x+r.y;
  vec2 ab=vec2(-1.04,1.04)*a+r.zw;
  return f0*ab.x+ab.y;
}
vec3 air(vec3 c,vec3 p,vec3 glow){
  float far=riding?length(eye-p):max(0.,2.-shade.z)*.62;
  vec3 lit=mist*2.2+.055*glow;
  return mix(c,lit,1.-exp(-far*(riding?.030:.021)));
}
`;

const wet = `
// Rings from drops, after Lagarde. Each layer keeps its own clock so the pattern never repeats in step.
vec2 rings(vec2 p,float away){
  vec2 sum=vec2(0.);
  for(int i=0;i<2;i++){
    float j=float(i);
    if(j>.5&&away>3.5)break;
    vec2 q=p*(2.3+.9*j)+j*vec2(3.7,9.1);
    vec2 cell=floor(q);
    float own=pick(cell+j*17.);
    float clock=seconds*(.92+.13*j)+own+.31*j;
    float turnNo=floor(clock),age=clock-turnNo;
    vec2 at=.34+.32*vec2(pick(cell+turnNo*vec2(5.,3.)),pick(cell.yx+turnNo*vec2(7.,11.)+40.));
    vec2 to=fract(q)-at;
    float r=length(to);
    float front=(r-age*.42)*30.;
    float wave=sin(clamp(front,-9.4,0.))*exp(front*.16)*step(front,0.);
    float fade=(1.-age)*(1.-age)*(1.-smoothstep(.22,.34,r));
    sum+=to/max(r,.02)*wave*fade;
  }
  return sum;
}
float flood(vec2 q,float tone){
  float low=texture(grain,q*vec2(.0068,.0092)+.37).r*.86+.07;
  float gutter=max(1.-abs(q.y-2.42)*2.6,1.-abs(q.y-8.38)*2.6)*step(1.6,q.y);
  float ruts=.16*exp(-5.*pow(abs(abs(q.y-5.4)-1.62)-.42,2.));
  float alley=(1.-smoothstep(1.6,2.4,q.y))*.34*(1.-abs(q.x-1.)*.8);
  return smoothstep(.52,.78,low+.34*max(gutter,0.)+ruts+max(alley,0.)-.34*(tone-.3));
}
float stripes(vec2 q,float tone){
  float w=.02;
  float worn=smoothstep(.14,.36,tone+.07);
  float dash=step(fract(q.x/2.4),.5)*(1.-smoothstep(.045,.045+w,abs(q.y-5.4)));
  float cross=step(abs(q.x-3.6),1.05)*step(abs(q.y-5.4),2.9)*(1.-smoothstep(.13,.13+w,abs(fract((q.y-5.4)/.62)-.5)*.62));
  dash*=step(1.7,abs(q.x-3.6));
  float stop=(1.-smoothstep(.08,.08+w,abs(q.x-1.75)))*step(5.5,q.y)*step(q.y,8.2);
  float side=(1.-smoothstep(.03,.03+w,min(abs(q.y-2.9),abs(q.y-7.9))))*step(1.5,abs(q.x-3.6));
  return max(max(dash,cross),max(stop,side))*worn;
}
vec4 street(vec3 p,vec3 v){
  vec2 q=p.xz;
  // The layer that ripples lies over this one and hides it.
  if(p.y<.003)return vec4(film(vec3(.008)),1.);
  vec4 m=texture(finishes,vec3(q/1.6,${f(LAYERS.asphalt)}));
  float water=flood(q,m.a);
  float away=riding?length(eye-p):0.;
  // Rings are finer than a pixel past a few metres, and only standing water shows them.
  vec2 ripple=water>.02&&away<9.?rings(q,away)*(1.-smoothstep(5.,9.,away)*.8):vec2(0.);
  float gust=grit(q*vec2(7.,11.)+seconds*vec2(2.1,.9))-.5;
  vec2 breeze=vec2(gust,-gust);
  vec2 slope=mix((m.rg-.5)*.55,ripple*.22+breeze*.02,water);
  vec3 n=normalize(vec3(slope.x,1.,slope.y));
  float paint=p.z>2.2?stripes(q,m.a):0.;
  vec3 base=mix(vec3(.046,.048,.051)*(.35+2.2*m.a)*(.72+.5*water),vec3(.44,.43,.39)*(.45+m.a),paint);
  base*=mix(.52,.30,water);
  vec4 near=field(p+vec3(0.,.42,0.));
  float lit=skylight();
  vec3 c=base*(near.rgb+dome*(.3+.7*near.a)+vec3(.12,.155,.18)*lit);
  // Each tap looks further up the mirrored street, which draws lights out into long wet streaks.
  vec2 uv=gl_FragCoord.xy/resolution;
  float unit=riding?.76/max(.5,away*away)+.3/max(1.,away):view.w/max(.0001,length(dFdy(q))*resolution.y);
  float rough=mix(.42,riding?.05:.11,water);
  vec2 bend=vec2(dot(slope,vec2(view.x,-view.y)),-dot(slope,view.yx))*unit*mix(.55,.9,water);
  if(riding){
    vec3 side=normalize(cross(v,vec3(0.,1.,0.)));
    bend=vec2(-dot(slope,side.xz),dot(slope,v.xz))*unit*mix(.5,.9,water);
  }
  float dither=fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  vec3 image=vec3(0.);
  float sum=0.;
  for(int i=0;i<4;i++){
    float at=(float(i)+dither)/4.;
    float lift=(at-.32)*rough*6.5*unit;
    vec4 tap=texture(reflected,uv+bend*(1.+at)+vec2((dither-.5)*rough*.18*unit,-lift));
    float w=1.1-at;
    image+=w*mix(mist*2.6,unfilm(tap.rgb),tap.a);
    sum+=w;
  }
  float nv=clamp(dot(n,v),.02,1.);
  float mirrorLike=.035+.965*fifth(1.-nv);
  c+=image/sum*mix(.34+.6*mirrorLike,.36+.9*mirrorLike,water);
  c+=near.rgb*.03;
  // Crowns where drops strike.
  c+=(near.rgb+dome*3.)*.10*smoothstep(.5,1.,abs(ripple.x)+abs(ripple.y));
  return vec4(film(air(c,p,near.rgb)),1.);
}
`;

const rooms = `
// Trace the eye's line into a box-shaped room behind the pane, so each window has a real interior.
vec3 room(vec3 p,vec3 v,vec3 n,vec3 lamp){
  bool side=abs(n.x)>.5;
  bool shop=p.y<3.2&&!riding||p.y<3.2&&abs(p.x)<12.;
  float high=p.y<3.2?3.2:1.6;
  vec2 along=vec2(side?p.z+8.1:p.x+(shop?8.:11.),p.y);
  vec2 size=vec2(shop?4.5:1.5,high),id=floor(along/size);
  float own=pick(id+(side?61.:0.)+(p.x>1.?23.:0.)),other=pick(id.yx+37.+(side?19.:0.));
  vec2 at=along-id*size;
  vec2 dir=vec2(side?-v.z:-v.x,-v.y);
  float into=max(.04,abs(side?v.x:v.z));
  float deep=shop?3.4:1.9;
  vec2 wall=(mix(vec2(0.),size,step(0.,dir))-at)/(abs(dir)+1.e-4)*sign(dir);
  float reach=deep/into,t=min(reach,min(wall.x,wall.y));
  vec3 q=vec3(at+dir*t,into*t);
  vec3 tint=mix(vec3(.62,.55,.46),vec3(.42,.50,.50),own);
  vec3 to=q-vec3(size.x*.5,size.y-.12,deep*.45);
  if(shop)to.x*=.2;
  float fall=.16+.62/(1.+(shop?.35:2.6)*dot(to,to));
  if(t==wall.y&&dir.y>0.){
    float tube=shop?step(abs(fract(q.z*.9)-.5),.07)*step(.12,fract(q.x*.8)):step(abs(q.x-.75),.34)*step(abs(q.z-deep*.45),.06);
    return lamp*(tint*fall+tube*2.6);
  }
  if(t==wall.y)tint*=.34;
  else if(t==reach){
    // Shelves, a door or a picture against the far wall.
    vec2 cell=vec2(q.x*(shop?9.5:3.1),q.y*(shop?5.2:2.2));
    float thing=pick(cell+own*90.);
    vec3 stock=mix(vec3(.72,.24,.16),vec3(.18,.44,.52),pick(cell+5.));
    stock=mix(stock,vec3(.78,.72,.56),step(.6,pick(cell+77.)));
    // Goods stand on the shelf at their own heights, with shadow above and between them.
    float gap=shop?step(.1,fract(cell.x))*step(fract(cell.y),.42+.5*pick(cell+23.)):1.;
    stock*=mix(.16,1.,gap);
    float lowDown=step(q.y,high*(high>2.?.72:.5+.3*other));
    tint=mix(tint,stock*(.35+.9*thing),lowDown*(shop?1.:step(.34,thing)));
    tint*=1.-.6*lowDown*step(fract(cell.y),.09);
  }
  vec3 c=lamp*tint*fall;
  if(shop){
    // A waist-high run of shelves stands between the glass and the back wall.
    float s=deep*.42/into;
    vec2 a=at+dir*s;
    if(s<t&&a.y<1.16&&a.y>.05&&fract(a.x/1.5)>.16){
      vec2 cell=a*vec2(13.,5.6);
      float thing=pick(cell+17.);
      vec3 stock=mix(vec3(.74,.20,.12),vec3(.12,.40,.56),step(.5,pick(cell+5.)));
      stock=mix(stock,vec3(.82,.74,.50),step(.62,pick(cell+77.)));
      float tall=.45+.45*pick(cell+3.);
      float item=step(.12,fract(cell.x))*step(fract(cell.y),tall);
      c=lamp*(fract(cell.y)<.1?vec3(.34):stock*(.30+.5*thing)*mix(.14,.7+.5*fract(cell.y)/tall,item))*.55;
    }
    return c;
  }
  float stands=smoothstep(.09,.05,abs(at.x+dir.x*(deep*.4/into)-size.x*(.25+.5*other)))*step(at.y+dir.y*(deep*.4/into),high*.52)*step(.62,own);
  c*=1.-.82*stands;
  if(high<2.&&other>.50){
    // Blinds or a drawn curtain, lit from behind.
    float down=step(size.y*(other>.78?.2:.55),at.y);
    float slat=other>.78?.62+.38*sin(at.x*58.+3.*sin(at.x*9.)):.35+.65*smoothstep(.2,.5,abs(fract(at.y*17.)-.5));
    c=mix(c,lamp*mix(vec3(.50,.40,.30),vec3(.36,.38,.36),own)*slat*.52,down*.94);
  }
  return c;
}
vec3 beads(vec3 p,vec2 uv,vec3 n){
  // Rain standing on a pane or a hood: two sizes of drop, each a tiny lens.
  vec2 q=uv*17.;
  vec2 cell=floor(q);
  float r=.16+.26*pick(cell+13.);
  vec2 to=fract(q)-.3-.4*vec2(pick(cell),pick(cell+29.));
  float inside=step(length(to),r)*step(.42,pick(cell+51.));
  return vec3(to/r*inside,inside);
}
vec4 pane(vec3 p,vec3 v,vec3 n){
  vec3 lamp=albedo*albedo*power*(p.y<3.2?.78:1.7);
  vec2 uv=abs(n.x)>.5?p.zy:p.xy;
  vec3 drop=mirror?vec3(0.):beads(p,uv,n);
  vec3 bent=normalize(v+vec3(drop.x,drop.y*1.2,drop.x)*.5);
  vec3 c=room(p,bent,n,lamp);
  float nv=max(dot(n,v),.03);
  vec3 r=reflect(-v,normalize(n+vec3(drop.xy,0.)*.4));
  vec3 near=field(p+r*1.2).rgb;
  if(!mirror)c+=(cloud(r)*.9+near*.55)*(.05+.95*fifth(1.-nv));
  // City dust rinsed into runs by the rain.
  float dirt=smoothstep(.45,.95,texture(grain,vec2(uv.x*.11,uv.y*.006)).r);
  c=c*(1.-.2*dirt)+.05*dirt*(dome+.3*near);
  // The sash: a mullion up the middle and a transom, each catching a little light on its edge.
  if(p.y>3.2){
    vec2 at=vec2(fract((abs(n.x)>.5?p.z+9.6:p.x+11.)/1.5)*1.5-.75,fract(p.y/1.6)*1.6-1.17);
    vec2 w=fwidth(at),d=vec2(min(abs(at.x),.61-abs(at.x)),min(abs(at.y),min(.27-at.y,at.y+.63)));
    vec2 bar=1.-smoothstep(vec2(.020),vec2(.020)+w,d);
    float edge=step(.010,d.x)*step(.010,d.y);
    c=mix(c,vec3(.020,.023,.025)*(near*1.6+dome*3.)*(3.+7.*edge)+.002,max(bar.x,bar.y));
  }
  return vec4(film(mirror?c:air(c,p,near)),1.);
}
`;

const glows = `
// Distance into a koi seen from above, nose toward +x, and how far along its back.
vec2 fish(vec2 p,float t,float size){
  p/=size;
  float back=smoothstep(.55,-1.1,p.x);
  p.y+=.15*back*sin(p.x*3.1+t*2.6);
  float along=clamp((p.x+.72)/1.5,0.,1.);
  float girth=.225*pow(along,.62)*pow(1.-along,.40)*1.9;
  float body=abs(p.x-.03)<.75?girth-abs(p.y):-1.;
  // A forked tail, then a pair of fins that scull as it swims.
  float spread=-(p.x+.60);
  float tail=min(spread,min(.52-spread,.05+.62*spread-abs(p.y)));
  tail=min(tail,abs(p.y)*1.7-spread+.30);
  float scull=.5+.25*sin(t*2.6);
  vec2 q=vec2(p.x-.26,abs(p.y)-.16);
  q=mat2(cos(scull),sin(scull),-sin(scull),cos(scull))*q;
  float fin=min(.07+.3*q.y-abs(q.x+.35*q.y),.30-q.y);
  fin=min(fin,q.y+.05);
  return vec2(max(body,max(tail,fin)*.8)*size,step(body,0.));
}
// Two koi circling over lit water, drawn on lamps a few centimetres apart.
vec3 koi(vec2 p,float t){
  vec3 c=mix(vec3(.002,.030,.050),vec3(.006,.15,.17),.5+.5*sin(p.y*.9+.7*sin(p.x*.8+t*.3)));
  float caustic=sin(p.x*3.+t*.7+2.*sin(p.y*2.2-t*.5))*sin(p.y*3.4-t*.6+1.7*sin(p.x*1.7+t*.4));
  c+=vec3(.01,.15,.15)*pow(max(0.,1.-abs(caustic)),6.);
  for(int i=0;i<2;i++){
    float j=float(i),a=t*.17+j*3.14159+.6;
    vec2 at=vec2(1.04*cos(a),1.02*sin(a));
    vec2 dir=vec2(-sin(a),cos(a));
    vec2 q=p-at;
    q=vec2(dot(q,dir),dot(q,vec2(-dir.y,dir.x)));
    // Curl the swimmer along its circle.
    q.y+=.22*q.x*q.x;
    float size=1.42-.16*j,beat=t+j*2.;
    c*=1.-.62*smoothstep(-.18,.05,fish(q+vec2(.10,.20),beat,size).x);
    vec2 d=fish(q,beat,size);
    float here=smoothstep(-.014,.014,d.x);
    vec2 on=q/size;
    float patchy=smoothstep(.47,.53,texture(grain,(on*vec2(1.,1.3)+vec2(5.*j+2.,1.3))*.0165).r);
    vec3 pearl=vec3(.92,.78,.62),flame=vec3(1.,.105,.008);
    vec3 hue=mix(pearl,flame,j<.5?patchy:.35+.65*patchy);
    vec2 s=on*vec2(21.,19.);
    s.x+=.5*mod(floor(s.y),2.);
    float scales=smoothstep(.12,.52,length(fract(s)-vec2(.15,.5)));
    hue*=mix(.58+.42*scales,1.,step(.50,on.x));
    hue*=.35+1.05*smoothstep(0.,.17*size,d.x);
    // Fins are thin enough for the water to show.
    vec3 web=mix(hue,pearl,.4)*(.45+.35*sin(atan(on.y,on.x+.5)*46.));
    hue=mix(hue,mix(c,web,.62),d.y);
    float eye=length(vec2(on.x-.60,abs(on.y)-.085));
    hue*=smoothstep(.020,.034,eye);
    c=mix(c,hue,here);
  }
  return c;
}
vec4 glowing(vec3 p,vec3 v,vec3 n,int m){
  vec3 c=albedo*albedo,near=field(p+n*.4).rgb;
  float on=power,nv=clamp(dot(n,v),0.,1.);
  if(m==${k.neon}){
    // Gas burns white in the middle of the bore and shows its own color at the wall.
    float lumen=dot(c,vec3(.3,.6,.1));
    vec3 hot=c*(1.5+1.3*nv)+(.05+.16*lumen)*pow(nv,7.)*3.;
    c=mix(c*.05+near*.05+.008,hot,on);
  }else if(m==${k.lamp}){
    c=mix(c*.06,c*2.6,on);
  }else if(m==${k.paper}){
    float ribs=.78+.22*cos(p.y*88.);
    c=c*mix(.05,(.45+1.1*nv*nv)*ribs,on)+c*near*.3;
  }else{
    vec2 q=vec2(p.x+7.25,p.y-9.05);
    vec2 cell=q*21.;
    vec3 lit=koi((floor(cell)+.5)/21.,seconds);
    float w=fwidth(cell.x);
    float lens=mix(1.35*smoothstep(.56,.2,length(fract(cell)-.5)),.72,smoothstep(.25,.6,w));
    c=mix(vec3(.006),lit*lens*1.25,on);
  }
  return vec4(film(mirror?c:air(c,p,near)),1.);
}
`;

const surface = `
vec4 surface(vec3 n,int m){
  power=supply();
  vec3 p=worldPos,v=directionToEye(p);
  if(m==${k.rain}){
    float across=1.-pow(abs(albedo.g*2.-1.),2.);
    vec3 c=field(p).rgb*.9+dome*3.4+vec3(.035,.05,.06);
    return vec4(film(c),albedo.r*across*.62);
  }
  if(m==${k.steam}){
    vec2 q=albedo.gb*2.-1.;
    float r=dot(q,q);
    vec2 flow=vec2(p.x-p.z*.8,p.y)+.06*q;
    float curl=texture(grain,flow*.034-vec2(0.,seconds*.011)).r*.55+texture(grain,flow*.079-vec2(seconds*.004,seconds*.027)).r*.45;
    vec4 lit=field(p);
    vec3 c=lit.rgb*.62+dome*(1.2+1.6*lit.a);
    return vec4(film(c),albedo.r*pow(max(0.,1.-r),1.6)*smoothstep(.16,.84,curl)*.46);
  }
  if(m==${k.street})return street(p,v);
  if(m==${k.pane})return pane(p,v,n);
  if(m==${k.neon}||m==${k.lamp}||m==${k.paper}||m==${k.screen})return glowing(p,v,n,m);

  vec3 base=albedo*albedo;
  bool flatTop=abs(n.y)>.7,up=n.y>.7;
  vec2 uv=flatTop?p.xz:abs(n.x)>.7?p.zy:p.xy;
  if(mirror){
    vec4 around=field(p+n*.5);
    vec3 c=base*(around.rgb+dome*(.3+.7*around.a));
    return vec4(film(c),1.);
  }
  if(m==${k.skyline}){
    // Blocks past the edge of the model share the same rooms, seen through a painted-on frame.
    vec2 along=vec2(abs(n.x)>.5?p.z+8.1:p.x+11.,p.y)/vec2(1.5,1.6);
    vec2 inside=abs(fract(along)-vec2(.5,.56));
    vec2 w=fwidth(along);
    float hole=(1.-smoothstep(.37,.37+w.x,inside.x))*(1.-smoothstep(.29,.29+w.y,inside.y))*float(!flatTop);
    float frame=max(1.-smoothstep(.012,.012+w.x,inside.x),1.-smoothstep(.02,.02+w.y,abs(inside.y-.27)));
    float own=pick(along+floor(albedo.r*400.));
    vec3 lamp=mix(vec3(1.,.50,.18),vec3(.50,.78,.84),step(.6,pick(along+33.)))*step(.58,own)*power;
    vec4 wall=texture(finishes,vec3(uv/3.,0.));
    vec3 near=field(p+n*.5).rgb;
    float run=texture(grain,vec2(uv.x*.083,uv.y*.0042+.3)).r;
    float ledge=1.-.5*smoothstep(.30,.34,inside.y)*smoothstep(.5,.0,fract(along.y));
    vec3 c=base*(.3+1.3*wall.a)*(1.-.5*smoothstep(.4,.8,run))*ledge*(dome*1.5+near*.5);
    if(hole>0.&&riding&&p.y<14.){
      vec3 glass=room(p,v,n,lamp*1.1)+cloud(reflect(-v,n))*(.05+.95*fifth(1.-max(dot(n,v),.03)));
      c=mix(c,mix(glass,vec3(.008,.011,.013),frame),hole);
    }else c=mix(c,lamp*.3+.006,hole*(1.-frame));
    return vec4(film(air(c,p,near)),1.);
  }
  float rough=.72,metal=0.,porous=1.,bump=0.;
  vec4 map=vec4(.5,.5,.7,.5);
  if(!rigid){
    if(m==${k.concrete}){map=texture(finishes,vec3(uv/3.,${f(LAYERS.concrete)}));bump=1.15;}
    else if(m==${k.brick}){map=texture(finishes,vec3(uv/1.6,${f(LAYERS.brick)}));bump=1.3;}
    else if(m==${k.steel}){map=texture(finishes,vec3(uv/1.6,${f(LAYERS.steel)}));bump=1.2;}
    else if(m==${k.plating}){map=texture(finishes,vec3(uv/2.4,${f(LAYERS.plating)}));bump=.9;}
    else if(m==${k.paving}){map=texture(finishes,vec3(uv/2.4,${f(LAYERS.paving)}));bump=1.1;}
  }
  rough=map.b;
  if(m==${k.steel}){
    float sound=smoothstep(.46,.56,map.a);
    vec3 rust=mix(vec3(.070,.022,.008),vec3(.25,.085,.024),clamp(map.a*2.1,0.,1.));
    base=mix(rust,base*(.55+.6*map.a),sound);
    porous=1.-sound;
  }else if(m==${k.plating}){base*=.35+1.25*map.a;metal=.72;porous=0.;}
  else if(m==${k.paint}){rough=.24;porous=0.;}
  else if(m==${k.glass}){rough=.09;porous=0.;}
  else if(m==${k.rubber}){rough=.52;porous=.2;}
  else if(m==${k.cloth}){
    vec2 weave=uv*vec2(210.,190.);
    base*=.8+.4*grit(weave*.35)+.12*sin(weave.x)*sin(weave.y)*max(0.,1.-fwidth(weave.x));
    rough=.88;
  }else if(m==${k.vinyl}){rough=.12;porous=0.;}
  else base*=.18+1.64*map.a*map.a+.55*map.a;
  // Soot collects under ledges and runs down the walls, and road spray climbs the first metre.
  if(!rigid&&!flatTop){
    float run=texture(grain,vec2(uv.x*.071,uv.y*.0046+.3)).r;
    float soot=smoothstep(.40,.86,run);
    base*=mix(vec3(1.),vec3(.34,.33,.31),soot*(metal>.5?.5:.82));
    rough=mix(rough,.9,soot*.3);
    base*=mix(vec3(.42,.40,.36),vec3(1.),smoothstep(-.1,1.1+run,p.y));
  }
  if(bump>0.){
    vec2 s=(map.rg-.5)*bump;
    n=normalize(n+(flatTop?vec3(s.x,0.,s.y):abs(n.x)>.7?vec3(0.,s.y,s.x):vec3(s,0.)));
  }
  vec4 around=field(p+n*.52);
  // Water darkens what soaks it up and smooths what does not. Only what the sky reaches gets wet.
  float soaked=smoothstep(.10,.52,around.a)*(up?1.:flatTop?0.:.62);
  if(rigid)soaked=.5;
  if(m!=${k.cloth}&&m!=${k.vinyl}){
    float pores=clamp((rough-.5)/.4,0.,1.)*porous;
    base*=mix(1.,mix(1.,.34,pores),soaked);
    rough=mix(rough,rough*mix(.42,.62,pores),soaked);
    if(up&&bump>0.){
      float pool=smoothstep(.52,.70,texture(grain,p.xz*.0139+.6).r-.2*(map.a-.5))*soaked;
      rough=mix(rough,.07,pool);
      base*=1.-.35*pool;
      n=normalize(mix(n,vec3(0.,1.,0.),pool));
    }
  }
  rough=max(rough,.06);
  vec3 f0=mix(vec3(.04),base,metal);
  float nv=clamp(dot(n,v),.02,1.);
  vec3 near=around.rgb;
  vec3 ambient=dome*(.22+.78*around.a)*(.72+.28*n.y);
  vec3 c=base*(1.-metal)*(near+ambient);
  // Broad cloud glow off the skyline, strong enough to draw an edge.
  vec3 l=normalize(vec3(.8,1.,.25));
  float nl=dot(n,l);
  if(nl>0.){
    float lit=rigid?1.:skylight();
    c+=lit*vec3(.27,.365,.425)*(base*(1.-metal)*nl*.8+glint(n,v,l,max(rough,.22),f0)*.55);
  }
  vec3 r=reflect(-v,n);
  vec3 seen=field(p+r*(1.15+.9*(1.-rough))).rgb*(1.35-.5*rough)+mix(ambient*1.4,cloud(r),(1.-rough)*around.a);
  c+=seen*sheen(f0,rough,nv)*(soaked*.5+1.);
  if(m==${k.vinyl}){
    float rim=fifth(1.-nv);
    return vec4(film(c+seen*.3+near*.12),.16+.6*rim);
  }
  return vec4(film(air(c,p,near)),1.);
}
`;

export const rainlight: ArtDirection = {
  sun: [0.8, 0.25],
  reflection: true,
  prepass: true,
  blendAnimation: true,
  finishes: weathering,
  fragment: shading + wet + rooms + glows + surface,
  post: `
vec3 finish(vec2 uv,vec3 c){
  float lod=log2(float(textureSize(picture,0).y));
  vec3 tight=max(vec3(0.),textureLod(picture,uv,lod-7.5).rgb-.42);
  vec3 wide=max(vec3(0.),textureLod(picture,uv,lod-5.3).rgb-.22);
  c=1.-(1.-c)*(1.-min(vec3(1.),.66*tight+.48*wide));
  vec2 q=uv-.5;
  c*=1.-.42*dot(q,q)*(riding?1.3:.8);
  float dust=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  return c+.022*dust;
}`,
};
