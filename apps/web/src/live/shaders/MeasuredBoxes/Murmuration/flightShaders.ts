import { MINDED, STEP } from "./flock";
import { HALF, LARGER, STROKES } from "./shaders";

const bird = `
struct Bird {
  position: vec3f, own: f32,
  velocity: vec3f, bank: f32,
  spin: vec3f, since: f32,
  alarm: vec2f, spare: vec2f,
}
const dt = ${STEP};
`;

export const GRID = 52;

// Each cell holds the first bird in a linked list. Zero ends a list, so links are one-based.
export const flight = bird + `
struct Weather { hunter: vec3f, time: f32, chase: vec3f, force: f32, gap: vec4f, up: vec4f }
@group(0) @binding(0) var<storage,read> flock: array<Bird>;
@group(0) @binding(1) var<storage,read_write> heads: array<atomic<u32>>;
@group(0) @binding(2) var<storage,read_write> links: array<u32>;
@group(0) @binding(3) var<storage,read_write> moved: array<Bird>;
@group(0) @binding(4) var<uniform> w: Weather;
const cells = ${GRID};
fn room(p: vec3f) -> vec3i {
  return clamp(vec3i(floor(p / 4.0)) + vec3i(cells/2), vec3i(1), vec3i(cells-2));
}
fn index(c: vec3i) -> i32 { return c.x + cells*(c.y + cells*c.z); }

@compute @workgroup_size(64)
fn sort(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&flock)) { return; }
  links[id.x] = atomicExchange(&heads[index(room(flock[id.x].position))], id.x+1u);
}

@compute @workgroup_size(64)
fn fly(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&flock)) { return; }
  var b = flock[i];
  let p = b.position;
  let v = b.velocity;
  let cell = room(p);
  // Keep the seven closest in registers. The low 13 bits break distance ties by bird index.
  var first=vec4u(0xffffffffu);
  var last=vec4u(0xffffffffu);
  var n = 0;
  for(var k=0; k<27; k++) {
    let at = cell + vec3i(k%3,k/3%3,k/9)-vec3i(1);
    var link = atomicLoad(&heads[index(at)]);
    while(link != 0u) {
      let j = link-1u;
      link = links[j];
      if(j == i) { continue; }
      let d = flock[j].position-p;
      let r = dot(d,d);
      let key=(bitcast<u32>(r)&0xffffe000u)|j;
      if(key>=last.z){continue;}
      let shifted=vec4u(first.w,last.xyz);
      last=min(last,max(shifted,vec4u(key)));
      first=min(first,max(vec4u(0u,first.xyz),vec4u(key)));
      n=min(n+1,${MINDED});
    }
  }
  var a = vec3f(0);
  var turn = vec3f(0);
  var alarm = vec2f(0);
  var seen = 0.0;
  for(var k=0; k<n; k++){
    var key=first[k%4];
    if(k>=4){key=last[k-4];}
    let other=flock[key&8191u];
    let d=other.position-p;
    let r=sqrt(dot(d,d)+0.01);
    let push=select(0.8*min(4.0,r-3.5),-34.0*(1.0-r/3.5),r<3.5);
    a+=d*(push/r)+(other.velocity-v)*1.5;
    turn+=other.spin;
    if(other.since>0.05 && other.since<0.3){alarm+=other.alarm; seen+=1.0;}
  }
  let weight=1.0/f32(max(n,1));
  a*=2.4*weight;
  let t=w.time;
  let home=vec3f(26*sin(t*0.171)+9*sin(t*0.43),12+12*sin(t*0.127+1),26*cos(t*0.143)+9*sin(t*0.37+2));
  a+=(home-p)*vec3f(0.15,0.28,0.15);
  a+=1.9*sin(p.zxx*vec3f(0.052,0.06,0.047)+t*vec3f(0.61,0.53,-0.57));
  a+=vec3f(1.1,0.9,1.1)*sin(p.yzy*vec3f(0.11,0.075,0.1)+t*vec3f(-0.47,-0.71,0.5));
  let seed = b.own*123.4+t;
  a+=(fract(sin(seed*vec3f(39,71,113))*4317.0)-0.5)*vec3f(7,5,7);
  a-=sign(p)*max(abs(p)-vec3f(68,54,68),vec3f(0))*3.8;
  let above=dot(p-w.gap.xyz,w.up.xyz);
  a+=w.up.xyz*sign(above)*1.8*w.force*max(0.0,1.0-abs(above)/30.0);
  b.since+=dt;
  var haste=0.0;
  let delta=p-w.hunter;
  let far=length(delta)+0.1;
  if(far<24.0){
    let aside=delta-w.chase*(dot(delta,w.chase)/dot(w.chase,w.chase));
    haste=pow(1.0-far/24.0,1.5);
    a+=aside*vec3f(1,0.8,1)*(300.0*haste/(length(aside)+0.5));
    if(b.since>1.9){b.since=0; b.alarm=vec2f(1,sign(aside.x*v.z-aside.z*v.x));}
  }
  if(seen>=2 && b.since>1.9 && alarm.x*0.982>0.3*seen){
    b.since=0; b.alarm=vec2f(alarm.x*0.995/seen,select(-1.0,1.0,alarm.y>=0));
  }
  let speed=length(v);
  let f=v/speed;
  let spin=b.spin+(turn*weight-b.spin)*(1-exp(-7.5*dt))+(cross(f,a)/speed-b.spin)*(1-exp(-4.2*dt));
  b.spin=spin*min(1.0,2.6*(1+1.6*haste)/max(length(spin),0.001));
  let burst=0.24*w.force;
  let kept=speed+(clamp(dot(a,f)*0.35,-6.0,12.0)+(11+burst+b.own*1.6+haste*22-speed)*1.6)*dt;
  b.velocity=normalize((v+cross(b.spin,v)*dt)*vec3f(1,1-0.9*dt,1))*clamp(kept,6.0,26.0);
  b.position+=b.velocity*dt;
  let roll=b.alarm.x*b.alarm.y*1.9*sin(3.14159*min(1.0,b.since/0.62));
  b.bank=mix(b.bank,atan(b.spin.y*speed/9.8)+roll,1-exp(-dt/0.13));
  moved[i]=b;
}`;

