import { drawStill } from "./still";

export type StillRequest = { id: number; width: number; height: number };
export type StillResult = StillRequest & { pixels: Uint8ClampedArray<ArrayBuffer> };

self.onmessage = ({ data }: MessageEvent<StillRequest>) => {
  const pixels = drawStill(data.width, data.height);
  const result: StillResult = { ...data, pixels };
  self.postMessage(result, { transfer: [pixels.buffer] });
};
