import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, platform, arch, cpus } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const root = mkdtempSync(join(tmpdir(), "stale-benchmark-"));
const stale = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const rows = readFileSync(new URL("cases.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
const competitors = process.argv[2]
  ? resolve(process.argv[2], "node_modules")
  : undefined;
const write = (cwd, path, text) => {
  const file = join(cwd, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
function run(cwd, args, bin = process.execPath, profile = false) {
  const started = performance.now();
  const meter = profile && platform() === "linux";
  const mem = join(root, "peak-rss");
  const cleanEnv = Object.fromEntries(
    ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "WINDIR", "TEMP", "TMP"]
      .filter((key) => process.env[key])
      .map((key) => [key, process.env[key]]),
  );
  const profileCommand =
    "import resource, subprocess, sys; result = subprocess.run(sys.argv[2:]); open(sys.argv[1], 'w').write(str(resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss)); sys.exit(result.returncode)";
  const result = spawnSync(
    meter ? "python3" : bin,
    meter ? ["-c", profileCommand, mem, bin, ...args] : args,
    {
      cwd,
      env: cleanEnv,
      encoding: "utf8",
      timeout: 45_000,
      maxBuffer: 12 * 1024 ** 2,
    },
  );
  assert(
    result.status !== null && result.status <= 1,
    result.stderr || result.error?.message || result.stdout,
  );
  return {
    stdout: result.stdout,
    status: result.status,
    ms: Math.round(performance.now() - started),
    ...(meter
      ? {
          peakRssKiB: Number(
            readFileSync(mem, "utf8").trim().split("\n").at(-1),
          ),
        }
      : {}),
  };
}
function git(cwd, ...args) {
  const result = run(cwd, args, "git");
  assert.equal(result.status, 0, result.stdout);
  return result.stdout.trim();
}
function init(cwd) {
  mkdirSync(cwd);
  git(cwd, "init", "-q", "-b", "main");
  git(cwd, "config", "user.name", "Stale Fixture");
  git(cwd, "config", "user.email", "fixture@example.invalid");
  git(cwd, "config", "commit.gpgsign", "false");
  write(cwd, "package.json", '{"workspaces":["packages/*"]}');
}
function commit(cwd, label) {
  git(cwd, "add", "-A");
  git(cwd, "commit", "-qm", label);
  return git(cwd, "rev-parse", "HEAD");
}
function setup(cwd, row, head) {
  const folder = dirname(row.document);
  const manifest = {
    name: "@demo/" + row.id,
    exports: "./src/index.ts",
    scripts: { preview: "echo preview" },
  };
  let doc;
  if (row.rule === "file.link-missing") {
    write(cwd, folder + "/topic.txt", "Reference\n");
    let target = "topic.txt";
    if (head && row.scenario === "file-deleted")
      rmSync(join(cwd, folder, target));
    if (head && row.scenario === "link-repaired") {
      rmSync(join(cwd, folder, target));
      write(cwd, folder + "/replacement.txt", "Replacement\n");
      target = "replacement.txt";
    }
    if (row.scenario === "generated-link") target = "dist/topic.txt";
    doc = "[Reference](./" + target + "#topic)\n";
  } else if (row.rule === "script.missing") {
    if (head && row.scenario === "script-removed")
      delete manifest.scripts.preview;
    if (head && row.scenario === "script-repaired") {
      delete manifest.scripts.preview;
      manifest.scripts.replacement = "echo replacement";
    }
    const script =
      head && row.scenario === "script-repaired" ? "replacement" : "preview";
    doc =
      "```sh\nnpm run " +
      script +
      (row.scenario === "optional-script" ? " --if-present" : "") +
      "\n```\n";
  } else {
    const original = "export function createClient() {}\n";
    const source = head
      ? ({
          "api-removed": "export const replacement = 1;\n",
          "api-alias":
            "export { factory as createClient } from './factory.js';\n",
          "api-star-unresolved": "export * from './missing.js';\n",
          "api-repaired": "export function replacement() {}\n",
        }[row.scenario] ?? original)
      : original;
    if (row.scenario === "api-generated") manifest.exports = "./dist/index.js";
    write(cwd, folder + "/src/index.ts", source);
    if (head && row.scenario === "api-alias")
      write(cwd, folder + "/src/factory.ts", "export function factory() {}\n");
    const name =
      head && row.scenario === "api-repaired" ? "replacement" : "createClient";
    doc = "```ts\nimport { " + name + " } from '" + manifest.name + "';\n```\n";
  }
  write(cwd, row.document, "# " + row.id + "\n\n" + doc);
  write(cwd, folder + "/package.json", JSON.stringify(manifest));
}
const findingsAt = (list, path) =>
  list.filter((finding) => finding.claim.span.path === path);
const report = {
  platform: platform() + "-" + arch(),
  node: process.version,
  cpu: cpus()[0]?.model,
  synthetic: [],
  competitorReports: [],
  performance: [],
};
try {
  for (const name of new Set(rows.map((row) => row.repository))) {
    const selected = rows.filter((row) => row.repository === name);
    const cwd = join(root, name);
    init(cwd);
    for (const row of selected) setup(cwd, row, false);
    const base = commit(cwd, "Document synthetic packages");
    for (const row of selected) setup(cwd, row, true);
    const head = commit(cwd, "Apply labeled documentation and source changes");
    const check = run(cwd, [
      stale,
      "check",
      "--base",
      base,
      "--head",
      head,
      "--direct",
      "--format",
      "json",
    ]);
    const scanned = run(cwd, [stale, "scan", "--format", "json"]);
    const compared = JSON.parse(check.stdout);
    const current = JSON.parse(scanned.stdout);
    for (const row of selected) {
      const checkMatches = findingsAt(compared.findings, row.document);
      const scanMatches = findingsAt(current.findings, row.document);
      const outcome = (findings) =>
        findings.some(({ classification }) => classification === "confirmed")
          ? "confirmed"
          : findings.some(
                ({ classification }) => classification === "unchecked",
              )
            ? "unchecked"
            : "clear";
      report.synthetic.push({
        id: row.id,
        rule: row.rule,
        expected: row.expected,
        check: outcome(checkMatches),
        scan: outcome(scanMatches),
      });
    }
    if (competitors && selected[0].baseline) {
      const tools = [
        [
          "doc-lag",
          [
            "scan",
            "--base",
            base,
            "--head",
            head,
            "--no-docs-sync",
            "--rank",
            "none",
            "--format",
            "json",
          ],
        ],
        [
          "docs-drift",
          [
            "--no-git",
            "--markdown",
            "packages/*/README.md",
            "--quiet",
            "--format",
            "json",
          ],
        ],
      ];
      for (const [name, args] of tools) {
        const result = run(cwd, [
          join(competitors, name, "dist", "cli.js"),
          ...args,
        ]);
        report.competitorReports.push({
          repo: selected[0].repository,
          tool: name,
          status: result.status,
          ms: result.ms,
          report: JSON.parse(result.stdout),
        });
      }
    }
  }
  for (const [size, docs, sourceFiles] of [
    ["small", 100, 1000],
    ["medium", 500, 5000],
  ]) {
    const cwd = join(root, size);
    init(cwd);
    write(
      cwd,
      "packages/sdk/package.json",
      '{"name":"@demo/sdk","exports":"./src/index.ts"}',
    );
    write(cwd, "packages/sdk/src/index.ts", "export const client = 1;");
    for (let i = 0; i < sourceFiles - 1; i++)
      write(
        cwd,
        "packages/sdk/src/module-" + i + ".ts",
        "export const item = " + i + ";",
      );
    for (let i = 0; i < docs; i++)
      write(
        cwd,
        "docs/doc-" + i + ".md",
        "```ts\nimport { client } from '@demo/sdk';\n```\n",
      );
    const head = commit(cwd, "Create a repeatable performance fixture");
    const runs = Array.from({ length: 5 }, () =>
      run(
        cwd,
        [stale, "scan", "--ref", head, "--format", "json"],
        process.execPath,
        true,
      ),
    ).map(({ stdout, ...metrics }) => {
      const scan = JSON.parse(stdout);
      assert.equal(scan.coverage.claims, docs);
      assert.equal(scan.coverage.unchecked, 0);
      return metrics;
    });
    report.performance.push({
      size,
      docs,
      sourceFiles,
      compilerGraphFiles: 1,
      runs,
    });
  }
  const expected = {
    positive: "confirmed",
    negative: "clear",
    unknown: "unchecked",
  };
  for (const row of report.synthetic) {
    for (const mode of ["scan", "check"])
      assert.equal(
        row[mode],
        expected[row.expected],
        row.id + " " + mode + " (" + row.rule + ")",
      );
  }
  console.log(
    JSON.stringify(
      report,
      (_key, value) =>
        typeof value === "string" ? value.replaceAll(root, "<fixture>") : value,
      2,
    ),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