export const wings = bird + `
struct Camera { right: vec3f, time: f32, up: vec3f, share: f32, toward: vec3f, distance: f32, center: vec2f, scale: f32, count: f32, pixels: vec2f, dpr: f32, hunter: vec4f, speed: vec4f }
@group(0) @binding(0) var<storage,read> flock: array<Bird>;
@group(0) @binding(1) var<uniform> cam: Camera;
struct Stroke {
 @builtin(position) position: vec4f,
 @location(0) across: vec2f,
 @location(1) shape: vec3f,
 @location(2) ink: vec4f,
}
const halfBox = ${HALF}.0;
fn project(point: vec3f, mirror: bool) -> vec3f {
  var p=point;
  if(mirror){ p.y=-2*halfBox-p.y; }
  let z=cam.distance-dot(p,cam.toward);
  return vec3f(cam.center+vec2f(dot(p,cam.right),dot(p,cam.up))*cam.scale/z,z);
}
@vertex fn vertex(@builtin(vertex_index) vertexId:u32, @builtin(instance_index) instance:u32) -> Stroke {
  let count=u32(cam.count);
  let hunter=instance>=2u*count;
  let reflected=instance<count || instance==2u*count;
  var b=flock[instance%count];
  if(hunter){
    b.position=cam.hunter.xyz;
    b.velocity=cam.speed.xyz;
    b.bank=cam.speed.w;
    b.own=-1.1;
    b.alarm=vec2f(0);
  }
  var p=b.position-b.velocity*((1-cam.share)*dt);
  var out:Stroke;
  if(reflected) {
    let eye=cam.toward*cam.distance;
    let ray=vec3f(p.x,-2*halfBox-p.y,p.z)-eye;
    let hit=eye.xz+ray.xz*((-halfBox-eye.y)/ray.y);
    if(eye.y < -halfBox || max(abs(hit.x),abs(hit.y))>halfBox){out.position=vec4f(2,2,0,1);return out;}
    p.y+=sin(hit.x*0.7+cam.time*1.7)*sin(hit.y*0.55-cam.time*1.3)*0.9;
  }
  let part=vertexId/6u;
  let corner=vertexId%6u;
  let zoom=${LARGER}.0*select(1.0,8.0*cam.hunter.w,hunter);
  let f=normalize(b.velocity);
  let side=normalize(cross(f,vec3f(0,1,0)));
  let over=cross(side,f);
  let wing=side*cos(b.bank)-over*sin(b.bank);
  let back=over*cos(b.bank)+side*sin(b.bank);
  var a=p-f*0.115*zoom;
  var end=p+f*0.105*zoom;
  var wa=(wing*0.056+back*0.024)*zoom;
  var wb=wa;
  let body=part==${STROKES - 1}u;
  if(!body){
    let beat=(cam.time*(9+3*b.own)+b.own*40)*6.2832;
    let escape=b.alarm.x*(1-smoothstep(0.1,0.85,b.since));
    let flap=max(select(escape,1.0,hunter),smoothstep(-0.35,0.25,sin(cam.time*(1.1+b.own)+b.own*90)));
    // Flex the primaries and sweep them back on the recovery stroke.
    let recover=max(0.0,cos(beat))*flap;
    let lift=sin(beat)*(0.62+0.18*escape)*flap+0.14;
    let bend=lift+sin(beat-0.9)*0.5*flap-0.08;
    let hand=select(-wing,wing,part%2u==0u);
    a=p+f*0.03*zoom;
    end=a+((hand*cos(lift)+back*sin(lift))*0.085+f*0.022)*zoom;
    wa=f*0.088*zoom; wb=f*0.074*zoom;
    if(part>=2u){
      a=end;end=a+((hand*cos(bend)+back*sin(bend))*(0.125-0.029*recover)-f*(0.088+0.041*recover))*zoom;
      wa=wb;wb=f*0.006*zoom;
    }
  }
  let start=project(a,reflected);
  let finish=project(end,reflected);
  let path=finish.xy-start.xy;
  let len=length(path);
  let along=select(vec2f(1,0),path/len,len>0.001);
  let across=vec2f(-along.y,along.x);
  let widths=0.5*abs(vec2f(dot(project(a+wa,reflected).xy-start.xy,across),dot(project(end+wb,reflected).xy-finish.xy,across)));
  let drawn=max(len,1.0);
  out.shape=vec3f(widths,select(drawn,-drawn,body));
  let reach=max(0.5,max(widths.x,widths.y))+0.75;
  out.across=vec2f(select(-reach,reach,corner==2u||corner==3u||corner==5u),select(-0.75,drawn+0.75,corner==1u||corner>3u));
  let far=clamp((start.z-cam.distance)/halfBox*0.5+0.5,0.0,1.0);
  let cover=max(len/drawn,select(0.0,0.4,body));
  out.ink=vec4f(mix(vec3f(0.06,0.05,0.08),vec3f(0.62,0.48,0.46),0.012+0.32*far*far),cover*select(0.99,0.49,reflected)*(1-0.19*far*far));
  out.position=vec4f((start.xy+along*out.across.y+across*out.across.x)/cam.pixels*2-1,0,1);
  return out;
}
@fragment fn fragment(in:Stroke)->@location(0) vec4f {
  let len=abs(in.shape.z);
  let t=clamp(in.across.y/len,0.0,1.0);
  var wide=mix(in.shape.x,in.shape.y,t);
  if(in.shape.z<0){wide*=select(sqrt(max(0.0,1-(t-0.62)*(t-0.62)*6.9)),0.5+t*0.5/0.62,t<0.62);}
  let drawn=max(wide,0.5);
  let alpha=in.ink.a*wide/drawn*clamp(drawn+0.5-abs(in.across.x),0.0,1.0)*clamp(in.across.y+0.5,0.0,1.0)*clamp(len+0.5-in.across.y,0.0,1.0);
  return vec4f(in.ink.rgb*alpha,alpha);
}

struct Wire {
  @builtin(position) position: vec4f,
  @location(0) look: vec3f,
}
@vertex fn wire(@builtin(vertex_index) i:u32, @location(0) ends:vec4f, @location(1) look:vec4f) -> Wire {
  let a=ends.xy*cam.dpr;
  let b=ends.zw*cam.dpr;
  let way=(b-a)/max(length(b-a),0.0001);
  let t=f32(i&1u);
  let width=0.5*look.w*max(cam.dpr,1.0);
  let across=(f32(i>>1u)*2-1)*(width+1);
  let p=mix(a,b,t)+way*(t-0.5)+vec2f(-way.y,way.x)*across;
  return Wire(vec4f((p+cam.center)/cam.pixels*2-1,0,1),vec3f(across,width,mix(look.y,look.z,t)));
}
@fragment fn ink(in:Wire)->@location(0) vec4f {
  let alpha=clamp(in.look.y+0.5-abs(in.look.x),0.0,1.0)*min(1.0,in.look.z);
  return vec4f(0.1,0.09,0.14,1.0)*alpha;
}`;
