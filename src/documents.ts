import { posix } from "node:path";
import ts from "typescript";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import type { Definition, RootContent } from "mdast";
import { safePath } from "./snapshot.js";

export type Span = {
  path: string;
  startOffset: number;
  endOffset: number;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
};

type ClaimData =
  | { kind: "file-link"; target: string }
  | { kind: "script"; script: string; explicitCwd?: string }
  | {
      kind: "import";
      specifier: string;
      exportedName: string;
      namespace: "type" | "value" | "unknown";
    }
  | {
      kind: "unsupported";
      ruleId: "script.missing" | "api.export-removed";
      reason: string;
      identity: string;
    };

export type Claim = ClaimData & { span: Span; anchor: string };

class Locations {
  readonly starts = [0];

  constructor(
    readonly path: string,
    readonly text: string,
  ) {
    for (const match of text.matchAll(/\r\n|\n|\r/g))
      this.starts.push(match.index + match[0].length);
  }

  private at(offset: number) {
    let low = 0;
    let high = this.starts.length;
    while (low + 1 < high) {
      const middle = (low + high) >> 1;
      if (this.starts[middle]! <= offset) low = middle;
      else high = middle;
    }
    return [low + 1, offset - this.starts[low]! + 1] as const;
  }

  span(startOffset: number, endOffset: number): Span {
    const [startLine, startColumn] = this.at(startOffset);
    const [endLine, endColumn] = this.at(endOffset);
    return {
      path: this.path,
      startOffset,
      endOffset,
      startLine,
      startColumn,
      endLine,
      endColumn,
    };
  }

  line(index: number) {
    return this.text
      .slice(this.starts[index], this.starts[index + 1])
      .replace(/[\r\n]+$/, "");
  }
}

const parser = unified().use(remarkParse).use(remarkGfm);
const shell = /^(?:bash|sh|shell|console)$/i;
const scriptKind: Readonly<Record<string, ts.ScriptKind>> = {
  ts: ts.ScriptKind.TS,
  typescript: ts.ScriptKind.TS,
  tsx: ts.ScriptKind.TSX,
  js: ts.ScriptKind.JS,
  javascript: ts.ScriptKind.JS,
  jsx: ts.ScriptKind.JSX,
};

