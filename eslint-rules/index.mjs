// Rules of this project: each one stands for mistakes that were really made here (docs/regression-guards.md lists them
// with the commits). They look at the syntax only, so they are fast and work in any file. What a rule found in old code
// is counted in eslint-suppressions.json: the number of a file may go down, a new place fails the lint. If a place is
// right as it is, say why: // eslint-disable-next-line nexus/<rule> -- <reason>
// Every rule is tested on the mistake it exists for: tests/scripts/eslint-rules.test.ts.

const bare = node => {
  while (node && ["TSAsExpression", "TSNonNullExpression", "TSSatisfiesExpression", "ChainExpression", "ParenthesizedExpression"].includes(node.type)) node = node.expression;
  return node;
};
const text = node => node?.type === "Literal" && typeof node.value === "string" ? node.value : node?.type === "TemplateLiteral" && !node.expressions.length ? node.quasis[0].value.cooked : null;
const method = node => node?.type === "CallExpression" && bare(node.callee)?.type === "MemberExpression" && !bare(node.callee).computed ? bare(node.callee).property.name : null;
const insideOf = (node, stop) => { for (let up = node.parent; up; up = up.parent) if (stop(up)) return up; return null; };
const isFunction = node => /Function/.test(node.type);

/** The variable an identifier means, looked up from the place it stands in. */
function variableOf(context, node) {
  for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
    const found = scope.set.get(node.name);
    if (found) return found;
  }
  return null;
}
/** What a constant was given at its declaration: const now = new Date(). */
function valueOf(context, node) {
  const target = bare(node);
  if (target?.type !== "Identifier") return target;
  const definition = variableOf(context, target)?.defs[0]?.node;
  return definition?.type === "VariableDeclarator" && definition.id.type === "Identifier" && definition.init ? bare(definition.init) : target;
}

/** supabase.from("x").select().eq(): the calls from the first to the last, or null when it is not a request. */
function request(node) {
  const calls = [];
  for (let at = bare(node); at?.type === "CallExpression" && method(at); at = bare(bare(at.callee).object)) calls.unshift({ name: method(at), call: at, on: bare(bare(at.callee).object) });
  const start = calls.findIndex(({ name, call, on }) => (name === "from" && call.arguments.length === 1 && text(bare(call.arguments[0])) !== null && !/storage|Array|Buffer/i.test(on.name ?? on.property?.name ?? "")) || (name === "rpc" && call.arguments.length > 0));
  return start < 0 ? null : calls.slice(start);
}
/** The request as a whole: not a part of a longer chain. */
const isWhole = node => { let up = node.parent; while (["TSAsExpression", "TSNonNullExpression", "ChainExpression"].includes(up?.type)) up = up.parent; return !(up?.type === "MemberExpression" && up.parent?.type === "CallExpression" && up.parent.callee === up); };

const rule = (description, message, create, schema = []) => ({ meta: { type: "problem", docs: { description }, messages: { found: message }, schema }, create });

