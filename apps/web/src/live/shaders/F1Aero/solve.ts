import { slices } from "./slices";
import { volumeFlow } from "./volumeFlow";

export type SolveInput = Parameters<typeof volumeFlow>;
type Solved = ReturnType<typeof volumeFlow> extends Generator<void, infer Result, unknown> ? Result : never;

/** Solves the air through the volume in a worker, or in short slices here where a page may not start one. Poll `read` each frame. */
export function solve(...input: SolveInput) {
  let worker: Worker | undefined;
  let job: ReturnType<typeof slices<Solved>> | undefined;
  let solved: Solved | undefined;
  function stop() {
    worker?.terminate();
    worker = job = undefined;
  }
  function fallback() {
    stop();
    job = slices(volumeFlow(...input));
  }
  try {
    worker = new Worker(new URL("./solveWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Solved>) => {
      solved = data;
      stop();
    };
    worker.onerror = event => {
      event.preventDefault();
      if (worker) fallback();
    };
    worker.postMessage(input);
  } catch {
    fallback();
  }
  return {
    /** What the solve found, once it is done. Without a worker, each call spends up to `ms` on it. */
    read(ms: number) {
      if (job?.run(ms)) {
        solved = job.result;
        job = undefined;
      }
      return solved;
    },
    stop,
  };
}
