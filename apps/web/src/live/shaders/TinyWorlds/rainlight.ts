import { avenue, crossings } from "./avenue";
import { GLOW, materials } from "./materials";
import type { Shading } from "./scene";
import { LAYERS } from "./weathering";

const f = (v: number) => v.toFixed(3);

/** What both of Nightshift's shaders need before they can look up the light at a point. */
export const supply = `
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
  return riding?texture(sun,q):.5*(texture(sun,q+b)+texture(sun,q-b));
}
uniform mat4 model;
// Where a point is on the thing it belongs to, so its weave, flake and raindrops travel with it.
vec3 home(vec3 p){return rigid?(p-model[3].xyz)*mat3(model):p;}
vec3 homeward(vec3 n){return rigid?n*mat3(model):n;}
// What the street lamps lay on the ground. They stand at regular steps, so each place need only look at its nearest.
vec3 lamplight(vec2 q){
  float x=mod(q.x+150.5,9.)-4.5,sum=0.;
  vec2 z=q.y-vec2(3.1,5.7);
  float out_=smoothstep(8.,20.,abs(q.x));
  if(out_>0.){vec2 row=16./(16.+1.6*(x*x+z*z));sum+=dot(row,row)*out_;}
  float w=mod(q.x+33.,9.)-4.5,far=q.y-15.4;
  float quay=16./(16.+1.3*(w*w+far*far));
  if(q.x>-33.)sum+=1.2*quay*quay;
  vec4 dx=q.x-vec4(-3.1,8.9,-8.3,5.9),dz=q.y-vec4(3.13,3.13,5.67,5.67),each=16./(16.+1.6*(dx*dx+dz*dz));
  sum+=dot(each*each,vec4(1.));
  // The screens up the towers on the quay color the ground round each, a different hue on every side.
  vec3 cast_=vec3(0.);
  for(int i=0;i<4;i++){
    vec2 to=q-vec2(i==0?24.:i==1?62.:i==2?104.:-24.,12.2);
    float far2=dot(to,to),weak=1./(1.+.011*far2),own=float(i)*1.7;
    if(far2>2500.)continue;
    // The sine of twice the angle round the tower, without having to find the angle.
    float turn_=(2.*to.x*to.y*cos(own)+(to.y*to.y-to.x*to.x)*sin(own))/max(far2,.01);
    cast_+=mix(vec3(1.,.16,.42),vec3(.10,.72,.86),.5+.5*turn_)*weak*weak;
  }
  return vec3(1.,.56,.24)*sum*1.5+cast_*1.5;
}
float power;
// Each lamp in the alley, close up, where the baked light is too coarse to show the pool it throws on its own wall.
vec3 backdoors(vec3 p,vec3 n){
  vec3 sum=vec3(0.);
  for(int i=0;i<7;i++){
    bool tube=i>3;
    vec4 at=i==0?vec4(-.06,1.68,-1.9,0.):i==1?vec4(2.26,1.68,-4.3,0.):i==2?vec4(-.06,1.68,-6.4,1.):i==3?vec4(2.26,1.68,-8.6,0.):i==4?vec4(-.10,2.38,-3.2,0.):i==5?vec4(2.30,2.38,-6.2,2.):vec4(-.10,2.38,-8.6,0.);
    vec3 to=at.xyz-p;
    if(tube)to.z=sign(to.z)*max(0.,abs(to.z)-.6);
    float d=dot(to,to);
    vec3 hue=at.w<.5?vec3(1.,.58,.24):at.w<1.5?vec3(.42,.95,.72):vec3(.50,.84,1.);
    // Both throw their light down.
    sum+=hue*max(0.,dot(n,to)/sqrt(d+.001)+.18)*smoothstep(-.35,.5,to.y)*(tube?.30:.20)/(d+.09);
  }
  return sum;
}
// A failing supply stutters before it drops out.
float supply(){
  if(action<=0.)return 1.;
  if(action>=.82)return 0.;
  float beat=pick(vec2(floor(action*23.),71.));
  return mix(1.,step(.46,beat)*(.3+.7*beat),smoothstep(0.,.08,action));
}
`;

/** The bake stores the square root of light over `GLOW`. */
export const stored = `*${f(GLOW)}*power`;

/** The film curve and its inverse, and the sky. */
export const filming = `
// Narkowicz's fit to the ACES film curve, written for display with a square root.
vec3 film(vec3 c){
  c*=1.9;
  return sqrt(clamp(c*(2.51*c+.03)/(c*(2.43*c+.59)+.14),0.,1.));
}
// A ripple can look past the edge of the mirrored picture. Folded back, it meets the street again instead of a smear.
vec2 folded(vec2 at){return vec2(at.x,1.-abs(1.-mod(at.y,2.)));}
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
`;

