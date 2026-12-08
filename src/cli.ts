#!/usr/bin/env node
import { fork } from "node:child_process";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import {
  Command,
  CommanderError,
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

type Options = Omit<Request, "mode" | "rules"> & {
  rule: Request["rules"];
  format: Format;
  color: boolean;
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

const program = new Command()
  .name("stale")
  .description("Catch broken documentation before someone else does.")
  .version(version)
  .exitOverride()
  .configureOutput({ writeErr: () => {} });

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
    .option("--no-color", "disable terminal colors");
}

async function execute(mode: Request["mode"], parsed: Options) {
  const { format, color, rule, ...args } = parsed;
  const request: Request = {
    ...args,
    mode,
    rules: rule.length ? [...new Set(rule)] : ruleIds,
  };
  let problem: string | undefined;
  if (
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
    output(
      report,
      format,
      request.verbose,
      color && !!process.stdout.isTTY && process.env.NO_COLOR === undefined,
    );
    process.exitCode = report.exitCode;
  } catch {
    process.stderr.write("stale: Could not write the requested report.\n");
    process.exitCode = 2;
  }
}

options(
  program
    .command("scan")
    .description("Scan current or historical documentation"),
)
  .option("--ref <ref>", "scan an immutable Git commit")
  .action((parsed: Options) => execute("scan", parsed));
options(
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

const argv = process.argv.slice(2);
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
    output(report, wantsJson ? "json" : "text", false, false);
    process.exitCode = 2;
  }
}
