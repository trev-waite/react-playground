/** Periodic ice grain, with the analytic gradient in RGB and the height in alpha. */
const NOISE = 128;

const grain = `
@group(0) @binding(0) var into: texture_storage_3d<rgba8unorm,write>;
@group(0) @binding(1) var source: texture_3d<f32>;
@group(0) @binding(2) var linear: sampler;
fn dice(p:vec3u,cells:u32) -> f32 {
  let q=p%vec3u(cells);
  var n=(q.x*374761393u)^(q.y*668265263u)^(q.z*1274126177u)^(cells*1103515245u);
  n=(n^(n>>13u))*1274126177u;
  return f32((n^(n>>16u))&0xffffffu)/16777215.;
}
fn lump(at:vec3f,cells:u32) -> vec4f {
  let p=at*f32(cells);
  let i=vec3u(p);
  let f=fract(p);
  let u=f*f*f*(f*(f*6.-15.)+10.);
  let du=30.*f*f*(f*(f-2.)+1.);
  let e=vec2u(0,1);
  let a=dice(i,cells);
  let b=dice(i+e.yxx,cells);
  let c=dice(i+e.xyx,cells);
  let d=dice(i+e.yyx,cells);
  let g=dice(i+e.xxy,cells);
  let h=dice(i+e.yxy,cells);
  let j=dice(i+e.xyy,cells);
  let k=dice(i+e.yyy,cells);
  let k1=b-a;
  let k2=c-a;
  let k3=g-a;
  let k4=a-b-c+d;
  let k5=a-c-g+j;
  let k6=a-b-g+h;
  let k7=-a+b+c-d+g-h-j+k;
  return vec4f(a+k1*u.x+k2*u.y+k3*u.z+k4*u.x*u.y+k5*u.y*u.z+k6*u.z*u.x+k7*u.x*u.y*u.z,
    du*vec3f(k1+k4*u.y+k6*u.z+k7*u.y*u.z,k2+k5*u.z+k4*u.x+k7*u.z*u.x,k3+k6*u.x+k5*u.y+k7*u.x*u.y)*f32(cells));
}
@compute @workgroup_size(4,4,4)
fn carve(@builtin(global_invocation_id) id:vec3u){
  let at=(vec3f(id)+.5)/f32(textureDimensions(into).x);
  var sum=vec4f(0.);
  var weight=.5;
  var cells=5u;
  for(var i=0;i<5;i++){
    var n=lump(at,cells)*2.-vec4f(1.,0.,0.,0.);
    if(i%2==1){ n=vec4f(1.-2.*abs(n.x),-2.*sign(n.x)*n.yzw); }
    sum+=n*weight;
    weight*=.55;
    cells*=2u;
  }
  textureStore(into,id,vec4f(sum.yzw/52.+.5,sum.x*.62+.5));
}
@compute @workgroup_size(4,4,4)
fn shrink(@builtin(global_invocation_id) id:vec3u){
  let size=textureDimensions(into);
  if(any(id>=size)){return;}
  textureStore(into,id,textureSampleLevel(source,linear,(vec3f(id)+.5)/vec3f(size),0.));
}
`;

export function grainPipelines(device: GPUDevice) {
  const module = device.createShaderModule({ code: grain });
  const make = (entryPoint: string) => device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint } });
  return Promise.all([make("carve"), make("shrink")]);
}

export function makeGrain(device: GPUDevice, [fill, shrink]: Awaited<ReturnType<typeof grainPipelines>>, linear: GPUSampler) {
  const levels = Math.log2(NOISE) + 1;
  const texture = device.createTexture({
    size: [NOISE, NOISE, NOISE], dimension: "3d", mipLevelCount: levels, format: "rgba8unorm", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  const level = (baseMipLevel: number) => texture.createView({ baseMipLevel, mipLevelCount: 1 });
  for (let i = 0; i < levels; i++) {
    const pipeline = i ? shrink : fill;
    const entries: GPUBindGroupEntry[] = [{ binding: 0, resource: level(i) }];
    if (i) entries.push({ binding: 1, resource: level(i - 1) }, { binding: 2, resource: linear });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }));
    const groups = Math.ceil((NOISE >> i) / 4);
    pass.dispatchWorkgroups(groups, groups, groups);
  }
  pass.end();
  device.queue.submit([encoder.finish()]);
  return texture;
}
