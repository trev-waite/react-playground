import ts from "typescript";

/**
 * What a file means, as a flat list: every node's kind, with the value of each
 * name, literal and run of JSX text, and the operator or keyword a node holds
 * as a field rather than a child. Layout must never change it.
 */
export function meaning(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    found.push(ts.SyntaxKind[node.kind] + (valueOf(node) ?? ""));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function valueOf(node: ts.Node): string | undefined {
  const held =
    ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node) || ts.isTypeOperatorNode(node)
      ? node.operator
      : ts.isMetaProperty(node)
        ? node.keywordToken
        : ts.isHeritageClause(node) || ts.isImportAttributes(node)
          ? node.token
          : undefined;
  if (held !== undefined) return ` ${ts.SyntaxKind[held]}`;
  if (ts.isVariableDeclarationList(node)) return ` ${node.flags & ts.NodeFlags.BlockScoped}`;
  if (ts.isJsxText(node)) return ` ${JSON.stringify(jsxText(node.text))}`;
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node) || ts.isLiteralExpression(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) return ` ${JSON.stringify(node.text)}`;
  return undefined;
}

/** JSX text as React receives it: each line trimmed of spaces and tabs where it meets another line, blank lines dropped, the rest joined by a space. */
function jsxText(text: string): string {
  const lines = text.split("\n");
  return lines
    .map((line, n) => {
      const start = n === 0 ? line : line.replace(/^[ \t]+/, "");
      return n === lines.length - 1 ? start : start.replace(/[ \t]+$/, "");
    })
    .filter(line => line !== "")
    .join(" ");
}
