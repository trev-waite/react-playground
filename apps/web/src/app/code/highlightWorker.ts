import { tokenizeBlocks, type CodeLanguage, type Run } from "./tokenize";

/** A file, sent once, and then an ask for each of its blocks as the reader nears it. */
export type HighlightRequest = { id: number; code: string; language: CodeLanguage } | { id: number; block: number };
export type HighlightResult = { id: number; block: number; lines: Run[][] } | { id: number; block: number; error: string };

/** A file being worked through, one ask after another: how many blocks are done, and the ones not yet asked for. The page keeps the rest. */
type Reading = { rest: AsyncGenerator<Run[][], void>; done: number; kept: Map<number, Run[][]>; turn: Promise<void> };

const files = new Map<number, Reading>();

/** Works the file out as far as `block`, and no further. */
async function readTo(file: Reading, block: number): Promise<void> {
  while (file.done <= block) {
    const next = await file.rest.next();
    if (next.done) return;
    file.kept.set(file.done++, next.value);
  }
}

/** Highlights off the main thread: compiling a grammar's patterns would otherwise freeze the sheet for a long moment. */
self.onmessage = async ({ data }: MessageEvent<HighlightRequest>) => {
  if ("code" in data) {
    files.set(data.id, { rest: tokenizeBlocks(data.code, data.language), done: 0, kept: new Map(), turn: Promise.resolve() });
    return;
  }
  const { id, block } = data;
  const answer = (result: HighlightResult) => self.postMessage(result);
  try {
    const file = files.get(id);
    if (!file) throw new Error("The file was never sent");
    await (file.turn = file.turn.then(() => readTo(file, block)));
    const lines = file.kept.get(block);
    if (!lines) throw new Error("The file has no such block");
    file.kept.delete(block);
    answer({ id, block, lines });
  } catch (error) {
    answer({ id, block, error: error instanceof Error ? error.message : "Highlighting failed" });
  }
};
