import ts from "typescript";

/**
 * One thing the layout places: a token, a comment, or one line of JSX text.
 * Everything between pieces is whitespace, and the layout decides it.
 */
export type Piece = {
  kind: "token" | "comment" | "jsx";
  text: string;
  /** Where it starts and ends in the original source, which ties it to a line and a place in the tree. */
  start: number;
  end: number;
  /** A token's own node; for a comment, the token after it; for JSX text, the element it sits in. */
  node: ts.Node;
  /** Line breaks before it in the original, since the piece before. */
  breaks: number;
  /** Whether the original had any whitespace before it. */
  spaced: boolean;
};

/** Parses `text`, refusing a file with syntax errors: its tree is a guess, and laying out a guess could change its meaning. */
export function parse(file: string, text: string): ts.SourceFile {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  // The parser's own diagnostics are not in the public API; they are the only way to know the tree is not a guess.
  const [error] = (source as unknown as { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics;
  if (error) {
    const { line, character } = source.getLineAndCharacterOfPosition(error.start ?? 0);
    throw new SyntaxError(`${file}:${line + 1}:${character + 1}: ${ts.flattenDiagnosticMessageText(error.messageText, " ")}`);
  }
  return source;
}

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (file.endsWith(".jsx")) return ts.ScriptKind.JSX;
  return /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
}

/** What JavaScript ends a line with. The file's `\r\n` are `\n` by now, but a line or paragraph separator can still end one. */
export const LINE_BREAK = /[\n\r\u2028\u2029]/;

const isJsDoc = (node: ts.Node) => node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode;

/** Only spaces and tabs are trimmed from JSX text lines; any other blank, such as a no-break space, is content. */
const trimStart = (line: string) => line.replace(/^[ \t]+/, "");
const trimEnd = (line: string) => line.replace(/[ \t]+$/, "");

/** The tokens, comments and JSX text lines of `source`, in order, with the whitespace that was between them. */
export function piecesOf(source: ts.SourceFile): Piece[] {
  const text = source.text;
  const pieces: Piece[] = [];
  let at = 0;
  let breaks = 0;
  let spaced = false;
  const push = (kind: Piece["kind"], piece: string, start: number, end: number, node: ts.Node) => {
    pieces.push({ kind, text: piece, start, end, node, breaks, spaced });
    [breaks, spaced] = [0, false];
  };
  const trivia = (until: number, next: ts.Node) => {
    while (at < until) {
      const char = text[at]!;
      if (LINE_BREAK.test(char)) breaks++;
      if (/\s/.test(char)) {
        spaced = true;
        at++;
      } else if (text.startsWith("//", at) || (at === 0 && text.startsWith("#!"))) {
        const length = text.slice(at, until).search(LINE_BREAK);
        const end = length < 0 ? until : at + length;
        push("comment", text.slice(at, end).trimEnd(), at, end, next);
        at = end;
      } else if (text.startsWith("/*", at)) {
        const end = text.indexOf("*/", at + 2) + 2;
        // A block comment is the author's text, trailing spaces too: two of them end a line in a JSDoc's Markdown.
        push("comment", text.slice(at, end), at, end, next);
        at = end;
      } else throw new Error(`Format: found ${JSON.stringify(char)} between tokens at ${at}; only whitespace and comments belong there.`);
    }
  };
  const jsxText = (node: ts.JsxText) => {
    trivia(node.pos, node);
    const lines = text.slice(node.pos, node.end).split("\n");
    let offset = node.pos;
    lines.forEach((line, index) => {
      const last = index === lines.length - 1;
      if (lines.length === 1) {
        if (line) push("jsx", line, offset, offset + line.length, node.parent);
      } else {
        const content = index === 0 ? trimEnd(line) : last ? trimStart(line) : trimStart(trimEnd(line));
        if (content) {
          spaced ||= index > 0;
          const from = offset + (index === 0 ? 0 : line.length - trimStart(line).length);
          push("jsx", content, from, from + content.length, node.parent);
        }
      }
      if (!last) breaks++;
      offset += line.length + 1;
    });
    at = node.end;
  };
  const visit = (node: ts.Node): void => {
    if (isJsDoc(node)) return;
    if (ts.isJsxText(node)) return jsxText(node);
    const children = node.getChildren(source);
    if (children.length) return children.forEach(visit);
    const start = node.getStart(source);
    if (start === node.end && node.kind !== ts.SyntaxKind.EndOfFileToken) return;
    trivia(start, node);
    push("token", text.slice(start, node.end), start, node.end, node);
    at = node.end;
  };
  visit(source);
  return pieces;
}
