import type { Case, Laid } from "./cases";
import type { Plan } from "./grid";
import type { Packed, Shown } from "./pack";
import type { Opened } from "./stl";

export type Built = { laid: Laid; air?: Shown } | { grid: Packed; plan: Plan; rung: number; size: number } | { opened: Opened } | { error: string; tooFine?: boolean };
/** A case to lay out, with the tile's air if that is to be drawn or quietly if it was laid out before, one of its grids to grow, or a file to read. */
export type Job = { lay: Case; air?: boolean; again?: true } | { rung: number; size: number } | { read: File };

/** Lays out cases and grows their grids in a worker, which is kept between jobs so its code stays warm. */
export function builder(done: (built: Built) => void) {
  let worker: Worker | null = null,
    busy = false,
    laid: Case | null = null;
  function stop() {
    worker?.terminate();
    worker = null;
    busy = false;
  }
  return {
    /** Starts a job. One already under way is dropped, and the worker with it. */
    ask(job: Job) {
      if (busy) stop();
      if ("lay" in job) laid = job.lay;
      if (!worker) {
        worker = new Worker(new URL("./buildWorker.ts", import.meta.url), { type: "module" });
        worker.onmessage = ({ data }: MessageEvent<Built>) => {
          busy = false;
          done(data);
        };
        worker.onerror = event => {
          event.preventDefault();
          stop();
          done({ error: "read" in job ? "Could not read the STL file." : "The grid could not be built. Reload the page to try again." });
        };
        // A new worker knows nothing of the case the last one laid out.
        if ("rung" in job && laid) worker.postMessage({ lay: laid, again: true } satisfies Job);
      }
      busy = true;
      worker.postMessage(job);
    },
    stop,
  };
}

/** Reads an STL file in a worker, where a large one cannot hold up the page. */
export const readFile = (file: File) =>
  new Promise<Built>(resolve => {
    const reader = builder(built => {
      reader.stop();
      resolve(built);
    });
    reader.ask({ read: file });
  });
