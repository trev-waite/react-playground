import type { Batch } from "./mesher";

export type MeshBuffer = ReturnType<typeof meshBuffer>;

/** An indexed mesh on the GPU, its vertices interleaved floats in the sizes `layout` lists. */
export function meshBuffer(gl: WebGL2RenderingContext, layout: number[], mode: number = gl.TRIANGLES) {
  const vao = gl.createVertexArray(),
    vbo = gl.createBuffer(),
    ibo = gl.createBuffer(),
    extra = gl.createBuffer();
  let count = 0;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  let offset = 0;
  const bytes = 4 * layout.reduce((a, b) => a + b, 0);
  layout.forEach((size, k) => {
    gl.vertexAttribPointer(k, size, gl.FLOAT, false, bytes, offset);
    gl.enableVertexAttribArray(k);
    offset += 4 * size;
  });
  return {
    upload(data: Batch) {
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        data.vertices instanceof Float32Array ? data.vertices : new Float32Array(data.vertices),
        gl.STATIC_DRAW,
      );
      gl.bufferData(
        gl.ELEMENT_ARRAY_BUFFER,
        data.indices instanceof Uint32Array ? data.indices : new Uint32Array(data.indices),
        gl.STATIC_DRAW,
      );
      count = data.indices.length;
    },
    // One more attribute from its own buffer: chord, row and load bytes.
    attach(bytes: Uint8Array) {
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, extra);
      gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW);
      gl.vertexAttribPointer(layout.length, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.enableVertexAttribArray(layout.length);
    },
    update(vertices: Float32Array) {
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STREAM_DRAW);
    },
    draw(start = 0, end = count) {
      gl.bindVertexArray(vao);
      gl.drawElements(mode, end - start, gl.UNSIGNED_INT, start * 4);
    },
    dispose() {
      gl.deleteVertexArray(vao);
      gl.deleteBuffer(vbo);
      gl.deleteBuffer(ibo);
      gl.deleteBuffer(extra);
    },
  };
}
