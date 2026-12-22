export type ShadowAtlas = { depth: WebGLTexture | null; target: WebGLFramebuffer | null };

// A moving dye phase needs only the resolved colour and depth. Keep MSAA on
// the hard edges of the body and sample the depth when compositing traces.
export function frozenScene(gl: WebGL2RenderingContext) {
  const target = gl.createFramebuffer(),
    resolved = gl.createFramebuffer(),
    final = gl.createFramebuffer();
  const finalImage = gl.createTexture(),
    finalZ = gl.createTexture();
  const rgba = gl.createRenderbuffer(),
    depth = gl.createRenderbuffer();
  const image = gl.createTexture(),
    z = gl.createTexture();
  let width = 0,
    height = 0;
  const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
  function attach(
    buffer: WebGLRenderbuffer | null,
    texture: WebGLTexture | null,
    format: number,
    slot: number,
    type: number,
    layout: number,
  ) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, slot, gl.RENDERBUFFER, buffer);
    gl.bindFramebuffer(gl.FRAMEBUFFER, resolved);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, layout, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, slot, gl.TEXTURE_2D, texture, 0);
  }
  function copy(mask: number) {
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, mask, gl.NEAREST);
  }
  return {
    resize() {
      if (width === gl.drawingBufferWidth && height === gl.drawingBufferHeight) return false;
      width = gl.drawingBufferWidth;
      height = gl.drawingBufferHeight;
      gl.activeTexture(gl.TEXTURE2);
      attach(rgba, image, gl.RGBA8, gl.COLOR_ATTACHMENT0, gl.UNSIGNED_BYTE, gl.RGBA);
      attach(depth, z, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT, gl.UNSIGNED_INT, gl.DEPTH_COMPONENT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, final);
      for (const [texture, format, slot, type, layout] of [
        [finalImage, gl.RGBA8, gl.COLOR_ATTACHMENT0, gl.UNSIGNED_BYTE, gl.RGBA],
        [finalZ, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT, gl.UNSIGNED_INT, gl.DEPTH_COMPONENT],
      ] as const) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, layout, type, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, slot, gl.TEXTURE_2D, texture, 0);
      }
      gl.bindTexture(gl.TEXTURE_2D, z);
      return true;
    },
    begin(orbit: boolean) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, orbit ? resolved : target);
      gl.enable(gl.DEPTH_TEST);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    },
    resolve() {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolved);
      // WebKit can lose the colour when one blit resolves both.
      copy(gl.COLOR_BUFFER_BIT);
      copy(gl.DEPTH_BUFFER_BIT);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target);
    },
    restore() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, image);
      gl.activeTexture(gl.TEXTURE1);
      gl.depthFunc(gl.ALWAYS);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthFunc(gl.LESS);
    },
    // Show the finished colour as it is, or bind the finished colour and depth on units 5 and 6 for the contour
    // pass, resolving the multisampled target into its own pair first.
    present(multisampled: boolean, line: boolean) {
      if (!line) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, multisampled ? target : resolved);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        // Clear before blitting so the browser cannot defer its canvas clear until the dye draw.
        gl.clear(gl.COLOR_BUFFER_BIT);
        copy(gl.COLOR_BUFFER_BIT);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return;
      }
      if (multisampled) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, final);
        copy(gl.COLOR_BUFFER_BIT);
        copy(gl.DEPTH_BUFFER_BIT);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, multisampled ? finalImage : image);
      gl.activeTexture(gl.TEXTURE6);
      gl.bindTexture(gl.TEXTURE_2D, multisampled ? finalZ : z);
      gl.activeTexture(gl.TEXTURE1);
    },
    dispose() {
      gl.deleteFramebuffer(target);
      gl.deleteFramebuffer(resolved);
      gl.deleteFramebuffer(final);
      gl.deleteTexture(finalImage);
      gl.deleteTexture(finalZ);
      gl.deleteRenderbuffer(rgba);
      gl.deleteRenderbuffer(depth);
      gl.deleteTexture(image);
      gl.deleteTexture(z);
    },
  };
}
