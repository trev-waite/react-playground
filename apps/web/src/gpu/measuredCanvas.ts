/**
 * `canvas` as vgpu's surface sees it. A surface reads `clientWidth` and `clientHeight` on every frame, and with
 * several cards writing styles in the same frame each read lays the page out again. These two hold the size
 * from the last layout instead; the drawing buffer and context are the canvas's own.
 */
export function measuredCanvas(canvas: HTMLCanvasElement): { canvas: HTMLCanvasElement; stop: () => void } {
  let { clientWidth, clientHeight } = canvas;
  const observer = new ResizeObserver(() => {
    ({ clientWidth, clientHeight } = canvas);
  });
  observer.observe(canvas);
  const measured = {
    getContext: (id: "webgpu") => canvas.getContext(id),
    get clientWidth() {
      return clientWidth;
    },
    get clientHeight() {
      return clientHeight;
    },
    get width() {
      return canvas.width;
    },
    set width(value: number) {
      canvas.width = value;
    },
    get height() {
      return canvas.height;
    },
    set height(value: number) {
      canvas.height = value;
    },
  };
  return { canvas: measured as unknown as HTMLCanvasElement, stop: () => observer.disconnect() };
}
