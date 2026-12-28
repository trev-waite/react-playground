import { basePressure } from "./car";
import { airBoxes, airDims, blendCells, fieldRide, plateBox, velocityRange } from "./carField";
import { rearPaint } from "./materials";

// The two lifting surfaces' own induced velocity, tabulated in their sections.
export const washSize = [64, 40] as const;
export const washBoxes = [
  { x: -4.8, y: -0.03, width: 1.5, height: 0.78 },
  { x: -0.7, y: 0.25, width: 1.9, height: 1.2 },
] as const;
export const chordSamples = 48;
export const floorSamples = 48;

const regions = [
  "",
  "Front wing mainplane",
  "Front wing flap 1",
  "Front wing flap 2",
  "Front wing mainplane",
  "Front wing flap 1",
  "Front wing flap 2",
  "Rear wing mainplane",
  "Rear wing flap 1",
  "Rear wing flap 2",
  "Diveplane",
  "Floor",
  "Diffuser",
  "Front tyre",
  "Rear tyre",
  "Front endplate",
  "Nose",
  "Chassis",
  "Sidepod",
  "Engine cover",
  "Bargeboard",
  "Rear wing endplate",
] as const;
export const elementRows = 20;

type Shape = {
  // Front wing half-width, and its sweep and rise at even steps across it.
  half: number;
  sweep: number[];
  rise: number[];
  rearHalf: number;
  tyres: { x: number; height: number; radius: number }[];
  floor: { lead: number; kick: number; exit: number; step: number; wall: number; corner: number; cut: number };
  // Where the floor's slots begin at the cut and at the corner.
  slots: [number, number];
};

