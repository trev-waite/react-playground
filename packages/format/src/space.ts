import ts from "typescript";
import type { Piece } from "./pieces.ts";

const K = ts.SyntaxKind;

/**
 * Whether one space separates two pieces on the same line. Comments keep
 * whether the author spaced them; whitespace in JSX children is text, so it
 * stays as written. For tokens, the first rule that applies decides:
 * punctuation hugs what it follows, brackets hug what they hold (braces get a
 * space inside, except in JSX), operators and keywords stand apart, and a call
 * hugs its callee. Whatever the rules say, two tokens that would read as one,
 * such as `+ +x` or `1 .toString()`, keep a space.
 */
export function spaced(before: Piece, after: Piece, jsxChildBoundaries: ReadonlySet<number>): boolean {
  return byRule(before, after, jsxChildBoundaries) || (before.kind === "token" && after.kind === "token" && !isJsxTag(before.node) && !isJsxTag(after.node) && fuses(before.text, after.text));
}

const scanner = ts.createScanner(ts.ScriptTarget.Latest, false);
const firstToken = (text: string) => {
  scanner.setText(text);
  scanner.scan();
  return scanner.getTokenText();
};
/** Whether `left` written against `right` would be read as a different first token; only for a token that reads as itself alone, unlike a regex or a template's middle. */
const fuses = (left: string, right: string) => !!left && !!right && firstToken(left) === left && firstToken(left + right) !== left;

function byRule(before: Piece, after: Piece, jsxChildBoundaries: ReadonlySet<number>): boolean {
  if (after.kind === "comment") return after.spaced || after.text.startsWith("//");
  if (before.kind === "comment") return after.spaced;
  if (before.kind === "jsx" || after.kind === "jsx") return false;
  if (jsxChildBoundaries.has(before.end)) return false;
  const [left, right] = [before.node, after.node];
  const [l, r] = [kindOf(before), kindOf(after)];
  if (l === K.TemplateHead || l === K.TemplateMiddle || r === K.TemplateMiddle || r === K.TemplateTail) return false;
  if (l === K.SemicolonToken && ts.isForStatement(left.parent)) return !!(left.parent.initializer || left.parent.condition || left.parent.incrementor);
  if (r === K.CommaToken || r === K.SemicolonToken) return l === K.CommaToken;
  if (l === K.CommaToken || l === K.SemicolonToken) return r !== K.CloseParenToken && r !== K.CloseBracketToken && angle(right) !== "close";
  if (isDot(l) || isDot(r)) return false;
  if (l === K.OpenParenToken || l === K.OpenBracketToken) return false;
  if (r === K.CloseParenToken || r === K.CloseBracketToken) return false;
  if (l === K.OpenBraceToken) return r !== K.CloseBraceToken && !inJsx(left);
  if (r === K.CloseBraceToken) return !inJsx(right);
  if (isTagged(right)) return false;
  if (angle(left) === "open" || angle(right) === "close") return false;
  if (r === K.SlashToken && ts.isJsxSelfClosingElement(right.parent)) return true;
  if (l === K.SlashToken && ts.isJsxClosingElement(left.parent)) return false;
  if (angle(right) === "open" && !isJsxTag(right)) return isSpaced(left) || (startsOwn(right) && !isPrefix(left));
  if (angle(left) === "close" && ts.isTypeAssertionExpression(left.parent)) return false;
  if (isJsxEquals(left) || isJsxEquals(right)) return false;
  if (isPrefix(left)) return false;
  if (isPostfix(right)) return false;
  if (r === K.ColonToken && !isSpaced(right)) return false;
  if (isSpaced(left) || isSpaced(right)) return true;
  if (l === K.ColonToken) return true;
  if (l === K.QuestionToken) return r !== K.OpenParenToken;
  if (l === K.CloseParenToken && isHeader(left)) return true;
  if (r === K.OpenParenToken || r === K.OpenBracketToken) return false;
  if (r === K.OpenBraceToken) return true;
  if (isWord(l) && isWord(r)) return true;
  return (isClose(left) || l === K.AsteriskToken) && isWord(r);
}

/** Punctuation the formatter added has no token of its own, so its text says what it is. */
const kindOf = (piece: Piece) => (piece.text === "," ? K.CommaToken : piece.text === ";" ? K.SemicolonToken : piece.node.kind);
const isDot = (kind: ts.SyntaxKind) => kind === K.DotToken || kind === K.QuestionDotToken;
const isClose = (token: ts.Node) => token.kind === K.CloseParenToken || token.kind === K.CloseBracketToken || token.kind === K.CloseBraceToken || angle(token) === "close";
const inJsx = (brace: ts.Node) => ts.isJsxExpression(brace.parent) || ts.isJsxSpreadAttribute(brace.parent);
/** The `)` that closes a statement's head, as in `if (…) [a, b] = c`. */
const isHeader = (paren: ts.Node) => ts.isIfStatement(paren.parent) || ts.isWhileStatement(paren.parent) || ts.isForStatement(paren.parent) || ts.isForInStatement(paren.parent) || ts.isForOfStatement(paren.parent);
const isJsxTag = (token: ts.Node) => ts.isJsxOpeningElement(token.parent) || ts.isJsxSelfClosingElement(token.parent) || ts.isJsxOpeningFragment(token.parent);
const isJsxEquals = (token: ts.Node) => token.kind === K.EqualsToken && ts.isJsxAttribute(token.parent);
const isTagged = (token: ts.Node) =>
  (token.kind === K.NoSubstitutionTemplateLiteral || token.kind === K.TemplateHead) &&
  (ts.isTaggedTemplateExpression(token.parent) || ts.isTaggedTemplateExpression(token.parent.parent));

