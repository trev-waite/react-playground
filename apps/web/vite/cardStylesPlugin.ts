import path from "node:path";
import type { Plugin, Rolldown } from "vite";
import { slugFromPreviewPath } from "../src/lib/catalog.ts";

/**
 * Styles a page waits for though nothing it runs uses them, such as every card's when one file holds them all: for the
 * entry, whose styles every page waits for, and for each preview. `importsOf` names what a module imports.
 */
function strayStyles(bundle: Rolldown.OutputBundle, importsOf: (id: string) => readonly string[]): { by: string; style: string }[] {
  const chunks = Object.values(bundle).filter((file): file is Rolldown.OutputChunk => file.type === "chunk");
  const reach = <T>(from: T, next: (at: T) => readonly T[]) => {
    const reached = new Set([from]);
    for (const at of reached) for (const each of next(at)) reached.add(each);
    return reached;
  };
  const loads = (chunk: Rolldown.OutputChunk) =>
    reach(chunk, ({ imports }) => imports.map(name => bundle[name]).filter((file): file is Rolldown.OutputChunk => file?.type === "chunk"));
  const entries = chunks.filter(chunk => chunk.isEntry);
  const already = new Set(entries.flatMap(entry => [...loads(entry)]));
  return [...entries, ...chunks].flatMap(chunk => {
    const root = chunk.facadeModuleId;
    const slug = root && slugFromPreviewPath(root);
    if (!root || !(slug || chunk.isEntry)) return [];
    const used = reach(root, importsOf);
    const waited = [...loads(chunk)].filter(file => chunk.isEntry || !already.has(file)).flatMap(file => file.moduleIds);
    return waited.filter(id => id.endsWith(".css") && !used.has(id)).map(style => ({ by: slug || "every page", style }));
  });
}

/** Fails a build in which a page would wait for another card's styles. */
export function cardStylesPlugin(): Plugin {
  let root = "";
  return {
    name: "card-styles",
    apply: "build",
    configResolved(config) {
      root = config.root;
      if (!config.build.cssCodeSplit) throw new Error("card-styles: with build.cssCodeSplit off, every page waits for every card's styles.");
    },
    generateBundle: {
      // Vite drops the chunks that hold only styles after this, and with them which style is in which file.
      order: "pre",
      handler(_, bundle) {
        const strays = strayStyles(bundle, id => this.getModuleInfo(id)?.importedIds ?? []);
        if (strays.length === 0) return;
        const some = strays.slice(0, 3).map(({ by, style }) => `${by} for ${path.relative(root, style)}`).join(", ");
        this.error(`card-styles: pages would wait for styles they never use (${some}; ${strays.length} in all). Let each card's styles keep a file of their own: see codeSplitting in vite.config.ts.`);
      },
    },
  };
}
