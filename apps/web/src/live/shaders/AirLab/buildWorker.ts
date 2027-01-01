import type { Built, Job } from "./build";
import { type Case, type Laid, layOut, planRung } from "./cases";
import { grow, TooFine } from "./grid";
import { pack } from "./pack";
import { openSTL } from "./stl";
import { tileAir } from "./tileAir";

const post = (built: Built, transfer: Transferable[] = []) => self.postMessage(built, { transfer });
let open: { case: Case; laid: Laid } | undefined;

self.onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    if ("read" in data) {
      const opened = await openSTL(data.read);
      return post({ opened }, [opened.raw.xyz.buffer, opened.raw.part.buffer]);
    }
    if ("lay" in data) {
      const laid = layOut(data.lay);
      open = { case: data.lay, laid };
      if (data.again) return;
      const { normals, vertices, taps } = laid.surface;
      const air = data.air ? await tileAir() : undefined;
      return post({ laid, air }, [normals.buffer, vertices.buffer, taps.buffer, ...(air ? [air.mean.buffer, air.grid.places.buffer] : [])]);
    }
    const plan = planRung(open!.case, open!.laid, data.rung, data.size);
    const grid = pack(grow(open!.laid.mesh, plan), plan);
    post({ grid, plan, rung: data.rung, size: data.size }, [grid.near.buffer, grid.tags.buffer, grid.walls.buffer, grid.places.buffer, grid.atlas.buffer]);
  } catch (e) {
    // An array too long to allocate is a RangeError.
    const tooFine = "rung" in data && (e instanceof RangeError || e instanceof TooFine);
    if (tooFine) post({ error: "This model needs too fine a grid. Lower the detail.", tooFine });
    else post({ error: e instanceof RangeError ? "The file is too large to read." : e instanceof Error ? e.message : String(e) });
  }
};
