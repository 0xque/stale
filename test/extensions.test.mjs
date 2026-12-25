import { expect, test } from "vitest";
import { scanLink } from "../extensions/browser/target.mjs";
import { analyzeFolder } from "../extensions/vscode/analyze.mjs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("GitHub button only exposes the current public repository and optional PR number", () => {
  const target = "https://stale-landing.vercel.app/scan/0xque/stale";
  expect(scanLink("/0xque/stale", "0xque/stale", "true")).toBe(target);
  expect(scanLink("/0xque/stale/issues/9", "0xque/stale", "true")).toBe(target);
  expect(scanLink("/0xque/stale/pull/27/files", "0xque/stale", "true")).toBe(
    target + "?pr=27",
  );
  expect(scanLink("/0xque/stale", "0xque/stale", "false")).toBeUndefined();
  expect(scanLink("/0xque/stale", "0xque/stale", null)).toBeUndefined();
  expect(scanLink("/other/private", "0xque/stale", "true")).toBeUndefined();
  expect(scanLink("/0xque/../secret", "0xque/..", "true")).toBeUndefined();
  expect(scanLink("/0xque/stale-old", "0xque/stale", "true")).toBeUndefined();
});

test("editor data uses zero-based UTF-16 positions, only verified edits and no example bodies", () => {
  const root = mkdtempSync(join(tmpdir(), "stale-editor-"));
  try {
    writeFileSync(
      join(root, "README.md"),
      "# Page\n\n🚀 [guide](Guide.md)\n\n[missing](none.md)\n\nThis line is private.\n",
    );
    writeFileSync(join(root, "guide.md"), "# Guide\n");
    const report = analyzeFolder(root, "scan", () => {});
    expect(report.error).toBeUndefined();
    expect(report.files).toHaveLength(1);
    const [doc] = report.files;
    expect(doc.path).toBe("README.md");
    expect(doc.diagnostics).toMatchObject([
      { ruleId: "file.case-mismatch", start: [2, 3], end: [2, 20] },
      { ruleId: "file.link-missing", start: [4, 0] },
    ]);
    expect(doc.fixes).toEqual([
      {
        line: 2,
        before: "🚀 [guide](Guide.md)",
        after: "🚀 [guide](guide.md)",
      },
    ]);
    expect(JSON.stringify(report)).not.toContain("This line is private.");
    expect(analyzeFolder(root, "check", () => {}).error).toMatch(/Git/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
