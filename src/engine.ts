import { createHash } from "node:crypto";
import { posix } from "node:path";
import { parse, type ParseError } from "jsonc-parser";
import picomatch from "picomatch";
import { extract, linkPath, type Claim, type Span } from "./documents.js";
import { inspectExports, isSource, type ExportGraph } from "./compiler.js";
import { type Policy, type RuleId, ruleIds, ruleInfo } from "./policy.js";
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
type Evaluation =
  | { state: "valid" | "invalid"; evidence: Evidence[]; message: string }
  | { state: "unchecked"; evidence: Evidence[]; message: string };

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
  claim: Omit<Claim, "anchor">;
  classification: "confirmed" | "review" | "unchecked";
  lifecycle: Lifecycle;
  severity: "error" | "warning" | "info";
  message: string;
  before?: Evidence[];
  after: Evidence[];
  fix?: string;
};
type RuleCounts = {
  claims: number;
  unchecked: number;
  valid: number;
  confirmed: number;
};
export const emptyCoverage = () => ({
  documents: 0,
  skippedDocuments: 0,
  claims: 0,
  unchecked: 0,
  rules: Object.fromEntries(
    ruleIds.map((id) => [
      id,
      { claims: 0, unchecked: 0, valid: 0, confirmed: 0 },
    ]),
  ) as Record<RuleId, RuleCounts>,
});

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const fileIn = (directory: string, filename: string) =>
  directory === "." ? filename : directory + "/" + filename;

function identity(claim: Claim, scope: string, target: string) {
  return JSON.stringify([1, claim.span.path, claim.kind, scope, target]);
}

function parsedJson(text: string | undefined) {
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
    return object(value) ? value : undefined;
  } catch {
    return undefined;
  }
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
  const setting = root?.workspaces;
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
    manifest,
    packages,
    incomplete,
    rootAmbiguous: setting !== undefined && (!usable || patterns.length > 0),
  };
}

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

const rule = (claim: Claim): RuleId =>
  claim.kind === "unsupported"
    ? claim.ruleId
    : (
        {
          "file-link": "file.link-missing",
          script: "script.missing",
          import: "api.export-removed",
        } as const
      )[claim.kind];

export function analyze(
  snapshot: Snapshot,
  policy: Policy,
  selected: RuleId[],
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
  const origin = snapshot.repositoryOrigin();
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
    return extract(path, text, policy.inline, origin);
  });
  if (claims.length > 100_000)
    throw new Error("Documentation claim limit exceeded.");
  const enabled = (id: RuleId) =>
    selected.includes(id) && policy.rules[id] !== "off";
  const manifests = claims.some(
    (claim) =>
      (claim.kind === "script" || claim.kind === "import") &&
      enabled(rule(claim)),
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
  const evaluate = (claim: Claim): [string, Evaluation] => {
    if (claim.kind === "unsupported")
      return [identity(claim, "", claim.identity), unchecked(claim.reason)];
    if (claim.kind === "file-link") {
      const target = linkPath(claim.span.path, claim.target);
      const key = identity(claim, "", target ?? claim.target);
      if (target === undefined)
        return [
          key,
          unchecked(
            "Link path escapes the repository or has ambiguous encoding.",
          ),
        ];
      const routeSources = new Set(
        policy.siteRoutes
          .filter(
            (route) => route.route === target && route.matches(claim.span.path),
          )
          .map((route) => route.source),
      );
      if (routeSources.size > 1)
        return [key, unchecked("Site route mappings disagree.", target)];
      const [source] = routeSources;
      if (source) {
        const fact = snapshot.lookup(source);
        if (fact === "unknown")
          return [
            key,
            unchecked(
              "Mapped site route source is outside the authoritative file index.",
              source,
            ),
          ];
        if (fact === "present" && !snapshot.isRegular(source))
          return [
            key,
            unchecked(
              "Mapped site route source does not name a regular file.",
              source,
            ),
          ];
        return [
          key,
          fact === "present"
            ? {
                state: "valid",
                message: "Mapped site route source exists.",
                evidence: [
                  evidence("mapped source present for " + target, source),
                ],
              }
            : {
                state: "invalid",
                message:
                  "Site route " +
                  target +
                  " maps to missing source " +
                  source +
                  ".",
                evidence: [
                  evidence("mapped source absent for " + target, source),
                ],
              },
        ];
      }
      const fact = snapshot.lookup(target);
      if (fact === "unknown")
        return [
          key,
          unchecked(
            "Link target is outside the authoritative file index.",
            target,
          ),
        ];
      return [
        key,
        fact === "present"
          ? {
              state: "valid",
              message: "Link target exists.",
              evidence: [evidence("local target present", target)],
            }
          : {
              state: "invalid",
              message: "Local link target " + target + " is missing.",
              evidence: [evidence("local target absent", target)],
            },
      ];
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
          unchecked(
            "Package script workspace context is missing or ambiguous.",
          ),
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
      const manager = claim.manager ?? "npm";
      if (object(data.scripts) && Object.hasOwn(data.scripts, claim.script))
        return [
          key,
          {
            state: "valid",
            message: "Package script is declared.",
            evidence: [evidence("script declared", manifestPath)],
          },
        ];
      if (claim.possibleFallback)
        return [
          key,
          unchecked(
            manager +
              " does not declare this script; an executable or another fallback may supply it.",
            manifestPath,
          ),
        ];
      if (
        manager === "npm" &&
        claim.script === "start" &&
        snapshot.lookup(fileIn(directory, "server.js")) !== "absent"
      )
        return [
          key,
          unchecked("npm may supply an implicit start script.", manifestPath),
        ];
      return [
        key,
        {
          state: "invalid",
          message:
            manager +
            " run " +
            claim.script +
            " refers to an undeclared script.",
          evidence: [evidence("script absent", manifestPath)],
        },
      ];
    }

    const key = identity(
      claim,
      claim.namespace,
      JSON.stringify([claim.specifier, claim.exportedName]),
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
          evidence: [
            evidence("named export present" + context, found.path, found.line),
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
    const ruleId = rule(claim);
    if (!enabled(ruleId)) continue;
    const [key, result] = evaluate(claim);
    coverage.claims++;
    const count = coverage.rules[ruleId];
    count.claims++;
    if (result.state === "unchecked") {
      count.unchecked++;
      coverage.unchecked++;
    } else count[result.state === "valid" ? "valid" : "confirmed"]++;
    results.push({
      claim,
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
  return { meta: { ...snapshot.meta, id }, coverage, results, unavailableDocs };
}

type Analysis = ReturnType<typeof analyze>;

export function compare(head: Analysis, base?: Analysis) {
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
      const { anchor, ...publicClaim } = claim;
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
