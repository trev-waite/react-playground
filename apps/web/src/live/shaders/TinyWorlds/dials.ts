import { board, dials, on, type Panel, pod, screen, strip } from "./interior";
import { blueprint, EDGE } from "./metropolis";

/** One square of the sheet everything is printed on, and how many pixels of it a dial's radius takes. */
const CELL = 512;
const R = 250;
export const GLYPHS = "0123456789NR- ";

const round = ([x, y, r]: readonly [number, number, number]): Panel => ({ ...board, at: on(board, x, y, 0.0015), half: [r, r] });
export const FACES = {
  clock: 5,
  screen: 6,
  list: [
    ...dials.map((dial, id) => ({ id, panel: round(dial) })),
    { id: 5, panel: { ...pod, at: on(pod, 0, 0, 0.0015), half: [0.0305, 0.0305] as const } },
    { id: 6, panel: { ...screen, at: on(screen, 0, 0, 0) } },
    { id: 7, panel: strip },
  ],
} as const;

type Scale = { from: number; to: number; step: number; minor: number; label: (v: number) => string; name: string; unit: string; hot?: number; size?: number };
const scales: readonly Scale[] = [
  { from: 40, to: 140, step: 20, minor: 4, label: String, name: "COIL", unit: "°C", hot: 118, size: 62 },
  { from: 0, to: 700, step: 100, minor: 5, label: v => String(v / 100), name: "ALT", unit: "m×100", size: 66 },
  { from: 0, to: 10, step: 1, minor: 5, label: String, name: "", unit: "1/min × 1000", hot: 8.4, size: 64 },
  { from: 0, to: 500, step: 50, minor: 5, label: v => (v % 100 ? "" : String(v)), name: "", unit: "km/h", size: 58 },
  { from: 0, to: 100, step: 25, minor: 5, label: String, name: "LIFT", unit: "%", hot: 88, size: 62 },
];
const START = Math.PI * 0.75, SWEEP = Math.PI * 1.5;

