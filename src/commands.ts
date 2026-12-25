import { Command, Option } from "commander";
import { applyRepairs } from "./repairs.js";
import { hook } from "./hooks.js";
import { isolated } from "./isolated.js";
import { ruleIds, type RuleId } from "./policy.js";
import { safe, sanitizeReport } from "./report.js";
import type { Request } from "./run.js";
import { findRoot, safePath } from "./snapshot.js";

type Options = {
  root: string;
  format: "json" | "text";
  ref?: string;
  base?: string;
  rule?: RuleId;
  limit?: string;
  patch?: boolean;
  dryRun?: boolean;
};

const write = (s: string) => process.stdout.write(s + "\n");
const json = (value: unknown) => write(JSON.stringify(value, null, 2));

function location(input: string) {
  const match = /^(.+):(\d+)$/.exec(input);
  if (
    !match ||
    !safePath(match[1]!) ||
    !Number.isSafeInteger(Number(match[2])) ||
    Number(match[2]) < 1
  )
    throw new Error(
      "Use a repository path and line, for example README.md:42.",
    );
  return { path: match[1]!, line: Number(match[2]) };
}

async function tool(action: string, target: string, opts: Options) {
  try {
    if (action === "hook") {
      write(hook(opts.root, target));
      return;
    }
    const { git, root } = findRoot(opts.root);
    const request: Request = {
      root,
      mode: git && !opts.ref ? "check" : "scan",
      verbose: false,
      failOn: "none",
      includeExisting: true,
      rules: opts.rule ? [opts.rule] : ruleIds,
      references: action === "impact" || action === "why",
      repairs: action === "fix",
      ...(opts.ref ? { ref: opts.ref } : {}),
      ...(opts.base ? { worktreeBase: opts.base } : {}),
    };
    if (opts.base && !git)
      throw new Error("--base requires a Git working tree.");
    if (action === "bisect") {
      const limit = Number(opts.limit);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000)
        throw new Error("--limit must be between 1 and 10000.");
      request.trace = { ...location(target), limit };
    }
    const point = action === "why" ? location(target) : undefined;
    if (action === "impact" && !safePath(target))
      throw new Error("Use a repository-relative source path.");
    const raw = await isolated(request);
    if (!raw.complete)
      throw new Error(raw.diagnostics[0]?.message ?? "Analysis incomplete.");
    const report = sanitizeReport(raw);
    if (action === "fix") {
      if (opts.patch && opts.format === "json")
        throw new Error("Choose either --patch or --format json.");
      const repairs = raw.repairs ?? [];
      const apply = !opts.dryRun && !opts.patch;
      if (apply) applyRepairs(root, repairs);
      if (opts.format === "json")
        json({
          applied: apply,
          files: report.repairs?.map(({ path, lines }) => ({ path, lines })),
        });
      else if (opts.patch || (opts.dryRun && repairs.length))
        process.stdout.write(repairs.map((r) => r.patch).join(""));
      else if (!repairs.length) write("No verified fixes.");
      else
        for (const { path, lines } of repairs)
          write(
            "Updated " +
              safe(path) +
              " · " +
              lines.length +
              " line" +
              (lines.length === 1 ? "" : "s"),
          );
      return;
    }
    if (report.trace) {
      const { commit, parent, subject, path, line, ruleId, message } =
        report.trace;
      if (opts.format === "json") json(report.trace);
      else
        write(
          commit +
            "  " +
            subject +
            "\n" +
            path +
            ":" +
            line +
            "  " +
            ruleId +
            "\n" +
            message +
            (parent ? "\nParent " + parent : ""),
        );
      return;
    }
    const findings = new Map(
      report.findings.map((f) => [
        JSON.stringify([f.claim.span.path, f.claim.span.startOffset, f.ruleId]),
        f,
      ]),
    );
    const rows = (report.references ?? []).flatMap((row) => {
      if (
        point &&
        (row.span.path !== point.path ||
          row.span.startLine > point.line ||
          row.span.endLine < point.line)
      )
        return [];
      const finding =
        row.state === "invalid"
          ? findings.get(
              JSON.stringify([row.span.path, row.span.startOffset, row.ruleId]),
            )
          : undefined;
      const before = finding?.before?.filter(
        (item) =>
          item.path &&
          !row.evidence.some((current) => current.path === item.path),
      );
      if (
        !point &&
        !row.evidence.some((item) => item.path === target) &&
        !before?.some((item) => item.path === target)
      )
        return [];
      return [
        {
          ...row,
          ...(before?.length ? { before } : {}),
          ...(finding?.fix ? { fix: finding.fix } : {}),
        },
      ];
    });
    if (opts.format === "json") {
      json(rows);
      return;
    }
    if (!rows.length) write("No matching documentation references.");
    for (const row of rows) {
      const { path, startLine } = row.span;
      write(
        path +
          ":" +
          startLine +
          "  " +
          row.ruleId +
          "  " +
          row.state +
          "\n  " +
          row.message,
      );
      if (point) {
        for (const [label, items] of [
          ["Source", row.evidence],
          ["Base", row.before ?? []],
        ] as const)
          for (const e of items)
            if (e.path)
              write(
                "  " +
                  label +
                  "  " +
                  e.path +
                  (e.line ? ":" + e.line : "") +
                  (e.detail === row.message ? "" : "  " + e.detail),
              );
        if (row.fix) write("  Fix  " + row.fix);
      }
    }
  } catch (error) {
    const message = safe(
      error instanceof Error
        ? error.message
        : "Could not complete the command.",
    );
    if (opts.format === "json") json({ error: message });
    else process.stderr.write("stale: " + message + "\n");
    process.exitCode = 2;
  }
}

