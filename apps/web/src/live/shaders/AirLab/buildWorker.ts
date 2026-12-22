import type { Built } from "./build";
import { type Case, layOut } from "./cases";
import { grow } from "./grid";

const post = (built: Built, transfer: Transferable[] = []) => self.postMessage(built, { transfer });

self.onmessage = ({ data }: MessageEvent<Case>) => {
  try {
    const laid = layOut(data);
    // The model shows while its grid is built.
    const { normals, vertices, taps } = laid.surface;
    post({ laid }, [normals.buffer, vertices.buffer, taps.buffer]);
    const tree = grow(laid.mesh, laid.plan);
    post({ tree }, [tree.cells.buffer, tree.near.buffer, tree.records.buffer]);
  } catch (e) {
    post({ error: e instanceof RangeError ? "This model needs too fine a grid. Lower the detail." : e instanceof Error ? e.message : String(e) });
  }
};
