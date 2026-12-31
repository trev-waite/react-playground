import { DROPS, FLANK, HALF, REACH, SPIKES, TIP } from "./blob";

export const SKIN = 384;
export const GRID = 48;
export const BEADS = DROPS + 1;

export const liquid = `
struct Fluid {
  toward: vec3f, distance: f32,
  right: vec3f, bound: f32,
  up: vec3f, count: f32,
  window: vec4f,
  screen: vec4f,
  crop: vec4f,
  drop: vec3f, body: f32,
  reach: vec4f,
  egg: vec4f,
  modes: vec4f,
  pear: vec4f,
  crossTerms: vec4f,
  flow: vec4f,
  beads: array<vec4f, ${BEADS}>,
  spikes: array<vec4f, ${SPIKES}>,
}
@group(0) @binding(0) var<uniform> f: Fluid;
@group(0) @binding(1) var linear: sampler;
@group(0) @binding(2) var skin: texture_2d<f32>;
@group(0) @binding(3) var field: texture_3d<f32>;
@group(0) @binding(4) var pressure: texture_storage_3d<rgba16float, write>;
@group(0) @binding(5) var shape: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var shadow: texture_2d<f32>;
@group(0) @binding(7) var picture: texture_2d<f32>;
const halfBox=${HALF};
const pad=0.5-1.0/${SKIN}.0;
const cells=${GRID};
const span=3.6;

fn fold(n: vec3f)->vec2f {
  let u=n/dot(abs(n),vec3f(1));
  return 0.5+pad*select((1-abs(u.zx))*select(vec2f(-1),vec2f(1),u.xz>=vec2f(0)),u.xz,u.y>=0);
}
fn unfold(uv: vec2f)->vec3f {
  let p=(uv-0.5)/pad;
  let h=1-abs(p.x)-abs(p.y);
  let u=select((1-abs(p.yx))*select(vec2f(-1),vec2f(1),p>=vec2f(0)),p,h>=0);
  return normalize(vec3f(u.x,h,u.y));
}
fn surface(n: vec3f)->vec4f { return textureSampleLevel(skin,linear,fold(n),0); }

// Pressure and its time derivative travel through the volume bounded by the previous surface.
// Dry neighbours carry no flux. Magnetic normal stress follows the square of the dipole field.
fn difference(cell: vec3i, p: f32)->f32 {
  let other=textureLoad(field,cell,0);
  return other.z*(other.x-p);
}
@compute @workgroup_size(4,4,4)
fn propagate(@builtin(global_invocation_id) id: vec3u) {
  let cell=vec3i(id);
  let p=((vec3f(id)+0.5)/f32(cells)-0.5)*span;
  let r=length(p);
  if(r>f.bound){textureStore(pressure,cell,vec4f(0));return;}
  let n=p/r;
  let radius=max(f.body,surface(n).w);
  let liquid=smoothstep(-0.045,0.045,radius-r);
  if(liquid<=0){textureStore(pressure,cell,vec4f(0));return;}
  let old=textureLoad(field,cell,0);
  let laplace=difference(cell+vec3i(1,0,0),old.x)+difference(cell-vec3i(1,0,0),old.x)
             +difference(cell+vec3i(0,1,0),old.x)+difference(cell-vec3i(0,1,0),old.x)
             +difference(cell+vec3i(0,0,1),old.x)+difference(cell-vec3i(0,0,1),old.x);
  let offset=f.beads[0].xyz-f.drop;
  let d=p-offset;
  let r2=dot(d,d)+0.28;
  let axis=normalize(vec3f(0.19,1,0.12)+offset*0.28);
  let axial=dot(d,axis);
  let stress=f.flow.y*(3*axial*axial/r2-1)/(1+1.8*r2*r2*r2);
  let dt=f.flow.x;
  let speed=(old.y+dt*(0.14*laplace+0.055*(stress-old.x)))/(1+0.2*dt);
  textureStore(pressure,cell,vec4f(old.x+dt*speed,speed,liquid,0));
}
fn samplePressure(p: vec3f)->f32 {
  return textureSampleLevel(field,linear,p/span+0.5,0).x;
}

// The pressure gradient tilts the surface. The two capillary modes keep the large scale wobble volume-neutral.
@compute @workgroup_size(8,8)
fn deform(@builtin(global_invocation_id) id: vec3u) {
  let n=unfold((vec2f(id.xy)+0.5)/${SKIN}.0);
  var radius=f.body;
  var slope=vec3f(0);
  if(f.flow.z>0){
    for(var i=0;i<${SPIKES};i++){
      let spike=f.spikes[i];
      let turned=2-2*dot(n,spike.xyz);
      if(turned>0.8){continue;}
      let s=sqrt(max(0.,turned)+${TIP * TIP});
      let h=spike.w*exp((${TIP}-s)*${1 / FLANK});
      radius+=h;
      slope+=spike.xyz*(h*${1 / FLANK}/s);
    }
  }
  let s=sqrt(max(0.,2-2*dot(n,f.reach.xyz))+${REACH.tip ** 2});
  let h=f.reach.w*exp((${REACH.tip}-s)*${1 / REACH.flank});
  radius+=h;
  slope+=f.reach.xyz*(h*${1 / REACH.flank}/s);
  let q=n*n;
  let a=f.egg;
  let b=f.modes;
  let c=f.pear;
  let d=f.crossTerms;
  radius+=dot(a.xyz,q)+a.w*n.x*n.y+b.x*n.x*n.z+b.y*n.y*n.z;
  slope+=2*a.xyz*n+vec3f(a.w*n.y+b.x*n.z,a.w*n.x+b.y*n.z,b.x*n.x+b.y*n.y);
  radius+=dot(vec3f(b.zw,c.x),q*n)+dot(c.yzw,vec3f(q.x*n.y,q.x*n.z,q.y*n.x))
          +dot(d,vec4f(q.y*n.z,q.z*n.x,q.z*n.y,n.x*n.y*n.z));
  slope+=vec3f(3*b.z*q.x+2*c.y*n.x*n.y+2*c.z*n.x*n.z+c.w*q.y+d.y*q.z+d.w*n.y*n.z,
    3*b.w*q.y+c.y*q.x+2*c.w*n.y*n.x+2*d.x*n.y*n.z+d.z*q.z+d.w*n.x*n.z,
    3*c.x*q.z+c.z*q.x+d.x*q.y+2*d.y*n.z*n.x+2*d.z*n.z*n.y+d.w*n.x*n.y);
  let p=n*f.body*0.8;
  let step=span/f32(cells);
  let x=vec3f(step,0,0);
  let gradient=vec3f(samplePressure(p+x)-samplePressure(p-x),samplePressure(p+x.yxz)-samplePressure(p-x.yxz),samplePressure(p+x.yzx)-samplePressure(p-x.yzx))/(2*step);
  let load=samplePressure(p);
  let summit=radius-f.body;
  let pressureScale=0.036+summit*0.17;
  radius+=pressureScale*load;
  slope=slope*(1+0.17*load)+pressureScale*gradient*f.body*0.8;
  slope-=n*dot(slope,n);
  textureStore(shape,id.xy,vec4f(normalize(n*radius-slope),radius));
}

fn seen(p: vec3f, window: vec4f)->vec4f {
  let depth=f.distance-dot(p,f.toward);
  let at=vec2f(dot(p,f.right),dot(p,f.up))*window.xy;
  return vec4f(at+window.zw*depth,(0.5+(depth-f.distance)/12)*depth,depth);
}
struct Face {
  @builtin(position) clip: vec4f,
  @location(0) point: vec3f,
  @location(1) @interpolate(flat) index: i32,
}
@vertex fn body(@location(0) way: vec3f)->Face {
  var drawn=vec3f(0);
  if(f.flow.z>0){
    for(var i=0;i<${SPIKES};i++){
      let spike=f.spikes[i];
      let cosine=dot(way,spike.xyz);
      if(cosine>0.7){drawn+=(spike.xyz-way*cosine)*exp((cosine-1)*22)*min(1.,spike.w*4);}
    }
  }
  let n=normalize(way+drawn*0.55);
  let point=f.drop+n*surface(n).w;
  return Face(seen(point,f.window),point,-1);
}
@vertex fn bead(@location(0) way: vec3f,@builtin(instance_index) i:u32)->Face {
  let p=f.beads[i].xyz+way*f.beads[i].w;
  return Face(seen(p,f.window),p,i32(i));
}

fn panel(p:vec2f, extent:vec2f, soft:vec2f)->f32 {
  let d=(1-smoothstep(extent-soft,extent+soft,abs(p)))*min(vec2f(1),extent*1.4/soft);
  return d.x*d.y;
}
fn studio(p:vec3f, ray:vec3f, rough:f32)->vec3f {
  let back=-normalize(vec3f(f.toward.x,0,f.toward.z));
  let side=dot(ray,f.right);
  let ahead=dot(ray,back);
  var light=vec3f(0.044,0.052,0.067)+vec3f(0.40,0.43,0.48)*exp(-7*abs(ray.y+0.03));
  if(ray.y< -0.02){
    let at=p.xz+ray.xz*((-halfBox-p.y)/ray.y);
    let off=at-f.drop.xz;
    let floorLight=0.8/(1+dot(at,at)*0.06)*(1-0.86*exp(-dot(off,off)*0.42));
    light=mix(light,vec3f(0.98,0.99,1)*floorLight,smoothstep(0.02,0.16,-ray.y));
  }else if(ray.y>0.02){
    let far=(6.5-p.y)/ray.y;
    let hit=p+ray*far;
    let q=vec2f(dot(hit,f.right),dot(hit,back)-2.4);
    let box=panel(q,vec2f(3.4,2.2),vec2f(0.22+rough*far));
    let offset=q-vec2f(0.5,0.3);
    light+=box*vec3f(33,33.6,34.5)*(0.26+0.74*exp(-0.16*dot(offset,offset)));
  }
  let rise=ray.y/max(length(vec2f(side,ahead)),0.001);
  let left=atan2(ahead+0.12*abs(side),-side);
  let right=atan2(ahead+0.12*abs(side),side);
  light+=panel(vec2f(left-0.42,rise-0.55),vec2f(0.13,0.85),vec2f(0.03,0.25)+rough)*vec3f(27,29,32)*(1-0.45*smoothstep(-0.3,1.4,rise));
  light+=panel(vec2f(right-0.2,rise-0.5),vec2f(0.055,0.7),vec2f(0.02,0.2)+rough)*vec3f(27,24.5,21);
  light+=panel(vec2f(left+0.95,rise+0.32),vec2f(0.5,0.09),vec2f(0.2,0.05)+rough)*vec3f(4.6,4.9,5.6);
  let bounce=panel(vec2f(right+0.67,rise-0.16),vec2f(0.38,0.93),vec2f(0.21,0.32)+rough);
  light+=vec3f(1.4,1.64,1.94)*bounce*exp(-2.3*abs(right+0.42));
  light+=vec3f(5.9,6.5,7.4)*panel(vec2f(left-1.22,rise-0.2),vec2f(0.065,0.52),vec2f(0.04,0.23)+rough);
  return light;
}
fn expose(rgb:vec3f)->vec3f {
  let c=rgb*0.92;
  return pow(saturate(c*(c+0.022)/(c*(c*0.94+0.42)+0.075)),vec3f(1./2.2));
}
fn mirror(facing:f32)->vec3f {
  return mix(vec3f(0.055,0.0535,0.0525),vec3f(1),pow(1-saturate(facing),5));
}
fn above(p:vec3f)->f32 {
  let r=max(0.0001,length(p));
  return r-surface(p/r).w;
}
// How far along a ray from the liquid's skin it meets the liquid again, or 0. It marches only within the sphere round it all.
fn meet(point:vec3f,ray:vec3f,most:f32,steps:i32)->f32 {
  let along=-dot(point,ray);
  let disc=f.bound*f.bound-dot(point,point)+along*along;
  if(disc<=0){return 0;}
  let exit=min(most,along+sqrt(disc));
  var far=max(0.035,along-sqrt(disc));
  var was=0.;
  var before=0.01;
  for(var i=0;i<steps && far<exit;i++){
    let depth=above(point+ray*far);
    if(depth< -0.004){return mix(was,far,before/(before-depth));}
    before=max(depth,0.001);
    was=far;
    far+=clamp(depth*0.7,0.03,0.3);
  }
  return 0;
}
fn mirrored(p:vec3f,ray:vec3f,rough:f32,skip:i32)->vec3f {
  var nearest=1e3;
  var which=-1;
  for(var i=0;i<i32(f.count);i++){
    let other=f.beads[i];
    if(i==skip || other.w<=0){continue;}
    let to=other.xyz-p;
    let along=dot(to,ray);
    if(along<=0){continue;}
    let past=other.w*other.w-dot(to,to)+along*along;
    if(past<=0){continue;}
    let at=along-sqrt(past);
    if(at>0 && at<nearest){ nearest=at; which=i; }
  }
  let far=meet(p-f.drop,ray,nearest,16);
  if(far>0){
    let q=p-f.drop+ray*far;
    let normal=normalize(surface(normalize(q)).xyz);
    let second=reflect(ray,normal);
    let kept=mirror(max(0.05,-dot(ray,normal)));
    // A second bounce shows the tips across a valley in one another's flanks.
    let again=meet(q,second,1e3,9);
    if(again>0){
      let r=q+second*again;
      let last=normalize(surface(normalize(r)).xyz);
      return studio(f.drop+r,reflect(second,last),rough*3+0.1)*kept*mirror(max(0.05,-dot(second,last)));
    }
    return studio(f.drop+q,second,rough*2+0.06)*kept*smoothstep(-0.05,0.12,above(q+second*0.3));
  }
  if(which<0){return studio(p,ray,rough);}
  let q=p+ray*nearest;
  let normal=normalize(q-f.beads[which].xyz);
  return studio(q,reflect(ray,normal),rough*3+0.05)*select(mirror(-dot(ray,normal)),vec3f(0.55,0.56,0.58),which==0);
}
@fragment fn light(face:Face)->@location(0) vec4f {
  let p=face.point;
  let v=normalize(f.toward*f.distance-p);
  var n:vec3f;
  if(face.index<0){n=normalize(surface(normalize(p-f.drop)).xyz);}
  else{n=normalize(p-f.beads[face.index].xyz);}
  let dx=dpdx(n);
  let dy=dpdy(n);
  let rough=min(0.6,1.08*sqrt(dot(dx,dx)+dot(dy,dy)));
  n=normalize(n+v*max(0.,0.13-dot(n,v)));
  let ray=reflect(-v,n);
  let c=mirrored(p,ray,rough,face.index);
  if(face.index==0){return vec4f(expose(c*vec3f(0.60,0.61,0.63)+0.02),1);}
  let edge=mirror(dot(n,v));
  let film=vec3f(0.0012,0.001,0.0009);
  return vec4f(expose(c*edge+film),1);
}

@vertex fn shade(@location(0) way: vec3f,@builtin(instance_index) i:u32)->@builtin(position) vec4f {
  var point:vec3f;
  if(i==0){point=f.drop+way*surface(way).w;}
  else{point=f.beads[i-1].xyz+way*f.beads[i-1].w;}
  let at=point.xz+normalize(f.toward.xz)*(0.1*(point.y+halfBox));
  return vec4f(at/halfBox,0,1);
}
@fragment fn mask()->@location(0) vec4f {return vec4f(1);}

struct Tile { @builtin(position) clip:vec4f, @location(0) uv:vec2f }
@vertex fn floorTile(@builtin(vertex_index) i:u32)->Tile {
  let uv=vec2f(f32(i&1u),f32(i>>1u));
  let at=(uv*2-1)*halfBox;
  return Tile(seen(vec3f(at.x,-halfBox,at.y),f.screen),uv);
}
// The red and green channels integrate two light sizes over the same silhouette.
@group(0) @binding(8) var blurred: texture_storage_2d<rgba8unorm, write>;
fn soften(cell: vec2i, axis: vec2i, horizontal: bool) {
  var sum=vec2f(0);
  var weights=vec2f(0);
  for(var i=-34;i<=34;i++){
    let sample=textureLoad(shadow,clamp(cell+i*axis,vec2i(0),vec2i(textureDimensions(shadow))-1),0);
    let weight=exp(-f32(i*i)*vec2f(0.03,0.0034));
    weights+=weight;
    sum+=weight*select(sample.rg,sample.rr,horizontal);
  }
  textureStore(blurred,cell,vec4f(sum/weights,0,1));
}
@compute @workgroup_size(8,8)
fn horizontal(@builtin(global_invocation_id) id:vec3u){ soften(vec2i(id.xy),vec2i(1,0),true); }
@compute @workgroup_size(8,8)
fn vertical(@builtin(global_invocation_id) id:vec3u){ soften(vec2i(id.xy),vec2i(0,1),false); }
@fragment fn floorShade(tile:Tile)->@location(0) vec4f {
  let uv=vec2f(tile.uv.x,1-tile.uv.y);
  let distance=abs(uv-0.5)*2;
  let edge=1-smoothstep(vec2f(0.72),vec2f(1),distance);
  let dark=dot(vec2f(0.19,0.33),textureSampleLevel(shadow,linear,uv,0).rg)*edge.x*edge.y;
  return vec4f(vec3f(0.03,0.034,0.05)*dark,dark);
}
@vertex fn lay(@builtin(vertex_index) i:u32)->Tile {
  let uv=vec2f(f32(i&1u),f32(i>>1u));
  return Tile(vec4f(uv*2-1,0,1),vec2f(uv.x,1-uv.y)*f.crop.xy);
}
@fragment fn pictureColor(tile:Tile)->@location(0) vec4f {
  return textureSampleLevel(picture,linear,tile.uv,0);
}
`;
