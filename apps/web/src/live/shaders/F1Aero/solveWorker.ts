import type { SolveInput } from "./solve";
import { volumeFlow } from "./volumeFlow";

self.onmessage = ({ data }: MessageEvent<SolveInput>) => {
  const job = volumeFlow(...data);
  let step = job.next();
  while (!step.done) step = job.next();
  self.postMessage(step.value);
};
