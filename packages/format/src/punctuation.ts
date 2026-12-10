import ts from "typescript";
import type { Piece } from "./pieces.ts";

/**
 * The punctuation this repo always writes the same way, applied to the pieces
 * before they are laid out: none of it changes the syntax tree.
 *
 * - Strings use double quotes, unless the text holds more double quotes than single ones.
 * - Statements, class fields and the members of a multi-line type end in `;`.
 *   A one-line type literal separates its members with `;` and has none after the last.
 * - A list whose closing bracket sits on its own line ends with a comma; a list closed on its last line has none.
 *   Type parameters and arguments keep what they have: a lone one often hugs its brackets across lines.
 * - An arrow function's lone, plain parameter goes without parentheses.
 */
export function punctuate(source: ts.SourceFile, pieces: Piece[]): Piece[] {
  const index = new Map(pieces.map((piece, at) => [piece.node, at] as const).filter(([, at]) => pieces[at]!.kind === "token"));
  const replaced = new Map<number, string>();
  const after = new Map<number, string>();
  const line = (position: number) => source.getLineAndCharacterOfPosition(position).line;
  const at = (token: ts.Node | undefined) => (token ? index.get(token) : undefined);
  const lastToken = (node: ts.Node) => (node.getChildCount(source) ? node.getLastToken(source) : node);
  const ending = (node: ts.Node) => at(lastToken(node));
  const ensure = (node: ts.Node, separator: string) => {
    const last = lastToken(node);
    if (last?.kind === ts.SyntaxKind.SemicolonToken || last?.kind === ts.SyntaxKind.CommaToken) {
      if (last.getText(source) !== separator) replaced.set(at(last)!, separator);
    } else if (separator) after.set(ending(node)!, separator);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) && at(node) !== undefined) replaced.set(at(node)!, quoted(node, source));
    if (STATEMENTS.has(node.kind)) ensure(node, ";");
    if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
      const oneLine = line(node.members.pos) === line(node.end);
      node.members.forEach((member, n) => ensure(member, oneLine && n === node.members.length - 1 ? "" : ";"));
    }
    for (const { list, close } of commaLists(node, source)) {
      const items = list.getChildren(source);
      const trailing = items.at(-1)?.kind === ts.SyntaxKind.CommaToken ? items.at(-1) : undefined;
      const last = items.findLast(item => item.kind !== ts.SyntaxKind.CommaToken);
      if (!last || items.some(item => item.kind === ts.SyntaxKind.OmittedExpression)) continue;
      const open = line(close.getStart(source)) > line(last.end);
      if (open && !trailing && !isRest(last, node)) after.set(ending(last)!, ",");
      if (!open && trailing) replaced.set(at(trailing)!, "");
    }
    if (ts.isArrowFunction(node) && bareParameter(node)) {
      for (const token of node.getChildren(source)) {
        if (token.kind === ts.SyntaxKind.OpenParenToken || token.kind === ts.SyntaxKind.CloseParenToken) replaced.set(at(token)!, "");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  // A dropped token stays as an empty piece, so the layout still sees the tree it was part of.
  const result: Piece[] = [];
  pieces.forEach((piece, n) => {
    result.push({ ...piece, text: replaced.get(n) ?? piece.text });
    const added = after.get(n);
    if (added) result.push({ kind: "token", text: added, start: piece.end, end: piece.end, node: piece.node, breaks: 0, spaced: false });
  });
  return result;
}

const STATEMENTS = new Set([
  ts.SyntaxKind.ExpressionStatement,
  ts.SyntaxKind.VariableStatement,
  ts.SyntaxKind.ReturnStatement,
  ts.SyntaxKind.ThrowStatement,
  ts.SyntaxKind.BreakStatement,
  ts.SyntaxKind.ContinueStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.DebuggerStatement,
  ts.SyntaxKind.ImportDeclaration,
  ts.SyntaxKind.ImportEqualsDeclaration,
  ts.SyntaxKind.ExportDeclaration,
  ts.SyntaxKind.ExportAssignment,
  ts.SyntaxKind.TypeAliasDeclaration,
  ts.SyntaxKind.PropertyDeclaration,
]);

/** The nodes whose bracketed lists separate their items with commas. */
const COMMA_LISTS = new Set([
  ts.SyntaxKind.ObjectLiteralExpression,
  ts.SyntaxKind.ArrayLiteralExpression,
  ts.SyntaxKind.CallExpression,
  ts.SyntaxKind.NewExpression,
  ts.SyntaxKind.FunctionDeclaration,
  ts.SyntaxKind.FunctionExpression,
  ts.SyntaxKind.ArrowFunction,
  ts.SyntaxKind.MethodDeclaration,
  ts.SyntaxKind.MethodSignature,
  ts.SyntaxKind.Constructor,
  ts.SyntaxKind.FunctionType,
  ts.SyntaxKind.ConstructorType,
  ts.SyntaxKind.CallSignature,
  ts.SyntaxKind.NamedImports,
  ts.SyntaxKind.NamedExports,
  ts.SyntaxKind.ObjectBindingPattern,
  ts.SyntaxKind.ArrayBindingPattern,
  ts.SyntaxKind.EnumDeclaration,
  ts.SyntaxKind.TupleType,
  ts.SyntaxKind.ImportAttributes,
]);

const CLOSES: Partial<Record<ts.SyntaxKind, ts.SyntaxKind>> = {
  [ts.SyntaxKind.OpenParenToken]: ts.SyntaxKind.CloseParenToken,
  [ts.SyntaxKind.OpenBracketToken]: ts.SyntaxKind.CloseBracketToken,
  [ts.SyntaxKind.OpenBraceToken]: ts.SyntaxKind.CloseBraceToken,
};

/** Each comma-separated list `node` brackets: the list and its closing bracket. */
function commaLists(node: ts.Node, source: ts.SourceFile): { list: ts.Node; close: ts.Node }[] {
  if (!COMMA_LISTS.has(node.kind)) return [];
  const children = node.getChildren(source);
  return children.flatMap((open, n) => {
    const [list, close] = [children[n + 1], children[n + 2]];
    return list?.kind === ts.SyntaxKind.SyntaxList && close && close.kind === CLOSES[open.kind] ? [{ list, close }] : [];
  });
}

/** A rest element must be last, and a comma after it is a syntax error: in parameters, bindings, and literals assigned to, as in `[a, ...rest] = list`. */
function isRest(node: ts.Node, list: ts.Node): boolean {
  if (ts.isParameter(node) || ts.isBindingElement(node)) return !!node.dotDotDotToken;
  return (ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) && isAssignedTo(list);
}

/** Whether an array or object literal is the target of an assignment, directly or nested in one that is. */
function isAssignedTo(literal: ts.Node): boolean {
  let node = literal;
  while (
    ts.isArrayLiteralExpression(node.parent) ||
    ts.isObjectLiteralExpression(node.parent) ||
    ts.isParenthesizedExpression(node.parent) ||
    ts.isSpreadElement(node.parent) ||
    ts.isSpreadAssignment(node.parent) ||
    (ts.isPropertyAssignment(node.parent) && node.parent.initializer === node)
  ) {
    node = node.parent;
  }
  const { parent } = node;
  if (ts.isBinaryExpression(parent)) return parent.left === node && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
  return (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) && parent.initializer === node;
}

function bareParameter(arrow: ts.ArrowFunction): boolean {
  const [parameter, ...rest] = arrow.parameters;
  return (
    !!parameter &&
    !rest.length &&
    !arrow.typeParameters &&
    !arrow.type &&
    ts.isIdentifier(parameter.name) &&
    !parameter.type &&
    !parameter.initializer &&
    !parameter.dotDotDotToken &&
    !parameter.questionToken &&
    !parameter.modifiers?.length &&
    hugged(arrow, parameter)
  );
}

/** Whether `(x)` holds nothing but the name, and perhaps a trailing comma, on one line: a line break or a comment inside the parentheses has to stay where it is. */
function hugged(arrow: ts.ArrowFunction, parameter: ts.ParameterDeclaration): boolean {
  const source = arrow.getSourceFile();
  const tokens = arrow.getChildren(source);
  const open = tokens.find(token => token.kind === ts.SyntaxKind.OpenParenToken);
  const close = tokens.find(token => token.kind === ts.SyntaxKind.CloseParenToken);
  const inside = open && close ? source.text.slice(open.end, close.getStart(source)) : "";
  return !inside.includes("\n") && inside.trim().replace(/\s*,$/, "") === parameter.getText(source);
}

/** The literal in double quotes, or in single ones when it holds more double quotes; JSX attributes take no escapes, so they only switch when they can. */
function quoted(literal: ts.StringLiteral, source: ts.SourceFile): string {
  const raw = literal.getText(source);
  const [doubles, singles] = [literal.text.split('"').length - 1, literal.text.split("'").length - 1];
  const quote = doubles > singles ? "'" : '"';
  if (ts.isJsxAttribute(literal.parent)) return literal.text.includes(quote) ? raw : quote + literal.text + quote;
  let body = "";
  for (let n = 1; n < raw.length - 1; n++) {
    const char = raw[n]!;
    if (char === "\\") {
      const next = raw[++n]!;
      body += next === "'" || next === '"' ? (next === quote ? "\\" : "") + next : char + next;
    } else body += char === quote ? "\\" + char : char;
  }
  return quote + body + quote;
}
