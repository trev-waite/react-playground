import ts from "typescript";
import { LINE_BREAK, type Piece } from "./pieces.ts";
import { spaced } from "./space.ts";

const K = ts.SyntaxKind;
const INDENT = 2;

/**
 * Writes the pieces out, keeping each line break the author made (but at most
 * one blank line, and none just inside a bracket) and choosing everything else:
 * the space between pieces on a line, and each line's indent.
 *
 * A line's indent comes from the tree, never from how it was indented before.
 * Inside brackets, it is one step in from the line the opening bracket is on,
 * and the closing bracket comes back to that line's indent; a block steps in
 * from where its statement began, however long that statement's head ran. A line that carries
 * on an expression, a declaration or a statement begun on an earlier line is one
 * step in from where that began; `else`, `catch`, `finally` and a do-while's
 * `while` line up with their statement instead, as do the members of a union and
 * each arrow of a curried function.
 */
export function layout(source: ts.SourceFile, pieces: readonly Piece[]): string {
  const lineOf = (position: number) => source.getLineAndCharacterOfPosition(position).line;
  // Lines as the parser numbers them.
  const lines = source.text.split(new RegExp(LINE_BREAK, "g"));
  const indents = new Map<number, number>();
  const indentAt = (line: number) => indents.get(line) ?? lines[line]!.length - lines[line]!.trimStart().length;
  const leads = new Map<number, Piece>();
  // What opens after a line's leading `?` or `:` steps in from the branch, two columns past the mark.
  const baseAt = (position: number) => {
    const lead = leads.get(lineOf(position));
    const branch = lead?.kind === "token" && ts.isConditionalExpression(lead.node.parent) && (lead.node.kind === K.QuestionToken || lead.node.kind === K.ColonToken);
    return indentAt(lineOf(position)) + (branch && position > lead.start ? INDENT : 0);
  };
  const boundaries = jsxChildBoundaries(source);
  const startsLine = (node: ts.Node) => /^\s*$/.test(lines[lineOf(node.getStart(source))]!.slice(0, source.getLineAndCharacterOfPosition(node.getStart(source)).character));

  const indentOf = (piece: Piece): number => {
    for (let node: ts.Node | undefined = piece.node; node && !ts.isSourceFile(node); node = node.parent) {
      const from = node.getStart(source);
      if (from >= piece.start || ts.isJsxAttributes(node)) continue;
      const pair = bracketsAround(node, piece.start, source);
      if (pair) return baseAt(pair.base) + (piece.start === pair.close ? 0 : INDENT);
      const curried = ts.isArrowFunction(node) && ts.isArrowFunction(node.body) && node.body.getStart(source) === piece.start;
      const chain = chainOf(node) ?? (ts.isUnionTypeNode(node) || ts.isIntersectionTypeNode(node) || curried ? node : undefined);
      if (chain && startsLine(chain)) return baseAt(chain.getStart(source));
      // A ternary nested in a branch steps in from the branch's line, not from inside the branch.
      const mark = ts.isConditionalExpression(node) && (piece.node === node.questionToken || piece.node === node.colonToken);
      return (mark ? indentAt(lineOf(from)) : baseAt(from)) + (alignsWithStatement(piece) ? 0 : INDENT);
    }
    return 0;
  };

  // A comment's later lines move with it, so code after it on its last line is indented from where that line now is.
  const written = (piece: Piece, column: number) => {
    const text = shifted(piece, column, source);
    text.split("\n").forEach((line, n) => {
      if (n) indents.set(lineOf(piece.start) + n, line.length - line.trimStart().length);
    });
    return text;
  };

  let out = "";
  pieces.forEach((piece, n) => {
    const before = pieces[n - 1];
    if (piece.node.kind === K.EndOfFileToken && piece.kind === "token") {
      out = out && out + "\n";
      return;
    }
    if (before && !piece.breaks) {
      const column = out.length - out.lastIndexOf("\n") - 1;
      out += (spaced(before, piece, boundaries) ? " " : "") + written(piece, column + (spaced(before, piece, boundaries) ? 1 : 0));
      return;
    }
    if (before) out += piece.breaks > 1 && !opens(before) && !closes(piece) ? "\n\n" : "\n";
    const indent = indentOf(piece);
    indents.set(lineOf(piece.start), indent);
    leads.set(lineOf(piece.start), piece);
    out += " ".repeat(indent) + written(piece, indent);
  });
  return out;
}

const opens = (piece: Piece) => piece.kind === "token" && [K.OpenBraceToken, K.OpenParenToken, K.OpenBracketToken].includes(piece.node.kind) && piece.text !== "";
const closes = (piece: Piece) => piece.kind === "token" && [K.CloseBraceToken, K.CloseParenToken, K.CloseBracketToken].includes(piece.node.kind);

const isOperation = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) && !(node.operatorToken.kind >= K.FirstAssignment && node.operatorToken.kind <= K.LastAssignment);

const TIERS: ts.SyntaxKind[][] = [
  [K.QuestionQuestionToken],
  [K.BarBarToken],
  [K.AmpersandAmpersandToken],
  [K.BarToken],
  [K.CaretToken],
  [K.AmpersandToken],
  [K.LessThanToken, K.GreaterThanToken, K.LessThanEqualsToken, K.GreaterThanEqualsToken, K.InstanceOfKeyword, K.InKeyword],
  [K.LessThanLessThanToken, K.GreaterThanGreaterThanToken, K.GreaterThanGreaterThanGreaterThanToken],
  [K.PlusToken, K.MinusToken],
  [K.AsteriskToken, K.SlashToken],
];
/** Operations read as one chain only at the same precedence; equality, `%` and `**` never chain. */
const chains = (inner: ts.BinaryExpression, outer: ts.BinaryExpression) =>
  TIERS.some(tier => tier.includes(inner.operatorToken.kind) && tier.includes(outer.operatorToken.kind));

