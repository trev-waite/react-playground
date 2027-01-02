import { avenue, crossings } from "./avenue";
import { materials } from "./materials";
import { berth } from "./metropolis";
import { carp, gloss, lightAt, polish, rainlight, stored, supply, surface, weather } from "./rainlight";
import type { ArtDirection } from "./scene";
import { LAYERS, weathering } from "./weathering";

const f = (v: number) => v.toFixed(3);

/** GLSL for the signed distance from `at` to the closest of these. */
const nearest = (at: string, lines: readonly number[]) =>
  lines.slice(1).reduce((best, line) => `closest(${best},${at}-(${f(line)}))`, `${at}-(${f(lines[0]!)})`);

const field = `
vec4 field(vec3 p){
  vec4 t=texture(bakedLight,(p-bakedOrigin)/bakedSpan);
  return vec4(t.rgb*t.rgb${stored},t.a);
}
`;

const horizon = `
uniform float reach;
// What a far tower ends in: steps, a dome, a slant or a spire.
float crest(float u,float kind){
  float k=abs(u-.5)*2.;
  if(kind<.3)return .05*step(k,.4);
  if(kind<.55)return .075*sqrt(max(0.,1.-k*k))-.02;
  if(kind<.8)return .07*u;
  return .03*step(k,.7)+.10*(1.-smoothstep(0.,.45,k))*(1.-smoothstep(0.,.45,k));
}
vec3 city(vec3 ray){
  float h=ray.y+.012*eye.y/(1.+.01*eye.y)*.2;
  float a=atan(ray.x,ray.z);
  vec3 c=cloud(ray);
  for(int i=0;i<3;i++){
    float j=float(i);
    vec2 lot=vec2(a*(9.+5.*j)+j*7.,j);
    float own=pick(lot+vec2(0.,11.*j));
    float u_=fract(lot.x),step_=step(.5+.34*(pick(floor(lot)+19.)-.5),u_)*.07*pick(floor(lot)+27.)+step(u_,.14)*.05+step(.88,u_)*.06;
    float top=.50-.11*j-.30*own*own-step_+crest(u_,pick(floor(lot)+5.));
    float solid=1.-smoothstep(top-.003,top+.003,h);
    vec3 wall=mix(vec3(.030,.052,.062),vec3(.011,.018,.023),(j+1.)/3.5);
    wall+=vec3(.036,.031,.027)*power*exp(-5.*max(h,0.));
    // Two faces of each tower show, one turned to the glow of the center and one away from it, with piers and a few deep floors between.
    float id=pick(floor(lot)+41.),turn_=.28+.44*id,face=step(turn_,u_),edge=abs(u_-turn_);
    wall*=mix(1.10,.68,face);
    vec2 pane=vec2((u_+floor(lot.x))*(13.+8.*id),h*(128.-22.*j));
    wall*=(.93+.07*step(.16,fract(pane.x*.5)))*(1.-.30*step(fract(pane.y/(9.+floor(id*6.))),.11));
    wall+=vec3(.030,.040,.044)*(1.-smoothstep(0.,.02,edge))*(.4+.3*j);
    vec2 in2=abs(fract(pane)-.5);
    // Offices burn a whole floor at a time. Homes light one by one, in clusters.
    float crowd=pick(floor(pane*vec2(.25,.14))+j*13.),story=pick(vec2(floor(pane.y)+id*50.,floor(lot.x)+j*9.));
    float chance=mix(mix(.97,.60,smoothstep(.45,.8,crowd)),.22,step(.90,story)),on=step(chance,pick(pane+j*31.))*step(in2.x,mix(.30,.46,step(.90,story)))*step(in2.y,.24);
    vec3 tint=mix(vec3(.9,.52,.22),vec3(.34,.62,.72),step(.6,mix(pick(pane+9.),id,.6)));
    float shine=pick(pane+63.);
    wall+=tint*on*(.07+.10*j)*(.15+1.5*shine*shine*shine)*power*mix(1.,.6,face);
    // Some wear a line of light down that corner, or a sign, and the tall ones a beacon.
    vec3 hue=id<.33?vec3(.95,.08,.30):id<.66?vec3(.06,.62,.80):vec3(.95,.45,.10);
    float worn=step(.66,pick(floor(lot)+71.));
    wall+=hue*worn*power*(1.-smoothstep(.006,.016,edge))*step(top*.35,h)*(.16+.12*j);
    float board=step(.78,pick(floor(lot)+83.))*step(abs(u_-turn_*.5),.10)*step(abs(h-top*.68),.045);
    wall+=mix(hue,hue.zxy,step(.5,fract(h*90.)))*board*power*(.10+.10*j);
    // Haze lies thick at the foot of each row, and lights from the streets color it.
    wall=mix(wall,vec3(.050,.066,.074)+vec3(.050,.026,.020)*power,(.78-.2*j)*exp(-max(h,0.)*(7.+4.*j)));
    c=mix(c,wall,solid);
  }
  return c;
}
// The same noise with its steps rounded off, for clouds so large that one texel spans a hand's width of sky.
float billow(vec2 p){
  p=p*128.-.5;
  vec2 f=fract(p);
  return texture(grain,(floor(p)+f*f*(3.-2.*f)+.5)/128.).r;
}
vec3 background(vec2 p){
  power=supply();
  if(riding){
    vec3 ray=normalize(worldPos);
    vec3 haze=vec3(.018,.031,.037)+vec3(.030,.027,.024)*power*exp(-.06*eye.y/(5.+.05*eye.y));
    if(ray.y>0.)return film(mix(haze,city(ray),smoothstep(-.01,.07,ray.y)));
    // Past the edge of the model the streets run on, as far as the haze lets them be seen.
    float far=eye.y/-ray.y;
    vec2 q=(eye+ray*far).xz;
    vec2 lot=abs(fract(q/vec2(50.,46.)+vec2(.1,.02))-.5)*vec2(50.,46.);
    float row=min(lot.x,lot.y),dot_=step(.55,pick(floor(q/3.2)))*exp(-abs(row-3.)*.9);
    float roofs_=step(.90,pick(floor(q/4.)+7.))*step(5.,row)*.5;
    vec3 floor_=vec3(.006,.009,.011)+power*(vec3(1.,.52,.20)*dot_*.34+vec3(.9,.7,.45)*roofs_*.3+vec3(.10,.05,.022)*exp(-row*.16));
    return film(mix(haze,floor_,exp(-far*.0048)));
  }
  p/=reach;
  float h=(p.y+.4)*mix(.35,1.,view.z*view.z);
  float drift=billow(p*vec2(.0011,.0023))*.6+billow(p*vec2(.0031,.0062))*.4;
  vec3 c=mix(vec3(.030,.055,.066),vec3(.0065,.0115,.017),smoothstep(-2.,15.,h));
  c=mix(c,vec3(.006,.009,.0125),smoothstep(1.,9.,-h));
  // Low cloud, torn and uneven, lit from underneath by the city it hangs over.
  float torn=smoothstep(.22,.82,billow(p*vec2(.0024,.0066)+vec2(seconds*.0001,0.))*.66+billow(p*vec2(.0061,.0150)-vec2(seconds*.0002,.3))*.24+billow(p*vec2(.017,.034))*.10);
  c*=.70+.5*drift;
  vec2 from=p-vec2(0.,1.5);
  float halo=exp(-.0075*dot(from,from*vec2(.55,1.3)));
  c+=power*halo*(vec3(.030,.030,.032)+torn*mix(vec3(.050,.020,.044),vec3(.014,.046,.058),smoothstep(-7.,8.,from.x)));
  float depth=((-20.-center.x)*view.z/reach-p.y)/view.w+center.y;
  vec2 q=abs(p.x*vec2(view.x,-view.y)+depth*view.yx)-12.;
  float d=length(max(q,0.))+min(max(q.x,q.y),0.);
  c*=1.-.86*exp(-max(d,0.)*.5)*step(p.y,4.);
  return film(c);
}

`;

