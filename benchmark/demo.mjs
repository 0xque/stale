import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const interactive = args.includes("--interactive");
const executableArg = args.find((arg) => arg !== "--interactive");
if (interactive && (!process.stdin.isTTY || !process.stdout.isTTY)) {
  process.stderr.write("Run the interactive demo in a terminal.\n");
  process.exit(2);
}
const executable = executableArg ? resolve(executableArg) : process.execPath;
const localBin = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const cliPrefix = executableArg ? [] : [localBin];
const dir = mkdtempSync(join(tmpdir(), "stale-demo-"));
function git(...args) {
  const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function show(label, args, expected) {
  process.stdout.write("\n" + label + "\n$ stale " + args.join(" ") + "\n");
  const result = spawnSync(executable, [...cliPrefix, ...args], {
    cwd: dir,
    stdio: [
      args.includes("--interactive") ? "inherit" : "ignore",
      "inherit",
      "inherit",
    ],
    windowsHide: true,
  });
  process.stdout.write("Exit: " + result.status + "\n");
  assert.equal(result.status, expected);
}
try {
  git("init", "-q", "-b", "valid");
  git("config", "user.name", "Stale Fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "commit.gpgsign", "false");
  const write = (file, text) => writeFileSync(join(dir, file), text);
  mkdirSync(join(dir, "docs"));
  write("README.md", "```sh\nwidget --compact\n```\n");
  write("AGENTS.md", "```sh\npnpm build\n```\n");
  write("docs/start.mdx", "[Setup](./guide#setup)\n");
  function revision(flag, heading, scripts) {
    write(
      "package.json",
      JSON.stringify({ bin: { widget: "./cli.js" }, scripts }),
    );
    write(
      "cli.js",
      `import {parseArgs} from 'node:util'; parseArgs({options:{${flag}:{type:'boolean'}}});`,
    );
    write("docs/guide.mdx", "# " + heading + "\n");
  }
  revision("compact", "Setup", { build: "tsc" });
  git("add", ".");
  git("commit", "-qm", "Working examples");
  revision("short", "Install", {});
  show(
    "Rename --compact and Setup, remove build",
    ["check", ...(interactive ? ["--interactive"] : [])],
    1,
  );
  write("README.md", "```sh\nwidget --short\n```\n");
  write("AGENTS.md", "No build step required.\n");
  write("docs/start.mdx", "[Install](./guide#install)\n");
  show("Update the three examples", ["check"], 0);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
