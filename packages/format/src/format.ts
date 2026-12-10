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
      return code(file, source, text);
    case "css":
      return css(source);
    case "text":
      // Whitespace inside a YAML block, a Markdown code fence or an HTML <pre> is content; only JSON's is not.
      return file.endsWith(".json") ? lines(source, line => line.trimEnd()) : ended(source);
    default:
      throw new Error(`Format: nothing lays out ${file}; it handles code, CSS, JSON, Markdown, YAML, HTML and SVG.`);
  }
}

/** `original` is the text as given, line endings and all: a `\r\n` inside a JSX attribute is part of its value, so the check reads that. */
function code(file: string, text: string, original: string): string {
  const before = parse(file, text);
  const was = meaning(parse(file, original));
  if (text !== original && meaning(before).some((node, n) => node !== was[n])) {
    throw new Error(`Format: ${file} has a \\r\\n line ending inside a value, such as a JSX attribute; the formatter writes \\n endings, which would change that value. Write the value with an escape instead.`);
  }
  return sameMeaning(file, was, layout(before, punctuate(before, piecesOf(before))));
}

/** `out`, if it means what `was` describes; otherwise this throws, naming the first difference. */
export function sameMeaning(file: string, was: string[], out: string): string {
  const now = meaning(parse(file, out));
  const at = was.findIndex((node, n) => node !== now[n]);
  if (at >= 0 || was.length !== now.length) {
    throw new Error(`Format: laying out ${file} would change its meaning at ${was[at] ?? "its end"} (became ${now[at] ?? "nothing"}); this is a bug in the formatter.`);
  }
  return out;
}

/** The text with exactly one line break at its end, and nothing else changed. */
function ended(text: string): string {
  const body = text.replace(/\s+$/, "");
  return body && body + "\n";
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
    const top = open.at(-1);
    // A line that starts inside a comment or a string stays as written, at the level its indent shows.
    let level = Math.floor((raw.length - raw.trimStart().length) / 2);
    if (scan.continues(start)) out.push(raw.trimEnd());
    else if (!line) out.push("");
    else {
      if (/^[)}]/.test(line)) level = top?.level ?? 0;
      else if (top?.char === "(") level = top.level + 1;
      else if (statement) level = statement.level + (statement.selector ? 0 : 1);
      else level = top ? top.level + 1 : 0;
      if (!statement && top?.char !== "(" && !/^[)}]/.test(line) && !line.startsWith("/*")) statement = { level, selector: scan.endsInBlock(start + raw.indexOf(line)) };
      out.push("  ".repeat(level) + line);
    }
    // Such a line can still end the comment and go on with code, whose brackets count.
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

  /** Whether the line starting at `at` begins inside a comment or a string, whose text is the author's. */
  continues(at: number): boolean {
    const kind = this.kinds[at - 1];
    return at > 0 && (kind === "comment" || kind === "string") && this.kinds[at] === kind;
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
    for (let n = from; n < this.text.length; n++) {
      if (this.kinds[n] !== "code") continue;
      const char = this.text[n];
      if (char === "(") depth++;
      else if (char === ")") depth--;
      else if (depth === 0 && (char === "{" || char === ";" || char === "}")) return char === "{";
    }
    return false;
  }
}
