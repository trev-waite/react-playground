import type { Rolldown } from "vite";
import { slugFromPreviewPath } from "../src/lib/catalog.ts";
import type { HeadTag } from "./routeHead.ts";

/**
 * Chunks to fetch alongside the entry: the previews on `cards` and their
 * imports, minus what the entry already loads. Lazy imports inside a preview
 * stay lazy.
 */
export function previewPreloads(bundle: Rolldown.OutputBundle, cards: readonly string[]): string[] {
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
    if (slug && cards.some(card => slug === card || slug.startsWith(`${card}/`))) visit(chunk.fileName);
  }
  // Same-priority scripts arrive in request order, so light cards fill in before heavy ones.
  const size = (fileName: string) => (bundle[fileName] as Rolldown.OutputChunk).code.length;
  return preloads.sort((a, b) => size(a) - size(b));
}

/** The stylesheets those chunks wait for before they run. */
function previewStyles(bundle: Rolldown.OutputBundle, chunks: readonly string[]): string[] {
  return [...new Set(chunks.flatMap(fileName => [...((bundle[fileName] as Rolldown.OutputChunk).viteMetadata?.importedCss ?? [])]))];
}

/**
 * Each card loads its own preview, and the entry only asks for them after it
 * runs. Preloading the ones a page opens on starts those downloads at once, at
 * low priority so the app shell and styles still arrive first.
 */
export function previewPreloadTags(bundle: Rolldown.OutputBundle, cards: readonly string[], base: string): HeadTag[] {
  const chunks = previewPreloads(bundle, cards);
  const preload = (fileName: string, attrs: Record<string, string>): HeadTag => ({
    tag: "link",
    attrs: { ...attrs, crossorigin: "", fetchpriority: "low", href: `${base}${fileName}` },
  });
  return [
    ...previewStyles(bundle, chunks).map(fileName => preload(fileName, { rel: "preload", as: "style" })),
    ...chunks.map(fileName => preload(fileName, { rel: "modulepreload" })),
  ];
}
