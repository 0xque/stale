#!/usr/bin/env node
import { fork } from "node:child_process";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { styleText } from "node:util";
import {
  Command,
  CommanderError,
  Help,
  InvalidArgumentError,
  Option,
} from "commander";
import { ruleIds, ruleInfo, type RuleId } from "./policy.js";
import {
  output,
  reportFor,
  version,
  type Format,
  type Report,
} from "./report.js";
import { defaults } from "./snapshot.js";
import type { Request } from "./run.js";
import { viewFindings } from "./viewer.js";

type Options = Omit<Request, "mode" | "rules"> & {
  rule: Request["rules"];
  format: Format;
  color: boolean;
  interactive?: boolean;
};

function failure(
  options: Pick<Request, "mode" | "failOn">,
  code: string,
  message: string,
) {
  const report = reportFor(options.mode, options.failOn);
  report.diagnostics.push({ code, message });
  return report;
}

function isolated(request: Request): Promise<Report> {
  return new Promise((resolve) => {
    const grouped = process.platform !== "win32";
    const child = fork(
      fileURLToPath(new URL("./worker.js", import.meta.url)),
      [],
      {
        detached: grouped,
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        execArgv: ["--max-old-space-size=768"],
        env: { ...process.env, NODE_OPTIONS: "" },
      },
    );
    const started = performance.now();
    let end = started + defaults.timeoutSeconds * 1000;
    let timer: NodeJS.Timeout;
    let done = false;
    const finish = (report: Report) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", interrupt);
      resolve(report);
    };
    const stop = (code: string, reason: string) => {
      try {
        if (grouped && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // The process may have exited before the cancellation arrived.
      }
      finish(failure(request, code, reason));
    };
    const interrupt = () => stop("interrupted", "Analysis was interrupted.");
    const deadline = (seconds: number) => {
      clearTimeout(timer);
      end = started + seconds * 1000;
      if (performance.now() >= end)
        stop("timeout", "Analysis exceeded its time limit.");
      else
        timer = setTimeout(
          () => stop("timeout", "Analysis exceeded its time limit."),
          end - performance.now(),
        );
    };
    deadline(defaults.timeoutSeconds);
    process.on("SIGINT", interrupt);
    process.on("SIGTERM", interrupt);
    child.on("message", (message: { seconds?: number; report?: Report }) => {
      if (message.seconds !== undefined) deadline(message.seconds);
      if (message.report && performance.now() >= end)
        stop("timeout", "Analysis exceeded its time limit.");
      else if (message.report) finish(message.report);
    });
    child.on("exit", () =>
      finish(
        failure(
          request,
          "worker-exit",
          "Analysis process ended before returning a report.",
        ),
      ),
    );
    child.on("error", () =>
      finish(
        failure(request, "worker-error", "Analysis process could not start."),
      ),
    );
    child.send(request);
  });
}

const argv = process.argv.slice(2);
const terminalWidth =
  process.stdout.isTTY &&
  process.env.NO_COLOR === undefined &&
  !argv.includes("--no-color") &&
  process.stdout.hasColors()
    ? Math.min(process.stdout.columns || 80, 88)
    : undefined;

const program = new Command()
  .name("stale")
  .description("Catch broken documentation before someone else does.")
  .version(version)
  .exitOverride()
  .configureOutput({ writeErr: () => {} });

if (terminalWidth !== undefined) {
  const bold = (value: string) => styleText("bold", value);
  program.configureHelp({
    helpWidth: terminalWidth,
    minWidthToWrap: 1,
    styleTitle: bold,
    styleCommandText: bold,
    styleOptionTerm: bold,
    styleSubcommandText: bold,
    optionDescription(option) {
      if (option.long === "--format")
        return "text, json, or github (default: text)";
      if (option.long === "--fail-on")
        return "confirmed, review, or none (default: confirmed)";
      if (option.long === "--verbose" || option.long === "--rule")
        return option.description;
      return Help.prototype.optionDescription.call(this, option);
    },
    formatItem(term, termWidth, description, helper) {
      if (terminalWidth - termWidth >= 20 || !description)
        return Help.prototype.formatItem.call(
          this,
          term,
          termWidth,
          description,
          helper,
        );
      return (
        "  " +
        term +
        "\n    " +
        helper
          .boxWrap(description, terminalWidth - 4)
          .replaceAll("\n", "\n    ")
      );
    },
  });
}

function examples(command: Command, ...lines: string[]) {
  if (terminalWidth !== undefined)
    command.addHelpText(
      "after",
      "\n" +
        styleText("bold", "Examples:") +
        "\n" +
        lines.map((line) => "  " + line).join("\n"),
    );
}

