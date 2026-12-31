import type { Vector } from "@/live/shaders/MeasuredBoxes/view";
import { DENSITY, GRAVITY, HALF } from "./floating";
import { CELLS, CURRENT, SCALE, STEP, SWELL, type Sea } from "./sea";

/** What a break throws off: chips of ice, which fall, bob up and drift until they melt, and then spray and powdered snow. */
export const CHIPS = 3072;
export const DROPS = 5120;
const FLOATS = 8;
/** The longest that any of it lasts, in seconds. */
const LASTS = 26;
/** Contacts slower than this throw up no spray. */
const CALM = 0.35;

export const BIT = `struct Bit { place:vec3f, life:f32, speed:vec3f, size:f32 }`;

const falling = `
${BIT}
struct Force { lift: atomic<i32>, churn: atomic<i32> }
@group(0) @binding(0) var<storage,read_write> bits: array<Bit>;
@group(0) @binding(1) var<storage,read_write> force: array<Force>;
@group(0) @binding(2) var sea: texture_2d<f32>;
@group(0) @binding(3) var linear: sampler;
@group(0) @binding(4) var<uniform> seconds: f32;
${SWELL}
const HALF = ${HALF};
const G = ${GRAVITY};
const DT = ${STEP};
@compute @workgroup_size(64)
fn fall(@builtin(global_invocation_id) id: vec3u) {
  var bit = bits[id.x];
  if(bit.life<=0.){return;}
  bit.life -= DT;
  let at = (bit.place.xz/HALF*.5+.5)*${CELLS - 1}.;
  let under = textureSampleLevel(sea,linear,(at+.5)/${CELLS}.,0.).r+swell(bit.place.xz,seconds)-bit.place.y;
  if(id.x>=${CHIPS}u){
    // Fine powder hangs in the air. Heavy drops fall back in.
    bit.speed.y -= G*DT;
    bit.speed *= exp(-DT*(.3+bit.size*34.));
    if(under>0.){bit.life=0.;}
  }else if(under<=-bit.size){
    bit.speed.y -= G*DT;
  }else{
    if(bit.speed.y<-.7){
      let cell = vec2i(round(at));
      if(all(cell>vec2i(1)) && all(cell<vec2i(${CELLS - 2}))){
        let weight = min(1.,bit.size*bit.size*260.);
        for(var j=-1;j<=1;j++){
          for(var i=-1;i<=1;i++){
            let share = weight*f32((2-abs(i))*(2-abs(j)))*.25;
            let k = (cell.y+j)*${CELLS}+cell.x+i;
            atomicAdd(&force[k].lift,i32(bit.speed.y*share*.42*${SCALE}.));
            atomicAdd(&force[k].churn,i32(share*.30*${SCALE}.));
          }
        }
      }
      bit.speed *= vec3f(.55,.32,.55);
    }
    // Lighter than sea water by more than it is, so that enough of each chip shows.
    let sunk = clamp(under/bit.size*.5+.5,0.,1.);
    bit.speed.y += G*(sunk/${(DENSITY * 0.8).toFixed(3)}-1.)*DT;
    bit.speed = mix(vec3f(${CURRENT[0]},0.,${CURRENT[1]}),bit.speed,vec3f(exp(-DT*1.3),exp(-DT*4.2),exp(-DT*1.3)));
  }
  bit.place += bit.speed*DT;
  if(any(abs(bit.place.xz)>vec2f(HALF-bit.size))){bit.life=0.;}
  bits[id.x]=bit;
}`;

export const debrisPipeline = (device: GPUDevice) =>
  device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code: falling }), entryPoint: "fall" } });

export type Debris = ReturnType<typeof createDebris>;

