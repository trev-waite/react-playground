import { HALF } from "./floating";

/** Two samples for every cell of the old waterline grid. */
export const CELLS = 192;
/** A 160 m wave travels at about 16 m/s, in a box running at eight times real speed. */
const RUN = 1.4;
const WIDTH = (2 * HALF) / (CELLS - 1);
export const STEP = 1 / 60;
const COURANT = RUN * STEP / WIDTH;
/** How fast the surface drifts, across and along, with whatever floats on it. */
export const CURRENT = [0.23, -0.085] as const;
/** Forces add up as whole numbers, this many to one. */
export const SCALE = 1048576;

/** The long swell under the waves the ice makes. */
export const SWELL = `
fn swell(p:vec2f,t:f32) -> f32 {
  return .016*sin(p.x*1.9+p.y*.7+t*1.5)+.012*sin(p.x*-1.1+p.y*2.6+t*1.9)+.007*sin(p.x*3.7+p.y*2.9-t*2.7);
}`;

export const waves = `
struct Force { lift: atomic<i32>, churn: atomic<i32> }
@group(0) @binding(0) var<storage,read_write> force: array<Force>;
@group(0) @binding(1) var<storage,read> contacts: array<vec4f>;
@group(0) @binding(2) var previous: texture_2d<f32>;
@group(0) @binding(3) var next: texture_storage_2d<rgba16float,write>;
const N = ${CELLS};

// Several moving faces can displace the same patch of water in one tick.
@compute @workgroup_size(64)
fn disturb(@builtin(global_invocation_id) id: vec3u) {
  if(id.x >= u32(contacts[0].x)){return;}
  let hit = contacts[id.x+1];
  let center = vec2i(round(hit.xy));
  for(var j = -3; j <= 3; j++) {
    for(var i = -3; i <= 3; i++) {
      let q = center + vec2i(i,j);
      if(any(q<vec2i(1)) || any(q>=vec2i(N-1))){continue;}
      let w = max(vec2f(0),1.-abs(vec2f(q)-hit.xy)*.25);
      let impulse = vec2i(round(hit.zw*(w.x*w.y*${SCALE}.)));
      atomicAdd(&force[q.y*N+q.x].lift,impulse.x);
      atomicAdd(&force[q.y*N+q.x].churn,impulse.y);
    }
  }
}

@compute @workgroup_size(8,8)
fn propagate(@builtin(global_invocation_id) id: vec3u) {
  let q = vec2i(id.xy);
  let at = q.y*N+q.x;
  let here = textureLoad(previous,q,0);
  let inner = clamp(q,vec2i(1),vec2i(N-2));
  if(any(q!=inner)){
    // A one-way boundary lets outgoing waves pass through the box.
    let h = mix(here.r,textureLoad(previous,inner,0).r,${COURANT});
    textureStore(next,q,vec4f(h,0,0,0));
    return;
  }
  let x = vec2i(1,0);
  let y = vec2i(0,1);
  let behind = textureLoad(previous,q-x,0);
  let beside = textureLoad(previous,q+y,0);
  let laplace = textureLoad(previous,q+x,0).r + behind.r + beside.r + textureLoad(previous,q-y,0).r - 4.*here.r;
  let lift = f32(atomicExchange(&force[at].lift,0))/${SCALE}.;
  let churn = f32(atomicExchange(&force[at].churn,0))/${SCALE}.;
  // A slight pull back to its level, as pushes that do not cancel would otherwise raise or lower the whole sea.
  let v = (here.b + lift - here.r*${0.15 * STEP} + ${COURANT ** 2 / STEP}*laplace) * ${Math.exp(-0.22 * STEP)};
  let h = clamp(here.r + v*${STEP},-.6,.6);
  // Short, steep compressive waves entrain air in the berg's wake.
  let breaking = smoothstep(.003,.02,-laplace)*smoothstep(.08,.36,v);
  // The current carries foam along, and it spreads as it goes.
  let carried = here.g+(behind.g-here.g)*${(CURRENT[0] * STEP / WIDTH).toFixed(4)}+(beside.g-here.g)*${(-CURRENT[1] * STEP / WIDTH).toFixed(4)};
  let foam = min(1.,carried+churn+breaking*.14)*${Math.exp(-0.16 * STEP)};
  textureStore(next,q,vec4f(h,foam,v,laplace));
}
`;

export function wavePipelines(device: GPUDevice) {
  const module = device.createShaderModule({ code: waves });
  const make = (entryPoint: string) => device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint } });
  return Promise.all([make("disturb"), make("propagate")]);
}

export type Sea = ReturnType<typeof createSea>;

export function createSea(device: GPUDevice, [disturb, propagate]: Awaited<ReturnType<typeof wavePipelines>>) {
  const { queue } = device;
  const field = () => device.createTexture({
    size: [CELLS, CELLS], format: "rgba16float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const water = [field(), field()] as const;
  const views = water.map(t => t.createView());
  const force = device.createBuffer({ size: CELLS * CELLS * 8, usage: GPUBufferUsage.STORAGE });
  const contacts = new Float32Array(4096 * 4);
  const input = device.createBuffer({ size: contacts.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const hits = device.createBindGroup({ layout: disturb.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: force } }, { binding: 1, resource: { buffer: input } },
  ] });
  const phases = views.map((from, i) => device.createBindGroup({ layout: propagate.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: force } }, { binding: 2, resource: from }, { binding: 3, resource: views[1 - i]! },
  ] }));
  let count = 0;
  let current = 0;
  return {
    views,
    force,
    get current() { return current; },
    stir(x: number, z: number, vx: number, vy: number, vz: number, seconds: number) {
      if (Math.abs(x) >= HALF || Math.abs(z) >= HALF || count >= contacts.length / 4 - 1) return;
      const at = ++count * 4;
      contacts[at] = (x + HALF) / WIDTH;
      contacts[at + 1] = (z + HALF) / WIDTH;
      contacts[at + 2] = Math.max(-2.2, Math.min(2.2, vy)) * seconds * 1.5;
      contacts[at + 3] = Math.max(0, Math.sqrt(vx * vx + vy * vy + vz * vz) - 0.12) * seconds * 2.6;
    },
    /** Moves the water on by a moment. `also` goes first in the same pass. */
    step(also?: (pass: GPUComputePassEncoder) => void) {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      also?.(pass);
      if (count) {
        contacts[0] = count;
        queue.writeBuffer(input, 0, contacts, 0, (count + 1) * 4);
        pass.setPipeline(disturb);
        pass.setBindGroup(0, hits);
        pass.dispatchWorkgroups(Math.ceil(count / 64));
        count = 0;
      }
      pass.setPipeline(propagate);
      pass.setBindGroup(0, phases[current]!);
      pass.dispatchWorkgroups(CELLS / 8, CELLS / 8);
      pass.end();
      queue.submit([encoder.finish()]);
      current = 1 - current;
    },
    dispose() {
      for (const image of water) image.destroy();
      force.destroy();
      input.destroy();
    },
  };
}