/** Everything printed: red holds white ink, green orange ink, blue what is only faintly lit. */
export function art() {
  const canvas = document.createElementNS("http://www.w3.org/1999/xhtml", "canvas") as HTMLCanvasElement;
  canvas.width = CELL * 4;
  canvas.height = CELL * 2;
  const c = canvas.getContext("2d")!;
  c.fillStyle = "#000";
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.globalCompositeOperation = "lighter";
  c.textAlign = "center";
  c.textBaseline = "middle";
  const family = `"DIN Alternate", "Bahnschrift", "Helvetica Neue", Arial, sans-serif`;
  c.font = `600 100px ${family}`;
  // Every device has its own letters. Wide ones are set smaller, so numbers never run into each other.
  const fit = Math.min(1, 520 / c.measureText("0123456789").width);
  const font = (size: number, weight = 600) => (c.font = `${weight} ${size * fit}px ${family}`);
  const tick = (a: number, from: number, to: number, wide: number, color: string) => {
    c.strokeStyle = color;
    c.lineWidth = wide;
    c.beginPath();
    c.moveTo(Math.cos(a) * from, Math.sin(a) * from);
    c.lineTo(Math.cos(a) * to, Math.sin(a) * to);
    c.stroke();
  };
  for (const [i, { from, to, step, minor, label, name, unit, hot = Infinity, size = 60 }] of scales.entries()) {
    c.save();
    c.translate(CELL * (i % 4) + CELL / 2, CELL * Math.floor(i / 4) + CELL / 2);
    const at = (v: number) => START + (SWEEP * (v - from)) / (to - from), count = Math.round(((to - from) / step) * minor);
    for (let n = 0; n <= count; n++) {
      const v = from + (n * step) / minor, major = n % minor === 0;
      tick(at(v), major ? R * 0.80 : R * 0.885, R * 0.955, major ? 8 : 4, v >= hot ? "#0f0" : major ? "#f00" : "#b00");
    }
    c.lineWidth = 2.5;
    c.strokeStyle = "#700";
    c.beginPath();
    c.arc(0, 0, R * 0.965, START, START + SWEEP);
    c.stroke();
    if (Number.isFinite(hot)) {
      c.strokeStyle = "#0f0";
      c.lineWidth = 12;
      c.beginPath();
      c.arc(0, 0, R * 0.935, at(hot), START + SWEEP);
      c.stroke();
    }
    font(size);
    for (let v = from; v <= to; v += step) {
      c.fillStyle = v >= hot ? "#0f0" : "#f00";
      c.fillText(label(v), Math.cos(at(v)) * R * 0.635, Math.sin(at(v)) * R * 0.635 + 3);
    }
    font(32, 600);
    c.fillStyle = "#c00";
    if (i === 2) c.fillText(unit, 0, -R * 0.33);
    else {
      font(36, 600);
      // In the gap under the hub, where no needle ever points.
      c.fillText(name || unit, 0, R * 0.46);
      font(40, 600);
      if (name) c.fillText(unit, 0, R * 0.65);
    }
    // Rings turned into the face catch the light.
    c.strokeStyle = "#006";
    for (let q = 0.1; q < 0.52; q += 0.035) {
      c.lineWidth = 2;
      c.beginPath();
      c.arc(0, 0, R * q, 0, Math.PI * 2);
      c.stroke();
    }
    c.restore();
  }
  // The clock on the dash.
  c.save();
  c.translate(CELL * 1.5, CELL * 1.5);
  for (let n = 0; n < 60; n++) tick((Math.PI * n) / 30, n % 5 ? R * 0.87 : R * 0.76, R * 0.95, n % 5 ? 4 : 11, n % 15 ? "#f00" : "#0f0");
  font(66);
  c.fillStyle = "#f00";
  for (const n of [3, 6, 9, 12]) c.fillText(String(n), Math.cos((Math.PI * (n - 3)) / 6) * R * 0.56, Math.sin((Math.PI * (n - 3)) / 6) * R * 0.56);
  c.restore();
  // Figures for the displays, in a row.
  font(118, 600);
  c.fillStyle = "#f00";
  for (const [i, glyph] of [...GLYPHS].entries()) c.fillText(glyph, CELL * 2 + 72 * i + 36, CELL + 64);
  font(36, 600);
  for (const [i, word] of ["ALT", "HDG", "AHEAD", "DISTRICT 07", "HOVER", "CITY", "SPORT", "RAIN", "km/h", "m"].entries()) c.fillText(word, CELL * 2 + 200 * (i % 5) + 100, CELL + 170 + 64 * Math.floor(i / 5));
  return canvas;
}

/** The city from above, by how high it is built. */
export const PLAN = 256;
export function plan() {
  const out = new Uint8Array(PLAN * PLAN), at = (v: number) => Math.round(((v + EDGE) / (2 * EDGE)) * PLAN);
  for (const { x0, x1, z0, z1, top, base = 0 } of blueprint)
    // Masts and kiosks are too small to read on the map.
    if (base < 20 && Math.min(x1 - x0, z1 - z0) > 3.5)
      for (let z = Math.max(0, at(z0)); z < Math.min(PLAN, at(z1)); z++) for (let x = Math.max(0, at(x0)); x < Math.min(PLAN, at(x1)); x++) out[z * PLAN + x] = Math.max(out[z * PLAN + x]!, Math.min(255, 24 + top));
  return out;
}

