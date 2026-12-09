type GlyphArt = { width: number; height: number; outline: string; side: string; left: number; top: number };

const PIXELS_PER_EM = 384;
const DEPTH_X = 24;
const DEPTH_Y = -14;
const artwork = new Map<string, GlyphArt>();

/**
 * Edge lists reused by every trace. Tracing consumes every edge it finds, so
 * `count` is all zeros again by the time a trace returns.
 */
let traceSpace = { outgoing: new Int32Array(0), count: new Uint8Array(0), found: new Int32Array(0) };

export function outlineFromAlpha({ data, width, height }: Pick<ImageData, "data" | "width" | "height">) {
  // Opaque pixels inside a clear border, so a pixel's neighbors need no bounds checks.
  const padded = width + 2;
  const solid = new Uint8Array(padded * (height + 2));
  for (let y = 0, alpha = 3; y < height; y++) {
    for (let pixel = (y + 1) * padded + 1, end = pixel + width; pixel < end; pixel++, alpha += 4) {
      if (data[alpha]! >= 16) solid[pixel] = 1;
    }
  }
  const stride = width + 1;
  const vertices = stride * (height + 1);
  if (traceSpace.count.length < vertices) {
    traceSpace = { outgoing: new Int32Array(vertices * 2), count: new Uint8Array(vertices), found: new Int32Array(vertices) };
  }
  // A vertex has at most two outgoing edges, where two pixels meet only at a corner; they keep the order found.
  const { outgoing, count, found } = traceSpace;
  // `found` lists vertices in the order their first edge was found: each contour starts at the earliest one left.
  let foundCount = 0;
  const steps = [1, stride, -1, -stride];
  const vertex = (point: number) => `${point % stride} ${Math.floor(point / stride)}`;

  function addEdge(from: number, to: number) {
    if (count[from] === 0) found[foundCount++] = from;
    outgoing[from * 2 + count[from]!++] = to;
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0, pixel = (y + 1) * padded + 1, topLeft = y * stride; x < width; x++, pixel++, topLeft++) {
      if (!solid[pixel]) continue;
      const bottomLeft = topLeft + stride;
      if (!solid[pixel - padded]) addEdge(topLeft, topLeft + 1);
      if (!solid[pixel + 1]) addEdge(topLeft + 1, bottomLeft + 1);
      if (!solid[pixel + padded]) addEdge(bottomLeft + 1, bottomLeft);
      if (!solid[pixel - 1]) addEdge(bottomLeft, topLeft);
    }
  }

  let outline = "";
  for (let next = 0; next < foundCount; next++) {
    const start = found[next]!;
    if (!count[start]) continue;
    let from = start;
    let previousStep = 0;
    outline += `M${vertex(start)}`;
    do {
      let edgeIndex = 0;
      if (count[from]! > 1) {
        const rightTurn = steps[(steps.indexOf(previousStep) + 1) % steps.length]!;
        if (outgoing[from * 2 + 1] === from + rightTurn) edgeIndex = 1;
      }
      const to = outgoing[from * 2 + edgeIndex]!;
      if (edgeIndex === 0) outgoing[from * 2] = outgoing[from * 2 + 1]!;
      count[from]!--;

      const step = to - from;
      if (previousStep && step !== previousStep) outline += `L${vertex(from)}`;
      previousStep = step;
      from = to;
    } while (from !== start);
    outline += "Z";
    next--;
  }

  return outline;
}

function artworkFor(glyph: string, font: string) {
  const key = `${font}:${glyph}`;
  const cached = artwork.get(key);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.font = font;
  const metrics = context.measureText(glyph);
  const left = Math.floor(-metrics.actualBoundingBoxLeft) - 1;
  const top = Math.floor(-metrics.actualBoundingBoxAscent) + DEPTH_Y - 1;
  canvas.width = Math.ceil(metrics.actualBoundingBoxRight) - left + DEPTH_X + 2;
  canvas.height = Math.ceil(metrics.actualBoundingBoxDescent) - top + 2;
  context.font = font;
  context.fillText(glyph, -left, -top);

  const outline = outlineFromAlpha(context.getImageData(0, 0, canvas.width, canvas.height));
  for (let x = 1; x <= DEPTH_X; x++) {
    context.fillText(glyph, x - left, x * DEPTH_Y / DEPTH_X - top);
  }
  const side = outlineFromAlpha(context.getImageData(0, 0, canvas.width, canvas.height));
  const art = { width: canvas.width, height: canvas.height, outline, side, left, top };
  artwork.set(key, art);
  return art;
}

export function prepareGlyphArt(button: HTMLButtonElement, glyph: string, fontFamily: string) {
  const art = button.querySelector<SVGSVGElement>("[data-glyph-art]")!;
  const shape = artworkFor(glyph, `400 ${PIXELS_PER_EM}px ${fontFamily}`);
  if (!shape) return;
  const { left, top, width, height } = shape;
  const em = (pixels: number) => `${pixels / PIXELS_PER_EM}em`;
  art.style.left = em(left);
  art.style.top = em(top);
  art.style.width = em(width);
  art.style.height = em(height);
  art.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const [side, face] = Array.from(art.querySelectorAll("path"));
  side!.setAttribute("d", shape.side);
  face!.setAttribute("d", shape.outline);
  button.setAttribute("data-art-ready", "");
}
