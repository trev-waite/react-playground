import type { Finishes } from "./scene";

/** Layers of Nightshift's surface maps. */
export const LAYERS = { concrete: 0, asphalt: 1, steel: 2, brick: 3, paving: 4, plating: 5 } as const;

/**
 * Draws each material once, on the GPU, when its world loads. RG holds the surface's slope,
 * B its roughness and A its tone. Every lattice wraps at the tile's edge, so the maps repeat without a seam.
 */
export const weathering: Finishes = {
  size: 768,
  layers: 6,
  fragment: `#version 300 es
precision highp float;
uniform int layer;
uniform float size;
out vec4 result;
float hash(vec2 p){
  vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float value(vec2 p,vec2 wrap){
  vec2 i=floor(p),f=fract(p);
  f=f*f*f*(f*(f*6.-15.)+10.);
  float a=hash(mod(i,wrap)),b=hash(mod(i+vec2(1,0),wrap));
  float c=hash(mod(i+vec2(0,1),wrap)),d=hash(mod(i+1.,wrap));
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
float fbm(vec2 uv,vec2 cells){
  float sum=0.,gain=.5;
  for(int i=0;i<5;i++){
    sum+=gain*value(uv*cells+float(i)*17.,cells);
    cells*=2.;
    gain*=.5;
  }
  return sum/.97;
}
// Distance to the nearest stone, to the joint beside it, and that stone's own number.
vec3 stones(vec2 uv,float cells){
  vec2 p=uv*cells,id=floor(p);
  float first=9.,second=9.,own=0.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    vec2 cell=id+vec2(x,y),key=mod(cell,cells);
    vec2 at=cell+.14+.72*vec2(hash(key),hash(key+41.3));
    float d=length(p-at);
    if(d<first){second=first;first=d;own=hash(key+7.7);}
    else second=min(second,d);
  }
  return vec3(first,second-first,own);
}
float cracks(vec2 uv,float cells){
  vec2 bend=.05*vec2(fbm(uv,vec2(6.)),fbm(uv+.37,vec2(6.)));
  float line=stones(uv+bend,cells).y;
  return (1.-smoothstep(.0,.045,line))*smoothstep(.5,.68,fbm(uv+.61,vec2(4.)));
}
// Height, roughness and tone of one point.
vec3 concrete(vec2 uv){
  // Poured against boards: each leaves its own level, its grain and a thin raised joint.
  float board=uv.y*12.,row=floor(board),edge=min(fract(board),1.-fract(board));
  float level=hash(vec2(row,3.));
  float grain=fbm(vec2(uv.x+level,uv.y),vec2(5.,96.));
  float joint=1.-smoothstep(.0,.05,edge);
  vec3 bubble=stones(uv,46.);
  float pore=(1.-smoothstep(.1,.24,bubble.x))*step(.72,bubble.z);
  float broad=fbm(uv,vec2(3.)),fine=fbm(uv,vec2(40.));
  vec2 tie=abs(fract(uv*vec2(2.,3.)+.25)-.5)*vec2(1.5,1.);
  float hole=1.-smoothstep(.022,.03,length(tie));
  float split=cracks(uv,5.);
  float height=.5+.07*level+.09*grain+.05*joint+.07*fine-.3*pore-.5*hole-.3*split;
  float tone=.5+.42*(broad-.5)+.16*(level-.5)+.3*(fine-.5)+.2*(grain-.5)-.16*pore-.3*hole-.2*split;
  return vec3(height,.74+.24*(fine-.5)-.14*(broad-.5),tone);
}
vec3 asphalt(vec2 uv){
  vec3 big=stones(uv,44.),small=stones(uv+.31,92.);
  float chip=(1.-smoothstep(.2,.62,big.x))*step(.3,big.z);
  float grit=1.-smoothstep(.1,.6,small.x);
  float broad=fbm(uv,vec2(3.)),split=cracks(uv+.2,3.);
  float height=.3+.34*chip+.2*grit+.12*broad-.5*split;
  float tone=.3+.3*chip*big.z+.14*grit*small.z+.3*(broad-.5)-.16*split;
  return vec3(height,.86-.16*chip,tone);
}
vec3 steel(vec2 uv){
  // Pressed ribs under old paint. A tone below a half is rust.
  float rib=.5+.5*cos(uv.x*6.2831853*14.);
  rib=smoothstep(.16,.84,rib);
  float wear=fbm(uv,vec2(7.,4.)),fine=fbm(uv,vec2(52.));
  float run=fbm(uv,vec2(36.,2.));
  float lost=smoothstep(.57,.66,wear*.66+.22*fine+.2*run);
  float height=.62*rib-.05*lost+.06*fine*lost;
  return vec3(height,mix(.4+.2*fine,.9,lost),mix(.76+.26*(run-.5),.34+.24*(fine-.5),lost));
}
vec3 brick(vec2 uv){
  vec2 p=uv*vec2(8.,20.);
  p.x+=.5*mod(floor(p.y),2.);
  vec2 id=mod(floor(p),vec2(8.,20.)),f=fract(p);
  float fine=fbm(uv,vec2(48.)),broad=fbm(uv,vec2(3.));
  vec2 side=min(f,1.-f)*vec2(2.5,1.)+.035*(fine-.5);
  float face=smoothstep(.055,.13,min(side.x,side.y));
  float own=hash(id+.5);
  float chipped=smoothstep(.62,.7,fbm(uv+.17,vec2(22.)))*.5;
  float height=.2+face*(.56+.1*own-.2*chipped)+.12*fine;
  float tone=mix(.3+.2*fine,.42+.34*own+.3*(broad-.5)+.2*(fine-.5),face);
  return vec3(height,mix(.94,.6+.3*fine,face),tone);
}
vec3 paving(vec2 uv){
  vec2 p=uv*4.;
  p.x+=.5*mod(floor(p.y),2.);
  vec2 id=mod(floor(p),4.),f=fract(p);
  vec2 side=min(f,1.-f);
  float face=smoothstep(.008,.034,min(side.x,side.y));
  float fine=fbm(uv,vec2(64.)),broad=fbm(uv,vec2(4.)),own=hash(id+2.5);
  float pit=(1.-smoothstep(.1,.3,stones(uv,58.).x))*.3;
  float height=.16+face*(.6+.08*own)+.16*fine-pit*.3;
  float tone=mix(.18,.44+.22*(own-.5)+.4*(broad-.5)+.22*(fine-.5)-.2*pit,face);
  return vec3(height,.74+.3*(fine-.5),tone);
}
vec3 plating(vec2 uv){
  // Split the sheet again and again into smaller panels, each a touch proud of or behind its neighbor.
  vec2 lo=vec2(0.),hi=vec2(1.);
  float own=.5;
  for(int i=0;i<5;i++){
    vec2 span=hi-lo;
    bool wide=span.x>span.y*(.8+.5*own);
    float cut=.3+.4*hash(lo*37.+hi*11.+float(i));
    if(i>2&&own>.72)break;
    if(wide){float x=lo.x+span.x*cut;if(uv.x<x)hi.x=x;else lo.x=x;}
    else{float y=lo.y+span.y*cut;if(uv.y<y)hi.y=y;else lo.y=y;}
    own=hash(lo*53.+hi*29.);
  }
  vec2 d=min(uv-lo,hi-uv);
  float face=smoothstep(.0015,.006,min(d.x,d.y));
  vec2 bolt=abs(d-.014);
  float rivet=1.-smoothstep(.0028,.0045,length(bolt));
  float fine=fbm(uv,vec2(60.)),brush=fbm(uv,vec2(3.,140.)),broad=fbm(uv,vec2(4.));
  float height=.2+face*(.36+.3*own)+.2*rivet+.03*fine;
  float tone=mix(.2,.52+.26*(own-.5)+.24*(broad-.5)+.12*(brush-.5),face);
  return vec3(height,.38+.3*(broad-.3)+.2*(brush-.5)+.2*(1.-face),tone);
}
vec3 material(vec2 uv){
  uv=fract(uv);
  if(layer==0)return concrete(uv);
  if(layer==1)return asphalt(uv);
  if(layer==2)return steel(uv);
  if(layer==3)return brick(uv);
  if(layer==4)return paving(uv);
  return plating(uv);
}
void main(){
  vec2 uv=gl_FragCoord.xy/size;
  float e=1./size;
  vec3 here=material(uv);
  vec2 slope=here.x-vec2(material(uv+vec2(e,0.)).x,material(uv+vec2(0.,e)).x);
  result=vec4(clamp(.5+slope*2.2,0.,1.),here.yz);
}`,
};