function command(text: string): ClaimData | undefined {
  const input = text.trim();
  if (!/^(?:npm|pnpm|yarn|bun)(?:\s|$)/.test(input)) return undefined;
  const unsupported: ClaimData = {
    kind: "unsupported",
    ruleId: "script.missing",
    reason: "Unsupported package command, options or dynamic shell syntax.",
    identity: "npm-run",
  };
  if (/[\n\r$&;|<>*?{}[`\\]/.test(input)) return unsupported;
  const tokens = input.match(/"[^"]*"|'[^']*'|[^\s"']+/g) ?? [];
  if (tokens.join(" ") !== input.replace(/[ \t]+/g, " ")) return unsupported;
  const literal = (token: string | undefined) =>
    token?.replace(/^(['"])(.*)\1$/, "$2");
  let start = 1;
  let explicitCwd: string | undefined;
  if (tokens[start] === "--prefix") {
    const prefix = literal(tokens[start + 1])
      ?.replace(/^\.\//, "")
      .replace(/\/$/, "");
    if (!prefix || !safePath(prefix)) return unsupported;
    explicitCwd = prefix;
    start += 2;
  }
  const verb = tokens[start] ?? "";
  if (verb === "exec")
    return {
      ...unsupported,
      reason: "exec resolves binaries, not package scripts.",
    };
  const explicit = /^run(?:-script)?$/.test(verb);
  if (
    !explicit &&
    !/^(test|start)$/.test(verb) &&
    (tokens[0] === "npm" ||
      !/^(build|dev|lint|preview|serve|typecheck|docs|format|[\w-]+:[\w:-]+)$/.test(
        verb,
      ))
  )
    return unsupported;
  if (!explicit && tokens[0] === "bun" && verb === "test")
    return {
      ...unsupported,
      reason: "bun test invokes the built-in test runner.",
    };
  const script = explicit ? literal(tokens[start + 1]) : verb;
  if (!script || !/^[A-Za-z0-9_][\w:.-]{0,119}$/.test(script))
    return unsupported;
  const params = tokens.slice(start + (explicit ? 2 : 1));
  if (params.length && params[0] !== "--") return unsupported;
  if (
    script === "env" ||
    script === "restart" ||
    /^(?:NAME|SCRIPT|SCRIPT_NAME)$/.test(script)
  )
    return unsupported;
  return { kind: "script", script, ...(explicitCwd ? { explicitCwd } : {}) };
}

function destination(url: string) {
  if (!url || /^(?:[#/]|[a-z][a-z0-9+.-]*:)/i.test(url)) return undefined;
  return url.split(/[?#]/, 1)[0] || undefined;
}

export function linkPath(document: string, target: string) {
  if (/%(?:2f|5c|00)/i.test(target)) return undefined;
  try {
    const decoded = decodeURIComponent(target);
    if (decoded.startsWith("/") || decoded.includes("\\")) return undefined;
    const path = posix
      .normalize(posix.join(posix.dirname(document), decoded))
      .replace(/\/$/, "");
    return path === "." || safePath(path) ? path : undefined;
  } catch {
    return undefined;
  }
}

function plain(node: {
  value?: string;
  children?: Array<{ type: string }>;
}): string {
  return (
    node.value ??
    node.children
      ?.map((child) => plain(child as Parameters<typeof plain>[0]))
      .join("") ??
    ""
  );
}

export function extract(path: string, text: string, inline: boolean): Claim[] {
  const tree = parser.parse(text);
  const positions = new Locations(path, text);
  const definitions = new Map<string, Definition>();
  const walk = (nodes: RootContent[], visit: (node: RootContent) => void) => {
    const pending = [...nodes].reverse();
    while (pending.length) {
      const node = pending.pop()!;
      visit(node);
      if ("children" in node) {
        for (let index = node.children.length - 1; index >= 0; index--) {
          pending.push(node.children[index] as RootContent);
        }
      }
    }
  };
  walk(tree.children, (node) => {
    if (node.type === "definition" && !definitions.has(node.identifier))
      definitions.set(node.identifier, node);
  });
  const claims: Claim[] = [];
  const headings: string[] = [];
  walk(tree.children, (node) => {
    if (node.type === "heading") {
      headings.length = node.depth;
      headings[node.depth - 1] = plain(node).trim().slice(0, 200);
      return;
    }
    if (
      headings.some((heading) =>
        /^(?:migration|histor(?:y|ical)|legacy|archiv(?:e|ed)|older versions)\b/i.test(
          heading,
        ),
      )
    )
      return;
    const from = node.position?.start;
    const to = node.position?.end;
    if (from?.offset === undefined || to?.offset === undefined) return;
    const block = positions.span(from.offset, to.offset);
    const anchor = headings.filter(Boolean).join("\u0000");
    const add = (data: ClaimData, span = block) =>
      claims.push({ ...data, span, anchor });
    if (node.type === "link" || node.type === "linkReference") {
      const url =
        node.type === "link" ? node.url : definitions.get(node.identifier)?.url;
      const target = url && destination(url);
      if (target) add({ kind: "file-link", target });
    }
    if (node.type === "inlineCode" && inline) {
      const data = command(node.value);
      if (data) add(data);
    }
    if (node.type !== "code") return;
    const skip = (reason: string, span = block) =>
      add(
        {
          kind: "unsupported",
          ruleId: "script.missing",
          identity: "shell",
          reason,
        },
        span,
      );
    if (!node.lang || !/^(?:`{3,}|~{3,})/.test(text.slice(from.offset)))
      return skip("Unlabelled or indented code block.");
    const lines = node.value.split("\n");
    let cursor = 0;
    const mapping = new Map<number, number>();
    for (const [index, line] of lines.entries()) {
      const original = positions.line(from.line + index);
      if (original.endsWith(line) && line) {
        mapping.set(
          cursor,
          positions.starts[from.line + index]! + original.length - line.length,
        );
      }
      cursor += line.length + 1;
    }
    const snippetSpan = (start: number, end: number) => {
      let lineStart = 0;
      for (const line of lines) {
        if (lineStart <= start && end <= lineStart + line.length) {
          const mapped = mapping.get(lineStart);
          return mapped === undefined
            ? block
            : positions.span(
                mapped + start - lineStart,
                mapped + end - lineStart,
              );
        }
        lineStart += line.length + 1;
      }
      return block;
    };
    if (shell.test(node.lang)) {
      if (
        /\\\s*\n|<<|(?:&&|\|\||\|)[ \t]*\n|\b(?:then|fi|done)\s*(?:\n|$)/.test(
          node.value,
        )
      )
        return skip("Shell block has unsupported multiline control syntax.");
      let start = 0;
      let clone: string | undefined;
      let root = false;
      for (const line of lines) {
        const offset = start;
        start += line.length + 1;
        if (!line.trim() || line.trimStart().startsWith("#")) continue;
        const prompt = /^\s*\$\s+/.exec(line)?.[0] ?? "";
        if (node.lang.toLowerCase() === "console" && !prompt) {
          skip(
            "Console line lacks a command prompt.",
            snippetSpan(offset, offset + line.length),
          );
          continue;
        }
        let cursor = offset + prompt.length;
        for (const part of line.slice(prompt.length).split("&&")) {
          const input = part.trim();
          const span = snippetSpan(
            cursor + part.length - part.trimStart().length,
            cursor + part.trimEnd().length,
          );
          cursor += part.length + 2;
          const previous = clone;
          clone = undefined;
          if (
            previous &&
            (input === "cd " + previous || input === "cd ./" + previous)
          ) {
            root = true;
            continue;
          }
          if (
            /(?:^|[;|&(\s])(?:cd|pushd|popd|source|alias|function)\b/.test(
              input,
            )
          )
            return skip(
              "Shell block changes directory or context ambiguously.",
            );
          clone = /^git clone\s+[^\s]+[/:]([\w.-]+?)(?:\.git)?\/?$/.exec(
            input,
          )?.[1];
          const data = command(input);
          if (data)
            add(
              root && data.kind === "script" && !data.explicitCwd
                ? { ...data, explicitCwd: "." }
                : data,
              span,
            );
          else
            skip(
              clone
                ? "Clone destination inferred only."
                : "Unsupported shell command.",
              span,
            );
        }
      }
      return;
    }
    const kind = scriptKind[node.lang.toLowerCase()];
    if (typeof kind !== "number")
      return skip("Unsupported code block language.");
    const before = claims.length;
    const virtual = ts.createSourceFile(
      "snippet",
      node.value,
      ts.ScriptTarget.Latest,
      true,
      kind,
    );
    const syntax = ts.transpileModule(node.value, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.Preserve,
        target: ts.ScriptTarget.ESNext,
      },
      fileName:
        kind === ts.ScriptKind.TSX
          ? "snippet.tsx"
          : kind === ts.ScriptKind.JSX
            ? "snippet.jsx"
            : "snippet.ts",
      reportDiagnostics: true,
    }).diagnostics;
    for (const statement of virtual.statements) {
      if (
        !ts.isImportDeclaration(statement) ||
        !ts.isStringLiteral(statement.moduleSpecifier)
      )
        continue;
      const clause = statement.importClause;
      if (!clause) continue;
      const specifier = statement.moduleSpecifier.text;
      const named = clause.namedBindings;
      const importClaim = (
        token: ts.Node,
        exportedName: string,
        typeOnly: boolean,
      ) => {
        const span = snippetSpan(token.getStart(virtual), token.getEnd());
        if (
          syntax?.some(
            (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
          )
        ) {
          add(
            {
              kind: "unsupported",
              ruleId: "api.export-removed",
              reason: "Import example contains invalid syntax.",
              identity: "invalid-import",
            },
            span,
          );
        } else {
          const namespace = typeOnly
            ? "type"
            : kind === ts.ScriptKind.JS || kind === ts.ScriptKind.JSX
              ? "value"
              : "unknown";
          add({ kind: "import", specifier, exportedName, namespace }, span);
        }
      };
      if (clause.name) importClaim(clause.name, "default", clause.isTypeOnly);
      if (named && ts.isNamedImports(named)) {
        for (const element of named.elements) {
          const token = element.propertyName ?? element.name;
          importClaim(
            token,
            token.text,
            clause.isTypeOnly || element.isTypeOnly,
          );
        }
      } else if (named) {
        add({
          kind: "unsupported",
          ruleId: "api.export-removed",
          reason: "Namespace imports do not name an individual export.",
          identity: "namespace-import",
        });
      }
    }
    if (before === claims.length)
      add({
        kind: "unsupported",
        ruleId: "api.export-removed",
        identity: "no-import",
        reason: "No supported static imports in code block.",
      });
  });
  return claims;
}
