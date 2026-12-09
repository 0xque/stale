import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "stale-demo-"));
const executable = process.argv[2]
  ? resolve(process.argv[2])
  : process.execPath;
const localBin = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const cliPrefix = process.argv[2] ? [] : [localBin];
function git(...args) {
  const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function show(label, args, expected) {
  process.stdout.write("\n" + label + "\n$ stale " + args.join(" ") + "\n");
  const result = spawnSync(executable, [...cliPrefix, ...args], {
    cwd: dir,
    stdio: ["ignore", "inherit", "inherit"],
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
  writeFileSync(
    join(dir, "README.md"),
    "# SDK\n\nCreate a client.\n\nExample:\n\n```ts\nimport { createClient } from '@demo/sdk';\n```\n",
  );
  writeFileSync(join(dir, "package.json"), '{"workspaces":["packages/*"]}');
  mkdirSync(join(dir, "packages/sdk/src"), { recursive: true });
  writeFileSync(
    join(dir, "packages/sdk/package.json"),
    '{"name":"@demo/sdk","exports":"./src/index.ts"}',
  );
  const entry = join(dir, "packages/sdk/src/index.ts");
  writeFileSync(entry, "\n\nexport function createClient() {}\n");
  git("add", ".");
  git("commit", "-qm", "Document the public SDK");
  git("tag", "A");
  git("switch", "-qc", "removed");
  writeFileSync(entry, "export const replacement = 1;\n");
  git("commit", "-qam", "Remove the public export");
  git("tag", "B");
  assert.equal(git("diff", "A", "B", "--", "README.md"), "");
  git("switch", "-qc", "ambiguous", "A");
  writeFileSync(entry, "export * from './unavailable.js';\n");
  git("commit", "-qam", "Reference an unresolved star export");
  git("tag", "C");
  assert.match(
    readFileSync(join(dir, "README.md"), "utf8"),
    /import \{ createClient \}/,
  );
  process.stdout.write(
    "Stale " +
      spawnSync(executable, [...cliPrefix, "--version"], {
        cwd: dir,
        encoding: "utf8",
      }).stdout.trim() +
      " | Synthetic Git fixture\n",
  );
  show("A  Valid documented export", ["scan", "--ref", "A"], 0);
  show(
    "B  Removed export, unchanged README",
    ["check", "--base", "A", "--head", "B", "--direct"],
    1,
  );
  show(
    "C  Unresolved source graph",
    ["check", "--base", "A", "--head", "C", "--direct", "--verbose"],
    0,
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
