import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import { expect, test } from "vitest";
import { IncrementalScan } from "../src/incremental.js";
import { ruleIds } from "../src/policy.js";
import { run } from "../src/run.js";
import { reportFor, sanitizeReport, version } from "../src/report.js";
const read = (name) =>
  JSON.parse(readFileSync(new URL("../" + name, import.meta.url), "utf8"));

test("the public schema describes scan, watch and incomplete reports and tracks every built-in rule", () => {
  const schema = read("docs/report.schema.json");
  const validate = new Ajv2020().compile(schema);
  expect(
    validate(reportFor("check", "confirmed")),
    JSON.stringify(validate.errors),
  ).toBe(true);
  expect(schema.$defs.ruleId.enum).toEqual(ruleIds);
  const root = mkdtempSync(join(tmpdir(), "stale-schema-"));
  try {
    const write = (name, text) => writeFileSync(join(root, name), text);
    write(
      "README.md",
      [
        "# Examples",
        "![asset](gone.png)",
        "[link](File.md)",
        "",
        "<<< @/index.ts#gone",
        "",
        "`make missing`",
        "",
        "```ts",
        "import { init } from 'demo';",
        "init();",
        "```",
      ].join("\n"),
    );
    write("index.ts", "export function init(name: string) {}\n");
    write("Makefile", "all:\n\t@echo yes\n");
    write("package.json", '{"name":"demo","exports":"./index.ts"}');
    write("file.md", "# Guide\n");
    const report = sanitizeReport(
      run(
        {
          root,
          mode: "scan",
          failOn: "confirmed",
          verbose: true,
          rules: ruleIds,
          repairs: true,
          references: true,
        },
        () => {},
        new IncrementalScan(),
      ),
    );
    expect(report.summary.newConfirmed).toBe(5);
    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
    report.findings[0].claim.internal = {};
    expect(validate(report)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the CLI and the two extension manifests use the package version", () => {
  for (const path of [
    "package.json",
    "extensions/browser/manifest.json",
    "extensions/vscode/package.json",
  ]) {
    expect(read(path).version).toBe(version);
  }
});
