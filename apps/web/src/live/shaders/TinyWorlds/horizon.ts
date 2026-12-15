import type { Mesh } from "./mesh";

const halfWidth = 20.8;
const panelHeight = 10.4;
const baseDepth = 3.65;
export const PLINTH = 2;
export const SKY_PANEL = 1;

// The street is a reflection plane. Only the return edges and the four outside walls are solid.
const profile = [
  [0.12, 0.12, 0x275872],
  [0.12, 0.37, 0x0d273b],
  [0, 0.47, 0x28788b],
  [0, 0.54, 0x56e9ff],
  [0, 0.635, 0x0b2437],
  [0.12, 0.72, 0x22495f],
  [0.12, 3.06, 0x102e43],
  [0.02, 3.18, 0x071627],
  [0.02, 3.33, 0x24536a],
  [-0.09, baseDepth, 0x0b202e],
] as const;

export function plinth(mesh: Mesh) {
  mesh.material = PLINTH;
  for (let side = 0; side < 4; side++) {
    mesh.place(0, 0, (side * Math.PI) / 2);
    let a = halfWidth, top = 0;
    for (const [offset, bottom, color] of profile) {
      const b = halfWidth + offset;
      mesh.face(color, [-a, -top, a], [-b, -bottom, b], [b, -bottom, b], [a, -top, a]);
      a = b;
      top = bottom;
    }
  }
  mesh.place(0, 0);
  mesh.material = 0;
}

export function skyPanels(mesh: Mesh) {
  mesh.material = SKY_PANEL;
  for (let side = 0; side < 4; side++) {
    mesh.place(0, 0, (side * Math.PI) / 2);
    mesh.face(
      0,
      [-halfWidth, 0, -halfWidth],
      [halfWidth, 0, -halfWidth],
      [halfWidth, panelHeight, -halfWidth],
      [-halfWidth, panelHeight, -halfWidth],
    );
  }
  mesh.material = 0;
  mesh.place(0, 0);
}

