import { sarif } from "./sarif.js";
import type { Trace } from "./history.js";
import type { Repair } from "./repairs.js";
import { appendFileSync } from "node:fs";
import { styleText } from "node:util";
import { Help } from "commander";
import { emptyCoverage } from "./coverage.js";
import type { Analysis, Evidence, Finding, Reference } from "./engine.js";

export const version = "0.3.0";
export type FailOn = "confirmed" | "review" | "none";
export type Format = "text" | "json" | "github" | "sarif";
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
  trace?: Trace;
  references?: Reference[];
  repairs?: Repair[];
  diagnostics: { code: string; message: string }[];
  exitCode: 0 | 1 | 2;
  elapsedMs?: number;
  incremental?: { documentsReused: number; claimsReused: number };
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

export function safe(value: string) {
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

export function sanitizeReport(report: Report): Report {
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

export type Paint = (
  tone: "cyan" | "green" | "yellow" | "bold" | "dim" | "magenta",
  text: string,
) => string;

function highlights(report: Report) {
  const { documents, claims, unchecked, skippedDocuments } = report.coverage;
  const { newConfirmed, review, existing, suppressed } = report.summary;
  const count = (n: number, unit: string) =>
    n + " " + unit + (n === 1 ? "" : "s");
  const result =
    [
      newConfirmed &&
        newConfirmed +
          (report.mode === "check" ? " new confirmed" : " confirmed"),
      review && review + " for review",
      existing && existing + " existing",
      suppressed && suppressed + " suppressed",
    ]
      .filter(Boolean)
      .join("  ·  ") ||
    (!claims
      ? "No supported claims"
      : unchecked === claims
        ? "All claims unchecked"
        : "No issues found");
  const stats = [
    count(documents, "document"),
    count(claims, "claim"),
    unchecked && unchecked + " unchecked",
    skippedDocuments && skippedDocuments + " skipped",
  ]
    .filter(Boolean)
    .join("  ·  ");
  return {
    result,
    stats,
    tone: report.exitCode
      ? "magenta"
      : newConfirmed || review || existing || !claims || unchecked === claims
        ? "yellow"
        : "green",
  } as const;
}
export function overview(report: Report, width: number, paint: Paint) {
  const { result, stats, tone } = highlights(report);
  const title = " stale " + report.mode + " ";
  const edge = (s: string) => paint("dim", s);
  const row = (s: string, tone: Parameters<Paint>[0]) =>
    edge("│ ") + paint(tone, s.padEnd(width - 4)) + edge(" │");
  const lines = (s: string, tone: Parameters<Paint>[0]) => {
    const rows: string[] = [];
    for (const part of s.split("  ·  ")) {
      const last = rows.at(-1);
      if (last && last.length + 5 + part.length <= width - 4)
        rows[rows.length - 1] = last + "  ·  " + part;
      else rows.push(part);
    }
    return rows.map((line) => row(line, tone));
  };
  return [
    edge("╭─") +
      paint("cyan", title) +
      edge("─".repeat(width - title.length - 3) + "╮"),
    ...lines(result, tone),
    ...lines(stats, "dim"),
    edge("╰" + "─".repeat(width - 2) + "╯"),
  ];
}

export function output(
  raw: Report,
  format: Format,
  verbose: boolean,
  width?: number,
) {
  const report = sanitizeReport(raw);
  if (format === "sarif") {
    process.stdout.write(JSON.stringify(sarif(report), null, 2) + "\n");
    return;
  }
  if (format === "json") {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    return;
  }
  const terminal = format === "text" && width !== undefined;
  for (const diagnostic of report.diagnostics) {
    const prefix =
      terminal && process.stderr.isTTY && process.stderr.hasColors()
        ? styleText(["bold", "magenta"], "stale:")
        : "stale:";
    process.stderr.write(prefix + " " + diagnostic.message + "\n");
  }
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
  const paint: Paint = terminal
    ? (tone, text) => styleText(tone, text)
    : (_, text) => text;
  const panel =
    process.stdout.isTTY &&
    process.env.TERM !== "dumb" &&
    (process.stdout.columns || 80) >= 26;
  const columns = Math.min(88, process.stdout.columns || 80);
  if (report.complete) {
    const { result, stats } = highlights(report);
    const lines = panel ? overview(report, columns, paint) : [result, stats];
    process.stdout.write(lines.join("\n") + "\n");
  }
  const wrap = new Help();
  wrap.minWidthToWrap = 1;
  const wrapped = (s: string, indent: number) =>
    !panel
      ? s
      : wrap
          .boxWrap(s, columns - indent)
          .replaceAll("\n", "\n" + " ".repeat(indent));
  const skipped = new Map<string, number>();
  for (const finding of report.findings) {
    if (finding.classification === "unchecked") {
      if (verbose)
        skipped.set(finding.message, (skipped.get(finding.message) ?? 0) + 1);
      continue;
    }
    const { span } = finding.claim;
    const location = span.path + ":" + span.startLine + ":" + span.startColumn;
    const tag = finding.severity.toUpperCase();
    const meta =
      finding.ruleId +
      (finding.lifecycle === "current" ? "" : " · " + finding.lifecycle);
    const lines = [
      paint("bold", wrapped(location, 0)),
      paint(finding.severity === "error" ? "magenta" : "yellow", tag) +
        "  " +
        paint("dim", wrapped(meta, tag.length + 2)),
      "  " + wrapped(finding.message, 2),
    ];
    if (finding.fix)
      lines.push("  " + paint("cyan", "Fix") + "  " + wrapped(finding.fix, 7));
    if (verbose) {
      const evidence = (label: string, items: Evidence[]) => {
        for (const item of items) {
          const path = item.path
            ? item.path + (item.line ? ":" + item.line : "") + " — "
            : "";
          lines.push(
            paint(
              "dim",
              "  " + label.padEnd(8) + wrapped(path + item.detail, 10),
            ),
          );
        }
      };
      evidence("Before", finding.before ?? []);
      evidence("After", finding.after);
    }
    process.stdout.write("\n" + lines.join("\n") + "\n");
  }
  if (report.policy.ignoredHeadChanges)
    process.stdout.write("Policy changes in the head snapshot were ignored.\n");
  if (!report.complete) {
    process.stdout.write(paint("bold", "Analysis incomplete (exit 2).") + "\n");
    return;
  }
  if (skipped.size) {
    process.stdout.write("\n" + paint("bold", "Unchecked") + "\n");
    for (const [reason, n] of [...skipped].sort((a, b) => b[1] - a[1])) {
      const prefix = "  " + String(n).padStart(3) + "  ";
      process.stdout.write(
        paint("yellow", prefix) + wrapped(reason, prefix.length) + "\n",
      );
    }
  }
  if (verbose)
    process.stdout.write(
      paint("dim", "Completed in " + (report.elapsedMs ?? 0) + " ms") + "\n",
    );
}
