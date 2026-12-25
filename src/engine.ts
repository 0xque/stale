import type { IncrementalScan } from "./incremental.js";
import { literalYaml, object, parsedJson } from "./data.js";
import { contractIndex } from "./contracts.js";
import { snippetIndex, validRange } from "./snippets.js";
import { binaries, inventory } from "./flags.js";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { parse, type ParseError } from "jsonc-parser";
import picomatch from "picomatch";
import { linkPath } from "./links.js";
import { emptyCoverage } from "./coverage.js";
import { extract, type Claim, type Span } from "./documents.js";
import { inspectExports, isSource, type ExportGraph } from "./compiler.js";
import { type Policy, type RuleId, ruleInfo } from "./policy.js";
import {
  generatedPath,
  order,
  protectedPath,
  safePath,
  type Snapshot,
} from "./snapshot.js";

type Evidence = {
  snapshot: string;
  path?: string;
  line?: number;
  detail: string;
};
export type Evaluation = {
  state: "valid" | "invalid" | "unchecked";
  evidence: Evidence[];
  message: string;
  ruleId?: RuleId;
  replacement?: string;
  location?: Span;
  dependencies?: readonly string[];
};

type Lifecycle =
  "current" | "introduced" | "regression" | "existing" | "unknown";
type Result = {
  claim: Claim;
  ruleId: RuleId;
  key: string;
  result: Evaluation;
  severity: "error" | "warning";
};
export type Finding = {
  ruleId: RuleId;
  fingerprint: string;
  claim: Omit<Claim, "anchor" | "internal">;
  classification: "confirmed" | "review" | "unchecked";
  lifecycle: Lifecycle;
  severity: "error" | "warning" | "info";
  message: string;
  before?: Evidence[];
  after: Evidence[];
  fix?: string;
};
const fileIn = (directory: string, filename: string) =>
  directory === "." ? filename : directory + "/" + filename;

function identity(claim: Claim, scope: string, target: string) {
  return JSON.stringify([1, claim.span.path, claim.kind, scope, target]);
}

function manifestIndex(snapshot: Snapshot, policy: Policy) {
  const candidates = snapshot.files.filter(
    (path) => posix.basename(path) === "package.json" && !generatedPath(path),
  );
  const raw = new Map<string, Record<string, unknown> | undefined>();
  const manifest = (directory: string) => {
    if (!raw.has(directory))
      raw.set(
        directory,
        parsedJson(snapshot.read(fileIn(directory, "package.json"))),
      );
    return raw.get(directory);
  };
  const root = manifest(".");
  const pnpm = snapshot.read("pnpm-workspace.yaml");
  const pnpmData = pnpm !== undefined ? literalYaml(pnpm)?.value : undefined;
  const setting = snapshot.entries.has("pnpm-workspace.yaml")
    ? object(pnpmData)
      ? (pnpmData.packages ?? root?.workspaces)
      : null
    : root?.workspaces;
  const patterns: unknown = object(setting) ? setting.packages : setting;
  const usable =
    Array.isArray(patterns) &&
    patterns.length <= 100 &&
    patterns.every(
      (pattern) =>
        typeof pattern === "string" &&
        pattern.length > 0 &&
        pattern.length <= 256 &&
        !/^[!/.]|[\\\u0000-\u001f:{}()]/.test(pattern) &&
        !pattern.split("/").includes(".."),
    );
  const matches =
    usable && patterns.length
      ? picomatch(
          patterns.map((pattern: string) => pattern.replace(/\/$/, "")),
          { nonegate: true, noext: true, nobrace: true },
        )
      : () => false;
  const declaredWorkspaces = candidates
    .map(posix.dirname)
    .filter((directory) => directory !== "." && matches(directory));
  const workspaces = [
    ...new Set([
      ...declaredWorkspaces,
      ...policy.workspaceScopes
        .map((scope) => scope.workspace)
        .filter((directory) => directory !== "."),
    ]),
  ];
  snapshot.preload(
    workspaces.map((directory) => fileIn(directory, "package.json")),
  );
  const packages = new Map<string, string[]>();
  let incomplete =
    (snapshot.lookup("package.json") !== "absent" && !root) ||
    (setting !== undefined && !usable);
  for (const directory of [".", ...workspaces]) {
    const data = manifest(directory);
    if (!data) {
      if (directory !== ".") incomplete = true;
      continue;
    }
    if (data.name === undefined) continue;
    if (typeof data.name !== "string") {
      incomplete = true;
      continue;
    }
    packages.set(data.name, [...(packages.get(data.name) ?? []), directory]);
  }
  return {
    fallbackScripts: new Set(
      [".", ...workspaces].flatMap((dir) => {
        const scripts = manifest(dir)?.scripts;
        return object(scripts)
          ? Object.keys(scripts).filter(
              (key) => typeof scripts[key] === "string",
            )
          : [];
      }),
    ),
    manifest,
    packages,
    workspaceDeclared: setting !== undefined,
    incomplete,
    rootAmbiguous: setting !== undefined && (!usable || patterns.length > 0),
  };
}

