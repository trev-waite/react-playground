import { phrase } from "./track";

const clip = phrase();
self.postMessage(clip, { transfer: [clip.samples.buffer] });