const wet = `
uniform vec4 frame;
// Lane lines, which say how wide a street is from any height: two lanes along the quay, four everywhere else.
float closest(float a,float b){return abs(a)<abs(b)?a:b;}
float lanes(vec2 q){
  float w=max(length(fwidth(q))*.7,.01);
  vec2 to=vec2(${nearest("q.x", crossings.x)},${nearest("q.y", crossings.z)}),off=abs(to);
  bool north=off.x<${f(crossings.half)},east=off.y<${f(crossings.half)},quay=q.y>${f(avenue.near)}&&q.y<${f(avenue.far)};
  if(north&&(east||quay))return 0.;
  float across=quay?abs(q.y-${f(avenue.middle)}):north?off.x:off.y,along=north?q.y:q.x;
  if(!quay&&!north&&!east)return 0.;
  float dash=step(fract(along/4.8),.5);
  float middle=clamp((.06+w-across)/w,0.,1.),second=clamp((.06+w-abs(across-(quay?1.5:1.75)))/w,0.,1.);
  // The avenue's middle is dashed and its bays are on one side. A wide street has a solid middle.
  float line=quay?max(middle*dash,second*step(q.y,${f(avenue.middle)})):max(middle,second*dash);
  return line*min(1.,.12/w);
}
// The harbour and the streets are both seen in the mirror pass. Water stands below the street, so its image drops by twice the difference.
vec4 mirrored(vec3 p,vec3 v,bool sea){
  float away=riding?length(eye-p):0.;
  vec2 q=p.xz;
  // Swell, chop and gusts, each running its own way. A road only has its puddles.
  float a=texture(grain,q*vec2(.0042,.0078)+(sea?seconds*vec2(.0008,.0005):vec2(0.))).r-.5;
  float b=texture(grain,q*vec2(.019,.013)-(sea?seconds*vec2(.0011,.0023):vec2(0.))).r-.5;
  float gust=sea?smoothstep(.35,.7,texture(grain,q*.0016+seconds*.0002).r):.25;
  // Waves before the wind: four trains crossing at narrow angles, each bent out of line by the swell and lost where it is finer than a pixel.
  vec2 tilt=vec2(0.);
  if(sea&&riding){
    float warp=(a+b)*9.;
    for(int i=0;i<5;i++){
      float j=float(i),turn_=.5+(mod(j*2.,5.)-2.)*.34,len=.75*exp2(j*.72);
      vec2 way_=vec2(cos(turn_),sin(turn_));
      float at=dot(way_,q)*len+seconds*sqrt(4.9*len)+warp*(1.+.3*j)+j*2.1;
      tilt+=way_*(cos(at)+.5*cos(at*2.+.6))*.10/(1.+away*len*.028);
    }
    b+=dot(tilt,v.xz)*1.2;
  }
  float pool=sea?1.:smoothstep(-.04,.10,a+.5*b);
  vec2 slope=vec2(a*.5+b,b*.8-a*.6)*(.045+.05*gust)*(sea?1.:.05);
  float unit=riding?.76/max(1.,away):frame.y*.5;
  vec2 uv=gl_FragCoord.xy/resolution;
  if(sea&&!riding)uv.y-=4.8*view.z*unit;
  vec3 image=vec3(0.);
  float sum=0.,lod=log2(max(1.,(7.+16.*gust)*(sea?1.:1.3-pool)*unit*(riding&&sea?1.5:1.)*(sea?.07:.25)*float(textureSize(reflected,0).y)));
  for(int i=0;i<4;i++){
    float at=(float(i)+.5)/4.;
    vec2 to=vec2(dot(slope,vec2(view.x,-view.y))*26.,-(at-.25)*(7.+16.*gust)*(sea?1.:1.3-pool)+b*(sea?22.:1.))*unit*(riding&&sea?1.1:1.);
    vec4 tap=textureLod(reflected,folded(uv+to*(resolution.y/resolution)),lod);
    float w=1.1-at;
    image+=w*mix(mist*(riding?1.4:2.2),unfilm(tap.rgb),tap.a);
    sum+=w;
  }
  vec3 near=field(vec3(p.x,3.,p.z)).rgb;
  // A wave leaning toward the eye shows its dark body, one leaning away shows the sky.
  float nv=clamp(v.y+dot(tilt,v.xz)*1.3,.02,1.);
  vec3 c=sea?vec3(.0035,.009,.011)+near*.02+mist*.5*gust:mix(vec3(.030,.031,.033)*(1.-.5*pool)*(.5+texture(grain,q*.09).r),vec3(.30),lanes(q))*(near*1.2+dome*1.4);
  c+=image/sum*(.16+.84*fifth(1.-nv))*(sea?riding?2.6:1.9:.45+.9*pool);
  if(sea&&abs(q.x-${f(berth.x)})<36.&&abs(q.y-${f(berth.z)})<36.){
    // The ship at her berth: dark water under her side, and a thin broken line of foam where it laps the plates.
    vec2 to=q-vec2(${f(berth.x)},${f(berth.z)}),hull=vec2(dot(to,vec2(${f(Math.cos(berth.heading))},${f(-Math.sin(berth.heading))})),dot(to,vec2(${f(Math.sin(berth.heading))},${f(Math.cos(berth.heading))})));
    float ahead=hull.y/(hull.y>0.?28.:29.),off=abs(hull.x)-5.3*(hull.y>0.?pow(max(0.,1.-ahead*ahead),.31):pow(max(0.,1.-pow(abs(ahead),4.)),.15));
    off=max(off,(abs(ahead)-1.)*28.)+.35*b;
    c*=mix(.35,1.,smoothstep(0.,4.5,off));
    float lap=(1.-smoothstep(.1,.75,off+.5*a))*smoothstep(.42,.60,texture(grain,q*.071+seconds*vec2(.002,.001)).r);
    c=mix(c,(near+dome*2.+mist)*.55,lap*.7);
    if(riding){
      // Her lamps and portholes, each drawn out by the waves into a long broken streak toward the eye.
      vec2 way_=-v.xz/max(length(v.xz),.001),local=vec2(dot(way_,vec2(${f(Math.cos(berth.heading))},${f(-Math.sin(berth.heading))})),dot(way_,vec2(${f(Math.sin(berth.heading))},${f(Math.cos(berth.heading))})));
      float reach_=(5.9*sign(hull.x)-hull.x)/(abs(local.x)>.02?local.x:.02);
      if(off>0.&&reach_>0.){
        float z_=hull.y+local.y*reach_+dot(slope,vec2(40.,-26.)),high=reach_*max(v.y,.01)/max(length(v.xz),.01);
        vec3 rise_=(high-vec3(6.1,4.6,3.9))/vec3(2.6,2.4,1.5),tall=exp(-rise_*rise_);
        float inside_=step(abs(z_),29.),fade=exp(-reach_*.045)*(.35+.65*smoothstep(-.10,.16,b));
        float lamp_=abs(mod(z_+19.1,4.6)-2.3),flood=abs(mod(z_+26.,18.)-9.),port=abs(mod(z_+26.25,1.5)-.75);
        vec3 glow_=vec3(1.,.56,.22)*1.5*exp(-lamp_*lamp_*9.)*tall.x*step(-17.2,z_)*step(z_,22.4);
        glow_+=vec3(.60,.82,1.)*.9*exp(-flood*flood*2.2)*tall.y*step(-21.,z_)*step(z_,23.);
        glow_+=vec3(1.,.66,.34)*.8*exp(-port*port*22.)*tall.z*step(-26.3,z_)*step(z_,-14.2);
        c+=glow_*inside_*fade*power*(.25+.75*fifth(1.-nv)*2.);
      }
    }
  }
  return vec4(film(air(c,p,near)),1.);
}
vec4 depths(vec3 p,vec3 n){
  // Cut through: dark water under a bright skin, with light from the city reaching a few metres down.
  float deep=(${f(-2.4)}-p.y);
  vec3 near=field(vec3(p.x,2.,p.z)-n*6.).rgb;
  float beam=texture(grain,vec2((p.x+p.z)*.0062+deep*.004,seconds*.0016)).r;
  vec3 c=vec3(.010,.040,.046)*exp(-deep*.16)*(1.+2.2*smoothstep(.45,.8,beam)*exp(-deep*.2))+vec3(.002,.005,.006);
  c+=near*.14*exp(-deep*.35);
  c=mix(c,vec3(.10,.17,.18)+near*.5,1.-smoothstep(.0,.35,deep));
  return vec4(film(c),1.);
}
`;

