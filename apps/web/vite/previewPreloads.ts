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

/**
 * Styles a page would wait for though nothing it runs uses them, such as every card's when one file holds them all: for
 * each preview, and for the entry, whose styles every page waits for. A stylesheet no chunk owns up to counts too, since
 * every page loads it. `importsOf` names what a module imports.
 */
export function strayStyles(bundle: Rolldown.OutputBundle, importsOf: (id: string) => readonly string[]): { by: string; style: string }[] {
  const strays: { by: string; style: string }[] = [];
  const chunks = Object.values(bundle).filter((file): file is Rolldown.OutputChunk => file.type === "chunk");
  /** The style modules in each stylesheet. */
  const sheets = new Map<string, Set<string>>();
  for (const chunk of chunks) {
    for (const sheet of chunk.viteMetadata?.importedCss ?? []) {
      const held = sheets.get(sheet) ?? new Set();
      for (const id of chunk.moduleIds) if (id.endsWith(".css")) held.add(id);
      sheets.set(sheet, held);
    }
  }
  for (const file of Object.keys(bundle)) {
    if (file.endsWith(".css") && !sheets.get(file)?.size) strays.push({ by: "every page", style: file });
  }
  for (const chunk of chunks) {
    const slug = chunk.facadeModuleId && slugFromPreviewPath(chunk.facadeModuleId);
    if (!chunk.facadeModuleId || !(slug || chunk.isEntry)) continue;
    const used = new Set([chunk.facadeModuleId]);
    for (const id of used) for (const imported of importsOf(id)) used.add(imported);
    const loaded = new Set(slug ? previewPreloads(bundle, [slug]) : [chunk.fileName]);
    if (!slug) for (const fileName of loaded) for (const imported of (bundle[fileName] as Rolldown.OutputChunk).imports) loaded.add(imported);
    for (const id of new Set(previewStyles(bundle, [...loaded]).flatMap(sheet => [...(sheets.get(sheet) ?? [])]))) {
      if (!used.has(id)) strays.push({ by: slug || "every page", style: id });
    }
  }
  return strays;
}
