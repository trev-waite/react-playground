type Velocity = { axial: number; vertical: number; transverse: number };
type Point = [number, number, number];
type Domain = {
  origin: Point;
  step: Point;
  counts: Point;
  sample: (x: number, y: number, z: number) => Velocity;
};
type Surface = { vertices: number[]; indices: number[] };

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

// Rotation must exceed strain. Pure shear has vorticity but zero Q.
// Velocities are divided by inlet speed and positions are in metres.
export function rotationExcess(
  ux: number, uy: number, uz: number,
  vx: number, vy: number, vz: number,
  wx: number, wy: number, wz: number,
) {
  return -0.5 * (ux * ux + vy * vy + wz * wz) - uy * vx - uz * wx - vz * wy;
}

// One dual vertex per intersected cell, shared by all crossing edges.
// Leave the boundary open instead of capping a vortex at a sampling plane.
export function* vortexSurface(domains: Domain[], threshold: number) {
  const result: Surface = { vertices: [], indices: [] };
  for (const domain of domains) yield* extract(domain, threshold, result);
  return result;
}

function* extract({ origin, step, counts, sample }: Domain, threshold: number, { vertices, indices }: Surface) {
  const [nx, ny, nz] = counts, [dx, dy, dz] = step;
  const plane = ny * nz, size = nx * plane;
  const u = new Float32Array(size), v = new Float32Array(size), w = new Float32Array(size);
  const level = new Float32Array(size), spin = new Float32Array(size);
  for (let x = 0; x < nx; x++) {
    yield;
    let n = x * plane;
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++, n++) {
      const a = sample(origin[0] + dx * x, origin[1] + dy * y, origin[2] + dz * z);
      u[n] = a.axial; v[n] = a.vertical; w[n] = a.transverse;
    }
  }
  // Centre differences inside the field, one-sided at the actual limits.
  for (let x = 0; x < nx; x++) {
    yield;
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
      const n = x * plane + y * nz + z;
      const l = x ? n - plane : n, r = x + 1 < nx ? n + plane : n;
      const b = y ? n - nz : n, t = y + 1 < ny ? n + nz : n;
      const a = z ? n - 1 : n, c = z + 1 < nz ? n + 1 : n;
      const sx = plane / ((r - l) * dx), sy = nz / ((t - b) * dy), sz = 1 / ((c - a) * dz);
      const vz = (v[c]! - v[a]!) * sz, wy = (w[t]! - w[b]!) * sy;
      spin[n] = wy - vz;
      level[n] = rotationExcess(
        (u[r]! - u[l]!) * sx, (u[t]! - u[b]!) * sy, (u[c]! - u[a]!) * sz,
        (v[r]! - v[l]!) * sx, (v[t]! - v[b]!) * sy, vz,
        (w[r]! - w[l]!) * sx, wy, (w[c]! - w[a]!) * sz,
      ) - threshold;
    }
  }
  // Seed around actual local maxima of Q, including off-axis cores. Integrate
  // in both time directions so stagnation and backflow remain possible.
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const fade = (x: number) => clamp(x / ((nx - 1) * .12)) * clamp(((nx - 1) - x) / ((nx - 1) * .2));
  function trace(x: number, y: number, z: number, phase: number, direction: number) {
    let last = -1, t = 0;
    for (let j = 0; j < 180; j++) {
      const a = (x - origin[0]) / dx, b = (y - origin[1]) / dy, c = (z - origin[2]) / dz;
      if (a < 0 || a >= nx - 1 || b < 0 || b >= ny - 1 || c < 0 || c >= nz - 1) break;
      const i = Math.floor(a), k = Math.floor(b), l = Math.floor(c);
      const n = i * plane + k * nz + l;
      let q = 0, omega = 0;
      for (let m = 0; m < 8; m++) {
        const weight = (m & 1 ? a - i : 1 - a + i) * (m & 2 ? b - k : 1 - b + k) * (m & 4 ? c - l : 1 - c + l);
        q += level[n + offsets[m]!]! * weight;
        omega += spin[n + offsets[m]!]! * weight;
      }
      if (q <= 0) break;
      const { axial, vertical, transverse } = sample(x, y, z);
      const speed = Math.hypot(axial, vertical, transverse);
      if (speed < .03) break;
      const dt = direction * Math.min(.036, Math.min(dx, dy, dz) * .52 / speed);
      const mid = sample(x + axial * dt / 2, y + vertical * dt / 2, z + transverse * dt / 2);
      const index = vertices.length / 10;
      const opacity = fade(a) * clamp(q / threshold) * clamp((179 - j) / 12);
      for (let side = -1; side <= 1; side += 2)
        vertices.push(x, y, z, axial, vertical, transverse, omega, side, t + phase, opacity);
      if (last !== -1) indices.push(last, last + 1, index, index, last + 1, index + 1);
      last = index;
      x += mid.axial * dt; y += mid.vertical * dt; z += mid.transverse * dt; t += dt;
    }
  }
  const cells = new Int32Array(size);
  const offsets = [0, plane, nz, plane + nz, 1, plane + 1, nz + 1, plane + nz + 1];
  function quad(n: number, a: number, b: number) {
    indices.push(cells[n]!, cells[n - a]!, cells[n - a - b]!, cells[n]!, cells[n - a - b]!, cells[n - b]!);
  }
  for (let x = 0; x < nx - 1; x++) {
    yield;
    for (let y = 0; y < ny - 1; y++) for (let z = 0; z < nz - 1; z++) {
      const n = x * plane + y * nz + z;
      let mask = 0;
      for (let j = 0; j < 8; j++) if (level[n + offsets[j]!]! > 0) mask |= 1 << j;
      if (!mask || mask === 255) continue;
      let px = 0, py = 0, pz = 0, gx = 0, gy = 0, gz = 0, curl = 0, hits = 0;
      for (let j = 0; j < 8; j++) {
        const i = n + offsets[j]!, a = level[i]!;
        gx += j & 1 ? -a : a; gy += j & 2 ? -a : a; gz += j & 4 ? -a : a;
        for (let bit = 1; bit <= 4; bit *= 2) {
          if (j & bit) continue;
          const k = n + offsets[j | bit]!, b = level[k]!;
          if ((a > 0) === (b > 0)) continue;
          const f = a / (a - b);
          px += bit === 1 ? f : j & 1;
          py += bit === 2 ? f : (j >> 1) & 1;
          pz += bit === 4 ? f : j >> 2;
          curl += spin[i]! * (1 - f) + spin[k]! * f;
          hits++;
        }
      }
      cells[n] = vertices.length / 10;
      const length = Math.hypot(gx / dx, gy / dy, gz / dz) || 1;
      vertices.push(origin[0] + (x + px / hits) * dx, origin[1] + (y + py / hits) * dy, origin[2] + (z + pz / hits) * dz,
        gx / dx / length, gy / dy / length, gz / dz / length, curl / hits, 0, 0, fade(x + px / hits));
      const crossing = mask & 1 ? ~mask : mask;
      if (y && z && (crossing & 2)) quad(n, nz, 1);
      if (x && z && (crossing & 4)) quad(n, plane, 1);
      if (x && y && (crossing & 16)) quad(n, plane, nz);
    }
  }
  const seedX = Math.floor(nx * .42);
  for (let y = 1; y < ny - 1; y++) for (let z = 1; z < nz - 1; z++) {
    const n = seedX * plane + y * nz + z;
    const peak = level[n]!;
    if (peak <= threshold * .25 || peak < level[n - 1]! || peak <= level[n + 1]! || peak < level[n - nz]! || peak <= level[n + nz]!) continue;
    for (let j = 0; j < 10; j++) {
      yield;
      const angle = j * 2.4, radius = (.6 + 1.6 * (j / 10)) * Math.min(dy, dz);
      const py = origin[1] + y * dy + radius * Math.cos(angle), pz = origin[2] + z * dz + radius * Math.sin(angle);
      for (const sign of [-1, 1]) trace(origin[0] + seedX * dx, py, pz, j * .127, sign);
    }
  }
}

