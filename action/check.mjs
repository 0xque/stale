import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const { STALE_BASE, STALE_HEAD, STALE_PATH, STALE_FAIL_ON, GITHUB_WORKSPACE } =
  process.env;

try {
  if (!oid.test(STALE_BASE ?? "") || !oid.test(STALE_HEAD ?? "")) {
    throw new Error("Stale Action requires full base and head commit SHAs.");
  }
  if (
    !GITHUB_WORKSPACE ||
    !["confirmed", "review", "none"].includes(STALE_FAIL_ON ?? "confirmed")
  ) {
    throw new Error(
      "Stale Action requires a GitHub workspace and valid fail-on value.",
    );
  }
  const workspace = realpathSync(GITHUB_WORKSPACE);
  const root = realpathSync(resolve(workspace, STALE_PATH || "."));
  const location = relative(workspace, root);
  if (
    isAbsolute(location) ||
    location === ".." ||
    location.startsWith(".." + sep)
  ) {
    throw new Error("Target checkout is outside the GitHub workspace.");
  }
  const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  const result = spawnSync(
    process.execPath,
    [
      cli,
      "check",
      "--base",
      STALE_BASE,
      "--head",
      STALE_HEAD,
      "--root",
      root,
      "--format",
      "github",
      "--fail-on",
      STALE_FAIL_ON ?? "confirmed",
    ],
    { stdio: "inherit", windowsHide: true },
  );
  process.exitCode = result.status ?? 2;
} catch (error) {
  process.stderr.write(
    "stale: " +
      (error.code ? "Could not open the GitHub workspace." : error.message) +
      "\n",
  );
  process.exitCode = 2;
}
