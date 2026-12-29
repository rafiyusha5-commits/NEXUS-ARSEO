// Every request of the application to the database is checked against the real schema: the tables, columns, links and
// functions named in src must exist, an embedded table must have exactly one link, and the role the request runs under
// must hold the privilege. PostgREST reports such mistakes only when the page is opened, and a page that ignores the
// error shows an empty list (docs/regression-guards.md, class «запрос к базе»).
//
// The schema is read from the throwaway database of scripts/test-db.sh (scripts/db-contract-catalog.sql), so there is
// nothing to keep up to date by hand. The requests are read from the source with the TypeScript compiler.
//
//   node scripts/check-db-contract.mts <catalog.json> [folder with the application, by default the repository]
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

type Role = "authenticated" | "service_role";
/** `any`: the client came as a parameter, so either role may be meant; one of them must hold the privilege. */
type Asker = Role | "any";
const roles = (asker: Asker): Role[] => asker === "any" ? ["authenticated", "service_role"] : [asker];
type Column = { type: string } & Record<Role, string>;
type Link = { name: string; to: string; columns: string[] };
type Table = { columns: Record<string, Column>; primary: string[]; links: Link[]; values: Record<string, string[]> };
type Overload = { arguments: string[]; required: number } & Record<Role, boolean>;
export type Catalog = { tables: Record<string, Table>; functions: Record<string, Overload[]> };
export type Report = { problems: string[]; unresolved: string[]; requests: number; calls: number };

// ---------------------------------------------------------------- the select list of PostgREST
export type Item = { name: string; alias?: string; hints: string[]; columns?: Item[]; aggregate?: boolean };

function split(text: string): string[] {
  const parts: string[] = [];
  let depth = 0, quoted = false, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (c === "(" || c === "{") depth++;
    else if (c === ")" || c === "}") depth--;
    else if (c === "," && depth === 0) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
}

export function parseSelect(text: string): Item[] {
  return split(text.replace(/\s+/g, "")).map(raw => {
    let item = raw.replace(/^\.\.\./, "");
    let columns: Item[] | undefined, aggregate = false;
    if (/\.(sum|avg|min|max|count)\(\)/.test(item)) { aggregate = true; item = item.replace(/\.(sum|avg|min|max|count)\(\)/, ""); }
    const open = item.indexOf("(");
    if (open >= 0) { columns = parseSelect(item.slice(open + 1, item.lastIndexOf(")"))); item = item.slice(0, open); }
    let alias: string | undefined;
    const named = /^([^:]+):(?!:)(.+)$/.exec(item);
    if (named) { alias = named[1]; item = named[2]; }
    item = item.replace(/::[a-z0-9_[\]]+$/, "").replace(/->.*$/, "");
    const [name, ...hints] = item.split("!");
    return { name, alias, hints: hints.filter(hint => hint !== "inner" && hint !== "left"), columns, aggregate };
  });
}

// ---------------------------------------------------------------- one request against the catalogue
type Problem = (text: string) => void;

function embeds(catalog: Catalog, from: string, item: Item): string[] {
  const origin = catalog.tables[from], found = new Map<string, string>();
  const fits = (link: Link, ...more: string[]) => item.hints.every(hint => hint === link.name || link.columns.includes(hint) || more.includes(hint));
  for (const link of origin.links) {
    if ((link.to === item.name || link.name === item.name || (link.columns.length === 1 && link.columns[0] === item.name)) && fits(link)) found.set(`${link.name}>`, link.to);
  }
  for (const [name, table] of Object.entries(catalog.tables)) {
    for (const link of table.links) {
      if (link.to === from && (name === item.name || link.name === item.name) && fits(link)) found.set(`<${link.name}`, name);
    }
    // many to many: through a table whose primary key holds both links
    const back = table.links.filter(link => link.to === from && link.columns.every(column => table.primary.includes(column)));
    const on = table.links.filter(link => link.to === item.name && link.columns.every(column => table.primary.includes(column)));
    for (const a of back) for (const b of on) if (a !== b && item.hints.every(hint => hint === name)) found.set(`${a.name}=${b.name}`, item.name);
  }
  return [...found].map(([, table]) => table);
}