const facade = `
// A bare room behind a pane: floor, ceiling tube, side walls and whoever drew the curtains.
vec3 den(vec2 at,vec2 size,vec2 dir,float own,vec3 lamp){
  vec2 wall=(mix(vec2(0.),size,step(0.,dir))-at)/(abs(dir)+1.e-4)*sign(dir);
  float t=min(1.9,min(wall.x,wall.y));
  vec2 q=at+dir*t;
  float shade=t==wall.y?(dir.y>0.?.95:.20):t==wall.x?.42:.62;
  shade*=.45+.55*q.y/size.y;
  float desk=step(q.y,size.y*.42)*step(.45,pick(vec2(floor(q.x*3.),own*80.)))*step(1.9,t);
  // Most leave the blind up. Its folds hang dark between bright, with the lamp behind showing through.
  float drawn=step(.74,own)*step(size.y*(.25+.5*fract(own*13.)),at.y);
  vec2 bulb=at-size*vec2(.3+.4*fract(own*7.),.62);
  float fold=.16+.20*pow(.5+.5*sin(at.x*46.+2.*sin(at.x*9.)),2.)+.34*exp(-dot(bulb,bulb)*3.);
  float picture=step(.52,pick(floor(q*vec2(2.2,1.8))+own*50.))*step(1.9,t)*step(.45,q.y/size.y);
  vec3 paint_=mix(vec3(1.),mix(vec3(1.,.72,.55),vec3(.62,.86,1.),fract(own*31.)),.45);
  return lamp*mix(shade*paint_*(1.-.7*desk)*(1.-.5*picture)+.5*exp(-dot(q-size*vec2(.5,.95),q-size*vec2(.5,.95))*5.),vec3(fold),drawn*.9);
}
// One wall of a tower. Windows are counted off in metres, and past the size a pixel can show they are
// grouped, so a distant wall keeps its scatter of lights instead of shimmering or going grey.
vec4 facade(vec3 p,vec3 v,vec3 n,int m){
  vec3 base=albedo*albedo;
  bool roof=n.y>.7,glassy=m==${materials.offices};
  if(mirror&&roof)return vec4(film(base*.05),1.);
  vec4 around=field(p+n*3.);
  vec3 near=around.rgb;
  float open=around.a;
  vec3 ambient=dome*(.25+.75*open)*(.72+.28*n.y);
  if(roof){
    float pool=smoothstep(.50,.68,texture(grain,p.xz*.0139).r);
    float tone=texture(grain,p.xz*.045).r;
    vec3 c=base*(.25+.5*tone)*(near+ambient*1.6)+mix(.05,.55,pool)*cloud(vec3(0.,.5,0.))*open+near*.12*pool;
    return vec4(film(air(c,p,near)),1.);
  }
  if(n.y<-.7)return vec4(film(air(base*(near*1.4+ambient)*.5,p,near)),1.);
  vec2 side=normalize(n.xz);
  float seed=pick(floor(albedo.rg*97.)+floor(p.x*.02)+(abs(n.x)>.5?5.:0.));
  // Each tower says how it is glazed in the last three bits of its color.
  int glazing=int(albedo.b*255.+.5)&7;
  vec2 cell=glassy?vec2(1.5,2.):vec2(1.5,1.6);
  vec2 half_=glassy?vec2(.455,.36):vec2(.36,.27);
  float middle=glassy?.54:.56;
  if(glassy){
    if(glazing==1)half_=vec2(.5,.25);                                    // ribbons
    else if(glazing==2){cell=vec2(.9,2.);half_=vec2(.27,.5);}            // strips between fins
    else if(glazing==3){cell=vec2(3.,4.);half_=vec2(.47,.44);middle=.5;} // double-height bays
    else if(glazing==5){cell=vec2(.75,1.);half_=vec2(.24,.17);}          // a blind wall of slots
  }else{
    if(glazing==1){cell=vec2(.95,1.6);half_=vec2(.27,.33);}              // tall sashes
    else if(glazing==2){cell=vec2(3.,1.6);half_=vec2(.43,.25);}          // picture windows
    else if(glazing==3){cell=vec2(1.5,1.5);half_=vec2(.33);middle=.5;}   // capsules, each with a porthole
    else if(glazing==4){cell=vec2(.72,.8);half_=vec2(.34,.28);}          // a hive of single rooms
  }
  vec2 along=vec2(p.x*side.y-p.z*side.x,p.y)/cell+vec2(7.,0.);
  vec2 w=fwidth(along);
  float s=max(w.x,w.y);
  vec2 inside=abs(fract(along)-vec2(.5,middle));
  vec2 hit=clamp((half_-inside)/max(w,vec2(.001))+.5,0.,1.);
  bool porthole=!glassy&&glazing==3;
  if(porthole)hit=vec2(clamp((half_.x-length(inside))/max(s,.001)+.5,0.,1.),1.);
  // The hive is broken into bands by blank stairwells, where its signs hang.
  float blank=!glassy&&glazing==4?step(.62,fract(along.x/11.)):glassy&&glazing==5?step(.5,fract(along.x/16.+seed)):0.;
  hit*=1.-blank;
  float pane=mix(hit.x*hit.y,4.*half_.x*half_.y*(porthole?.785:1.)*(1.-blank),smoothstep(.45,1.1,s));
  // Whole floors of an office stay on. In flats each room decides for itself.
  float group=max(0.,log2(max(s,.0001)*1.5)),level=floor(group);
  vec2 wide=vec2(exp2(level));
  vec2 id=floor(along/wide);
  float one=pick(id+seed*61.),two=pick(floor(id*.5)+seed*61.);
  float own=mix(one,two,fract(group));
  float story=pick(vec2(floor(along.y/(glassy?1.:3.)),seed*91.));
  float kept=.55+.75*fract(seed*7.3);
  float block_=pick(floor(vec2(along.x/5.,along.y/(glassy?6.:5.)))+seed*37.);
  float busy=(glassy?mix(.08,.90,step(.70,story)):.34+.2*(story-.5))*kept*mix(.18,1.45,smoothstep(.30,.62,block_));
  float on=smoothstep(1.-busy-.02,1.-busy+.02+.5*min(1.,group*.3),own);
  float tintAt=pick(id.yx+seed*23.);
  // Each office keeps to one kind of tube. Homes run from sodium to daylight, and a few to a television.
  vec3 tint=glassy?mix(mix(vec3(.46,.78,.84),vec3(1.,.66,.34),step(.42,seed)),vec3(.72,.95,.70),step(.86,seed)):mix(vec3(1.,.40,.11),vec3(1.,.70,.40),tintAt);
  if(!glassy)tint=mix(tint,mix(vec3(.25,.66,.74),vec3(.85,.30,.42),step(.95,tintAt)),step(.84,tintAt));
  // A few floors grow vegetables under violet lamps, and some rooms are lit by nothing but a screen.
  if(!glassy&&story>.93)tint=vec3(.82,.16,.95);
  if(!glassy&&tintAt>.90)on*=.45+.55*pick(vec2(floor(seconds*6.+id.x*3.),id.y));
  float bright=pick(id+17.);
  vec3 lamp=tint*on*(.10+1.15*bright*bright*bright+.25*bright)*power*(glassy?.62:1.05);
  if(glassy&&glazing==2){
    // Lifts run up the outside, a lit car in each shaft.
    float shaft=along.x/14.+seed*3.,high=abs(fract(seconds*.021+pick(vec2(floor(shaft),3.))*7.)*2.-1.)*140.;
    lamp+=vec3(1.,.86,.62)*1.6*power*step(fract(shaft),.072)*(1.-smoothstep(1.3,1.9,abs(p.y-high)));
  }
  if(mirror)return vec4(film(mix(base*(near*.9+ambient*.8),lamp,pane)),1.);
  vec4 wall=texture(finishes,vec3(vec2(along.x*cell.x,p.y)/(glassy?4.8:3.),glassy?5.:0.));
  float run=texture(grain,vec2(along.x*.075,p.y*.0031+seed)).r;
  float ledge=1.-.45*smoothstep(.30,.34,inside.y)*(1.-smoothstep(0.,.5,fract(along.y)))*(1.-smoothstep(.3,.9,s));
  // Streaks start at the sill of each window and fade before the next floor.
  float below=(middle-half_.y-fract(along.y))*cell.y,drip=below>0.?exp(-2.*below)*smoothstep(.42,.75,texture(grain,vec2(along.x*.23,.11+floor(along.y)*.17)).r)*(1.-smoothstep(.3,.9,s)):0.;
  vec3 skin=base*(.55+.9*wall.a)*(1.-.18*smoothstep(.42,.8,run)-.5*drip)*ledge;
  vec3 l=normalize(vec3(.8,1.,.25));
  float lit=max(0.,dot(n,l))*(riding?.5:skylight());
  vec3 c=skin*(near*1.3+ambient*1.6+lit*vec3(.42,.56,.64));
  if(!glassy&&glazing<3&&s<.5){
    // Condensers on brackets, drainpipes, and slabs that stick out past the wall.
    float own=pick(floor(along)+seed*13.+5.);
    vec2 at=fract(along)-vec2(.3+.4*fract(own*9.),.15);
    vec2 box_=(1.-smoothstep(-w,w,abs(at)-vec2(.17,.10)));
    float unit=box_.x*box_.y*step(.58,own);
    float drum=(1.-smoothstep(.06,.075,length((at+vec2(.05,0.))*cell)));
    vec3 tin=vec3(.20,.21,.20)*mix(1.,.16,drum)*(near*1.2+ambient*2.6+lit*.5);
    c*=1.-.6*smoothstep(.0,.07,-at.y-.10)*(1.-smoothstep(.14,.20,abs(at.x)))*step(at.y,-.1)*step(.58,own);
    c=mix(c,tin,unit*(1.-smoothstep(.25,.5,s)));
    float slot=abs(fract(along.x+.5)-.5)*cell.x;
    c*=1.-.45*(1.-smoothstep(.03,.09,slot))*step(.5,pick(vec2(floor(along.x+.5),seed*5.)));
  }
  float nv=max(dot(n,v),.03),gloss=.05+.95*fifth(1.-nv);
  vec3 glass;
  float away=riding?length(eye-p):99.;
  if(away<46.&&!(glassy&&glazing==5)){
    vec2 to=-vec2(v.x*side.y-v.z*side.x,v.y)/max(.06,dot(v,n));
    glass=den(fract(along)*cell,cell,to,pick(floor(along)+seed*31.),lamp*1.5);
  }
  else glass=lamp*mix(1.,.62+.5*fract(along.y),hit.y);
  vec3 r=reflect(-v,n);
  glass+=(cloud(r)*(.35+.65*open)+near*.35)*gloss+near*.03+.0015;
  if(glassy&&glazing==4){
    // A diagrid: struts cross the glass from corner to corner, four floors at a time.
    vec2 q=along*cell/8.;
    vec2 cross_=abs(fract(vec2(q.x+q.y,q.x-q.y))-.5)*8.;
    vec2 wide=max(fwidth(q)*8.,vec2(.02));
    float strut=max(smoothstep(3.72-wide.x,3.72+wide.x,cross_.x),smoothstep(3.72-wide.x,3.72+wide.x,cross_.y));
    glass=mix(glass,base*2.2*(near*1.6+ambient*2.+lit*vec3(.42,.56,.64)),strut*(1.-.5*smoothstep(.5,1.6,s)));
  }
  if(porthole){
    float ring=(1.-smoothstep(0.,w.x*1.5,abs(length(inside)-half_.x-.03)-.03))*(1.-smoothstep(.2,.5,s));
    c=mix(c,vec3(.30,.31,.30)*(near*1.3+ambient*2.+lit*.6),ring);
  }
  // Louvres, mullions and slab edges divide the glass up close.
  if(s<.22&&!porthole&&!(glassy&&glazing==5)){
    // The pane stands back in the wall: its head throws a shadow, and a frame and a sash divide it.
    float close=1.-smoothstep(.10,.22,s);
    vec2 in_=fract(along)-vec2(.5,middle),rim=(half_-abs(in_))*cell;
    float head=smoothstep(0.,.30,(half_.y-in_.y)*cell.y);
    glass*=mix(1.,.30+.70*head,close);
    float bar=max(1.-smoothstep(.045,.045+w.x*cell.x,min(rim.x,rim.y)),glassy?0.:1.-smoothstep(.022,.022+w.x*cell.x,min(abs(in_.x)*cell.x,abs(in_.y-half_.y*.34)*cell.y)));
    vec3 metal_=mix(vec3(.028,.031,.034),base*.7,step(.5,fract(seed*17.)))*(near*1.5+ambient*2.+lit*.5);
    glass=mix(glass,metal_*(1.+1.6*step(rim.y,.02)*step(in_.y,0.)),bar*close);
    float sill=(1.-smoothstep(.0,.05,abs((in_.y+half_.y)*cell.y+.06)))*step(abs(in_.x),half_.x+.04);
    c=mix(c,base*(near*1.9+ambient*2.6+lit*.9),sill*close*.8);
  }
  if(glassy&&glazing!=2){
    float bars=1.-smoothstep(.02,.02+w.x,abs(fract(along.x*2.)-.5)*.5);
    glass*=1.-.5*bars*(1.-smoothstep(.2,.6,s));
  }
  c=mix(c,glass,pane);
  // Shopfronts and signs at the foot of everything spill onto the walls above them.
  c+=base*power*vec3(.55,.34,.20)*exp(-p.y*.11)*.16;
  if(p.y<3.1&&away<46.){
    // A row of shops: glass in a frame under a lit fascia, some with the shutter down.
    vec2 bay_=vec2(3.,3.1),shop_=vec2(along.x*cell.x,p.y)/bay_,id_=vec2(floor(shop_.x),seed*7.),at_=fract(shop_)*bay_;
    float kind_=pick(id_),open_=step(.34,kind_),w_=max(.008,w.x*cell.x);
    vec3 hue_=kind_>.82?vec3(.45,.85,.95):kind_>.6?vec3(1.,.62,.34):vec3(1.,.80,.56);
    vec2 to=-vec2(v.x*side.y-v.z*side.x,v.y)/max(.06,dot(v,n));
    vec2 wall_=(mix(vec2(0.),bay_,step(0.,to))-at_)/(abs(to)+1.e-4)*sign(to);
    float t_=min(2.6,min(wall_.x,wall_.y));
    vec2 in_=at_+to*t_;
    float shelf=step(.16,fract(in_.y*2.6))*step(.18,fract(in_.x*3.+kind_*9.))*(.35+.65*pick(floor(vec2(in_.x*3.,in_.y*2.6))+id_));
    vec3 room_=hue_*(t_==wall_.y?(to.y>0.?1.1:.16):t_==2.6?.18+.5*shelf*step(in_.y,1.9):.34)*(.35+.65*in_.y/bay_.y);
    float slat=.5+.5*sin(p.y*52.);
    vec3 shut=vec3(.20,.22,.23)*(.5+.6*slat)*(near*1.5+ambient*2.);
    vec3 front=mix(shut,room_*power*.95+gloss*(cloud(r)*.5+near*.5),open_);
    vec2 rim_=min(at_,bay_-at_);
    float frame_=1.-smoothstep(.07,.07+w_,min(rim_.x,min(abs(at_.y-2.15),min(abs(at_.y-.34)+step(at_.y,.34),open_*(abs(at_.x-1.05)+.04)))));
    front=mix(front,vec3(.030,.034,.038)*(near*2.+ambient*3.+.3),frame_);
    // The fascia above, with its name run together by distance.
    float band_=smoothstep(2.2,2.2+w_,p.y)*(1.-smoothstep(2.72,2.72+w_,p.y))*smoothstep(.1,.1+w_,rim_.x);
    float ink_=step(.35,pick(vec2(floor(at_.x*7.),id_.x*3.)))*step(abs(p.y-2.46),.13)*step(.5,at_.x)*step(at_.x,2.5);
    front=mix(front,hue_.zxy*power*mix(.10,1.25,ink_)*mix(.25,1.,open_)+.01,band_);
    c=mix(c,front,smoothstep(.26,.26+w_,p.y)*(1.-smoothstep(2.9,2.9+w_,p.y)));
  }else if(p.y<3.1){
    float shop=step(.3,pick(vec2(floor(along.x/3.),seed*7.)));
    c+=shop*power*mix(vec3(.9,.36,.10),vec3(.25,.62,.60),pick(vec2(floor(along.x/3.),3.)))*(away<46.?.06:.34)*(1.-smoothstep(2.2,3.,p.y))*step(.3,p.y);
  }
  return vec4(film(air(c,p,near)),1.);
}
`;

