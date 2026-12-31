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

const HEAD = `
const HALF = ${HALF}.0;
@vertex fn triangle(@builtin(vertex_index) i:u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2-1,0,1);
}
`;

/** Where the sun has just gone down, and how the sky is laid out flat: finer near the shore, where it is looked at most. */
const DUSK = `
const SUN=vec2f(.42,-.907);
const TURN=6.2831853;
`;

const NOISE = `
fn hash(point: vec3f) -> f32 { var p=fract(point*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
fn noise(p: vec3f) -> f32 {
  let i=floor(p); var f=p-i; f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3f(1,0,0)),f.x),mix(hash(i+vec3f(0,1,0)),hash(i+vec3f(1,1,0)),f.x),f.y),
    mix(mix(hash(i+vec3f(0,0,1)),hash(i+vec3f(1,0,1)),f.x),mix(hash(i+vec3f(0,1,1)),hash(i+1.),f.x),f.y),f.z);
}
`;

/** The whole sky as it is seen from the middle of the water, drawn once, a strip at a time. */
export const SKY_FRAGMENT = `${HEAD}${DUSK}${NOISE}
@group(0) @binding(0) var<uniform> size: vec2f;
fn drifts(point: vec3f, octaves: i32) -> f32 {
  var p=point;
  var sum=0.; var weight=.5;
  for(var i=0;i<octaves;i++){ sum+=weight*noise(p); p=p.yzx*2.03+vec3f(7.3,1.7,4.1); weight*=.52; }
  return sum;
}
fn between(h: f32, a: vec3f, b: vec3f, c: vec3f, d: vec3f, e: vec3f) -> vec3f {
  if(h<.07){ return mix(a,b,h/.07); }
  if(h<.2){ return mix(b,c,(h-.07)/.13); }
  if(h<.45){ return mix(c,d,(h-.2)/.25); }
  return mix(d,e,min(1.,(h-.45)/.5));
}
// A broken sheet of small clouds, by where in it a line of sight passes.
fn sheet(p: vec2f, octaves: i32) -> f32 {
  let bent=p+.5*vec2f(drifts(vec3f(p*1.3,3.),3),drifts(vec3f(p*1.3,9.),3));
  let gaps=smoothstep(.33,.56,drifts(vec3f(p*.55+11.,1.),3));
  let puffs=drifts(vec3f(bent.x*3.4,bent.y*5.2,5.),octaves);
  return smoothstep(.66,1.,puffs+gaps*.42)*gaps;
}
@fragment fn paint(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let uv=pixel.xy/size;
  let compass=uv.x*TURN; let high=uv.y*uv.y*1.5707963;
  let level=vec2f(sin(compass),cos(compass));
  let d=vec3f(level.x*cos(high),sin(high),level.y*cos(high));
  let sunward=dot(level,SUN); let warm=smoothstep(-.55,.95,sunward);
  let sun=normalize(vec3f(SUN.x,-.02,SUN.y));
  let near=max(0.,dot(d,sun));
  // Away from the sun the earth's own shadow stands up as a grey band, with the last pink light over it.
  let cool=between(d.y,vec3f(.55,.545,.65),vec3f(.66,.58,.67),vec3f(.80,.64,.68),vec3f(.68,.63,.74),vec3f(.39,.445,.615));
  let fire=between(d.y,vec3f(1.,.74,.40),vec3f(.99,.64,.40),vec3f(.92,.57,.48),vec3f(.78,.62,.68),vec3f(.405,.467,.65));
  var c=mix(cool,fire,warm);
  c+=vec3f(.20,.17,.10)*pow(near,14.)+vec3f(.25,.24,.17)*pow(near,130.);

  // High thin ice cloud, combed out by the wind and curling at its ends.
  var far=d.xz/(d.y+.16);
  far+=.55*vec2f(drifts(vec3f(far*.9,2.),3),drifts(vec3f(far*.9,6.),3));
  let combed=mat2x2f(.88,.47,-.47,.88)*far;
  var wisps=drifts(vec3f(combed.x*1.1,combed.y*3.6,11.),6)*(.55+.9*drifts(vec3f(far*.8,15.),2));
  wisps=smoothstep(.30,.72,wisps)*smoothstep(.05,.3,d.y);
  c=mix(c,mix(vec3f(.72,.62,.72),vec3f(.98,.73,.62),warm),wisps*.34);

  // The sheet, lit from under and from the sun's side: rosy where it is thin, slate where it is thick.
  let place=d.xz/(d.y+.07)*1.25;
  let thick=sheet(place,6);
  if(thick>.001){
    let beside=sheet(place+SUN*.07,5);
    let lit=clamp(.55+1.5*(thick-beside),0.,1.);
    let shade=mix(vec3f(.47,.44,.56),vec3f(.60,.42,.47),warm); let glow=mix(vec3f(.86,.67,.70),vec3f(1.,.70,.45),warm);
    var cloud=mix(shade,glow,lit*mix(1.,.55,thick));
    cloud+=vec3f(.16,.11,.04)*pow(near,9.)*lit;
    c=mix(c,cloud,thick*.9*smoothstep(.02,.12,d.y));
  }

  // Long low banks beyond the shore, dark against the glow, with bright lower edges.
  let along=vec3f(level*2.6,0.);
  let bank=drifts(along+vec3f(0.,0.,d.y*30.),5); let under=drifts(along+vec3f(0.,0.,d.y*30.-.35),4);
  let low=smoothstep(.50,.68,bank)*smoothstep(.012,.05,d.y)*(1.-smoothstep(.10,.27,d.y));
  let bar=mix(vec3f(.55,.50,.60),vec3f(.67,.42,.43),warm)+vec3f(.42,.27,.08)*warm*smoothstep(.02,.16,bank-under);
  c=mix(c,bar,low*.72);
  return vec4f(saturate(c),1.);
}`;

