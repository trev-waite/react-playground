export type ElementSnapshot = { close(): void };

export type DrawableContext = CanvasRenderingContext2D & {
  drawElementImage(
    source: HTMLElement | ElementSnapshot,
    x: number,
    y: number,
    width: number,
    height: number,
    options?: { preserveElementGeometry: boolean },
  ): void;
};

export type DrawableCanvas = HTMLCanvasElement & {
  onpaint: (() => void) | null;
  requestPaint(): void;
  captureElementImage?(element: HTMLElement): ElementSnapshot;
  clearElementGeometry?(element: HTMLElement): void;
};

export function hasDrawingMethods(canvas: object, context: object | null): boolean {
  return (
    "onpaint" in canvas &&
    "requestPaint" in canvas &&
    typeof canvas.requestPaint === "function" &&
    context !== null &&
    "drawElementImage" in context &&
    typeof context.drawElementImage === "function"
  );
}

export function tryDrawablePaint(draw: () => void): boolean {
  try {
    draw();
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === "InvalidStateError") return false;
    throw error;
  }
}