/** The same, and the air between a point and the eye. */
export const weather = `${filming}
// A broken sheet of cloud at one height, met on the way from a point to the eye.
float sheet(vec3 p,vec3 v,float high,float thick){
  float under=smoothstep(0.,thick,high-p.y);
  if(under<=0.||v.y<.02)return 0.;
  vec2 q=p.xz+v.xz*(high-p.y)/v.y;
  float body=texture(grain,q*.00062+vec2(seconds*.00011,high)).r*.62+texture(grain,q*.0021-vec2(seconds*.0002,0.)).r*.38;
  vec2 rim=(1.-smoothstep(vec2(${f(118)}),vec2(${f(150)}),abs(q)));
  return under*smoothstep(.47,.74,body)*rim.x*rim.y;
}
vec3 air(vec3 c,vec3 p,vec3 glow){
  // Haze thins out by a third every twenty metres up, so streets glow and summits stay sharp.
  if(riding){
    vec3 to=p-eye;
    float far=length(to),rise=to.y/32.;
    float low=exp(-eye.y/32.),sum=abs(rise)<.01?low:low*(1.-exp(-rise))/rise;
    float near=1.-exp(-far*.030*step(abs(p.x),11.6)*step(abs(p.z),10.6)*.4);
    return mix(c,mist*1.55+(vec3(.006,.008,.009)+vec3(.020,.010,.003)*exp(-max(p.y,0.)/9.)*smoothstep(12.,70.,far))*power+.34*glow,max(near,1.-exp(-far*(.0100*sum+.0024))));
  }
  float thick=(.95*exp(-max(p.y,0.)/24.)*.36/max(view.w,.2)+max(0.,90.-shade.z)*.0014)*smoothstep(-6.,1.,p.y);
  vec3 v=directionToEye(p);
  float mean=dot(glow,vec3(.3,.5,.2));
  vec3 lit=mist*1.5+vec3(.004,.007,.009)+.24*max(vec3(0.),mix(vec3(mean),glow,1.8));
  // Streets hold the light of their own lamps and shopfronts.
  float land=max((1.-smoothstep(10.,24.,p.z)),(1.-smoothstep(-44.,-30.,p.x)));
  lit+=power*land*vec3(.105,.041,.011)*exp(-max(p.y,0.)*.075)*(.25+.75*smoothstep(.03,.34,mean));
  c=mix(c,lit,1.-exp(-thick));
  float veil=.62*sheet(p,v,66.,46.);
  c=mix(c,mist*2.6+vec3(.020,.020,.022)*power+.10*glow,veil);
  return mix(c,mist*3.1+vec3(.012,.016,.020)*power,.5*sheet(p,v,158.,60.));
}
`;

const chamber = `
// Trace the eye's line into a box-shaped room behind the pane, so each window has a real interior.
vec3 room(vec3 p,vec3 v,vec3 n,vec3 lamp){
  bool side=abs(n.x)>.5;
  bool shop=p.y<3.2&&!riding||p.y<3.2&&abs(p.x)<12.;
  float high=p.y<3.2?3.2:1.6;
  vec2 along=vec2(side?p.z+8.1:p.x+(shop?8.:11.),p.y);
  vec2 size=vec2(shop?4.5:1.5,high),id=floor(along/size);
  float own=pick(id+(side?61.:0.)+(p.x>1.?23.:0.)),other=pick(id.yx+37.+(side?19.:0.));
  float tenant=pick(id+91.);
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
  if(high<2.){
    // Some tenants leave a television on, some string lamps across the ceiling, and a few grow things under violet.
    if(tenant>.90)c*=mix(vec3(.30,.55,1.3),vec3(.7,.8,1.1),pick(vec2(floor(seconds*5.),id.x)))*(.55+.7*pick(vec2(floor(seconds*8.),id.y+3.)));
    else if(tenant>.82)c*=vec3(1.1,.28,1.35);
    else if(tenant>.70){
      float s=deep*.3/into;
      vec2 a=at+dir*s;
      float bulb=length(vec2((fract(a.x*5.)-.5)*.2,a.y-1.22-.07*sin(a.x*4.2)));
      c+=mix(vec3(1.,.5,.15),vec3(.2,.8,1.),step(.5,pick(vec2(floor(a.x*5.),4.))))*(1.-smoothstep(.012,.035,bulb))*1.4*power;
    }
  }
  float stands=(1.-smoothstep(.05,.09,abs(at.x+dir.x*(deep*.4/into)-size.x*(.25+.5*other))))*step(at.y+dir.y*(deep*.4/into),high*.52)*step(.62,own);
  c*=1.-.82*stands;
  if(high<2.&&other>.50){
    // Blinds or a drawn curtain, lit from behind.
    float down=step(size.y*(other>.78?.2:.55),at.y);
    float slat=other>.78?.62+.38*sin(at.x*58.+3.*sin(at.x*9.)):.35+.65*smoothstep(.2,.5,abs(fract(at.y*17.)-.5));
    c=mix(c,lamp*mix(vec3(.50,.40,.30),vec3(.36,.38,.36),own)*slat*.52,down*.94);
  }
  return c;
}
`;

export const carp = `
// Distance into a koi seen from above, nose toward +x, and how far along its back.
vec2 fish(vec2 p,float t,float size){
  p/=size;
  float back=(1.-smoothstep(-1.1,.55,p.x));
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
`;

export const lightAt = (name: string) => `
uniform sampler3D streetLight;
uniform vec3 streetOrigin;
uniform vec3 streetSpan;
// Light in the air at a point: a coarse grid over the city, and a fine one over the block that can be walked.
vec4 ${name}(vec3 p){
  vec3 q=(p-streetOrigin)/streetSpan;
  vec3 edge=min(q,1.-q);
  float inside=smoothstep(0.,.06,min(min(edge.x,edge.z),edge.y+.06));
  vec4 near=vec4(0.),far=vec4(0.);
  if(inside>0.)near=texture(streetLight,q);
  if(inside<1.)far=texture(bakedLight,(p-bakedOrigin)/bakedSpan);
  vec4 light=mix(vec4(far.rgb*far.rgb${stored},far.a),vec4(near.rgb*near.rgb${stored},near.a),inside);
  // A tube's own color is never quite pure, so what it lights keeps some of its own.
  return vec4(mix(vec3(dot(light.rgb,vec3(.3,.5,.2))),light.rgb,.84),light.a);
}
`;
const field = lightAt("field");

export const polish = `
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
`;

