import { begin, type SolveRequest } from "./solves";

self.onmessage = ({ data }: MessageEvent<SolveRequest>) => {
  const job = begin(data);
  let step = job.next();
  while (!step.done) step = job.next();
  const solved = step.value;
  self.postMessage(solved, { transfer: "texels" in solved ? [solved.texels.buffer] : [] });
};
