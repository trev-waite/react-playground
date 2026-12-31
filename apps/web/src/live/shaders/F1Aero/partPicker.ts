import type { MeshBuffer } from "./meshBuffer";
import type { Mesher } from "./mesher";
import { parts, type Part } from "./parts";

const names = Object.keys(parts) as Part[];

/** Shift the viewport so only the tapped pixel lands in the target. Depth chooses the visible part. */
export function partPicker(gl: WebGL2RenderingContext, program: WebGLProgram) {
  const target = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  function attach(format: number, point: number) {
    const buffer = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
    gl.renderbufferStorage(gl.RENDERBUFFER, format, 1, 1);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, point, gl.RENDERBUFFER, buffer);
    return buffer;
  }
  const color = attach(gl.RGBA8, gl.COLOR_ATTACHMENT0);
  const depth = attach(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const id = gl.getUniformLocation(program, "id");
  function identify(part: Part) {
    gl.uniform1f(id, (names.indexOf(part) + 1) / 255);
  }
  return {
    identify,
    draw(mesh: MeshBuffer, sections: Mesher["sections"], from = 0, to = Infinity) {
      for (const { part, start, end } of sections) {
        if (start >= to) break;
        if (end <= from) continue;
        identify(part);
        mesh.draw(Math.max(start, from), Math.min(end, to));
      }
    },
    read(x: number, y: number, draw: () => void) {
      const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(-Math.floor(x * w), Math.floor(y * h) + 1 - h, w, h);
      gl.enable(gl.DEPTH_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(program);
      draw();
      const pixel = new Uint8Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.DEPTH_TEST);
      return names[pixel[0]! - 1];
    },
    dispose() {
      gl.deleteRenderbuffer(color);
      gl.deleteRenderbuffer(depth);
      gl.deleteFramebuffer(target);
      gl.deleteProgram(program);
    },
  };
}
