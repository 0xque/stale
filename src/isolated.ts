import { fork } from "node:child_process";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { defaults } from "./snapshot.js";
import { reportFor, type Report } from "./report.js";
import type { Request } from "./run.js";
export function failure(
  options: Pick<Request, "mode" | "failOn">,
  code: string,
  message: string,
) {
  const report = reportFor(options.mode, options.failOn);
  report.diagnostics.push({ code, message });
  return report;
}

export function isolated(
  request: Request,
  maxSeconds = defaults.timeoutSeconds,
): Promise<Report> {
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
      end = started + Math.min(seconds, maxSeconds) * 1000;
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
