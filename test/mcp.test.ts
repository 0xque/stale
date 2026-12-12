import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { init, commit, write, git } from "./fixture.js";

test("stdio tools use only the launch directory, preserve the index and never execute the target", () => {
  const root = mkdtempSync(join(tmpdir(), "stale-mcp-"));
  try {
    init(root);
    const trap = "require('node:fs').writeFileSync('EXECUTED','bad')";
    write(
      root,
      "package.json",
      JSON.stringify({
        bin: { widget: "cli.js" },
        scripts: { build: "node cli.js", postinstall: "node cli.js" },
      }),
    );
    write(
      root,
      "cli.js",
      trap +
        ";require('node:util').parseArgs({options:{old:{type:'boolean'}}})",
    );
    write(root, "AGENTS.md", "`widget --old` and `pnpm build`");
    const base = commit(root, "base");
    write(
      root,
      "cli.js",
      trap + ";require('node:util').parseArgs({options:{}})",
    );
    commit(root, "remove flag");
    write(root, "README.md", "[broken](gone.md)");
    git(root, "add", "README.md");
    write(root, "README.md", "fixed");
    const snapshot = () =>
      readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => [
          join(e.parentPath, e.name),
          readFileSync(join(e.parentPath, e.name), "hex"),
        ])
        .sort();
    const before = snapshot();
    const call = (name: string, args = {}) => ({
      method: "tools/call",
      params: { name, arguments: args },
    });
    const input =
      [
        { method: "initialize", params: { protocolVersion: "2025-06-18" } },
        { method: "notifications/initialized", id: undefined },
        { method: "tools/list" },
        call("stale_rules"),
        call("stale_scan"),
        call("stale_check", { base }),
        call("stale_check", { staged: true }),
        call("stale_check", { base, staged: true }),
        call("stale_scan", { root: ".." }),
        call("write"),
      ]
        .map((item, id) => JSON.stringify({ jsonrpc: "2.0", id, ...item }))
        .join("\n") + "\n";
    const child = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../dist/mcp.js", import.meta.url))],
      {
        cwd: root,
        input,
        encoding: "utf8",
        env: { ...process.env, GITHUB_STEP_SUMMARY: join(root, "summary") },
      },
    );
    expect(child.status, child.stderr).toBe(0);
    expect(child.stderr).toBe("");
    const responses = child.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(responses.map((r) => r.id)).toEqual([0, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(responses[0].result.protocolVersion).toBe("2025-06-18");
    expect(responses[1].result.tools).toHaveLength(3);
    expect(
      responses[2].result.structuredContent.rules["cli.flag-missing"],
    ).toBeDefined();
    expect(responses[3].result.structuredContent.exitCode).toBe(0);
    expect(responses[4].result.structuredContent.findings[0].ruleId).toBe(
      "cli.flag-missing",
    );
    expect(responses[5].result.structuredContent).toMatchObject({
      exitCode: 1,
      findings: expect.arrayContaining([
        expect.objectContaining({
          ruleId: "file.link-missing",
          classification: "confirmed",
        }),
      ]),
    });
    for (const response of responses.slice(6))
      expect(response.error.code).toBe(-32602);
    expect(snapshot()).toEqual(before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
