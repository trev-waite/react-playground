import { carBox, fieldRide, isAir, sampleCarField } from "./carField";

// Finite-core, counter-rotating filaments and their opposite road images.
// Preserve the load impulse as the spacing contracts to π/4 of the span.
// The product of separation and circulation divided by inlet speed equals
// lift divided by twice the dynamic pressure. Core growth and roll-up are estimates.
export function wingPair(x0: number, height: number, span: number, impulse: number, radius: number, growth: number, rollUp: number, tip = span / 2) {
  const halfSpan = Math.PI * span / 8;
  const scale = impulse / (2 * Math.PI);
  const velocity = { axial: 1, vertical: 0, transverse: 0, suction: 0 };
  const lateralAt = (decay: number) => halfSpan + (tip - halfSpan) * decay;
  // Midpoint integration of the mutual upwash, including the road images.
  function centerAt(d: number, mid = Math.exp(-d / (2 * rollUp))) {
    const spacing = 2 * lateralAt(mid);
    const spacing2 = spacing * spacing;
    return height + d * scale * (1 / spacing2 - 1 / (spacing2 + 4 * height * height));
  }
  function sample(x: number, y: number, z: number) {
    const d = Math.max(0, x - x0);
    const mid = Math.exp(-d / (2 * rollUp));
    const center = centerAt(d, mid);
    const lateral = lateralAt(mid * mid);
    const strength = scale / (2 * lateral);
    const core2 = radius * radius + growth * d;
    let vertical = 0, transverse = 0, suction = 0;
    for (let sign = -1; sign <= 1; sign += 2) {
      const dz = z - sign * lateral;
      const base = core2 + dz * dz;
      const real = (sign * strength) / (base + (y - center) ** 2);
      const image = (sign * strength) / (base + (y + center) ** 2);
      suction += sign * strength * (real + image);
      vertical -= dz * (real - image);
      transverse += (y - center) * real - (y + center) * image;
    }
    velocity.vertical = vertical;
    velocity.transverse = transverse;
    velocity.suction = suction;
    return velocity;
  }
  return { sample, centerAt, halfSpan };
}

// One vortex on the z > 0 half of the car. Strength is circulation over inlet
// speed, in metres. Positive spin turns anticlockwise seen from behind, as the
// tip vortices of a wing making downforce do.
export type VortexSource = {
  name: string;
  spin: 1 | -1;
  start: [number, number, number];
  // Fades out over the last 60 cm before this station.
  end: number;
  core: number;
  strength: (x: number) => number;
  // The free edge that feeds the vortex. It holds the vortex over this length
  // from the start, while the core widens in proportion to the distance run.
  edge?: { length: number; at: (x: number) => [number, number] };
  // Growth of the squared core radius per metre. The default is Squire's law
  // with the eddy viscosity Bhagwat and Leishman fitted to tip vortices.
  growth?: number;
  // Length of the separated wake it starts in. The solved flow closes up
  // behind a tyre as real air does not, so its drift fades in over this length.
  separated?: number;
};
export type Filament = {
  name: string;
  spin: 1 | -1;
  // x, y, z, core radius, strength and visibility per station.
  points: number[];
};
const pointSize = 6;
const stationStep = 0.03;
const lastStation = 3.25;
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

const peak = ({ strength, start, end, edge }: VortexSource) => strength(Math.min(end, start[0] + (edge?.length ?? 0)));

// Leaving an edge, or being pushed clear of the bodywork, puts a corner in a path. Average it out, but never back into the car.
function ease(points: number[], { start, edge }: VortexSource, open: (x: number, y: number, z: number) => boolean) {
  let first = 0;
  while (points[first]! < start[0] + 0.7 * (edge?.length ?? 0)) first += pointSize;
  for (let pass = 0; pass < 12; pass++) {
    // The station before, from ahead of this pass.
    let lastY = points[first + 1]!,
      lastZ = points[first + 2]!;
    for (let p = first + pointSize; p + pointSize < points.length; p += pointSize) {
      const oldY = points[p + 1]!,
        oldZ = points[p + 2]!;
      const y = (lastY + 2 * oldY + points[p + pointSize + 1]!) / 4,
        z = (lastZ + 2 * oldZ + points[p + pointSize + 2]!) / 4;
      lastY = oldY;
      lastZ = oldZ;
      // Asking about the bodywork costs the most, and a nudge under 0.1 mm cannot reach it.
      if (Math.abs(y - oldY) + Math.abs(z - oldZ) > 1e-4 && !open(points[p]!, y, z)) continue;
      points[p + 1] = y;
      points[p + 2] = z;
    }
  }
}