/** What lies mirrored in a wet surface, drawn out toward the eye the rougher it is. */
export const gloss = `
vec3 mirrorOf(vec2 bend,float rough,float unit,int taps){
  // Where nothing stands, the cloud lies mirrored, lit from under by the city.
  vec3 above=mist*1.2+vec3(.010,.011,.015)*power;
  vec2 uv=gl_FragCoord.xy/resolution;
  // Copies as soft as the gap between the taps, so the streaks run smooth instead of breaking into grain.
  float gap=rough*7.35/float(taps)*unit,lod=log2(max(1.,gap*.42*float(textureSize(reflected,0).y)));
  // A small light loses most of its strength in a soft copy, which a real surface would give back.
  float gain=1.+.55*min(lod,4.);
  vec3 image=vec3(0.);
  float sum=0.;
  for(int i=0;i<taps;i++){
    float at=float(i)*7./float(taps);
    vec4 tap=textureLod(reflected,folded(uv+bend*(1.+.2*at)+vec2(0.,-(float(i)-.28*float(taps))*gap)),lod);
    float w=1.1-.13*at;
    image+=w*mix(above,unfilm(tap.rgb)*gain,tap.a);
    sum+=w;
  }
  return image/sum;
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
  float gutter=max(1.-abs(q.y-${f(avenue.near + 0.22)})*2.6,1.-abs(q.y-${f(avenue.far - 0.22)})*2.6)*step(1.6,q.y);
  float rut=abs(abs(q.y-${f(avenue.middle)})-.75)-.4,ruts=.16*exp(-22.*rut*rut);
  float alley=(1.-smoothstep(1.6,2.4,q.y))*.52*(1.-abs(q.x-1.)*.55);
  float level=low+.34*max(gutter,0.)+ruts+max(alley,0.)-.30*(tone-.3);
  return .30*smoothstep(.36,.60,level)+.70*smoothstep(.595,.655,level);
}
float stripes(vec2 q,float tone,float w){
  float worn=smoothstep(.14,.36,tone+.07);
  float dash=step(fract(q.x/2.4),.5)*(1.-smoothstep(.045,.045+w,abs(q.y-${f(avenue.middle)})));
  float across=q.y-${f((avenue.near + avenue.far) / 2)},cross=step(abs(q.x-3.6),1.05)*step(abs(across),1.95)*(1.-smoothstep(.13,.13+w,abs(fract(across/.62)-.5)*.62));
  dash*=step(1.7,abs(q.x-3.6));
  // Traffic keeps left, so each way waits on its own side of the crossing.
  bool left=q.y<${f(avenue.middle)};
  float stop=(1.-smoothstep(.08,.08+w,abs(q.x-(left?1.95:5.25))))*step(${f(avenue.bay + 0.1)},q.y)*step(q.y,${f(avenue.far - 0.2)})*step(.1,abs(q.y-${f(avenue.middle)}));
  float bays=1.-smoothstep(.03,.03+w,min(abs(q.y-${f(avenue.bay)}),q.y<${f(avenue.bay)}?abs(fract((q.x-8.05)/3.+.5)-.5)*3.:1.));
  bays*=step(3.04,abs(q.x-2.05));
  // Nothing is painted where another street crosses.
  float open=${crossings.x.map(at => `step(${f(crossings.half)},abs(q.x-(${f(at)})))`).join("*")};
  return max(max(dash,cross),max(stop,bays))*worn*open;
}
vec4 street(vec3 p,vec3 v){
  vec2 q=p.xz;
  // From above a painted line is thinner than a pixel, so its edge widens to keep it in sight.
  float soft=clamp(length(fwidth(q))*.7,.02,.10);
  // The layer that ripples lies over this one and hides it.
  bool road=abs(p.x)<60.&&p.z>${f(avenue.near)}&&p.z<${f(avenue.far)},alley=p.x>-.5&&p.x<2.5&&p.z>-10.5&&p.z<${f(avenue.near)};
  if(p.y<.003&&(road||alley)&&(!riding||length(eye-p)<30.))return vec4(film(vec3(.008)),1.);
  vec4 m=texture(finishes,vec3(q/1.6,${f(LAYERS.asphalt)}));
  // Water finds its own level: the stones at its edge show only faintly through it.
  float water=flood(q,mix(m.a,texture(finishes,vec3(q/1.6,${f(LAYERS.asphalt)}),3.).a,.75));
  float away=riding?length(eye-p):0.;
  // Rings are finer than a pixel past a few metres, and only standing water shows them.
  vec2 ripple=water>.02&&away<9.?rings(q,away)*(1.-smoothstep(5.,9.,away)*.8):vec2(0.);
  float gust=grit(q*vec2(7.,11.)+seconds*vec2(2.1,.9))-.5;
  vec2 breeze=vec2(gust,-gust);
  vec2 slope=mix((m.rg-.5)*.16,ripple*.22+breeze*.016,water);
  vec3 n=normalize(vec3(slope.x,1.,slope.y));
  float paint=p.z>${f(avenue.near)}&&p.z<${f(avenue.far)}?stripes(q,m.a,soft):0.;
  vec3 base=mix(vec3(.056,.058,.061)*(.35+2.2*m.a)*(.72+.5*water),vec3(.44,.43,.39)*(.45+m.a),paint);
  base*=mix(.52,.30,water);
  vec4 near=field(p+vec3(0.,.42,0.));
  near.rgb+=lamplight(q)*power*.11;
  if(alley)near.rgb+=backdoors(p,vec3(0.,1.,0.))*power*1.6;
  float lit=skylight();
  vec3 c=base*(near.rgb+dome*(.3+.7*near.a)+vec3(.12,.155,.18)*lit);
  float unit=riding?.76/max(.5,away*away)+.3/max(1.,away):view.w/max(.0001,length(dFdy(q))*resolution.y);
  // Crews have cut the road open and filled it again: each patch its own size and shade, with a bead of tar round it.
  vec2 lot=q/vec2(4.6,2.3)+vec2(.3,.55),id_=floor(lot);
  float dug=step(.52,pick(id_+5.));
  vec2 half_=vec2(1.1+1.0*pick(id_+9.),.35+.6*pick(id_+13.)),to_=abs((fract(lot)-.5)*vec2(4.6,2.3)+.12*(texture(grain,q*.021).r-.5))-half_;
  float rim_=max(to_.x,to_.y),fine_=fwidth(rim_)+.004;
  base*=(1.-paint)*dug>0.?mix(1.,.62+.3*pick(id_+21.),1.-smoothstep(0.,fine_,rim_))*(1.-.55*(1.-smoothstep(.016,.016+fine_,abs(rim_)))):1.;
  // Tires polish two dark tracks down each lane.
  if(road)base*=1.-.34*exp(-7.*pow(abs(abs(abs(q.y-${f(avenue.middle)})-.75)-.38),2.)*6.)*(.6+.4*m.a);
  float rough=mix(.34,riding?.07:.11,water);
  vec2 bend=vec2(dot(slope,vec2(view.x,-view.y)),-dot(slope,view.yx))*unit*mix(.55,.9,water);
  if(riding){
    // Straight down there is no sideways, and no bend to draw either.
    vec2 side=vec2(-v.z,v.x)/max(length(v.xz),.001);
    bend=vec2(-dot(slope,side),dot(slope,v.xz))*unit*mix(.5,.9,water);
  }
  vec3 image=mirrorOf(bend,rough,unit,4);
  float nv=clamp(dot(n,v),.02,1.);
  float mirrorLike=.035+.965*fifth(1.-nv);
  c+=image*mix((.20+.7*mirrorLike)*(.55+.9*m.a),.42+.9*mirrorLike,water)*(alley?1.7:1.);
  c+=near.rgb*.03;
  // Chips of quartz in the tar catch the nearest light.
  if(riding&&away<9.)c+=near.rgb*step(.984,pick(q*150.))*(1.-smoothstep(.15,.5,length(fract(q*150.)-.5)))*(1.-water)*(1.-smoothstep(2.,7.,away))*(1.-paint)*.07;
  // The car keeps the rain's light off the road beneath it, and lays its own around it.
  vec2 car=q-vec2(6.55,2.86);
  if(abs(car.x)<3.4&&abs(car.y)<2.2){
    vec2 body=abs(car)-vec2(1.02,.36);
    float off=length(max(body,0.))+min(max(body.x,body.y),0.);
    c*=mix(.10,1.,smoothstep(-.10,.26,off));
    vec2 ahead=vec2(car.x-1.2,car.y),behind=vec2(-1.14-car.x,car.y);
    float white=exp(-max(ahead.x,0.)*1.5-ahead.y*ahead.y*2.6/(1.+max(ahead.x,0.)*1.6))*smoothstep(-.06,.16,ahead.x);
    float red=exp(-max(behind.x,0.)*2.1-behind.y*behind.y*2.8)*smoothstep(-.06,.12,behind.x);
    float sill=exp(-abs(abs(car.y)-.52)*9.)*(1.-smoothstep(.42,.72,abs(car.x+.02)));
    vec3 shine=base*3.2+.05+.16*water;
    c+=power*shine*(vec3(.86,.95,1.)*white*.75+vec3(1.,.045,.02)*red*.85+vec3(.04,.62,.85)*sill*.55);
  }
  // Crowns where drops strike.
  c+=(near.rgb+dome*3.)*.10*smoothstep(.5,1.,abs(ripple.x)+abs(ripple.y));
  return vec4(film(air(c,p,near.rgb)),1.);
}
`;

