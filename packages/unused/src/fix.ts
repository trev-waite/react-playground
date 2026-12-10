import ts from "typescript";

/**
 * Stops exporting `names` from a module, editing its syntax: drops the
 * `export` keyword from a declaration and the name from an `export { }` list,
 * and the whole list once it is empty. A default export, and a declaration that
 * binds a name still in use beside an unused one, are left as they are, since
 * no edit of the keyword alone removes just the unused part. Returns the text
 * unchanged when nothing can be removed.
 */
export function unexport(file: string, text: string, names: ReadonlySet<string>): string {
  const kind = file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const cuts: { start: number; end: number }[] = [];
  const withSpace = (start: number, end: number) => ({ start, end: end + (text.slice(end).match(/^[ \t]*/)?.[0].length ?? 0) });
  const whole = (node: ts.Node) => ({ start: node.getStart(source), end: node.end + (text.slice(node.end).match(/^[ \t]*\r?\n/)?.[0].length ?? 0) });

  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      const elements = statement.exportClause.elements;
      const kept = elements.filter(element => !names.has(element.name.text));
      if (kept.length === elements.length) continue;
      if (!kept.length) {
        cuts.push(whole(statement));
        continue;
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

  const fixed = cuts.toSorted((a, b) => b.start - a.start).reduce((out, { start, end }) => out.slice(0, start) + out.slice(end), text);
  const broken = (ts.createSourceFile(file, fixed, ts.ScriptTarget.Latest, false, kind) as unknown as { parseDiagnostics: ts.Diagnostic[] }).parseDiagnostics;
  if (broken.length) throw new Error(`${file}: stopping exports would break its syntax: ${ts.flattenDiagnosticMessageText(broken[0]!.messageText, "\n")}`);
  return fixed;
}

function bound(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap(element => (ts.isBindingElement(element) ? bound(element.name) : []));
}