const signs = `
// Hoardings as tall as a house: an eye, a sun over waves, columns of type, koi, and a slow spectrum.
vec4 hoarding(vec3 p,vec3 v,vec3 n){
  vec2 uv=albedo.rg;
  float which=floor((albedo.b*255.-14.)/28.+.5),t=seconds;
  vec2 size=vec2(length(vec2(dFdx(uv.x),dFdy(uv.x))),length(vec2(dFdx(uv.y),dFdy(uv.y))));
  vec2 q=uv*2.-1.;
  float tall=size.x/max(size.y,1.e-5);
  vec3 c;
  if(which<.5){
    // An eye that fills the wall, and now and then blinks.
    q.y*=1.25;
    q*=.86;
    float r=length(q*vec2(1.,1.2)),blink=smoothstep(.97,1.,sin(t*.37));
    float lid=.58*(1.-q.x*q.x*.8)*(1.-blink)-abs(q.y+.05*q.x);
    float iris=(1.-smoothstep(.40,.47,r)),ray=texture(grain,vec2(atan(q.y,q.x)*.11,r*.02)).r;
    vec3 ball=vec3(.32,.30,.31)*(1.-.65*abs(q.x))*smoothstep(-.02,.26,lid);
    c=mix(ball,mix(vec3(.01,.16,.20),vec3(.85,.30,.03),(1.-smoothstep(.15,.38,r)))*(.25+1.5*ray),iris);
    c*=smoothstep(.13,.165,r)*.97+.03;
    c+=.9*exp(-110.*dot(q-vec2(-.13,.15),q-vec2(-.13,.15)));
    float fold=abs(abs(q.y)-.70*(1.-q.x*q.x*.55));
    vec3 face=vec3(.155,.040,.040)*(.35+.65*smoothstep(-1.1,.9,q.y-q.x*.5))*(.55+.45*smoothstep(0.,.10,fold));
    face*=smoothstep(.015,.075,-lid)*.9+.1;
    c=mix(face,c,smoothstep(0.,.02,lid));
  }else if(which<1.5){
    // A low red sun through smoke.
    q.y*=1.5;
    float r=length(q-vec2(0.,.28));
    float smoke=texture(grain,vec2(q.x*.012+t*.0006,q.y*.03)).r*.6+texture(grain,vec2(q.x*.03-t*.0009,q.y*.07)).r*.4;
    c=mix(vec3(.20,.020,.012),vec3(.035,.006,.016),uv.y);
    c+=vec3(.75,.075,.02)*exp(-3.2*max(r-.5,0.))*.5;
    c=mix(c,mix(vec3(.95,.055,.01),vec3(1.,.44,.10),smoothstep(-.2,.75,q.y)),(1.-smoothstep(.515,.53,r)));
    c*=mix(1.,.22+1.1*smoke,(1.-smoothstep(-.5,.75,q.y)));
    float hill=-.52+.20*texture(grain,vec2(q.x*.010+.3,.2)).r+.07*texture(grain,vec2(q.x*.05,.6)).r;
    c=mix(c,vec3(.006,.003,.006),(1.-smoothstep(-.01,.01,q.y-hill)));
  }else if(which<2.5){
    // Blocks of strokes, set in columns and read downward.
    float lanes=tall>3.?1.:3.;
    vec2 g=vec2(uv.x*lanes,uv.y*(lanes<2.?tall:9.)+(lanes<2.?0.:t*.12)),id=floor(g),f=fract(g);
    vec2 d=abs(f-.5);
    float bar=0.;
    for(int i=0;i<3;i++){
      float j=float(i),key=pick(id+j*17.+floor(p.x*.31)+floor(p.z*.37)),lean=(pick(id+j*29.)-.5)*.5;
      bar+=step(.22,key)*step(abs(f.y-.24-.26*j-.05*key),.050)*step(abs(f.x-.5-lean*.3),.16+.2*key);
      bar+=step(.45,pick(id+j*41.+2.))*step(abs(f.x-.27-.23*j+(f.y-.5)*lean),.050)*step(abs(f.y-.5+lean*.3),.14+.24*key);
    }
    vec3 ink=mix(vec3(1.,.07,.22),vec3(.06,.85,1.),step(.5,pick(vec2(id.x+floor(p.x*.11)+floor(p.z*.13),7.))));
    ink=mix(ink,vec3(1.,.42,.06),step(.72,pick(vec2(floor(p.x*.11)+floor(p.z*.13),19.))));
    c=ink*(.035+min(1.,bar)*1.15);
  }else if(which<3.5){
    float brand=pick(floor(p.xz*.047)+floor(p.y*.021));
    if(brand<.34)c=koi(q*2.1*vec2(1.,1.1),t);
    else if(brand<.68){
      // A cold can, beaded, turning in front of a burst of rays.
      vec2 a=vec2(q.x,q.y*tall);
      float ray_=step(.5,fract(atan(a.y,a.x)*2.2282+t*.03)),r=length(a);
      c=mix(vec3(.85,.10,.04),vec3(1.,.42,.06),ray_)*(.25+.55*exp(-r*.9));
      float u=a.x/.34,shape_=step(abs(u),1.)*step(abs(a.y),.74-.10*smoothstep(.8,1.,abs(u)));
      float round_=sqrt(max(0.,1.-u*u)),label=asin(clamp(u,-1.,1.))+t*.25;
      vec3 tin=mix(vec3(.02,.30,.42),vec3(.90,.92,.95),step(.5,fract(label*.8+a.y*.55)));
      tin=mix(tin,vec3(.55,.58,.60),step(.60,abs(a.y)));
      tin*=.20+.9*round_;
      tin+=vec3(1.)*(smoothstep(.10,.0,abs(u+.45))*.8+step(.93,pick(floor(a*46.)))*.35*round_);
      c=mix(c,tin*.85,shape_);
    }else{
      // Somebody in profile behind a visor, under a word.
      vec2 a=vec2(q.x,q.y*tall+.1);
      c=mix(vec3(.10,.02,.20),vec3(.02,.20,.30),uv.y)+.10*step(.985,fract(a.y*9.+t*.2));
      float head_=length((a-vec2(0.,.18))*vec2(1.25,1.)),skin_=step(head_,.52),neck_=step(abs(a.x+.04),.19)*step(a.y,-.1)*step(-.7,a.y),coat_=step(length((a-vec2(0.,-1.1))*vec2(.75,1.)),.62);
      c=mix(c,mix(vec3(.50,.20,.16),vec3(.95,.60,.44),smoothstep(-.4,.35,a.x+.3*a.y)),max(skin_,neck_)*(1.-coat_));
      c=mix(c,vec3(.02,.02,.03),max(coat_,skin_*step(.44,a.y+.25*abs(a.x))));
      float visor=step(abs(a.y-.20),.095)*step(head_,.56);
      c=mix(c,mix(vec3(1.,.10,.35),vec3(.10,.95,1.),.5+.5*sin(a.x*5.+t*1.3))*(1.+.8*step(.9,fract(a.x*1.1-t*.4))),visor);
    }
  }else if(which>7.5){
    // A bowl of noodles bent out of tube, with steam coming off it.
    q.y*=tall;
    q.y+=.12;
    float glow=.015;
    vec3 sum=vec3(.010,.006,.016);
    float rim=abs(length(vec2(q.x*.95,max(0.,-q.y)*1.05))-.66),bowl=q.y<0.?rim:9.;
    bowl=min(bowl,length(vec2(max(0.,abs(q.x)-.72),q.y)));
    bowl=min(bowl,length(vec2(max(0.,abs(q.x)-.24),q.y+.68)));
    sum+=vec3(.05,.95,.50)*(glow/(bowl*bowl*9.+glow*.6));
    for(int i=0;i<3;i++){
      float j=float(i),line=abs(q.y+.13+.13*j-.045*sin(q.x*15.+j*2.1+t*.8));
      line+=max(0.,abs(q.x)-.50+.07*j);
      sum+=vec3(1.,.62,.10)*(glow*.7/(line*line*14.+glow*.6));
    }
    for(int i=0;i<2;i++){
      vec2 a=q-vec2(.02+.13*float(i),.03),d=normalize(vec2(.62,.80+.10*float(i)));
      float stick=length(a-d*clamp(dot(a,d),0.,.86));
      sum+=vec3(1.,.16,.05)*(glow*.8/(stick*stick*12.+glow*.6));
    }
    float puff=step(.06,q.y)*step(q.x,.1)*(1.-smoothstep(.1,.95,q.y));
    float wisp=abs(abs(q.x+.36)-.13+.05*sin(q.y*9.-t*1.7));
    sum+=vec3(.55,.80,1.)*puff*(glow*.5/(wisp*wisp*14.+glow*.6));
    c=sum*.52;
  }else if(which>6.5){
    // A heart that beats, over the sound it makes.
    q.y*=tall;
    float beat=pow(.5+.5*sin(t*3.4),6.)*.07;
    vec2 h=vec2(abs(q.x),q.y-.28)/(1.02+beat);
    vec2 e=h*1.15+vec2(0.,.52);
    float d=e.x+e.y>1.?length(e-vec2(.25,.75))-.3536:min(length(e-vec2(0.,1.)),length(e-.5*max(e.x+e.y,0.)))*sign(e.x-e.y);
    vec3 pinks=mix(vec3(1.,.03,.22),vec3(.55,.06,1.),uv.x);
    c=vec3(.016,.002,.022);
    for(int i=0;i<3;i++){float a=abs(d+.02+.13*float(i));c+=pinks*(1.-.25*float(i))*(.011/(a*a*13.+.009));}
    float lane=floor(uv.x*17.),tone=.10+.22*texture(grain,vec2(lane*.071,t*.021)).r*(.6+2.*beat*7.);
    c+=vec3(.05,.72,.95)*step(.28,fract(uv.x*17.))*step(uv.y,tone*.9)*step(.25,fract(uv.y*46.));
    c*=.62;
  }else if(which>5.5){
    // One red column of type, closed off by a hexagon: a landlord's mark, legible from across the bay.
    float lanes=tall;
    vec2 g=vec2(uv.x,uv.y*lanes-1.35),id=floor(g),f=fract(g)-.5;
    float ink=0.;
    if(g.y>=0.&&g.y<lanes-1.75){
      float top=g.y*1.45,row=floor(top);
      vec2 b=vec2(uv.x-.5,fract(top)-.5);
      for(int i=0;i<3;i++){
        float j=float(i),key=pick(vec2(row,j*7.+floor(p.y*.02)));
        ink+=step(.16,key)*(1.-smoothstep(.028,.050,abs(b.y+.27-.27*j)))*step(abs(b.x),.13+.16*key);
        ink+=step(.44,pick(vec2(row+9.,j)))*(1.-smoothstep(.016,.030,abs(b.x+.20-.20*j)))*step(abs(b.y),.16+.2*key);
      }
    }
    vec2 h=vec2(uv.x-.5,uv.y*lanes-.72);
    vec2 a=abs(h);
    float hex=abs(max(a.x*.866+a.y*.5,a.y)-.31);
    ink+=(1.-smoothstep(.020,.040,hex))+(1.-smoothstep(.014,.030,abs(h.x)))*step(a.y,.16);
    float edge=(1.-smoothstep(.030,.055,min(uv.x,1.-uv.x)));
    c=vec3(.16,.006,.004)+vec3(1.,.085,.030)*(min(1.,ink)*1.5+.75*edge);
  }else if(which>4.5){
    // A face behind a visor, hair streaming off it, printed in four flat inks.
    vec2 f=vec2(q.x,q.y*tall);
    f.y+=.12*tall-.16;
    vec2 k=f-vec2(-.05,-.10);
    float turnHead=.06*sin(t*.21);
    float skull=1.-length(k*vec2(1.55,1.18)),jaw=1.-length((k-vec2(.03+turnHead,-.34))*vec2(1.85,1.65));
    float head=max(skull,jaw),neck=min(.24-abs(f.x+.02),-.34-f.y);
    vec2 stream=k-vec2(-.02,.34);
    float lick=texture(grain,vec2(stream.x*.055+stream.y*.030,stream.y*.012-t*.0045)).r+.5*texture(grain,vec2(stream.x*.13+.3,stream.y*.030-t*.009)).r;
    float hair=.60-abs(stream.x-.16*stream.y)*1.02-.24*max(0.,stream.y)+.55*(lick-.72)+min(0.,stream.y+.16)*3.;
    vec3 sky=mix(vec3(1.,.60,.08),mix(vec3(1.,.30,.32),vec3(.52,.30,.95),smoothstep(.3,.9,uv.y)),smoothstep(.05,.5,uv.y));
    c=sky*.62;
    c=mix(c,mix(vec3(1.,.34,.02),vec3(1.,.72,.20),step(.80,lick)),step(0.,hair));
    float lightOn=k.x*.9+.35*k.y+.22*texture(grain,k*.035+.2).r;
    vec3 skin=mix(vec3(.80,.16,.05),mix(vec3(1.,.48,.20),vec3(1.,.78,.46),step(.20,lightOn)),step(-.06,lightOn));
    if(head>.0||neck>0.)c=head>0.?skin:vec3(.42,.06,.06);
    // Nose, mouth and the shade under the lip, each one ink.
    vec2 g=k-vec2(.05+turnHead,-.10);
    c=mix(c,vec3(.62,.10,.05),step(abs(g.x+.05-.3*g.y),.018)*step(abs(g.y+.02),.13)*step(0.,head));
    c=mix(c,vec3(.52,.03,.06),step(length(vec2(g.x*1.,(g.y+.27)*3.6)),.125));
    c=mix(c,vec3(.72,.14,.06),step(length(vec2(g.x,(g.y+.37)*4.)),.09));
    float visor=max(abs(g.x)-.43,abs(g.y-.15-.05*g.x*g.x)-.092+.05*(1.-smoothstep(0.,.1,abs(g.x))));
    vec3 lens=mix(vec3(.03,.02,.10),vec3(.10,.85,.95),step(.5,fract(g.x*1.3-g.y*1.1-t*.13))*.65);
    c=mix(c,lens,step(visor,0.)*step(-.02,head+.05));
    c*=c*.78;
  }else{
    // Ink let into water.
    vec2 f=uv*vec2(.019,.026);
    vec2 bend=vec2(texture(grain,f+t*.0007).r,texture(grain,f*1.3+.4-t*.0005).r);
    float ink=texture(grain,f*.8+bend*.034).r,vein=texture(grain,f*2.4+bend*.05).r;
    c=mix(vec3(.004,.020,.045),vec3(.02,.42,.46),smoothstep(.42,.72,ink));
    c=mix(c,vec3(1.,.36,.10),smoothstep(.60,.84,ink*.7+vein*.4));
    c*=.16+.8*smoothstep(.35,.75,vein);
  }
  vec3 near=field(p+n*4.).rgb;
  float scan=pick(vec2(floor(uv.y*40.),floor(t*9.)));
  // Modules the size of a door, each set a touch differently.
  float module=pick(floor(uv*vec2(9.,14.))+which);
  // Lamps stand in columns. They show as columns from across the street and melt together beyond it.
  float column=uv.x*84.,blur=fwidth(column);
  c*=mix(.62+.76*(1.-smoothstep(.12,.5,abs(fract(column)-.5))),1.,smoothstep(.25,.75,blur));
  c=mix(vec3(.006),c*(1.+.08*scan)*(.93+.14*module)*1.35,power);
  return vec4(film(mirror?c*1.3:air(c,p,near)),1.);
}
`;