/**
 * The whole chain of operations `node` belongs to (`a && b && c`), when its
 * lines line up rather than step in: where it stands alone as a condition, a
 * returned or thrown value, an arrow's body, a value being assigned, or a JSX
 * attribute. Anywhere else, such as an argument, its later lines step in.
 */
function chainOf(node: ts.Node): ts.BinaryExpression | undefined {
  if (!isOperation(node)) return undefined;
  let chain = node;
  while (isOperation(chain.parent) && chains(chain, chain.parent)) chain = chain.parent;
  let holder = chain.parent;
  while (ts.isParenthesizedExpression(holder)) holder = holder.parent;
  const alone =
    ts.isReturnStatement(holder) ||
    ts.isThrowStatement(holder) ||
    ts.isIfStatement(holder) ||
    ts.isWhileStatement(holder) ||
    ts.isDoStatement(holder) ||
    ts.isSwitchStatement(holder) ||
    ts.isForStatement(holder) ||
    ts.isArrowFunction(holder) ||
    ts.isVariableDeclaration(holder) ||
    ts.isPropertyAssignment(holder) ||
    ts.isPropertyDeclaration(holder) ||
    ts.isTemplateSpan(holder) ||
    (ts.isBinaryExpression(holder) && !isOperation(holder)) ||
    (ts.isJsxExpression(holder) && ts.isJsxAttribute(holder.parent));
  return alone ? chain : undefined;
}

const alignsWithStatement = (piece: Piece) =>
  piece.kind === "token" &&
  (piece.node.kind === K.ElseKeyword || piece.node.kind === K.CatchKeyword || piece.node.kind === K.FinallyKeyword || (piece.node.kind === K.WhileKeyword && ts.isDoStatement(piece.node.parent)));

/** A block comment moved to `column` takes its later lines along, so a JSDoc's stars stay lined up. */
function shifted(piece: Piece, column: number, source: ts.SourceFile): string {
  if (piece.kind !== "comment" || !piece.text.includes("\n")) return piece.text;
  const by = column - source.getLineAndCharacterOfPosition(piece.start).character;
  return piece.text
    .split("\n")
    .map((line, n) => {
      if (n === 0 || !line) return line;
      const indent = line.length - line.trimStart().length;
      return " ".repeat(Math.max(0, indent + by)) + line.trimStart();
    })
    .join("\n");
}

const OPENERS: Partial<Record<ts.SyntaxKind, ts.SyntaxKind[]>> = {
  [K.OpenParenToken]: [K.CloseParenToken],
  [K.OpenBracketToken]: [K.CloseBracketToken],
  [K.OpenBraceToken]: [K.CloseBraceToken],
  [K.LessThanToken]: [K.GreaterThanToken, K.SlashToken],
};

/**
 * The bracket pair of `node` that `position` lies inside (after the opener, up
 * to and including the closer): where the closer is, and `base`, where the line
 * to indent from is: the opener, or for a block, the statement that owns it.
 */
function bracketsAround(node: ts.Node, position: number, source: ts.SourceFile): { base: number; close: number } | undefined {
  const children = node.getChildren(source);
  if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
    const [open, close] = [children[0]!.getStart(source), children.at(-1)!.getStart(source)];
    return open < position && position <= close ? { base: open, close } : undefined;
  }
  const owner = (ts.isBlock(node) || ts.isModuleBlock(node) || ts.isCaseBlock(node)) && !ts.isBlock(node.parent) && !ts.isSourceFile(node.parent) ? node.parent : undefined;
  if (ts.isBinaryExpression(node)) return undefined;
  // A template's `${` opens what its `}` closes, though each is part of a string piece.
  if (ts.isTemplateSpan(node) || ts.isTemplateLiteralTypeSpan(node)) {
    const spans: readonly (ts.TemplateSpan | ts.TemplateLiteralTypeSpan)[] = node.parent.templateSpans;
    const index = spans.indexOf(node);
    const before = index === 0 ? node.parent.head : spans[index - 1]!.literal;
    const [open, close] = [before.end - 1, node.literal.getStart(source)];
    return open < position && position <= close ? { base: open, close } : undefined;
  }
  for (const [n, opener] of children.entries()) {
    const closers = OPENERS[opener.kind];
    const closer = closers && children.slice(n + 1).find(child => closers.includes(child.kind));
    if (!closer) continue;
    const [open, close] = [opener.getStart(source), closer.getStart(source)];
    if (open < position && position <= close) return { base: owner && opener.kind === K.OpenBraceToken ? owner.getStart(source) : open, close };
  }
  return undefined;
}

/** Where JSX children meet: after an opening tag and after each child. Whitespace there is text, so the layout adds none. */
export function jsxChildBoundaries(source: ts.SourceFile): Set<number> {
  const found = new Set<number>();
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
      found.add((ts.isJsxElement(node) ? node.openingElement : node.openingFragment).end);
      for (const child of node.children) found.add(child.end);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}