// Geometry contains one half of a symmetric flow. Vorticity is an axial
// vector, so its streamwise component changes sign under reflection.
export function vortexVertex(projection: string) {
  return `#version 300 es
${projection}
layout(location=0) in vec3 p;
layout(location=1) in vec3 normal;
layout(location=2) in float curl;
layout(location=3) in vec3 ribbon;
uniform float mirror,pixelHeight;
out vec3 trail;
out vec3 N,V;
out float spin;
void main(){
  vec3 side=vec3(1.,1.,mirror);
  gl_Position=project(p*side);
  N=normal*side;
  V=eye-p*side;
  spin=curl*mirror;
  trail=ribbon;
  if(ribbon.x!=0.){
    vec2 tangent=vec2(dot(across,N),dot(up,N));
    vec2 lateral=vec2(-tangent.y,tangent.x)/max(.001,length(tangent));
    gl_Position.xy+=lateral*ribbon.x*2.9*gl_Position.w/pixelHeight*vec2(scale.x/scale.y,1.);
  }
}`;
}
export const vortexFragment = `#version 300 es
precision highp float;
in vec3 N,V;
in vec3 trail;
uniform float time;
in float spin;
uniform highp sampler2D sceneDepth;
uniform bool hardwareDepth,lightPaper;
out vec4 color;
void main(){
  if(!hardwareDepth&&gl_FragCoord.z>texelFetch(sceneDepth,ivec2(gl_FragCoord.xy),0).r)discard;
  vec3 n=normalize(N);
  float facing=dot(n,normalize(V));
  float rim=pow(1.-abs(facing),2.);
  vec3 cool=lightPaper?vec3(.02,.36,.68):vec3(.21,.77,1.);
  vec3 warm=lightPaper?vec3(.83,.26,.045):vec3(1.,.52,.18);
  vec3 neutral=lightPaper?vec3(.28,.36,.48):vec3(.81,.87,.94);
  vec3 ink=mix(neutral,spin<0.?cool:warm,smoothstep(.15,1.8,abs(spin)));
  float diffuse=.82+.18*dot(n,vec3(-.36,.8,.48));
  vec3 c=mix(ink*diffuse,lightPaper?ink*.65:vec3(1.),.62*rim);
  float alpha=(.11+.44*rim)*(facing<0.?.32:1.);
  if(abs(trail.x)>0.){
    // Travel is in metres of freestream advection, with the same clock
    // and an integer number of pulses per main particle cycle.
    float wave=fract((trail.y-time)*3.125);
    float pulse=smoothstep(.22,.86,wave)*(1.-smoothstep(.86,1.,wave));
    alpha=(.23+.74*pulse)*(1.-smoothstep(.03,1.,abs(trail.x)));
    c=mix(ink,lightPaper?ink*.55:vec3(1.),.45*pulse);
  }
  alpha*=trail.z*(.44+.56*smoothstep(.25,4.,abs(spin)));
  color=vec4(c*alpha,alpha);
}`;