function checkColumn(catalog: Catalog, table: string, column: string, need: string, asker: Asker, problem: Problem) {
  const known = catalog.tables[table].columns[column];
  if (!known) problem(`в таблице ${table} нет столбца «${column}»`);
  else if (!roles(asker).some(role => [...need].every(right => known[role].includes(right)))) {
    const names: Record<string, string> = { r: "читать", i: "добавлять", u: "менять" }, role = roles(asker)[0];
    problem(`роль ${role} не вправе ${[...need].filter(right => !known[role].includes(right)).map(right => names[right]).join(" и ")} ${table}.${column}`);
  }
}

/** Checks a select list and returns the embedded tables by the name filters use for them. */
export function checkSelect(catalog: Catalog, table: string, items: Item[], role: Asker, problem: Problem): Map<string, string> {
  const inner = new Map<string, string>();
  for (const item of items) {
    if (item.columns) {
      const targets = embeds(catalog, table, item);
      if (targets.length === 0) { problem(`${table}: нет связи с «${item.name}»${item.hints.length ? ` по ${item.hints.join("!")}` : ""}`); continue; }
      if (targets.length > 1) { problem(`${table}: связь с «${item.name}» неоднозначна (${targets.length}), укажите её: ${item.name}!имя_связи(...)`); continue; }
      for (const name of [item.alias, item.name]) if (name) inner.set(name, targets[0]);
      for (const [name, target] of checkSelect(catalog, targets[0], item.columns, role, problem)) inner.set(`${item.alias ?? item.name}.${name}`, target);
    } else if (item.name === "*") {
      for (const [column, known] of Object.entries(catalog.tables[table].columns)) if (!roles(role).some(one => known[one].includes("r"))) problem(`${table}: «*» требует закрытого столбца ${column}`);
    } else if (!(item.name === "count" && !catalog.tables[table].columns.count) && item.name) {
      checkColumn(catalog, table, item.name, "r", role, problem);
    }
  }
  return inner;
}

// ---------------------------------------------------------------- reading the source
const FILTERS = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in", "contains", "containedBy", "overlaps", "not", "order", "filter", "textSearch"]);
const NOT_A_CLIENT = /(^|\.)(Array|Buffer|Uint8Array|Uint16Array|Float32Array|Object|Set|Map|Promise|storage)$/;

function sourceProgram(root: string) {
  const file = join(root, "tsconfig.json");
  const config = ts.parseJsonConfigFileContent(ts.readConfigFile(file, ts.sys.readFile).config, ts.sys, root);
  const names = config.fileNames.filter(name => relative(join(root, "src"), name).startsWith("..") === false && !name.endsWith(".d.ts"));
  return ts.createProgram(names, { ...config.options, noEmit: true, incremental: false });
}

