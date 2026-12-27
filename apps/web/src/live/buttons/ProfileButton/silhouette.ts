export const ROOM_COLOR = "#000000";

/** How out of focus the figure is, as a share of the picture. */
const SOFTNESS = 0.012;
const GRAIN_TILE = 256;
const GRAIN_ALPHA = 14;

type Point = readonly [number, number];
type Curve = readonly [Point, Point, Point];

/** Adds a closed shape symmetrical about the middle, given its right half. Points are shares of the picture. */
function mirrored(ctx: CanvasRenderingContext2D, s: number, shift: number, from: Point, curves: readonly Curve[]) {
  for (const flip of [1, -1]) {
    const at = ([x, y]: Point) => [s * (0.5 + (x - 0.5) * flip) + shift, s * y] as const;
    ctx.moveTo(...at(from));
    for (const [c1, c2, end] of curves) ctx.bezierCurveTo(...at(c1), ...at(c2), ...at(end));
    ctx.closePath();
  }
}

function head(ctx: CanvasRenderingContext2D, s: number, shift: number) {
  mirrored(ctx, s, shift, [0.5, 0.142], [
    [[0.6, 0.138], [0.663, 0.2], [0.66, 0.29]],
    [[0.659, 0.315], [0.654, 0.33], [0.652, 0.346]],
    [[0.667, 0.346], [0.667, 0.378], [0.658, 0.4]],
    [[0.652, 0.417], [0.645, 0.422], [0.64, 0.422]],
    [[0.628, 0.488], [0.572, 0.556], [0.5, 0.558]],
  ]);
}

function shoulders(ctx: CanvasRenderingContext2D, s: number, shift: number) {
  mirrored(ctx, s, shift, [0.5, 0.46], [
    [[0.56, 0.46], [0.59, 0.47], [0.59, 0.5]],
    [[0.588, 0.58], [0.6, 0.625], [0.65, 0.65]],
    [[0.74, 0.685], [0.82, 0.7], [0.87, 0.755]],
    [[0.92, 0.81], [0.94, 0.9], [0.95, 1.04]],
    [[0.95, 1.04], [0.5, 1.04], [0.5, 1.04]],
  ]);
}

/** Fills the shapes `trace` adds, out of focus. Safari has no canvas blur, so this is the shadow of a shape drawn off the picture. */
function soft(ctx: CanvasRenderingContext2D, s: number, blur: number, trace: (shift: number) => void) {
  ctx.save();
  ctx.shadowOffsetX = s * 2;
  ctx.shadowBlur = s * blur * 2;
  ctx.shadowColor = ROOM_COLOR;
  ctx.fillStyle = ROOM_COLOR;
  ctx.beginPath();
  trace(-s * 2);
  ctx.fill();
  ctx.restore();
}

/** Film grain for the backlight, a pixel fine: it breaks up the bands that smooth 8-bit gradients show. */
function grain(): HTMLCanvasElement {
  const tile = document.createElement("canvas");
  tile.width = tile.height = GRAIN_TILE;
  const ctx = tile.getContext("2d");
  if (!ctx) return tile;
  const image = ctx.createImageData(GRAIN_TILE, GRAIN_TILE);
  for (let i = 0; i < image.data.length; i += 4) {
    const speck = Math.random() + Math.random() - 1;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = speck > 0 ? 255 : 0;
    image.data[i + 3] = Math.abs(speck) * GRAIN_ALPHA;
  }
  ctx.putImageData(image, 0, 0);
  return tile;
}

function fit(canvas: HTMLCanvasElement, pixels: number): CanvasRenderingContext2D | null {
  canvas.width = canvas.height = pixels;
  return canvas.getContext("2d");
}

export function paintSilhouette(canvas: HTMLCanvasElement, pixels: number) {
  const ctx = fit(canvas, pixels);
  if (!ctx) return;

  // Only the figure is out of focus: the light behind it ends on a clean edge.
  ctx.beginPath();
  ctx.arc(pixels / 2, pixels / 2, pixels / 2, 0, Math.PI * 2);

  const backlight = ctx.createRadialGradient(pixels * 0.5, pixels * 0.36, 0, pixels * 0.5, pixels * 0.42, pixels * 0.62);
  backlight.addColorStop(0, "#ffffff");
  backlight.addColorStop(0.5, "#ececec");
  backlight.addColorStop(1, "#c6c6c6");
  ctx.fillStyle = backlight;
  ctx.fill();

  const specks = ctx.createPattern(grain(), "repeat");
  if (specks) {
    ctx.fillStyle = specks;
    ctx.fill();
  }

  soft(ctx, pixels, SOFTNESS * 1.5, shift => shoulders(ctx, pixels, shift));
  soft(ctx, pixels, SOFTNESS, shift => head(ctx, pixels, shift));
}

export function shrinkInto(canvas: HTMLCanvasElement, picture: HTMLCanvasElement, pixels: number) {
  const ctx = fit(canvas, pixels);
  if (!ctx) return;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(picture, 0, 0, pixels, pixels);
}
