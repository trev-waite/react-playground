import { frameLoop, type FrameLoopCallback, type FrameLoopHandle, type FrameLoopOptions, type Gpu } from "vgpu";

// WebKit can present a blank canvas if the loop stops on the first settled frame.
const PRESENT_FRAMES = 3;

export type PausableLoop = {
  /** True while a vgpu frame loop is running. */
  readonly running: boolean;
  /** Call on each settled frame to hold the picture until input or a resize. */
  sleep(): void;
  wake(): void;
  stop(): void;
};

/**
 * `frameLoop` that only runs while `canvas` is on screen and the document is visible. rAF already
 * idles in hidden tabs; this also stops the loop when the idea is scrolled out of view, so a page
 * of GPU ideas costs only what is visible.
 *
 * The first frame always renders, even off screen. Drivers compile pipelines on first draw, which
 * can block the GPU process (and every animation on the page) for most of a second; doing it at
 * mount keeps that stall out of the moment the canvas scrolls or zooms into view.
 */
export function pausableLoop(
  gpu: Gpu,
  canvas: HTMLCanvasElement,
  cb: FrameLoopCallback,
  options: FrameLoopOptions = {},
): PausableLoop {
  let handle: FrameLoopHandle | null = null;
  let intersecting: boolean | null = null;
  let stopped = false;
  let primed = false;
  let settledFrames = 0;
  let resize: ResizeObserver | undefined;

  const run: FrameLoopCallback = frame => {
    cb(frame);
    if (primed) return;
    primed = true;
    sync();
  };

  const sync = () => {
    if (stopped) return;
    const visible = typeof document === "undefined" || document.visibilityState !== "hidden";
    const shouldRun = !primed || (settledFrames < PRESENT_FRAMES && intersecting === true && visible);
    if (shouldRun && !handle) {
      handle = frameLoop(gpu, run, options);
    } else if (!shouldRun && handle) {
      handle.stop();
      handle = null;
    }
  };

  const wake = () => {
    settledFrames = 0;
    sync();
  };

  const observer = new IntersectionObserver(entries => {
    const latest = entries[entries.length - 1];
    if (latest) intersecting = latest.isIntersecting;
    wake();
  });
  observer.observe(canvas);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", wake);
  }
  sync();

  return {
    get running() {
      return handle !== null;
    },
    sleep() {
      if (stopped) return;
      // vgpu checks surface size only on frames. A sleeping canvas needs its own wakeup.
      if (!resize) {
        resize = new ResizeObserver(wake);
        resize.observe(canvas);
        window.addEventListener("resize", wake);
      }
      settledFrames++;
      sync();
    },
    wake,
    stop() {
      if (resize) {
        resize.disconnect();
        window.removeEventListener("resize", wake);
      }
      stopped = true;
      observer.disconnect();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", wake);
      }
      handle?.stop();
      handle = null;
    },
  };
}
