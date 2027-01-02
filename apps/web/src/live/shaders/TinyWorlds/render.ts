import { NORMAL_VERTEX, NORMAL_FRAGMENT, FINISHES } from "./surface";
import { FULLSCREEN_VERTEX, beginLink, renderScale, uniformsOf, whenLinked, type CanvasSize } from "@/live/kit/glCanvas";
import { COCKPIT_FRAGMENT, COCKPIT_VERTEX } from "./cockpit";
import type { Cockpit } from "./hover";
import { HORIZON, PLINTH, SKY_PANEL } from "./horizon";
import { packGeometry, type Patch, sortByFamily, sortByPlace, STATIC_BYTES, worth } from "./geometry";
import { unpackLight, type BakedLight } from "./light";
import { Mesh, STRIDE } from "./mesh";
import { jitter, type Matrix, POUR, reprojection, SAMPLES, STEADY } from "./steady";
import { CLOSE, framing, viewScale, type ArtDirection, type Cabin, type Camera, type Diorama, type Finishes, type Interior, type Motion, type Outlook, type RigidBody, type Seated, type Shading } from "./scene";

const SHADOW_SIZE = 1536;
/** How many pixels a slope of one covers for a driver. A car shows more of its cabin than a craft does of its cockpit. */
export const lens = ({ kind, instruments: { boost } }: Cockpit, width: number, height: number) =>
  kind === "car" ? Math.min(0.95 * height, 1.24 * width) * (1 - 0.13 * boost) : Math.min(0.68 * height, 0.64 * width) * (1 - 0.14 * boost);
const LIGHT = `
uniform vec2 sunSlope;
uniform float reach;
vec3 sunlight(vec3 p) {
  p /= reach;
  return vec3((p.x - sunSlope.x*p.y) / 25., (p.z - sunSlope.y*p.y) / 21., (11.-p.y)/16.);
}`;

const SUN_VERTEX = `#version 300 es
layout(location=0) in vec3 vertex;
uniform mat4 model;
${LIGHT}
uniform bool overhead;
void main() {
  vec3 p = (model * vec4(vertex,1.)).xyz;
  vec3 pos = sunlight(p);
  if (overhead) pos.xy = p.xz / (16.*reach);
  gl_Position = vec4(pos, 1.);
}`;

const SCENE_VERTEX = `#version 300 es
layout(location=0) in vec3 vertex;
layout(location=1) in vec4 pigment;
layout(location=2) in float light;
${NORMAL_VERTEX}
uniform vec4 view;
uniform mat4 model;
uniform bool mirror;
uniform bool emissive;
// A plain value: Safari rewrites the index buffer for every range drawn with a flat one.
out float kind;
uniform bool rigid;
uniform bool backdrop;
uniform mat3 basis;
uniform vec3 eye;
uniform bool riding;
uniform vec2 center;
uniform vec4 frame;
// The depth pass links this same source to an empty fragment shader, and both must agree to the last bit.
invariant gl_Position;
out vec3 albedo;
out vec3 uvShadow;
out vec3 shade;
out vec3 worldPos;
${LIGHT}
void main() {
  vec2 side = vec2(view.x,-view.y);
  if (backdrop) {
    vec2 screen = vec2(float((gl_VertexID << 1) & 2),float(gl_VertexID & 2))*2.-1.;
    gl_Position = vec4(screen,1.,1.);
    vec2 p = screen/frame.xy + frame.zw;
    worldPos = riding ? basis * vec3(p,1.) : vec3(p,0.);
    return;
  }
  int material = int(floor(light*.25+.5));
  kind = float(material);
  // Skip the enclosure in first person and in the mirrored instance below the road.
  if (emissive && (material == ${SKY_PANEL} || material == ${PLINTH}) && (riding || gl_InstanceID == 1)) {
    gl_Position = vec4(0.,0.,0.,1.);
    return;
  }
  sculpt = unpackNormal();
  if(rigid)sculpt=mat3(model)*sculpt;
  if(gl_InstanceID==1)sculpt.y*=-1.;
  vec3 position = rigid ? (model * vec4(vertex,1.)).xyz : vertex;
  if (mirror || gl_InstanceID == 1) position.y *= -1.;
  float distance = dot(position.xz, view.yx);
  vec2 offset = vec2(dot(position.xz, side), (position.y - center.x)*view.z - (distance - center.y)*view.w);
  float depth = (position.y - 4.55)*view.w + distance*view.z;
  if (riding) {
    vec3 point = (position-eye)*basis;
    gl_Position = vec4((point.xy-frame.zw*point.z)*frame.xy,point.z-.08,point.z);
  } else {
    gl_Position = vec4((offset - frame.zw) * frame.xy, -depth / (120.*reach), 1.);
  }
  if (mirror) position.y *= -1.;
  uvShadow = sunlight(position)*0.5 + 0.5;
  worldPos = position;
  albedo = pigment.rgb * (2. - pigment.a);
  shade = vec3(light - float(material)*4., position.y, depth);
}`;

