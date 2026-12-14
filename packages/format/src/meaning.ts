import ts from "typescript";

/**
 * What a file means, as a flat list: every node's kind and the slot it fills in
 * its parent (a `for`'s condition is not its increment), with the value of each
 * name, literal, template's raw text, directive and run of JSX text, and each
 * operator, keyword or flag a node holds as a field rather than a child. Layout
 * must never change it.
 */
export function meaning(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node, slot: string): void => {
    found.push(`${slot}:${ts.SyntaxKind[node.kind]}${valueOf(node, source)}`);
    const fields = node as unknown as Record<string, unknown>;
    ts.forEachChild(node, child => visit(child, Object.keys(fields).find(key => fields[key] === child || (Array.isArray(fields[key]) && fields[key].includes(child))) ?? "?"));
  };
  visit(source, "");
  return found;
}

const HELD_KINDS = ["operator", "token", "keywordToken", "phaseModifier"] as const;
const HELD_FLAGS = ["isTypeOnly", "isExportEquals", "isTypeOf"] as const;

function valueOf(node: ts.Node, source: ts.SourceFile): string {
  const fields = node as unknown as Record<string, unknown>;
  let value = "";
  for (const name of HELD_KINDS) if (typeof fields[name] === "number") value += ` ${name}=${ts.SyntaxKind[fields[name]]}`;
  for (const name of HELD_FLAGS) if (fields[name] === true) value += ` ${name}`;
  if (ts.isVariableDeclarationList(node)) value += ` ${node.flags & ts.NodeFlags.BlockScoped}`;
  // JSX text is a literal token too, but only what React receives of it counts.
  if (ts.isJsxText(node)) value += ` ${JSON.stringify(jsxText(node.text))}`;
  else if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node) || ts.isLiteralExpression(node) || ts.isTemplateLiteralToken(node)) value += ` ${JSON.stringify(node.text)}`;
  // A tag reads a template's raw text, and only a directive's exact spelling makes it one.
  if (typeof fields.rawText === "string") value += ` raw=${JSON.stringify(fields.rawText)}`;
  if (ts.isStringLiteral(node) && isDirective(node)) value += ` directive=${JSON.stringify(node.getText(source).slice(1, -1))}`;
  return value;
}

/** Whether `literal` is a directive such as "use strict": a string statement among the first statements of a file or function body. */
function isDirective(literal: ts.StringLiteral): boolean {
  const statement = literal.parent;
  if (!ts.isExpressionStatement(statement) || !(ts.isSourceFile(statement.parent) || ts.isBlock(statement.parent) || ts.isModuleBlock(statement.parent))) return false;
  const statements = statement.parent.statements;
  return statements.slice(0, statements.indexOf(statement) + 1).every(each => ts.isExpressionStatement(each) && ts.isStringLiteral(each.expression));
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
