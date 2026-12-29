import type { GpuSession } from "@/gpu";
import { canvasSize, type CanvasSize } from "@/live/kit/glCanvas";
import { pourCloud, type Drop } from "./cloud";
import { dragged, holdAt, type Hold } from "./hold";
import type { LookHost } from "./look";
import { GLASS, under, type Vector } from "./view";

const DROP = { size: 0.07, depth: 0.09 };
const WAKE = { size: 0.06, depth: 0.014 };

/** From a share of the water's square to a place on it. */
const poolAt = ([x, z]: readonly [number, number]): [number, number] => [(x * 2 - 1) * GLASS.inner, (z * 2 - 1) * GLASS.inner];

/** The sky as cloud that fills the ball through and through, in WebGPU. Returns its stop. */
export function startCloud({ canvas, gpu, surface }: GpuSession, { ready, redraw, failed }: LookHost): () => void {
  const device = gpu.gpu;
  let size: CanvasSize | null = null;
  /** Where the hand held the cloud a moment ago. */
  let last: Hold | null = null;
  let stopped = false;
  let dispose = () => {};

  const measure = () => {
    const next = canvasSize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio, 2);
    if (canvas.clientWidth < 2 || canvas.clientHeight < 2 || (size?.pixelWidth === next.pixelWidth && size.pixelHeight === next.pixelHeight)) return;
    size = next;
    redraw();
  };
  const observer = new ResizeObserver(measure);
  observer.observe(canvas);
  window.addEventListener("resize", measure);

  const fail = (error?: unknown) => {
    if (stopped) return;
    if (error) console.error(error);
    failed();
  };
  const refused = ({ error }: GPUUncapturedErrorEvent) => fail(error);
  void device.lost.then(() => fail());
  // What a browser will not draw is found out here, for it would otherwise only leave the ball blank.
  device.addEventListener("uncapturederror", refused);
  pourCloud(device, surface.format).then(cloud => {
    if (stopped) {
      cloud.dispose();
      return;
    }
    dispose = cloud.dispose;
    measure();
    ready({
      get calm() {
        return cloud.calm;
      },

      draw({ view, time, seconds, detail, focused, hand, moved, anew, tapped }) {
        if (!size) return;
        const width = Math.round(size.pixelWidth * detail);
        const height = Math.round(size.pixelHeight * detail);
        if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
        let puff: Vector | null = null;
        let drop: Drop | null = null;
        let stir: ReturnType<typeof dragged> = null;
        if (seconds > 0) {
          if (tapped) {
            const { on, at } = under(view, tapped);
            if (on === "sky") puff = holdAt(view, tapped).at;
            else drop = { at: poolAt(at), ...DROP };
          }
          const before = anew ? null : last;
          last = hand && holdAt(view, hand);
          if (hand && last && before && moved) {
            stir = dragged(before, last, seconds);
            const { on, at } = under(view, hand);
            if (stir && on === "water") drop ??= { at: poolAt(at), size: WAKE.size, depth: WAKE.depth * stir.grip };
          }
        }
        cloud.draw(surface.context.getCurrentTexture(), view, focused ? (size.dpr * width) / size.pixelWidth : 0, time, seconds, { stir, puff, drop });
      },
    });
  }).catch(fail);

  return () => {
    stopped = true;
    ready(null);
    device.removeEventListener("uncapturederror", refused);
    observer.disconnect();
    window.removeEventListener("resize", measure);
    dispose();
  };
}