export function checkApplication(root: string, catalog: Catalog, program = sourceProgram(root)): Report {
  const checker = program.getTypeChecker();
  const report: Report = { problems: [], unresolved: [], requests: 0, calls: 0 };
  const files = program.getSourceFiles().filter(file => !file.isDeclarationFile && !file.fileName.includes("/node_modules/"));
  const place = (node: ts.Node) => {
    const file = node.getSourceFile();
    return `${relative(root, file.fileName)}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  };
  const bare = (node: ts.Expression): ts.Expression =>
    ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) || ts.isAwaitExpression(node) ? bare(node.expression) : node;
  const symbolOf = (node: ts.Node) => {
    const symbol = checker.getSymbolAtLocation(node);
    return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  };

  /** Every text an expression can stand for, or null when it is not known before the program runs. */
  function texts(input: ts.Expression, depth = 0): string[] | null {
    const node = bare(input);
    if (depth > 6) return null;
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isConditionalExpression(node)) {
      const [a, b] = [texts(node.whenTrue, depth + 1), texts(node.whenFalse, depth + 1)];
      return a && b ? [...new Set([...a, ...b])] : null;
    }
    const join2 = (left: string[] | null, right: string[] | null) => left && right ? left.flatMap(a => right.map(b => a + b)) : null;
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return join2(texts(node.left, depth + 1), texts(node.right, depth + 1));
    if (ts.isTemplateExpression(node)) {
      let all: string[] | null = [node.head.text];
      for (const span of node.templateSpans) all = join2(join2(all, texts(span.expression, depth + 1)), [span.literal.text]);
      return all;
    }
    if (ts.isIdentifier(node)) {
      const declaration = symbolOf(node)?.valueDeclaration;
      if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer && ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) {
        const known = texts(declaration.initializer, depth + 1);
        if (known) return known;
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "join") {
      const list = bare(node.expression.expression), separator = node.arguments[0] ? texts(node.arguments[0], depth + 1) : [","];
      if (ts.isArrayLiteralExpression(list) && separator?.length === 1) {
        const parts = list.elements.map(element => texts(element, depth + 1));
        if (parts.every(part => part?.length === 1)) return [parts.map(part => part![0]).join(separator[0])];
      }
    }
    const type = checker.getTypeAtLocation(node);
    const members = type.isUnion() ? type.types : [type];
    return members.length && members.every(member => member.isStringLiteral()) ? members.map(member => (member as ts.StringLiteralType).value) : null;
  }

  /** The keys of an object given to insert, update or rpc; `open` when some of them are not known. */
  function keys(input: ts.Expression, depth = 0): { names: Map<string, ts.Expression | null>; open: boolean } {
    const node = bare(input), result = { names: new Map<string, ts.Expression | null>(), open: false };
    if (depth > 4) return { ...result, open: true };
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isSpreadAssignment(property)) {
          const spread = keys(property.expression, depth + 1);
          for (const [name, value] of spread.names) result.names.set(name, value);
          if (spread.open) result.open = true;
        } else if (property.name && (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name))) {
          result.names.set(property.name.text, ts.isPropertyAssignment(property) ? property.initializer : null);
        } else result.open = true;
      }
      return result;
    }
    if (ts.isArrayLiteralExpression(node) && node.elements.length && node.elements.every(element => ts.isObjectLiteralExpression(bare(element)))) return keys(node.elements[0], depth + 1);
    if (ts.isIdentifier(node)) {
      const declaration = symbolOf(node)?.valueDeclaration;
      if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer && ts.isObjectLiteralExpression(bare(declaration.initializer))) {
        const known = keys(declaration.initializer, depth + 1);
        // the object may gain keys later: args.p_x = ...
        return { names: known.names, open: true };
      }
    }
    return { ...result, open: true };
  }

  /** The client of a request: made from the service key, from the employee's session, or handed over as a parameter. */
  function askerOf(client: ts.Expression): Asker {
    const node = bare(client);
    const declaration = symbolOf(ts.isPropertyAccessExpression(node) ? node.name : node)?.valueDeclaration;
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer) {
      const origin = declaration.initializer.getText();
      if (/createAdminClient\(/.test(origin)) return "service_role";
      if (ts.isIdentifier(declaration.name)) {
        const from = bare(declaration.initializer);
        return ts.isIdentifier(from) || ts.isPropertyAccessExpression(from) ? askerOf(from) : /createClient\(|requireUser\(/.test(origin) ? "authenticated" : "any";
      }
      return "authenticated";
    }
    // const { supabase } = await requireUser()
    if (declaration && ts.isBindingElement(declaration)) {
      let holder: ts.Node = declaration;
      while (holder.parent && !ts.isVariableDeclaration(holder) && !ts.isParameter(holder)) holder = holder.parent;
      return ts.isVariableDeclaration(holder) ? "authenticated" : "any";
    }
    return "any";
  }

  /** The library's own rpc, or a function of ours with the same shape: (name, args) or (operation, payload). */
  function rpcKind(call: ts.CallExpression): "library" | "wrapper" | "operation" {
    const declaration = checker.getResolvedSignature(call)?.declaration;
    if (!declaration || declaration.getSourceFile().fileName.includes("/node_modules/")) return "library";
    const first = declaration.parameters[0]?.name;
    return first && ts.isIdentifier(first) && /^(operation|action)$/.test(first.text) ? "operation" : "wrapper";
  }

  type Step = { method: string; call: ts.CallExpression };
  /** The methods called one after another on the result of `start`, and on the variable that keeps it. */
  function chain(start: ts.Node): Step[] {
    const steps: Step[] = [];
    let node = start;
    for (;;) {
      const parent = node.parent;
      if (ts.isPropertyAccessExpression(parent) && parent.expression === node && ts.isCallExpression(parent.parent) && parent.parent.expression === parent) {
        steps.push({ method: parent.name.text, call: parent.parent }); node = parent.parent;
      } else if (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isNonNullExpression(parent)) node = parent;
      else break;
    }
    if (ts.isVariableDeclaration(node.parent) && node.parent.initializer === node && ts.isIdentifier(node.parent.name)) {
      const variable = checker.getSymbolAtLocation(node.parent.name);
      const walk = (inner: ts.Node) => {
        if (ts.isIdentifier(inner) && inner !== (node.parent as ts.VariableDeclaration).name && checker.getSymbolAtLocation(inner) === variable) steps.push(...chain(inner));
        ts.forEachChild(inner, walk);
      };
      let scope: ts.Node = node.parent;
      while (scope.parent && !ts.isBlock(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
      walk(scope);
    }
    return steps;
  }

  function checkRequest(table: string, steps: Step[], role: Asker, where: string) {
    const problem = (text: string) => report.problems.push(`${where}: ${text}`);
    if (!catalog.tables[table]) { problem(`таблицы или представления «${table}» нет`); return; }
    const inner = new Map<string, string>();
    for (const { method, call } of steps) {
      if (method !== "select") continue;
      if (!call.arguments[0]) { checkSelect(catalog, table, [{ name: "*", hints: [] }], role, problem); continue; }
      const lists = texts(call.arguments[0]);
      if (!lists) { report.unresolved.push(`${place(call)}: список полей ${table} собирается во время работы`); continue; }
      for (const list of lists) for (const [name, target] of checkSelect(catalog, table, parseSelect(list), role, problem)) inner.set(name, target);
    }
    const column = (path: string, need: string) => {
      const plain = path.replace(/->.*$/, "").replace(/::.*$/, ""), dot = plain.lastIndexOf(".");
      if (dot < 0) { checkColumn(catalog, table, plain, need, role, problem); return { table, name: plain }; }
      const target = inner.get(plain.slice(0, dot));
      if (!target) { if (inner.size) problem(`${table}: условие по «${plain}», а такой связи в списке полей нет`); return null; }
      checkColumn(catalog, target, plain.slice(dot + 1), need, role, problem);
      return { table: target, name: plain.slice(dot + 1) };
    };
    const allowed = (at: { table: string; name: string } | null, value: ts.Expression | null | undefined) => {
      const set = at && catalog.tables[at.table].values[at.name];
      if (!set || !value) return;
      const node = bare(value);
      for (const element of ts.isArrayLiteralExpression(node) ? [...node.elements] : [node]) {
        if (ts.isSpreadElement(element)) continue;
        for (const text of (ts.isStringLiteralLike(bare(element)) ? texts(element) : null) ?? []) {
          if (!set.includes(text)) problem(`${at!.table}.${at!.name} не бывает «${text}» (${set.join(", ")})`);
        }
      }
    };
    for (const { method, call } of steps) {
      const [first, second] = call.arguments;
      if (FILTERS.has(method) && first) {
        const options = method === "order" && second && ts.isObjectLiteralExpression(bare(second)) ? keys(second).names : null;
        const relation = options?.get("referencedTable") ?? options?.get("foreignTable");
        for (const written of texts(first) ?? []) {
          // order("stage(sequence_order)") sorts by a column of an embedded table
          const name = written.replace(/^([\w.]+)\((\w+)\)$/, "$1.$2");
          const at = column(relation ? `${texts(relation)?.[0]}.${name}` : name, "r");
          if (method === "eq" || method === "neq" || method === "in") allowed(at, second);
        }
      } else if (method === "match" && first) for (const name of keys(first).names.keys()) column(name, "r");
      else if (method === "or" && first) {
        const group = (text: string) => {
          for (const part of split(text)) {
            const nested = /^(?:not\.)?(?:and|or)\((.*)\)$/.exec(part);
            if (nested) group(nested[1]); else column(part.split(".")[0], "r");
          }
        };
        const node = bare(first);
        const known = texts(first) ?? (ts.isTemplateExpression(node) ? [node.head.text + node.templateSpans.map(span => `0${span.literal.text}`).join("")] : []);
        for (const text of known) group(text);
      } else if ((method === "insert" || method === "update" || method === "upsert") && first) {
        const need = method === "insert" ? "i" : method === "update" ? "u" : "iu";
        for (const [name, value] of keys(first).names) allowed(column(name, need), value);
      }
    }
  }

  function checkCall(name: string, given: { names: Map<string, unknown>; open: boolean }, role: Asker, where: string) {
    const problem = (text: string) => report.problems.push(`${where}: ${text}`);
    const overloads = catalog.functions[name];
    if (!overloads) { problem(`функции «${name}» нет`); return; }
    const names = [...given.names.keys()];
    const known = overloads.filter(overload => names.every(argument => overload.arguments.includes(argument)));
    if (!known.length) {
      const extra = names.filter(argument => !overloads.some(overload => overload.arguments.includes(argument)));
      problem(`${name} не принимает ${extra.length ? extra.join(", ") : `вместе ${names.join(", ")}`}`);
      return;
    }
    const full = given.open ? known : known.filter(overload => overload.arguments.slice(0, overload.required).every(argument => given.names.has(argument)));
    if (!full.length) { problem(`${name}: не переданы ${known[0].arguments.slice(0, known[0].required).filter(argument => !given.names.has(argument)).join(", ")}`); return; }
    if (full.length > 1 && !given.open) problem(`${name}: под эти аргументы подходят ${full.length} варианта функции`);
    if (!full.some(overload => roles(role).some(one => overload[one]))) problem(`роль ${roles(role)[0]} не вправе вызывать ${name}`);
  }

  // A helper that passes its own parameter on: run("create_order", { ... }) is checked where the helper is called.
  function throughHelper(name: ts.Expression, args: ts.Expression | undefined, role: Asker): boolean {
    const own = (input: ts.Expression | undefined) => {
      const node = input && bare(input);
      const declaration = node && ts.isIdentifier(node) ? symbolOf(node)?.valueDeclaration : undefined;
      return declaration && ts.isParameter(declaration) ? declaration : null;
    };
    const parameter = own(name);
    if (!parameter) return false;
    const helper = parameter.parent, index = helper.parameters.indexOf(parameter as ts.ParameterDeclaration);
    const argument = own(args), argumentIndex = argument && argument.parent === helper ? helper.parameters.indexOf(argument as ts.ParameterDeclaration) : -1;
    const title = ts.isFunctionDeclaration(helper) && helper.name ? helper.name : ts.isVariableDeclaration(helper.parent) ? helper.parent.name : null;
    const symbol = title && symbolOf(title);
    if (!symbol) return false;
    let used = 0;
    for (const file of files) {
      const walk = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && symbolOf(node.expression) === symbol && node.arguments[index]) {
          const names = texts(node.arguments[index]);
          if (!names) report.unresolved.push(`${place(node)}: имя функции базы собирается во время работы`);
          for (const text of names ?? []) {
            used++; report.calls++;
            const given = argumentIndex >= 0 && node.arguments[argumentIndex] ? keys(node.arguments[argumentIndex]) : args ? keys(args) : { names: new Map(), open: false };
            checkCall(text, argumentIndex >= 0 ? given : { ...given, open: true }, role, place(node));
          }
        }
        ts.forEachChild(node, walk);
      };
      walk(file);
    }
    return used > 0;
  }

  for (const file of files) {
    const walk = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.arguments.length) {
        const { name: { text: method }, expression: client } = node.expression;
        if (method === "from" && !NOT_A_CLIENT.test(client.getText()) && node.arguments.length === 1) {
          const tables = texts(node.arguments[0]);
          if (!tables) report.unresolved.push(`${place(node)}: имя таблицы собирается во время работы`);
          for (const table of tables ?? []) { report.requests++; checkRequest(table, chain(node), askerOf(client), place(node)); }
        } else if (method === "rpc" && rpcKind(node) !== "operation") {
          const names = texts(node.arguments[0]);
          for (const name of names ?? []) {
            report.calls++;
            checkCall(name, node.arguments[1] ? keys(node.arguments[1]) : { names: new Map(), open: false }, askerOf(client), place(node));
          }
          if (!names && !throughHelper(node.arguments[0], node.arguments[1], askerOf(client))) report.unresolved.push(`${place(node)}: имя функции базы собирается во время работы`);
        }
      } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /rpc$/i.test(node.expression.text) && ts.isStringLiteralLike(node.arguments[0] ?? node) && rpcKind(node) !== "operation") {
        // a local helper: rpc("name", { … }) — it may add arguments of its own
        report.calls++;
        checkCall((node.arguments[0] as ts.StringLiteral).text, { ...(node.arguments[1] ? keys(node.arguments[1]) : { names: new Map() }), open: true }, "any", place(node));
      }
      ts.forEachChild(node, walk);
    };
    walk(file);
  }
  report.problems = [...new Set(report.problems)].sort();
  report.unresolved = [...new Set(report.unresolved)].sort();
  return report;
}

/**
 * Requests whose table or function is chosen while the program runs. Each file is here with the number of such places
 * and what checks them instead; a new place fails until it is written as text or explained here.
 */
const DYNAMIC: Record<string, { places: number; checked: string }> = {
  "src/app/api/telegram/notifications/route.ts": { places: 1, checked: "a helper: its callers name the function and are checked" },
  "src/lib/telegram/processor.ts": { places: 1, checked: "a helper: its callers name the function and are checked" },
  "src/app/freight/page.tsx": { places: 1, checked: "a helper: its callers name the function and are checked" },
  "src/lib/agent/server/supabase-data.ts": { places: 5, checked: "sections and reports of the assistant: checkRegistry" },
};
export function newDynamic(unresolved: readonly string[], allowed: Record<string, { places: number }> = DYNAMIC): string[] {
  const found = new Map<string, string[]>();
  for (const line of unresolved) { const file = line.slice(0, line.indexOf(":")); found.set(file, [...(found.get(file) ?? []), line]); }
  return [
    ...[...found].filter(([file, lines]) => lines.length > (allowed[file]?.places ?? 0)).flatMap(([, lines]) => lines),
    ...Object.entries(allowed).filter(([file, { places }]) => (found.get(file)?.length ?? 0) < places)
      .map(([file]) => `${file}: мест, которые собираются во время работы, стало меньше — уменьшите число в DYNAMIC (scripts/check-db-contract.mts)`),
  ];
}

type Section = { key: string; table: string; columns: string[]; idColumn: string; parent?: string; date?: string; rpc?: string | null };
/** The sections and reports the assistant reads by name: the employee's role must be able to read them. */
export function checkRegistry(catalog: Catalog, sections: readonly Section[], reports: Iterable<string>): string[] {
  const problems: string[] = [];
  const callable = (name: string, where: string) => { if (!catalog.functions[name]?.some(overload => overload.authenticated)) problems.push(`${where}: функция «${name}» недоступна сотруднику`); };
  for (const section of sections) {
    const where = `помощник, раздел «${section.key}»`;
    if (section.rpc) { callable(section.rpc, where); continue; }
    const table = catalog.tables[section.table];
    if (!table) { problems.push(`${where}: таблицы «${section.table}» нет`); continue; }
    for (const name of new Set([...section.columns, section.idColumn, section.parent, section.date])) {
      if (!name) continue;
      if (!table.columns[name]) problems.push(`${where}: в «${section.table}» нет поля «${name}»`);
      else if (!table.columns[name].authenticated.includes("r")) problems.push(`${where}: поле «${section.table}.${name}» закрыто для сотрудника`);
    }
  }
  for (const name of reports) callable(name, "помощник, отчёты");
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , path, folder] = process.argv;
  if (!path) { console.error("node scripts/check-db-contract.mts <catalog.json>"); process.exit(2); }
  const root = resolve(folder ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
  const catalog = JSON.parse(readFileSync(path, "utf8")) as Catalog, report = checkApplication(root, catalog);
  if (!folder) {
    const { SYSTEM_SECTIONS } = await import("../src/lib/agent/system-registry.ts"), { REPORT_RPCS } = await import("../src/lib/agent/report-tools.ts");
    report.problems.push(...newDynamic(report.unresolved), ...checkRegistry(catalog, SYSTEM_SECTIONS, REPORT_RPCS));
  }
  for (const line of report.problems) console.error(line);
  if (process.env.NEXUS_CONTRACT_VERBOSE) for (const line of report.unresolved) console.log(`не проверено: ${line}`);
  console.log(`Запросы к базе: таблиц ${report.requests}, функций ${report.calls}, ошибок ${report.problems.length}, не проверено ${report.unresolved.length}.`);
  process.exitCode = report.problems.length ? 1 : 0;
}
