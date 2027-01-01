/** Enough lines to fill a phone's sheet, and few enough to lay out and color within a frame. */
export const BLOCK_LINES = 50;

/** A file's lines in blocks, each block's joined by newlines. A file's final newline is not a line of its own. */
export function codeBlocks(code: string): string[] {
  const lines = (code.endsWith("\n") ? code.slice(0, -1) : code).split("\n");
  const blocks: string[] = [];
  for (let first = 0; first < lines.length; first += BLOCK_LINES) blocks.push(lines.slice(first, first + BLOCK_LINES).join("\n"));
  return blocks;
}

/** The longest line, in columns of the code's own font. A character beyond ASCII may be two wide. */
export function codeColumns(code: string): number {
  let longest = 0;
  for (const line of code.split("\n")) {
    if (line.length * 2 > longest) longest = Math.max(longest, line.replace(/[^\0-\x7f]/g, "  ").length);
  }
  return longest;
}
