import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, test, vi } from "vitest";
import { updateComment, renderComment } from "../action/comment.mjs";
import { repository } from "../web/archive.mjs";
import scan from "../api/scan.mjs";

const env = {
  GITHUB_API_URL: "https://api.github.com",
  GITHUB_SERVER_URL: "https://github.com",
  GITHUB_REPOSITORY: "org/repo",
  STALE_HEAD: "a".repeat(40),
  STALE_PR: "42",
};
const broken = {
  complete: true,
  summary: { newConfirmed: 1, review: 0, existing: 2 },
  coverage: { unchecked: 0 },
  findings: [
    {
      claim: { span: { path: "docs/a #1).md", startLine: 7 } },
      classification: "confirmed",
      lifecycle: "regression",
      ruleId: "script.missing",
      message: "bad ` @everyone [link](https://example.org)",
    },
  ],
};
const clean = {
  ...broken,
  summary: { ...broken.summary, newConfirmed: 0 },
  findings: [],
};

test("creates a commit-pinned comment and updates only the bot's own report after fixes", async () => {
  const body = renderComment(
    broken,
    "https://github.com/org/repo",
    env.STALE_HEAD,
  );
  expect(body).toContain("/blob/" + env.STALE_HEAD + "/docs/a%20%231).md#L7");
  expect(body).not.toContain("@everyone");
  const comments = [{ id: 9, user: { login: "someone" }, body }];
  const writes = [];
  const request = async (url, { method, body }) => {
    if (method !== "GET") {
      writes.push([method, url, JSON.parse(body).body]);
      return Response.json({});
    }
    return Response.json(
      url.endsWith("/pulls/42") ? { head: { sha: env.STALE_HEAD } } : comments,
    );
  };
  await updateComment(clean, env, "token", request);
  await updateComment(
    broken,
    { ...env, STALE_HEAD: "b".repeat(40) },
    "token",
    request,
  );
  await updateComment(broken, env, "token", request);
  comments.push({ id: 10, user: { login: "github-actions[bot]" }, body });
  await updateComment(broken, env, "token", request);
  await updateComment(clean, env, "token", request);
  expect(writes).toEqual([
    ["POST", expect.stringMatching(/issues\/42\/comments$/), body],
    [
      "PATCH",
      expect.stringMatching(/issues\/comments\/10$/),
      expect.stringContaining("0 new confirmed"),
    ],
  ]);
});

test("only accepts GitHub repository names, never arbitrary fetch targets", () => {
  expect(repository("https://github.com/0xque/stale.git/")).toBe("0xque/stale");
  for (const url of [
    "https://github.com@evil.com/a/b",
    "http://localhost/x/y",
    "a/..",
    "a/b/tree/main",
    "a/%2e%2e",
    "a/b?token=x",
    "a/..git",
    null,
  ])
    expect(() => repository(url)).toThrow();
});

test("scans an actual Git archive and returns the broken line with the archive SHA", async () => {
  const root = mkdtempSync(join(tmpdir(), "stale-fixture-"));
  const git = (...args) => execFileSync("git", args, { cwd: root });
  try {
    git("init", "-q");
    writeFileSync(
      join(root, "README.md"),
      "# Example\n\n[broken](missing.md)\n",
    );
    git("add", "README.md");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.org",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "fixture",
    );
    const archive = git(
      "archive",
      "--format=tar.gz",
      "--prefix=repo-HEAD/",
      "HEAD",
    );
    const request = vi.fn(async () => new Response(archive));
    vi.stubGlobal("fetch", request);
    const res = {
      setHeader() {},
      status(code) {
        this.code = code;
        return this;
      },
      json(data) {
        return data;
      },
    };
    const result = await scan(
      { method: "POST", body: { url: "org/repo" } },
      res,
    );
    expect(request).toHaveBeenCalledWith(
      "https://codeload.github.com/org/repo/tar.gz/HEAD",
      expect.objectContaining({ redirect: "error" }),
    );
    expect(res.code).toBe(200);
    expect(result).toMatchObject({
      sha: git("rev-parse", "HEAD").toString().trim(),
      results: [{ path: "README.md", line: 3, ruleId: "file.link-missing" }],
    });
  } finally {
    vi.unstubAllGlobals();
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects unsafe archive paths before writing and ignores archive links", async () => {
  const { download } = await import("../web/archive.mjs");
  const { default: tar } = await import("tar-stream");
  const { gzipSync } = await import("node:zlib");
  const { readdirSync } = await import("node:fs");
  const root = mkdtempSync(join(tmpdir(), "stale-test-"));
  try {
    const pack = tar.pack();
    pack.entry({ name: "repo/link", type: "symlink", linkname: ".." });
    pack.entry({ name: "repo/.git/config" }, "ignored");
    pack.entry({ name: "repo/../escape" }, "unsafe");
    pack.finalize();
    const parts = [];
    for await (const chunk of pack) parts.push(chunk);
    const archive = gzipSync(Buffer.concat(parts));
    await expect(
      download(
        "org/repo",
        root,
        AbortSignal.timeout(2000),
        async () => new Response(archive),
      ),
    ).rejects.toMatchObject({ status: 422 });
    expect(readdirSync(root)).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