export type Manifests = ReturnType<typeof manifestIndex>;

function entryPoint(manifest: Record<string, unknown>, subpath: string) {
  let target: unknown;
  if (Object.hasOwn(manifest, "exports")) {
    target = manifest.exports;
    if (object(target)) {
      const keys = Object.keys(target);
      if (keys.some((key) => key.startsWith("."))) {
        if (keys.some((key) => !key.startsWith("."))) return undefined;
        target = Object.hasOwn(target, subpath) ? target[subpath] : undefined;
      } else if (subpath !== ".") return undefined;
    } else if (subpath !== ".") return undefined;

    // Node's condition order matters. Custom conditions and nested branches can change the result.
    if (object(target)) {
      const names = Object.keys(target);
      if (names.some((key) => !["import", "require", "default"].includes(key)))
        return undefined;
      const chosen = names.find((key) => key === "import" || key === "default");
      target = chosen ? target[chosen] : undefined;
    }
    if (typeof target !== "string" || !target.startsWith("./"))
      return undefined;
  } else {
    if (subpath !== "." || typeof manifest.main !== "string") return undefined;
    target = manifest.main;
  }
  const local =
    typeof target === "string" ? target.replace(/^\.\//, "") : undefined;
  return local && safePath(local) && !local.includes("*") && isSource(local)
    ? local
    : undefined;
}

function compilerConfigSupported(snapshot: Snapshot, path: string) {
  const visited = new Set<string>();
  const read = (configPath: string): boolean => {
    if (
      visited.has(configPath) ||
      visited.size >= 8 ||
      !safePath(configPath) ||
      protectedPath(configPath)
    )
      return false;
    visited.add(configPath);
    const text = snapshot.read(configPath);
    if (text === undefined) return false;
    const errors: ParseError[] = [];
    const config: unknown = parse(text.replace(/^\uFEFF/, ""), errors, {
      allowTrailingComma: true,
    });
    if (errors.length || !object(config) || config.references !== undefined)
      return false;
    if (config.extends !== undefined) {
      if (
        typeof config.extends !== "string" ||
        !/^\.\.?\//.test(config.extends)
      )
        return false;
      const parent = posix.join(posix.dirname(configPath), config.extends);
      if (!read(parent.endsWith(".json") ? parent : parent + ".json"))
        return false;
    }
    const options = config.compilerOptions;
    if (options === undefined) return true;
    if (!object(options)) return false;
    return Object.entries(options).every(([key, value]) => {
      if (key === "moduleResolution")
        return typeof value === "string" && value.toLowerCase() === "bundler";
      if (key === "module")
        return (
          typeof value === "string" &&
          ["esnext", "preserve"].includes(value.toLowerCase())
        );
      return (
        /^(?:target|lib|strict|noEmit|noImplicitAny|strictNullChecks|skipLibCheck|declaration|declarationMap|sourceMap|outDir|rootDir|forceConsistentCasingInFileNames|verbatimModuleSyntax|isolatedModules|jsx|allowJs|checkJs|esModuleInterop|allowSyntheticDefaultImports|noUncheckedIndexedAccess|exactOptionalPropertyTypes|noUnusedLocals|noUnusedParameters|noFallthroughCasesInSwitch)$/.test(
          key,
        ) &&
        (typeof value === "string" ||
          typeof value === "boolean" ||
          (key === "lib" &&
            Array.isArray(value) &&
            value.every((name) => typeof name === "string")))
      );
    });
  };
  for (
    let directory = posix.dirname(path);
    ;
    directory = posix.dirname(directory)
  ) {
    const config = fileIn(directory, "tsconfig.json");
    if (snapshot.lookup(config) !== "absent") return read(config);
    if (directory === ".") return true;
  }
}

function rule(claim: Claim): RuleId {
  switch (claim.kind) {
    case "snippet":
      return claim.region
        ? "snippet.region-missing"
        : "snippet.line-range-invalid";
    case "contract":
    case "unsupported":
      return claim.ruleId;
    case "flag":
      return "cli.flag-missing";
    case "script":
      return "script.missing";
    case "import":
      return claim.arity === undefined
        ? "api.export-removed"
        : "api.signature-changed";
    case "file-link":
      if (claim.mode === "image") return "file.image-missing";
      if (claim.mode === "nav") return "nav.page-missing";
      if (claim.mode === "path") return "file.path-removed";
      return claim.fragment ? "heading.missing" : "file.link-missing";
  }
}

export function analyze(
  snapshot: Snapshot,
  policy: Policy,
  selected: RuleId[],
  base?: Snapshot,
  cache?: IncrementalScan,
) {
  const eligible = snapshot.files.filter(
    (path) => !generatedPath(path) && policy.docs(path),
  );
  const documents = eligible.filter((path) => snapshot.isRegular(path));
  const unavailableDocs = new Set(
    eligible.filter((path) => !snapshot.isRegular(path)),
  );
  const coverage = emptyCoverage();
  coverage.documents = documents.length;
  coverage.skippedDocuments = eligible.length - documents.length;
  const results: Result[] = [];
  snapshot.preload(documents);
  const headings = new Map<string, Set<string>>();
  const bins = binaries(parsedJson(snapshot.read("package.json")));
  const oldBins = base
    ? binaries(parsedJson(base.read("package.json")))
    : new Map<string, string>();
  const names = new Set([...bins.keys(), ...oldBins.keys()]);
  const current = inventory(snapshot, bins);
  const previous = base && inventory(base, oldBins);
  const claims = documents.flatMap((path) => {
    const text = snapshot.read(path);
    if (
      text === undefined ||
      text.startsWith("version https://git-lfs.github.com/spec/v1\n")
    ) {
      throw new Error(
        "Required Markdown content is unavailable, undecodable, or exceeds the file limit.",
      );
    }
    const parse = () =>
      extract(path, text, policy.inline, headings, names, (dir) =>
        snapshot.isRegular(fileIn(dir, "package.json")),
      );
    return cache ? cache.parse(path, text, headings, parse) : parse();
  });
  if (claims.length > 100_000)
    throw new Error("Documentation claim limit exceeded.");
  const enabled = (id: RuleId) =>
    selected.includes(id) && policy.rules[id] !== "off";
  const manifests = claims.some(
    (claim) =>
      claim.kind === "contract" ||
      ((claim.kind === "script" || claim.kind === "import") &&
        enabled(rule(claim))),
  )
    ? manifestIndex(snapshot, policy)
    : undefined;
  const graphs = new Map<string, ExportGraph>();
  let sources: Map<string, string> | undefined;
  const graphFor = (entry: string) => {
    const cached = graphs.get(entry);
    if (cached) return cached;
    if (!sources) {
      const candidates = snapshot.files.filter((path) => isSource(path));
      snapshot.preload(candidates);
      sources = new Map<string, string>();
      for (const path of candidates) {
        const data = snapshot.read(path);
        if (data !== undefined) sources.set(path, data);
      }
    }
    if (graphs.size >= 256) throw new Error("Compiler graph limit exceeded.");
    const graph = inspectExports(entry, sources);
    graphs.set(entry, graph);
    return graph;
  };
  const evidence = (
    detail: string,
    path?: string,
    line?: number,
  ): Evidence => ({
    snapshot: snapshot.id,
    detail,
    ...(path ? { path } : {}),
    ...(line !== undefined ? { line } : {}),
  });
  const unchecked = (message: string, path?: string): Evaluation => ({
    state: "unchecked",
    message,
    evidence: path ? [evidence(message, path)] : [],
  });
  const evaluateContract =
    manifests &&
    contractIndex(
      snapshot,
      manifests,
      base ? manifestIndex(base, policy) : undefined,
      bins,
      oldBins,
      current,
      previous,
    );
  const snippets = snippetIndex(snapshot);
  let byCase: Map<string, string | undefined> | undefined;
  function uniqueCase(path: string) {
    if (!byCase) {
      byCase = new Map();
      for (const file of snapshot.files) {
        if (!snapshot.isRegular(file) || generatedPath(file)) continue;
        const key = file.toLowerCase();
        byCase.set(key, byCase.has(key) ? undefined : file);
      }
    }
    return byCase.get(path.toLowerCase());
  }
  const evaluate = (claim: Claim): [string, Evaluation] | undefined => {
    if (claim.kind === "contract") {
      const result = evaluateContract!(claim);
      if (!result) return;
      return [
        identity(
          claim,
          claim.ruleId,
          JSON.stringify([claim.subject, claim.scope, claim.internal?.cwd]),
        ),
        result,
      ];
    }
    if (claim.kind === "unsupported")
      return [identity(claim, "", claim.identity), unchecked(claim.reason)];
    if (claim.kind === "snippet") {
      const { target, region, range, include } = claim;
      const key = identity(
        claim,
        target,
        JSON.stringify([region, range, include]),
      );
      if (snapshot.lookup(target) === "absent") return;
      const index = snippets(target);
      if (!index)
        return [key, unchecked("Snippet source unavailable.", target)];
      const line = region ? index.regions.get(region) : undefined;
      const valid = region
        ? line !== undefined
        : validRange(range!, index.lines, include);
      if (valid === undefined)
        return [key, unchecked("Unsupported snippet range.", target)];
      const message = region
        ? "Region " +
          region +
          (valid ? " exists" : " is missing") +
          " in " +
          target +
          "."
        : "Range " +
          range +
          (valid ? " fits " : " exceeds ") +
          target +
          " (" +
          index.lines +
          " lines).";
      return [
        key,
        {
          state: valid ? "valid" : "invalid",
          message,
          evidence: [evidence(message, target, line)],
        },
      ];
    }
    if (claim.kind === "flag") {
      const { bin, flag } = claim;
      const key = identity(claim, bin, flag);
      const path = bins.get(bin);
      const now = current(bin);
      if (!now)
        return [
          key,
          unchecked("Unsupported or dynamic CLI parser for " + bin + ".", path),
        ];
      if (now.flags.has(flag))
        return [
          key,
          {
            state: "valid",
            message: "Flag declared.",
            evidence: [evidence(flag + " declared", path)],
          },
        ];
      const old = previous?.(bin);
      if (!old || old.parser !== now.parser || !old.flags.has(flag))
        return [
          key,
          unchecked(
            "No matching static CLI flag declaration in the Git base.",
            path,
          ),
        ];
      return [
        key,
        {
          state: "invalid",
          message: bin + " no longer declares " + flag + ".",
          evidence: [evidence(flag + " absent", path)],
        },
      ];
    }
    if (claim.kind === "file-link") {
      const { target: raw, fragment, mode } = claim;
      const document = claim.span.path;
      const absolute = raw.startsWith("/");
      const target =
        mode === "path" || mode === "snippet"
          ? raw
          : !raw
            ? document
            : linkPath(
                absolute ? "index.md" : document,
                absolute ? raw.slice(1) : raw,
              );
      const key = identity(
        claim,
        JSON.stringify([mode, fragment]),
        target ?? raw,
      );
      const unknown = (message: string): [string, Evaluation] => [
        key,
        unchecked(message, target),
      ];
      if (!target)
        return unknown(
          "Link path escapes the repository or has ambiguous encoding.",
        );
      const routes = mode
        ? new Set<string>()
        : new Set(
            policy.siteRoutes
              .filter(
                (route) => route.route === target && route.matches(document),
              )
              .map((route) => route.source),
          );
      if (routes.size > 1) return unknown("Site route mappings disagree.");
      const [source] = routes;
      const verdict = (
        valid: boolean,
        message: string,
        path: string,
      ): [string, Evaluation] => [
        key,
        {
          state: valid ? "valid" : "invalid",
          message,
          evidence: [
            evidence(
              message.startsWith("Heading") || mode
                ? message
                : source
                  ? "mapped source " +
                    (valid ? "present" : "absent") +
                    " for " +
                    target
                  : "local target " + (valid ? "present" : "absent"),
              path,
            ),
          ],
        },
      ];
      if (mode === "path") {
        if (snapshot.isRegular(target))
          return verdict(true, "Repository file present.", target);
        if (snapshot.lookup(target) !== "absent" || !base?.isRegular(target))
          return unknown("No Git-proven removal of this repository path.");
        return verdict(
          false,
          "Repository file " + target + " was removed.",
          target,
        );
      }
      if (mode === "nav") {
        const local = linkPath(document, raw.replace(/^\//, ""));
        if (!local) return unknown("Unsupported navigation path.");
        const candidates = /\.mdx?$/i.test(local)
          ? [local]
          : [".md", ".mdx", "/index.md", "/index.mdx"].map(
              (ext) => local + ext,
            );
        const page = candidates.find((path) => snapshot.isRegular(path));
        if (page) return verdict(true, "Navigation page present.", page);
        if (
          candidates.some((path) => snapshot.lookup(path) !== "absent") ||
          (posix.basename(document).endsWith("meta.json") &&
            snapshot.lookup(local) === "present")
        )
          return unknown("Navigation folder or unavailable source.");
        return verdict(false, "Navigation page " + raw + " is missing.", local);
      }
      if (absolute && !source)
        return unknown("Root-relative URL has no site mapping.");
      let path = source ?? target;
      if (
        !mode &&
        !source &&
        !posix.extname(target) &&
        !snapshot.isRegular(target) &&
        snapshot.lookup(target) !== "unknown"
      ) {
        const pages = [".md", ".mdx", "/index.md", "/index.mdx"].map(
          (ext) => target + ext,
        );
        const matches = pages.filter((page) => snapshot.isRegular(page));
        if (matches.length > 1 && fragment)
          return unknown("Multiple clean URL sources.");
        if (matches.length) path = matches[0]!;
        else if (pages.some((page) => snapshot.lookup(page) === "unknown"))
          return unknown("Clean URL source unavailable.");
      }
      const fact = snapshot.lookup(path);
      if (
        fact === "unknown" ||
        (source && fact === "present" && !snapshot.isRegular(path))
      )
        return unknown("Link target is outside the authoritative file index.");
      if (fact === "absent" && fragment) return;
      if (fact === "absent" && !source && mode !== "snippet") {
        const replacement = uniqueCase(path);
        if (replacement && replacement !== path)
          return [
            key,
            {
              state: "invalid",
              ruleId: "file.case-mismatch",
              replacement,
              message:
                "Path " + path + " differs in case from " + replacement + ".",
              evidence: [evidence("Exact spelling in snapshot", replacement)],
            },
          ];
      }
      if (mode === "image" && fact === "present" && !snapshot.isRegular(path))
        return unknown("Image is not a regular file.");
      if (fact === "absent")
        return verdict(
          false,
          source
            ? "Site route " + target + " maps to missing source " + source + "."
            : (mode === "image" ? "Image target " : "Local link target ") +
                target +
                " is missing.",
          path,
        );
      if (fragment) {
        // A fragment on a PDF, text file or source link is not a Markdown heading.
        if (posix.extname(path) && !/\.mdx?$/i.test(path)) return;
        const ids = headings.get(path);
        if (!ids) return unknown("Heading inventory unavailable.");
        let id;
        try {
          id = decodeURIComponent(fragment);
        } catch {
          return unknown("Malformed fragment encoding.");
        }
        if (!ids.has(id) && ids.has("\0"))
          return unknown("Dynamic heading or HTML identifier.");
        return verdict(
          ids.has(id),
          ids.has(id)
            ? "Heading exists."
            : "Heading #" + id + " is missing in " + path + ".",
          path,
        );
      }
      return verdict(
        true,
        source ? "Mapped site route source exists." : "Link target exists.",
        path,
      );
    }
    if (claim.kind === "script") {
      const scopes = new Set(
        policy.workspaceScopes
          .filter((scope) => scope.matches(claim.span.path))
          .map((scope) => scope.workspace),
      );
      let directory: string | undefined = claim.explicitCwd;
      if (!directory && scopes.size === 1) directory = [...scopes][0];
      if (!directory && scopes.size === 0) {
        for (
          let folder = posix.dirname(claim.span.path);
          ;
          folder = posix.dirname(folder)
        ) {
          if (snapshot.lookup(fileIn(folder, "package.json")) !== "absent") {
            if (folder !== "." || !manifests!.rootAmbiguous) directory = folder;
            break;
          }
          if (folder === ".") break;
        }
      }
      const key = identity(
        claim,
        claim.explicitCwd ?? (scopes.size === 1 ? [...scopes][0]! : ""),
        claim.script,
      );
      if (!directory)
        return [
          key,
          unchecked("npm workspace context is missing or ambiguous."),
        ];
      const manifestPath = fileIn(directory, "package.json");
      const data = manifests!.manifest(directory);
      if (
        !data ||
        (data.scripts !== undefined &&
          (!object(data.scripts) ||
            Object.values(data.scripts).some(
              (value) => typeof value !== "string",
            )))
      ) {
        return [
          key,
          unchecked(
            "Workspace manifest or scripts object is unavailable or malformed.",
            manifestPath,
          ),
        ];
      }
      // Explicit npm run in a named package resolves against that package.
      // A sibling with the same script cannot supply the missing command.
      const rootScripts = manifests!.manifest(".")?.scripts;
      const localNpm =
        /^npm\s+run(?:-script)?\s/.test(claim.command) &&
        typeof data.name === "string" &&
        manifests!.packages.get(data.name)?.length === 1 &&
        !(object(rootScripts) && Object.hasOwn(rootScripts, claim.script));
      if (
        directory !== "." &&
        !localNpm &&
        !claim.explicitCwd &&
        !scopes.size &&
        !(object(data.scripts) && Object.hasOwn(data.scripts, claim.script)) &&
        manifests!.fallbackScripts.has(claim.script)
      )
        return [
          key,
          unchecked(
            "Script declared at root or in a workspace. Working directory is ambiguous.",
            manifestPath,
          ),
        ];
      if (
        claim.script === "start" &&
        snapshot.lookup(fileIn(directory, "server.js")) !== "absent" &&
        !(object(data.scripts) && Object.hasOwn(data.scripts, "start"))
      ) {
        return [
          key,
          unchecked("npm may supply an implicit start script.", manifestPath),
        ];
      }
      return [
        key,
        object(data.scripts) && Object.hasOwn(data.scripts, claim.script)
          ? {
              state: "valid",
              message: "Package script is declared.",
              evidence: [evidence("script declared", manifestPath)],
            }
          : {
              state: "invalid",
              message: claim.command + " refers to an undeclared script.",
              evidence: [evidence("script absent", manifestPath)],
            },
      ];
    }

    const key = identity(
      claim,
      claim.namespace,
      JSON.stringify([
        claim.specifier,
        claim.exportedName,
        ...(claim.arity === undefined ? [] : [claim.arity]),
      ]),
    );
    const specifier = /^((?:@[\w.-]+\/)?[\w.-]+)(?:\/(.+))?$/.exec(
      claim.specifier,
    );
    if (
      !specifier?.[1] ||
      specifier[1].startsWith(".") ||
      (specifier[2] && !safePath(specifier[2]))
    ) {
      return [
        key,
        unchecked(
          "Import is outside the supported local package specifier syntax.",
        ),
      ];
    }
    const packageName = specifier[1];
    const subpath = specifier[2] ? "./" + specifier[2] : ".";
    const packages = manifests!.packages.get(packageName);
    if (manifests!.incomplete || packages?.length !== 1) {
      return [
        key,
        unchecked(
          "Import does not resolve to a unique package in the local workspace inventory.",
        ),
      ];
    }
    const directory = packages[0]!;
    const data = manifests!.manifest(directory)!;
    const mapping = policy.entrypoints.find(
      (candidate) =>
        candidate.package === packageName && candidate.subpath === subpath,
    );
    const local = entryPoint(data, subpath);
    const entry =
      mapping?.source ?? (local ? fileIn(directory, local) : undefined);
    if (
      !entry ||
      !isSource(entry) ||
      (/\.jsx?$/.test(entry) && data.type !== "module" && !mapping)
    ) {
      return [
        key,
        unchecked(
          "Public import entry or its module mode is unsupported.",
          fileIn(directory, "package.json"),
        ),
      ];
    }
    if (protectedPath(entry) || !compilerConfigSupported(snapshot, entry)) {
      return [
        key,
        unchecked(
          "Source entry uses an unsupported or unavailable TypeScript configuration.",
          entry,
        ),
      ];
    }
    const graph = graphFor(entry);
    if (graph.state === "unknown") return [key, unchecked(graph.reason, entry)];
    const found = graph.names.get(claim.exportedName);
    const context = mapping ? " (configured source)" : "";
    if (claim.arity !== undefined) {
      if (!found?.value) return;
      const sig = found.signature;
      if (!sig)
        return [
          key,
          unchecked("Call signature is not statically resolvable.", found.path),
        ];
      const valid =
        claim.arity >= sig.min &&
        (sig.max === undefined || claim.arity <= sig.max);
      const expected =
        sig.max === undefined
          ? "at least " + sig.min
          : sig.min === sig.max
            ? String(sig.min)
            : sig.min + " to " + sig.max;
      const message =
        claim.exportedName +
        " expects " +
        expected +
        " argument" +
        (expected === "1" ? "" : "s") +
        ". The example passes " +
        claim.arity +
        ".";
      return [
        key,
        {
          state: valid ? "valid" : "invalid",
          message,
          evidence: [evidence(message, sig.path, sig.line)],
          dependencies: graph.dependencies,
        },
      ];
    }
    if (found && claim.namespace === "unknown" && !found.value) {
      return [
        key,
        unchecked(
          "The export is type-only and the example does not establish a namespace.",
          entry,
        ),
      ];
    }
    if (found?.[claim.namespace === "type" ? "type" : "value"]) {
      return [
        key,
        {
          state: "valid",
          message: "Named export is available.",
          dependencies: graph.dependencies,
          evidence: [
            evidence("named export present" + context, found.path, found.line),
            ...(entry !== found.path && entry !== found.implementation?.path
              ? [evidence("public entry point", entry)]
              : []),
            ...(found.implementation
              ? [
                  evidence(
                    "source declaration",
                    found.implementation.path,
                    found.implementation.line,
                  ),
                ]
              : []),
          ],
        },
      ];
    }
    return [
      key,
      {
        state: "invalid",
        message:
          claim.exportedName + " is not exported by " + claim.specifier + ".",
        evidence: [evidence("export absent" + context, entry)],
      },
    ];
  };
  for (const claim of claims) {
    const defaultRule = rule(claim);
    if (
      !enabled(defaultRule) &&
      !(claim.kind === "file-link" && enabled("file.case-mismatch")) &&
      !(defaultRule === "api.endpoint-removed" && enabled("api.method-changed"))
    )
      continue;
    const evaluated = cache
      ? cache.evaluate(claim, () => evaluate(claim))
      : evaluate(claim);
    if (!evaluated) continue;
    const [key, result] = evaluated;
    const ruleId = result.ruleId ?? defaultRule;
    if (!enabled(ruleId)) continue;
    coverage.claims++;
    const count = coverage.rules[ruleId];
    count.claims++;
    if (result.state === "unchecked") {
      count.unchecked++;
      coverage.unchecked++;
    } else count[result.state === "valid" ? "valid" : "confirmed"]++;
    results.push({
      claim: result.location ? { ...claim, span: result.location } : claim,
      key,
      result,
      ruleId,
      severity: policy.rules[ruleId] === "warning" ? "warning" : "error",
    });
  }
  snapshot.verify();
  const id = snapshot.contentId();
  for (const { result } of results)
    for (const item of result.evidence) item.snapshot = id;
  return {
    meta: { ...snapshot.meta, id },
    coverage,
    results,
    unavailableDocs,
    headings,
  };
}

type Analysis = ReturnType<typeof analyze>;

export type Reference = {
  id: string;
  span: Span;
  ruleId: RuleId;
  state: Evaluation["state"];
  message: string;
  evidence: Evidence[];
};

export function references(analysis: Analysis): Reference[] {
  return analysis.results.map(({ ruleId, key, claim, result }) => ({
    id: createHash("sha256").update(key).digest("hex"),
    ruleId,
    span: claim.span,
    state: result.state,
    message: result.message,
    evidence: result.evidence,
  }));
}

export function compare(
  head: Analysis,
  base?: Analysis,
  onSuppressed?: () => void,
) {
  const buckets = (items: Result[]) => {
    const groups = new Map<string, Result[]>();
    for (const item of items) {
      const group = groups.get(item.key);
      if (group) group.push(item);
      else groups.set(item.key, [item]);
    }
    return groups;
  };
  const headGroups = buckets(head.results);
  const baseGroups = buckets(base?.results ?? []);
  const findings: Finding[] = [];
  for (const [key, group] of headGroups) {
    const previous = baseGroups.get(key) ?? [];
    const indexAnchors = (items: Result[]) => {
      const anchors = new Map<string, Result[]>();
      for (const item of items) {
        const group = anchors.get(item.claim.anchor);
        if (group) group.push(item);
        else anchors.set(item.claim.anchor, [item]);
      }
      return anchors;
    };
    const oldAnchors = indexAnchors(previous);
    const newAnchors = indexAnchors(group);
    for (const [index, item] of group.entries()) {
      const { claim, result, ruleId, severity } = item;
      if (result.state === "valid") continue;
      const exact = oldAnchors.get(claim.anchor);
      const match =
        group.length === 1 && previous.length === 1
          ? previous[0]
          : exact?.length === 1 && newAnchors.get(claim.anchor)?.length === 1
            ? exact[0]
            : undefined;
      let lifecycle: Lifecycle = "current";
      if (base) {
        if (result.state === "unchecked") lifecycle = "unknown";
        else if (!previous.length && !base.unavailableDocs.has(claim.span.path))
          lifecycle = "introduced";
        else if (match?.result.state === "valid") lifecycle = "regression";
        else if (match?.result.state === "invalid") lifecycle = "existing";
        else lifecycle = "unknown";
      }
      const { anchor, internal, ...publicClaim } = claim;
      if (
        result.state === "invalid" &&
        internal?.ignore === ruleId &&
        (!base || match?.claim.internal?.ignore === ruleId)
      ) {
        onSuppressed?.();
        continue;
      }
      const message =
        ruleId === "api.export-removed" &&
        lifecycle === "regression" &&
        claim.kind === "import"
          ? claim.exportedName +
            " is no longer exported by " +
            claim.specifier +
            "."
          : result.message;
      findings.push({
        ruleId,
        claim: publicClaim,
        lifecycle,
        message,
        fingerprint: createHash("sha256")
          .update(
            JSON.stringify([
              key,
              group.length > 1 ? anchor : "",
              group.length > 1 ? index : 0,
            ]),
          )
          .digest("hex"),
        classification:
          result.state === "unchecked"
            ? "unchecked"
            : lifecycle === "unknown"
              ? "review"
              : "confirmed",
        severity:
          result.state === "unchecked"
            ? "info"
            : lifecycle === "unknown"
              ? "warning"
              : severity,
        ...(match ? { before: match.result.evidence } : {}),
        after: result.evidence,
        ...(result.state === "invalid" ? { fix: ruleInfo[ruleId].fix } : {}),
      });
    }
  }
  return findings.sort(
    (a, b) =>
      order(a.claim.span.path, b.claim.span.path) ||
      a.claim.span.startOffset - b.claim.span.startOffset ||
      order(a.ruleId, b.ruleId) ||
      order(a.fingerprint, b.fingerprint),
  );
}

export type { Analysis, Evidence, Span };