export function registerTools(program: Command) {
  program
    .command("watch")
    .description("Recheck affected documentation on save")
    .option("--root <path>", "analysis directory", ".")
    .option("--verbose", "show cache reuse and skipped claims", false)
    .addOption(
      new Option("--format <type>", "one report per change")
        .choices(["text", "json"])
        .default("text"),
    )
    .action(async (opts: Options & { verbose: boolean }) => {
      try {
        const { watchWorkspace } = await import("./watch.js");
        await watchWorkspace(
          {
            root: opts.root,
            mode: "scan",
            rules: ruleIds,
            failOn: "confirmed",
            verbose: opts.verbose,
          },
          opts.format === "json",
        );
      } catch {
        process.stderr.write(
          "stale: Could not watch the selected workspace.\n",
        );
        process.exitCode = 2;
      }
    });
  for (const [name, arg, description] of [
    ["why", "<file:line>", "Show the evidence behind a documentation line"],
    ["impact", "<source>", "Find docs that reference a source file"],
    [
      "bisect",
      "<file:line>",
      "Trace a broken line to its first failing commit",
    ],
  ] as const) {
    const cmd = program
      .command(name + " " + arg)
      .description(description)
      .option("--root <path>", "analysis directory", ".")
      .option("--ref <ref>", "inspect a local commit")
      .addOption(
        new Option("--rule <id>", "restrict to a single rule").choices(ruleIds),
      )
      .addOption(
        new Option("--format <type>", "output format")
          .choices(["text", "json"])
          .default("text"),
      );
    if (name === "bisect")
      cmd.option("--limit <n>", "maximum first parents to inspect", "100");
    cmd.action((value: string, opts: Options) =>
      tool(name, value.replace(/^\.\//, ""), opts),
    );
  }
  program
    .command("fix")
    .description("Repair verified moves and miscapitalized paths")
    .option("--root <path>", "analysis directory", ".")
    .option("--base <ref>", "compare worktree to this local ref")
    .option("--dry-run", "preview changes without writing")
    .option("--patch", "write only a unified diff to stdout")
    .addOption(
      new Option("--format <type>", "output format")
        .choices(["text", "json"])
        .default("text"),
    )
    .action((opts: Options) => tool("fix", "", opts));
  program
    .command("hook <operation>")
    .description("Install or remove the staged check")
    .option("--root <path>", "analysis directory", ".")
    .action((op: string, opts: Options) => tool("hook", op, opts));
}
