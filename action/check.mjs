import { ruleIds } from "../dist/policy.js";
import { isolated } from "../dist/isolated.js";
import { output, sanitizeReport } from "../dist/report.js";
import { updateComment } from "./comment.mjs";
import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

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
  const token = process.env.STALE_TOKEN;
  delete process.env.STALE_TOKEN;
  const report = await isolated({
    mode: "check",
    root,
    base: STALE_BASE,
    head: STALE_HEAD,
    failOn: STALE_FAIL_ON ?? "confirmed",
    rules: ruleIds,
    verbose: false,
    repairs: !!token && process.env.STALE_SUGGESTIONS !== "false",
  });
  output(report, "github", false);
  process.exitCode = report.exitCode;
  if (token && process.env.STALE_PR) {
    try {
      await updateComment(sanitizeReport(report), process.env, token);
    } catch {
      console.warn(
        "::warning::Stale could not update the PR comment. Check pull-requests write permission. Fork tokens are usually read-only.",
      );
    }
  }
} catch (error) {
  process.stderr.write(
    "stale: " +
      (error.code ? "Could not open the GitHub workspace." : error.message) +
      "\n",
  );
  process.exitCode = 2;
}
