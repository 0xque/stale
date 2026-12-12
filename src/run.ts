import { isAbsolute, relative, resolve, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { analyze, compare } from "./engine.js";
import {
  defaultConfig,
  parsePolicy,
  readPolicy,
  type RuleId,
} from "./policy.js";
import { finalize, reportFor, type FailOn, type Report } from "./report.js";
import {
  findRoot,
  generatedPath,
  protectedPath,
  safePath,
  Snapshot,
  defaults,
} from "./snapshot.js";

export type Request = {
  mode: "scan" | "check";
  root: string;
  failOn: FailOn;
  rules: RuleId[];
  verbose: boolean;
  includeExisting?: boolean;
  gateExisting?: boolean;
  staged?: boolean;
  direct?: boolean;
  ref?: string;
  base?: string;
  head?: string;
  config?: string;
  policyRef?: string;
};

export function run(
  options: Request,
  setTimeoutSeconds: (seconds: number) => void,
): Report {
  const report = reportFor(options.mode, options.failOn);
  const started = performance.now();
  const measure = () => {
    if (options.verbose)
      report.elapsedMs = Math.round(performance.now() - started);
  };
  if (options.base !== undefined) {
    report.snapshots.requestedBase = options.base;
    report.snapshots.requestedHead = options.head ?? "HEAD";
  } else if (options.ref !== undefined)
    report.snapshots.requestedHead = options.ref;
  try {
    const { git, root } = findRoot(options.root);
    if (!git && (options.mode === "check" || options.ref !== undefined))
      throw new Error("This mode requires a Git working tree.");
    let base: Snapshot | undefined;
    let head: Snapshot;
    const commit = (oid: string, ref: string) =>
      new Snapshot(root, "commit", oid, git, defaults, ref);
    if (options.mode === "check") {
      if (options.base !== undefined) {
        const baseId = git!.commit(options.base);
        const ref = options.head ?? "HEAD";
        const headId = git!.commit(ref);
        base = commit(
          options.direct ? baseId : git!.mergeBase(baseId, headId),
          options.base,
        );
        head = commit(headId, ref);
      } else {
        base = commit(git!.commit("HEAD"), "HEAD");
        head = new Snapshot(
          root,
          options.staged ? "index" : "worktree",
          "",
          git,
        );
      }
    } else if (options.ref !== undefined) {
      head = commit(git!.commit(options.ref), options.ref);
    } else {
      head = new Snapshot(root, git ? "worktree" : "directory", "", git);
    }
    report.snapshots.head = head.meta;
    if (base) report.snapshots.base = base.meta;
    const path =
      options.config === undefined
        ? defaultConfig
        : (isAbsolute(options.config)
            ? relative(root, options.config)
            : relative(root, resolve(root, options.config))
          )
            .split(sep)
            .join("/");
    if (
      !safePath(path) ||
      protectedPath(path) ||
      generatedPath(path) ||
      !/\.jsonc?$/i.test(path)
    ) {
      throw new Error(
        "Policy path must name a JSON or JSONC file within the analysis boundary.",
      );
    }
    const policySnapshot =
      options.config !== undefined
        ? head.kind === "worktree" || head.kind === "directory"
          ? head
          : new Snapshot(root, git ? "worktree" : "directory", "", git)
        : options.policyRef !== undefined
          ? commit(git!.commit(options.policyRef), options.policyRef)
          : (base ?? head);
    const origin =
      options.config !== undefined
        ? "explicit-file"
        : options.policyRef !== undefined
          ? "explicit-commit"
          : base
            ? "base"
            : "scan-snapshot";
    const raw = readPolicy(policySnapshot, path, options.config !== undefined);
    const policy = parsePolicy(raw, origin);
    report.policy.origin = origin;
    setTimeoutSeconds(policy.limits.timeoutSeconds);
    if (base && options.config === undefined) {
      const headPolicy = head.read(path);
      report.policy.ignoredHeadChanges =
        headPolicy !== raw ||
        (headPolicy === undefined && head.lookup(path) !== "absent");
    }
    head.setLimits(policy.limits);
    base?.setLimits(policy.limits);
    const before = base && analyze(base, policy, options.rules);
    const after = analyze(head, policy, options.rules, base);
    if (policySnapshot !== head && policySnapshot !== base)
      policySnapshot.verify();
    report.snapshots.head = after.meta;
    report.coverage = after.coverage;
    if (before) {
      report.snapshots.base = before.meta;
      report.baseCoverage = before.coverage;
    }
    finalize(
      report,
      compare(after, before),
      !!options.includeExisting,
      !!options.gateExisting,
    );
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    const message = code
      ? "Filesystem or subprocess could not complete analysis (" + code + ")."
      : error instanceof Error
        ? error.message
        : "Required analysis failed.";
    report.diagnostics.push({ code: "analysis-failed", message });
  }
  measure();
  return report;
}
