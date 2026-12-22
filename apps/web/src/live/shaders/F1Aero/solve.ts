import { slices } from "./slices";
import { begin, type Solved, type SolveInput, type SolveName, type SolveRequest } from "./solves";

/** Runs a solve in a worker, or in short slices here where a page may not start one. Poll `read` each frame. */
export function solve<Name extends SolveName>(name: Name, ...input: SolveInput<Name>) {
  const request = { name, input } as SolveRequest;
  let worker: Worker | undefined;
  let job: ReturnType<typeof slices<unknown>> | undefined;
  let solved: Solved<Name> | undefined;
  function stop() {
    worker?.terminate();
    worker = job = undefined;
  }
  function fallback() {
    stop();
    job = slices<unknown>(begin(request));
  }
  try {
    worker = new Worker(new URL("./solveWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Solved<Name>>) => {
      solved = data;
      stop();
    };
    worker.onerror = event => {
      event.preventDefault();
      if (worker) fallback();
    };
    worker.postMessage(request);
  } catch {
    fallback();
  }
  return {
    /** What the solve found, once it is done. Without a worker, each call spends up to `ms` on it. */
    read(ms: number) {
      if (job?.run(ms)) {
        solved = job.result as Solved<Name>;
        job = undefined;
      }
      return solved;
    },
    stop,
  };
}
