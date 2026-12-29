// Addresses the application links to, against the pages it has and the parameters they read.
import { dirname, join, normalize } from "node:path";
import ts from "typescript";

export type Sources = Map<string, string>;
type Route = { segments: string[]; file: string };
const ANY = "\u0000";

const routesOf = (sources: Sources): Route[] => [...sources.keys()].filter(path => /^src\/app\/(.*\/)?(page|route)\.tsx?$/.test(path)).map(file => ({
  file, segments: dirname(file).split("/").slice(2).filter(segment => !/^\(.*\)$|^@/.test(segment)),
}));
const fits = (route: string[], address: string[]): boolean => {
  if (!route.length) return !address.length;
  if (/^\[\[?\.\.\./.test(route[0])) return address.length > 0 || route[0].startsWith("[[");
  return address.length > 0 && (/^\[/.test(route[0]) || route[0] === address[0] || address[0].includes(ANY)) && fits(route.slice(1), address.slice(1));
};
/** The page with everything of the project it is made of: a parameter may be read by a component or a helper. */
function reach(sources: Sources, start: string): string {
  const seen = new Set<string>(), queue = [start]; let text = "";
  while (queue.length) {
    const path = queue.pop()!; if (seen.has(path)) continue; seen.add(path);
    const source = sources.get(path); if (source === undefined) continue; text += source;
    for (const [, from] of source.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      const base = from.startsWith("@/") ? `src/${from.slice(2)}` : from.startsWith(".") ? normalize(join(dirname(path), from)).replaceAll("\\", "/") : null;
      if (base) queue.push(...[base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].filter(name => sources.has(name)));
    }
  }
  return text;
}
/** The names a page declares in the type of its searchParams; null when the type leaves them open. */
function declared(sources: Sources, path: string): Set<string> | null {
  const file = ts.createSourceFile(path, sources.get(path)!, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const alias = (name: string) => file.statements.find((node): node is ts.TypeAliasDeclaration | ts.InterfaceDeclaration => (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) && node.name.text === name);
  const members = (type: ts.Node | undefined): Set<string> | null => {
    if (!type) return null;
    if (ts.isTypeLiteralNode(type) || ts.isInterfaceDeclaration(type)) return type.members.every(ts.isPropertySignature) ? new Set(type.members.map(member => (member.name as ts.Identifier).text)) : null;
    if (ts.isTypeAliasDeclaration(type)) return members(type.type);
    if (ts.isIntersectionTypeNode(type)) { const all = type.types.map(members); return all.includes(null) ? null : new Set(all.flatMap(set => [...set!])); }
    if (ts.isTypeReferenceNode(type)) {
      const name = type.typeName.getText();
      if (["Promise", "Partial", "Readonly"].includes(name)) return members(type.typeArguments?.[0]);
      if (name === "Record" && type.typeArguments) {
        const key = type.typeArguments[0], names = ts.isUnionTypeNode(key) ? key.types : [key];
        return names.every(node => ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) ? new Set(names.map(node => ((node as ts.LiteralTypeNode).literal as ts.StringLiteral).text)) : null;
      }
      return members(alias(name));
    }
    return null;
  };
  let found: Set<string> | null = null;
  const visit = (node: ts.Node) => {
    if (ts.isPropertySignature(node) && node.name.getText() === "searchParams") found ??= members(node.type); else ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}
export function brokenLinks(sources: Sources): string[] {
  const routes = routesOf(sources), read = new Map<string, string>(), names = new Map<string, Set<string> | null>(), found: string[] = [];
  const known = new Set(routes.map(route => route.segments[0]).filter(Boolean));
  for (const [path, source] of sources) {
    if (!/["'`]\/[a-z]/.test(source)) continue;
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node) => {
      const text = ts.isStringLiteralLike(node) ? node.text : ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map(span => ANY + span.literal.text).join("") : null;
      if (text && /^\/[a-z]/.test(text) && !ts.isImportDeclaration(node.parent)) check(text, node); else ts.forEachChild(node, visit);
      if (text && ts.isTemplateExpression(node)) node.templateSpans.forEach(span => visit(span.expression));
    };
    const check = (text: string, node: ts.Node) => {
      const [, address, query = ""] = /^([^?#]*)(?:\?([^#]*))?/.exec(text)!, segments = address.split("/").filter(Boolean);
      if (!known.has(segments[0]) || address.endsWith("/") || /\s/.test(address) || /\.\w+$/.test(address)) return; // not an address of ours, or the beginning of one
      const line = `${path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`, shown = text.replaceAll(ANY, "…");
      // «/sales/…» may end in a parameter that carries its own «?»
      const fitting = routes.filter(route => fits(route.segments, segments) || (address.endsWith(ANY) && fits(route.segments, [...segments.slice(0, -1), segments.at(-1)!.replaceAll(ANY, "")].filter(Boolean))));
      if (!fitting.length) { found.push(`${line}: ${shown} — такой страницы нет`); return; }
      const keys = [...query.matchAll(/(?:^|&)([a-zA-Z_]\w*)=/g)].map(match => match[1]);
      for (const key of keys) if (!fitting.some(route => {
        if (!names.has(route.file)) names.set(route.file, declared(sources, route.file));
        if (names.get(route.file)) return names.get(route.file)!.has(key);
        if (!read.has(route.file)) read.set(route.file, reach(sources, route.file));
        return new RegExp(`\\b${key}\\b`).test(read.get(route.file)!);
      })) found.push(`${line}: ${shown} — страница не читает «${key}»`);
    };
    visit(file);
  }
  return found;
}
