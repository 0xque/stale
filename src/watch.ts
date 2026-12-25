import { relative, sep } from "node:path";
import { watch } from "chokidar";
import { isolated, Session } from "./isolated.js";
import { findRoot, protectedPath, generatedPath } from "./snapshot.js";
import { output, sanitizeReport } from "./report.js";
import type { Request } from "./run.js";

export async function watchWorkspace(request: Request, json: boolean) {
  const { root } = findRoot(request.root);
  const worker = new Session();
  const watcher = watch(root, {
    ignoreInitial: true,
    followSymlinks: false,
    ignored: (path) => {
      const local = relative(root, path).split(sep).join("/");
      return protectedPath(local) || generatedPath(local);
    },
  });
  let running = false;
  let dirty = false;
  let closed = false;
  let timer: NodeJS.Timeout;
  const scan = async () => {
    if (closed) return;
    if (running) {
      dirty = true;
      return;
    }
    running = true;
    const report = await isolated({ ...request, root }, undefined, worker);
    if (!closed) {
      if (json)
        process.stdout.write(JSON.stringify(sanitizeReport(report)) + "\n");
      else {
        if (process.stdout.isTTY) process.stdout.write("\x1b[2J\x1b[H");
        output(report, "text", request.verbose);
        if (request.verbose && report.incremental)
          process.stdout.write(
            "Reused " +
              report.incremental.documentsReused +
              " documents and " +
              report.incremental.claimsReused +
              " claims.\n",
          );
        process.stdout.write("Watching for changes. Press Ctrl+C to stop.\n");
      }
    }
    running = false;
    if (dirty) {
      dirty = false;
      schedule();
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    if (!closed) timer = setTimeout(scan, 150);
  };
  return new Promise<void>((resolve) => {
    const close = () => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      process.off("SIGINT", close);
      process.off("SIGTERM", close);
      worker.close();
      void watcher.close().then(resolve);
    };
    watcher.once("ready", scan);
    watcher.on("all", schedule);
    watcher.on("error", () => {
      process.stderr.write(
        "stale: File watching failed. Check file permissions and watcher limits.\n",
      );
      process.exitCode = 2;
      close();
    });
    process.on("SIGINT", close);
    process.on("SIGTERM", close);
  });
}