/** How high things stand round the shore, in shares of `TALLEST` metres: hills far off, then woods, then the reeds along the bank. */
const TALLEST = "32.";
export const SHORE_FRAGMENT = `${HEAD}${DUSK}${NOISE}
// Round crowns side by side, \`many\` places for one all the way round.
fn crowns(compass: f32, many: f32, seed: f32) -> f32 {
  let x=compass*many; let cell=floor(x); var top=0.;
  for(var i=-1.;i<=1.;i+=1.){
    let at=fract((cell+i)/many)*many; let wide=.45+.5*hash(vec3f(at,seed,1.)); let off=(x-cell-i-hash(vec3f(at,seed,2.)))/wide;
    top=max(top,(.45+.55*hash(vec3f(at,seed,3.)))*sqrt(max(0.,1.-off*off)));
  }
  return top;
}
@fragment fn paint(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let compass=pixel.x/${SHORE}.*TURN;
  let level=vec2f(sin(compass),cos(compass));
  var hills=0.; var woods=0.; var reeds=0.; var weight=.5; var fine=2.4;
  for(var i=0;i<6;i++){ hills+=weight*noise(vec3f(level*fine,1.+f32(i))); fine*=2.1; weight*=.42; }
  let copse=smoothstep(.25,.8,noise(vec3f(level*6.,20.))); let leaves=noise(vec3f(level*300.,31.))*.6+noise(vec3f(level*610.,33.))*.4;
  let trees=max(crowns(compass/TURN,64.,1.)*(.35+.65*copse),max(crowns(compass/TURN,117.,5.)*(.3+.5*copse),crowns(compass/TURN,211.,9.)*.36));
  woods=1.2+11.5*trees+2.*leaves*(.3+trees);
  let beds=noise(vec3f(level*19.,40.));
  reeds=.7+1.7*beds+1.9*noise(vec3f(level*560.,43.))*beds;
  return vec4f(vec3f(6.+23.*hills,woods,reeds)/${TALLEST},1.);
}`;

/** Which way the water leans, from ripples of several sizes, on a patch that meets itself at its edges. */
export const RIPPLES_FRAGMENT = `${HEAD}${NOISE}
fn tiled(p: vec2f, cells: f32, seed: f32) -> f32 {
  let i=floor(p); var f=p-i; f=f*f*(3.-2.*f);
  let a=hash(vec3f((fract((i)/cells)*cells),seed)); let b=hash(vec3f((fract((i+vec2f(1.,0.))/cells)*cells),seed)); let c=hash(vec3f((fract((i+vec2f(0.,1.))/cells)*cells),seed)); let d=hash(vec3f((fract((i+1.)/cells)*cells),seed));
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
fn height(p: vec2f) -> f32 {
  var sum=0.; var weight=1.; var cells=9.;
  for(var i=0;i<4;i++){
    let seed=f32(i)*7.+3.;
    let bent=p*cells+.6*vec2f(tiled(p*cells,cells,seed+1.),tiled(p*cells,cells,seed+2.));
    sum+=weight*tiled(bent,cells,seed);
    cells*=2.; weight*=.44;
  }
  return sum;
}
@fragment fn paint(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let p=pixel.xy/${RIPPLES}.;
  let e=1./${RIPPLES}.; let here=height(p);
  return vec4f(vec2f(height(p+vec2f(e,0.)),height(p+vec2f(0.,e)))*22.-here*22.+.5,0.,1.);
}`;