const rules = {
  "business-date": rule(
    "The business day is Kazakhstan's, not the server's",
    "Сервер живёт по UTC: ночью эта дата — вчерашняя. Сегодняшний день даёт businessToday() (src/lib/dates/business-day.ts), для показа укажите timeZone.",
    context => {
      const now = node => {
        const made = valueOf(context, node);
        return made?.type === "NewExpression" && made.callee.name === "Date" && (!made.arguments.length || (/Date\.now\(\)/.test(context.sourceCode.getText(made.arguments[0]))));
      };
      const zoned = options => {
        const object = valueOf(context, options);
        return object && (object.type !== "ObjectExpression" || object.properties.some(property => property.type === "SpreadElement" || property.key.name === "timeZone" || property.key.value === "timeZone"));
      };
      return {
        CallExpression(node) {
          const name = method(node), on = name && bare(bare(node.callee).object);
          if (!name) return;
          const cut = ["slice", "substring", "split"].includes(name) && method(on) === "toISOString" && (name === "split" ? text(node.arguments[0]) === "T" : node.arguments[1]?.value === 10);
          if (cut && now(bare(on.callee).object)) context.report({ node, messageId: "found" });
          // a moment from the database (created_at) is written in UTC: its first ten signs are the UTC day
          // (expenses.incurred_at is a date)
          if (["slice", "substring"].includes(name) && node.arguments[1]?.value === 10 && node.arguments[0]?.value === 0 && on.type === "MemberExpression" && !on.computed && /(?<!^incurred)_at$/.test(on.property.name)) context.report({ node, messageId: "found" });
          if (["toLocaleDateString", "toLocaleTimeString"].includes(name) && !zoned(node.arguments[1])) context.report({ node, messageId: "found" });
          if (name === "toLocaleString" && valueOf(context, on)?.type === "NewExpression" && valueOf(context, on).callee.name === "Date" && !zoned(node.arguments[1])) context.report({ node, messageId: "found" });
          if (["getDate", "getMonth", "getFullYear", "getDay", "getHours"].includes(name) && !node.arguments.length) context.report({ node, messageId: "found" });
        },
        "NewExpression, CallExpression"(node) {
          const callee = bare(node.callee);
          if (callee?.type === "MemberExpression" && callee.object.name === "Intl" && callee.property.name === "DateTimeFormat" && !zoned(node.arguments[1])) context.report({ node, messageId: "found" });
        },
      };
    }),

  "public-error": rule(
    "A person never sees the text of a database error",
    "Текст ошибки базы нельзя показывать человеку: возьмите ruleViolationMessage или publicErrorMessage (src/lib/errors/public-message.ts).",
    context => ({
      MemberExpression(node) {
        if (node.computed || node.property.name !== "message") return;
        const on = bare(node.object);
        const answered = on.type === "Identifier"
          ? variableOf(context, on)?.defs.some(({ node: definition, name }) => definition.type === "VariableDeclarator" && definition.id.type === "ObjectPattern" && name.parent.type === "Property" && name.parent.key.name === "error" && /await|useState/.test(context.sourceCode.getText(definition.init)))
          : on.type === "MemberExpression" && !on.computed && on.property.name === "error";
        if (!answered) return;
        const reader = insideOf(node, up => up.type === "CallExpression" || up.type === "BinaryExpression" || isFunction(up) || /Statement$/.test(up.type));
        if (reader?.type === "BinaryExpression" && /^[!=]==?$/.test(reader.operator)) return;
        if (reader?.type === "CallExpression" && (/^console\./.test(context.sourceCode.getText(reader.callee)) || ["test", "includes", "startsWith", "match"].includes(method(reader)))) return;
        // a function of the file that turns the error into words for a person
        const words = reader?.type === "CallExpression" && reader.callee.type === "Identifier" && variableOf(context, reader.callee)?.defs[0]?.node;
        if (words && /publicErrorMessage|ruleViolationMessage/.test(context.sourceCode.getText(words))) return;
        context.report({ node, messageId: "found" });
      },
    })),

  "checked-write": rule(
    "The result of a write is looked at",
    "Ответ базы на запись не проверен: при отказе человек увидит успех. Прочитайте error.",
    context => ({
      AwaitExpression(node) {
        const calls = request(node.argument);
        if (!calls || !calls.some(({ name }) => ["insert", "update", "upsert", "delete", "rpc"].includes(name)) || calls.some(({ name }) => ["then", "throwOnError"].includes(name))) return;
        // helpers of our own (deps.rpc) raise the error themselves
        if (!/(supabase|admin|client|db)$/i.test(context.sourceCode.getText(calls[0].on))) return;
        const holder = node.parent, reads = calls[0].name === "rpc";
        if (holder.type === "ExpressionStatement") context.report({ node, messageId: "found" });
        if (!reads && holder.type === "VariableDeclarator" && holder.id.type === "ObjectPattern" && !holder.id.properties.some(property => property.type === "RestElement" || property.key.name === "error")) context.report({ node, messageId: "found" });
      },
    })),

  "whole-list": rule(
    "A list is read whole: the API gives at most 1000 rows",
    "База отдаёт не больше 1000 строк, остальные пропадут молча. Прочитайте всё через selectAll (src/lib/supabase/select-all.ts) или ограничьте список явно: .limit() не больше 1000.",
    context => {
      const small = new Set(context.options[0]?.small ?? []);
      return {
        CallExpression(node) {
          if (!method(node) || !isWhole(node)) return;
          const calls = request(node);
          if (!calls || calls[0].name !== "from") return;
          const has = (...names) => calls.some(({ name }) => names.includes(name));
          const tooMany = calls.find(({ name, call }) => (name === "limit" && call.arguments[0]?.value > 1000) || (name === "range" && call.arguments[1]?.value - call.arguments[0]?.value >= 1000));
          if (tooMany) { context.report({ node: tooMany.call, messageId: "found" }); return; }
          if (!has("select") || has("limit", "range", "single", "maybeSingle", "insert", "update", "upsert", "delete") || small.has(text(bare(calls[0].call.arguments[0])))) return;
          const [, options] = calls.find(({ name }) => name === "select").call.arguments;
          if (options && /head:\s*true/.test(context.sourceCode.getText(options))) return;
          // the rows of one record, or of a given list of records
          if (calls.some(({ name, call }) => ["eq", "in"].includes(name) && /(^|_|\.)id$/.test(text(bare(call.arguments[0])) ?? ""))) return;
          // a request built in steps: it is bounded where it is finished
          const holder = insideOf(node, up => ["VariableDeclarator", "AssignmentExpression", "AwaitExpression"].includes(up.type) || isFunction(up));
          if (["VariableDeclarator", "AssignmentExpression"].includes(holder?.type) && /\.(limit|range|single|maybeSingle)\(/.test(context.sourceCode.getText(insideOf(node, isFunction) ?? context.sourceCode.ast))) return;
          context.report({ node, messageId: "found" });
        },
      };
    }, [{ type: "object", properties: { small: { type: "array", items: { type: "string" } } }, additionalProperties: false }]),

  "form-keeps-input": rule(
    "A refused form keeps what was entered",
    "React очищает форму, когда действие закончилось: после отказа всё придётся вводить заново. Возьмите EnteredForm (src/components/entered-form.tsx).",
    context => {
      const typed = node => {
        if (node.type === "JSXExpressionContainer") return typed(node.expression);
        if (node.type === "JSXElement") {
          const name = node.openingElement.name.name;
          const type = node.openingElement.attributes.find(attribute => attribute.name?.name === "type")?.value?.value;
          if (["textarea", "select"].includes(name) || (name === "input" && !["hidden", "submit", "button", "file", "checkbox", "radio"].includes(type)) || /(Field|Input|Select|Picker)$/.test(name ?? "")) return true;
          if (name === "form") return false;
          return node.children.some(typed);
        }
        if (node.type === "JSXFragment") return node.children.some(typed);
        if (node.type === "ConditionalExpression") return typed(node.consequent) || typed(node.alternate);
        if (node.type === "LogicalExpression") return typed(node.right);
        if (node.type === "CallExpression") return node.arguments.some(argument => isFunction(argument) && typed(argument.body));
        return false;
      };
      return {
        JSXElement(node) {
          const { name, attributes } = node.openingElement;
          if (name.name !== "form" || attributes.some(attribute => attribute.type === "JSXSpreadAttribute" || attribute.name.name === "onReset")) return;
          const action = attributes.find(attribute => attribute.name.name === "action");
          if (action?.value?.type !== "JSXExpressionContainer" || text(action.value.expression) !== null || action.value.expression.type === "TemplateLiteral") return;
          if (node.children.some(typed)) context.report({ node: node.openingElement, messageId: "found" });
        },
      };
    }),

  "live-file-list": rule(
    "Chosen files are copied before the field is cleared",
    "FileList живой: после value = \"\" выбранных файлов в нём нет. Сначала Array.from(…files).",
    context => ({
      "AssignmentExpression[left.type='MemberExpression'][left.property.name='value']"(node) {
        if (text(node.right) !== "") return;
        const home = insideOf(node, isFunction);
        if (!home) return;
        const walk = at => {
          if (!at || typeof at.type !== "string") return;
          if (at.type === "MemberExpression" && !at.computed && at.property.name === "files") {
            const call = insideOf(at, up => up.type === "CallExpression" || up.type === "SpreadElement" || up.type === "MemberExpression" || /Statement$|Declarator$/.test(up.type));
            const copied = call?.type === "SpreadElement" || call?.type === "MemberExpression" || (call?.type === "CallExpression" && /^Array\.from$/.test(context.sourceCode.getText(call.callee)));
            if (!copied) context.report({ node: at, messageId: "found" });
            return;
          }
          for (const key of context.sourceCode.visitorKeys[at.type] ?? []) for (const child of [at[key]].flat()) walk(child);
        };
        walk(home.body);
      },
      // an updater of React state runs later: by then the field may be cleared
      ":function > Identifier.params[typeAnnotation]"(node) {
        if (!/^:\s*FileList\b/.test(context.sourceCode.getText(node.typeAnnotation))) return;
        for (const { identifier } of variableOf(context, node)?.references ?? []) {
          if (insideOf(identifier, isFunction) !== node.parent) context.report({ node: identifier, messageId: "found" });
        }
      },
    })),

  "no-fixed-wait": rule(
    "A browser check waits for what it needs, not for a time",
    "Пауза в миллисекундах то мала, то лишняя: дождитесь самого события (waitForFunction, locator.waitFor).",
    context => ({
      CallExpression(node) {
        if (method(node) === "waitForTimeout") context.report({ node, messageId: "found" });
        // the focus moves a little after the drawing: reading it once inside an assertion is a race
        if (/^assert\b/.test(context.sourceCode.getText(node.callee)) && node.arguments.some(argument => /await .*\.evaluate\(.*document\.activeElement/s.test(context.sourceCode.getText(argument)))) context.report({ node, messageId: "found" });
      },
    })),

  "request-origin": rule(
    "Where to go next never comes from the request as it is",
    "Адрес из запроса может подставить посторонний: возьмите safeNextPath или адрес приложения (src/lib/auth/redirect.ts).",
    context => ({
      CallExpression(node) {
        if (method(node) === "get" && ["origin", "host", "x-forwarded-host", "referer"].includes((text(node.arguments[0]) ?? "").toLowerCase()) && /headers/i.test(context.sourceCode.getText(node.callee))
          // only compared with the address the request came to
          && !(text(node.arguments[0]) === "origin" && /!==\s*new URL\(request\.url\)\.origin/.test(context.sourceCode.getText(insideOf(node, isFunction) ?? context.sourceCode.ast)))) context.report({ node, messageId: "found" });
        const callee = context.sourceCode.getText(node.callee);
        if (/^(redirect|NextResponse\.redirect|router\.(push|replace))$/.test(callee) && node.arguments[0]) {
          const from = valueOf(context, node.arguments[0]);
          const source = context.sourceCode.getText(from);
          if (/\.get\(\s*["'`]\w+["'`]\s*\)/.test(source) && !/safeNextPath|emailLinkNext/.test(source) && !["TemplateLiteral", "Literal"].includes(from.type) && !(from.type === "CallExpression" && !/^String$/.test(context.sourceCode.getText(from.callee)) && method(from) !== "get")) context.report({ node, messageId: "found" });
        }
      },
    })),
};

const plugin = { meta: { name: "nexus" }, rules };
export default plugin;
