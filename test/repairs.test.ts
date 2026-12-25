import {
  mkdtempSync,
  rmSync,
  readFileSync,
  renameSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { beforeEach, afterEach, expect, test } from "vitest";
import { run, type Request } from "../src/run.js";
import { ruleIds } from "../src/policy.js";
import { commit, init, write } from "./fixture.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "stale-fix-"));
  init(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
function plan(opts: Partial<Request> = {}) {
  const report = run(
    {
      mode: "check",
      root,
      rules: ruleIds,
      verbose: false,
      failOn: "confirmed",
      repairs: true,
      references: true,
      includeExisting: true,
      ...opts,
    },
    () => {},
  );
  expect(report.diagnostics).toEqual([]);
  return report;
}

test("a verified patch preserves URL suffixes, Unicode, spaces, CRLF and reference definitions", () => {
  write(
    root,
    "README.md",
    "🌿 [Guide](./docs/old.md?view=1#intro)\r\n\r\n![screenshot][pic]\r\n\r\n[pic]: ./art.png\r\n",
  );
  write(root, "docs/old.md", "# Intro\n");
  write(root, "Art.png", "illustration");
  commit(root, "before");
  mkdirSync(join(root, "guides"));
  renameSync(join(root, "docs/old.md"), join(root, "guides/My Guide.md"));
  const report = plan();
  expect(report.repairs).toHaveLength(1);
  expect(
    report.references?.find((r) => r.span.startLine === 1)?.evidence[0]?.path,
  ).toBe("docs/old.md");
  const [repair] = report.repairs!;
  expect(repair!.lines).toEqual([
    {
      line: 1,
      before: "🌿 [Guide](./docs/old.md?view=1#intro)",
      after: "🌿 [Guide](./guides/My%20Guide.md?view=1#intro)",
    },
    { line: 5, before: "[pic]: ./art.png", after: "[pic]: ./Art.png" },
  ]);
  const patch = repair!.patch;
  const applied = spawnSync("git", ["apply", "-"], {
    cwd: root,
    input: patch,
    encoding: "utf8",
  });
  expect(applied.stderr).toBe("");
  expect(applied.status).toBe(0);
  expect(plan()).toMatchObject({ exitCode: 0, repairs: [] });
  expect(readFileSync(join(root, "README.md"), "utf8")).toContain("intro)\r\n");
});

test("no edits for nonunique moves, changed content, missing anchor, ignored target or speculative name similarity", () => {
  write(
    root,
    "README.md",
    "[link](./old.md)\n[a](./alt.md#no)\n[missing](./file.md)\n[ignore](./.env)\n",
  );
  write(root, "old.md", "same\n");
  write(root, "file.md", "1\n");
  write(root, "Alt.md", "# Elsewhere\n");
  commit(root, "start");
  rmSync(join(root, "old.md"));
  rmSync(join(root, "file.md"));
  write(root, "new.md", "same\n");
  write(root, "new2.md", "same\n");
  write(root, "files.md", "2\n");
  expect(plan().repairs).toEqual([]);
});

test("the patch applier refuses stale plans without touching concurrent user edits", async () => {
  write(root, "README.md", "[intro](intro.md)\n");
  write(root, "Intro.md", "# Intro\n");
  commit(root, "start");
  const report = plan();
  expect(report.repairs).toHaveLength(1);
  write(root, "README.md", "[intro](intro.md)\nmy new work\n");
  const { applyRepairs } = await import("../src/repairs.js");
  expect(() => applyRepairs(root, report.repairs!)).toThrow(/changed/);
  expect(readFileSync(join(root, "README.md"), "utf8")).toContain(
    "my new work",
  );
});

test("an unrelated case match cannot override evidence for a different move", () => {
  write(root, "README.md", "[intro](intro.md)\n");
  write(root, "intro.md", "# Introduction\n");
  commit(root, "start");
  renameSync(join(root, "intro.md"), join(root, "getting-started.md"));
  write(root, "Intro.md", "# A different document\n");
  expect(plan().repairs).toEqual([]);
});

test("withdraws a planned change when its destination is removed before applying", async () => {
  write(root, "README.md", "[intro](intro.md)\n");
  write(root, "Intro.md", "# Intro\n");
  commit(root, "start");
  const repairs = plan().repairs!;
  expect(repairs).toHaveLength(1);
  rmSync(join(root, "Intro.md"));
  const { applyRepairs } = await import("../src/repairs.js");
  expect(() => applyRepairs(root, repairs)).toThrow(/changed/);
  expect(readFileSync(join(root, "README.md"), "utf8")).toBe(
    "[intro](intro.md)\n",
  );
});