type SurfaceBuffer = {
  upload: (mesh: Surface) => void;
  draw: () => void;
  dispose: () => void;
};

// Keep a complete surface visible during slider motion. Independently cache
// fields with different invalidation keys, e.g. wheel flow and wing wake.
function surfaceBuffer(mesh: (layout: number[]) => SurfaceBuffer) {
  const buffer = mesh([3, 3, 1, 3]);
  let job: Generator<void, Surface> | undefined;
  let ready = "", building = "";
  return {
    prepare(key: string, build: () => Generator<void, Surface>, deadline: number) {
      if (ready === key) {
        job = undefined;
        return true;
      }
      if (!job) {
        building = key;
        job = build();
      }
      while (performance.now() < deadline) {
        const step = job.next();
        if (step.done) {
          buffer.upload(step.value);
          ready = building;
          job = undefined;
          return ready === key;
        }
      }
      return false;
    },
    cancel() { job = undefined; },
    draw: buffer.draw,
    dispose: buffer.dispose,
  };
}

export function vortexPass(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  mesh: (layout: number[]) => SurfaceBuffer,
) {
  const wheels = surfaceBuffer(mesh), wake = surfaceBuffer(mesh);
  const mirror = gl.getUniformLocation(program, "mirror");
  const light = gl.getUniformLocation(program, "lightPaper");
  const hardware = gl.getUniformLocation(program, "hardwareDepth");
  const depth = gl.getUniformLocation(program, "sceneDepth");
  const pixels = gl.getUniformLocation(program, "pixelHeight");
  let initialized = false;
  return {
    draw(key: string, wheelField: (() => Generator<void, Surface>) | null, wingField: () => Generator<void, Surface>,
      project: () => void, direct: boolean, lightPaper: boolean) {
      const until = performance.now() + (initialized ? 1.5 : 3);
      const tyresReady = !wheelField || wheels.prepare("wheels", wheelField, until);
      const wakeReady = wake.prepare(key, wingField, until);
      if (wakeReady) initialized = true;
      gl.useProgram(program);
      project();
      gl.uniform1f(pixels, gl.drawingBufferHeight);
      gl.uniform1i(hardware, direct ? 1 : 0);
      gl.uniform1i(depth, direct ? 0 : 2);
      gl.uniform1i(light, lightPaper ? 1 : 0);
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      for (let side = -1; side <= 1; side += 2) {
        gl.uniform1f(mirror, side);
        if (wheelField) wheels.draw();
        wake.draw();
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      return tyresReady && wakeReady;
    },
    cancel() { wheels.cancel(); wake.cancel(); },
    dispose() { wheels.dispose(); wake.dispose(); gl.deleteProgram(program); },
  };
}
