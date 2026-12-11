import ts from "typescript";

/**
 * Stops exporting `names` from a module, editing its syntax: drops the
 * `export` keyword from a declaration, the name from an `export { }` list and
 * the whole list once it is empty, and an `export * as ns`. What the module did
 * at runtime stays: an `import "x"` (with its attributes) keeps "x" running once
 * a re-export that loaded it no longer exports a value, and `export {}` keeps
 * the file a module once nothing else does. A default export, and a declaration that binds a name still in use
 * beside an unused one, are left as they are, since no edit of the keyword
 * alone removes just the unused part. Returns the text unchanged when nothing
 * can be removed. `typesMarked` says the file is compiled with
 * `verbatimModuleSyntax` or `isolatedModules`, where every re-export of a type
 * says `type`; without them, a re-export that doesn't could be of types alone,
 * which never ran its module, so one that would need a load is refused.
 */
export function unexport(file: string, text: string, names: ReadonlySet<string>, typesMarked: boolean): string {
  const kind = file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const cuts: { start: number; end: number; text?: string }[] = [];
  // Statements the edits add (a kept load, `export {}`) less those they drop, so a join of two statements shows in the count.
  let change = 0;
  const withSpace = (start: number, end: number) => ({ start, end: end + (text.slice(end).match(/^[ \t]*/)?.[0].length ?? 0) });
  const whole = (node: ts.Node) => (change--, { start: node.getStart(source), end: node.end + (text.slice(node.end).match(/^[ \t]*\r?\n/)?.[0].length ?? 0) });

  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamespaceExport(statement.exportClause)) {
      if (!names.has(statement.exportClause.name.text)) continue;
      const load = statement.isTypeOnly ? undefined : loading(statement, source);
      cuts.push(load ? { start: statement.getStart(source), end: statement.end, text: load } : whole(statement));
      continue;
    }
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      const elements = statement.exportClause.elements;
      const kept = elements.filter(element => !names.has(element.name.text));
      if (kept.length === elements.length) continue;
      // Compilers drop a re-export of types alone, `export { type T } from` as much as `export type { T } from`, so only one with a value loads its module.
      const load = !statement.isTypeOnly && elements.some(element => !element.isTypeOnly) ? loading(statement, source) : undefined;
      if (load && !typesMarked && (!kept.length || kept.every(element => element.isTypeOnly))) {
        throw new Error(`${file}: the re-export from ${statement.moduleSpecifier!.getText(source)} could be of types alone, which compilers drop, so stopping it may or may not need its module loaded; mark its types with \`type\`, or compile with isolatedModules.`);
      }
      if (!kept.length) {
        cuts.push(load ? { start: statement.getStart(source), end: statement.end, text: load } : whole(statement));
        continue;
      }
      if (load && elements.some(element => !element.isTypeOnly) && kept.every(element => element.isTypeOnly)) {
        cuts.push({ start: statement.getStart(source), end: statement.getStart(source), text: `${load}\n` });
        change++;
      }
      const lastKept = elements.indexOf(kept.at(-1)!);
      elements.forEach((element, n) => {
        if (n < lastKept && names.has(element.name.text)) cuts.push({ start: element.getStart(source), end: elements[n + 1]!.getStart(source) });
      });
      if (lastKept < elements.length - 1) cuts.push({ start: elements[lastKept]!.end, end: elements.at(-1)!.end });
      continue;
    }
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
    const keyword = modifiers?.find(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword);
    if (!keyword || modifiers!.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword)) continue;
    const declared = ts.isVariableStatement(statement) ? statement.declarationList.declarations.flatMap(declaration => bound(declaration.name)) : [(statement as ts.DeclarationStatement).name?.getText(source) ?? ""];
    if (declared.length && declared.every(name => names.has(name))) cuts.push(withSpace(keyword.getStart(source), keyword.end));
  }

  let fixed = cuts.toSorted((a, b) => b.start - a.start).reduce((out, { start, end, text = "" }) => out.slice(0, start) + text + out.slice(end), text);
  if (ts.isExternalModule(source) && !ts.isExternalModule(ts.createSourceFile(file, fixed, ts.ScriptTarget.Latest, false, kind))) {
    fixed = `${fixed.replace(/\n*$/, "\n")}export {};\n`;
    change++;
  }
  const result = ts.createSourceFile(file, fixed, ts.ScriptTarget.Latest, false, kind);
  const broken = (result as unknown as { parseDiagnostics: ts.Diagnostic[] }).parseDiagnostics;
  if (broken.length) throw new Error(`${file}: stopping exports would break its syntax: ${ts.flattenDiagnosticMessageText(broken[0]!.messageText, "\n")}`);
  // Without semicolons, removing a statement can join its neighbours into one, which still parses.
  if (result.statements.length !== source.statements.length + change) throw new Error(`${file}: stopping exports would join two statements into one; end its statements with semicolons first.`);
  return fixed;
}

/** The `import "x"` that runs what a re-export from "x" ran, attributes and all; none for an `export { }` of local names. */
function loading(statement: ts.ExportDeclaration, source: ts.SourceFile): string | undefined {
  const { moduleSpecifier, attributes } = statement;
  return moduleSpecifier && `import ${source.text.slice(moduleSpecifier.getStart(source), (attributes ?? moduleSpecifier).end)};`;
}

function bound(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap(element => (ts.isBindingElement(element) ? bound(element.name) : []));
}