export function createDebris(device: GPUDevice, pipeline: GPUComputePipeline, sea: Sea, linear: GPUSampler) {
  const { queue } = device;
  const { STORAGE, UNIFORM, COPY_DST } = GPUBufferUsage;
  const bits = device.createBuffer({ size: (CHIPS + DROPS) * FLOATS * 4, usage: STORAGE | COPY_DST });
  const clock = device.createBuffer({ size: 16, usage: UNIFORM | COPY_DST });
  const groups = sea.views.map(water => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: bits } }, { binding: 1, resource: { buffer: sea.force } }, { binding: 2, resource: water }, { binding: 3, resource: linear }, { binding: 4, resource: { buffer: clock } },
  ] }));

  /** Takes new bits in turn, each in place of the oldest, and sends them over together. */
  function ring(first: number, count: number) {
    const fresh = new Float32Array(count * FLOATS);
    let from = 0;
    let to = 0;
    function send() {
      if (to > from) queue.writeBuffer(bits, (first + from) * FLOATS * 4, fresh, from * FLOATS, (to - from) * FLOATS);
      from = to = to % count;
    }
    return {
      add(place: Vector, life: number, vx: number, vy: number, vz: number, size: number) {
        fresh.set(place, to * FLOATS);
        fresh.set([life, vx, vy, vz, size], to * FLOATS + 3);
        if (++to === count) send();
      },
      send,
    };
  }
  const chips = ring(0, CHIPS);
  const drops = ring(CHIPS, DROPS);
  let left = 0;
  const some = (most: number) => (Math.random() - 0.5) * 2 * most;

  return {
    bits,
    get any() {
      return left > 0;
    },
    /** Lets go what a break shook loose along its rim. `place` and `turn` take a point and a direction to the box. */
    crumble(rim: Float32Array, place: (point: Vector) => Vector, turn: (way: Vector) => Vector, speed: Vector) {
      const points = rim.length / 6;
      if (!points) return;
      left = LASTS;
      for (let i = 0; i < CHIPS * 0.4; i++) {
        const at = Math.floor(Math.random() * points) * 6;
        const out = turn([rim[at + 3]!, rim[at + 4]!, rim[at + 5]!]);
        const [x, y, z] = place([rim[at]! + some(0.14), rim[at + 1]! + some(0.14), rim[at + 2]! + some(0.14)]);
        const push = 0.2 + Math.random();
        const here: Vector = [x + out[0] * 0.3, y + out[1] * 0.3, z + out[2] * 0.3];
        // Many small, few large, as broken things are.
        chips.add(here, LASTS * (0.5 + Math.random() * 0.5), speed[0] + out[0] * push + some(0.35), speed[1] + Math.random() * 0.9, speed[2] + out[2] * push + some(0.35), 0.014 + 0.075 * Math.random() ** 4);
        for (let puff = 0; y > 0.05 && puff < 6; puff++) {
          drops.add([here[0] + some(0.16), here[1] + some(0.16), here[2] + some(0.16)], 0.8 + Math.random() * 1.9, speed[0] + out[0] * push + some(0.5), some(0.5), speed[2] + out[2] * push + some(0.5), 0.06 + Math.random() ** 2 * 0.09);
        }
      }
    },
    /** Throws up spray where ice moves fast through the surface. `outX` and `outZ` say how far out from the middle of the ice, and which way. */
    splash(x: number, z: number, outX: number, outZ: number, speed: number) {
      if (speed < CALM || Math.random() > (speed - CALM) * 1.2 * (outX * outX + outZ * outZ)) return;
      left = Math.max(left, 3);
      drops.add([x + outX * 0.35 + some(0.1), 0.05, z + outZ * 0.35 + some(0.1)], 0.7 + Math.random(), outX * speed + some(0.4), 0.6 + Math.random() * speed * 2.2, outZ * speed + some(0.4), 0.012 + Math.random() ** 2 * 0.06);
    },
    move(pass: GPUComputePassEncoder, seconds: number) {
      if (left <= 0) return;
      left -= STEP;
      chips.send();
      drops.send();
      queue.writeBuffer(clock, 0, new Float32Array([seconds]));
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, groups[sea.current]!);
      pass.dispatchWorkgroups((CHIPS + DROPS) / 64);
    },
    dispose() {
      bits.destroy();
      clock.destroy();
    },
  };
}
