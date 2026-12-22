import type { Case, Laid } from "./cases";
import type { Tree } from "./grid";

export type Built = { laid: Laid } | { tree: Tree } | { error: string };

/** Lays out a case and grows its grid in a worker. Returns a function that abandons the work. */
export function build(c: Case, done: (built: Built) => void) {
  const worker = new Worker(new URL("./buildWorker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<Built>) => {
    if (!("laid" in data)) worker.terminate();
    done(data);
  };
  worker.onerror = event => {
    event.preventDefault();
    worker.terminate();
    done({ error: "The grid could not be built. Reload the page to try again." });
  };
  worker.postMessage(c);
  return () => worker.terminate();
}
