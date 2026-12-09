import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function git(root: string, ...args: string[]) {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
  }).trim();
}

export function write(root: string, path: string, data: string) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}

export function init(root: string) {
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Stale Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  git(root, "config", "commit.gpgsign", "false");
}

export function commit(root: string, message: string) {
  git(root, "add", "--all");
  git(root, "commit", "-qm", message);
  return git(root, "rev-parse", "HEAD");
}

export const packagePath = "packages/sdk";
export const entry = packagePath + "/src/index.ts";
export const readme =
  "# SDK\n\nCreate a client.\n\nExample:\n\n```ts\nimport { createClient } from '@demo/sdk';\n```\n";

export function sdk(root: string) {
  init(root);
  write(root, "README.md", readme);
  write(root, "package.json", '{"private":true,"workspaces":["packages/*"]}');
  write(
    root,
    packagePath + "/package.json",
    '{"name":"@demo/sdk","exports":"./src/index.ts"}',
  );
  write(root, entry, "\n\nexport function createClient() {}\n");
  return commit(root, "Document the public SDK");
}