// Pressure coefficient at a point on the car. The bodywork flow comes from the
// solved 3D field, sampled just off the skin with its normal component removed.
// The wings add their induced velocity, and carry their own chordwise pressure.
// Expects rideAt(p) and a wingAt varying: chord, row and span loading.
export function surfacePressure({ half, sweep, rise, rearHalf, tyres, floor, slots }: Shape) {
  const n = sweep.length;
  const list = (values: number[]) => values.map(v => v.toFixed(5)).join(",");
  const [front, rear] = tyres as [Shape["tyres"][number], Shape["tyres"][number]];
  const f = (v: number) => {
    const text = Number.isInteger(v) ? v.toFixed(1) : String(v);
    return v < 0 ? `(${text})` : text;
  };
  const vec = (values: readonly number[]) => `vec${values.length}(${values.map(f).join(",")})`;
  const [whole, ...finer] = airBoxes as [(typeof airBoxes)[number], ...typeof airBoxes];
  const wash = washBoxes.map(b => `vec4(${f(b.x)},${f(b.y)},${f(b.width)},${f(b.height)})`);
  return `
uniform highp sampler3D airField;
uniform highp sampler2D wingField;
uniform highp sampler2D washField;
uniform float floorField[${floorSamples}];
uniform float solved;
uniform float rearCirculation;
in vec3 wingAt;
const float wingSweep[${n}]=float[${n}](${list(sweep)});
const float wingRise[${n}]=float[${n}](${list(rise)});
vec2 washAt(vec2 q,vec4 box,float layer){
  vec2 uv=(q-box.xy)/box.zw;
  vec2 edge=smoothstep(vec2(0.),vec2(.12),uv)*smoothstep(vec2(0.),vec2(.45,.2),1.-uv);
  uv=clamp(uv,vec2(.01),vec2(.99));
  return texture(washField,vec2(uv.x,(uv.y+layer)*.5)).xy*edge.x*edge.y;
}
// A place in one of the grids the air is kept in, held off the slices of the next.
vec4 airIn(vec3 q,vec3 start,vec3 spacing,vec3 dims,float layer){
  vec3 cell=clamp((q-start)/spacing,vec3(.5),dims-.5);
  return texture(airField,vec3(cell.xy,cell.z+layer)/${vec(airDims)});
}
// Five taps across the skin blend out the steps of a grid's cells.
vec4 airOver(vec3 p,vec3 n,float off,float reach,vec3 start,vec3 spacing,vec3 dims,float layer){
  vec3 side=normalize(cross(n,abs(n.y)<.9?vec3(0.,1.,0.):vec3(1.,0.,0.)))*reach,over=cross(n,side);
  vec4 air=vec4(0.);
  for(int tap=0;tap<5;tap++){
    vec3 at=p+n*off+(tap==1?side:tap==2?-side:tap==3?over:tap==4?-over:vec3(0.));
    air+=.2*airIn(vec3(at.xy,abs(at.z)),start,spacing,dims,layer);
  }
  return air;
}
// How much of a point's air a finer grid gives. It fades in over its rim, which the road and the centreline are not.
float airHold(vec3 q,vec3 start,vec3 spacing,vec3 dims){
  vec3 cell=(q-start)/spacing-.5;
  vec3 low=mix(cell,vec3(${f(blendCells)}),equal(start,vec3(0.))),high=dims-1.-cell;
  return clamp(min(min(min(low.x,low.y),low.z),min(min(high.x,high.y),high.z))/${f(blendCells)},0.,1.);
}
float surfaceCp(vec3 p,vec3 n,int k,float lift,out int region){
  float z=abs(p.z);
  if(p.z<0.)n.z=-n.z;
  float ground=rideAt(p);
  vec3 body=vec3(p.x,p.y-ground*lift,z);
  bool ahead=p.x< -1.7;
  if(wingAt.y>.5){
    int row=int(wingAt.y+.5);
    region=(row+1)/2;
    // Span loading scales suction, and never pushes pressure past stagnation.
    return min(texture(wingField,vec2(wingAt.x*${f((chordSamples - 1) / chordSamples)}+${f(0.5 / chordSamples)},(wingAt.y-.5)/${f(elementRows)})).r*wingAt.z,1.01);
  }
  if(k==${rearPaint}&&p.x>.1&&z>.3&&n.z>.3){
    // The endplate's creased face has its own fine map, which counts the rear wing's pull on the air outside it.
    region=21;
    vec2 at=clamp((body.xy-${vec(plateBox.start)})/${vec(plateBox.spacing)},vec2(.5),${vec(plateBox.dims)}-.5);
    vec3 v=texture(airField,vec3(at,${f(plateBox.layer + 0.5)})/${vec(airDims)}).xyz*${f(velocityRange[1])}+${f(velocityRange[0])};
    v+=rearCirculation*(texture(airField,vec3(at,${f(plateBox.layer + plateBox.sheets + 0.5)})/${vec(airDims)}).xyz*${f(velocityRange[1])}+${f(velocityRange[0])});
    return (1.-dot(v,v))*solved;
  }
  vec3 q=body+n*.024;
  vec3 skin=vec3(body.x,body.y+${f(fieldRide / 1000)}*lift,z);
  vec4 air=airOver(skin,n,.024,.03,${vec(whole.start)},${vec(whole.spacing)},${vec(whole.dims)},0.);
${finer
  .map(box => {
    const cell = Math.cbrt(box.spacing[0] * box.spacing[1] * box.spacing[2]);
    const place = [box.start, box.spacing, box.dims].map(vec).join(",");
    return `  {
    float hold=airHold(skin,${place});
    if(hold>0.)air=mix(air,airOver(skin,n,${f(+(0.9 * cell).toFixed(4))},${f(+cell.toFixed(4))},${place},${f(box.layer)}),hold);
  }`;
  })
  .join("\n")}
  vec3 v=air.xyz*${f(velocityRange[1])}+${f(velocityRange[0])};
  float s=min(q.z/${f(half)},1.)*${f(n - 1)};
  int i=int(min(s,${f(n - 2)}));
  vec2 shift=vec2(mix(wingSweep[i],wingSweep[i+1],s-float(i)),mix(wingRise[i],wingRise[i+1],s-float(i)));
  v.xy+=washAt(q.xy-shift,${wash[0]},0.)*exp(-max(0.,q.z-${f(half)})/.05);
  v.xy+=washAt(q.xy,${wash[1]},1.)*exp(-max(0.,q.z-${f(rearHalf)})/.05);
  v-=n*dot(v,n);
  float cp=1.-dot(v,v);
  // Sealed cavities hold still air near ambient pressure.
  cp*=smoothstep(.05,.3,air.a);
  vec2 hub=p.xy-(ahead?vec2(${f(front.x)},${f(front.height)}):vec2(${f(rear.x)},${f(rear.height)}));
  float radius=ahead?${f(front.radius)}:${f(rear.radius)};
  if(lift<.5&&length(hub)<radius*1.05){
    region=ahead?13:14;
    // A rolling tyre separates near its crown, leaving a low base pressure.
    cp=mix(cp,-.32,smoothstep(-.05,.4,hub.x/radius));
  }else{
    // Steep aft-facing skin sits in separated flow, without the recovery
    // an ideal fluid would show.
    cp=mix(cp,min(cp,${f(basePressure)}),smoothstep(.45,.8,n.x));
    region=ahead?(p.x< -3.63?(z>.6?15:16):p.x> -2.48&&z>.55&&body.y<.36?20:17):
      k==14?18:p.x>.02&&z>.5&&body.y>.3?21:19;
  }
  cp*=solved;
  float along=(p.x-${f(floor.lead)})/${f(+(floor.exit - floor.lead).toFixed(4))};
  bool flank=body.y<${f(floor.step - 0.004)};
  if(lift>.5&&(n.y< -.35||flank)&&body.y<${f(floor.step + 0.17)}&&along>0.&&along<=1.02&&z<.8){
    float t=clamp(along,0.,1.)*${f(floorSamples - 1)};
    int a=int(min(t,${f(floorSamples - 2)}));
    // Suction bleeds to ambient at the open floor edge.
    float seal=1.-.9*smoothstep(${f(floor.wall + 0.08)},.78,z);
    float under=mix(floorField[a],floorField[a+1],t-float(a))*seal;
    float inside=smoothstep(-.35,-.7,n.y)*(1.-smoothstep(${f(floor.step + 0.11)},${f(floor.step + 0.17)},body.y));
    if(flank)inside=1.;
    inside*=smoothstep(0.,.05,along);
    if(p.x>${f(floor.corner)})inside*=1.-smoothstep(${f(floor.wall)},${f(floor.wall + 0.03)},z);
    if(inside>.5)region=p.x>${f(floor.kick)}?12:11;
    // The slots behind the cut hold no suction.
    float root=mix(${f(slots[0])},${f(slots[1])},clamp((p.x-${f(floor.cut)})/${f(+(floor.corner - floor.cut).toFixed(4))},0.,1.));
    if(p.x>${f(floor.cut)})inside*=1.-smoothstep(root,root+.03,z);
    cp=mix(cp,under,inside);
  }
  return cp;
}
// Colour and contour coordinate. Suction spans a wider range than pressure.
float pressureScale(float cp){return cp<0.?-log2(1.-cp*2.)/log2(7.):min(cp,1.);}
float isobars(float cp){
  // Lines sit between levels, so near-ambient skin stays clean.
  float level=pressureScale(cp)*5.+.5;
  float width=fwidth(level);
  float line=1.-smoothstep(.55,1.25,abs(fract(level+.5)-.5)/max(width,1e-4));
  return line*(1.-smoothstep(.22,.5,width));
}
vec4 encodePressure(float cp,int region){
  float level=clamp((cp+16.)/32.,0.,1.)*65535.;
  return vec4(floor(level/256.)/255.,mod(level,256.)/255.,float(region)/255.,1.);
}`;
}
export function decodePressure([hi, lo, region]: Uint8Array) {
  return { cp: ((hi! * 256 + lo!) / 65535) * 32 - 16, region: regions[region!] ?? "" };
}