/** A `<` that begins an expression or type of its own, as in `<T,>(x: T) => x` or `<number>x`, rather than one after a name, as in `f<T>()`. */
const startsOwn = (token: ts.Node) =>
  ts.isArrowFunction(token.parent) || ts.isTypeAssertionExpression(token.parent) || ts.isFunctionTypeNode(token.parent) || ts.isConstructorTypeNode(token.parent) || ts.isCallSignatureDeclaration(token.parent) || ts.isConstructSignatureDeclaration(token.parent);

/** `<` and `>` around type parameters, type arguments and JSX tags, as opposed to comparisons. */
function angle(token: ts.Node): "open" | "close" | undefined {
  if (ts.isBinaryExpression(token.parent)) return undefined;
  if (token.kind === K.LessThanToken) return "open";
  return token.kind === K.GreaterThanToken ? "close" : undefined;
}

const WORDS = new Set([
  K.Identifier,
  K.PrivateIdentifier,
  K.StringLiteral,
  K.NumericLiteral,
  K.BigIntLiteral,
  K.RegularExpressionLiteral,
  K.NoSubstitutionTemplateLiteral,
  K.TemplateHead,
  K.TemplateTail,
]);
const isKeyword = (kind: ts.SyntaxKind) => kind >= K.FirstKeyword && kind <= K.LastKeyword;
const isWord = (kind: ts.SyntaxKind) => WORDS.has(kind) || isKeyword(kind);

/** Keywords that stand for a value or a type, and so sit like a name: `this.x`, `super(…)`, `string[]`. */
const VALUES = new Set([
  K.ThisKeyword,
  K.SuperKeyword,
  K.NullKeyword,
  K.TrueKeyword,
  K.FalseKeyword,
  K.ConstructorKeyword,
  K.StringKeyword,
  K.NumberKeyword,
  K.BooleanKeyword,
  K.AnyKeyword,
  K.UnknownKeyword,
  K.NeverKeyword,
  K.ObjectKeyword,
  K.SymbolKeyword,
  K.BigIntKeyword,
  K.UndefinedKeyword,
]);

/** Operators and keywords that stand apart from both neighbours. */
function isSpaced(token: ts.Node): boolean {
  const { kind, parent } = token;
  if (ts.isBinaryExpression(parent) && parent.operatorToken === token) return kind !== K.CommaToken;
  if (isKeyword(kind)) {
    if (VALUES.has(kind)) return false;
    if (kind === K.VoidKeyword) return ts.isVoidExpression(parent);
    return !(kind === K.ImportKeyword && (ts.isCallExpression(parent) || ts.isImportTypeNode(parent)));
  }
  switch (kind) {
    case K.EqualsToken:
      return !ts.isJsxAttribute(parent);
    case K.EqualsGreaterThanToken:
      return true;
    case K.QuestionToken:
    case K.ColonToken:
      return ts.isConditionalExpression(parent) || ts.isConditionalTypeNode(parent);
    case K.BarToken:
    case K.AmpersandToken:
      return ts.isUnionTypeNode(parent) || ts.isIntersectionTypeNode(parent);
    case K.AsteriskToken:
      return ts.isNamespaceImport(parent) || ts.isNamespaceExport(parent) || ts.isExportDeclaration(parent);
    default:
      return false;
  }
}

/** Tokens that hug what follows them: unary operators, spread, decorators, and a mapped type's `+` or `-`. */
function isPrefix(token: ts.Node): boolean {
  const { kind, parent } = token;
  if (ts.isPrefixUnaryExpression(parent)) return parent.operator === kind;
  return kind === K.DotDotDotToken || kind === K.AtToken || ((kind === K.PlusToken || kind === K.MinusToken) && ts.isMappedTypeNode(parent));
}

/** Tokens that hug what they follow: `x++`, `x!`, an optional `x?`, and a generator's `*`. */
function isPostfix(token: ts.Node): boolean {
  const { kind, parent } = token;
  if (ts.isPostfixUnaryExpression(parent)) return parent.operator === kind;
  if (kind === K.ExclamationToken) return !ts.isPrefixUnaryExpression(parent);
  if (kind === K.QuestionToken) return !isSpaced(token);
  return kind === K.AsteriskToken && (ts.isFunctionDeclaration(parent) || ts.isFunctionExpression(parent) || ts.isYieldExpression(parent));
}
