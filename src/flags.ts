import ts from "typescript";
import { safePath, protectedPath, type Snapshot } from "./snapshot.js";

export function binaries(manifest: Record<string, unknown> | undefined) {
  const bins = new Map<string, string>();
  const bin = manifest?.bin;
  const name = manifest?.name;
  const entries =
    typeof bin === "string" && typeof name === "string"
      ? [[name.split("/").at(-1)!, bin] as const]
      : bin && typeof bin === "object" && !Array.isArray(bin)
        ? Object.entries(bin)
        : [];
  for (const [name, value] of entries) {
    if (
      typeof value !== "string" ||
      !/^[\w.-]+$/.test(name) ||
      /^(git|node|npm|npx|pnpm|yarn|bun)$/.test(name)
    )
      continue;
    const path = value.replace(/^\.\//, "");
    if (safePath(path) && !protectedPath(path)) bins.set(name, path);
  }
  return bins;
}

type Parser = "util" | "commander" | "yargs";
const literal = (node: ts.Node | undefined) =>
  node && ts.isStringLiteralLike(node) ? node.text : undefined;
function properties(node: ts.Node | undefined) {
  if (!node || !ts.isObjectLiteralExpression(node)) return;
  const map = new Map<string, ts.Expression>();
  for (const p of node.properties) {
    if (
      !ts.isPropertyAssignment(p) ||
      !(ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name))
    )
      return;
    map.set(p.name.text, p.initializer);
  }
  return map;
}

