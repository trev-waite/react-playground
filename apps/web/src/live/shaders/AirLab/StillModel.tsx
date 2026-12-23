import { useEffect, useRef } from "react";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { lookAt, mul, perspective } from "./camera";
import { smoothNormals } from "./mesh";
import { carMesh } from "./shapes";

/** Draws the race car once, without WebGPU: its faces from back to front, shaded by a lamp overhead. */
function draw(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");
  const { width, height } = canvas;
  if (!context || !width || !height) return;
  const mesh = carMesh(0.04);
  const normals = smoothNormals(mesh.xyz);
  const away = 8.8 * Math.max(1, (1.5 * height) / width);
  const seen = mul(perspective(0.6, width / height, 0.1, 100), lookAt([2.7 - 0.79 * away, 0.35 + 0.24 * away, 0.57 * away], [2.7, 0.35, 0]));
  const faces: { depth: number; shade: number; points: number[] }[] = [];
  for (const side of [1, -1])
    for (let i = 0; i < mesh.xyz.length; i += 9) {
      const points: number[] = [];
      let depth = 0;
      for (let k = 0; k < 9; k += 3) {
        const at = [mesh.xyz[i + k]!, mesh.xyz[i + k + 1]!, side * mesh.xyz[i + k + 2]!, 1];
        const [x, y, , w] = [0, 1, 2, 3].map(r => at.reduce((sum, v, column) => sum + v * seen[column * 4 + r]!, 0)) as [number, number, number, number];
        points.push(((x / w + 1) / 2) * width, ((1 - y / w) / 2) * height);
        depth += w;
      }
      const light = 0.5 + 0.34 * normals[i + 1]! + 0.16 * side * normals[i + 2]!;
      faces.push({ depth, shade: Math.round(40 + 160 * light), points });
    }
  faces.sort((a, b) => b.depth - a.depth);
  for (const { shade, points } of faces) {
    context.fillStyle = context.strokeStyle = `rgb(${shade} ${shade + 3} ${shade + 6})`;
    context.beginPath();
    for (let k = 0; k < 6; k += 2) context.lineTo(points[k]!, points[k + 1]!);
    context.closePath();
    context.fill();
    // A hairline in the same colour hides the seams between faces.
    context.stroke();
  }
}

/** Redraws `canvas` once it is on screen and has settled at a size. CSS stretches the picture until then, as when the card opens. */
function keepDrawn(canvas: HTMLCanvasElement) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due: { width: number; height: number } | null = null;
  const loop = visibleLoop(canvas, () => {
    if (!due) return;
    // Setting the size clears the canvas, so it waits for the drawing that fills it.
    Object.assign(canvas, due);
    due = null;
    draw(canvas);
  });
  const watch = new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const scale = Math.min(2, devicePixelRatio);
      due = { width: canvas.clientWidth * scale, height: canvas.clientHeight * scale };
      loop.wake();
    }, 120);
  });
  watch.observe(canvas);
  return () => {
    clearTimeout(timer);
    loop.stop();
    watch.disconnect();
  };
}

/** What stands in for the tunnel where the browser has no WebGPU. */
export function StillModel({ className }: { className: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => keepDrawn(ref.current!), []);
  return <canvas ref={ref} className={className} role="img" aria-label="An open-wheel race car" />;
}
