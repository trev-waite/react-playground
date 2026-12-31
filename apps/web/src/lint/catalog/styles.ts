import ts from "typescript";
import { parse } from "../syntax";
import { declarations, readSource, ruleFor, splitTopLevel } from "../source";

export async function componentStyles(slug: string) {
  const base = `live/${slug}/${slug.split("/").at(-1)}`;
  const css = await readSource(`${base}.module.css`);
  async function inlineProperties() {
    const file = `${base}.tsx`;
    const properties = new Set<string>();
    function visit(node: ts.Node) {
      if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name) && node.name.text.startsWith("--")) properties.add(node.name.text);
      ts.forEachChild(node, visit);
    }
    visit(parse(file, await readSource(file)));
    return properties;
  }
  function timingOf(selector: string, property: string): string {
    const parts = declarations(ruleFor(css, selector).body, "transition").flatMap(splitTopLevel);
    const part = parts.find(entry => entry.split(/\s+/)[0] === property);
    if (!part) throw new Error(`${slug}: "${selector}" does not transition ${property}`);
    return part.slice(property.length).trim();
  }
  return { css, timingOf, inlineProperties };
}
