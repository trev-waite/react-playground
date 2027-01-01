import { createCssVariablesTheme, createHighlighterCore, type GrammarState, type HighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import css from "shiki/langs/css.mjs";
import tsx from "shiki/langs/tsx.mjs";
import { codeBlocks } from "./codeBlocks";

/** Token colors are CSS variables (`--code-token-*` in CodeSheet.module.css), so one pass serves both site themes. */
const THEME = createCssVariablesTheme({ name: "studio", variablePrefix: "--code-", variableDefaults: {} });

export type CodeLanguage = "tsx" | "css";

/** A run of text in one color; a plain run has none. */
export type Run = { content: string; color?: string };

let highlighter: Promise<HighlighterCore> | null = null;

function load(): Promise<HighlighterCore> {
  highlighter ??= createHighlighterCore({ themes: [THEME], langs: [tsx, css], engine: createJavaScriptRegexEngine() });
  return highlighter;
}

/** Neighbors of one color as one run, so the listing holds no more elements than it shows colors. */
function merged(runs: Run[]): Run[] {
  const joined: Run[] = [];
  for (const { content, color } of runs) {
    const last = joined.at(-1);
    if (last && last.color === color) last.content += content;
    else joined.push({ content, color });
  }
  return joined;
}

/**
 * Each of a file's `codeBlocks` as lines of colored runs, in order, worked out
 * only as they are asked for: a block needs the grammar's state at the end of
 * the one before it, and nothing after it. The first compiles the grammar's
 * patterns, which takes a long moment.
 */
export async function* tokenizeBlocks(code: string, language: CodeLanguage): AsyncGenerator<Run[][], void> {
  const core = await load();
  let grammarState: GrammarState | undefined;
  for (const block of codeBlocks(code)) {
    // Shiki gives up on a line after half a second, which the first line can take on a slow machine, and leaves it plain.
    const tokens = core.codeToTokensBase(block, { lang: language, theme: THEME.name!, tokenizeTimeLimit: 0, grammarState });
    grammarState = core.getLastGrammarState(tokens);
    yield tokens.map(line => merged(line.map(token => ({ content: token.content, color: token.color }))));
  }
}
