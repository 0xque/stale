import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "stale-pack-"));
const npm = process.env.npm_execpath;
if (!npm) throw new Error("Run this check with npm run test:pack.");

function run(bin, args, cwd, expected = 0, input) {
  const result = spawnSync(bin, args, {
    cwd,
    input,
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.equal(
    result.status,
    expected,
    result.stderr || result.error?.message || result.stdout,
  );
  return result.stdout;
}

function installed(args, expected) {
  return run(
    process.execPath,
    [npm, "exec", "--offline", "--", "stale", ...args],
    temp,
    expected,
  );
}

try {
  const packed = JSON.parse(
    run(
      process.execPath,
      [npm, "pack", "--ignore-scripts", "--json", "--pack-destination", temp],
      source,
    ),
  );
  const [pack] = Object.values(packed);
  const paths = new Set(pack.files.map(({ path }) => path));
  for (const required of [
    "package.json",
    "README.md",
    "LICENSE",
    "dist/cli.js",
    "dist/worker.js",
    "dist/mcp.js",
  ])
    assert(paths.has(required), required);
  for (const path of paths)
    assert(/^(?:dist\/|package\.json$|README\.md$|LICENSE$)/.test(path), path);
  writeFileSync(join(temp, "package.json"), '{"private":true}');
  run(
    process.execPath,
    [
      npm,
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      join(temp, pack.filename),
    ],
    temp,
  );
  assert.match(
    readFileSync(
      join(temp, "node_modules", "@0xque", "stale", "dist", "cli.js"),
      "utf8",
    ),
    /^#!\/usr\/bin\/env node/,
  );
  assert.match(installed(["--help"]), /Catch broken documentation/);
  assert.equal(installed(["--version"]).trim(), pack.version);
  assert.equal(JSON.parse(installed(["scan", "--format", "json"])).exitCode, 0);
  run("git", ["init", "-q", "-b", "main"], temp);
  run(
    "git",
    [
      "-c",
      "user.name=Stale Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "--allow-empty",
      "-qm",
      "base",
    ],
    temp,
  );
  writeFileSync(join(temp, "README.md"), "[broken](./missing.md)\n");
  assert.equal(
    JSON.parse(installed(["check", "--format", "json"], 1)).findings[0]
      .lifecycle,
    "introduced",
  );
  assert.equal(
    JSON.parse(
      installed(["check", "--base", "no-such-ref", "--format", "json"], 2),
    ).exitCode,
    2,
  );
  const request = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "stale_check", arguments: {} },
  });
  const response = JSON.parse(
    run(
      process.execPath,
      [npm, "exec", "--offline", "--", "stale-mcp"],
      temp,
      0,
      request + "\n",
    ),
  );
  assert.equal(
    response.result.structuredContent.findings[0].ruleId,
    "file.link-missing",
  );
  process.stdout.write(
    "Verified packed and installed CLI and MCP (help, version, scan, check, JSON, exit 0/1/2).\n",
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
