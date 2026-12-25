import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  existsSync,
  renameSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { beforeEach, afterEach, expect, test } from "vitest";
import { init, commit, write, git } from "./fixture.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "stale-workflows-"));
  init(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const bin = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
function cli(...args: string[]) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 25_000,
  });
}

test("explains valid and invalid lines, follows dependencies, compares releases, traces the latest break across line shifts and emits SARIF", () => {
  write(root, "README.md", "# Intro\n[Go](guide.md)\n[Other](other.md)\n");
  write(root, "guide.md", "# Guide\n");
  write(root, "other.md", "# Other\n");
  commit(root, "initial");
  git(root, "tag", "v1.0.0");
  rmSync(join(root, "guide.md"));
  commit(root, "original break");
  write(root, "guide.md", "# Guide\n");
  const good = commit(root, "repair");
  rmSync(join(root, "guide.md"));
  const bad = commit(root, "remove guide again");
  write(root, "README.md", "# Intro\n\n[Go](guide.md)\n[Other](other.md)\n");
  commit(root, "shift lines");
  expect(cli("impact", "guide.md").stdout).toContain("README.md:3");
  expect(cli("impact", "guide.md").stdout).not.toContain("README.md:4");
  expect(cli("why", "README.md:4").stdout).toContain("Link target exists");
  expect(cli("why", "README.md:3").stdout).toContain("guide.md");
  const since = cli("scan", "--since", "v1.0.0", "--format", "sarif");
  expect(since.status).toBe(1);
  expect(JSON.parse(since.stdout)).toMatchObject({
    version: "2.1.0",
    runs: [
      {
        results: [
          {
            ruleId: "file.link-missing",
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: "README.md" },
                  region: { startLine: 3 },
                },
              },
            ],
          },
        ],
      },
    ],
  });
  const trace = cli("bisect", "README.md:3", "--format", "json");
  expect(trace.status, trace.stderr).toBe(0);
  expect(JSON.parse(trace.stdout)).toMatchObject({
    commit: bad,
    parent: good,
    subject: "remove guide again",
    ruleId: "file.link-missing",
  });
  expect(git(root, "status", "--porcelain")).toBe("");
});

test("fix previews before writing, handles an exact move and is idempotent", () => {
  write(root, "README.md", "[Text](old.md)\n");
  write(root, "old.md", "hello\n");
  commit(root, "initial");
  renameSync(join(root, "old.md"), join(root, "new.md"));
  const preview = cli("fix", "--dry-run");
  expect(preview.status).toBe(0);
  expect(preview.stdout).toContain("+[Text](new.md)");
  expect(readFileSync(join(root, "README.md"), "utf8")).toBe(
    "[Text](old.md)\n",
  );
  expect(cli("fix").status).toBe(0);
  expect(readFileSync(join(root, "README.md"), "utf8")).toBe(
    "[Text](new.md)\n",
  );
  expect(cli("fix").stdout).toContain("No verified fixes");
  expect(cli("check").status).toBe(0);
});

test("hook checks only staged files, installs idempotently and leaves other hooks alone", () => {
  write(root, "README.md", "[Text](old.md)\n");
  write(root, "old.md", "test\n");
  commit(root, "start");
  expect(cli("hook", "install").status).toBe(0);
  expect(cli("hook", "install").status).toBe(0);
  rmSync(join(root, "old.md"));
  git(root, "add", "-A");
  write(root, "old.md", "not staged\n");
  expect(
    spawnSync("git", ["commit", "-qm", "should fail"], { cwd: root }).status,
  ).not.toBe(0);
  expect(cli("hook", "remove").status).toBe(0);
  expect(existsSync(join(root, ".git/hooks/pre-commit"))).toBe(false);
  write(root, ".git/hooks/pre-commit", "#!/bin/sh\nexit 0\n");
  expect(cli("hook", "install").status).toBe(2);
  expect(cli("hook", "remove").status).toBe(2);
  expect(readFileSync(join(root, ".git/hooks/pre-commit"), "utf8")).toContain(
    "exit 0",
  );
});

test("watch reuses unaffected claims and invalidates headings, policy and inventory changes", async () => {
  const { spawn } = await import("node:child_process");
  const { createInterface } = await import("node:readline");
  write(root, "README.md", "[heading](guide.md#topic) [other](other.md)\n");
  write(root, "guide.md", "# Topic\n");
  write(root, "other.md", "# Other\n");
  commit(root, "start");
  const child = spawn(process.execPath, [bin, "watch", "--format", "json"], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  const next = async () => {
    const item = await lines.next();
    if (item.done) throw new Error("Watcher stopped early");
    return JSON.parse(item.value);
  };
  try {
    expect(await next()).toMatchObject({ complete: true, exitCode: 0 });
    write(root, "guide.md", "# Changed\n");
    expect(await next()).toMatchObject({
      exitCode: 1,
      incremental: { documentsReused: 2, claimsReused: 2 },
      findings: [{ ruleId: "heading.missing" }],
    });
    write(
      root,
      ".stale.jsonc",
      '{"schemaVersion":1,"rules":{"heading.missing":"off"}}',
    );
    expect(await next()).toMatchObject({
      exitCode: 0,
      incremental: { claimsReused: 0 },
    });
    rmSync(join(root, "other.md"));
    expect(await next()).toMatchObject({
      exitCode: 1,
      findings: [{ ruleId: "file.link-missing" }],
    });
  } finally {
    child.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode) resolve();
      else child.once("exit", () => resolve());
    });
  }
}, 25000);

test("handles a new Git repository, including an index-only initial commit and a fix before HEAD exists", () => {
  write(root, "README.md", "[Read](Guide.md)\n");
  write(root, "guide.md", "# Guide\n");
  git(root, "add", "--all");
  expect(cli("why", "README.md:1").stdout).toContain("guide.md");
  expect(cli("fix").status).toBe(0);
  expect(cli("check", "--staged").status).toBe(1);
  git(root, "add", "README.md");
  expect(cli("check", "--staged").status).toBe(0);
  expect(cli("check", "--base", "missing").status).toBe(2);
});

test("impact follows barrel exports and still finds an implementation removed in the worktree", () => {
  write(
    root,
    "package.json",
    JSON.stringify({ name: "lib", exports: "./index.ts" }),
  );
  write(root, "index.ts", "export { signIn } from './auth.js';\n");
  write(root, "auth.ts", "export function signIn() {}\n");
  write(root, "README.md", "```ts\nimport { signIn } from 'lib';\n```\n");
  commit(root, "create api");
  expect(cli("impact", "auth.ts").stdout).toContain("README.md:2");
  expect(cli("impact", "index.ts").stdout).toContain("README.md:2");
  write(root, "index.ts", "export const other = 1;\n");
  rmSync(join(root, "auth.ts"));
  expect(cli("impact", "auth.ts").stdout).toContain("README.md:2");
  expect(cli("why", "README.md:2").stdout).toContain("auth.ts:1");
});

test("invalid scan arguments still produce machine-readable SARIF", () => {
  const result = cli("scan", "--not-an-option", "--format=sarif");
  expect(result.status).toBe(2);
  expect(JSON.parse(result.stdout)).toMatchObject({
    version: "2.1.0",
    runs: [{ invocations: [{ executionSuccessful: false, exitCode: 2 }] }],
  });
});
