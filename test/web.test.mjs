import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, test, vi } from "vitest";
import scan from "../api/scan.mjs";

function response() {
  return {
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.code = code;
      return this;
    },
    json(body) {
      return body;
    },
    send(body) {
      return body;
    },
  };
}

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "repo-"));
  const git = (...args) => execFileSync("git", args, { cwd });
  try {
    git("init", "-q");
    const archives = new Map();
    function snapshot() {
      git("add", "-A");
      git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-qm",
        "doc",
      );
      const sha = git("rev-parse", "HEAD").toString().trim();
      archives.set(
        sha,
        git("archive", "--format=tar.gz", "--prefix=fixture/", "HEAD"),
      );
      return sha;
    }
    writeFileSync(
      join(cwd, "README.md"),
      "[old](missing.md)\n[go](guide.md)\n",
    );
    writeFileSync(join(cwd, "guide.md"), "# Hello\n");
    const base = snapshot();
    renameSync(join(cwd, "guide.md"), join(cwd, "new.md"));
    const head = snapshot();
    const call = vi.fn(async (url, { redirect }) => {
      expect(redirect).toBe("error");
      if (url === "https://api.github.com/repos/org/repo/pulls/42")
        return Response.json({
          base: { sha: "b".repeat(40) },
          head: { sha: head },
        });
      if (
        url.startsWith(
          "https://api.github.com/repos/org/repo/compare/" +
            "b".repeat(40) +
            "..." +
            head,
        )
      )
        return Response.json({ merge_base_commit: { sha: base } });
      const ref = url.split("/tar.gz/")[1];
      const tar = archives.get(ref === "v1" ? base : ref === "v2" ? head : ref);
      return tar ? new Response(tar) : new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", call);
    return { call, base, head };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
afterEach(() => vi.unstubAllGlobals());
test.each([
  { url: "https://github.com/org/repo/pull/42" },
  { url: "https://github.com/org/repo/pull/42/files" },
  { url: "org/repo", base: "v1", head: "v2" },
])(
  "PRs and release comparisons return revision evidence, existing vs new issues and an applicable patch for $url",
  async (body) => {
    const { base, head, call } = fixture();
    const res = response();
    const data = await scan({ method: "POST", body }, res);
    expect(res.code, JSON.stringify(data)).toBe(200);
    expect(data).toMatchObject({
      repo: "org/repo",
      sha: head,
      baseSha: base,
      summary: { newConfirmed: 1, existing: 1 },
      results: [
        { line: 2, lifecycle: "regression" },
        { line: 1, lifecycle: "existing" },
      ],
      references: expect.arrayContaining([
        expect.objectContaining({
          source: "guide.md",
          path: "README.md",
          line: 2,
          state: "invalid",
        }),
      ]),
    });
    expect(data.patch).toContain("+[go](new.md)");
    expect(call).toHaveBeenCalledTimes(body.base ? 2 : 4);
  },
);
test("invalid revisions and ambiguous PR comparisons never cause network access", async () => {
  const call = vi.fn();
  vi.stubGlobal("fetch", call);
  for (const bad of [
    { ref: "../untrusted" },
    { ref: "..%2Fsecret" },
    { base: "-help" },
    { ref: "other?token=x" },
    { head: "foo" },
    { url: "org/repo/pull/1", base: "v1" },
  ]) {
    const res = response();
    await scan({ method: "POST", body: { url: "org/repo", ...bad } }, res);
    expect(res.code).toBe(400);
  }
  expect(call).not.toHaveBeenCalled();
});
test("README badge uses a single immutable revision and reports only verified issues", async () => {
  const { head, call } = fixture();
  const { default: badge } = await import("../api/badge.mjs");
  const res = response();
  const svg = await badge(
    { method: "GET", query: { repo: "org/repo", ref: head } },
    res,
  );
  expect(res.code).toBe(200);
  expect(svg).toContain("2 confirmed");
  expect(res.headers["Content-Type"]).toMatch(/image\/svg/);
  expect(call).toHaveBeenCalledTimes(1);
});

test("a Git archive symlink is unavailable evidence, never a missing document or a repair", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "stale-link-"));
  const git = (...args) => execFileSync("git", args, { cwd });
  try {
    git("init", "-q");
    writeFileSync(
      join(cwd, "README.md"),
      "[linked](aliased.md)\n[nested](assets/one.png)\n",
    );
    git("add", "README.md");
    const hash = execFileSync("git", ["hash-object", "-w", "--stdin"], {
      cwd,
      input: "../outside",
    })
      .toString()
      .trim();
    for (const path of ["aliased.md", "assets"])
      git(
        "update-index",
        "--add",
        "--cacheinfo",
        "120000," + hash + "," + path,
      );
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "symlink",
    );
    const bytes = git("archive", "--format=tar.gz", "--prefix=repo/", "HEAD");
    vi.stubGlobal("fetch", async () => new Response(bytes));
    const res = response();
    const data = await scan({ method: "POST", body: { url: "org/repo" } }, res);
    expect(res.code).toBe(200);
    expect(data.results).toEqual([]);
    expect(data.coverage).toMatchObject({ skippedDocuments: 1, unchecked: 2 });
    expect(data.patch).toBeUndefined();
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
