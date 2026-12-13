import { useEffect, useState } from "react";
import type { Clip } from "./clip";
import { phrase } from "./track";

let cached: Clip | undefined;
let pending: Promise<Clip> | undefined;

function generate() {
  return new Promise<Clip>(resolve => {
    const done = (clip: Clip) => {
      cached = clip;
      resolve(clip);
    };
    try {
      const worker = new Worker(new URL("./trackWorker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<Clip>) => {
        worker.terminate();
        done(event.data);
      };
      worker.onerror = () => {
        worker.terminate();
        done(phrase());
      };
    } catch {
      done(phrase());
    }
  });
}

function exampleClip() {
  return pending ??= generate();
}

export function useRecording(clip?: Clip) {
  const [example, setExample] = useState(() => cached);
  useEffect(() => {
    if (clip || example) return;
    void exampleClip().then(setExample);
  }, [clip, example]);
  return clip ?? example;
}
