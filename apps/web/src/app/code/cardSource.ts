import { codePath } from "../../lib/liveRoutes";
import type { SourceFile } from "../../lib/types";
import { highlight, languageOf, warmHighlighter } from "./highlight";
import type { Run } from "./tokenize";

type SourceCard = { slug: string };

const sources = new Map<string, Promise<SourceFile[]>>();
type Highlighted = { ask: ReturnType<typeof highlight>; blocks: Map<number, Promise<Run[][]>> };
const tokens = new WeakMap<SourceFile, Highlighted>();

async function fetchSource(slug: string): Promise<SourceFile[]> {
  const response = await fetch(codePath(slug, "json"));
  if (!response.ok) throw new Error(`The code answered ${response.status}`);
  return (await response.json()) as SourceFile[];
}

const failed = new WeakSet<Promise<SourceFile[]>>();

/**
 * Every file of every component on the card, fetched once. A failed fetch is
 * kept, so the sheet that renders it once more after it settles does not start
 * another; `loadSource` is what asks again.
 */
export function cardSource(card: SourceCard): Promise<SourceFile[]> {
  let files = sources.get(card.slug);
  if (!files) {
    const fetched = fetchSource(card.slug);
    fetched.catch(() => failed.add(fetched));
    sources.set(card.slug, fetched);
    files = fetched;
  }
  return files;
}

/** The card's files, fetched again if the last fetch failed. */
export function loadSource(card: SourceCard): Promise<SourceFile[]> {
  const files = sources.get(card.slug);
  if (files && failed.has(files)) sources.delete(card.slug);
  return cardSource(card);
}

/**
 * Fetches the card's files and colors the first lines before the sheet opens,
 * so it opens on finished code. A fetch that already failed stays failed: only a
 * press of Code or Try again asks again, so hovering never spends a try.
 */
export function prepareCode(card: SourceCard): void {
  cardSource(card)
    .then(([file]) => file && blockTokens(file, 0))
    .catch(() => {});
  warmHighlighter();
}

/** One of the file's blocks, highlighted, and worked out once. */
export function blockTokens(file: SourceFile, block: number): Promise<Run[][]> {
  let highlighted = tokens.get(file);
  if (!highlighted) {
    highlighted = { ask: highlight(file.code, languageOf(file.name)), blocks: new Map() };
    tokens.set(file, highlighted);
  }
  const { ask, blocks } = highlighted;
  let lines = blocks.get(block);
  if (!lines) {
    lines = ask(block);
    lines.catch(() => blocks.delete(block));
    blocks.set(block, lines);
  }
  return lines;
}
