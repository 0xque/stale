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
  | {
      kind: "script";
      script: string;
      explicitCwd?: string;
      manager?: "pnpm" | "yarn" | "bun";
      possibleFallback?: true;
    }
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

type PackageManager = "npm" | "pnpm" | "yarn" | "bun";
const managers = /^(npm|pnpm|yarn|bun)(?=\s|$)/;
const scriptName = /^[A-Za-z0-9_][\w:.-]{0,119}$/;
const npmLifecycle = /^(?:start|stop|test|restart)$/;
const nonScriptVerbs = new Set(
  "add audit bin cache ci config create dedupe deploy doctor dlx exec fetch help import info init install link login logout outdated pack patch patch-commit pm prune publish rebuild remove rm root search setup store unlink update upgrade up version why workspace workspaces x".split(
    " ",
  ),
);
const unsupportedScript = (manager: string, reason: string): ClaimData => ({
  kind: "unsupported",
  ruleId: "script.missing",
  identity: manager === "npm" ? "npm-run" : manager + "-script",
  reason,
});
const literal = (value: string | undefined) =>
  value?.replace(/^(['"])(.*)\1$/, "$2");

function shellWords(input: string) {
  if (/[\n\r$&;|<>*?{}()[\x60\\]/.test(input)) return undefined;
  const words = input.match(/"[^"]*"|'[^']*'|[^\s"']+/g) ?? [];
  return words.join(" ") === input.replace(/[ \t]+/g, " ") ? words : undefined;
}

function command(input: string): ClaimData | undefined {
  if (!input || input.startsWith("#")) return undefined;
  const match = managers.exec(input);
  if (!match) {
    const wrapped =
      /(?:^|[;&|]\s*|^(?:(?:[A-Za-z_]\w*=\S*|env|corepack|command|sudo)\s+)+)(npm|pnpm|yarn|bun)\s+/.exec(
        input,
      );
    return wrapped &&
      command(input.slice(wrapped.index + wrapped[0].lastIndexOf(wrapped[1]!)))
      ? unsupportedScript(
          wrapped[1]!,
          "Package script is wrapped in unsupported shell syntax.",
        )
      : undefined;
  }
  const manager = match[1] as PackageManager;
  const rest = input.slice(manager.length).trim();
  const first = rest.split(/[\s;&|<>]/, 1)[0] ?? "";
  if (!first || /^(?:--help|--version|-h|-v)$/.test(rest)) return undefined;
  if (
    manager === "npm" &&
    !npmLifecycle.test(first) &&
    first !== "run" &&
    first !== "run-script" &&
    !(
      first.startsWith("-") &&
      /\s(?:run(?:-script)?|start|stop|test|restart)(?=\s|[;&|<>]|$)/.test(rest)
    )
  )
    return undefined;
  if (manager !== "npm" && nonScriptVerbs.has(first)) return undefined;
  const unsupported = unsupportedScript(
    manager,
    manager +
      " example uses unsupported shell syntax, options or a dynamic script.",
  );
  const tokens = shellWords(input);
  if (!tokens) return unsupported;
  let cursor = 1;
  let explicitCwd: string | undefined;
  if (manager === "npm" && tokens[cursor] === "--prefix") {
    const prefix = literal(tokens[cursor + 1])
      ?.replace(/^\.\//, "")
      .replace(/\/$/, "");
    if (!prefix || !safePath(prefix)) return unsupported;
    explicitCwd = prefix;
    cursor += 2;
  }
  const verb = tokens[cursor];
  const explicit =
    verb === "run" || (manager === "npm" && verb === "run-script");
  if (manager === "npm" && !explicit && !npmLifecycle.test(verb ?? ""))
    return unsupported;
  const script = literal(tokens[cursor + Number(explicit)]);
  if (
    !script ||
    !scriptName.test(script) ||
    /^(?:NAME|SCRIPT|SCRIPT_NAME)$/.test(script)
  )
    return unsupported;
  const params = tokens.slice(cursor + Number(explicit) + 1);
  if (params.length && params[0] !== "--") return unsupported;
  if (manager === "npm" && (script === "env" || script === "restart"))
    return unsupported;
  return {
    kind: "script",
    script,
    ...(explicitCwd ? { explicitCwd } : {}),
    ...(manager === "npm" ? {} : { manager }),
    ...(manager === "yarn" ||
    manager === "bun" ||
    (manager === "pnpm" && !explicit)
      ? { possibleFallback: true as const }
      : {}),
  };
}

function repositoryAddress(value: string | undefined) {
  const match =
    value &&
    (/^(?:https?:\/\/|ssh:\/\/git@)([A-Za-z0-9.-]+)\/([\w.-]+(?:\/[\w.-]+)+)\/?$/.exec(
      value,
    ) ??
      /^git@([A-Za-z0-9.-]+):([\w.-]+(?:\/[\w.-]+)+)\/?$/.exec(value));
  if (!match) return undefined;
  const path = match[2]!.replace(/\.git$/, "");
  if (
    !safePath(path) ||
    path.split("/").some((segment) => segment.startsWith("."))
  )
    return undefined;
  return match[1]!.toLowerCase() + "/" + path;
}

function cloneDirectory(input: string, origin: string | undefined) {
  if (!origin) return undefined;
  const words = shellWords(input);
  if (
    words?.[0] !== "git" ||
    words[1] !== "clone" ||
    ![3, 4].includes(words.length)
  )
    return undefined;
  const source = repositoryAddress(literal(words[2]));
  if (!source || source !== origin) return undefined;
  const directory = literal(words[3]) ?? posix.basename(source);
  return /^[A-Za-z0-9_][\w.-]*$/.test(directory) ? directory : undefined;
}

function shellClaims(
  lines: string[],
  consoleFence: boolean,
  origin: string | undefined,
) {
  const inputs = lines.map((line) => {
    const input = line.trim();
    return consoleFence
      ? input.startsWith("$ ")
        ? input.slice(2).trim()
        : ""
      : input;
  });
  // Don't try to interpret control structures or multiline expansions as standalone commands.
  const unsafe =
    /\\\s*\n|(?:^|[^<])<<|(?:&&|\|\||\|)[ \t]*\n|\b(?:then|fi|done|esac)\s*(?:\n|$)|(?:^|\n)[ \t]*(?:source|alias|function|eval|exec|if|for|while|until|case)\b|(?:^|\n)[ \t]*\.(?=\s)/m.test(
      inputs.join("\n"),
    );
  let pendingClone: string | undefined;
  let cwd: "implicit" | "root" | "unknown" = "implicit";
  return inputs.map((input) => {
    if (!input || input.startsWith("#")) return undefined;
    const data = command(input);
    if (!unsafe && /^(?:cd|pushd|popd)(?:\s|$)/.test(input)) {
      const words = shellWords(input);
      const target = literal(words?.[1])
        ?.replace(/^\.\//, "")
        .replace(/\/$/, "");
      cwd =
        words?.[0] === "cd" &&
        words.length === 2 &&
        pendingClone &&
        target === pendingClone
          ? "root"
          : "unknown";
      pendingClone = undefined;
    } else {
      if (
        /[;&|]\s*(?:cd|pushd|popd)(?:\s|$)|^(?:builtin|command)\s+(?:cd|pushd|popd)(?:\s|$)/.test(
          input,
        )
      )
        cwd = "unknown";
      pendingClone =
        !unsafe && cwd !== "unknown"
          ? cloneDirectory(input, origin)
          : undefined;
    }
    if (!data || data.kind !== "script") return data;
    if (unsafe || cwd === "unknown")
      return unsupportedScript(
        data.manager ?? "npm",
        unsafe
          ? "Shell block uses unsupported multiline control syntax."
          : "Package script runs after a directory change that could not be verified.",
      );
    return cwd === "root" && !data.explicitCwd
      ? { ...data, explicitCwd: "." }
      : data;
  });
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

export function extract(
  path: string,
  text: string,
  inline: boolean,
  originUrl?: string,
): Claim[] {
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
      const data = command(node.value.trim());
      if (data) add(data);
    }
    if (
      node.type !== "code" ||
      !node.lang ||
      !/^(?:`{3,}|~{3,})/.test(text.slice(from.offset))
    )
      return;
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
      const data = shellClaims(
        lines,
        node.lang.toLowerCase() === "console",
        repositoryAddress(originUrl),
      );
      let start = 0;
      for (const [index, line] of lines.entries()) {
        const claim = data[index];
        if (claim)
          add(
            claim,
            snippetSpan(
              start + line.length - line.trimStart().length,
              start + line.trimEnd().length,
            ),
          );
        start += line.length + 1;
      }
    }
    const kind = scriptKind[node.lang.toLowerCase()];
    if (kind === undefined) return;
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
  });
  return claims;
}