// March every vortex downstream together. Each one drifts with the solved flow
// around the bodywork and with the velocity all the others induce, including
// their mirror images across the centreline and below the road.
export function* traceVortices(sources: VortexSource[], air: Uint32Array, ride: number): Generator<void, Filament[]> {
  const filaments = sources.map(({ name, spin }): Filament => ({ name, spin, points: [] }));
  const first = Math.min(...sources.map(({ start }) => start[0]));
  const active: { y: number; z: number; core2: number; g: number; index: number }[] = [];
  const flow: [number, number, number] = [1, 0, 0];
  const lift = ride - fieldRide / 1000;
  const exit = carBox.start[0] + carBox.dims[0] * carBox.spacing[0];
  function drift(x: number, y: number, z: number, self: number) {
    const { start, separated = 0 } = sources[self]!;
    sampleCarField(air, x, y - lift, z, flow);
    const inside = (1 - smooth((x - exit + 0.3) / 0.25)) * (separated ? smooth((x - start[0]) / separated) : 1);
    const u = Math.max(0.35, 1 + (flow[0] - 1) * inside);
    let v = flow[1] * inside,
      w = flow[2] * inside;
    for (const other of active)
      for (const [side, up] of [
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ] as const) {
        if (other.index === self && side === 1 && up === 1) continue;
        const dy = y - up * other.y,
          dz = z - side * other.z;
        const k = (side * up * other.g) / (other.core2 + dy * dy + dz * dz);
        v -= k * dz;
        w += k * dy;
      }
    return [v / u, w / u] as const;
  }
  // Nearest open air to a point the induced drift pushed into the bodywork.
  function clear(x: number, y: number, z: number): [number, number] {
    if (isAir(air, x, y - lift, z)) return [y, z];
    for (let r = 0.012; r < 0.2; r += 0.012)
      for (let k = 0; k < 12; k++) {
        const a = (k * Math.PI) / 6;
        const ny = y + r * Math.cos(a),
          nz = z + r * Math.sin(a);
        if (ny > 0.015 && nz > 0 && isAir(air, x, ny - lift, nz)) return [ny, nz];
      }
    return [y, z];
  }
  const count = Math.ceil((lastStation - first) / stationStep);
  for (let k = 0; k <= count; k++) {
    if (k % 12 === 0) yield;
    const x = first + k * stationStep;
    for (const [index, source] of sources.entries()) {
      const [x0, y0, z0] = source.start;
      if (x < x0 || x > source.end) {
        const at = active.findIndex(a => a.index === index);
        if (at >= 0) active.splice(at, 1);
        continue;
      }
      let state = active.find(a => a.index === index);
      if (!state) active.push((state = { y: y0, z: z0, core2: 0, g: 0, index }));
      const d = x - x0;
      const { edge } = source;
      const run = edge?.length ?? 0;
      if (edge && d < run) [state.y, state.z] = edge.at(x);
      const strength = source.strength(x);
      const formed = run ? Math.min(1, 0.25 + (0.75 * d) / run) : 1;
      state.core2 = (source.core * formed) ** 2 + (source.growth ?? 0.001 * peak(source)) * Math.max(0, d - run);
      state.g = (source.spin * strength) / (2 * Math.PI);
      const visible = smooth(d / 0.06) * smooth((source.end - x) / 0.6) * smooth(strength / 0.012);
      filaments[index]!.points.push(x, state.y, state.z, Math.sqrt(state.core2), strength, visible);
    }
    const next = active.map(a => {
      const [v, w] = drift(x, a.y, a.z, a.index);
      const half = stationStep / 2;
      const [v2, w2] = drift(x + half, a.y + half * v, Math.max(0.01, a.z + half * w), a.index);
      return clear(
        x + stationStep,
        // The road holds a vortex at least one core radius up.
        Math.max(1.1 * Math.sqrt(a.core2), a.y + stationStep * Math.max(-1.2, Math.min(1.2, v2))),
        Math.max(0.01, a.z + stationStep * Math.max(-1.2, Math.min(1.2, w2))),
      );
    });
    for (const [i, a] of active.entries()) [a.y, a.z] = next[i]!;
  }
  for (const [i, filament] of filaments.entries()) {
    yield;
    ease(filament.points, sources[i]!, (x, y, z) => isAir(air, x, y - lift, z));
  }
  return filaments.filter(({ points }) => points.length > 4 * pointSize);
}

