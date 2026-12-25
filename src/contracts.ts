import {
  allowed,
  environmentSchema,
  schemaPath,
  validateExample,
} from "./schema.js";
import { posix } from "node:path";
import { satisfies, coerce, validRange } from "semver";
import { metadata, nearest, object } from "./data.js";
import type { Claim } from "./documents.js";
import type { Evaluation, Manifests } from "./engine.js";
import type { inventory } from "./flags.js";
import { safePath, type Snapshot } from "./snapshot.js";

const composeFiles = [
  "compose.yaml",
  "compose.yml",
  "docker-compose.yml",
  "docker-compose.yaml",
];
const openApiFiles = ["openapi", "swagger"].flatMap((name) =>
  [".yaml", ".yml", ".json"].map((suffix) => name + suffix),
);
const httpMethods = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
  "trace",
];

// Make supports generated rules, implicit targets and arbitrary includes. When
// the file uses those, absence from the literal target set proves nothing.
function makeTargets(text: string) {
  if (!text || /\\\r?\n/.test(text)) return;
  const targets = new Map<string, number>();
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (line.startsWith("\t")) continue;
    const raw = line.split("#", 1)[0]!.trim();
    if (!raw || /^[\w.-]+\s*(?:[?:+]?=)/.test(raw)) continue;
    const rule = /^([\w. -]+):/.exec(raw);
    if (!rule || rule[1]!.includes(".DEFAULT")) return;
    for (const item of rule[1]!.trim().split(/\s+/))
      targets.set(item, index + 1);
  }
  return targets.size ? targets : undefined;
}

function publishedPorts(ports: unknown) {
  if (!Array.isArray(ports) || !ports.length) return;
  const result = new Set<string>();
  for (const mapping of ports) {
    if (typeof mapping === "string") {
      const port = /^(?:[\d.]+:)?(\d+):\d+(?:\/tcp)?$/.exec(mapping);
      if (!port) return;
      result.add(port[1]!);
    } else if (
      object(mapping) &&
      (mapping.protocol === undefined || mapping.protocol === "tcp") &&
      /^\d+$/.test(String(mapping.published))
    )
      result.add(String(mapping.published));
    else return;
  }
  return result;
}

function operationAt(paths: Record<string, unknown>, subject: string) {
  if (Object.hasOwn(paths, subject)) return paths[subject];
  const requested = subject.split("/");
  const matched = Object.keys(paths).filter((path) => {
    const parts = path.split("/");
    return (
      parts.length === requested.length &&
      parts.every(
        (part, i) =>
          part === requested[i] || (/^\{[^/{}]+\}$/.test(part) && requested[i]),
      )
    );
  });
  if (matched.length === 1) return paths[matched[0]!];
  if (
    matched.length > 1 ||
    Object.keys(paths).some((path) => /[^/]\{|\}[^/]/.test(path))
  )
    return null;
}

