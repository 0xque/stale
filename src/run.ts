import { realpathSync } from "node:fs";
import type { IncrementalScan } from "./incremental.js";
import { traceHistory, type TraceRequest } from "./history.js";
import { planRepairs } from "./repairs.js";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { analyze, compare, references } from "./engine.js";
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
  trace?: TraceRequest;
  includeExisting?: boolean;
  references?: boolean;
  repairs?: boolean;
  worktreeBase?: string;
  archiveBase?: string;
  archiveUnavailable?: { head: string[]; base: string[] };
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
  cache?: IncrementalScan,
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
    const { git, root } = options.archiveUnavailable
      ? { root: realpathSync(options.root), git: undefined }
      : findRoot(options.root);
    if (
      !git &&
      !options.archiveBase &&
      (options.mode === "check" || options.ref !== undefined)
    )
      throw new Error("This mode requires a Git working tree.");
    if (options.trace) {
      if (!git) throw new Error("History requires a Git worktree.");
      report.trace = traceHistory(
        git,
        options.ref ?? "HEAD",
        options.rules,
        options.trace,
        setTimeoutSeconds,
      );
      report.complete = true;
      report.exitCode = 0;
      return report;
    }
    let base: Snapshot | undefined;
    let head: Snapshot;
    const commit = (oid: string, ref: string) =>
      new Snapshot(root, "commit", oid, git, defaults, ref);
    if (options.archiveBase || options.archiveUnavailable) {
      if (options.archiveBase)
        base = new Snapshot(
          realpathSync(options.archiveBase),
          "directory",
          "",
          undefined,
          defaults,
          undefined,
          options.archiveUnavailable?.base,
        );
      head = new Snapshot(
        root,
        "directory",
        "",
        undefined,
        defaults,
        undefined,
        options.archiveUnavailable?.head,
      );
    } else if (options.mode === "check") {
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
        // Before the first commit, check the index or worktree on its own.
        // An explicitly requested base must always resolve.
        if (options.worktreeBase !== undefined || !git!.unborn()) {
          const baseRef = options.worktreeBase ?? "HEAD";
          base = commit(git!.commit(baseRef), baseRef);
        }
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
    const incremental =
      options.mode === "scan" && !options.ref ? cache : undefined;
    incremental?.prepare(head, JSON.stringify([root, raw, options.rules]));
    const after = analyze(head, policy, options.rules, base, incremental);
    if (incremental) report.incremental = incremental.stats;
    if (policySnapshot !== head && policySnapshot !== base)
      policySnapshot.verify();
    report.snapshots.head = after.meta;
    report.coverage = after.coverage;
    if (before) {
      report.snapshots.base = before.meta;
      report.baseCoverage = before.coverage;
    }
    const findings = compare(after, before, () => report.summary.suppressed++);
    if (options.references) report.references = references(after);
    if (options.repairs) {
      report.repairs = planRepairs(
        head,
        after,
        findings.filter(
          (f) => options.includeExisting || f.lifecycle !== "existing",
        ),
        base,
      );
      base?.verify();
      head.verify();
    }
    finalize(
      report,
      findings,
      !!options.includeExisting,
      !!options.gateExisting,
    );
  } catch (error) {
    cache?.clear();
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