const lights = `
vec4 spark(){
  vec2 q=albedo.gb*2.-1.;
  float r=dot(q,q),white=step(.5,albedo.r),gain=white>.5?albedo.r*2.-1.:albedo.r*2.;
  float core=exp(-r*7.),halo=.30*pow(max(0.,1.-r),2.);
  vec3 hue=mix(vec3(1.,.085,.03),vec3(1.,.90,.74),white);
  return vec4(min(vec3(1.),hue*(.7+.5*core)+.5*core),gain*(core+halo));
}
// Light standing in the rain: brightest where the surface turns edge-on, cut by the lines it is drawn in.
vec4 hologram(vec3 p,vec3 v,vec3 n){
  int shape=int(albedo.b*4.+.5);
  float along=albedo.r,round=albedo.g;
  if(shape==1){
    // A jellyfish: a thin bell, seen best at its rim, ribbed, with a pulse of light running out to its skirt.
    float rim=pow(max(0.,1.-abs(dot(normalize(n),v))),1.7),rib=pow(.5+.5*cos(round*6.2832*16.),5.);
    float beat=(1.-smoothstep(0.,.16,abs(along-fract(seconds*.28)*1.3)));
    float line=.72+.28*sin(p.y*5.-seconds*2.);
    vec3 hue=mix(vec3(.95,.12,.78),vec3(.26,.42,1.),along);
    vec3 c=hue*(.55+.9*rim)+vec3(.9,.75,1.)*(.22*rib+.75*beat+.5*smoothstep(.93,1.,along));
    return vec4(min(c,vec3(1.)),(.10+.66*rim+.16*rib+.42*beat+.45*smoothstep(.93,1.,along))*line*power);
  }
  if(shape==2){
    // Headlines running round a tower.
    vec2 g=vec2(along*44.+floor(seconds*5.)*.25,round),id=floor(g),f=fract(g);
    id.x=mod(id.x,97.);
    float ink=0.;
    for(int i=0;i<3;i++){
      float j=float(i),key=pick(id+j*17.);
      ink+=step(.24,key)*step(abs(f.y-.24-.26*j),.055)*step(abs(f.x-.5),.16+.2*key);
      ink+=step(.45,pick(id+j*41.+2.))*step(abs(f.x-.27-.23*j),.055)*step(abs(f.y-.5),.14+.24*key);
    }
    ink=mix(min(1.,ink),.42,smoothstep(.2,.7,fwidth(g.x)));
    float edge=(1.-smoothstep(.02,.07,min(round,1.-round))),front=step(0.,dot(normalize(n),v));
    vec3 hue=mix(vec3(1.,.42,.05),vec3(.10,.90,1.),step(.5,pick(vec2(floor(g.x/12.),5.))));
    return vec4(hue*(.8+.5*edge),(.05+ink*.9+edge*.7)*mix(.28,1.,front)*power);
  }
  if(shape==3){
    // Blossom and the twigs that carry it.
    float flick=.75+.25*sin(seconds*2.3+round*40.);
    vec3 hue=mix(mix(vec3(.72,.20,1.),vec3(1.,.28,.72),round),vec3(1.,.80,.97),step(.72,round));
    return vec4(min(hue*(.85+.6*along),1.),min(1.,along*1.25)*flick*power);
  }
  bool fin=shape==4;
  vec3 pearl=vec3(.62,.92,1.),flame=vec3(1.,.20,.05);
  float patchy=smoothstep(.48,.54,texture(grain,vec2(along*.062+.21,cos(round*6.2832)*.0075+.4)).r);
  vec3 hue=mix(pearl,flame,patchy*smoothstep(.0,.06,along));
  float rim=pow(max(0.,1.-abs(dot(normalize(n),v))),1.6);
  float w=fwidth(p.y);
  float line=mix(.62+.38*sin(p.y*7.+seconds*3.),.62,smoothstep(.12,.4,w));
  float glitch=step(.985,pick(vec2(floor(p.y*.7),floor(seconds*7.))));
  float a=(fin?.95*pow(max(0.,1.-along),1.25)*(.62+.38*sin(round*70.)):.42+.55*rim)*line*(1.-.7*glitch);
  if(fin)hue=mix(flame,pearl,smoothstep(.05,.55,along+.12*sin(round*23.)));
  float eyeAt=length(vec2((along-.075)*4.4,abs(abs(round-.5)-.25)*2.2-.10));
  hue*=smoothstep(.07,.10,eyeAt+(fin?1.:0.));
  float scale=.5+.5*sin(along*150.)*sin(round*75.);
  vec3 c=hue*(.75+.5*rim)+.16*scale*pearl*(1.-rim);
  return vec4(min(c,vec3(1.)),a*power*.92);
}
// Light caught by the rain on its way through it. Red carries strength: above a half it is cold, below it warm.
vec4 shaft(vec3 p){
  float across=1.-abs(albedo.g*2.-1.),along=albedo.b;
  bool cold=albedo.r>.5;
  float gain=cold?albedo.r*2.-1.:albedo.r*2.;
  float drift=.55+.9*texture(grain,vec2(dot(p.xz,vec2(.7,.7)),p.y)*.021+vec2(seconds*.0021,seconds*.0052)).r;
  float a=gain*across*across*(3.-2.*across)*(1.-along)*(1.-along)*drift;
  return vec4(cold?vec3(.72,.88,1.):vec3(1.,.62,.28),a*power);
}
`;

