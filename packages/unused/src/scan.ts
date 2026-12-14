import ts from "typescript";

/** The names a reference takes from a module: some by name, or all of them (a namespace, a dynamic import, `export *`). */
export type Names = string[] | "all";

/**
 * A reference to another module by specifier: an import, `import()`,
 * `require()`, `import("x").T`, or a re-export (which loads the module but takes
 * no name until something asks the re-exporter for it). `types` marks a
 * `/// <reference types>`, which names a package's types rather than its code.
 */
type Use = { specifier: string; names: Names; line: number; types?: true };

/** `export * from "x"`, `export * as as from "x"`, or `export { from as as } from "x"`, whose names can be any string, `"*"` too. */
export type Reexport = { specifier: string } & ({ kind: "star" } | { kind: "namespace"; as: string } | { kind: "names"; from: string; as: string });

/** A Vite `import.meta.glob`: the files its patterns match, relative to the file, and the names it takes from each. */
type GlobUse = { patterns: string[]; names: Names; line: number };

/** A name this module exports, where it is declared. `export default` is the name "default". */
type Export = { name: string; line: number };

/** What one module takes from others and offers to them, read from its syntax alone. */
export type Scan = { uses: Use[]; globs: GlobUse[]; exports: Export[]; reexports: Reexport[]; jsxLine: number | undefined; jsxImportSource: string | undefined };

const KIND: Record<string, ts.ScriptKind> = { ts: ts.ScriptKind.TS, tsx: ts.ScriptKind.TSX, js: ts.ScriptKind.JS, jsx: ts.ScriptKind.JSX };

export function scan(file: string, text: string): Scan {
  const extension = file.match(/\.[cm]?([jt]sx?)$/)?.[1] ?? "ts";
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, KIND[extension]);
  const lineOf = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  // The parser reads the pragma from the file's comments, as the compiler does; its pragma map is not public API.
  const pragma = (source as unknown as { pragmas: Map<string, { arguments: { factory?: string } }> }).pragmas.get("jsximportsource");
  const result: Scan = { uses: [], globs: [], exports: [], reexports: [], jsxLine: undefined, jsxImportSource: pragma?.arguments.factory };
  const lineAt = (position: number) => source.getLineAndCharacterOfPosition(position).line + 1;
  for (const reference of source.typeReferenceDirectives) result.uses.push({ specifier: reference.fileName, names: [], line: lineAt(reference.pos), types: true });
  // `/// <reference path>` puts a file's declarations in scope; a relative path is how it is written either way.
  for (const reference of source.referencedFiles) result.uses.push({ specifier: reference.fileName.startsWith(".") ? reference.fileName : `./${reference.fileName}`, names: "all", line: lineAt(reference.pos) });
  const take = (specifier: ts.Expression | undefined, names: Names, at: ts.Node) => {
    if (specifier && ts.isStringLiteralLike(specifier)) result.uses.push({ specifier: specifier.text, names, line: lineOf(at) });
  };
  const offer = (name: ts.Node | undefined, at: ts.Node) => {
    for (const declared of name ? boundNames(name) : ["default"]) result.exports.push({ name: declared, line: lineOf(at) });
  };

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) take(statement.moduleSpecifier, imported(statement.importClause), statement);
    else if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      const from = statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : undefined;
      take(statement.moduleSpecifier, [], statement);
      if (!clause) {
        if (from) result.reexports.push({ specifier: from, kind: "star" });
      } else if (ts.isNamespaceExport(clause)) {
        if (from) result.reexports.push({ specifier: from, kind: "namespace", as: clause.name.text });
        offer(clause.name, statement);
      } else {
        for (const element of clause.elements) {
          if (from) result.reexports.push({ specifier: from, kind: "names", from: (element.propertyName ?? element.name).text, as: element.name.text });
          offer(element.name, element);
        }
      }
    } else if (ts.isExportAssignment(statement)) offer(undefined, statement);
    else if (ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) {
      const isDefault = ts.getModifiers(statement)!.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword);
      if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) offer(declaration.name, declaration);
      else if (!ts.isModuleDeclaration(statement) || !ts.isStringLiteral(statement.name)) {
        offer(isDefault ? undefined : (statement as ts.DeclarationStatement).name, statement);
      }
    }
  }

  const javascript = extension.startsWith("j");
  const visit = (node: ts.Node): void => {
    if (result.jsxLine === undefined && (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node))) result.jsxLine = lineOf(node);
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) take(node.moduleReference.expression, "all", node);
    else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require")) take(node.arguments[0], "all", node);
      else if (isImportMeta(node.expression, "glob")) {
        const patterns = strings(node.arguments[0]);
        if (patterns.length) result.globs.push({ patterns, names: globNames(node.arguments[1]), line: lineOf(node) });
      }
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      take(node.argument.literal as ts.Expression, node.qualifier ? [ts.isIdentifier(node.qualifier) ? node.qualifier.text : leftmost(node.qualifier)] : "all", node);
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "URL" && node.arguments?.[1] && isImportMeta(node.arguments[1], "url")) {
      // A worker to start or an asset to read as it is: what uses it, and how, is outside the code.
      take(node.arguments[0], "all", node);
    }
    ts.forEachChild(node, visit);
    // In a JavaScript file, JSDoc is where its types are written, `import("./x").T` among them.
    if (javascript) for (const doc of (node as { jsDoc?: ts.JSDoc[] }).jsDoc ?? []) visit(doc);
  };
  visit(source);
  return result;
}

function imported(clause: ts.ImportClause | undefined): Names {
  if (!clause) return [];
  const names = clause.name ? ["default"] : [];
  const bindings = clause.namedBindings;
  if (bindings && ts.isNamespaceImport(bindings)) return "all";
  return [...names, ...(bindings?.elements.map(element => (element.propertyName ?? element.name).text) ?? [])];
}

/** Every name a declaration binds: one for a function or class, several for a destructured `const`. */
function boundNames(name: ts.Node): string[] {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return [name.text];
  if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    return name.elements.flatMap(element => (ts.isBindingElement(element) ? boundNames(element.name) : []));
  }
  return [];
}

function leftmost(name: ts.QualifiedName): string {
  return ts.isIdentifier(name.left) ? name.left.text : leftmost(name.left);
}

function isImportMeta(node: ts.Node, property: string): boolean {
  return ts.isPropertyAccessExpression(node) && node.name.text === property && ts.isMetaProperty(node.expression) && node.expression.keywordToken === ts.SyntaxKind.ImportKeyword;
}

function strings(node: ts.Expression | undefined): string[] {
  if (!node) return [];
  if (ts.isStringLiteralLike(node)) return [node.text];
  return ts.isArrayLiteralExpression(node) ? node.elements.flatMap(element => strings(element)) : [];
}

/** `{ import: "meta" }` takes one name from each file; without it, each file is loaded whole. */
function globNames(options: ts.Expression | undefined): Names {
  if (!options || !ts.isObjectLiteralExpression(options)) return "all";
  for (const property of options.properties) {
    if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && property.name.text === "import" && ts.isStringLiteralLike(property.initializer)) {
      return property.initializer.text === "*" ? "all" : [property.initializer.text];
    }
  }
  return "all";
}
