import { useEffect, useEffectEvent, useState, type RefObject } from "react";
import { init, surface, type Surface } from "vgpu";
import { keepGpuAwake } from "./keepAwake";
import { measuredCanvas } from "./measuredCanvas";
import {
  canvasHasLayout,
  GPU_DPR_RANGE,
  gpuHostIsActive,
  webGpuSupported,
} from "./host";

type GpuClient = Awaited<ReturnType<typeof init>>;

export type GpuSession = {
  gpu: GpuClient;
  surface: Surface;
  canvas: HTMLCanvasElement;
};

type GpuStatus = "idle" | "running" | "unsupported" | "error";

const INIT_TIMEOUT_MS = 10_000;
/** vgpu clears to opaque black; experiments keep the canvas see-through for HTML underlays. */
const TRANSPARENT: readonly [number, number, number, number] = [0, 0, 0, 0];

function initTimeout(label: string): Promise<never> {
  return new Promise((_, reject) => {
    setTimeout(() => {
      reject(new Error(`${label}: WebGPU init timed out`));
    }, INIT_TIMEOUT_MS);
  });
}

function waitForLayout(canvas: HTMLCanvasElement, signal: AbortSignal) {
  // vgpu sizes from clientWidth/clientHeight. A 0x0 first frame stays blank.
  if (canvasHasLayout(canvas)) return Promise.resolve();

  return new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      observer.disconnect();
      signal.removeEventListener("abort", onAbort);
      if (error) reject(error);
      else resolve();
    };
    const onAbort = () => finish(new DOMException("Aborted", "AbortError"));
    const observer = new ResizeObserver(() => {
      if (canvasHasLayout(canvas)) finish();
    });
    observer.observe(canvas);
    signal.addEventListener("abort", onAbort);
  });
}

type LimitName = "maxStorageBufferBindingSize" | "maxBufferSize" | "maxStorageBuffersPerShaderStage";

async function adapterOffer(features: readonly GPUFeatureName[], names: readonly LimitName[]) {
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) return { features, limits: undefined };
  return {
    features: features.filter(feature => adapter.features.has(feature)),
    limits: Object.fromEntries(names.map(name => [name, adapter.limits[name]])) as Record<LimitName, number>,
  };
}

async function initClient(
  label: string,
  wanted: readonly GPUFeatureName[],
  maxLimits: readonly LimitName[] = [],
): Promise<GpuClient> {
  // Only an effect that raises limits pays for asking the adapter first.
  const { features, limits } = maxLimits.length
    ? await Promise.race([adapterOffer(wanted, maxLimits), initTimeout(label)])
    : { features: wanted, limits: undefined };
  const create = (requiredFeatures: readonly GPUFeatureName[], requiredLimits?: typeof limits) =>
    Promise.race([
      init({ powerPreference: "high-performance", label, requiredFeatures, requiredLimits }),
      initTimeout(label),
    ]);
  if (features.length === 0 && !limits) return create([]);
  try {
    return await create(features, limits);
  } catch (caught) {
    // Optional features (timestamp-query for timers) and raised limits are nice-to-have; run without them.
    console.warn(`${label}: WebGPU features unavailable, retrying without ${[...features, ...maxLimits].join(", ")}`, caught);
    return create([]);
  }
}

type Stop = (() => void) | void;

type UseGpuOptions = {
  label: string;
  alphaMode?: GPUCanvasAlphaMode;
  clearColor?: readonly [number, number, number, number];
  /** Device pixel ratio clamp. Defaults to `GPU_DPR_RANGE`; heavy effects can pass `[1, 1.5]`. Read every frame, so the pair can be changed as it runs. */
  dpr?: readonly [number, number];
  /** Optional device features. Init falls back to none if the adapter lacks them. */
  features?: readonly GPUFeatureName[];
  /** Limits to raise to the adapter's maximum, for large compute buffers. */
  maxLimits?: readonly LimitName[];
  /**
   * Starts drawing and returns how to stop. Await every effect's `compile` before the first frame: a frame that needs a
   * pipeline not yet compiled holds the GPU process, and every animation on the page with it. `compile` rejects once the
   * session is over, so nothing after it runs for a canvas that is gone.
   */
  start: (session: GpuSession) => Stop | Promise<Stop>;
};

