import type { HighlightRequest, HighlightResult } from "./highlightWorker";
import type { CodeLanguage, Run } from "./tokenize";

type Pending = { resolve: (lines: Run[][]) => void; reject: (error: Error) => void };

let worker: Worker | null = null;
let nextId = 0;
/** Asks not yet answered, by file and block. */
const pending = new Map<string, Pending>();
const keyOf = (id: number, block: number) => `${id}:${block}`;

/** The highlighting worker, started on first use. If it dies, every waiting block stays plain text and the next ask starts a new one. */
function highlighter(): Worker {
  if (worker) return worker;
  const started = new Worker(new URL("./highlightWorker.ts", import.meta.url), { type: "module" });
  started.onmessage = ({ data }: MessageEvent<HighlightResult>) => {
    const key = keyOf(data.id, data.block);
    const waiting = pending.get(key);
    pending.delete(key);
    if ("lines" in data) waiting?.resolve(data.lines);
    else waiting?.reject(new Error(data.error));
  };
  started.onerror = () => {
    worker = null;
    started.terminate();
    for (const waiting of pending.values()) waiting.reject(new Error("The highlighter stopped"));
    pending.clear();
  };
  worker = started;
  return started;
}

export function languageOf(fileName: string): CodeLanguage {
  return fileName.endsWith(".css") ? "css" : "tsx";
}

/** Gives a file's blocks as lines of colored runs, each worked out in the highlighting worker when it is asked for. The worker keeps no block it has given, so ask for each once. */
export function highlight(code: string, language: CodeLanguage): (block: number) => Promise<Run[][]> {
  const id = ++nextId;
  let sentTo: Worker | null = null;
  const send = (request: HighlightRequest) => highlighter().postMessage(request);
  return block =>
    new Promise((resolve, reject) => {
      // A worker started since the last ask has not seen the file.
      if (sentTo !== highlighter()) send({ id, code, language });
      sentTo = highlighter();
      pending.set(keyOf(id, block), {
        resolve,
        reject: error => {
          // The worker cannot go on with a file it failed on, so the next ask sends it again.
          sentTo = null;
          reject(error);
        },
      });
      send({ id, block });
    });
}

let warmed = false;

/** Starts the worker and compiles both grammars ahead of a press, so the sheet opens on colored code sooner. */
export function warmHighlighter(): void {
  if (warmed) return;
  warmed = true;
  highlight("export const a = <b className={c}>d</b>;", "tsx")(0).catch(() => {});
  highlight(".a { color: red; }", "css")(0).catch(() => {});
}