const water = `  if(n.y<.5)return depths(p,n);
  return mirrored(p,v,true);
`;
// The pavement is shaded just as the finer set shades its own, so nothing shows where one stops and the other starts.
const pavement = `${lightAt("ground")}vec4 slabs(vec3 p,vec3 v,vec3 n,vec3 base){
  vec4 map=texture(finishes,vec3(p.xz/1.3,${f(LAYERS.paving)}));
  base*=.62;
  vec2 s=(map.rg-.5)*1.1;
  n=normalize(n+vec3(s.x,0.,s.y));
  vec4 around=ground(p+n*.52);
  float soaked=smoothstep(.10,.52,around.a),pores=clamp((map.b-.5)/.4,0.,1.);
  // A film of water over most of it, standing deeper in broad hollows and along the joints.
  float level=texture(grain,p.xz*.0139+.6).r*.7+texture(grain,p.xz*.047+.2).r*.3-.34*(map.a-.4),pool=(.45*smoothstep(.22,.44,level)+.55*smoothstep(.47,.53,level))*soaked;
  base*=(.18+1.64*map.a*map.a+.55*map.a)*mix(1.,mix(1.,.34,pores),soaked)*(1.-.35*pool);
  float rough=max(.06,mix(map.b*mix(1.,mix(.42,.62,pores),soaked),.07,pool));
  n=normalize(mix(n,vec3(0.,1.,0.),pool));
  vec3 near=around.rgb+(p.y<.4?lamplight(p.xz)*power*.42:vec3(0.)),ambient=dome*(.22+.78*around.a)*(.72+.28*n.y),l=normalize(vec3(.8,1.,.25)),r=reflect(-v,n);
  vec3 c=base*(near+ambient)+skylight()*vec3(.27,.365,.425)*(base*max(dot(n,l),0.)*.8+glint(n,v,l,max(rough,.22),vec3(.04))*.55);
  vec3 seen=ground(p+r*(1.15+.9*(1.-rough))).rgb*(1.35-.5*rough)+mix(ambient*1.4,cloud(r),(1.-rough)*around.a);
  if(riding){
    float away=length(eye-p),unit=.76/max(.5,away*away)+.3/max(1.,away);
    vec2 side=vec2(-v.z,v.x)/max(length(v.xz),.001);
    float film_=1.-smoothstep(.07,.34,rough),steep=smoothstep(.25,.85,v.y);
    vec3 image=mirrorOf(vec2(-dot(n.xz,side),dot(n.xz,v.xz))*unit*.4,mix(.34,.06,film_)+.30*steep,unit,3)*(1.-.55*steep);
    seen=mix(seen,image*3.2,soaked*.8);
    c+=image*(.05+.80*fifth(1.-clamp(v.y,.02,1.)))*mix(.18,.85,film_)*soaked;
  }
  c+=seen*sheen(vec3(.04),rough,clamp(dot(n,v),.02,1.))*(soaked*.5+1.);
  return vec4(film(air(c,p,near)),1.);
}
`;
/** How far along the ship a point is, how far off her middle, and how high over her deck. */
const aboard = `
vec3 aboard(vec3 p){
  vec2 to=p.xz-vec2(${f(berth.x)},${f(berth.z)});
  return vec3(dot(to,vec2(${f(Math.cos(berth.heading))},${f(-Math.sin(berth.heading))})),p.y-3.,dot(to,vec2(${f(Math.sin(berth.heading))},${f(Math.cos(berth.heading))})));
}
// The lamps along her rails, and the floods under them that wash her side.
vec3 decklight(vec3 q,vec3 n){
  float along=mod(q.z+19.1,4.6)-2.3,rail=abs(q.x)-6.3;
  vec3 to=vec3(-rail,.8-q.y,-along);
  float far=dot(to,to),row=step(-17.2,q.z)*step(q.z,22.4);
  vec3 sum=vec3(1.,.60,.26)*1.35*row/(1.+.55*far)*(q.y>-.2?1.:.25);
  float wash=mod(q.z+26.,18.)-9.,down=-.25-q.y;
  if(down>0.)sum+=vec3(.62,.82,1.)*1.3*step(-21.5,q.z)*step(q.z,23.5)*exp(-wash*wash/(.5+1.3*down))*exp(-down*.42)*smoothstep(0.,.5,down);
  return sum;
}
`;
const plain = `  vec3 base=albedo*albedo;
  if(m==${materials.lamp}||m==${materials.neon}||m==${materials.paper}){
    vec3 c=base*mix(.06,2.6,power);
    return vec4(film(mirror?c:air(c,p,vec3(0.))),1.);
  }
  bool up=n.y>.7;
  // Everything else is a kit of plain parts: poured, pressed or painted, and all of it wet on top.
  vec4 around=field(p+n*2.);
  vec3 near=around.rgb;
  vec2 uv=abs(n.y)>.7?p.xz:abs(n.x)>.7?p.zy:p.xy;
  if(m!=${materials.concrete}&&abs(p.x-${f(berth.x)})<34.&&abs(p.z-${f(berth.z)})<34.){
    vec3 q=aboard(p);
    if(abs(q.x)<7.6&&abs(q.z)<33.){
      near+=decklight(q,n)*power;
      if(q.y<0.&&!up&&riding){
        // Plates in strakes, welded at staggered seams and dished a little between the frames behind them.
        vec2 plate=vec2(q.z/3.1+.5*mod(floor(q.y/1.08),2.),q.y/1.08),cell=abs(fract(plate)-.5),w=fwidth(plate)+.004;
        float seam=max(1.-smoothstep(.006,.006+w.x,.5-cell.x),1.-smoothstep(.014,.014+w.y,.5-cell.y));
        float own=pick(floor(plate));
        base*=(.66+.68*own)*(1.-.60*seam);
        vec3 fore=vec3(${f(Math.sin(berth.heading))},0.,${f(Math.cos(berth.heading))});
        n=normalize(n+(fore*sin(q.z*7.3)*.10+vec3(0.,1.,0.)*(.5-fract(plate.y))*.16)*smoothstep(1.,.2,w.x*6.));
        // Rust starts at a scupper and runs down, thinning as it goes, and the plates nearest the water wear a tide line.
        float lane=floor(q.z/1.9),at=abs(fract(q.z/1.9)-.3-.4*pick(vec2(lane,5.)))*1.9,reach_=1.+4.*pick(vec2(lane,11.));
        float run_=texture(grain,vec2(q.z*.21,q.y*.011)).r*.6+texture(grain,vec2(q.z*.57,q.y*.023)).r*.4;
        float streak=(1.-smoothstep(.04,.34+.3*run_,at))*(1.-smoothstep(0.,reach_,-q.y-.5))*step(q.y,-.5)*step(.35,pick(vec2(lane,3.)))*smoothstep(.28,.62,run_);
        float blooms=smoothstep(.66,.80,texture(grain,q.zy*vec2(.031,.047)).r)*.6,tide_=1.-smoothstep(.1,1.5,q.y+5.4+.6*run_);
        base=mix(base,mix(vec3(.16,.050,.016),vec3(.055,.020,.010),run_),clamp(streak*.85+blooms*.5,0.,.9));
        base=mix(base,vec3(.030,.040,.026),tide_*.7);
      }
    }
  }
  vec4 map=texture(finishes,vec3(uv/3.,m==${materials.plating}?${f(LAYERS.plating)}:${f(LAYERS.concrete)}));
  float run=texture(grain,vec2(uv.x*.071,uv.y*(up?.071:.0046)+.3)).r;
  if(m==${materials.steel}&&riding&&!up){
    float rib=uv.x*26.,seen=1.-smoothstep(.6,2.2,fwidth(rib));
    vec3 along=abs(n.x)>.7?vec3(0.,0.,1.):vec3(1.,0.,0.);
    n=normalize(n+along*clamp(sin(rib)*2.,-1.,1.)*.55*seen);
    base*=1.-.35*seen*smoothstep(.2,.9,-cos(rib));
  }
  vec3 ambient=dome*(.25+.75*around.a)*(.72+.28*n.y);
  vec3 c=base*(up?.34:.52)*(.25+1.3*map.a)*(1.-.5*smoothstep(.4,.85,run));
  c*=near*1.3+ambient*1.6+max(0.,dot(n,vec3(.613,.766,.192)))*(riding?.5:skylight())*vec3(.42,.56,.64);
  float nv=max(dot(n,v),.03),gloss=up?.35*smoothstep(.45,.62,run):.10;
  c+=(near*.6+cloud(reflect(-v,n))*(.2+.8*around.a))*gloss*(.10+.90*fifth(1.-nv))*(m==${materials.plating}?2.:1.);
  return vec4(film(air(c,p,near)),1.);
`;
const haze = `  if(m==${materials.beam})return shaft(p);
  if(m==${materials.rain}){
    float across=1.-pow(abs(albedo.g*2.-1.),2.);
    vec3 c=field(p).rgb*.9+dome*3.4+vec3(.035,.05,.06);
    return vec4(film(c),albedo.r*across*.36);
  }
  if(m==${materials.steam}){
    vec2 q=albedo.gb*2.-1.;
    float r=dot(q,q);
    vec2 flow=vec2(p.x-p.z*.8,p.y)+.06*q;
    float curl=texture(grain,flow*.034-vec2(0.,seconds*.011)).r*.55+texture(grain,flow*.079-vec2(seconds*.004,seconds*.027)).r*.45;
    vec4 lit=field(p);
    vec3 c=lit.rgb*.62+dome*(1.2+1.6*lit.a);
    return vec4(film(c),albedo.r*pow(max(0.,1.-r),1.6)*smoothstep(.16,.84,curl)*.46);
  }
  if(m==${materials.spark})return spark();
  return hologram(p,v,n);
`;
const base = supply + field + weather;

