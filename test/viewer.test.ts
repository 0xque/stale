import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { afterEach, expect, test, vi } from "vitest";
import { write } from "./fixture.js";

const bin = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const folders: string[] = [];
const fresh = () => {
  const root = mkdtempSync(join(tmpdir(), "stale-viewer-"));
  folders.push(root);
  return root;
};

afterEach(() => {
  for (const folder of folders.splice(0))
    rmSync(folder, { recursive: true, force: true });
});

const preload =
  "data:text/javascript," +
  encodeURIComponent(`
  Object.assign(process.stdin, {
    isTTY: true, isRaw: false,
    setRawMode(raw) { this.isRaw = raw; process.stderr.write("raw=" + raw + "\\n"); return this; },
  });
  Object.assign(process.stdout, { isTTY: true, columns: 104, rows: 24, hasColors: () => true });
  process.on("message", ({ columns, rows }) => {
    Object.assign(process.stdout, { columns, rows });
    process.stdout.emit("resize");
  });
  process.channel.unref();
`);

function launch(root: string, ...args: string[]) {
  const child = spawn(process.execPath, ["--import", preload, bin, ...args], {
    cwd: root,
    stdio: ["pipe", "pipe", "pipe", "ipc"],
    env: { ...process.env, TERM: "xterm-256color" },
  });
  const { stdin, stdout: out, stderr: err } = child;
  if (!stdin || !out || !err)
    throw new Error("Viewer test requires piped streams.");
  let stdout = "";
  let stderr = "";
  out.setEncoding("utf8").on("data", (text: string) => (stdout += text));
  err.setEncoding("utf8").on("data", (text: string) => (stderr += text));
  const closed = once(child, "close");
  const screen = () =>
    stripVTControlCharacters(stdout.slice(stdout.lastIndexOf("\x1b[H")));
  const wait = (text: string) =>
    vi.waitFor(() => expect(screen()).toContain(text), { timeout: 15_000 });
  return {
    child,
    stdin,
    wait,
    screen,
    closed,
    stdout: () => stdout,
    stderr: () => stderr,
  };
}

test("browses, resizes, scrolls, and resets a monochrome viewer before restoring the terminal", async () => {
  const root = fresh();
  write(root, "a.md", "[First](./one-missing.md)\n");
  write(root, "b.md", "[Second](./two-missing.md)\n");
  const view = launch(root, "scan", "--interactive", "--no-color");
  try {
    await view.wait("Findings  1 / 2");
    expect(view.screen()).toContain(" │ Evidence");
    expect(view.screen()).toContain("> a.md:1:1");
    view.stdin.write("\x1b[B");
    await view.wait("Findings  2 / 2");
    expect(view.screen()).toContain(
      "Local link target two-missing.md is missing.",
    );
    view.child.send({ columns: 44, rows: 15 });
    await vi.waitFor(() => expect(view.screen()).not.toContain(" │ Evidence"), {
      timeout: 15_000,
    });
    expect(view.screen()).toContain("> b.md:1:1");
    view.stdin.write("\x1b[6~");
    await view.wait("Source");
    view.stdin.write("r");
    await view.wait("Findings  1 / 2");
    expect(view.screen()).toContain("ERROR");
    view.stdin.write("q");
    expect((await view.closed)[0]).toBe(1);
    expect(view.stdout()).toContain("\x1b[?1049h\x1b[?25l");
    expect(view.stdout().endsWith("\x1b[?25h\x1b[?1049l")).toBe(true);
    expect(view.stdout()).not.toContain("\x1b[1m");
    expect(view.stdout()).not.toContain("\x1b[35m");
    expect(view.stderr()).toBe("raw=true\nraw=false\n");
  } finally {
    view.child.kill();
  }
});

test("keeps success and operational exits when opening the viewer", async () => {
  const root = fresh();
  const good = launch(root, "scan", "--interactive");
  try {
    await good.wait("No supported claims were found.");
    good.stdin.write("\x03");
    expect((await good.closed)[0]).toBe(0);
    expect(good.stdout()).toContain("\x1b[?25h\x1b[?1049l");
  } finally {
    good.child.kill();
  }
  const bad = launch(root, "check", "--interactive");
  try {
    expect((await bad.closed)[0]).toBe(2);
    expect(bad.stdout()).not.toContain("\x1b[?1049h");
    expect(bad.stderr()).toContain("This mode requires a Git working tree.");
  } finally {
    bad.child.kill();
  }
});

test("rejects interactive requests in pipes and machine formats without changing output formats", () => {
  const root = fresh();
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [bin, ...args], {
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
    });
  const piped = run("scan", "--interactive");
  expect(piped.status).toBe(2);
  expect(piped.stderr).toContain(
    "requires a terminal for both input and output",
  );
  expect(piped.stdout).not.toContain("\x1b");
  const machine = run("scan", "--interactive", "--format", "json");
  expect(machine.status).toBe(2);
  expect(JSON.parse(machine.stdout)).toMatchObject({
    exitCode: 2,
    diagnostics: [{ message: "--interactive requires --format text." }],
  });
});

test("toggles unchecked claims without restarting the scan", async () => {
  const root = fresh();
  write(root, "README.md", "```sh\necho hello\n```\n");
  const view = launch(root, "scan", "--interactive");
  try {
    await view.wait("Press u");
    view.stdin.write("u");
    await view.wait("UNCHECKED");
    view.stdin.write("u");
    await view.wait("Press u");
    view.stdin.write("q");
    expect((await view.closed)[0]).toBe(0);
  } finally {
    view.child.kill();
  }
});
