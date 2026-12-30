type Resource = GPUTexture | GPUTextureView | GPUBuffer | GPUSampler;
/** What a shader reads and writes: each name, and its type as WGSL declares it. */
type Bindings = Record<string, string>;

export type Kernel<Names extends string = string> = {
  pipeline: GPUComputePipeline | GPURenderPipeline;
  /** The bind group for these resources, made once for each `key`. */
  bound(key: string | number, resources: () => Record<Names, Resource>): GPUBindGroup;
  /** Drops the bind groups made, whose resources are gone. */
  forget(): void;
};

function declared(bindings: Bindings): string {
  return Object.entries(bindings)
    .map(([name, type], index) => {
      const space = /^(uniform|storage)/.exec(type) ? /^([^:]+):\s*(.*)$/.exec(type) : null;
      return space ? `@group(0) @binding(${index}) var<${space[1]}> ${name}: ${space[2]};` : `@group(0) @binding(${index}) var ${name}: ${type};`;
    })
    .join("\n");
}

function kernelOf<Names extends string>(device: GPUDevice, pipeline: Kernel["pipeline"], names: Names[]): Kernel<Names> {
  const made = new Map<string | number, GPUBindGroup>();
  const bound: Kernel<Names>["bound"] = (key, resources) => {
    let group = made.get(key);
    if (!group) {
      const all = resources();
      group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: names.map((name, binding) => {
          const resource = all[name];
          return { binding, resource: resource instanceof GPUBuffer ? { buffer: resource } : resource instanceof GPUTexture ? resource.createView() : resource };
        }),
      });
      made.set(key, group);
    }
    return group;
  };
  return { pipeline, bound, forget: () => made.clear() };
}

async function compiled(device: GPUDevice, label: string, code: string): Promise<GPUShaderModule> {
  const shader = device.createShaderModule({ label, code });
  const { messages } = await shader.getCompilationInfo();
  const wrong = messages.find(({ type }) => type === "error");
  if (wrong) throw new Error(`${label} ${wrong.lineNum}:${wrong.linePos} ${wrong.message}`);
  return shader;
}

export async function computeKernel<B extends Bindings>(device: GPUDevice, label: string, bindings: B, code: string, constants?: Record<string, number>): Promise<Kernel<keyof B & string>> {
  const module = await compiled(device, label, `${declared(bindings)}\n${code}`);
  const pipeline = await device.createComputePipelineAsync({ label, layout: "auto", compute: { module, constants } });
  return kernelOf(device, pipeline, Object.keys(bindings) as (keyof B & string)[]);
}

export async function drawKernel<B extends Bindings>(device: GPUDevice, label: string, bindings: B, code: string, target: GPUColorTargetState, topology: GPUPrimitiveTopology, samples = 1): Promise<Kernel<keyof B & string>> {
  const module = await compiled(device, label, `${declared(bindings)}\n${code}`);
  const pipeline = await device.createRenderPipelineAsync({ label, layout: "auto", vertex: { module }, fragment: { module, targets: [target] }, primitive: { topology }, multisample: { count: samples } });
  return kernelOf(device, pipeline, Object.keys(bindings) as (keyof B & string)[]);
}