/** Starts WebGPU on `canvas` while its layer is active, and stops it when the layer hides or the returned cleanup runs. */
function runGpu(
  canvas: HTMLCanvasElement,
  readOptions: () => UseGpuOptions,
  setStatus: (status: GpuStatus) => void,
  setError: (error: string | null) => void,
): () => void {
  const abort = new AbortController();
  const session: { epoch: number; cleanup: () => void; rest: () => void; unmeasure: () => void; gpu: GpuClient | undefined } = {
    epoch: 0,
    cleanup: () => {},
    rest: () => {},
    unmeasure: () => {},
    gpu: undefined,
  };

  const disposeSession = () => {
    session.cleanup();
    session.cleanup = () => {};
    session.rest();
    session.rest = () => {};
    session.unmeasure();
    session.unmeasure = () => {};
    session.gpu?.dispose();
    session.gpu = undefined;
  };

  const startSession = async () => {
    session.epoch += 1;
    const mine = session.epoch;
    try {
      await waitForLayout(canvas, abort.signal);
      if (mine !== session.epoch || abort.signal.aborted) return;

      const created = await initClient(readOptions().label, readOptions().features ?? [], readOptions().maxLimits);
      if (mine !== session.epoch || abort.signal.aborted) {
        created.dispose();
        return;
      }

      const gpu = created;
      session.gpu = gpu;
      const measured = measuredCanvas(canvas);
      session.unmeasure = measured.stop;
      session.rest = keepGpuAwake(gpu.gpu);
      const gpuSurface = surface(gpu, measured.canvas, {
        alphaMode: readOptions().alphaMode ?? "premultiplied",
        clearColor: readOptions().clearColor ?? TRANSPARENT,
        dpr: readOptions().dpr ?? GPU_DPR_RANGE,
        label: readOptions().label,
      });
      const stop = (await readOptions().start({ gpu, surface: gpuSurface, canvas })) ?? (() => {});
      if (mine !== session.epoch || abort.signal.aborted) {
        stop();
        return;
      }
      session.cleanup = stop;
      setStatus("running");
      setError(null);
    } catch (caught) {
      if (mine !== session.epoch || abort.signal.aborted) return;
      const message =
        caught instanceof Error ? caught.message : "WebGPU failed to start";
      console.error(message, caught);
      setStatus("error");
      setError(message);
      disposeSession();
    }
  };

  const syncHost = () => {
    if (abort.signal.aborted) return;
    // Experimental stays mounted under Live as an inert layer. Drop the adapter while hidden.
    if (gpuHostIsActive(canvas)) {
      if (!session.gpu) void startSession();
      return;
    }
    session.epoch += 1;
    disposeSession();
    setStatus("idle");
  };

  syncHost();

  const layer = canvas.closest("[data-layer]");
  const mutation = layer instanceof HTMLElement ? new MutationObserver(syncHost) : undefined;
  if (mutation && layer) {
    mutation.observe(layer, {
      attributes: true,
      attributeFilter: ["inert", "aria-hidden"],
    });
  }

  return () => {
    abort.abort();
    mutation?.disconnect();
    session.epoch += 1;
    disposeSession();
  };
}

export function useGpu(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  options: UseGpuOptions,
): { status: GpuStatus; error: string | null } {
  const readOptions = useEffectEvent(() => options);
  const [status, setStatus] = useState<GpuStatus>(() =>
    webGpuSupported() ? "idle" : "unsupported",
  );
  const [error, setError] = useState<string | null>(() =>
    webGpuSupported() ? null : "WebGPU is not available in this browser",
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !webGpuSupported()) return;
    return runGpu(canvas, readOptions, setStatus, setError);
  }, [canvasRef, options.label]);

  return { status, error };
}
