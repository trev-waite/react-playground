import type { Plugin, Rolldown } from "vite";
import { cardOrder } from "../src/live/order.ts";
import { slugFromPreviewPath } from "../src/lib/catalog.ts";

/**
 * Chunks to fetch alongside the entry: the requested previews and their imports,
 * minus what the entry already loads. Lazy imports inside a preview stay lazy.
 */
export function previewPreloads(bundle: Rolldown.OutputBundle, cards?: readonly string[]): string[] {
  const chunks = Object.values(bundle).filter((file): file is Rolldown.OutputChunk => file.type === "chunk");
  const entry = chunks.find(chunk => chunk.isEntry);
  const seen = new Set(entry ? [entry.fileName, ...entry.imports] : []);
  const preloads: string[] = [];
  const visit = (fileName: string) => {
    const chunk = bundle[fileName];
    if (seen.has(fileName) || chunk?.type !== "chunk") return;
    seen.add(fileName);
    preloads.push(fileName);
    chunk.imports.forEach(visit);
  };
  for (const chunk of chunks) {
    const slug = chunk.facadeModuleId && slugFromPreviewPath(chunk.facadeModuleId);
    if (!slug || (cards && !cards.some(card => slug === card || slug.startsWith(`${card}/`)))) continue;
    visit(chunk.fileName);
  }
  // Same-priority scripts arrive in request order, so light cards fill in before heavy ones.
  const size = (fileName: string) => (bundle[fileName] as Rolldown.OutputChunk).code.length;
  return preloads.sort((a, b) => size(a) - size(b));
}

/**
 * Give the first two rows a head start. The deck requests the rest as they
 * approach the viewport or when it has time to warm another preview.
 */
export function previewPreloadPlugin(): Plugin {
  let base = "/";
  return {
    name: "preview-preload",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(_html, { bundle }) {
        if (!bundle) return;
        return previewPreloads(bundle, cardOrder.slice(0, 5)).map(fileName => ({
          tag: "link",
          attrs: { rel: "modulepreload", crossorigin: true, fetchpriority: "low", href: `${base}${fileName}` },
          injectTo: "head",
        }));
      },
    },
  };
}