/** GLSL: the color of a face at a point from -1 to 1, before its cover of glass. `slide` is how far the eye's line drifts sideways per length of depth. */
export const faces = `
uniform sampler2D print;
uniform sampler2D map;
uniform float needles[5];
uniform int digits[4];
uniform int readout[6];
uniform vec4 whereabouts;
uniform vec4 attitude;
const vec3 WHITE=vec3(1.,.90,.76),HOT=vec3(1.,.17,.03),ICE=vec3(.30,.86,1.);
vec3 inked(vec2 cell,vec2 p){
  return texture(print,(cell+.5+vec2(p.x,p.y)*${((R / CELL) * 1).toFixed(5)}*vec2(1.,-1.))/vec2(4.,2.)).rgb;
}
float glyph(int which,vec2 p){
  float lod=log2(max(1.,fwidth(p.y)*118.));
  if(abs(p.x)>.47||abs(p.y)>.5)return 0.;
  vec2 at=vec2(${CELL * 2}.+72.*float(which)+36.+p.x*72.,${CELL}.+64.-p.y*118.);
  return textureLod(print,at/vec2(${CELL * 4}.,${CELL * 2}.),lod).r;
}
float word(int which,vec2 p){
  float lod=log2(max(1.,fwidth(p.y)*56.));
  if(abs(p.x)>.5||abs(p.y)>.5)return 0.;
  vec2 at=vec2(${CELL * 2}.+200.*float(which%5)+100.+p.x*200.,${CELL}.+170.+64.*float(which/5)-p.y*56.);
  return textureLod(print,at/vec2(${CELL * 4}.,${CELL * 2}.),lod).r;
}
// A tapered needle from a little behind the hub to its tip, pointing along +x.
float needle(vec2 p,float from,float to,float w0,float w1,float soft){
  float k=clamp((p.x-from)/(to-from),0.,1.);
  vec2 q=vec2(p.x-clamp(p.x,from,to),p.y);
  return 1.-smoothstep(-soft,soft,length(q)-mix(w0,w1,k));
}
vec3 dial(int id,vec2 uv,vec2 slide,float size){
  vec2 cell=vec2(float(id&3),float(id>>2));
  float r=length(uv),soft=fwidth(r)+.002;
  vec3 ink=inked(cell,uv);
  // Black, finely turned, and lit from behind through the print.
  vec3 c=vec3(.0035,.0038,.0042)*(1.+.8*ink.b)+(WHITE*ink.r*ink.r*.62+HOT*ink.g*ink.g*.95)*(.78+.34*smoothstep(1.,.1,length(uv-vec2(0.,-.35))));
  c+=WHITE*.010*smoothstep(.55,1.,r)*(1.-smoothstep(.97,1.,r));
  if(id==2){
    // A window in the rev counter for the speed and the gear.
    vec2 p=uv-vec2(0.,-.50);
    float pane=max(abs(p.x)-.25,abs(p.y)-.135);
    c=mix(c,vec3(.002,.003,.004),1.-smoothstep(0.,soft,pane))+WHITE*.05*(1.-smoothstep(soft,2.*soft,abs(pane)));
    for(int i=0;i<3;i++)c+=ICE*.95*glyph(digits[i],(p-vec2(-.145+.145*float(i),0.))/vec2(.145,.245));
  }
  float a=-2.35619-clamp(needles[id],0.,1.02)*4.71239+6.2831853;
  vec2 dir=vec2(cos(a),sin(a));
  // The needle stands off the face, with its shadow under it.
  vec2 up=uv-slide*.0042/size,under=uv-slide*.001/size-vec2(.030,-.050);
  vec2 q=vec2(dot(up,dir),dot(up,vec2(-dir.y,dir.x))),s=vec2(dot(under,dir),dot(under,vec2(-dir.y,dir.x)));
  c*=1.-.9*needle(s,id==2?.0:-.16,.84,.040,.018,.05);
  float n=needle(q,id==2?.0:-.17,.86,.030,.011,soft);
  c=mix(c,HOT*(.75+.35*smoothstep(0.,.8,q.x)),n);
  c+=HOT*.05*exp(-abs(q.y)*16.)*step(0.,q.x)*step(q.x,.86);
  float hub=length(up),size_=id==2?.19:.16;
  c=mix(c,vec3(.010,.011,.012)+vec3(.05)*smoothstep(.12,.155,hub)*(.5+.5*up.y/.16),1.-smoothstep(size_-soft,size_+soft,hub));
  // The gear stands on the hub of the rev counter.
  if(id==2)c+=WHITE*.9*glyph(digits[3],up/vec2(.15,.26));
  // The face lies deep in its throat, so the rim throws a shade from above.
  return c*(1.-.8*smoothstep(.93,1.,r))*(1.-.55*smoothstep(.72,1.,r)*smoothstep(-.1,.9,uv.y))+WHITE*.0035*(1.-smoothstep(.0,.9,length(uv-vec2(0.,-.2))));
}
vec3 clock(vec2 uv,vec2 slide){
  vec3 ink=inked(vec2(1.,1.),uv),c=vec3(.004)+WHITE*ink.r*ink.r*.5+HOT*ink.g*ink.g*.7;
  float soft=fwidth(length(uv))+.002;
  vec2 up=uv-slide*.10;
  float time=running+2530.;
  vec3 angle=6.2831853*vec3(fract(time/43200.+.9),fract(time/3600.),fract(floor(time*5.)/300.));
  for(int i=0;i<3;i++){
    float a=i==0?angle.x:i==1?angle.y:angle.z;
    vec2 dir=vec2(sin(a),cos(a)),q=vec2(dot(up,dir),dot(up,vec2(-dir.y,dir.x)));
    float n=i==0?needle(q,-.1,.5,.045,.03,soft):i==1?needle(q,-.1,.78,.034,.02,soft):needle(q,-.22,.86,.012,.008,soft);
    c=mix(c,i==2?HOT:WHITE*.8,n);
  }
  return mix(c,vec3(.03),1.-smoothstep(.07-soft,.07+soft,length(up)));
}
// The city from above with the car in the middle and its nose up, and the horizon beside it.
vec3 display(vec2 uv){
  vec2 p=uv*vec2(.130,.052)/.052;
  float line=fwidth(p.y);
  vec3 c=vec3(.0016,.0035,.0045);
  if(p.x<.72){
    vec2 q=(p-vec2(-.95,-.28))*46.;
    float s=sin(whereabouts.w),o=cos(whereabouts.w);
    vec2 w=whereabouts.xz+vec2(-o,s)*q.x+vec2(s,o)*q.y;
    vec2 at=w/${(2 * EDGE).toFixed(1)}+.5;
    bool in_=all(lessThan(abs(at-.5),vec2(.5)));
    float e=1./${PLAN}.,h=in_?texture(map,at).r*255.-24.:-24.;
    float wall=in_?max(abs(texture(map,at+vec2(e*.7,0.)).r-texture(map,at-vec2(e*.7,0.)).r),abs(texture(map,at+vec2(0.,e*.7)).r-texture(map,at-vec2(0.,e*.7)).r)):0.;
    float built=smoothstep(2.,7.,h),over=smoothstep(-3.,3.,h-whereabouts.y);
    vec3 block=mix(vec3(.006,.030,.038),vec3(.020,.060,.072),over);
    c=mix(c,block*(.55+.45*smoothstep(0.,120.,h)),built);
    c+=mix(ICE*.16,mix(ICE,WHITE,.35)*.42,over)*smoothstep(.02,.16,wall)*(.10+.90*smoothstep(15.,19.,h));
    vec2 grid=abs(fract(w/25.)-.5)*25.;
    c+=ICE*.035*(1.-built)*(1.-smoothstep(.0,.25+line*25.,min(grid.x,grid.y)));
    if(!in_)c=vec3(.0016,.0035,.0045)+ICE*.02*step(.5,fract((w.x+w.y)*.1));
    float r=length(q);
    c+=ICE*.10*(1.-smoothstep(.15,.15+line*60.,abs(mod(r+12.,24.)-12.)))*step(6.,r)*step(r,60.);
    // Where the car will be over the next second, then the car.
    float ahead=step(0.,q.y)*step(q.y,2.+whereabouts.y*0.+34.*(.2+attitude.z+attitude.w));
    c+=HOT*1.1*ahead*(1.-smoothstep(.25,.25+line*40.,abs(q.x)))*step(.4,fract(q.y*.25));
    float arrow=max(abs(q.x)*1.8+q.y*.9-2.8,-q.y-2.4+abs(q.x)*.5);
    c=mix(c,vec3(1.,.95,.85),1.-smoothstep(0.,line*50.,arrow));
  }else{
    vec2 q=p-vec2(1.62,.30);
    // A ball that holds the horizon.
    float s=sin(attitude.x),o=cos(attitude.x);
    vec2 h=vec2(q.x*o-q.y*s,q.x*s+q.y*o);
    float level=h.y+attitude.y*1.6,r=length(q);
    vec3 ball=level>0.?vec3(.012,.060,.078):vec3(.050,.020,.008);
    ball+=vec3(1.,.92,.8)*.75*(1.-smoothstep(line*.6,line*1.6,abs(level)));
    float rung=abs(fract(level*5.+.5)-.5)/5.;
    ball+=vec3(.6,.75,.8)*.35*(1.-smoothstep(line*.4,line*1.4,rung))*step(abs(h.x),.16)*step(.05,abs(level));
    float in_=1.-smoothstep(.54-line,.54+line,r);
    c=mix(c,ball,in_)+ICE*.35*(1.-smoothstep(line*.5,line*1.5,abs(r-.56)));
    float wing=min(abs(q.y)+max(0.,abs(abs(q.x)-.30)-.14),length(q)-.012);
    c=mix(c,HOT*1.3,1.-smoothstep(line*.9,line*2.,wing));
    for(int i=0;i<3;i++){
      c+=WHITE*.7*glyph(readout[i],(p-vec2(1.05+.13*float(i),-.76))/vec2(.145,.25));
      c+=ICE*.7*glyph(readout[3+i],(p-vec2(1.92+.13*float(i),-.76))/vec2(.145,.25));
    }
    c+=WHITE*.34*word(0,(p-vec2(1.18,-.47))/vec2(.60,.17))+ICE*.34*word(1,(p-vec2(2.05,-.47))/vec2(.60,.17));
  }
  c+=ICE*.10*(1.-smoothstep(line*.5,line*1.5,abs(p.x-.72)));
  // A plate under the name of the place keeps the map off it.
  float plate=max(abs(p.x+2.02)-.44,abs(p.y-.84)-.13);
  c=mix(c,vec3(.0016,.0035,.0045),1.-smoothstep(0.,line,plate));
  c+=WHITE*.34*word(3,(p-vec2(-2.02,.84))/vec2(.74,.20));
  vec2 edge=vec2(2.5,1.)-abs(p);
  return c*smoothstep(0.,.03,min(edge.x,edge.y));
}
vec4 face_(int id,vec2 uv,vec2 slide){
  if(id<5)return dot(uv,uv)>1.?vec4(0.):vec4(dial(id,uv,slide,id==2?.0578:id==1||id==3?.0425:.0365),1.);
  if(id==${5})return dot(uv,uv)>1.?vec4(0.):vec4(clock(uv,slide),1.);
  if(id==7){
    // The modes, the one in use lit.
    vec2 p=vec2(uv.x*2.,(uv.y-.525)/.475),b=vec2(uv.x*2.,(uv.y+.475)/.475);
    vec3 c=vec3(.0012,.0016,.002);
    for(int i=0;i<4;i++){
      vec2 q=p-vec2(-1.47+.98*float(i),0.);
      bool on_=i==(attitude.w>.05?2:whereabouts.w>9.?0:1);
      float box=max(abs(q.x)-.43,abs(q.y)-.62),line=fwidth(q.y);
      c+=(on_?HOT*.5:ICE*.06)*(1.-smoothstep(line*.5,line*1.6,abs(box)));
      c+=(on_?HOT*.9+WHITE*.3:ICE*.34)*word(4+i,(q)/vec2(.95,.56));
    }
    // Warmth for either seat, and the fan between them.
    for(int i=0;i<4;i++)c+=WHITE*.42*glyph(i==0?2:i==1?1:i==2?1:9,(b-vec2(i<2?-1.52+.17*float(i):1.34+.17*float(i-2),.16))/vec2(.17,.78));
    float fine=fwidth(b.y),bar=floor((b.x+.56)/.16),tall_=.22+.13*bar;
    if(bar>=0.&&bar<7.){
      vec2 q=vec2(fract((b.x+.56)/.16)-.5,b.y+.25);
      c+=(bar<4.?ICE*.42:ICE*.05)*step(abs(q.x),.26)*smoothstep(-fine,fine,q.y)*(1.-smoothstep(tall_-fine,tall_+fine,q.y));
    }
    float side_=abs(abs(b.x)-1.43);
    c+=mix(ICE,HOT,smoothstep(1.0,1.86,abs(b.x)))*.30*step(side_,.42)*(1.-smoothstep(.02,.02+fine*1.5,abs(b.y+.55)));
    c+=ICE*.05*step(abs(b.x),1.9)*(1.-smoothstep(fine*.5,fine*1.5,abs(b.y-.95)));
    return vec4(c,1.);
  }
  return vec4(display(uv),1.);
}`;
