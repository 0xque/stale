import { appendFileSync } from "node:fs";
import { styleText } from "node:util";
import {
  emptyCoverage,
  type Analysis,
  type Evidence,
  type Finding,
} from "./engine.js";

export const version = "0.1.0";
export type FailOn = "confirmed" | "review" | "none";
export type Format = "text" | "json" | "github";
export type Report = {
  schemaVersion: 1;
  toolVersion: string;
  mode: "scan" | "check";
  snapshots: {
    head?: Analysis["meta"];
    base?: Analysis["meta"];
    requestedBase?: string;
    requestedHead?: string;
  };
  policy: { origin: string; failOn: FailOn; ignoredHeadChanges: boolean };
  complete: boolean;
  coverage: Analysis["coverage"];
  baseCoverage?: Analysis["coverage"];
  summary: {
    newConfirmed: number;
    review: number;
    existing: number;
    suppressed: number;
  };
  findings: Finding[];
  diagnostics: { code: string; message: string }[];
  exitCode: 0 | 1 | 2;
  elapsedMs?: number;
};

export function reportFor(mode: Report["mode"], failOn: FailOn): Report {
  return {
    schemaVersion: 1,
    toolVersion: version,
    mode,
    snapshots: {},
    policy: { origin: "unresolved", failOn, ignoredHeadChanges: false },
    complete: false,
    coverage: emptyCoverage(),
    summary: { newConfirmed: 0, review: 0, existing: 0, suppressed: 0 },
    findings: [],
    diagnostics: [],
    exitCode: 2,
  };
}

export function finalize(
  report: Report,
  findings: Finding[],
  includeExisting: boolean,
  gateExisting: boolean,
) {
  for (const finding of findings) {
    if (finding.lifecycle === "existing") report.summary.existing++;
    else if (finding.classification === "review") report.summary.review++;
    else if (finding.classification === "confirmed")
      report.summary.newConfirmed++;
  }
  report.findings = findings.filter(
    (finding) =>
      finding.lifecycle !== "existing" || includeExisting || gateExisting,
  );
  report.complete = true;
  const active = findings.some(
    (finding) =>
      (finding.lifecycle !== "existing" || gateExisting) &&
      ((finding.classification === "confirmed" &&
        finding.severity === "error") ||
        (report.policy.failOn === "review" &&
          (finding.classification === "review" ||
            finding.classification === "confirmed"))),
  );
  report.exitCode = report.policy.failOn !== "none" && active ? 1 : 0;
}

function safe(value: string) {
  return value
    .replace(
      /[\p{Cc}\p{Cf}\u2028\u2029]/gu,
      (character) =>
        "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0"),
    )
    .replace(
      /\b(?:gh[pousr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|sk-[A-Za-z0-9_-]{12,}|AKIA[A-Z0-9]{16})\b/g,
      "[redacted]",
    )
    .replace(
      /((?:token|password|secret|api[_-]?key)=)[^\s&#]+/gi,
      "$1[redacted]",
    );
}

function clean(report: Report): Report {
  return JSON.parse(
    JSON.stringify(report, (_key, item: unknown) =>
      typeof item === "string" ? safe(item) : item,
    ),
  ) as Report;
}

const escapeValue = (value: string) =>
  value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
const escapeProperty = (value: string) =>
  escapeValue(value).replaceAll(":", "%3A").replaceAll(",", "%2C");

function summary(report: Report) {
  return (
    (report.mode === "scan"
      ? report.summary.newConfirmed + " confirmed"
      : report.summary.newConfirmed + " new confirmed") +
    " | " +
    report.summary.review +
    " review | " +
    report.summary.existing +
    " existing | " +
    report.coverage.unchecked +
    " unchecked"
  );
}

export function output(
  raw: Report,
  format: Format,
  verbose: boolean,
  color: boolean,
) {
  const report = clean(raw);
  if (format === "json") {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    return;
  }
  for (const diagnostic of report.diagnostics)
    process.stderr.write("stale: " + diagnostic.message + "\n");
  if (format === "github") {
    const annotations = report.findings
      .filter((finding) => finding.classification !== "unchecked")
      .slice(0, 50);
    for (const { claim, severity, ruleId, lifecycle, message } of annotations) {
      const fields =
        "file=" +
        escapeProperty(claim.span.path) +
        ",line=" +
        claim.span.startLine +
        ",col=" +
        claim.span.startColumn +
        ",title=" +
        escapeProperty(ruleId);
      process.stdout.write(
        "::" +
          severity +
          " " +
          fields +
          "::" +
          escapeValue("[" + lifecycle + "] " + message.slice(0, 768)) +
          "\n",
      );
    }
    const counts = report.complete
      ? summary(report)
      : "Analysis incomplete (exit 2).";
    process.stdout.write(counts + "\n");
    if (
      process.env.GITHUB_ACTIONS === "true" &&
      process.env.GITHUB_STEP_SUMMARY
    ) {
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        "### Stale\n\n" + counts + "\n",
      );
    }
    return;
  }
  const describe = (item: Evidence) =>
    (item.path ? item.path + (item.line ? ":" + item.line : "") + " — " : "") +
    item.detail;
  for (const finding of report.findings) {
    if (finding.classification === "unchecked" && !verbose) continue;
    const { span } = finding.claim;
    const status =
      finding.classification === "unchecked" ? "unchecked" : finding.severity;
    const label = color
      ? styleText(
          status === "error" ? "red" : status === "warning" ? "yellow" : "cyan",
          status,
        )
      : status;
    const lines = [
      span.path +
        ":" +
        span.startLine +
        ":" +
        span.startColumn +
        "  " +
        label +
        "  " +
        finding.ruleId +
        "  [" +
        finding.lifecycle +
        "]",
      "  " + finding.message,
      ...(finding.before ?? []).map((item) => "  Before: " + describe(item)),
      ...finding.after.map((item) => "  After:  " + describe(item)),
      ...(finding.fix ? ["  Fix: " + finding.fix] : []),
    ];
    process.stdout.write(lines.join("\n") + "\n\n");
  }
  if (report.policy.ignoredHeadChanges)
    process.stdout.write("Policy changes in the head snapshot were ignored.\n");
  if (!report.complete) {
    process.stdout.write("Analysis incomplete (exit 2).\n");
    return;
  }
  if (!report.coverage.claims)
    process.stdout.write("No supported claims were found.\n");
  process.stdout.write(summary(report) + "\n");
  if (verbose)
    process.stdout.write(
      report.coverage.documents +
        " documents | " +
        report.coverage.claims +
        " claims | " +
        (report.elapsedMs ?? 0) +
        " ms\n",
    );
}
