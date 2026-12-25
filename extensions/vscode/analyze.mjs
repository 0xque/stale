import { realpathSync } from "node:fs";
import { findRoot } from "../../dist/snapshot.js";
import { safe } from "../../dist/report.js";
import { run } from "../../dist/run.js";
import { ruleIds } from "../../dist/policy.js";

export function analyzeFolder(folder, mode, deadline) {
  // A workspace may be a subdirectory of a larger, untrusted repository.
  const { root } = findRoot(folder);
  if (root !== realpathSync(folder))
    return { error: "Open the repository root to check this workspace." };
  const report = run(
    {
      root,
      mode,
      rules: ruleIds,
      failOn: "none",
      verbose: false,
      repairs: true,
    },
    deadline,
  );
  if (!report.complete)
    return {
      error: safe(
        report.diagnostics[0]?.message ?? "Documentation scan did not finish.",
      ),
    };
  const files = new Map();
  for (const finding of report.findings) {
    if (finding.classification === "unchecked") continue;
    const { path, startLine, startColumn, endLine, endColumn } =
      finding.claim.span;
    const file = files.get(path) ?? { path, diagnostics: [], fixes: [] };
    file.diagnostics.push({
      ruleId: finding.ruleId,
      message: safe(finding.message),
      error:
        finding.classification === "confirmed" && finding.severity === "error",
      start: [startLine - 1, startColumn - 1],
      end: [endLine - 1, endColumn - 1],
    });
    files.set(path, file);
  }
  for (const { path, lines } of report.repairs) {
    const file = files.get(path);
    if (file)
      file.fixes = lines.map(({ line, before, after }) => ({
        line: line - 1,
        before,
        after,
      }));
  }
  return {
    files: [...files.values()],
    documents: report.coverage.documents,
    unchecked: report.coverage.unchecked,
  };
}