function options(command: Command) {
  return command
    .option("--root <path>", "analysis directory", ".")
    .option(
      "--config <path>",
      "explicit trusted JSONC file within the repository",
    )
    .addOption(
      new Option("--format <type>", "output format")
        .choices(["text", "json", "github"])
        .default("text"),
    )
    .addOption(
      new Option("--fail-on <level>", "gating threshold")
        .choices(["confirmed", "review", "none"])
        .default("confirmed"),
    )
    .addOption(
      new Option("--rule <id>", "restrict to a rule (repeatable)")
        .argParser((id, previous: RuleId[]) => {
          if (!ruleIds.includes(id as RuleId))
            throw new InvalidArgumentError("Unknown rule. Run stale rules.");
          return [...previous, id as RuleId];
        })
        .default([]),
    )
    .option("--verbose", "show coverage details and timing", false)
    .option("--interactive", "browse findings and evidence in a terminal")
    .option("--no-color", "disable terminal colors");
}

async function execute(mode: Request["mode"], parsed: Options) {
  const { format, color, rule, interactive, ...args } = parsed;
  const request: Request = {
    ...args,
    mode,
    rules: rule.length ? [...new Set(rule)] : ruleIds,
  };
  let problem: string | undefined;
  if (interactive && format !== "text") {
    problem = "--interactive requires --format text.";
  } else if (
    interactive &&
    (!process.stdin.isTTY ||
      !process.stdout.isTTY ||
      process.env.TERM === "dumb")
  ) {
    problem = "--interactive requires a terminal for both input and output.";
  } else if (
    request.staged &&
    [request.base, request.head, request.direct, request.policyRef].some(
      (flag) => flag !== undefined,
    )
  ) {
    problem = "--staged cannot be combined with commit comparison flags.";
  } else if (
    (request.head !== undefined ||
      request.direct ||
      request.policyRef !== undefined) &&
    request.base === undefined
  ) {
    problem = "--head, --direct and --policy-ref require --base.";
  } else if (request.config !== undefined && request.policyRef !== undefined) {
    problem =
      "--config and --policy-ref select different policy sources. Choose one.";
  }
  const report = problem
    ? failure(request, "invalid-options", problem)
    : await isolated(request);
  try {
    if (interactive && report.complete) {
      const interrupted = await viewFindings(
        report,
        request.verbose,
        color && terminalWidth !== undefined,
      );
      process.exitCode = interrupted ?? report.exitCode;
    } else {
      output(
        report,
        format,
        request.verbose,
        color ? terminalWidth : undefined,
      );
      process.exitCode = report.exitCode;
    }
  } catch {
    process.stderr.write("stale: Could not write the requested report.\n");
    process.exitCode = 2;
  }
}

const scan = options(
  program
    .command("scan")
    .description("Scan current or historical documentation"),
)
  .option("--ref <ref>", "scan an immutable Git commit")
  .action((parsed: Options) => execute("scan", parsed));
const check = options(
  program
    .command("check")
    .description("Find newly broken claims between snapshots"),
)
  .option("--staged", "compare HEAD with the Git index")
  .option("--base <ref>", "base commit or branch")
  .option("--head <ref>", "head commit or branch (default HEAD)")
  .option("--direct", "compare exact commits without selecting a merge base")
  .option("--policy-ref <ref>", "explicit trusted policy commit")
  .option("--include-existing", "show existing findings")
  .option("--gate-existing", "apply the gate to existing findings")
  .action((parsed: Options) => execute("check", parsed));
examples(
  program,
  "stale scan",
  "stale check --staged",
  "stale explain file.link-missing",
);
examples(scan, "stale scan --interactive", "stale scan --format json");
examples(
  check,
  "stale check --staged --interactive",
  "stale check --base main",
);
program
  .command("rules")
  .description("List built-in rules")
  .action(() => {
    for (const id of ruleIds)
      process.stdout.write(id + "  " + ruleInfo[id].description + "\n");
  });
program
  .command("explain <rule>")
  .description("Explain a built-in rule")
  .action((id: RuleId) => {
    if (!Object.hasOwn(ruleInfo, id))
      throw new CommanderError(
        2,
        "unknown-rule",
        "Unknown rule. Run stale rules.",
      );
    process.stdout.write(
      id + "\n" + ruleInfo[id].description + "\n" + ruleInfo[id].fix + "\n",
    );
  });

try {
  if (!argv.length) program.outputHelp();
  else await program.parseAsync();
} catch (error) {
  if (!(error instanceof CommanderError)) throw error;
  if (!error.exitCode) process.exitCode = 0;
  else {
    const wantsJson =
      argv.includes("--format=json") ||
      argv.some(
        (argument, index) =>
          argument === "--format" && argv[index + 1] === "json",
      );
    const report = failure(
      { mode: argv.includes("check") ? "check" : "scan", failOn: "confirmed" },
      "invalid-options",
      error.message,
    );
    output(report, wantsJson ? "json" : "text", false, terminalWidth);
    process.exitCode = 2;
  }
}
