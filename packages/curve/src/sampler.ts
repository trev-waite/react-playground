import type { Frame, Property, TraceData, Track } from "./trace.ts";

/** What the sampler leaves on `window.__curve`. */
export type InPageCurve = {
  /** Calls `sample` once per painted frame until the returned stop is called. */
  everyFrame: (sample: () => void) => () => void;
  /**
   * Samples `track` every frame from the next one painted, and resolves at that first sample, so a page slow to paint
   * its first frame leaves no gap before the action. Only one recording runs at a time.
   */
  start: (track: Track[]) => Promise<void>;
  /** Keeps sampling for `tailMs`, then stops and returns the trace, for the runner to check with `readTrace`. Needs `start` to have resolved. */
  finish: (tailMs: number) => Promise<TraceData>;
  cancel: () => void;
};

/**
 * Runs in the page, handed over as source, so it uses nothing from outside
 * itself: its imports are types only. Runners inject it as `samplerScript`.
 */
function installCurve() {
  const global = window as unknown as { __curve?: InPageCurve };
  if (global.__curve) return;

  const everyFrame = (sample: () => void) => {
    let active = true;
    let request = 0;
    // A message posted from a frame is handled once that frame has painted, so each sample is what the reader saw.
    const painted = new MessageChannel();
    const next = () => {
      request = requestAnimationFrame(() => painted.port2.postMessage(null));
    };
    painted.port1.onmessage = () => {
      if (!active) return;
      sample();
      next();
    };
    next();
    return () => {
      active = false;
      cancelAnimationFrame(request);
      painted.port1.close();
      painted.port2.close();
    };
  };

  const read = (element: Element | null, property: Property): number | null => {
    // A hidden element's box is not what the reader saw, so it counts as missing.
    if (!element || !element.checkVisibility({ visibilityProperty: true })) return null;
    if (property === "opacity") return Number.parseFloat(getComputedStyle(element).opacity);
    if (property === "scale") {
      const style = getComputedStyle(element);
      const { a, b } = new DOMMatrixReadOnly(style.transform === "none" ? undefined : style.transform);
      const own = style.scale === "none" ? 1 : Number.parseFloat(style.scale);
      return Math.hypot(a, b) * own;
    }
    return element.getBoundingClientRect()[property];
  };

  let recording: { since: number; names: string[]; frames: Frame[]; stop: () => void } | null = null;

  const cancel = () => {
    recording?.stop();
    recording = null;
  };

  const start = (track: Track[]) =>
    new Promise<void>(resolve => {
      if (recording) throw new Error("Curve is already recording; finish or cancel that recording first.");
      const current = { since: 0, names: track.map(({ name }) => name), frames: [] as Frame[], stop: () => {} };
      const sample = () => {
        const now = performance.now();
        if (!current.frames.length) {
          current.since = now;
          resolve();
        }
        current.frames.push({ t: now - current.since, values: track.map(({ selector, property }) => read(document.querySelector(selector), property)) });
      };
      current.stop = everyFrame(sample);
      recording = current;
    });

  const finish = (tailMs: number) => {
    const current = recording;
    if (!current) return Promise.reject(new Error("Curve is not recording."));
    if (!current.frames.length) return Promise.reject(new Error("Curve has not sampled a frame yet; wait for start to resolve."));
    const actionEnd = performance.now() - current.since;
    return new Promise<TraceData>(resolve => {
      setTimeout(() => {
        if (recording === current) cancel();
        resolve({ version: 1, names: current.names, actionEnd, end: performance.now() - current.since, frames: current.frames });
      }, tailMs);
    });
  };

  global.__curve = { everyFrame, start, finish, cancel };
}

/**
 * The sampler as a script for any runner to inject. Some TypeScript runners
 * (tsx, or esbuild keeping names) call a `__name` helper from inside the
 * function, which the page lacks, so the script brings its own.
 */
export const samplerScript = `(() => { const __name = (fn) => fn; (${installCurve})(); })();`;
