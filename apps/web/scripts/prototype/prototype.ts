import { gridHoles, PACKING_WIDTHS } from "../../src/app/deck/deckLayout.ts";
import { titleFromSlug } from "../../src/lib/catalog.ts";
import type { CardSize } from "../../src/lib/types.ts";

export const VERSION_COUNT = 3;
export const SIZES: readonly CardSize[] = ["small", "wide", "tall", "large"];
const RESERVED_FOLDERS = new Set(["kit", "shells"]);

export type Target = { folder: string; name: string; slug: string };

export function parseTarget(arg: string | undefined): Target {
  const match = arg?.match(/^([a-z][a-z0-9-]*)\/([A-Z][A-Za-z0-9]*)$/);
  if (!match) throw new Error(`Name the card as <folder>/<Name>, such as text/InkBloom (got "${arg ?? ""}").`);
  const [, folder, name] = match as [string, string, string];
  if (RESERVED_FOLDERS.has(folder)) throw new Error(`live/${folder} holds no cards; pick another folder.`);
  return { folder, name, slug: `${folder}/${name}` };
}

export function versionFolder(version: number): string {
  return `v${version}`;
}

/** Every file of a new prototype card, by path inside its Live folder. */
export function prototypeFiles(name: string, size: CardSize): Record<string, string> {
  const versions = Array.from({ length: VERSION_COUNT }, (_, index) => index + 1);
  const files: Record<string, string> = {
    [`${name}.tsx`]: [
      `import { Versions } from "@/live/kit/Versions/Versions";`,
      ...versions.map(version => `import { ${name} as Version${version} } from "./${versionFolder(version)}/${name}";`),
      "",
      `const VERSIONS = [${versions.map(version => `Version${version}`).join(", ")}];`,
      "",
      `export function ${name}() {`,
      `  return <Versions name="${name}" versions={VERSIONS} />;`,
      "}",
      "",
    ].join("\n"),
    "preview.tsx": [
      `import { ${name} } from "./${name}";`,
      `import type { CardMeta } from "@/lib/types";`,
      "",
      "export const meta: CardMeta = {",
      `  title: "${titleFromSlug(name)}",`,
      `  description: "Three versions of one idea. Use the arrows to compare them.",`,
      `  size: "${size}",`,
      "  surface: {",
      `    light: { swatch: "paper", content: ["#1c2430"] },`,
      `    dark: { swatch: "night", content: ["#f5f7fa"] },`,
      "  },",
      "};",
      "",
      `export default function ${name}Preview() {`,
      `  return <${name} />;`,
      "}",
      "",
    ].join("\n"),
  };
  for (const version of versions) {
    files[`${versionFolder(version)}/${name}.tsx`] = [
      `import styles from "./${name}.module.css";`,
      "",
      `export function ${name}() {`,
      `  return <div className={styles.root}>Version ${version}</div>;`,
      "}",
      "",
    ].join("\n");
    files[`${versionFolder(version)}/${name}.module.css`] = [
      ".root {",
      "  display: grid;",
      "  place-items: center;",
      "  width: 100%;",
      "  height: 100%;",
      "}",
      "",
    ].join("\n");
  }
  return files;
}

/** The latest place in the deck where `card` leaves the grid packed at every column count, or null when none does. */
export function packingIndex(cards: readonly { slug: string; size: CardSize }[], card: { slug: string; size: CardSize }): number | null {
  for (let index = cards.length; index >= 0; index--) {
    const order = [...cards.slice(0, index), card, ...cards.slice(index)];
    if (PACKING_WIDTHS.every(width => gridHoles(order, width).holes.length === 0)) return index;
  }
  return null;
}

/** `order.ts` with `slug` listed right after `after`, or first when `after` is null. */
export function insertInOrder(source: string, slug: string, after: string | null): string {
  const lines = source.split("\n");
  const open = lines.findIndex(line => line.includes("cardOrder"));
  const at = after === null ? open : lines.findIndex(line => line.trim() === `"${after}",`);
  if (open < 0 || at < 0) throw new Error(`order.ts has no ${after === null ? "cardOrder list" : `"${after}" entry`}.`);
  return [...lines.slice(0, at + 1), `  "${slug}",`, ...lines.slice(at + 1)].join("\n");
}

/** Imports that climb out of a version's folder, which would break once it moves up. */
export function escapingImports(text: string): string[] {
  return [...text.matchAll(/(?:from\s+|import\s*\(\s*)["'](\.\.\/[^"']*)["']/g)].map(match => match[1]!);
}

export function isPrototype(componentSource: string): boolean {
  return componentSource.includes("@/live/kit/Versions/Versions");
}
