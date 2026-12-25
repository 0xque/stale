import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decode, findRoot } from "./snapshot.js";

export function hook(root: string, operation: string) {
  if (operation !== "install" && operation !== "remove")
    throw new Error("Use stale hook install or stale hook remove.");
  const { git } = findRoot(root);
  if (!git) throw new Error("Run inside a Git working tree.");
  const location = (...args: string[]) =>
    decode(git.read(["rev-parse", "--path-format=absolute", ...args])).replace(
      /\r?\n$/,
      "",
    );
  const common = realpathSync(location("--git-common-dir"));
  const file = resolve(location("--git-path", "hooks/pre-commit"));
  if (file !== join(common, "hooks", "pre-commit"))
    throw new Error(
      "Custom hook path. Add stale check --staged to your hook manually.",
    );
  const dir = dirname(file);
  if (operation === "install") mkdirSync(dir, { recursive: true });
  const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
  const bin = fileURLToPath(new URL("./cli.js", import.meta.url));
  const body =
    "#!/bin/sh\n# Installed by Stale\nexec " +
    quote(process.execPath) +
    " " +
    quote(bin) +
    " check --staged\n";
  if (lstatSync(dir, { throwIfNoEntry: false }) && realpathSync(dir) !== dir)
    throw new Error("Refusing a linked hooks directory.");
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (
    stat &&
    (!stat.isFile() || stat.nlink !== 1 || readFileSync(file, "utf8") !== body)
  )
    throw new Error(
      "An existing pre-commit hook belongs to another tool or installation. It was left unchanged.",
    );
  if (operation === "remove") {
    if (stat) unlinkSync(file);
    return "Stale pre-commit hook is absent.";
  }
  if (!stat) writeFileSync(file, body, { flag: "wx", mode: 0o755 });
  chmodSync(file, 0o755);
  return "Pre-commit will run stale check --staged.";
}