export const HORIZON = `
float clouds(vec2 p) {
  float f = 0., w = .52;
  for(int i=0;i<5;i++){
    f += w * (textureLod(grain,p,0.).r-.5);
    p = mat2(1.73,1.19,-1.19,1.73)*p;
    w *= .54;
  }
  return f;
}
vec3 storm(vec3 ray) {
  float y = max(0.,ray.y+.008 + (riding ? .005*(eye.y-1.) : 0.));
  vec2 p = ray.xz / (.16 + y);
  float bank = clouds(p*.039 + .17);
  float detail = clouds(p*.11 + bank*.052);
  float density = clamp(.46 + bank*1.25 + detail*.63,0.,1.);
  float rim = exp(-abs(density-.34)*10.);
  float air = exp(-y*7.);
  vec3 cloud = vec3(.002,.033,.062) + vec3(.003,.132,.149) *
    ((1.-density)*(.46+air) + rim*.43)*exp(-y*3.);
  vec3 mist = vec3(.046,.32,.32) * exp(-y*10.);
  return cloud + mist + vec3(.008,.091,.09)*air*(1.-density);
}
float circuit(vec2 p, float radius) {
  vec2 q = abs(p) - (radius-3.5);
  return length(max(q,0.)) + min(max(q.x,q.y),0.) - 3.5;
}
vec3 street(vec2 p, float distance) {
  vec2 fw = max(fwidth(p),vec2(.0001));
  vec2 gap = abs(fract(p*.25+.5)-.5)*4.;
  vec2 grid = 1.-smoothstep(vec2(.006),fw+.016,gap);
  grid *= min(vec2(1.),.045/fw);
  float lane = min(abs(abs(p.x)-1.78), abs(abs(p.x)-1.5));
  float rails = 1.-smoothstep(.02,fw.x+.06,lane);
  float noise = textureLod(grain,p*vec2(.04,.17),0.).r;
  float streak = textureLod(grain,p*vec2(.145,.003),0.).r;
  float fog = smoothstep(26.,105.,distance);
  float beam = 1./(1.+p.x*p.x*.65);
  vec3 asphalt = vec3(.008,.053,.082) + vec3(.002,.037,.052)*noise;
  asphalt += vec3(.1,.43,.49)*(max(grid.x,grid.y)*.65 + rails*.38)*(.55+.5*noise);
  asphalt += vec3(.0,.14,.16)*beam*streak;
  asphalt += vec3(.014,.091,.107)*streak*noise;
  float seams = smoothstep(.94,.99,textureLod(grain,(floor(p*vec2(2.,5.))+.5)/128.,0.).r);
  asphalt += vec3(.085,.28,.32)*seams*streak;
  float inner = circuit(p,16.);
  float outer = circuit(p,19.);
  float kerb = min(abs(inner+1.46),abs(outer-1.46));
  float middle = abs((inner+outer)*.5);
  float pixel = max(.004,fwidth(inner));
  float along = min(abs(p.x),abs(p.y));
  float dash = smoothstep(.36,.4,fract(along*.42));
  float line = 1.-smoothstep(.016,.042+pixel,kerb);
  float stripe = 1.-smoothstep(.012,.05+pixel,middle);
  vec3 track = vec3(.035,.35,.42)*(line + .24*exp(-kerb*4.));
  track += vec3(.19,.46,.5)*(stripe*dash*.72);
  track += vec3(.33,.74,.8)*line*step(.94,fract(along*.84));
  asphalt += track * min(1.,.16/pixel);
  return mix(asphalt,vec3(.018,.147,.197),fog);
}
float outside(vec2 p) {
  return max(abs(p.x),abs(p.y))-${halfWidth};
}
vec2 surfacePoint(vec3 p) {
  return p.xz-view.yx*(p.y*view.z/view.w);
}
vec4 island(vec2 offset) {
  vec2 side = vec2(view.x,-view.y);
  float depth = center.y - (offset.y + center.x*view.z)/view.w;
  vec2 p = side*offset.x + view.yx*depth;

  float edge = outside(p);
  if (edge <= 0.) {
    float trim = .17*exp(6.*edge) + .29*exp(-abs(edge+.42)*18.);
    return vec4(street(p,0.) + vec3(.1,.77,.89)*trim,1.);
  }
  vec2 foot = p - view.yx*(${baseDepth}*view.z/view.w);
  float shadow = max(0.,outside(foot));
  return vec4(vec3(.052,.072,.116)*(1.-.76*exp(-shadow*.82)),1.);
}
vec3 casing(vec3 p, vec3 ink){
  bool end=abs(p.x)>abs(p.z);
  float u=end?p.z:p.x;
  float depth=-p.y;
  float key=end?.72:1.16;
  float grainy=texture(grain,vec2(u*.013,depth*.42)).r-.5;
  vec3 c=ink*(key+.045*grainy);
  if(depth>.72&&depth<3.06){
    float joint=abs(fract(u/5.2+.5)-.5)*5.2;
    float aa=clamp(fwidth(u),.01,.19);
    float edge=1.-smoothstep(.018,.041+aa,joint);
    c*=1.-.58*edge;
    c+=vec3(.012,.064,.082)*exp(-2.2*(depth-.72));
    float mark=abs(abs(u)-18.4);
    float cut=abs(depth-1.84);
    float dash=1.-smoothstep(.042,.061+aa,abs(mod(mark+.14,.28)-.14));
    c+=vec3(.14,.57,.66)*dash*(1.-smoothstep(.5,.61,mark))*(1.-smoothstep(.17,.27,cut));
  }
  return c;
}
vec3 skylineAt(vec3 ray, float altitude) {
  vec3 sky = storm(ray);
  float az = atan(ray.x,-ray.z)*.15915494 + .5;
  // Stagger two distant districts. Snap each silhouette to its lot, but
  // sample the window lights on a much finer grid.
  for (int i=0; i<2; i++) {
    float f = float(i);
    float lots = 94.+f*46.;
    float x = az*lots + 12.41*f;
    float n = textureLod(grain,vec2(floor(x)/lots*3.,.36+f*.27),0.).r;
    float bevel = max(0.,abs(fract(x)-.5)-.32);
    float roof = .018 + n*n*.089 - bevel*.056;
    float y = ray.y + .021 + f*.024 + .005*(altitude-1.);
    float hit = 1.-smoothstep(roof-.002,roof,y);
    vec2 win = vec2(floor(az*1750.),floor(ray.y*540.));
    float glow = textureLod(grain,(win+.5)/128.,0.).r;
    vec3 farCity = vec3(.01,.106,.145) + vec3(.019,.132,.15)*(1.-f*.76) + n*.025;
    farCity += vec3(.06,.22,.21)*smoothstep(.88,1.,glow);
    sky = mix(sky,farCity,hit);
  }
  return sky;
}
vec3 panelSky(vec3 p) {
  // Sample one continuous panorama around the four sides, including across corners.
  vec3 ray = normalize(vec3(p.x,p.y*.66,p.z));
  vec3 sky = skylineAt(ray,1.);
  float rim = exp(-abs(p.y-${panelHeight})*12.);
  return sky + vec3(.014,.14,.17)*rim;
}
vec3 horizon(vec3 ray, vec3 eye) {
  float distance = eye.y/max(.0001,-ray.y);
  vec3 ground = street(eye.xz + distance*ray.xz,distance);
  if (ray.y < -.16) return ground;
  vec3 sky = skylineAt(ray,eye.y);
  return mix(ground,sky,smoothstep(-.092,-.041,ray.y));
}
vec3 night(vec3 p, vec3 eye, vec3 ink) {
  float dist = length(p-eye);
  float fog = smoothstep(14.,64.,dist);
  float low = exp(-abs(p.y)*.55);
  vec3 mist = vec3(.008,.145,.18)*fog + vec3(.057,.5,.57)*low*fog;
  float aura = exp(-abs(p.x)*.51 - abs(p.y-2.8)*.53);
  float lamp = exp(-length(vec2(p.x,p.y-1.4))*.68);
  mist += vec3(.08,.22,.23)*lamp;
  vec3 paint = ink*(1.-fog*.43) + mist + vec3(.024,.234,.261)*aura;
  if (rigid) {
    vec3 normal = surfaceNormal(p);
    vec3 reflected = reflect((p-eye)/dist,normal);
    float skylight = smoothstep(.05,.75,reflected.y);
    float edge = pow(1.-clamp(abs(dot(normal,(p-eye)/dist)),0.,1.),3.);
    float strip = exp(-abs(reflected.y-.28)*28.);
    paint = ink + vec3(.028,.075,.105)*skylight + vec3(.17,.28,.33)*(strip*.66+edge);
    paint += mist*.48;
  }
  if (p.y>=0.) {
    if(!rigid && max(ink.g,ink.b)<.42){
      vec3 n=surfaceNormal(p);
      vec3 ray=reflect(-directionToEye(p),n);
      float rake=exp(-8.*abs(ray.y-.103));
      float stripe=exp(-5.*abs(ray.x+.38*ray.z));
      if(!riding){
        float fill=smoothstep(2.5,10.,length(p.xz))*(1.-smoothstep(4.,9.,p.y));
        paint+=vec3(.024,.064,.079)*fill*(.51+.49*max(n.y,0.));
      }
      float glass=1.;
      if(abs(n.y)<.35&&ink.b<.2&&p.y>.25){
        // Curtain wall: each pane is set a little off true, so the skyline breaks across them.
        vec2 g=vec2(dot(p.xz,normalize(vec2(-n.z,n.x)))/.38,p.y/.48);
        vec2 cell=floor(g);
        vec2 aa=fwidth(g);
        vec2 f=abs(fract(g)-.5);
        vec2 frame=smoothstep(.5-1.4*aa,vec2(.5),f)*(1.-smoothstep(.12,.35,aa));
        vec2 pane=textureLod(grain,(cell+.5)/128.,0.).rg;
        glass=.45+1.1*pane.x;
        float office=smoothstep(.9,.93,pane.y)*(1.-smoothstep(.2,.4,max(aa.x,aa.y)));
        paint+=vec3(.012,.07,.085)*max(frame.x,frame.y)+vec3(.05,.2,.21)*office*(1.-frame.x)*(1.-frame.y);
      }
      paint+=vec3(.028,.129,.162)*(rake*glass+.19*stripe)*(.42+.58*abs(n.z));
    }
    return paint;
  }
  float t = eye.y / max(.001,eye.y-p.y);
  vec2 hit = riding ? mix(eye.xz,p.xz,t) : surfacePoint(p);
  vec3 road = street(hit,riding ? t*dist : 0.);
  float graininess = textureLod(grain,hit*vec2(.08,.49),0.).r;
  float skim=fifth(1.-clamp(directionToEye(vec3(hit.x,0.,hit.y)).y,0.,1.));
  float strength = (.31+.52*graininess+.17*skim)*exp(.10*p.y);
  return road + (paint-vec3(.02,.08,.09))*strength;
}
`;
