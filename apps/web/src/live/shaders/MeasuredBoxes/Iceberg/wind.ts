/** The wind's waves, too short for the sea's own grid: one patch of them, which repeats, for the surface to be shaded with. */
const PATCH = 128;
/** How much of the sea one patch covers, in the box's units. */
export const PATCH_SPAN = 3;
const LEVELS = 4;
const WAVES = 32;
const LONGEST = 1.5;
const SHORTEST = 0.08;
/** The wind blows with the current, and the waves run up to about this far to either side of it. */
const WIND = -0.35;
const SPREAD = 0.75;
/** How steep the sea is on average, as a slope. */
const STEEP = 0.17;
/** Longer waves run faster, by the square root of their length. */
const HEAVY = 1.7;

const blowing = `
struct Wave { along:vec2f, slope:f32, quick:f32 }
@group(0) @binding(0) var<storage,read> waves:array<Wave,${WAVES}>;
@group(0) @binding(1) var<uniform> seconds:vec4f;
@group(0) @binding(2) var blown:texture_storage_2d<rgba16float,write>;

// Each level leaves out the waves too short for it, and keeps how steep those were for the glint of the sun.
@compute @workgroup_size(8,8)
fn blow(@builtin(global_invocation_id) id:vec3u) {
  let size=f32(textureDimensions(blown).x);
  let at=(vec2f(id.xy)+.5)/size;
  var slope=vec2f(0.);
  var pinch=0.;
  var lost=0.;
  for(var i=0u;i<${WAVES}u;i++){
    let wave=waves[i];
    let long=length(wave.along);
    let kept=1.-smoothstep(.22,.42,long/size);
    lost+=wave.slope*wave.slope*(1.-kept*kept)*.5;
    if(kept<=0.){continue;}
    let turn=6.2831853*dot(wave.along,at)-wave.quick*seconds.x+f32(i)*2.399;
    slope-=wave.along/long*(wave.slope*kept*sin(turn));
    pinch+=wave.slope*kept*cos(turn);
  }
  // Water circles as a wave passes, which draws the crests together and the troughs apart.
  textureStore(blown,id.xy,vec4f(slope/max(.35,1.-pinch*1.15),pinch,lost));
}`;

export const windPipeline = (device: GPUDevice) =>
  device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code: blowing }), entryPoint: "blow" } });

/** Whole numbers of waves across the patch each way, so that it repeats without a seam. */
function windWaves() {
  const waves = new Float32Array(WAVES * 4);
  for (let i = 0; i < WAVES; i++) {
    const long = LONGEST * (SHORTEST / LONGEST) ** (i / (WAVES - 1));
    // Turned by the golden ratio, so that waves of nearly one length never run nearly one way.
    const turn = WIND + SPREAD * (((i * 0.618034) % 1) * 2 - 1);
    const x = Math.round((Math.cos(turn) * PATCH_SPAN) / long);
    const z = Math.round((Math.sin(turn) * PATCH_SPAN) / long);
    const speed = Math.sqrt((HEAVY * 2 * Math.PI * Math.hypot(x, z)) / PATCH_SPAN);
    // The longer waves stand out over the chop.
    const share = 1.6 * (1 - (0.8 * i) / (WAVES - 1));
    waves.set([x, z, STEEP * Math.sqrt(2 / WAVES) * share, speed], i * 4);
  }
  return waves;
}

export function createWind(device: GPUDevice, pipeline: GPUComputePipeline) {
  const { queue } = device;
  const { STORAGE, UNIFORM, COPY_DST } = GPUBufferUsage;
  const texture = device.createTexture({
    size: [PATCH, PATCH], mipLevelCount: LEVELS, format: "rgba16float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const given = windWaves();
  const waves = device.createBuffer({ size: given.byteLength, usage: STORAGE | COPY_DST });
  queue.writeBuffer(waves, 0, given);
  const now = new Float32Array(4);
  const clock = device.createBuffer({ size: now.byteLength, usage: UNIFORM | COPY_DST });
  const levels = Array.from({ length: LEVELS }, (_, baseMipLevel) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: waves } }, { binding: 1, resource: { buffer: clock } }, { binding: 2, resource: texture.createView({ baseMipLevel, mipLevelCount: 1 }) },
  ] }));
  let blown = -1;
  return {
    view: texture.createView(),
    /** Brings the waves on to a moment, if they are not there already. */
    blow(encoder: GPUCommandEncoder, seconds: number) {
      if (seconds === blown) return;
      blown = now[0] = seconds;
      queue.writeBuffer(clock, 0, now);
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      levels.forEach((level, i) => {
        pass.setBindGroup(0, level);
        const groups = (PATCH >> i) / 8;
        pass.dispatchWorkgroups(groups, groups);
      });
      pass.end();
    },
    dispose() {
      texture.destroy();
      waves.destroy();
      clock.destroy();
    },
  };
}