// A doc may show a path from the spec or a complete path below a server
// prefix. Templated servers and competing matches have no unique answer.
function describedOperation(
  api: Record<string, unknown>,
  paths: Record<string, unknown>,
  subject: string,
) {
  const direct = operationAt(paths, subject);
  if (direct !== undefined) return direct;
  const prefixes = new Set<string>();
  if (api.basePath !== undefined) {
    if (typeof api.basePath !== "string" || !api.basePath.startsWith("/"))
      return null;
    prefixes.add(api.basePath);
  }
  if (api.servers !== undefined) {
    if (!Array.isArray(api.servers) || api.servers.length > 100) return null;
    for (const server of api.servers) {
      if (
        !object(server) ||
        typeof server.url !== "string" ||
        /[{}?#]/.test(server.url)
      )
        return null;
      try {
        prefixes.add(new URL(server.url, "https://api.invalid/").pathname);
      } catch {
        return null;
      }
    }
  }
  let result;
  for (const raw of prefixes) {
    const prefix = raw.replace(/\/$/, "");
    if (!prefix || !subject.startsWith(prefix + "/")) continue;
    const entry = operationAt(paths, subject.slice(prefix.length));
    if (
      entry === null ||
      (entry !== undefined && result !== undefined && entry !== result)
    )
      return null;
    if (entry !== undefined) result = entry;
  }
  if (
    result === undefined &&
    Object.values(paths).some(
      (item) =>
        object(item) &&
        (item.servers !== undefined ||
          httpMethods.some(
            (key) => object(item[key]) && item[key].servers !== undefined,
          )),
    )
  )
    return null;
  return result;
}

function localAction(scope: string, manifests: Manifests) {
  if (scope === "." || scope === "./") return ".";
  if (scope.startsWith("./") && safePath(scope.slice(2))) return scope.slice(2);
  const repository = manifests.manifest(".")?.repository;
  const url = object(repository) ? repository.url : repository;
  if (typeof url !== "string") return;
  const name = url
    .replace(
      /^(?:github:|(?:git\+)?https?:\/\/github\.com\/|git@github\.com:)/,
      "",
    )
    .replace(/\.git$/, "");
  if (
    /^[\w.-]+\/[\w.-]+$/.test(name) &&
    scope.toLowerCase().split("@")[0] === name.toLowerCase()
  )
    return ".";
}

type ContractClaim = Extract<Claim, { kind: "contract" }>;
export function contractIndex(
  snapshot: Snapshot,
  manifests: Manifests,
  old: Manifests | undefined,
  bins: Map<string, string>,
  oldBins: Map<string, string>,
  current: ReturnType<typeof inventory>,
  previous: ReturnType<typeof inventory> | undefined,
) {
  const read = metadata(snapshot);
  const envCache = new Map<string, Set<string> | undefined>();
  const makeCache = new Map<string, ReturnType<typeof makeTargets>>();
  function verdict(
    valid: boolean | undefined,
    path: string,
    message: string,
    line?: number,
  ): Evaluation {
    return {
      state: valid === undefined ? "unchecked" : valid ? "valid" : "invalid",
      message,
      evidence: [
        {
          snapshot: snapshot.id,
          path,
          detail: message,
          ...(line ? { line } : {}),
        },
      ],
    };
  }
  const unknown = (path: string) =>
    verdict(undefined, path, "No unambiguous static declaration is available.");
  return function evaluate(claim: ContractClaim): Evaluation | undefined {
    const { ruleId, subject, scope, span } = claim;
    const cwd = claim.internal?.cwd;
    const location = cwd ? posix.join(cwd, "index.md") : span.path;
    switch (ruleId) {
      case "env.variable-missing":
      case "config.key-missing":
      case "schema.example-invalid": {
        const env = ruleId === "env.variable-missing";
        const path = scope ?? schemaPath(snapshot, span.path, env);
        if (!path) return;
        if (path.endsWith(".ts")) {
          if (!envCache.has(path))
            envCache.set(path, environmentSchema(snapshot, path));
          const names = envCache.get(path);
          if (!names) return unknown(path);
          const present = names.has(subject);
          return verdict(
            present,
            path,
            subject +
              (present
                ? " is declared."
                : " is absent from the environment schema."),
          );
        }
        const schema = read(path);
        if (!schema) return unknown(path);
        if (ruleId === "schema.example-invalid") {
          const result = validateExample(schema, claim.internal?.example);
          if (result === undefined) return unknown(path);
          const valid = result === true;
          const location = valid
            ? undefined
            : claim.internal?.exampleSpan?.(result);
          return {
            ...verdict(
              valid,
              path,
              "JSON example " +
                (valid ? "satisfies " : "violates ") +
                path +
                ".",
            ),
            ...(location ? { location } : {}),
          };
        }
        const present = allowed(schema, subject, scope !== undefined);
        if (present === undefined) return unknown(path);
        return verdict(
          present,
          path,
          subject +
            (present ? " is declared by " : " is not allowed by ") +
            path +
            ".",
        );
      }
      case "node.version-mismatch":
      case "license.mismatch": {
        const path = nearest(snapshot, span.path, ["package.json"]);
        if (!path) return;
        const data = manifests.manifest(posix.dirname(path));
        if (ruleId === "node.version-mismatch") {
          const engines = data?.engines;
          const minimum = coerce(subject);
          if (
            !minimum ||
            !object(engines) ||
            typeof engines.node !== "string" ||
            engines.node.length > 256 ||
            !validRange(engines.node)
          )
            return unknown(path);
          const valid = satisfies(minimum, engines.node);
          return verdict(
            valid,
            path,
            "Documented Node " +
              subject +
              (valid ? " satisfies " : " falls outside ") +
              engines.node +
              ".",
          );
        }
        const license = data?.license;
        if (typeof license !== "string" || !/^[\w.+-]+$/.test(license))
          return unknown(path);
        return verdict(
          license === subject,
          path,
          "Documentation says " +
            subject +
            ". The package declares " +
            license +
            ".",
        );
      }
      case "package.install-removed":
      case "workspace.missing": {
        if (manifests.incomplete || old?.incomplete)
          return unknown("package.json");
        const matches = manifests.packages.get(subject);
        if (matches?.length === 1)
          return verdict(
            true,
            posix.join(matches[0]!, "package.json"),
            "Package " + subject + " is present.",
          );
        const filter = ruleId === "workspace.missing";
        if (
          matches ||
          (!filter && old?.packages.get(subject)?.length !== 1) ||
          (filter && !manifests.workspaceDeclared && !old?.workspaceDeclared)
        )
          return;
        return verdict(
          false,
          filter && snapshot.entries.has("pnpm-workspace.yaml")
            ? "pnpm-workspace.yaml"
            : "package.json",
          filter
            ? "No workspace matches " + subject + "."
            : "Local package " + subject + " was removed.",
        );
      }
      case "package.bin-removed": {
        if (bins.has(subject))
          return verdict(
            true,
            "package.json",
            subject + " is declared as a binary.",
          );
        if (!oldBins.has(subject)) return;
        const data = manifests.manifest(".");
        if (
          !data ||
          (data.bin !== undefined &&
            typeof data.bin !== "string" &&
            !object(data.bin)) ||
          (object(data.bin) && Object.hasOwn(data.bin, subject))
        )
          return unknown("package.json");
        return verdict(
          false,
          "package.json",
          subject + " is no longer a package binary.",
        );
      }
      case "make.target-missing": {
        const path = nearest(snapshot, location, [
          "Makefile",
          "makefile",
          "GNUmakefile",
        ]);
        if (!path || (cwd && posix.dirname(path) !== cwd)) return;
        if (!makeCache.has(path))
          makeCache.set(path, makeTargets(snapshot.read(path) ?? ""));
        const targets = makeCache.get(path);
        if (!targets) return unknown(path);
        const line = targets.get(subject);
        if (
          !line &&
          snapshot.lookup(posix.join(posix.dirname(path), subject)) !== "absent"
        )
          return unknown(path);
        return verdict(
          !!line,
          path,
          "Make target " + subject + (line ? " is declared." : " is missing."),
          line,
        );
      }
      case "docker.service-missing":
      case "docker.port-mismatch": {
        const path = nearest(snapshot, location, composeFiles);
        if (!path) return;
        const data = read(path);
        if (
          !data ||
          data.include !== undefined ||
          !object(data.services) ||
          Object.hasOwn(data.services, "<<") ||
          composeFiles.some((name) =>
            snapshot.entries.has(
              posix.join(
                posix.dirname(path),
                name.replace(/\.y/, ".override.y"),
              ),
            ),
          )
        )
          return unknown(path);
        const service = scope ?? subject;
        if (!Object.hasOwn(data.services, service))
          return scope
            ? undefined
            : verdict(
                false,
                path,
                "Compose service " + service + " is missing.",
              );
        const entry = data.services[service];
        if (!object(entry) || entry.extends !== undefined) return unknown(path);
        if (!scope)
          return verdict(
            true,
            path,
            "Compose service " + service + " is declared.",
          );
        const ports = publishedPorts(entry.ports);
        if (!ports) return unknown(path);
        return verdict(
          ports.has(subject),
          path,
          service +
            " publishes " +
            [...ports].join(", ") +
            ". Documentation uses " +
            subject +
            ".",
        );
      }
      case "action.input-removed": {
        const dir = localAction(scope!, manifests);
        if (!dir) return;
        const paths = ["action.yml", "action.yaml"]
          .map((name) => posix.join(dir, name))
          .filter((path) => snapshot.entries.has(path));
        if (paths.length !== 1) return;
        const path = paths[0]!;
        const data = read(path);
        if (
          !data ||
          (data.inputs !== undefined && !object(data.inputs)) ||
          data["<<"] !== undefined
        )
          return unknown(path);
        const valid = Object.keys(data.inputs ?? {}).some(
          (key) => key.toLowerCase() === subject.toLowerCase(),
        );
        return verdict(
          valid,
          path,
          "Action input " +
            subject +
            (valid ? " is declared." : " is missing."),
        );
      }
      case "api.endpoint-removed": {
        const path = nearest(snapshot, span.path, openApiFiles);
        if (!path) return;
        const api = read(path);
        if (
          !api ||
          !(typeof api.openapi === "string" || api.swagger === "2.0") ||
          !object(api.paths) ||
          api.paths["<<"] !== undefined
        )
          return unknown(path);
        const operation = describedOperation(api, api.paths, subject);
        if (operation === undefined)
          return verdict(
            false,
            path,
            "No OpenAPI path matches " + subject + ".",
          );
        if (
          !object(operation) ||
          operation.$ref ||
          operation["<<"] !== undefined
        )
          return unknown(path);
        const methods = Object.keys(operation).filter((key) =>
          httpMethods.includes(key),
        );
        if (!methods.length) return unknown(path);
        if (methods.includes(scope!.toLowerCase()))
          return verdict(true, path, scope + " " + subject + " is declared.");
        return {
          ...verdict(
            false,
            path,
            subject +
              " accepts " +
              methods.join(", ").toUpperCase() +
              ". Documentation uses " +
              scope +
              ".",
          ),
          ruleId: "api.method-changed",
        };
      }
      case "cli.command-removed": {
        if (!bins.has(scope!)) return;
        const parser = current(scope!);
        const before = previous?.(scope!);
        if (parser?.commands.has(subject))
          return verdict(
            true,
            bins.get(scope!)!,
            subject + " is a declared command.",
          );
        if (
          !parser ||
          !before ||
          before.parser !== parser.parser ||
          !before.commands.has(subject)
        )
          return;
        return verdict(
          false,
          bins.get(scope!)!,
          scope + " no longer declares the " + subject + " command.",
        );
      }
      case "cli.default-changed": {
        if (bins.size !== 1) return;
        const bin = [...bins.keys()][0]!;
        const value = current(bin)?.defaults.get(subject);
        const path = bins.get(bin)!;
        if (value === undefined) return unknown(path);
        return verdict(
          value === scope,
          path,
          subject +
            " defaults to " +
            value +
            ". Documentation says " +
            scope +
            ".",
        );
      }
    }
  };
}
