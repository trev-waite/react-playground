import { beginLink } from "./glCanvas";

/** Something to draw into, and any buffers it has besides its picture. */
type Surface = { frame: WebGLFramebuffer; width: number; height: number; texture?: WebGLTexture; buffers?: readonly WebGLRenderbuffer[] };
export type Target = Surface & { texture: WebGLTexture };

/**
 * Links shaders one at a time, yielding while each is still at it off the page's thread, where the browser can. Given
 * them all at once, Safari holds the page at the first question until every one is done. Null if any will not link.
 */
export function* linkPrograms<Name extends string>(gl: WebGL2RenderingContext, sources: Readonly<Record<Name, readonly [vertex: string, fragment: string]>>): Generator<undefined, Record<Name, WebGLProgram> | null, undefined> {
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const programs = {} as Record<Name, WebGLProgram>;
  let link: ReturnType<typeof beginLink> = null;
  let whole = false;
  try {
    for (const name of Object.keys(sources) as Name[]) {
      const [vertex, fragment] = sources[name];
      link = beginLink(gl, vertex, fragment);
      while (link && parallel && !gl.getProgramParameter(link.program, parallel.COMPLETION_STATUS_KHR) && !gl.isContextLost()) yield;
      const program = link?.finish();
      link = null;
      if (!program) return null;
      programs[name] = program;
    }
    whole = true;
    return programs;
  } finally {
    if (!whole) {
      link?.dispose();
      for (const program of Object.values<WebGLProgram>(programs)) gl.deleteProgram(program);
    }
  }
}

/** Whether a picture can hold light brighter than white. Older phones have only the half float extension; either will do. */
export function canGlow(gl: WebGL2RenderingContext): boolean {
  return Boolean(gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float"));
}

export type GlStore = ReturnType<typeof createStore>;

/** Makes textures, buffers, and the like, and remembers them, so `dispose` frees every one along with `programs`. */
export function createStore(gl: WebGL2RenderingContext, programs: Readonly<Record<string, WebGLProgram>>) {
  const textures = new Set<WebGLTexture>();
  const frames = new Set<WebGLFramebuffer>();
  const rendered = new Set<WebGLRenderbuffer>();
  const buffers: WebGLBuffer[] = [];
  const arrays: WebGLVertexArrayObject[] = [];
  const empty = gl.createVertexArray();
  arrays.push(empty);

  /** Left bound to TEXTURE_2D, for its first image. */
  function texture(wrap: number, filter: number, magnify: number = gl.LINEAR): WebGLTexture {
    const made = gl.createTexture();
    textures.add(made);
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, magnify);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return made;
  }

  /** A frame, left bound to FRAMEBUFFER. */
  function frame(): WebGLFramebuffer {
    const made = gl.createFramebuffer();
    frames.add(made);
    gl.bindFramebuffer(gl.FRAMEBUFFER, made);
    return made;
  }

  /** Gives the bound frame a buffer of its own, with `looks` samples to a pixel. */
  function attach(attachment: number, format: number, width: number, height: number, looks: number): WebGLRenderbuffer {
    const made = gl.createRenderbuffer();
    rendered.add(made);
    gl.bindRenderbuffer(gl.RENDERBUFFER, made);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, looks, format, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, made);
    return made;
  }

  return {
    /** With nothing in it, for a program whose vertices need only their number. */
    empty,
    texture,

    /** A block of texels, smoothed between, left bound to TEXTURE_3D for its first image. */
    block(wrap: number): WebGLTexture {
      const made = gl.createTexture();
      textures.add(made);
      gl.bindTexture(gl.TEXTURE_3D, made);
      for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, filter, gl.LINEAR);
      for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, side, wrap);
      return made;
    },

    /** A texture to draw into, left bound to FRAMEBUFFER. Any filter but LINEAR gives it room for smaller levels. */
    target(width: number, height: number, format: number, wrap: number = gl.CLAMP_TO_EDGE, filter: number = gl.LINEAR): Target {
      const made = texture(wrap, filter);
      const levels = filter === gl.LINEAR ? 1 : Math.floor(Math.log2(Math.max(width, height))) + 1;
      gl.texStorage2D(gl.TEXTURE_2D, levels, format, width, height);
      const into = frame();
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, made, 0);
      return { texture: made, frame: into, width, height };
    },

    /** The same target, with depth and stencil. */
    withDepth(target: Target): Target {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
      return { ...target, buffers: [attach(gl.DEPTH_STENCIL_ATTACHMENT, gl.DEPTH24_STENCIL8, target.width, target.height, 0)] };
    },

    /** Only depth, as a texture. */
    depth(width: number, height: number): Target {
      const made = texture(gl.CLAMP_TO_EDGE, gl.LINEAR);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, width, height);
      const into = frame();
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, made, 0);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
      return { texture: made, frame: into, width, height };
    },

    /** Color, depth, and stencil with several looks to a pixel, which smooths edges. It has no texture: copy it into a target to use it. */
    looks(width: number, height: number, looks: number): Surface {
      const into = frame();
      const buffers = [attach(gl.COLOR_ATTACHMENT0, gl.RGBA8, width, height, looks), attach(gl.DEPTH_STENCIL_ATTACHMENT, gl.DEPTH24_STENCIL8, width, height, looks)];
      return { frame: into, buffers, width, height };
    },

    buffer(): WebGLBuffer {
      const made = gl.createBuffer();
      buffers.push(made);
      return made;
    },

    array(): WebGLVertexArrayObject {
      const made = gl.createVertexArray();
      arrays.push(made);
      return made;
    },

    release({ texture, frame, buffers = [] }: Surface) {
      if (texture) {
        gl.deleteTexture(texture);
        textures.delete(texture);
      }
      gl.deleteFramebuffer(frame);
      frames.delete(frame);
      for (const buffer of buffers) {
        gl.deleteRenderbuffer(buffer);
        rendered.delete(buffer);
      }
    },

    /** Uses a program, with `inputs` on its first texture units, to draw into a target or, given null, the canvas. */
    bind(program: WebGLProgram, into: Target | null, inputs: readonly WebGLTexture[] = []) {
      gl.useProgram(program);
      inputs.forEach((input, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, input);
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, into?.frame ?? null);
      if (into) gl.viewport(0, 0, into.width, into.height);
    },

    /** Runs the program over everything it draws into. */
    cover() {
      gl.bindVertexArray(empty);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },

    /** Runs a program whose vertices need only their number, over the strip of four that make a quad. */
    quad() {
      gl.bindVertexArray(empty);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },

    dispose() {
      for (const program of Object.values(programs)) gl.deleteProgram(program);
      for (const made of textures) gl.deleteTexture(made);
      for (const frame of frames) gl.deleteFramebuffer(frame);
      for (const buffer of rendered) gl.deleteRenderbuffer(buffer);
      for (const buffer of buffers) gl.deleteBuffer(buffer);
      for (const array of arrays) gl.deleteVertexArray(array);
    },
  };
}
