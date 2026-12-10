import { meaning } from "./meaning.ts";
import { layout } from "./layout.ts";
import { parse, piecesOf } from "./pieces.ts";
import { punctuate } from "./punctuation.ts";

/** How each kind of file is laid out: code by its syntax tree, CSS by its braces, and other text only for stray whitespace. */
export type Language = "code" | "css" | "text";

/** The language of `file`, or `undefined` for a file nothing here lays out. */
export function languageOf(file: string): Language | undefined {
  if (/\.[cm]?[jt]sx?$/.test(file)) return "code";
  if (file.endsWith(".css")) return "css";
  return /\.(json|md|ya?ml|html|svg)$/.test(file) ? "text" : undefined;
}

/**
 * `text` laid out the one way this repo writes it. Line endings become `\n`,
 * no line ends in whitespace, and the file ends in exactly one line break.
 * Code is checked after: if the layout changed what the file means, this
 * throws rather than return it.
 */
export function format(file: string, text: string): string {
  const source = text.replace(/\r\n?/g, "\n");
  switch (languageOf(file)) {
    case "code":
      return code(file, source);
    case "css":
      return css(source);
    case "text":
      return lines(source, file.endsWith(".md") ? line => line : line => line.trimEnd());
    default:
      throw new Error(`Format: nothing lays out ${file}; it handles code, CSS, JSON, Markdown, YAML, HTML and SVG.`);
  }
}

function code(file: string, text: string): string {
  const before = parse(file, text);
  const out = layout(before, punctuate(before, piecesOf(before)));
  const [was, now] = [meaning(before), meaning(parse(file, out))];
  const at = was.findIndex((node, n) => node !== now[n]);
  if (at >= 0 || was.length !== now.length) {
    throw new Error(`Format: laying out ${file} would change its meaning at ${was[at] ?? "its end"} (became ${now[at] ?? "nothing"}); this is a bug in the formatter.`);
  }
  return out;
}

/** Drops blank lines at the start and end, keeps at most one in a row, and applies `each` to every line. */
function lines(text: string, each: (line: string) => string): string {
  const kept = text.split("\n").map(each).join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "").trimEnd();
  return kept && kept + "\n";
}

/**
 * CSS laid out like code: inside braces or parentheses, one step in from the
 * line the opener is on, and the closer back at that line's level. A
 * declaration that runs onto more lines steps its later lines in once; a
 * selector list keeps its lines level. Comments keep their lines as written.
 */
function css(text: string): string {
  const scan = new CssScan(text);
  const out: string[] = [];
  const open: { char: string; level: number }[] = [];
  let statement: { level: number; selector: boolean } | undefined;
  let offset = 0;
  for (const raw of text.split("\n")) {
    const [start, line] = [offset, raw.trim()];
    offset += raw.length + 1;
    if (scan.inComment(start) || !line) {
      out.push(scan.inComment(start) ? raw.trimEnd() : "");
      continue;
    }
    const top = open.at(-1);
    let level: number;
    if (/^[)}]/.test(line)) level = top?.level ?? 0;
    else if (top?.char === "(") level = top.level + 1;
    else if (statement) level = statement.level + (statement.selector ? 0 : 1);
    else level = top ? top.level + 1 : 0;
    if (!statement && top?.char !== "(" && !/^[)}]/.test(line) && !line.startsWith("/*")) statement = { level, selector: scan.endsInBlock(start + raw.indexOf(line)) };
    out.push("  ".repeat(level) + line);
    for (const [, char] of scan.code(start, start + raw.length)) {
      if (char === "{" || char === "(") open.push({ char, level });
      else if (char === "}" || char === ")") open.pop();
      if ((char === ";" || char === "{" || char === "}") && open.at(-1)?.char !== "(") statement = undefined;
    }
  }
  return lines(out.join("\n").replace(/\{\n\n+/g, "{\n").replace(/\n\n+(\s*\})/g, "\n$1"), line => line.trimEnd());
}

/** Which characters of a CSS file are code, as opposed to comments and strings. */
class CssScan {
  private readonly kinds: ("code" | "comment" | "string")[] = [];

  constructor(private readonly text: string) {
    let quote = "";
    for (let n = 0; n < text.length; n++) {
      if (quote) {
        this.kinds[n] = "string";
        if (text[n] === "\\") this.kinds[++n] = "string";
        else if (text[n] === quote) quote = "";
      } else if (text.startsWith("/*", n)) {
        const end = text.indexOf("*/", n + 2) < 0 ? text.length : text.indexOf("*/", n + 2) + 2;
        for (; n < end; n++) this.kinds[n] = "comment";
        n--;
      } else {
        this.kinds[n] = text[n] === '"' || text[n] === "'" ? "string" : "code";
        if (this.kinds[n] === "string") quote = text[n]!;
      }
    }
  }

  inComment(at: number): boolean {
    return this.kinds[at] === "comment" && this.kinds[at - 1] === "comment";
  }

  /** The code characters from `from` to `to`, with where each is. */
  code(from: number, to: number): [number, string][] {
    const found: [number, string][] = [];
    for (let n = from; n < to; n++) if (this.kinds[n] === "code") found.push([n, this.text[n]!]);
    return found;
  }

  /** Whether the statement starting at `from` opens a block, as a selector does, rather than ending in `;` or `}`. */
  endsInBlock(from: number): boolean {
    let depth = 0;
    for (const [, char] of this.code(from, this.text.length)) {
      if (char === "(") depth++;
      else if (char === ")") depth--;
      else if (depth === 0 && (char === "{" || char === ";" || char === "}")) return char === "{";
    }
    return false;
  }
}