/** The city as a whole. The finer block inside it keeps the shader it was made for. */
export const citylight: ArtDirection = {
  sun: [0.8, 0.25],
  reflection: 4,
  softReflection: true,
  steady: true,
  prepass: true,
  blendAnimation: true,
  finishes: weathering,
  fragment: base + aboard + surface(plain),
  families: [
    { materials: [materials.paving], ground: true, fragment: base + gloss + polish + aboard + pavement + surface(`  if(n.y>.7)return slabs(p,v,n,albedo*albedo);
${plain}`) },
    { materials: [materials.flats, materials.offices], fragment: base + facade + surface("  return facade(p,v,n,m);\n") },
    { materials: [materials.advert], moving: true, fragment: base + carp + signs + surface("  return hoarding(p,v,n);\n") },
    { materials: [materials.street], fragment: base + wet + surface("  return mirrored(p,v,false);\n") },
    { materials: [materials.water], moving: true, fragment: base + wet + surface(water) },
    { materials: [materials.beam, materials.rain, materials.steam, materials.spark, materials.holo], fragment: base + lights + surface(haze) },
  ],
  mirrored: base + facade + carp + signs + aboard + surface(`  if(m==${materials.flats}||m==${materials.offices})return facade(p,v,n,m);
  if(m==${materials.advert})return hoarding(p,v,n);
${plain}`),
  sky: supply + weather + horizon,
  closeup: rainlight,
  post: `
vec3 finish(vec2 uv,vec3 c){
  float lod=log2(float(textureSize(picture,0).y));
  vec3 tight=max(vec3(0.),textureLod(picture,uv,lod-7.3).rgb-.36);
  vec3 wide=max(vec3(0.),textureLod(picture,uv,lod-5.3).rgb-.18);
  c=1.-(1.-c)*(1.-min(vec3(1.),.62*tight+.31*wide));
  // Graded like film: shadows lean to teal, lights to rose, with a little more contrast between them.
  float tone=dot(c,vec3(.3,.59,.11));
  c=mix(vec3(tone),c,1.02);
  c+=mix(vec3(-.016,-.002,.006),vec3(.016,-.004,.006),smoothstep(.10,.62,tone));
  c=max(vec3(0.),c-.028)/.972;
  c=mix(c,c*c*(3.-2.*c),.34);
  vec2 q=uv-.5;
  c*=1.-.42*dot(q,q)*(riding?1.3:.8);
  float dust=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  return c+.022*dust;
}`,
};
