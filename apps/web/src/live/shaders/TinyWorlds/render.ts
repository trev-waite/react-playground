import { FULLSCREEN_VERTEX, beginLink, linkProgram, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { COCKPIT_FRAGMENT, COCKPIT_VERTEX } from "./cockpit";
import type { Cockpit } from "./pilot";
import { HORIZON, SKY_PANEL } from "./horizon";
import { Mesh, STRIDE } from "./mesh";
import { framing, viewScale, type ArtDirection, type Camera, type Diorama, type Motion, type RigidBody } from "./scene";

const SHADOW_SIZE = 1536;
const LIGHT = `
vec3 sunlight(vec3 p) {
  return vec3((p.x + 0.55*p.y) / 25., (p.z - 0.38*p.y) / 21., (11.-p.y)/16.);
}`;

const SUN_VERTEX = `#version 300 es
layout(location=0) in vec3 vertex;
uniform mat4 model;
${LIGHT}
uniform bool overhead;
void main() {
  vec3 p = (model * vec4(vertex,1.)).xyz;
  vec3 pos = sunlight(p);
  if (overhead) pos.xy = p.xz / 16.;
  gl_Position = vec4(pos, 1.);
}`;

const SCENE_VERTEX = `#version 300 es
layout(location=0) in vec3 vertex;
layout(location=1) in vec3 pigment;
layout(location=2) in float light;
uniform vec4 view;
uniform mat4 model;
uniform bool mirror;
uniform bool emissive;
flat out int material;
uniform bool rigid;
uniform bool backdrop;
uniform mat3 basis;
uniform vec3 eye;
uniform bool riding;
uniform vec2 center;
uniform vec4 frame;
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
  material = int(floor(light*.25+.5));
  // Skip the enclosure in first person and in the mirrored instance below the road.
  if (emissive && material == ${SKY_PANEL} && (riding || gl_InstanceID == 1)) {
    gl_Position = vec4(0.,0.,0.,1.);
    return;
  }
  vec3 position = rigid ? (model * vec4(vertex,1.)).xyz : vertex;
  if (mirror || gl_InstanceID == 1) position.y *= -1.;
  float distance = dot(position.xz, view.yx);
  vec2 offset = vec2(dot(position.xz, side), (position.y - center.x)*view.z - (distance - center.y)*view.w);
  float depth = (position.y - 4.55)*view.w + distance*view.z;
  if (riding) {
    vec3 point = (position-eye)*basis;
    gl_Position = vec4(point.xy*frame.xy,point.z-.08,point.z);
  } else {
    gl_Position = vec4((offset - frame.zw) * frame.xy, -depth / 120., 1.);
  }
  if (mirror) position.y *= -1.;
  uvShadow = sunlight(position)*0.5 + 0.5;
  worldPos = position;
  albedo = pigment;
  shade = vec3(light - float(material)*4., position.y, depth);
}`;

const COMMON = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 albedo;
in vec3 uvShadow;
in vec3 shade;
in vec3 worldPos;
uniform sampler2DShadow sun;
uniform sampler2DShadow overhead;
uniform sampler2D grain;
uniform float textureStrength;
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
const vec3 sky = vec3(239.,236.,228.)/255.;
float exposure(float width) {
  vec2 blur = vec2(width / ${SHADOW_SIZE}.);
  vec3 q = uvShadow - vec3(0., 0., shade.x > .9 ? .0011 : .0046);
  return 0.25*(texture(sun, q + vec3(blur.x, blur.y*.35, 0.))
    + texture(sun, q + vec3(-blur.y*.35, blur.x, 0.))
    + texture(sun, q - vec3(blur.x, blur.y*.35, 0.))
    + texture(sun, q - vec3(-blur.y*.35, blur.x, 0.)));
}
`;

const SCENE_FRAGMENT = `${COMMON}
flat in int material;
${HORIZON}
void main() {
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
  vec3 normal = normalize(cross(dFdx(worldPos), dFdy(worldPos)));
  bool ground = shade.y < -1.305;

  if (ground) {
    float penumbra = (exposure(8.)+exposure(19.)+exposure(34.))/3.;
    result = vec4(mix(vec3(.778,.75,.72), sky, penumbra),1.);
    return;
  }
  float sunlit = exposure(.84);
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
  float brightness = max(0., shade.x)*sunlit;
  vec3 ambient = vec3(.71,.73,.77) * (.85 + .15*sunlit);
  vec3 paint = albedo * (ambient + brightness*vec3(.36,.35,.27));
  paint += vec3(.025,.029,.048) * (1.-brightness);
  paint *= 1. - .29 * cover + bounce;
  if (textureStrength > 0.) {
    vec2 st = worldPos.xz + vec2(.38, .77) * worldPos.y;
    float roughness = texture(grain, st * .107).r + texture(grain, st * .032).r - 1.;
    paint *= 1. + textureStrength * roughness;
  }
  paint = mix(paint,sky,clamp(-shade.z * .0045,0.,.11));
  result = vec4(paint,1.);
}`;

// Sample successively wider mip levels beyond the plane of focus.
const OUTPUT = `#version 300 es
precision highp float;
uniform sampler2D picture;
uniform vec2 size;
uniform vec3 lens;
uniform bool emissive;
uniform bool riding;
out vec4 result;
vec4 miniature(vec2 uv) {
  float height = (uv.y - 0.5) * size.y / lens.x;
  float focus = mix(lens.z, 0., lens.y);
  float amount = smoothstep(.102, .531, abs(height - focus));
  float radius = amount * lens.x * (height > focus ? .0045 : .0105);
  if (riding) radius *= .18;
  float level = max(0.,log2(max(radius, 1.)) - .55) + log2(float(textureSize(picture,0).x) / size.x);
  vec4 color = textureLod(picture, uv, level);
  if (radius > 0.35) {
    vec2 r = vec2(radius,0.);
    for (int i=0;i<6;i++) {
      color += textureLod(picture,uv + r/size,level);
      r = mat2(0.5,0.8660254,-0.8660254,0.5)*r;
    }
    color /= 7.;
  }
  return color;
}`;
const LENS = `${OUTPUT}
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

function pipeline(gl: WebGL2RenderingContext, art?: ArtDirection) {
  const geometry = beginLink(
    gl,
    SCENE_VERTEX,
    art
      ? `${COMMON}
flat in int material;
uniform bool mirror;
uniform sampler2D reflected;
uniform vec2 resolution;
${art.fragment}
void main() {
  if (backdrop) { result = vec4(background(worldPos.xy), 1.); return; }
  if (mirror && (worldPos.y <= 0. || material == 2)) discard;
  if (additive) { result = vec4(albedo,1.); return; }
  vec3 n = normalize(cross(dFdx(worldPos),dFdy(worldPos)));
  if (mirror) n = -n;
  result = surface(n, material);
}`
      : SCENE_FRAGMENT
  );
  const lens = beginLink(
    gl,
    FULLSCREEN_VERTEX,
    art
      ? `${OUTPUT}
${art.post}
void main() {
  vec2 uv = gl_FragCoord.xy / size;
  result = vec4(finish(uv,miniature(uv).rgb),1.);
}`
      : LENS
  );
  return {
    art,
    dispose() {
      geometry?.dispose();
      lens?.dispose();
    },
    finish() {
      const scene = geometry?.finish() ?? null;
      const finish = lens?.finish() ?? null;
      if (!scene || !finish) {
        gl.deleteProgram(scene);
        gl.deleteProgram(finish);
        return null;
      }
      const camera = uniformsOf(gl, scene, [
        "view",
        "model",
        "rigid",
        "center",
        "frame",
        "sun",
        "overhead",
        "grain",
        "textureStrength",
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
      ] as const);
      const post = uniformsOf(gl, finish, ["size", "lens", "picture", "emissive", "riding"] as const);
      return { scene, finish, camera, post };
    },
  };
}

export function renderer(gl: WebGL2RenderingContext, initial: Diorama) {
  const shadow = linkProgram(gl, SUN_VERTEX, "#version 300 es\nvoid main() {}");
  if (!shadow) return null;
  const first = pipeline(gl, initial.art).finish();
  let pending: ReturnType<typeof pipeline> | undefined;
  if (!first) {
    gl.deleteProgram(shadow);
    return null;
  }
  const programs = new Map([[initial.art, first]]);
  let active = first;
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
  type Part = { first: number; size: number; pose: RigidBody["pose"] };
  const cache = new Map<
    Diorama,
    { buffer: WebGLBuffer; count: number; glazing: number; fit?: ReturnType<typeof framing>; parts: Part[] }
  >();
  let fit: ReturnType<typeof framing> | undefined;
  let parts: Part[] = [];
  const transform = new Float32Array(16);
  const animated = gl.createBuffer();
  let scenery: WebGLBuffer;
  let current = initial;
  let count = 0,
    glazing = 0;
  const actors = new Mesh(4800);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  for (let i = 0; i < 3; i++) gl.enableVertexAttribArray(i);
  function draw(buffer: WebGLBuffer | null, vertices?: Float32Array, part?: Pick<Part, "first" | "size">) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    if (vertices) gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STREAM_DRAW);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE * 4, 0);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, STRIDE * 4, 12);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, STRIDE * 4, 24);
    // A second instance below the street supplies a planar reflection in the same draw.
    gl.drawArraysInstanced(
      gl.TRIANGLES,
      part?.first ?? 0,
      vertices ? vertices.length / STRIDE : (part?.size ?? count),
      current.lighting === "emissive" ? 2 : 1
    );
  }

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

  function cockpit(driver: Cockpit) {
    const build = current.bodies?.[driver.index]?.pilot?.cockpit;
    if (!build) return;
    if (!dash) {
      const program = linkProgram(gl, COCKPIT_VERTEX, COCKPIT_FRAGMENT);
      if (!program) return;
      dash = {
        program,
        buffer: gl.createBuffer(),
        build,
        size: 0,
        ...uniformsOf(gl, program, ["mount", "accent"] as const),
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
    draw(dash.buffer, undefined, { first: 0, size: dash.size });
  }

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
  const depth = shadowMap(SHADOW_SIZE);
  const canopy = shadowMap(512);

  const background = gl.createFramebuffer(),
    composite = gl.createFramebuffer();
  const baseColor = gl.createRenderbuffer(),
    baseDepth = gl.createRenderbuffer(),
    compositeDepth = gl.createRenderbuffer();
  const picture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, picture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  let width = 0,
    height = 0;
  let screenWidth = 0,
    screenHeight = 0;
  let dirty = true;
  let cachedAction = 0;

  let reflection: { target: WebGLFramebuffer; map: WebGLTexture; depth: WebGLRenderbuffer } | undefined;
  function releaseMirror() {
    if (!reflection) return;
    gl.deleteTexture(reflection.map);
    gl.deleteRenderbuffer(reflection.depth);
    gl.deleteFramebuffer(reflection.target);
    reflection = undefined;
  }

  function prepare(next: Diorama) {
    if (pending && pending.art !== next.art) {
      pending.dispose();
      pending = undefined;
    }
    if (!programs.has(next.art)) pending ??= pipeline(gl, next.art);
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
    if (!next.art?.reflection) releaseMirror();
    current = next;
    let model = cache.get(next);
    if (!model) {
      // Bound GPU residency when a host supplies a larger gallery.
      if (cache.size >= 2) {
        const oldest = cache.keys().next().value!;
        gl.deleteBuffer(cache.get(oldest)!.buffer);
        cache.delete(oldest);
      }
      const mesh = new Mesh(next.triangles ?? 25000);
      if (!next.art && next.lighting !== "emissive")
        mesh.face(0xefece4, [-24, -1.31, 20], [24, -1.31, 20], [24, -1.31, -20], [-24, -1.31, -20]);
      const start = mesh.vertices().length;
      next.build(mesh);
      const fixed = mesh.vertices().length / STRIDE;
      mesh.place(0, 0);
      mesh.material = 0;
      next.glass?.(mesh);
      const glazing = mesh.vertices().length / STRIDE - fixed;
      const fit = framing(mesh.vertices().subarray(start));
      const parts = (next.bodies ?? []).map(body => {
        const first = mesh.vertices().length / STRIDE;
        mesh.place(0, 0);
        mesh.intensity = 1;
        mesh.material = 0;
        body.build(mesh);
        return { first, size: mesh.vertices().length / STRIDE - first, pose: body.pose };
      });
      const vertices = mesh.vertices();
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
      model = { buffer, count: fixed, glazing, fit, parts };
    } else cache.delete(next);
    cache.set(next, model);
    fit = model.fit;
    glazing = model.glazing;
    parts = model.parts;
    scenery = model.buffer;
    count = model.count;
    gl.bindVertexArray(vao);
    if (next.lighting !== "emissive" && next.art?.shadows !== false) {
      gl.useProgram(shadow);
      gl.enable(gl.DEPTH_TEST);
      for (const pass of [depth, canopy]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, pass.target);
        gl.viewport(0, 0, pass.side, pass.side);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.uniform1i(overheadUniform, Number(pass === canopy));
        actors.place(0, 0);
        actors.writeTransform(transform);
        gl.uniformMatrix4fv(shadowTransform, false, transform);
        draw(scenery);
        for (const [i, part] of parts.entries()) {
          if (!next.bodies?.[i]?.shadowAtRest) continue;
          const p = part.pose(0);
          actors.place(p.x, p.z, p.heading, p.altitude, p.bank, p.pitch);
          actors.writeTransform(transform);
          gl.uniformMatrix4fv(shadowTransform, false, transform);
          draw(scenery, undefined, part);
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
    const density = Math.min(2 / size.dpr, Math.sqrt(budget / (screenWidth * screenHeight)));
    const w = Math.round(screenWidth * density),
      h = Math.round(screenHeight * density);
    if (w === width && h === height) return;
    releaseMirror();
    width = w;
    height = h;
    function attach(buffer: WebGLRenderbuffer | null, target: number, format: number) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorage(gl.RENDERBUFFER, format, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, target, gl.RENDERBUFFER, buffer);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, background);
    attach(baseColor, gl.COLOR_ATTACHMENT0, gl.RGBA8);
    attach(baseDepth, gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24);
    gl.bindFramebuffer(gl.FRAMEBUFFER, composite);
    attach(compositeDepth, gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24);
    gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0);
    dirty = true;
  }

  function scaleFor(w: number, h: number, view: Camera) {
    const scale = viewScale(w, h, current);
    return fit ? Math.min(scale, h / fit(view, current)) : scale;
  }

  let lastRoom: Camera["inside"];
  function paint(view: Camera, seconds: number, moving: boolean, driver?: Cockpit, action = 0, paths?: Motion) {
    if (!width || !height) return;
    const { scene, finish, camera, post } = active;
    const scale = scaleFor(width, height, view);
    const perspective = driver ?? view.inside;
    if (lastRoom !== view.inside) dirty = true;
    lastRoom = view.inside;
    moving ||= !!driver;
    if (camera.action && action !== cachedAction) moving = true;
    cachedAction = action;
    gl.viewport(0, 0, width, height);
    gl.useProgram(scene);
    gl.bindVertexArray(vao);
    gl.enable(gl.DEPTH_TEST);
    gl.bindTexture(gl.TEXTURE_2D, depth.map);
    gl.uniform1f(camera.action, action);
    gl.uniform1i(camera.sun, 0);
    gl.uniform1i(camera.overhead, 1);
    gl.uniform1i(camera.grain, 2);
    gl.uniform2f(camera.resolution, width, height);
    gl.uniform1i(camera.reflected, 3);
    const emissive = current.lighting === "emissive";
    gl.uniform1i(camera.emissive, Number(emissive));
    gl.uniform1i(camera.riding, Number(!!perspective));
    if (perspective) {
      const focal = driver
        ? Math.min(0.68 * height, 0.64 * width) * (1 - 0.14 * driver.instruments.boost)
        : Math.min(height * 0.98, width * 0.66) * view.inside!.focal;
      gl.uniformMatrix3fv(camera.basis, false, perspective.basis);
      gl.uniform3fv(camera.eye, perspective.eye);
      gl.uniform4f(camera.frame, (2 * focal) / width, (2 * focal) / height, 0, 0);
    } else {
      const radius = 31 * Math.cos(view.tilt);
      gl.uniform3f(camera.eye, radius * Math.sin(view.yaw), 31 * Math.sin(view.tilt), radius * Math.cos(view.yaw));
      gl.uniform4f(camera.frame, (2 * scale * view.zoom) / width, (2 * scale * view.zoom) / height, view.x, view.y);
    }
    gl.uniform1f(camera.textureStrength, current.textureStrength ?? 0);
    gl.uniform2f(camera.center, current.camera.centerY, current.camera.centerDepth);
    gl.uniform4f(camera.view, Math.cos(view.yaw), Math.sin(view.yaw), Math.cos(view.tilt), Math.sin(view.tilt));
    // Reuse the static color and depth while the camera is still.
    if (dirty || moving) {
      if (current.art?.reflection) {
        const w = Math.ceil(width / 2),
          h = Math.ceil(height / 2);
        if (!reflection) {
          reflection = { map: gl.createTexture(), depth: gl.createRenderbuffer(), target: gl.createFramebuffer() };
          gl.bindFramebuffer(gl.FRAMEBUFFER, reflection.target);
          gl.activeTexture(gl.TEXTURE3);
          gl.bindTexture(gl.TEXTURE_2D, reflection.map);
          gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, reflection.map, 0);
          gl.bindRenderbuffer(gl.RENDERBUFFER, reflection.depth);
          gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, reflection.depth);
          gl.activeTexture(gl.TEXTURE0);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, reflection.target);
        gl.uniform1i(camera.reflected, 2);
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniform1i(camera.mirror, 1);
        draw(scenery);
        gl.uniform1i(camera.mirror, 0);
        gl.uniform1i(camera.reflected, 3);
        gl.viewport(0, 0, width, height);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, moving ? composite : background);
      if (emissive) gl.clearColor(0, 0, 0, 0);
      else gl.clearColor(239 / 255, 236 / 255, 228 / 255, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      // In a room, let the walls reject the landscape shader before it runs.
      if (view.inside) draw(scenery);
      if (emissive || current.art) {
        if (view.inside) gl.depthFunc(gl.LEQUAL);
        else gl.disable(gl.DEPTH_TEST);
        gl.uniform1i(camera.backdrop, 1);
        gl.bindVertexArray(null);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindVertexArray(vao);
        gl.uniform1i(camera.backdrop, 0);
        if (view.inside) gl.depthFunc(gl.LESS);
        else gl.enable(gl.DEPTH_TEST);
      }
      if (!view.inside) draw(scenery);
      if (glazing) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        draw(scenery, undefined, { first: count, size: glazing });
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
      dirty = moving;
    }
    if (!moving) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, background);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, composite);
      // WebKit can silently skip color when color and depth share a blit.
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    }
    if (parts.length) {
      gl.uniform1i(camera.rigid, 1);
      for (const [index, part] of parts.entries()) {
        if (index === driver?.index) continue;
        const p = paths?.get(index)?.sample(seconds) ?? part.pose(seconds, action);
        actors.place(p.x, p.z, p.heading, p.altitude, p.bank, p.pitch);
        actors.writeTransform(transform);
        gl.uniformMatrix4fv(camera.model, false, transform);
        draw(scenery, undefined, part);
      }
      gl.uniform1i(camera.rigid, 0);
    }
    if (current.animate) {
      actors.clear();
      current.animate(actors, seconds, action);
      if (current.art?.blendAnimation) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
      draw(animated, actors.vertices());
      if (current.art?.blendAnimation) gl.disable(gl.BLEND);
    }
    if (current.trails) {
      actors.clear();
      current.trails(actors, seconds, driver?.index, action, paths);
      gl.uniform1i(camera.additive, 1);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      draw(animated, actors.vertices());
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.uniform1i(camera.additive, 0);
    }
    if (driver) cockpit(driver);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(finish);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.viewport(0, 0, screenWidth, screenHeight);
    gl.uniform2f(post.size, screenWidth, screenHeight);
    gl.uniform3f(
      post.lens,
      scale * (screenHeight / height) * (current.camera.frame?.[1] ?? 37.5),
      Math.min(1, view.zoom - 1),
      current.camera.focus
    );
    gl.uniform1i(post.picture, 0);
    gl.uniform1i(post.riding, Number(!!perspective));
    gl.uniform1i(post.emissive, Number(emissive));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function dispose() {
    for (const { scene, finish } of programs.values()) {
      gl.deleteProgram(scene);
      gl.deleteProgram(finish);
    }
    pending?.dispose();
    programs.clear();
    if (dash) {
      gl.deleteBuffer(dash.buffer);
      gl.deleteProgram(dash.program);
    }
    gl.deleteProgram(shadow);
    releaseMirror();
    gl.deleteVertexArray(vao);
    for (const model of cache.values()) gl.deleteBuffer(model.buffer);
    cache.clear();
    gl.deleteBuffer(animated);
    gl.deleteTexture(picture);
    gl.deleteTexture(grain);
    for (const pass of [depth, canopy]) {
      gl.deleteTexture(pass.map);
      gl.deleteFramebuffer(pass.target);
    }
    gl.deleteFramebuffer(background);
    gl.deleteFramebuffer(composite);
    for (const buffer of [baseColor, baseDepth, compositeDepth]) gl.deleteRenderbuffer(buffer);
  }
  return { prepare, load, resize, paint, scaleFor, dispose };
}