const windows = `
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
vec4 glowing(vec3 p,vec3 v,vec3 n,int m){
  vec3 c=albedo*albedo,near=field(p+n*.4).rgb;
  float on=power,nv=clamp(dot(n,v),0.,1.);
  if(m==${materials.neon}){
    // Gas burns white in the middle of the bore and shows its own color at the wall.
    float lumen=dot(c,vec3(.3,.6,.1));
    vec3 hot=c*(1.5+1.3*nv)+(c*.55+.16+.30*lumen)*nv*nv*nv*nv*2.1;
    c=mix(c*.05+near*.05+.008,hot,on);
  }else if(m==${materials.lamp}){
    c=mix(c*.06,c*(1.1+1.9*nv*nv),on);
  }else if(m==${materials.paper}){
    float ribs=.78+.22*cos(p.y*88.);
    c=c*mix(.05,(.45+1.1*nv*nv)*ribs,on)+c*near*.3;
  }else{
    vec2 q=vec2(p.x+7.25,p.y-9.05);
    vec2 cell=q*21.;
    vec3 lit=koi((floor(cell)+.5)/21.,seconds);
    float w=fwidth(cell.x);
    float lens=mix(1.35*(1.-smoothstep(.2,.56,length(fract(cell)-.5))),.72,smoothstep(.25,.6,w));
    c=mix(vec3(.006),lit*lens*1.25,on);
  }
  return vec4(film(mirror?c:air(c,p,near)),1.);
}
`;

