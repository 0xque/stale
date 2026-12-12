import { posix } from "node:path";
import ts from "typescript";
import { unified } from "unified";
import GithubSlugger from "github-slugger";
import remarkMdx from "remark-mdx";
import frontmatter from "remark-frontmatter";
import {
  parseTree,
  type Node as JsonNode,
  type ParseError,
} from "jsonc-parser";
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
  | { kind: "flag"; bin: string; flag: string }
  | {
      kind: "file-link";
      target: string;
      mode?: "path" | "nav";
      fragment?: string;
    }
  | { kind: "script"; command: string; script: string; explicitCwd?: string }
  | {
      kind: "import";
      specifier: string;
      exportedName: string;
      namespace: "type" | "value" | "unknown";
    }
  | {
      kind: "unsupported";
      ruleId: import("./policy.js").RuleId;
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

const parser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(frontmatter, ["yaml", "toml"]);
const mdxParser = parser().use(remarkMdx);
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
  if (!explicit && tokens[0] === "bun" && /^(test|build)$/.test(verb))
    return {
      ...unsupported,
      reason: "This Bun command invokes a built-in tool.",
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
  return {
    kind: "script",
    command: input,
    script,
    ...(explicitCwd ? { explicitCwd } : {}),
  };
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

function navigation(path: string, text: string, positions: Locations): Claim[] {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors);
  const claims: Claim[] = [];
  const file = posix.basename(path);
  const emit = (node: JsonNode) => {
    const target: unknown = node.value;
    if (typeof target !== "string" || /^(?:[a-z]+:|\/\/|#)/i.test(target))
      return;
    const span = positions.span(node.offset, node.offset + node.length);
    if (!target || /^(?:\.\.\.|---|\*|!|\[|<|@)|[?#{}]/.test(target)) {
      claims.push({
        kind: "unsupported",
        ruleId: "nav.page-missing",
        identity: "nav",
        reason: "Navigation directive or dynamic route.",
        span,
        anchor: "",
      });
      return;
    }
    claims.push({ kind: "file-link", mode: "nav", target, span, anchor: "" });
  };
  if (!tree || errors.length || tree.type !== "object")
    return [
      {
        kind: "unsupported",
        ruleId: "nav.page-missing",
        identity: "nav",
        reason: "Invalid navigation manifest.",
        span: positions.span(0, 0),
        anchor: "",
      },
    ];
  if (file === "_meta.json") {
    for (const prop of tree.children ?? []) {
      const [key, value] = prop.children!;
      if (
        value?.type === "string" ||
        (value?.type === "object" &&
          !value.children?.some(
            (p) =>
              p.children?.[0]?.value === "href" ||
              (p.children?.[0]?.value === "type" &&
                p.children?.[1]?.value !== "page"),
          ))
      )
        emit(key!);
    }
  } else {
    const visit = (node: JsonNode, pages = false) => {
      if (node.type === "string" && pages) emit(node);
      if (node.type === "array")
        for (const item of node.children ?? []) visit(item, pages);
      if (node.type === "object")
        for (const prop of node.children ?? []) {
          const [key, value] = prop.children!;
          if (
            key?.value === "pages" ||
            (file !== "meta.json" &&
              [
                "navigation",
                "tabs",
                "groups",
                "anchors",
                "languages",
                "versions",
                "dropdowns",
                "products",
              ].includes(key?.value))
          )
            visit(value!, key?.value === "pages");
        }
    };
    visit(tree);
  }
  return claims;
}

export function extract(
  path: string,
  text: string,
  inline: boolean,
  headingsIndex = new Map<string, Set<string>>(),
  bins: ReadonlySet<string> = new Set(),
  packageDirectory: (path: string) => boolean = () => false,
): Claim[] {
  const positions = new Locations(path, text);
  if (path.endsWith(".json")) return navigation(path, text, positions);
  let tree;
  try {
    // MDX treats custom IDs as JS expressions. Mask only heading suffixes,
    // retaining original offsets for source locations and code examples.
    if (/\.mdx$/i.test(path)) {
      const parts: string[] = [];
      let offset = 0;
      if (text.includes("{#")) {
        for (const node of parser.parse(text).children) {
          if (node.type !== "heading" || !node.position) continue;
          const start = node.position.start.offset!,
            end = node.position.end.offset!;
          parts.push(
            text.slice(offset, start),
            text
              .slice(start, end)
              .replace(/\{#[\w.:-]+\}(?=\s*#*\s*$)/, (id) =>
                "x".repeat(id.length),
              ),
          );
          offset = end;
        }
      }
      parts.push(text.slice(offset));
      tree = mdxParser.parse(parts.join(""));
    } else tree = parser.parse(text);
  } catch (error) {
    if (!/\.mdx$/i.test(path)) throw error;
    return [
      {
        kind: "unsupported",
        ruleId: "file.link-missing",
        reason: "MDX syntax could not be parsed safely. All blocks skipped.",
        identity: "mdx",
        span: positions.span(0, 0),
        anchor: "",
      },
    ];
  }
  const slugger = new GithubSlugger();
  const ids = new Set<string>();
  headingsIndex.set(path, ids);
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
    if (node.type === "html") {
      if (/\b(?:id|name)\s*=\s*\{/.test(node.value)) ids.add("\0");
      for (const tag of node.value.matchAll(/<[a-z][^>]*>/gi)) {
        for (const attr of tag[0].matchAll(
          /\s(?:id|name)\s*=\s*(["'])(.*?)\1/gi,
        ))
          ids.add(attr[2]!);
      }
    }
    if (
      node.type === "mdxJsxTextElement" ||
      node.type === "mdxJsxFlowElement"
    ) {
      for (const attr of node.attributes) {
        if (
          attr.type !== "mdxJsxAttribute" ||
          !["id", "name"].includes(attr.name)
        )
          continue;
        if (typeof attr.value === "string") ids.add(attr.value);
        else ids.add("\0");
      }
    }
    if (node.type === "heading") {
      if (
        node.children.some(
          (child) =>
            child.type === "mdxTextExpression" ||
            child.type === "mdxJsxTextElement",
        )
      )
        ids.add("\0");
      const raw = text.slice(
        node.position?.start.offset,
        node.position?.end.offset,
      );
      const custom = /\s(\{#([\w.:-]+)\})\s*#*\s*$/.exec(raw);
      if (custom) ids.add(custom[2]!);
      const title = plain(node);
      ids.add(
        slugger.slug(
          custom ? title.slice(0, -custom[1]!.length).trimEnd() : title,
        ),
      );
      headings.length = node.depth;
      headings[node.depth - 1] = plain(node).trim().slice(0, 200);
      return;
    }
    const historical = headings.some((heading) =>
      /^(?:migration|histor(?:y|ical)|legacy|archiv(?:e|ed)|older versions)\b/i.test(
        heading,
      ),
    );
    const from = node.position?.start;
    const to = node.position?.end;
    if (from?.offset === undefined || to?.offset === undefined) return;
    const block = positions.span(from.offset, to.offset);
    const anchor = headings.filter(Boolean).join("\u0000");
    const add = (data: ClaimData, span = block) =>
      claims.push({ ...data, span, anchor });
    const flags = (input: string, span = block) => {
      const tokens = input.trim().split(/\s+/);
      if (tokens[0] === "npx") tokens.shift();
      const bin = tokens.shift();
      if (!bin || !bins.has(bin)) return false;
      if (!/^[\w\s./:=@,+-]+$/.test(input)) {
        add(
          {
            kind: "unsupported",
            ruleId: "cli.flag-missing",
            identity: bin,
            reason: "Unsupported CLI argument syntax.",
          },
          span,
        );
        return true;
      }
      const names = new Set<string>();
      for (const token of tokens) {
        if (token === "--") break;
        const flag = /^(--[\w-]+)(?:=|$)/.exec(token)?.[1];
        if (flag) names.add(flag);
      }
      for (const flag of names) add({ kind: "flag", bin, flag }, span);
      return names.size > 0;
    };
    if (historical) {
      if (
        node.type === "code" ||
        node.type === "mdxjsEsm" ||
        (node.type === "inlineCode" && command(node.value))
      )
        add({
          kind: "unsupported",
          ruleId: "script.missing",
          identity: "history",
          reason: "Historical example skipped.",
        });
      return;
    }
    if (node.type === "link" || node.type === "linkReference") {
      const url =
        node.type === "link" ? node.url : definitions.get(node.identifier)?.url;
      if (url && !/^(?:\/\/|[a-z][a-z0-9+.-]*:)/i.test(url)) {
        const [raw, ...parts] = url.split("#");
        const target = raw!.split("?")[0]!;
        const fragment = parts.join("#");
        if (target) add({ kind: "file-link", target });
        if (fragment) add({ kind: "file-link", target, fragment });
      }
    }
    if (node.type === "mdxjsEsm") {
      const offset = from.offset;
      imports(
        node.value,
        ts.ScriptKind.JS,
        (start, end) => positions.span(offset + start, offset + end),
        add,
      );
    }
    if (
      node.type === "inlineCode" &&
      /^(?:\.\/)?(?:[\w.-]+\/)+[\w.-]+\.[\w-]+$/.test(node.value)
    ) {
      const target = node.value.replace(/^\.\//, "");
      if (safePath(target)) add({ kind: "file-link", mode: "path", target });
    }
    if (node.type === "inlineCode" && inline) {
      const data = command(node.value);
      if (data) add(data);
      else flags(node.value);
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
      let cwd: string | undefined;
      for (const line of lines) {
        const offset = start;
        start += line.length + 1;
        if (!line.trim() || line.trimStart().startsWith("#")) continue;
        if (/["'`#].*&&/.test(line)) return skip("Ambiguous shell chain.");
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
          if (!input) return skip("Incomplete shell chain.");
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
            cwd = ".";
            continue;
          }
          const move = /^cd\s+(?:\.\/)?([\w.-]+(?:\/[\w.-]+)*)\/?$/.exec(input);
          if (move && !previous) {
            const next = posix.join(cwd ?? ".", move[1]!);
            if (safePath(next) && packageDirectory(next)) {
              cwd = next;
              continue;
            }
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
              cwd && data.kind === "script" && !data.explicitCwd
                ? { ...data, explicitCwd: cwd }
                : data,
              span,
            );
          else if (!flags(input, span))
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
    imports(node.value, kind, snippetSpan, add);
  });
  return claims;
}

function imports(
  value: string,
  kind: ts.ScriptKind,
  snippetSpan: (start: number, end: number) => Span,
  emit: (data: ClaimData, span?: Span) => void,
) {
  let found = false;
  const add = (data: ClaimData, span?: Span) => {
    found = true;
    emit(data, span);
  };
  const virtual = ts.createSourceFile(
    "snippet",
    value,
    ts.ScriptTarget.Latest,
    true,
    kind,
  );
  const syntax = ts.transpileModule(value, {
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
        importClaim(token, token.text, clause.isTypeOnly || element.isTypeOnly);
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
  if (!found)
    add({
      kind: "unsupported",
      ruleId: "api.export-removed",
      identity: "no-import",
      reason: "No supported static imports in code block.",
    });
}