// A soft core with streaks winding round it. Each streak turns at the vortex's
// own angular speed, so a tight helix marks a strong, concentrated core.
const streaks = [
  { radius: 0.6, count: 2, level: 1 },
  { radius: 1.2, count: 3, level: 1 },
  { radius: 2, count: 4, level: 0.7 },
];
function* vortexMesh(filaments: Filament[]) {
  const vertices: number[] = [],
    indices: number[] = [];
  function strip(points: number[], strongest: number, spin: number, radius: number, phase: number, level: number, wide: boolean) {
    const start = vertices.length / 10;
    let travel = phase * 0.37,
      angle = phase,
      samples = 0;
    for (let p = 0; p < points.length; p += pointSize) {
      const last = p + pointSize >= points.length;
      const core = points[p + 3]!,
        r = radius * core;
      const twist = (spin * points[p + 4]!) / (2 * Math.PI * core * core * (1 + radius * radius));
      const cuts = last || wide ? 1 : Math.max(1, Math.min(8, Math.ceil((Math.abs(twist) * stationStep) / 0.4)));
      for (let c = 0; c < cuts; c++) {
        const f = c / cuts;
        const at = (k: number) => (last ? points[p + k]! : points[p + k]! * (1 - f) + points[p + pointSize + k]! * f);
        const glow = level * at(5) * (0.6 + 0.4 * smooth(at(4) / 0.25)) * Math.sqrt(at(4) / strongest);
        for (const edge of [-1, 1])
          vertices.push(at(0), at(1), at(2), r, angle, twist, edge, travel, spin * glow, wide ? 2.6 * core : 0);
        samples++;
        angle += (twist * stationStep) / cuts;
        travel += (stationStep / cuts) * Math.hypot(1, r * twist);
      }
    }
    if (samples < 2) return;
    // Repeated corners separate the strips.
    if (indices.length) indices.push(indices[indices.length - 1]!, start);
    for (let i = 0; i < 2 * samples; i++) indices.push(start + i);
  }
  for (const { points, spin } of filaments) {
    yield;
    let strongest = 0;
    for (let p = 4; p < points.length; p += pointSize) strongest = Math.max(strongest, points[p]!);
    strip(points, strongest, spin, 0, 0, 0.45, true);
    for (const { radius, count, level } of streaks)
      for (let i = 0; i < count; i++)
        strip(points, strongest, spin, radius, (2 * Math.PI * (i + radius)) / count, level, false);
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

export function vortexVertex(projection: string, pivot: number) {
  return `#version 300 es
${projection}
layout(location=0) in vec3 centre;
layout(location=1) in vec3 helix;
layout(location=2) in vec4 ribbon;
uniform float mirror,pixelHeight;
out float across1,travel,spin;
flat out int soft;
void main(){
  float turn=helix.x*helix.z,c=cos(helix.y),s=sin(helix.y);
  vec3 side=vec3(1.,1.,mirror);
  vec3 p=centre+vec3(0.,helix.x*c,helix.x*s);
  vec3 tangent=vec3(1.,-turn*s,turn*c)*side;
  // Paths are traced around the level car. Shear them with the pitched body.
  p.y+=pitch*(p.x+${pivot})*smoothstep(-5.6,-4.9,p.x)*(1.-smoothstep(.8,1.5,p.x))*smoothstep(0.,.04,p.y);
  gl_Position=project(p*side);
  vec2 along=vec2(dot(across,tangent),dot(up,tangent));
  vec2 lateral=vec2(-along.y,along.x)/max(.001,length(along));
  float metres=scale.y*pixelHeight/(2.*gl_Position.w);
  float width=ribbon.w>0.?max(2.,ribbon.w*metres):clamp(.0065*metres,1.5,4.5);
  gl_Position.xy+=lateral*ribbon.x*width*2.*gl_Position.w/pixelHeight*vec2(scale.x/scale.y,1.);
  across1=ribbon.x;
  travel=ribbon.y;
  // A ribbon has no width to show when seen end on.
  spin=ribbon.z*mirror*(ribbon.w>0.?smoothstep(.2,.7,length(along)):1.);
  soft=ribbon.w>0.?1:0;
}`;
}
export const vortexFragment = `#version 300 es
precision highp float;
in float across1,travel,spin;
flat in int soft;
uniform float time;
uniform highp sampler2D sceneDepth;
uniform bool hardwareDepth,lightPaper;
uniform float hidden;
out vec4 color;
void main(){
  bool behind=hardwareDepth?hidden>0.:gl_FragCoord.z>texelFetch(sceneDepth,ivec2(gl_FragCoord.xy),0).r;
  vec3 cool=lightPaper?vec3(.02,.36,.68):vec3(.21,.77,1.);
  vec3 warm=lightPaper?vec3(.83,.26,.045):vec3(1.,.52,.18);
  vec3 c=spin<0.?cool:warm;
  float alpha;
  if(soft==1)alpha=exp(-4.*across1*across1)-.018;
  else{
    // Travel is in metres of freestream advection, with the same clock
    // and an integer number of pulses per main particle cycle.
    float wave=fract((travel-time)*3.125);
    float pulse=smoothstep(.1,.86,wave)*(1.-smoothstep(.86,1.,wave));
    alpha=(.5+.5*pulse)*(1.-smoothstep(.2,1.,abs(across1)));
    c=mix(c,lightPaper?c*.55:vec3(1.),.5*pulse);
  }
  // What the car covers stays faintly visible through it.
  alpha*=abs(spin)*(behind?.1:1.);
  color=vec4(c*alpha,alpha);
}`;

type VortexMesh = { vertices: Float32Array; indices: Uint32Array };
type VortexBuffer = { upload: (mesh: VortexMesh) => void; draw: () => void; dispose: () => void };

export function vortexPass(gl: WebGL2RenderingContext, program: WebGLProgram, buffer: VortexBuffer) {
  const mirror = gl.getUniformLocation(program, "mirror");
  const light = gl.getUniformLocation(program, "lightPaper");
  const hardware = gl.getUniformLocation(program, "hardwareDepth");
  const depth = gl.getUniformLocation(program, "sceneDepth");
  const pixels = gl.getUniformLocation(program, "pixelHeight");
  const hidden = gl.getUniformLocation(program, "hidden");
  let job: Generator<void, { filaments: Filament[]; mesh: VortexMesh }> | undefined;
  let ready = "",
    building = "",
    filaments: Filament[] = [];
  return {
    // The vortices on screen. A finished set stays while the next one builds.
    get filaments() {
      return filaments;
    },
    prepare(key: string, sources: () => VortexSource[], air: Uint32Array, ride: number) {
      if (ready === key) return true;
      if (!job) {
        building = key;
        job = (function*() {
          const traced = yield* traceVortices(sources(), air, ride);
          return { filaments: traced, mesh: yield* vortexMesh(traced) };
        })();
      }
      const until = performance.now() + 4;
      while (performance.now() < until) {
        const step = job.next();
        if (!step.done) continue;
        filaments = step.value.filaments;
        buffer.upload(step.value.mesh);
        ready = building;
        job = undefined;
        break;
      }
      return ready === key;
    },
    draw(project: () => void, direct: boolean, lightPaper: boolean) {
      if (!ready) return;
      gl.useProgram(program);
      project();
      gl.uniform1f(pixels, gl.drawingBufferHeight);
      gl.uniform1i(hardware, direct ? 1 : 0);
      gl.uniform1i(depth, direct ? 0 : 2);
      gl.uniform1i(light, lightPaper ? 1 : 0);
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      // Sampled depth settles both cases at once. The depth test needs a pass for each.
      for (const covered of direct ? [1, 0] : [0]) {
        gl.uniform1f(hidden, covered);
        gl.depthFunc(covered ? gl.GREATER : gl.LESS);
        for (const side of [-1, 1]) {
          gl.uniform1f(mirror, side);
          buffer.draw();
        }
      }
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    },
    dispose() {
      buffer.dispose();
      gl.deleteProgram(program);
    },
  };
}