const bodywork = `
// What a mirror on the street would show. The block is two walls, a road and a sky, so a ray is followed to
// whichever it meets: box projection, with the signs and shopfronts painted where they stand.
vec3 environs(vec3 p,vec3 r,float blur){
  // The street and what stands over it run into each other across a panel, as they do in real paint.
  float above=smoothstep(-.20-blur*.4,.05+blur*.2,r.y);
  vec3 ground=vec3(0.);
  if(above<1.){
    vec3 q=p+r*min(p.y/max(.06,-r.y),5.);
    ground=field(vec3(q.x,.5,q.z)).rgb*.17+dome*.10;
    if(above<=0.)return ground;
  }
  r=normalize(vec3(r.x,max(r.y,.02),r.z));
  vec3 c=cloud(r)*1.5;
  if(r.z<-.02){
    float t=(p.z+.6)/-r.z;
    vec3 q=p+r*t;
    float soft=.02+blur*t;
    float wall=(1.-smoothstep(14.-3.*soft-1.,14.+3.*soft,q.y))*(1.-smoothstep(9.5-3.*soft,11.+3.*soft,abs(q.x)));
    if(wall>0.){
      vec3 open_=c;
      c=mix(vec3(.018,.020,.021),vec3(.030,.012,.009),smoothstep(2.5-soft,2.5+soft,q.x));
      // The open shop, its counter and the tubes along its ceiling.
      vec2 a=abs(q.xy-vec2(6.25,1.5))-vec2(2.35,.92);
      float open=(1.-smoothstep(-soft,soft,max(a.x,a.y)));
      vec2 shelf=vec2(q.x*5.7,(q.y-1.2)/.36);
      float goods=step(.25,fract(shelf.x))*step(fract(shelf.y),.3+.4*pick(shelf))*step(1.2,q.y)*step(q.y,1.95);
      vec3 inside=vec3(1.,.50,.20)*(.22+.20*smoothstep(.6,2.3,q.y)+.6*(1.-smoothstep(0.,.06+soft,abs(q.y-2.25))))*(1.-.75*goods*(1.-smoothstep(.04,.16,soft)));
      c=mix(c,inside*(q.y<.85?.22:1.),open);
      vec2 s=abs(q.xy-vec2(-5.8,1.3))-vec2(2.1,1.1);
      c=mix(c,vec3(.50,.66,.58)*(.55+.45*step(.1,fract(q.x*1.2))),(1.-smoothstep(-soft,soft,max(s.x,s.y))));
      // Neon: the sign over the shop and the frame round it.
      vec2 f=abs(q.xy-vec2(6.25,2.89));
      float frame=abs(max(f.x-2.41,f.y-.33));
      c+=vec3(1.,.36,.05)*.9*exp(-frame*frame/(.0016+soft*soft*.3))*.05/(.03+soft);
      // Whatever is smaller than the blur runs together into its average.
      float merged=smoothstep(.06,.35,soft);
      float glyph=mix(step(fract((q.x-5.1)/.64),.74)*(.5+.5*sin(q.x*21.)*sin(q.y*17.)),.37,merged);
      c+=vec3(1.,.035,.012)*.85*glyph*(1.-smoothstep(1.28-soft,1.28+soft,abs(q.x-6.38)))*(1.-smoothstep(.20,.27+soft,f.y));
      // Flats above, and the big screen.
      float flats=smoothstep(3.2-soft,3.2+soft,q.y);
      if(flats>0.){
        vec2 id=floor(vec2(q.x/1.5,q.y/1.6)),at=abs(fract(vec2(q.x/1.5,q.y/1.6))-vec2(.5,.62));
        float lit=mix(step(.45,pick(id+3.))*(1.-smoothstep(-soft,soft,at.x-.4))*(1.-smoothstep(-soft,soft,at.y-.28)),.25,merged);
        c+=mix(vec3(1.,.55,.22),vec3(.45,.78,.9),mix(step(.72,pick(id+9.)),.28,merged))*lit*.42*flats;
      }
      vec2 k=abs(q.xy-vec2(-7.25,9.05))-2.15;
      c=mix(c,vec3(.04,.42,.46),(1.-smoothstep(-soft,soft,max(k.x,k.y))));
      c=mix(open_,c*mix(.03,1.,power),wall);
    }
  }else{
    // Across the water the city is a band of scattered windows.
    float a=atan(r.x,r.z),h=r.y;
    float band=(1.-smoothstep(.02,.46,h))*smoothstep(-.04,.05,h)*smoothstep(-.02,.22+blur*.3,r.z);
    // Too far off to count its windows: towers of light run together into long soft strips.
    float strip=pow(.5+.5*sin(a*11.+2.3*sin(a*4.7)),5.)+.6*pow(.5+.5*sin(a*23.+1.),9.);
    c+=mix(vec3(1.,.56,.24),vec3(.30,.72,.86),.5+.5*sin(a*5.1+.8))*(strip*.30+.06)*band*power;
  }
  // Cables of light run down the street overhead. In a curved panel they are the long lines that show its shape.
  if(r.y>.03){
    // One warm line over the shops and one cold over the quay: two strokes along each panel and no more.
    float t=6./r.y,z=p.z+r.z*t,x=p.x+r.x*t,row=min(abs(z-1.),abs(z-9.5)),thin=.10+blur*2.2;
    vec3 hue=z<5.?vec3(1.,.46,.24):vec3(.34,.78,1.);
    c+=hue*power*1.5*(1.-smoothstep(thin,thin*2.2,row))*exp(-.05*abs(x-p.x))*(1.-smoothstep(16.,40.,t))/(1.+10.*blur);
  }
  // Lanterns of the street lamps, each a long tile of light.
  for(int i=0;i<2;i++){
    vec3 lamp=vec3(i==0?8.9:5.9,4.12,i==0?3.13:5.67)-p;
    float t=lamp.y/max(.05,r.y);
    vec2 d=abs(p.xz+r.xz*t-p.xz-lamp.xz)-vec2(.09,.25);
    float e=max(d.x,d.y),soft=.03+blur*2.5;
    c+=vec3(1.,.44,.13)*3.2*power*(1.-smoothstep(-soft*.4,soft,e))*step(.05,r.y)/(1.+14.*blur);
  }
  return mix(ground,c,above);
}
// Water standing on a panel in beads, and running down a flank in threads.
vec4 beading(vec3 p,vec3 n,vec3 v){
  float away=riding?length(eye-p):4.;
  float seen=1.-smoothstep(1.6,5.,away);
  if(seen<=0.||!riding||n.y<-.25)return vec4(n,0.);
  vec3 at=home(p),way=homeward(n);
  vec2 uv=abs(way.y)>.55?at.xz:abs(way.x)>.7?at.zy:at.xy;
  vec3 bent=n;
  float wet=0.;
  for(int i=0;i<2;i++){
    float scale=i==0?58.:121.;
    vec2 q=uv*scale,cell=floor(q);
    float own=pick(cell+float(i)*31.);
    vec2 to=fract(q)-.28-.44*vec2(pick(cell+7.),pick(cell+19.));
    float r=.10+.24*own*own,d=length(to);
    float in2=(1.-smoothstep(r*.72,r,d))*step(.5,pick(cell+53.));
    vec2 lean=to/r*in2;
    vec3 t=abs(n.y)>.55?vec3(lean.x,0.,lean.y):abs(n.x)>.7?vec3(0.,lean.y,lean.x):vec3(lean,0.);
    bent+=t*.5*seen;
    wet=max(wet,in2);
  }
  return vec4(normalize(bent),wet*seen);
}
// Car paint in three coats: color, metal flake, and lacquer over both with its own sharper reflection.
vec4 painted(vec3 p,vec3 v,vec3 n){
  vec4 around=field(p+n*.34);
  vec3 near=around.rgb;
  float nv=clamp(dot(n,v),.02,1.);
  vec3 base=albedo*albedo;
  bool pearl=albedo.b>.9&&albedo.r<.7;
  if(pearl){
    // Midnight blue square on, and a breath of teal only where a panel turns away.
    base=mix(vec3(.010,.022,.170),vec3(.008,.120,.220),smoothstep(.45,.95,1.-nv));
  }
  // Silver has next to no color of its own: what it does not reflect stays dark.
  float silver=smoothstep(.42,.54,min(albedo.r,min(albedo.g,albedo.b)));
  if(mirror)return vec4(film(base*(near*.5+dome*(.3+.7*around.a))),1.);
  vec4 drop=beading(p,n,v);
  // Highlights narrower than a pixel are widened instead of left to sparkle as the view moves.
  vec3 dx=dFdx(n),dy=dFdy(n);
  float spread=min(.25,sqrt(.5*(dot(dx,dx)+dot(dy,dy))));
  float away=riding?length(eye-p):8.,fine=1.-smoothstep(.35,1.1,away);
  vec3 own=home(p),speck=vec3(pick(own.xz*1150.+own.y*710.),pick(own.zy*1190.+own.x*690.),pick(own.xy*1130.+own.z*730.))-.5;
  vec3 m=normalize(n+speck*.13*fine);
  vec3 l=normalize(vec3(.8,1.,.25));
  vec3 ambient=dome*(.3+.7*around.a)*(.72+.28*n.y);
  vec3 c=base*(near*.42+ambient*1.1)*(1.-.62*silver);
  float lit=.5+.5*around.a;
  c+=lit*vec3(.27,.365,.425)*(base*max(dot(n,l),0.)*.7+glint(m,v,l,.34+.3*spread,base)*.9);
  // The flake throws back a broad, colored image of the street; the lacquer a sharp, colorless one.
  // Panels darken where they turn under, which is what gives a white car its shape.
  c*=mix(.55,1.,smoothstep(-.75,.35,n.y));
  vec3 broad=reflect(-v,m),sharp=reflect(-v,drop.xyz);
  vec3 wide=environs(p,broad,.42);
  c+=(base*1.5+.008)*wide/(1.+.5*wide)*(.9+.3*fine*speck.x)*mix(1.,.30+1.2*smoothstep(.04,.50,max(wide.r,max(wide.g,wide.b))),silver);
  float coat=.045+.955*fifth(1.-clamp(dot(drop.xyz,v),.02,1.));
  float low=smoothstep(.02,.16,p.y);
  vec3 clear_=environs(p,sharp,.05+.35*spread);
  c=c*(1.-coat)+clear_/(1.+.9*max(clear_.r,max(clear_.g,clear_.b)))*coat*mix(.35,1.,low)*1.35;
  c+=glint(drop.xyz,v,l,.10+.3*spread,vec3(.04))*vec3(.27,.365,.425)*lit;
  c*=1.-.16*drop.a;
  // Road spray dulls the lowest hand's width.
  float spray=(1.-smoothstep(.05,.16,p.y))*(.4+.6*texture(grain,p.xz*.11+p.y*.05).r);
  c=mix(c,vec3(.030,.029,.027)*(near+ambient*2.),spray*.55);
  return vec4(film(air(c,p,near)),1.);
}
// Twill: bundles of fiber crossing over and under, each catching light along its own length.
vec4 woven(vec3 p,vec3 v,vec3 n){
  vec4 around=field(p+n*.34);
  vec3 near=around.rgb,ambient=dome*(.3+.7*around.a);
  vec2 uv=(abs(n.y)>.6?p.xz:abs(n.x)>.6?p.zy:p.xy)*270.;
  vec2 cell=floor(uv);
  float over=step(mod(cell.x+cell.y,4.),1.5),fade=1.-smoothstep(.35,1.1,fwidth(uv.x)+fwidth(uv.y));
  float round=mix(.5,abs(fract(over>.5?uv.y:uv.x)-.5)*2.,fade);
  vec3 base=albedo*albedo*(1.+.9*(over-.5)*fade);
  vec3 c=base*(near*1.1+ambient*1.8);
  if(!mirror){
    vec3 tilt=normalize(n+(over>.5?vec3(.16,0.,0.):vec3(0.,0.,.16))*(round-.5)*fade);
    float nv=clamp(dot(n,v),.02,1.);
    c+=environs(p,reflect(-v,tilt),.05)*(.045+.955*fifth(1.-nv))*(.9+.5*(over-.5)*fade)*mix(.3,1.,smoothstep(.10,.24,p.y));
  }
  return vec4(film(mirror?c:air(c,p,near)),1.);
}
// Smoked glass over the cabin: the darker and more like a mirror, the more it is seen along.
vec4 tinted(vec3 p,vec3 v,vec3 n){
  vec4 drop=beading(p,n,v);
  float nv=clamp(dot(n,v),.02,1.),coat=.06+.94*fifth(1.-nv);
  vec3 near=field(p+n*.34).rgb;
  vec3 seen=environs(p,reflect(-v,drop.xyz),.006)*1.2;
  float body=.26+.34*(1.-nv);
  vec3 c=albedo*albedo*(near*.25+dome)+seen*coat;
  c+=(near*.5+dome)*drop.a*.10;
  float a=clamp(body+coat+drop.a*.10,0.,1.);
  return vec4(film(c/a),a);
}
`;

