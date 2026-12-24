import type { Built } from "./build";
import { type Case, layOut } from "./cases";
import { grow, TooFine } from "./grid";
import { pack } from "./pack";
import { openSTL } from "./stl";

const post = (built: Built, transfer: Transferable[] = []) => self.postMessage(built, { transfer });

self.onmessage = async ({ data }: MessageEvent<Case | File>) => {
  const reading = data instanceof File;
  try {
    if (reading) {
      const opened = await openSTL(data);
      return post({ opened }, [opened.raw.xyz.buffer, opened.raw.part.buffer]);
    }
    const laid = layOut(data);
    // The model shows while its grid is built.
    const { normals, vertices, taps } = laid.surface;
    post({ laid }, [normals.buffer, vertices.buffer, taps.buffer]);
    const grid = pack(grow(laid.mesh, laid.plan), laid.plan);
    post({ grid }, [grid.near.buffer, grid.tags.buffer, grid.walls.buffer, grid.places.buffer]);
  } catch (e) {
    // An array too long to allocate is a RangeError.
    const tooFine = !reading && (e instanceof RangeError || e instanceof TooFine);
    if (tooFine) post({ error: "This model needs too fine a grid. Lower the detail.", tooFine });
    else post({ error: e instanceof RangeError ? "The file is too large to read." : e instanceof Error ? e.message : String(e) });
  }
};