const COMMON = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
precision highp sampler3D;
uniform sampler3D bakedLight;
uniform vec3 bakedOrigin;
uniform vec3 bakedSpan;
// RGB: sunlight bounced to this point off the set. A: the share of open sky it sees.
vec4 baked(vec3 p,vec3 n){
  vec4 t=texture(bakedLight,(p+n*.45-bakedOrigin)/bakedSpan);
  return vec4(2.*t.rgb,t.a);
}
in vec3 albedo;
in vec3 uvShadow;
in vec3 shade;
in vec3 worldPos;
${NORMAL_FRAGMENT}
${FINISHES}
uniform sampler2DShadow sun;
uniform sampler2DShadow overhead;
uniform sampler2D grain;
uniform sampler2D lightMap;
uniform bool emissive;
uniform bool riding;
uniform vec4 view;
uniform vec2 center;
uniform bool backdrop;
uniform vec3 eye;
uniform bool additive;
uniform float action;
uniform bool rigid;
out vec4 result;
vec3 directionToEye(vec3 p){
  return riding?normalize(eye-p):vec3(view.y*view.z,view.w,view.x*view.z);
}
const vec3 sky = vec3(239.,236.,228.)/255.;
float exposure(float width) {
  vec2 blur = vec2(width / ${SHADOW_SIZE}.);
  vec3 q = uvShadow - vec3(0., 0., shade.x > .9 ? .0011 : .0046);
  float visibility = 0.25*(texture(sun, q + vec3(blur.x, blur.y*.35, 0.))
    + texture(sun, q + vec3(-blur.y*.35, blur.x, 0.))
    + texture(sun, q - vec3(blur.x, blur.y*.35, 0.))
    + texture(sun, q - vec3(-blur.y*.35, blur.x, 0.)));
  // Resolve only penumbrae. The inner taps smooth out the gaps between the four wide PCF samples.
  if(visibility<=.001||visibility>=.999||width>3.)return visibility;
  vec3 u=vec3(.26,.59,0.)*blur.x;
  vec3 v=vec3(-u.y,u.x,0.);
  return .5*visibility+.125*(texture(sun,q+u)+texture(sun,q-u)+texture(sun,q+v)+texture(sun,q-v));
}
`;

const SCENE_FRAGMENT = `${COMMON}
in float kind;
${HORIZON}
void main() {
  int material = int(kind+.5);
  if (backdrop && !emissive) {
    vec3 ray=normalize(worldPos);
    float h=ray.y;
    float a=atan(ray.x,ray.z);
    vec2 st=ray.xz/max(.09,h+.15);
    float clouds=textureLod(grain,st*.035,0.).r*.65+textureLod(grain,st*.11,0.).r*.35;
    vec3 c=mix(vec3(1.,.917,.739),vec3(.398,.627,.75),smoothstep(-.06,.59,h));
    c+=.082*smoothstep(.29,.81,clouds)*smoothstep(.12,.49,h);
    for(int i=0;i<4;i++){
      float j=float(i);
      float ridge=.21-.073*j+.043*sin(7.*a+j)+.026*cos(13.*a-j*3.);
      ridge+=.012*cos(37.*a+j)+.009*sin(69.*a-j*5.)+.014*clouds;
      vec3 hue=mix(vec3(.678,.72,.674),vec3(.232,.332,.226),j/3.);
      c=mix(hue,c,smoothstep(ridge-.002,ridge+.002,h));
    }
    result=vec4(c,1.);
    return;
  }
  if (emissive && !backdrop && material == ${PLINTH}) {
    if (!gl_FrontFacing) discard;
    result=vec4(casing(worldPos,albedo),1.);
    return;
  }
  if (emissive && !backdrop && material == ${SKY_PANEL}) {
    // Only the inward faces behind the city are visible in the cutaway.
    if (!gl_FrontFacing) discard;
    result = vec4(panelSky(worldPos),1.);
    return;
  }
  if (emissive && !riding) {
    if (backdrop) {
      result = island(worldPos.xy);
      return;
    }
    if (worldPos.y < 0. && outside(surfacePoint(worldPos)) > 0.) discard;
  }
  if (additive) {
    result = vec4(albedo*(worldPos.y < 0. ? .24 : .82),1.);
    return;
  }
  if (emissive) {
    result = vec4(backdrop ? horizon(normalize(worldPos),eye) : night(worldPos,eye,albedo), 1.);
    return;
  }
  vec3 normal = surfaceNormal(worldPos);
  bool ground = shade.y < -1.305;

  if (ground) {
    float penumbra = (exposure(8.)+exposure(19.)+exposure(34.))/3.;
    result = vec4(mix(vec3(.778,.75,.72), sky, penumbra),1.);
    return;
  }
  float sunlit = exposure(1.28);
  // The overhead depth map estimates how much nearby geometry blocks ambient light.
  vec3 q = worldPos + normal*.22;
  vec3 sampleAt = vec3(.5 + q.xz / 32., (26.86 - q.y) / 32.);
  vec2 v = vec2(.006, .001);
  float open = 0.;
  for (int i=0; i<8; i++) {
    open += texture(overhead, sampleAt + vec3(v,0.));
    v = mat2(-.839,.769,-.769,-.839)*v;
  }
  // Allow some bounced light below tall overhangs.
  float cover = 1. - open / 8.;
  float bounce = .18 * cover * (1. - sunlit);
  float exposureN = dot(normal,vec3(-.55,1.13,.38));
  float brightness = max(0.,dot(sculpt,sculpt)>.01 ? exposureN : shade.x)*sunlit;
  vec4 field = baked(worldPos, normal);
  vec3 ambient = vec3(.71,.73,.77) * (.85 + .15*sunlit) * (.5 + .5*field.a) + .5*field.rgb;
  vec3 paint = albedo * (ambient + brightness*vec3(.36,.35,.27));
  paint += vec3(.025,.029,.048) * (1.-brightness);
  paint *= 1. - .29 * cover + bounce;
  if(material==2){
    vec2 q=worldPos.xz;
    float waves=texture(grain,q*vec2(.043,.37)).r-.5;
    float wake=texture(grain,q*vec2(.13,.051)).r-.5;
    vec3 incident=-directionToEye(worldPos);
    vec3 ripple=normalize(vec3(.18*wake,1.,.38*waves));
    vec3 reflection=reflect(incident,ripple);
    float glancing=fifth(1.-clamp(-dot(incident,ripple),0.,1.));
    vec3 mirrored=mix(vec3(.203,.31,.241),vec3(.88,.887,.766),smoothstep(.08,.39,reflection.y));
    float sparkle=smoothstep(.985,.999,dot(reflection,normalize(vec3(-.55,1.,.38))));
    paint=mix(paint,mirrored,.12+.49*glancing)+(.046*waves+.62*sparkle)*sunlit;
  }
  paint = mix(paint,sky,clamp(-shade.z * .0045,0.,.11));
  if(riding)paint=mix(paint,vec3(.694,.738,.669),.82*smoothstep(11.,46.,length(eye-worldPos)));
  result = vec4(paint,1.);
}`;

// Sample successively wider mip levels beyond the plane of focus.
const output = (steady = false) => `#version 300 es
precision highp float;
uniform sampler2D picture;
uniform vec2 size;
uniform vec3 lens;
uniform float reach;
uniform float softness;
uniform float action;
uniform bool emissive;
uniform bool riding;
out vec4 result;
uniform highp sampler2D sceneDepth;
uniform vec2 contact;
${steady ? "" : `float linearDepth(vec2 uv) {
  float z=textureLod(sceneDepth,uv,0.).x;
  return riding?.04/max(.00001,1.-z):240.*reach*z;
}
// Estimate the angle enclosed by opposite samples. Slopes cancel on a plane.
// Reject discontinuities before they can draw a dark rim around a silhouette.
float cavity(vec2 uv,vec2 delta,float z,float radius){
  vec2 dz=(z-vec2(linearDepth(uv+delta),linearDepth(uv-delta)))/radius;
  float nearby=1.-smoothstep(2.,5.,max(abs(dz.x),abs(dz.y)));
  vec2 slope=dz*inversesqrt(1.+dz*dz);
  return nearby*max(0.,slope.x+slope.y-.08);
}
float occlusion(vec2 uv,float blur) {
  if(contact.y==0.||blur>1.25)return 1.;
  vec2 pixelsTotal=vec2(textureSize(sceneDepth,0));
  uv=(floor(uv*pixelsTotal)+.5)/pixelsTotal;
  float z=linearDepth(uv);
  if(z>=(riding?70.:239.99*reach))return 1.;
  vec2 texel=1./pixelsTotal;
  float unit=contact.x*(riding?z:1.);
  float pixels=clamp(floor(.064/unit+.5),2.,8.);
  vec2 stepUV=texel*pixels;
  float radius=unit*pixels;
  vec2 diagonal=texel*floor(pixels*1.5+.5);
  float sum=cavity(uv,vec2(stepUV.x,0.),z,radius)
           +cavity(uv,vec2(0.,stepUV.y),z,radius)
           +cavity(uv,diagonal,z,radius*2.12)
           +cavity(uv,diagonal*vec2(-1.,1.),z,radius*2.12);
  return 1.-min(.31,contact.y*sum)*(1.-smoothstep(.21,1.25,blur));
}
`}vec4 miniature(vec2 uv) {
  float height = (uv.y - 0.5) * size.y / lens.x;
  float focus = mix(lens.z, 0., lens.y);
  float amount = smoothstep(.102, .531, abs(height - focus));
  // Keep near entrances legible when inspecting the model and the horizon sharp on foot.
  float radius = riding ? 0. : softness * amount * lens.x * (height > focus ? .0038 : .0072);
  float level = max(0.,log2(max(radius, 1.)) - .55) + log2(float(textureSize(picture,0).x) / size.x);
  vec4 color = textureLod(picture, uv, level);
  if (radius > 0.35) {
    vec2 r = vec2(radius,0.);
    for (int i=0;i<6;i++) {
      color += textureLod(picture,uv + r/size,level);
      r = mat2(0.5,0.8660254,-0.8660254,0.5)*r;
    }
    color /= 7.;
  } else if(level<.55) {
${steady ? `
    // Blending frames softens the picture a little. Give back the contrast between neighbors, within what they span.
    vec2 texel=1./vec2(textureSize(picture,0));
    // Each pixel measured its shade, which its alpha holds, along its own directions, so that is averaged.
    vec4 n=textureLod(picture,uv+vec2(.5,1.)*texel,0.),s=textureLod(picture,uv-vec2(.5,1.)*texel,0.);
    vec4 e=textureLod(picture,uv+vec2(1.,-.5)*texel,0.),w=textureLod(picture,uv-vec2(1.,-.5)*texel,0.),sum=n+s+e+w;
    vec3 low=min(color.rgb,min(min(n.rgb,s.rgb),min(e.rgb,w.rgb))),high=max(color.rgb,max(max(n.rgb,s.rgb),max(e.rgb,w.rgb)));
    color=vec4(clamp(color.rgb+.34*(color.rgb-.25*sum.rgb),low,high),.25*sum.a);
` : `
    // At native resolution follow high-contrast edges. The 2x render already resolves its own coverage.
    vec2 texel=1./vec2(textureSize(picture,0));
    vec3 luma=vec3(.299,.587,.114);
    float nw=dot(textureLod(picture,uv+texel*vec2(-.5,.5),0.).rgb,luma);
    float ne=dot(textureLod(picture,uv+.5*texel,0.).rgb,luma);
    float sw=dot(textureLod(picture,uv-.5*texel,0.).rgb,luma);
    float se=dot(textureLod(picture,uv+texel*vec2(.5,-.5),0.).rgb,luma);
    vec2 along=vec2(nw+ne-sw-se,nw+sw-ne-se);
    float contrast=max(abs(along.x),abs(along.y));
    if(contrast>.105) {
      vec2 d=.72*texel*along/contrast;
      vec3 pair=textureLod(picture,uv+d,0.).rgb+textureLod(picture,uv-d,0.).rgb;
      color.rgb=mix(color.rgb,.5*pair,.65*smoothstep(.105,.48,contrast));
    }
`}
  }
  color.rgb*=${steady ? "color.a" : "occlusion(uv,radius)"};
  return color;
}`;
const LENS = `${output()}
void main() {
  vec2 uv = gl_FragCoord.xy / size;
  vec4 color = miniature(uv);
  vec2 edge = min(uv,1.-uv);
  float border = mix(smoothstep(0.,.023,min(edge.x,edge.y)),1.,lens.y);
  if (emissive) {
    if (color.a == 0.) {
      result = vec4(0.,0.,0.,1.);
      return;
    }
    // Use the lens pyramid for a soft halo without another framebuffer or blur pass.
    float lod = log2(lens.x * float(textureSize(picture,0).x) / size.x);
    vec3 nearGlow = textureLod(picture, uv, lod - 7.).rgb;
    vec3 farGlow = textureLod(picture, uv, lod - 4.4).rgb;
    vec3 lit = color.rgb + max(vec3(0.),nearGlow-.31)*.49 + max(vec3(0.),farGlow-.23)*.35;
    float dust = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
    result = vec4(lit+vec3(dust*.021),1.);
  } else {
    result = vec4(mix(vec3(239.,236.,228.)/255., color.rgb, border),1.);
  }
}`;

const painted = (fragment: string, mirror = false) => `${COMMON}
in float kind;
const bool mirror=${mirror};
uniform sampler2D reflected;
uniform vec2 resolution;
uniform float seconds;
${fragment}
void main() {
  ${/\bbackground\s*\(/.test(fragment) ? "if (backdrop) { result = vec4(background(worldPos.xy), 1.); return; }" : ""}
  int material = int(kind+.5);
  ${mirror ? "if (worldPos.y <= 0. || material == 2) discard;" : ""}
  if (additive) { result = vec4(albedo,1.); return; }
  vec3 n = surfaceNormal(worldPos);
  if (mirror) n = -n;
  result = surface(n, material);
}`;
const SKY = (fragment: string) => `${COMMON}
const bool mirror=false;
uniform float seconds;
${fragment}
void main() { result = vec4(background(worldPos.xy), 1.); }`;

const DEPTH_ONLY = "#version 300 es\nvoid main() {}";

const SCENE_UNIFORMS = [
  "view",
  "model",
  "rigid",
  "center",
  "frame",
  "sun",
  "sunSlope",
  "reach",
  "overhead",
  "grain",
  "lightMap",
  "bakedLight",
  "bakedOrigin",
  "bakedSpan",
  "streetLight",
  "streetOrigin",
  "streetSpan",
  "emissive",
  "eye",
  "basis",
  "riding",
  "backdrop",
  "additive",
  "action",
  "mirror",
  "reflected",
  "resolution",
  "seconds",
  "finishes",
] as const;

type Sources = Record<string, readonly [vertex: string, fragment: string]>;

/** The shaders that draw a world, and the lens it is seen through, by the names `withUniforms` looks for. */
function sceneShaders(art?: ArtDirection): Sources {
  const sources: Sources = {};
  const add = (name: string, fragment: string) => (sources[name] = [SCENE_VERTEX, fragment]);
  if (!art) add("world0", SCENE_FRAGMENT);
  for (const [set, shading] of Object.entries({ world: art, street: art?.closeup })) {
    if (!shading) continue;
    const { fragment, families = [], mirrored = fragment }: Shading = shading;
    for (const [i, source] of [fragment, ...families.map(family => family.fragment)].entries()) add(`${set}${i}`, painted(source));
    if (art!.reflection) add(`${set}Mirror`, painted(mirrored, true));
  }
  if (art?.sky !== undefined) add("sky", SKY(art.sky));
  if (art?.prepass) add("shape", DEPTH_ONLY);
  if (art?.steady) Object.assign(sources, { steady: [FULLSCREEN_VERTEX, STEADY], pour: [FULLSCREEN_VERTEX, POUR] });
  if (art?.finishes) sources.finishes = [FULLSCREEN_VERTEX, art.finishes.fragment];
  const finish = art
    ? `${output(art.steady)}
${art.post}
void main() {
  vec2 uv = gl_FragCoord.xy / size;
  result = vec4(finish(uv,miniature(uv).rgb),1.);
}`
    : LENS;
  return { ...sources, finish: [FULLSCREEN_VERTEX, finish] };
}

/** What `renderer` needs linked to open on a world. */
export function openingShaders({ art }: Diorama) {
  return { ...sceneShaders(art), shadow: [SUN_VERTEX, "#version 300 es\nvoid main() {}"] } satisfies Sources;
}

type Linked = Readonly<Record<string, WebGLProgram>>;

function withUniforms(gl: WebGL2RenderingContext, art: ArtDirection | undefined, programs: Linked) {
  const used = (name: string) => {
    const program = programs[name];
    return program && { program, at: uniformsOf(gl, program, SCENE_UNIFORMS) };
  };
  const kit = (set: string, families: NonNullable<Shading["families"]> = []) => ({
    families,
    shaders: Array.from({ length: families.length + 1 }, (_, i) => used(`${set}${i}`)!),
    mirror: used(`${set}Mirror`),
  });
  const world = kit("world", art?.families), street = art?.closeup ? kit("street", art.closeup.families) : world;
  const sky = used("sky"), shape = used("shape"), finish = programs.finish!;
  const all = ({ shaders, mirror }: typeof world) => (mirror ? [...shaders, mirror] : shaders);
  const far = [...all(world), ...[sky, shape].filter(shader => !!shader)];
  const post = uniformsOf(gl, finish, [
    "size",
    "lens",
    "action",
    "picture",
    "emissive",
    "riding",
    "sceneDepth",
    "contact",
    "reach",
    "softness",
  ] as const);
  const blend = programs.steady && {
    program: programs.steady,
    pour: programs.pour!,
    at: uniformsOf(gl, programs.steady, ["past", "sceneDepth", "again", "inside", "seated", "keep", "turn", "pixels", "depthRange", "riding"] as const),
  };
  return {
    programs,
    blend,
    world,
    street,
    sky,
    shape,
    /** Every program that draws the scene from afar, and up close. */
    scene: { far, near: street === world ? far : [...far, ...all(street)] },
    finish,
    post,
  };
}
/** Where a picture is taken from, and the lens it is taken with. */
type Seat = { eye: Float32List; basis: Float32List; fx: number; fy: number; focal: number };
/** The picture in a car's mirrors: its size, and the scale of its lens from side to side. */
const BEHIND = { size: [768, 192], wide: 1.3 } as const;
type Kit = ReturnType<typeof withUniforms>["world"];

/** Links the shaders of a world to come, while another shows. */
function pipeline(gl: WebGL2RenderingContext, art?: ArtDirection) {
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const sources = Object.entries(sceneShaders(art));
  const links: ReturnType<typeof beginLink>[] = [];
  const begin = () => links.push(beginLink(gl, ...sources[links.length]![1]));
  const done = (link: ReturnType<typeof beginLink> | undefined) => !parallel || !link || gl.isContextLost() || gl.getProgramParameter(link.program, parallel.COMPLETION_STATUS_KHR);
  begin();
  return {
    art,
    /** Whether `finish` can answer without waiting for the browser. Links one after the other, as `linkPrograms` does for Safari. */
    linked() {
      while (done(links.at(-1))) {
        if (links.length === sources.length) return true;
        begin();
      }
      return false;
    },
    dispose: () => links.forEach(link => link?.dispose()),
    finish() {
      while (links.length < sources.length) begin();
      const programs = links.map(link => link?.finish() ?? null);
      if (!programs.includes(null)) return withUniforms(gl, art, Object.fromEntries(programs.map((program, i) => [sources[i]![0], program!])));
      for (const program of programs) gl.deleteProgram(program);
      return null;
    },
  };
}

/** Opens on `initial`, with its `openingShaders` linked. */
export function renderer(gl: WebGL2RenderingContext, initial: Diorama, { shadow, ...opening }: Linked & Record<"shadow", WebGLProgram>) {
  let pending: ReturnType<typeof pipeline> | undefined;
  let active = withUniforms(gl, initial.art, opening);
  const programs = new Map([[initial.art, active]]);
  const grain = gl.createTexture();
  const noise = new Uint8Array(128 * 128);
  let seed = 93;
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    noise[i] = seed >>> 24;
  }
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, grain);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 128, 128, 0, gl.RED, gl.UNSIGNED_BYTE, noise);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.activeTexture(gl.TEXTURE0);
  type Span = { first: number; size: number };
  /** A span sorted by family, with how much of it each takes. */
  type Section = Span & { sizes: readonly number[]; patches?: readonly Patch[] };
  type Part = Section & { pose: RigidBody["pose"]; transform: Float32Array };
  type Model = {
    geometry: ReturnType<typeof upload>;
    set: Section;
    glazing: Span;
    fit?: ReturnType<typeof framing>;
    parts: Part[];
    beyond?: Section;
    closeup?: Section;
    details?: Section;
    live?: Section;
    haze?: Section;
  };
  const cache = new Map<Diorama, Model>();
  let model: Model;
  const transform = new Float32Array(16);
  const animated = gl.createBuffer();
  let current = initial;
  const actors = new Mesh(4800), lent = new Float32Array(4800 * STRIDE * 3);
  function attributes(compact: boolean) {
    const size = compact ? STATIC_BYTES : STRIDE * 4;
    for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, size, 0);
    if (compact) gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, size, 12);
    else gl.vertexAttribPointer(1, 3, gl.FLOAT, false, size, 12);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, size, size - 8);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, size, size - 4);
  }
  function upload(source: Float32Array) {
    const { bytes, indices } = packGeometry(source);
    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer(),
      elements = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW);
    attributes(true);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    const type = indices instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
    const stride = indices.BYTES_PER_ELEMENT;
    return {
      vao,
      type,
      stride,
      dispose() {
        gl.deleteVertexArray(vao);
        gl.deleteBuffer(buffer);
        gl.deleteBuffer(elements);
      },
    };
  }

  const vao = gl.createVertexArray();
  function draw(part: Span) {
    gl.bindVertexArray(model.geometry.vao);
    // The second instance supplies the planar reflection below Meridian's streets.
    gl.drawElementsInstanced(
      gl.TRIANGLES,
      part.size,
      model.geometry.type,
      part.first * model.geometry.stride,
      current.lighting === "emissive" ? 2 : 1,
    );
  }
  /** How many of a patch's vertices can be seen in the picture being drawn. Without it everything is drawn. */
  let inView: ((patch: Patch) => number) | undefined;
  /** Draws what of a section can be seen: all of it, or one family's share. Neighbors in the buffer go together. */
  function drawSeen({ first, size, patches }: Section, family?: number) {
    if (!patches || !inView) return draw({ first, size });
    let from = 0, to = 0;
    for (const patch of patches) {
      const seen = family === undefined || patch.family === family ? inView(patch) : 0;
      if (!seen) continue;
      if (patch.first !== to) {
        if (to > from) draw({ first: first + from, size: to - from });
        from = patch.first;
      }
      to = patch.first + seen;
    }
    if (to > from) draw({ first: first + from, size: to - from });
  }
  /** Runs `paintIt` once for each of a kit's programs that has something to draw, on the share that is its own. */
  function byFamily({ shaders }: Kit, sizes: readonly number[], paintIt: (share: Span, shader: Kit["shaders"][number], family: number) => void) {
    let first = 0;
    for (const [family, size] of sizes.entries()) {
      const shader = shaders[family]!;
      if (size) {
        gl.useProgram(shader.program);
        paintIt({ first, size }, shader, family);
      }
      first += size;
    }
  }
  function drawShare(section: Section, { first, size }: Span, family: number) {
    if (section.patches) drawSeen(section, family);
    else draw({ first: section.first + first, size });
  }
  function shade(kit: Kit, section: Section | undefined) {
    if (section) byFamily(kit, section.sizes, (share, _, family) => drawShare(section, share, family));
  }
  /** Shades what moves in the static set over the picture kept of it. */
  function refresh(kit: Kit, section: Section) {
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    byFamily(kit, section.sizes, (share, _, family) => {
      if (kit.families?.[family - 1]?.moving) drawShare(section, share, family);
    });
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
  }
  /** Shades a mesh built for this frame alone. */
  function shadeNow(kit: Kit, vertices: Float32Array) {
    if (!vertices.length) return;
    const sizes = sortByFamily(vertices, kit.families, lent);
    fill(animated, vertices);
    byFamily(kit, sizes, ({ first, size }) => gl.drawArraysInstanced(gl.TRIANGLES, first, size, current.lighting === "emissive" ? 2 : 1));
  }
  function fill(buffer: WebGLBuffer, vertices?: Float32Array) {
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    if (vertices) gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STREAM_DRAW);
    attributes(false);
  }

  /** Draws every cockpit. Links once a world with one loads, long before anyone sits in it; null if it will not. */
  let dashProgram: WebGLProgram | null | undefined;
  let stopDash: (() => void) | undefined;
  let dash:
    | {
      program: WebGLProgram;
      buffer: WebGLBuffer;
      build: (mesh: Mesh) => void;
      size: number;
      mount: WebGLUniformLocation | null;
      accent: WebGLUniformLocation | null;
    }
    | undefined;

  /** Draws the cockpit over the scene, and says whether it is still waiting for its shaders. */
  function cockpit(driver: Cockpit) {
    const pilot = current.bodies?.[driver.index]?.pilot;
    if (!pilot || pilot.kind === "car") return;
    const build = pilot.cockpit;
    if (!dash) {
      if (!dashProgram) return dashProgram === undefined;
      dash = {
        program: dashProgram,
        buffer: gl.createBuffer(),
        build,
        size: 0,
        ...uniformsOf(gl, dashProgram, ["mount", "accent"] as const),
      };
    }
    if (dash.build !== build || !dash.size) {
      actors.clear();
      build(actors);
      const data = actors.vertices();
      gl.bindBuffer(gl.ARRAY_BUFFER, dash.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      dash.size = data.length / STRIDE;
      dash.build = build;
    }
    gl.useProgram(dash.program);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    const unit = Math.min(width / 500, height / 463) * 200;
    const { bank, steer, boost } = driver.instruments;
    gl.uniform4f(dash.mount, unit / width, unit / height, driver.kind === "plane" ? bank : -steer, boost);
    gl.uniform3fv(dash.accent, driver.accent);
    fill(dash.buffer);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, dash.size, 2);
  }

  /** A cabin of its own for a car, fetched once its world loads and kept while that world is shown. Null if it cannot be had. */
  let cabin: { interior: Interior; made?: Cabin | null } | undefined;
  function furnish(interior: Interior | undefined) {
    if (cabin?.interior === interior) return;
    cabin?.made?.dispose();
    releaseBehind();
    const next: typeof cabin = interior && { interior };
    cabin = next;
    if (next)
      import("./cabin").then(
        ({ open }) => {
          if (cabin === next) next.made = open(gl);
        },
        () => {
          next.made = null;
        },
      );
  }
  /** Where the cabin's points were on the screen in the last picture, where its driver looked, and how many pictures both have stood still for. */
  let wasInside: Matrix | undefined, rested = 0;
  const gaze = new Float32Array(9);
  const inside = new Float32Array(16);

  const shadowSlope = gl.getUniformLocation(shadow, "sunSlope");
  const shadowReach = gl.getUniformLocation(shadow, "reach");
  const overheadUniform = gl.getUniformLocation(shadow, "overhead");
  const shadowTransform = gl.getUniformLocation(shadow, "model");
  function shadowMap(side: number) {
    const map = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, side, side);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, map, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    return { map, target, side };
  }
  gl.polygonOffset(-2, -2);
  const depth = shadowMap(SHADOW_SIZE);
  const canopy = shadowMap(512);

  const background = gl.createFramebuffer(),
    composite = gl.createFramebuffer();
  const baseColor = gl.createRenderbuffer(),
    baseDepth = gl.createRenderbuffer(),
    compositeDepth = gl.createTexture();
  const picture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, picture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  let width = 0,
    height = 0;
  let screenWidth = 0,
    screenHeight = 0;
  let dirty = true;
  let cachedAction = 0;

  /** The last two finished pictures. Each frame reads one and writes the other. */
  let history: Layer[] | undefined;
  /** A copy of the newest for a cockpit to be drawn over, which the next frame must not take for scenery. */
  let cover: Layer | undefined;
  let frames = 0, samples = 0;
  /** The part of a pixel the depth kept of a still set was drawn shifted by. */
  let kept: readonly [number, number] = [0, 0];
  let past: Matrix | undefined;
  const again = new Float32Array(16);
  function releaseHistory() {
    for (const { target, map } of [...(history ?? []), ...(cover ? [cover] : [])]) {
      gl.deleteFramebuffer(target);
      gl.deleteTexture(map);
    }
    history = cover = past = undefined;
    frames = rested = 0;
    if (behind) behind.drawn = 0;
  }

  /** What the ground mirrors, and the average of it over the frames a still set is drawn for. */
  let reflection: { sample: Layer; depth: WebGLRenderbuffer; average?: Layer } | undefined;
  function releaseMirror() {
    if (!reflection) return;
    for (const layer of [reflection.sample, reflection.average]) {
      if (!layer) continue;
      gl.deleteTexture(layer.map);
      gl.deleteFramebuffer(layer.target);
    }
    gl.deleteRenderbuffer(reflection.depth);
    reflection = undefined;
  }
  /** The city behind a car, for the mirrors in it. */
  let behind: { picture: Layer; depth: WebGLRenderbuffer; seat: Seat; seen: Float32Array; drawn: number } | undefined;
  function releaseBehind() {
    if (!behind) return;
    gl.deleteTexture(behind.picture.map);
    gl.deleteFramebuffer(behind.picture.target);
    gl.deleteRenderbuffer(behind.depth);
    behind = undefined;
  }
  /** Takes a picture as the newest of `samples` into the average of them. */
  function average(pour: WebGLProgram, map: WebGLTexture, into: WebGLFramebuffer) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, into);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(pour);
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.enable(gl.BLEND);
    gl.blendColor(0, 0, 0, 1 / samples);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.bindTexture(gl.TEXTURE_2D, depth.map);
  }

  function prepare(next: Diorama) {
    if (pending && pending.art !== next.art) {
      pending.dispose();
      pending = undefined;
    }
    if (!programs.has(next.art)) pending ??= pipeline(gl, next.art);
  }

  /** Whether a world given to `prepare` can load without holding the page. */
  function prepared(next: Diorama) {
    return !pending || pending.art !== next.art || pending.linked();
  }

  let baked: WebGLTexture | null = null;
  let uploaded: ArtDirection["lightMap"];
  const volumes = [6, 8].map(unit => ({ unit, map: gl.createTexture(), light: undefined as BakedLight | undefined, filled: false }));
  function bake(volume: (typeof volumes)[number], light: BakedLight | undefined) {
    if (volume.filled && light === volume.light) return;
    volume.light = light;
    volume.filled = true;
    const [nx, ny, nz] = light ? (light.size as [number, number, number]) : [1, 1, 1];
    gl.activeTexture(gl.TEXTURE0 + volume.unit);
    gl.bindTexture(gl.TEXTURE_3D, volume.map);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    // Without a bake, no bounced light and open sky everywhere.
    const texels = light ? unpackLight(light) : new Uint8Array([0, 0, 0, 255]);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, nx, ny, nz, 0, gl.RGBA, gl.UNSIGNED_BYTE, texels);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
      gl.texParameteri(gl.TEXTURE_3D, wrap, gl.CLAMP_TO_EDGE);
    gl.activeTexture(gl.TEXTURE0);
  }
  for (const volume of volumes) bake(volume, undefined);

  let maps: WebGLTexture | null = null;
  let mapped: Finishes | undefined;
  function drawFinishes(finishes: Finishes | undefined) {
    if (finishes === mapped) return;
    gl.deleteTexture(maps);
    maps = null;
    mapped = undefined;
    const program = active.programs.finishes;
    if (!finishes || !program) return;
    mapped = finishes;
    const { size, layers } = finishes;
    maps = gl.createTexture();
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, maps);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(size)) + 1, gl.RGBA8, size, size, layers);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
    if (sharp) gl.texParameteri(gl.TEXTURE_2D_ARRAY, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 2);
    const target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, size, size);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(program);
    gl.bindVertexArray(null);
    const at = uniformsOf(gl, program, ["layer", "size"] as const);
    gl.uniform1f(at.size, size);
    for (let layer = 0; layer < layers; layer++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, maps, 0, layer);
      gl.uniform1i(at.layer, layer);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.deleteFramebuffer(target);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.activeTexture(gl.TEXTURE0);
  }
  function assemble(next: Diorama): Model {
    const mesh = new Mesh(next.triangles ?? 25000);
    // A set far wider than the view is sorted into squares, so the ones out of sight can be left out.
    const large = (next.camera.reach ?? 1) > 1;
    const section = (add: (mesh: Mesh) => void, kit?: Kit, cell = 0): Section => {
      const first = mesh.vertices().length;
      mesh.place(0, 0);
      mesh.intensity = 1;
      mesh.material = 0;
      add(mesh);
      const added = mesh.vertices().subarray(first);
      const sizes = sortByFamily(added, kit?.families);
      return { first: first / STRIDE, size: added.length / STRIDE, sizes, patches: large && cell ? sortByPlace(added, sizes, cell) : undefined };
    };
    const maybe = (add: ((mesh: Mesh) => void) | undefined, kit?: Kit, cell?: number) => add && section(add, kit, cell);
    let table = 0;
    const set = section(m => {
      if ((!next.art || next.art.table) && next.lighting !== "emissive")
        m.face(0xefece4, [-24, -1.31, 20], [24, -1.31, 20], [24, -1.31, -20], [-24, -1.31, -20]);
      table = m.vertices().length;
      next.build(m);
    }, active.world, 38);
    const glazing = section(m => next.glass?.(m));
    const fit = framing(mesh.vertices().subarray(table));
    const parts = (next.bodies ?? []).map(body => ({ ...section(m => body.build(m), active.street), pose: body.pose, transform: new Float32Array(16) }));
    const beyond = maybe(next.walk?.beyond, active.world);
    const closeup = maybe(next.closeup?.build, active.street, 7), details = maybe(next.closeup?.details, active.street, 7), live = maybe(next.closeup?.live, active.street), haze = maybe(next.closeup?.haze, active.world);
    return { geometry: upload(mesh.vertices()), set, glazing, fit, parts, beyond, closeup, details, live, haze };
  }
  function load(next: Diorama) {
    prepare(next);
    let program = programs.get(next.art);
    if (!program) {
      program = pending?.finish() ?? undefined;
      pending = undefined;
      if (!program) return;
      programs.set(next.art, program);
    }
    active = program;
    const atlas = next.art?.lightMap;
    if (atlas && uploaded !== atlas) {
      uploaded = atlas;
      baked ??= gl.createTexture();
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, baked);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RG8,
        atlas.width,
        atlas.height,
        0,
        gl.RG,
        gl.UNSIGNED_BYTE,
        Uint8Array.from(atob(atlas.pixels), c => c.charCodeAt(0)),
      );
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.activeTexture(gl.TEXTURE0);
    }
    bake(volumes[0]!, next.light);
    bake(volumes[1]!, next.closeup?.light);
    drawFinishes(next.art?.finishes);
    furnish(next.bodies?.flatMap(({ pilot }) => (pilot?.kind === "car" ? [pilot.interior] : []))[0]);
    if (next.bodies?.some(({ pilot }) => pilot && pilot.kind !== "car"))
      stopDash ??= whenLinked(gl, { dash: [COCKPIT_VERTEX, COCKPIT_FRAGMENT] }, programs => {
        dashProgram = programs?.dash ?? null;
      });
    if (next.art?.reflection !== current.art?.reflection) releaseMirror();
    const swapped = next.art?.steady !== current.art?.steady;
    current = next;
    past = undefined;
    if (swapped && width) allocate();
    const known = cache.get(next);
    if (known) cache.delete(next);
      // Bound GPU residency when a host supplies a larger gallery.
    else if (cache.size >= 2) {
      const oldest = cache.keys().next().value!;
      cache.get(oldest)!.geometry.dispose();
      cache.delete(oldest);
    }
    model = known ?? assemble(next);
    cache.set(next, model);
    if (next.lighting !== "emissive" && next.art?.shadows !== false) {
      const [sx, sz] = next.art?.sun ?? [-0.55, 0.38];
      for (const { program, at } of active.scene.near) {
        gl.useProgram(program);
        gl.uniform2f(at.sunSlope, sx, sz);
      }
      gl.useProgram(shadow);
      gl.uniform2f(shadowSlope, sx, sz);
      gl.uniform1f(shadowReach, next.camera.reach ?? 1);
      gl.enable(gl.DEPTH_TEST);
      for (const pass of [depth, canopy]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, pass.target);
        gl.viewport(0, 0, pass.side, pass.side);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.uniform1i(overheadUniform, Number(pass === canopy));
        actors.place(0, 0);
        actors.writeTransform(transform);
        gl.uniformMatrix4fv(shadowTransform, false, transform);
        draw(model.set);
        for (const [i, part] of model.parts.entries()) {
          if (!next.bodies?.[i]?.shadowAtRest) continue;
          const p = part.pose(0);
          actors.place(p.x, p.z, p.heading, p.altitude, p.bank, p.pitch);
          actors.writeTransform(transform);
          gl.uniformMatrix4fv(shadowTransform, false, transform);
          draw(part);
        }
      }
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, canopy.map);
    gl.activeTexture(gl.TEXTURE0);
    dirty = true;
  }
  load(initial);

  function resize(size: CanvasSize, budget: number) {
    screenWidth = size.pixelWidth;
    screenHeight = size.pixelHeight;
    // Supersample the thin window mullions, with a ceiling on total framebuffer memory.
    const density = renderScale(size, budget, 2 / size.dpr);
    const w = Math.round(screenWidth * density),
      h = Math.round(screenHeight * density);
    if (w === width && h === height) return;
    releaseMirror();
    width = w;
    height = h;
    allocate();
  }
  type Layer = { target: WebGLFramebuffer; map: WebGLTexture };
  /** A finished picture, with its softer copies if it is `soft`. Leaves its framebuffer bound. */
  function layer(w = width, h = height, soft = true): Layer {
    const map = gl.createTexture(), target = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.texStorage2D(gl.TEXTURE_2D, soft ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, soft ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, map, 0);
    return { target, map };
  }
  function allocate() {
    releaseHistory();
    const { steady } = current.art ?? {}, format = steady ? gl.RGB10_A2 : gl.RGBA8, type = steady ? gl.UNSIGNED_INT_2_10_10_10_REV : gl.UNSIGNED_BYTE;
    function attach(buffer: WebGLRenderbuffer | null, target: number, format: number) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorage(gl.RENDERBUFFER, format, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, target, gl.RENDERBUFFER, buffer);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, background);
    attach(baseColor, gl.COLOR_ATTACHMENT0, format);
    attach(baseDepth, gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24);
    gl.bindFramebuffer(gl.FRAMEBUFFER, composite);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, compositeDepth);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, width, height, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, compositeDepth, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, steady ? gl.NEAREST : gl.LINEAR_MIPMAP_LINEAR);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0);
    if (steady)
      history = [layer(), layer()];
    dirty = true;
  }

  function scaleFor(w: number, h: number, view: Camera) {
    h *= 1 - (view.footer ?? 0);
    const scale = viewScale(w, h, current);
    return model.fit ? Math.min(scale, h / model.fit(view, current)) : scale;
  }

  let lastRoom: Camera["inside"];
  let wasNear: unknown;
  function paint(view: Camera, seconds: number, moving: boolean, driver?: Cockpit, action = 0, paths?: Motion) {
    if (!width || !height) return;
    const { world, sky, shape, blend, finish, post } = active;
    const scale = scaleFor(width, height, view);
    const perspective = driver ?? view.inside;
    const reach = current.camera.reach ?? 1;
    const near = perspective || view.zoom > CLOSE;
    if (near !== wasNear) dirty = true;
    wasNear = near;
    if (lastRoom !== view.inside) dirty = true;
    lastRoom = view.inside;
    moving ||= !!driver;
    if (world.shaders[0]!.at.action && action !== cachedAction) moving = true;
    cachedAction = action;
    const furnished = cabin?.made, seated = driver?.kind === "car" && furnished?.ready() ? driver : undefined;
    gl.viewport(0, 0, width, height);
    gl.enable(gl.DEPTH_TEST);
    gl.bindTexture(gl.TEXTURE_2D, depth.map);
    const emissive = current.lighting === "emissive";
    const focal = driver
      ? lens(driver, width, height)
      : Math.min(height * 0.98, width * 0.66) * (view.inside?.focal ?? 1);
    const units = 1 / (perspective ? focal : scale * view.zoom);
    const street = near ? active.street : world;
    const shift = blend ? jitter(frames++) : ([0, 0] as const);
    for (const shader of near ? active.scene.near : active.scene.far) {
      const { program, at: camera } = shader, mirror = shader === world.mirror || shader === street.mirror;
      gl.useProgram(program);
      gl.uniform1i(camera.mirror, Number(mirror));
      gl.uniform1f(camera.action, action);
      gl.uniform1f(camera.seconds, seconds);
      gl.uniform1i(camera.sun, 0);
      gl.uniform1i(camera.overhead, 1);
      gl.uniform1i(camera.grain, 2);
      gl.uniform1i(camera.lightMap, 4);
      gl.uniform1i(camera.bakedLight, 6);
      gl.uniform1i(camera.finishes, 7);
      gl.uniform1i(camera.streetLight, 8);
      gl.uniform1f(camera.reach, reach);
      for (const [light, origin, span] of [
        [current.light, camera.bakedOrigin, camera.bakedSpan],
        [current.closeup?.light, camera.streetOrigin, camera.streetSpan],
      ] as const) {
        if (!light) continue;
        const [x, y, z] = light.origin as [number, number, number],
          [nx, ny, nz] = light.size as [number, number, number];
        gl.uniform3f(origin, x, y, z);
        gl.uniform3f(span, nx * light.cell, ny * light.cell, nz * light.cell);
      }
      gl.uniform2f(camera.resolution, width, height);
      // The mirror pass draws into that image, so it may not hold it as well.
      gl.uniform1i(camera.reflected, mirror ? 2 : 3);
      gl.uniform1i(camera.emissive, Number(emissive));
      gl.uniform1i(camera.riding, Number(!!perspective));
      if (perspective) {
        gl.uniformMatrix3fv(camera.basis, false, perspective.basis);
        gl.uniform3fv(camera.eye, perspective.eye);
      } else {
        const radius = 31 * Math.cos(view.tilt);
        gl.uniform3f(camera.eye, radius * Math.sin(view.yaw), 31 * Math.sin(view.tilt), radius * Math.cos(view.yaw));
      }
      gl.uniform2f(camera.center, current.camera.centerY, current.camera.centerDepth);
      gl.uniform4f(camera.view, Math.cos(view.yaw), Math.sin(view.yaw), Math.cos(view.tilt), Math.sin(view.tilt));
    }
    // The same projection as the vertex shader's, for the corners of a box. A box is out of sight when every corner lies past the same edge.
    const fx = (2 * (perspective ? focal : scale * view.zoom)) / width, fy = (2 * (perspective ? focal : scale * view.zoom)) / height;
    const yawX = Math.cos(view.yaw), yawZ = Math.sin(view.yaw), rise = Math.cos(view.tilt), lean = Math.sin(view.tilt), panY = view.y - height * (view.footer ?? 0) * 0.5 * units;
    /** Aims every shader, shifted by a part of a pixel. */
    function aim([x, y]: readonly [number, number]) {
      for (const { program, at } of near ? active.scene.near : active.scene.far) {
        gl.useProgram(program);
        gl.uniform4f(at.frame, fx, fy, (perspective ? 0 : view.x) - x * units, (perspective ? 0 : panY) - y * units);
      }
    }
    aim(shift);
    // `coarse` is how many of the picture's pixels one of the target's covers.
    // Blending keeps what is finer from shimmering, so less of it is missed.
    const least = blend ? 2.2 : 1.6;
    const outlook: { -readonly [K in keyof Outlook]: Outlook[K] } = {
      frame: [fx, fy, -shift[0] * units, -shift[1] * units], width, height, seconds,
      past: past && history?.[1 - (frames & 1)]?.map, seen: past, light: current.light, street: current.closeup?.light,
    };
    if (furnished && !seated) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, composite);
      furnished.warm(outlook, !!driver);
      gl.bindTexture(gl.TEXTURE_2D, depth.map);
      gl.viewport(0, 0, width, height);
    }
    const here: Seat | undefined = perspective && { eye: perspective.eye, basis: perspective.basis, fx, fy, focal };
    const sees = (flip: number, coarse: number, seat = here) => (patch: Patch) => {
      const { low, high } = patch;
      let left = 0, right = 0, under = 0, over = 0, behind = 0;
      for (let i = 0; i < 8; i++) {
        const x = (i & 1 ? high : low)[0], y = (i & 2 ? high : low)[1] * flip, z = (i & 4 ? high : low)[2];
        let u, v, w = 1;
        if (seat) {
          const { basis, eye, fx, fy } = seat, dx = x - eye[0]!, dy = y - eye[1]!, dz = z - eye[2]!;
          u = (dx * basis[0]! + dy * basis[1]! + dz * basis[2]!) * fx;
          v = (dx * basis[3]! + dy * basis[4]! + dz * basis[5]!) * fy;
          w = dx * basis[6]! + dy * basis[7]! + dz * basis[8]!;
          if (w < 0.08) behind++;
        } else {
          u = (x * yawX - z * yawZ - view.x) * fx;
          v = ((y - current.camera.centerY) * rise - (x * yawZ + z * yawX - current.camera.centerDepth) * lean - panY) * fy;
        }
        if (u < -w) left++;
        if (u > w) right++;
        if (v < -w) under++;
        if (v > w) over++;
      }
      if (left === 8 || right === 8 || under === 8 || over === 8 || behind === 8) return 0;
      if (!seat) return worth(patch, coarse / (scale * view.zoom));
      const { eye, focal } = seat, past = (axis: 0 | 1 | 2, at: number) => Math.max(low[axis] - at, 0, at - high[axis]);
      return worth(patch, (coarse * Math.hypot(past(0, eye[0]!), past(1, eye[1]! * flip), past(2, eye[2]!))) / focal);
    };
    /** Draws the city behind the car as small as its mirrors show it, on every other picture. */
    function lookBack({ frame, eye }: Seated) {
      if (!behind) {
        const [w, h] = BEHIND.size;
        behind = { picture: layer(w, h), depth: gl.createRenderbuffer(), seat: { eye: new Float32Array(3), basis: new Float32Array(9), fx: BEHIND.wide, fy: (BEHIND.wide * w) / h, focal: (BEHIND.wide * w) / 2 }, seen: new Float32Array(9), drawn: 0 };
        gl.bindRenderbuffer(gl.RENDERBUFFER, behind.depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, behind.depth);
      }
      const { picture, seat, seen } = behind;
      outlook.behind = { map: picture.map, seen };
      if (behind.drawn++ % 2) return;
      for (let i = 0; i < 9; i++) (seat.basis as Float32Array)[i] = i < 3 || i > 5 ? -frame[i]! : frame[i]!;
      (seat.eye as Float32Array).set(eye);
      for (let i = 0; i < 3; i++) for (let r = 0; r < 3; r++) seen[i * 3 + r] = seat.basis[r * 3 + i]! * [seat.fx, seat.fy, 1][r]!;
      const look = (from: Seat, [x, y]: readonly [number, number]) => {
        for (const { program, at } of active.scene.near) {
          gl.useProgram(program);
          gl.uniform4f(at.frame, from.fx, from.fy, x, y);
          gl.uniformMatrix3fv(at.basis, false, from.basis);
          gl.uniform3fv(at.eye, from.eye);
        }
      };
      look(seat, [0, 0]);
      gl.bindTexture(gl.TEXTURE_2D, depth.map);
      gl.bindFramebuffer(gl.FRAMEBUFFER, picture.target);
      gl.viewport(0, 0, ...BEHIND.size);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const before = inView;
      inView = sees(1, least, seat);
      shade(world, model.set);
      shade(street, detail);
      gl.depthFunc(gl.LEQUAL);
      const { program, at } = sky ?? base;
      gl.useProgram(program);
      gl.uniform1i(at.backdrop, 1);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.uniform1i(at.backdrop, 0);
      gl.depthFunc(gl.LESS);
      inView = before;
      look(here!, [-shift[0] * units, -shift[1] * units]);
      gl.bindTexture(gl.TEXTURE_2D, picture.map);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    const base = world.shaders[0]!, camera = base.at;
    const detail = near ? model.closeup : undefined, trifles = near ? model.details : undefined;
    // Reuse the static color and depth while the camera is still.
    if (dirty) samples = 0;
    // A set that stays still is drawn a few times over and averaged.
    const averaging = !!blend && !moving && samples < SAMPLES;
    if (dirty || moving || averaging) {
      if (averaging) samples++;
      if (current.art?.reflection) {
        const w = Math.ceil(width / current.art.reflection),
          h = Math.ceil(height / current.art.reflection);
        if (!reflection) {
          const soft = !!current.art.softReflection;
          reflection = { sample: layer(w, h, soft), depth: gl.createRenderbuffer(), average: blend ? layer(w, h, soft) : undefined };
          gl.bindTexture(gl.TEXTURE_2D, depth.map);
          gl.bindFramebuffer(gl.FRAMEBUFFER, reflection.sample.target);
          gl.bindRenderbuffer(gl.RENDERBUFFER, reflection.depth);
          gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, reflection.depth);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, reflection.sample.target);
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        // A soft reflection blurs away more of what is fine.
        inView = sees(-1, (current.art.softReflection ? 2 : 1) * least * current.art.reflection);
        for (const [kit, section] of [[world, model.set], [street, detail]] as const) {
          if (!section) continue;
          gl.useProgram(kit.mirror!.program);
          byFamily({ ...kit, shaders: kit.shaders.map(() => kit.mirror!) }, section.sizes, (share, _, family) => {
            if (!kit.families[family - 1]?.ground) drawShare(section, share, family);
          });
        }
        let mirrored = reflection.sample;
        if (averaging && reflection.average) {
          average(blend.pour, mirrored.map, reflection.average.target);
          mirrored = reflection.average;
        }
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, mirrored.map);
        if (current.art.softReflection) gl.generateMipmap(gl.TEXTURE_2D);
        gl.activeTexture(gl.TEXTURE0);
        gl.viewport(0, 0, width, height);
      }
      inView = sees(1, least);
      if (seated) {
        lookBack(seated);
        furnished!.gather(seated, outlook);
        gl.bindTexture(gl.TEXTURE_2D, depth.map);
        gl.viewport(0, 0, width, height);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, moving || averaging ? composite : background);
      if (emissive) gl.clearColor(0, 0, 0, 0);
      else gl.clearColor(239 / 255, 236 / 255, 228 / 255, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      // First, so that nothing it hides is ever shaded.
      if (seated) furnished!.draw(seated, outlook);
      if (shape) {
        gl.colorMask(false, false, false, false);
        gl.useProgram(shape.program);
        drawSeen(model.set);
        if (detail) drawSeen(detail);
        gl.colorMask(true, true, true, true);
        gl.depthFunc(gl.LEQUAL);
      }
      // In a room, let the walls reject the landscape shader before it runs.
      if (perspective) {
        shade(world, model.set);
        shade(world, model.beyond);
        shade(street, detail);
        shade(street, trifles);
      }
      if (emissive || current.art || perspective) {
        if (perspective) gl.depthFunc(gl.LEQUAL);
        else gl.disable(gl.DEPTH_TEST);
        const { program, at } = sky ?? base;
        gl.useProgram(program);
        gl.uniform1i(at.backdrop, 1);
        gl.bindVertexArray(null);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.uniform1i(at.backdrop, 0);
        if (perspective) gl.depthFunc(gl.LESS);
        else gl.enable(gl.DEPTH_TEST);
      }
      if (!perspective) {
        shade(world, model.set);
        shade(street, detail);
        shade(street, trifles);
      }
      if (shape && !perspective) gl.depthFunc(gl.LESS);
      if (model.glazing.size) {
        gl.useProgram(base.program);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        draw(model.glazing);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
      if (averaging) {
        average(blend.pour, picture, background);
        if (samples === 1) {
          kept = shift;
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, composite);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, background);
          gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
        }
      }
      dirty = moving;
    }
    if (!moving) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, background);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, composite);
      // WebKit can silently skip color when color and depth share a blit.
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      inView = sees(1, least);
      // The depth kept is one sample's, a part of a pixel off this one's.
      if (blend) gl.enable(gl.POLYGON_OFFSET_FILL);
      refresh(world, model.set);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    // Whatever covers a pixel and moves by itself takes its alpha away, which tells the blending that the past is out of place there.
    const overlay = (alpha: number) => {
      gl.enable(gl.BLEND);
      if (blend) gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, alpha);
      else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    };
    if (model.parts.length) {
      if (blend) overlay(gl.ONE_MINUS_SRC_ALPHA);
      for (const [index, part] of model.parts.entries()) {
        const p = paths?.get(index)?.sample(seconds) ?? part.pose(seconds, action);
        actors.place(p.x, p.z, p.heading, p.altitude, p.bank, p.pitch);
        actors.writeTransform(part.transform);
      }
      for (const [family, { program, at }] of street.shaders.entries()) {
        gl.useProgram(program);
        gl.uniform1i(at.rigid, 1);
        for (const [index, part] of model.parts.entries()) {
          // They are sorted for the finer set's programs. Seen from afar, one program shades them whole.
          const sizes = street === active.street ? part.sizes : [part.size], size = sizes[family];
          if (!size || index === driver?.index) continue;
          gl.uniformMatrix4fv(at.model, false, part.transform);
          draw({ first: part.first + sizes.slice(0, family).reduce((sum, n) => sum + n, 0), size });
        }
        gl.uniform1i(at.rigid, 0);
      }
      gl.disable(gl.BLEND);
    }
    if (current.animate) {
      actors.clear();
      current.animate(actors, seconds, action, driver ? { pilot: true, inside: driver } : view);
      if (current.art?.blendAnimation) overlay(gl.ONE_MINUS_SRC_ALPHA);
      shadeNow(street, actors.vertices());
      if (blend) overlay(gl.ONE);
      if (near && model.live) {
        // This lies too close over the set to allow for a depth a part of a pixel off, so it is shifted as that was.
        const still = blend && !moving;
        if (still) aim(kept);
        shade(street, model.live);
        if (still) aim(shift);
      }
      if (current.art?.blendAnimation) gl.disable(gl.BLEND);
    }
    if (current.mist) {
      actors.clear();
      const facing = perspective ? Math.atan2(-perspective.basis[6]!, -perspective.basis[8]!) : view.yaw;
      current.mist(actors, seconds, action, { yaw: facing, eye: perspective?.eye, pixel: units, close: !!near, driver: driver?.index });
      gl.depthMask(false);
      overlay(gl.ONE);
      if (near) shade(world, model.haze);
      shadeNow(world, actors.vertices());
      gl.disable(gl.BLEND);
      gl.depthMask(true);
    }
    if (current.trails) {
      actors.clear();
      current.trails(actors, seconds, driver?.index, action, paths);
      gl.useProgram(base.program);
      gl.uniform1i(camera.additive, 1);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      fill(animated, actors.vertices());
      gl.drawArraysInstanced(gl.TRIANGLES, 0, actors.vertices().length / STRIDE, emissive ? 2 : 1);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.uniform1i(camera.additive, 0);
    }
    if (seated) furnished!.glaze(seated, outlook);
    let shown = picture;
    if (blend && history) {
      const now: Matrix = perspective
        ? [[0, fx, 0], [3, fy, 0], [6, 1, 0.08], [6, 1, 0]].flatMap(([i, by, off]) => {
            const [x, y, z] = [0, 1, 2].map(n => perspective.basis[i! + n]! * by!) as [number, number, number], { eye } = perspective;
            return [x, y, z, -(x * eye[0]! + y * eye[1]! + z * eye[2]!) - off!];
          })
        : [
            [yawX * fx, 0, -yawZ * fx, -view.x * fx],
            [-yawZ * lean * fy, rise * fy, -yawX * lean * fy, (current.camera.centerDepth * lean - current.camera.centerY * rise - panY) * fy],
            [yawZ * rise, lean, yawX * rise, -4.55 * lean].map(v => -v / (120 * reach)),
            [0, 0, 0, 1],
          ].flat();
      const [next, last] = [history[frames & 1]!, history[1 - (frames & 1)]!], { at } = blend;
      gl.bindFramebuffer(gl.FRAMEBUFFER, next.target);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(blend.program);
      gl.bindVertexArray(null);
      gl.activeTexture(gl.TEXTURE9);
      gl.bindTexture(gl.TEXTURE_2D, last.map);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, picture);
      gl.uniform1i(at.past, 9);
      gl.uniform1i(at.sceneDepth, 5);
      gl.uniformMatrix4fv(at.again, false, reprojection(now, past ?? now, again));
      gl.uniform1i(at.seated, Number(!!seated));
      if (seated) {
        const { head, sight } = seated, near = [[0, fx, 0], [3, fy, 0], [6, 1, 0.1], [6, 1, 0]].flatMap(([i, by, off]) => {
          const [x, y, z] = [0, 1, 2].map(n => sight[i! + n]! * by!) as [number, number, number];
          return [x, y, z, -(x * head[0]! + y * head[1]! + z * head[2]!) - off!];
        });
        gl.uniformMatrix4fv(at.inside, false, reprojection(near, wasInside ?? near, inside));
        wasInside = near;
      } else wasInside = undefined;
      gl.uniform1f(at.keep, past ? 0.9 : 0);
      gl.uniform1f(at.turn, (frames * 0.618034) % 1);
      gl.uniform1f(at.pixels, 1 / units);
      gl.uniform1f(at.depthRange, 240 * reach);
      gl.uniform1i(at.riding, Number(!!perspective));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      past = now;
      shown = next.map;
      if (driver && driver.kind !== "car") {
        cover ??= layer();
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, next.target);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, cover.target);
        gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        shown = cover.map;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, composite);
      gl.enable(gl.DEPTH_TEST);
      if (driver) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shown, 0);
    }
    // A car at rest is drawn until the blending has settled.
    const settling = driver?.kind === "car" && driver.instruments.kmh < 0.1 && driver.sight.every((v, i) => v === gaze[i]) && (seated || furnished === null || furnished?.ready() === false);
    rested = settling ? rested + 1 : 0;
    if (driver?.kind === "car") gaze.set(driver.sight);
    const unfinished = (driver && cockpit(driver)) || (!!blend && !moving && samples < SAMPLES)
      || (driver?.kind === "car" && rested < 2 * SAMPLES);
    if (driver && shown !== picture) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(finish);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, shown);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.viewport(0, 0, screenWidth, screenHeight);
    gl.uniform2f(post.size, screenWidth, screenHeight);
    gl.uniform3f(
      post.lens,
      scale * (screenHeight / height) * (current.camera.frame?.[1] ?? 37.5),
      perspective ? 1 : Math.min(1, view.zoom - 1),
      current.camera.focus,
    );
    gl.uniform1f(post.reach, reach);
    gl.uniform1f(post.softness, current.camera.softness ?? 1);
    gl.uniform1f(post.action, action);
    gl.uniform1i(post.sceneDepth, 5);
    gl.uniform2f(post.contact, units, driver || blend ? 0 : emissive ? 0.039 : 0.102);
    gl.uniform1i(post.picture, 0);
    gl.uniform1i(post.riding, Number(!!perspective));
    gl.uniform1i(post.emissive, Number(emissive));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return unfinished;
  }

  function dispose() {
    for (const pass of programs.values()) for (const program of Object.values(pass.programs)) gl.deleteProgram(program);
    pending?.dispose();
    stopDash?.();
    furnish(undefined);
    programs.clear();
    if (dash) gl.deleteBuffer(dash.buffer);
    gl.deleteProgram(dashProgram ?? null);
    gl.deleteProgram(shadow);
    releaseMirror();
    releaseHistory();
    gl.deleteVertexArray(vao);
    for (const model of cache.values()) model.geometry.dispose();
    cache.clear();
    gl.deleteBuffer(animated);
    gl.deleteTexture(picture);
    gl.deleteTexture(grain);
    gl.deleteTexture(baked);
    for (const { map } of volumes) gl.deleteTexture(map);
    gl.deleteTexture(maps);
    for (const pass of [depth, canopy]) {
      gl.deleteTexture(pass.map);
      gl.deleteFramebuffer(pass.target);
    }
    gl.deleteFramebuffer(background);
    gl.deleteFramebuffer(composite);
    gl.deleteTexture(compositeDepth);
    for (const buffer of [baseColor, baseDepth]) gl.deleteRenderbuffer(buffer);
  }
  /** Whether the last picture was drawn from inside a cabin. */
  const indoors = () => !!wasInside;
  return { prepare, prepared, load, resize, paint, scaleFor, indoors, dispose };
}