const plain = `  if(m==${materials.vinyl}&&albedo.r<.4)return vec4(0.,0.,0.,min(.86,albedo.r*2.6));
  vec3 base=albedo*albedo;
  bool flatTop=abs(n.y)>.7,up=n.y>.7;
  vec3 at=home(p),way=homeward(n);
  vec2 uv=abs(way.y)>.7?at.xz:abs(way.x)>.7?at.zy:at.xy;
  float rough=.72,metal=0.,porous=1.,bump=0.;
  vec4 map=vec4(.5,.5,.7,.5);
  if(!rigid){
    if(m==${materials.concrete}){map=texture(finishes,vec3(uv/3.,${f(LAYERS.concrete)}));bump=1.15;}
    else if(m==${materials.brick}){map=texture(finishes,vec3(uv/1.6,${f(LAYERS.brick)}));bump=1.3;}
    else if(m==${materials.steel}){map=texture(finishes,vec3(uv/1.6,${f(LAYERS.steel)}));bump=1.2;}
    else if(m==${materials.plating}){map=texture(finishes,vec3(uv/2.4,${f(LAYERS.plating)}));bump=.9;}
    else if(m==${materials.paving}){map=texture(finishes,vec3(uv/1.3,${f(LAYERS.paving)}));bump=1.1;base*=.62;}
  }
  rough=map.b;
  if(m==${materials.steel}){
    float sound=smoothstep(.46,.56,map.a);
    vec3 rust=mix(vec3(.070,.022,.008),vec3(.25,.085,.024),clamp(map.a*2.1,0.,1.));
    base=mix(rust,base*(.55+.6*map.a),sound);
    porous=1.-sound;
  }else if(m==${materials.plating}){base*=.35+1.25*map.a;metal=.72;porous=0.;}
  else if(m==${materials.paint}){rough=.24;porous=0.;}
  else if(m==${materials.glass}){rough=.09;porous=0.;}
  else if(m==${materials.rubber}){rough=.52;porous=.2;}
  else if(m==${materials.cloth}){
    // Twill: fine diagonal ridges, each with a lit side and a dark one, gone before they are narrower than a pixel.
    float rib_=(uv.x+uv.y*.8)*1700.,clear=1.-smoothstep(.5,1.8,fwidth(rib_));
    base*=1.+.20*sin(rib_)*clear+.10*(texture(grain,uv*6.1).r-.5);
    // Rain soaks into whatever faces up.
    float damp=smoothstep(.15,.75,n.y)*.55;
    base*=1.-.45*damp;
    rough=mix(.88,.42,damp);
    // Creases finer than the mesh: long ones that hang, and short ones where it bunches.
    vec2 q=uv*vec2(.31,.085)+.13,w=uv*vec2(.55,.42)+.57;
    float here=texture(grain,q).r+.5*texture(grain,w).r,e=.02;
    vec2 crease=vec2(texture(grain,q+vec2(e*.31,0.)).r+.5*texture(grain,w+vec2(e*.55,0.)).r,texture(grain,q+vec2(0.,e*.085)).r+.5*texture(grain,w+vec2(0.,e*.42)).r)-here;
    vec3 lean=abs(way.y)>.7?vec3(crease.x,0.,crease.y):abs(way.x)>.7?vec3(0.,crease.y,crease.x):vec3(crease,0.);
    n=normalize(n-lean*(rigid?.17:.34));
  }else if(m==${materials.vinyl}){rough=.12;porous=0.;}
  else base*=.18+1.64*map.a*map.a+.55*map.a;
  // Soot collects under ledges and runs down the walls, and road spray climbs the first metre.
  if(!rigid&&!flatTop){
    float run=texture(grain,vec2(uv.x*.071,uv.y*.0046+.3)).r;
    // Only walls out in the rain carry its streaks: long faint ones, and short dark ones from the ends of each sill.
    float out_=smoothstep(.06,.34,field(p+n*.5).a),below=.54-fract(p.y/1.6)*1.6,bay_=abs(fract((uv.x+.75)/1.5)-.5)*1.5;
    float drip=p.y>3.2&&below>0.?exp(-2.2*below)*smoothstep(.46,.72,texture(grain,vec2(uv.x*.19,.37+floor(p.y/1.6)*.21)).r+.10*(1.-smoothstep(.04,.16,abs(bay_-.52)))):0.;
    float soot=out_*max(.42*smoothstep(.45,.86,run),drip);
    base*=mix(vec3(1.),vec3(.34,.33,.31),soot*(metal>.5?.5:.82));
    if(metal<.5){
      float wide_=texture(grain,uv*.017+.31).r;
      base*=mix(mix(1.,.62,out_),1.18,smoothstep(.25,.75,wide_));
      base=mix(vec3(dot(base,vec3(.3,.59,.11))),base,.80);
    }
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
  if(m!=${materials.cloth}&&m!=${materials.vinyl}){
    float pores=clamp((rough-.5)/.4,0.,1.)*porous;
    base*=mix(1.,mix(1.,.34,pores),soaked);
    rough=mix(rough,rough*mix(.42,.62,pores),soaked);
    if(up&&bump>0.){
      float pool=smoothstep(.52,.70,texture(grain,p.xz*.0139+.6).r-.2*(map.a-.5))*soaked;
      if(m==${materials.paving}){
        float level=texture(grain,p.xz*.0139+.6).r*.7+texture(grain,p.xz*.047+.2).r*.3-.34*(map.a-.4);
        pool=(.45*smoothstep(.22,.44,level)+.55*smoothstep(.47,.53,level))*soaked;
      }
      rough=mix(rough,.07,pool);
      base*=1.-.35*pool;
      n=normalize(mix(n,vec3(0.,1.,0.),pool));
    }
  }
  rough=max(rough,.06);
  vec3 f0=mix(vec3(.04),base,metal);
  float nv=clamp(dot(n,v),.02,1.);
  vec3 near=around.rgb;
  if(up&&p.y<.4)near+=lamplight(p.xz)*power*.42;
  if(abs(p.x-1.)<1.7&&p.z<.3&&p.z>-10.&&p.y<4.)near+=backdoors(p,n)*power;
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
  // Past a shop's width the light a wall returns is as good as the light it stands in.
  vec3 seen=(riding&&shade.z>16.?near:field(p+r*(1.15+.9*(1.-rough))).rgb)*(1.35-.5*rough)+mix(ambient*1.4,cloud(r),(1.-rough)*around.a);
  if(m==${materials.paving}&&up&&riding){
    float away=length(eye-p),unit=.76/max(.5,away*away)+.3/max(1.,away);
    vec2 side=vec2(-v.z,v.x)/max(length(v.xz),.001);
    float film_=1.-smoothstep(.07,.34,rough);
    float steep=smoothstep(.25,.85,v.y);
    vec3 image=mirrorOf(vec2(-dot(n.xz,side),dot(n.xz,v.xz))*unit*.4,mix(.34,.07,film_)+.55*steep,unit,3)*(1.-.68*steep);
    seen=mix(seen,image*3.2,soaked*.8);
    c+=image*(.05+.80*fifth(1.-clamp(v.y,.02,1.)))*mix(.18,.85,film_)*soaked;
  }
  // Worn rubber and the inside of a gap give almost nothing back.
  c+=seen*sheen(f0,rough,nv)*(soaked*.5+1.)*(m==${materials.rubber}?.35:1.);
  // The nap at the edge of a coat catches whatever stands behind it.
  if(m==${materials.cloth}){
    vec3 behind=field(p-v*.9+n*.5).rgb;
    c+=(behind*2.2+dome*1.8)*pow(1.-nv,3.)*(.14+.8*base)*.85;
    // A curtain or a shirt on a line is thin enough for the light behind it to come through, colored.
    if(!rigid&&abs(n.y)<.5)c+=base*sqrt(base)*field(p-n*.7).rgb*1.5;
  }
  if(m==${materials.vinyl}){
    float rim=fifth(1.-nv);
    return vec4(film(c+seen*.3+near*.12),.16+.6*rim);
  }
  return vec4(film(air(c,p,near)),1.);
`;
/** In the mirror pass a wall is only its color and the light that reaches it. */
const plainly = `  vec3 base=albedo*albedo;
  vec4 around=min(field(p+n*.5),.8);
  return vec4(film(base*(around.rgb+dome*(.3+.7*around.a))),1.);
`;
const body = `  if(m==${materials.lacquer})return painted(p,v,n);
  if(m==${materials.carbon})return woven(p,v,n);
`, lit = `  if(m==${materials.pane})return pane(p,v,n);
`, glow = `  if(m==${materials.neon}||m==${materials.lamp}||m==${materials.paper}||m==${materials.screen})return glowing(p,v,n,m);
`;

/** A family's `surface`, from the lines that pick among its materials. */
export const surface = (lines: string) => `
vec4 surface(vec3 n,int m){
  power=supply();
  vec3 p=worldPos,v=directionToEye(p);
${lines}}
`;
const base = supply + field + weather;

/** The block that can be walked: every surface mapped, wet, and lit from the finer bake. */
export const rainlight: Shading = {
  fragment: base + gloss + polish + surface(plain),
  families: [
    { materials: [materials.paving], ground: true, fragment: base + gloss + polish + surface(plain) },
    { materials: [materials.street], fragment: base + gloss + wet + surface("  return street(p,v);\n") },
    { materials: [materials.pane, materials.neon, materials.lamp, materials.paper, materials.screen], fragment: base + chamber + windows + carp + glows + surface(`${lit}  return glowing(p,v,n,m);\n`) },
    // Last, so the car's windows are drawn over whatever stands behind them.
    { materials: [materials.lacquer, materials.carbon, materials.tint], fragment: base + polish + bodywork + surface(`${body}  return tinted(p,v,n);\n`) },
  ],
  mirrored: base + polish + chamber + windows + carp + glows + bodywork + surface(body + lit + glow + plainly),
};