/** The camera's rays through the box, and what is painted on the inside of it. */
const EVENING = `${DUSK}
struct Camera { right: vec3f, time: f32, up: vec3f, share: f32, toward: vec3f, distance: f32, center: vec2f, scale: f32, count: f32, pixels: vec2f }
@group(0) @binding(0) var<uniform> cam: Camera;
@group(0) @binding(1) var sky: texture_2d<f32>;
@group(0) @binding(2) var shore: texture_2d<f32>;
@group(0) @binding(3) var ripples: texture_2d<f32>;
@group(0) @binding(4) var linear: sampler;
@group(0) @binding(5) var repeatSampler: sampler;
/** The evening at a place on the box's sides, \`grain\` metres to a pixel there. */
fn evening(e: vec3f, grain: f32) -> vec3f {
  let high=max(0.,e.y+HALF); let out_=1.18*max(abs(e.x),abs(e.z));
  let level=normalize(e.xz);
  let compass=atan2(level.x,level.y)/TURN;
  var c=textureSampleLevel(sky,linear,vec2f(compass,sqrt(atan2(high,out_)/1.5707963)),0.).rgb;
  if(high>${TALLEST}){ return c; }
  let warm=smoothstep(-.5,1.,dot(level,SUN)); let soft=grain*.7+.04;
  let mist=mix(vec3f(.70,.63,.71),vec3f(1.,.77,.52),warm); let tops=textureSampleLevel(shore,linear,vec2f(compass,.5),0.).rgb*${TALLEST};
  // Each is darker for being nearer.
  c=mix(c,mix(mix(vec3f(.55,.51,.62),vec3f(.80,.55,.48),warm),mist,.55*exp(-high*.08)),.78*(1.-smoothstep(tops.x-soft,tops.x+soft,high)));
  c=mix(c,mix(mix(vec3f(.31,.29,.39),vec3f(.42,.27,.30),warm),mist,.60*exp(-high*.28)),.94*(1.-smoothstep(tops.y-soft,tops.y+soft,high)));
  c=mix(c,mix(vec3f(.20,.18,.25),vec3f(.27,.18,.21),warm),.92*(1.-smoothstep(tops.z-soft,tops.z+soft,high)));
  return c+vec3f(.13,.085,.035)*warm*warm*exp(-high*.085);
}
/** Where a ray inside the box comes out of it. */
fn leaving(origin: vec3f, d: vec3f) -> vec3f {
  let to=(sign(d)*HALF-origin)/d;
  return origin+d*min(to.x,min(to.y,to.z));
}
`;

/** Fills the box with the evening: sky and shore on its far sides, and still water for its floor. */
export const BOX_FRAGMENT = `${HEAD}${EVENING}
// How the water leans, from two sets of ripples that drift through each other. Those too small to be seen from here even out.
fn lean(p: vec2f, grain: f32) -> vec2f {
  let lod=log2(max(1.,grain*${RIPPLES}./38.));
  let a=textureSampleLevel(ripples,repeatSampler,p/38.+cam.time*vec2f(.0055,.0032),lod).rg; let b=textureSampleLevel(ripples,repeatSampler,vec2f(p.y,-p.x)/23.+cam.time*vec2f(-.0061,.0070),lod+.72).rg;
  return (a+b-1.)*.046;
}
@fragment fn paint(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let center=cam.center;
  let toward=cam.toward;
  let right=cam.right;
  let up=cam.up;
  let scale=cam.scale;
  let distant=cam.distance;
  let screen=vec2f(pixel.x,cam.pixels.y-pixel.y);
  let q=(screen-center)/scale;
  let eye=toward*distant; var d=right*q.x+up*q.y-toward;
  d+=select(vec3f(0.),vec3f(1.),d==vec3f(0.))*1e-6;
  let a=(-HALF-eye)/d; let b=(HALF-eye)/d; let first=min(a,b); let last=max(a,b);
  let enters=max(first.x,max(first.y,first.z)); let leaves=min(last.x,min(last.y,last.z));
  let through=leaves-enters; let edge=clamp(through/max(fwidth(through),1e-3)+.5,0.,1.);
  if(through<=0.){ return vec4f(0.); }
  let e=eye+d*leaves;
  let grain=leaves/scale;
  var c:vec3f;
  if(d.y<0.&&last.y<=min(last.x,last.z)){
    let way=normalize(d);
    let across=grain/max(.05,-way.y);
    let slope=lean(e.xz,across*.6);
    let n=normalize(vec3f(-slope.x,1.,-slope.y)); var r=reflect(way,n);
    r.y=max(r.y,.004);
    let far=leaving(vec3f(e.x,-HALF,e.z)*.9999,r+select(vec3f(0.),vec3f(1.),r==vec3f(0.))*1e-6);
    // What it mirrors is drawn out up and down by ripples too small to see.
    let smear=.5+.012*length(far-e);
    c=.4*evening(far,grain+.2)+.3*evening(far+vec3f(0.,smear,0.),grain+.3)+.3*evening(vec3f(far.x,max(-HALF,far.y-smear),far.z),grain+.3);
    let facing=1.-abs(way.y); let given=mix(.56,.94,pow(facing,4.));
    c=mix(mix(vec3f(.22,.245,.36),vec3f(.35,.255,.30),smoothstep(-.6,1.,dot(normalize(e.xz+1e-3),SUN))),c,given);
    // Mist lies on the water under the far bank.
    let bank=min(HALF-abs(e.x),HALF-abs(e.z));
    c=mix(c,evening(vec3f(e.x,-HALF+5.,e.z),grain+2.),.35*exp(-bank*.10)*step(0.,dot(e.xz,-toward.xz)));
  }else{ c=evening(e,grain); }
  let speck=fract(52.982919*fract(dot(pixel.xy,vec2f(.06711056,.00583715))))-.5;
  return vec4f(c+speck/200.,1.)*edge;
}`;

export const FILTER = `${HEAD}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var filtering: sampler;

@fragment fn paint(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  return textureSampleLevel(source, filtering, pixel.xy * 2 / vec2f(textureDimensions(source)), 0);
}`;
