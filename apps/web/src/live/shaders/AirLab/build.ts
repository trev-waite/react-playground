import type { Case, Laid } from "./cases";
import type { Packed } from "./pack";
import type { Opened } from "./stl";

export type Built = { laid: Laid } | { grid: Packed } | { opened: Opened } | { error: string; tooFine?: boolean };

function work(job: Case | File, done: (built: Built) => void) {
  const worker = new Worker(new URL("./buildWorker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<Built>) => {
    if (!("laid" in data)) worker.terminate();
    done(data);
  };
  worker.onerror = event => {
    event.preventDefault();
    worker.terminate();
    done({ error: job instanceof File ? "Could not read the STL file." : "The grid could not be built. Reload the page to try again." });
  };
  worker.postMessage(job);
  return () => worker.terminate();
}

/** Lays out a case and grows its grid in a worker. Returns a function that abandons the work. */
export const build = (c: Case, done: (built: Built) => void) => work(c, done);

/** Reads an STL file in a worker, where a large one cannot hold up the page. */
export const readFile = (file: File) => new Promise<Built>(resolve => void work(file, resolve));