// Track imported parser bindings and their fluent calls without resolving modules.
export function declarations(path: string, source: string) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  if (
    (file as ts.SourceFile & { parseDiagnostics: unknown[] }).parseDiagnostics
      .length
  )
    return;
  const bindings = new Map<string, string>();
  const flags = new Set<string>();
  const commands = new Set<string>();
  const defaults = new Map<string, string>();
  const seenDefaults = new Set<string>();
  function command(node: ts.Node | undefined) {
    const value = literal(node)?.split(/\s+/)[0];
    if (value && /^[\w-]+$/.test(value)) commands.add(value);
    else ambiguous = true;
  }
  function defaultValue(name: string | undefined, value: ts.Node | undefined) {
    if (!name) return;
    // A flag name can be reused by several commands with distinct defaults.
    if (seenDefaults.has(name)) {
      defaults.delete("--" + name);
      return;
    }
    seenDefaults.add(name);
    if (!value) return;
    const raw =
      literal(value) ??
      (ts.isNumericLiteral(value) ||
      value.kind === ts.SyntaxKind.TrueKeyword ||
      value.kind === ts.SyntaxKind.FalseKeyword
        ? value.getText(file)
        : undefined);
    if (raw !== undefined && /^[\w.-]{1,64}$/.test(raw))
      defaults.set("--" + name, raw);
  }
  let parser: Parser | undefined;
  let ambiguous = false;
  function moduleName(value: string | undefined) {
    if (value === "node:util" || value === "util") return "util";
    if (value === "commander") return "commander";
    if (value === "yargs" || value === "yargs/yargs") return "yargs";
  }
  function receiver(node: ts.Expression): string | undefined {
    if (ts.isIdentifier(node)) return bindings.get(node.text);
    if (ts.isPropertyAccessExpression(node)) {
      const base = receiver(node.expression);
      if (base) return base + "." + node.name.text;
    }
    if (
      ts.isNewExpression(node) &&
      receiver(node.expression) === "commander.Command"
    )
      return "commander.program";
    if (ts.isCallExpression(node)) {
      if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === "require"
      )
        return moduleName(literal(node.arguments[0]));
      if (ts.isPropertyAccessExpression(node.expression))
        return receiver(node.expression.expression);
      if (receiver(node.expression) === "yargs") return "yargs";
    }
  }
  function select(kind: Parser) {
    if (parser && parser !== kind) ambiguous = true;
    parser = kind;
  }
  function add(name: string | undefined) {
    if (!name || !/^\w[\w-]*$/.test(name)) ambiguous = true;
    else flags.add("--" + name);
  }
  function inspect(call: ts.CallExpression) {
    const fn = receiver(call.expression);
    const [first, second] = call.arguments;
    if (fn === "util.parseArgs") {
      if (parser) ambiguous = true;
      select("util");
      const config = properties(first);
      if (first && !config) ambiguous = true;
      const options = config?.get("options");
      const keys = properties(options);
      if (options && !keys) ambiguous = true;
      if (keys)
        for (const [key, value] of keys) {
          add(key);
          defaultValue(key, properties(value)?.get("default"));
        }
      return;
    }
    if (!ts.isPropertyAccessExpression(call.expression)) return;
    const owner = receiver(call.expression.expression);
    const method = call.expression.name.text;
    if (owner === "commander.program" || owner === "commander") {
      select("commander");
      if (method === "option" || method === "requiredOption") {
        const spec = literal(first);
        if (!spec) ambiguous = true;
        else if (spec.includes("--")) {
          const name = /(?:^|[ ,|])--([\w-]+)(?=$|[ =<[])/.exec(spec)?.[1];
          add(name);
          defaultValue(name, call.arguments[3] ?? call.arguments[2]);
        }
      } else if (method === "command") {
        command(first);
      } else if (
        !/^(parse|parseAsync|name|description|version|action|argument|opts|help|usage|summary)$/.test(
          method,
        )
      )
        ambiguous = true;
    } else if (owner === "yargs") {
      select("yargs");
      if (method === "command") command(first);
      else if (
        method === "options" ||
        (method === "option" && first && ts.isObjectLiteralExpression(first))
      ) {
        const keys = properties(first);
        if (!keys) ambiguous = true;
        else
          for (const [key, value] of keys) {
            add(key);
            checkAlias(value);
            defaultValue(key, properties(value)?.get("default"));
          }
      } else if (/^(option|boolean|string|number|array|count)$/.test(method)) {
        add(literal(first));
        if (method === "option" && second) {
          checkAlias(second);
          defaultValue(literal(first), properties(second)?.get("default"));
        }
      } else if (
        !/^(parse|parseSync|parseAsync|strict|help|version|usage|scriptName|demandCommand|example)$/.test(
          method,
        )
      )
        ambiguous = true;
    } else if (
      /^(option|options|requiredOption|addOption|alias|command)$/.test(method)
    )
      ambiguous = true;
  }
  function checkAlias(value: ts.Expression) {
    const opts = properties(value);
    if (!opts) ambiguous = true;
    if (opts?.has("alias")) add(literal(opts.get("alias")));
  }
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node)) {
      const mod = moduleName(literal(node.moduleSpecifier));
      const clause = node.importClause;
      if (mod && clause && !clause.isTypeOnly) {
        if (clause.name) bindings.set(clause.name.text, mod);
        const named = clause.namedBindings;
        if (named && ts.isNamespaceImport(named))
          bindings.set(named.name.text, mod);
        else if (named)
          for (const item of named.elements)
            bindings.set(
              item.name.text,
              mod + "." + (item.propertyName ?? item.name).text,
            );
      }
    }
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const owner = receiver(node.initializer);
      if (owner) {
        if (ts.isIdentifier(node.name)) bindings.set(node.name.text, owner);
        else if (ts.isObjectBindingPattern(node.name))
          for (const item of node.name.elements)
            bindings.set(
              item.name.getText(file),
              owner + "." + (item.propertyName ?? item.name).getText(file),
            );
      }
    }
    if (ts.isCallExpression(node)) inspect(node);
    ts.forEachChild(node, visit);
  }
  visit(file);
  return parser && !ambiguous
    ? { parser, flags, commands, defaults }
    : undefined;
}

export function inventory(snapshot: Snapshot, bins: Map<string, string>) {
  const cache = new Map<string, ReturnType<typeof declarations>>();
  return (bin: string) => {
    const path = bins.get(bin);
    if (!path || !/\.[cm]?[jt]s$/.test(path) || !snapshot.isRegular(path))
      return;
    if (!cache.has(path)) {
      const text = snapshot.read(path);
      cache.set(path, text ? declarations(path, text) : undefined);
    }
    return cache.get(path);
  };
}
