import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { afterEach, describe, expect, test } from "vitest";
import type { Report } from "../src/report.js";
import {
  commit,
  git,
  init,
  sdk,
  write,
  entry,
  packagePath,
  readme,
} from "./fixture.js";

const bin = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const folders: string[] = [];
const fresh = () => {
  const root = mkdtempSync(join(tmpdir(), "stale-fixture-"));
  folders.push(root);
  return root;
};
afterEach(() => {
  for (const folder of folders.splice(0))
    rmSync(folder, { recursive: true, force: true });
});
function cli(root: string, ...args: string[]) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 15_000,
  });
}
function json(root: string, ...args: string[]) {
  const result = cli(root, ...args, "--format", "json");
  const report = JSON.parse(result.stdout) as Report;
  expect(result.stderr).toBe("");
  expect(result.status).toBe(report.exitCode);
  return report;
}

test("styles interactive help and findings while preserving plain and machine output", () => {
  const root = fresh();
  write(root, "README.md", "[broken](./missing.md)\n");
  const run = (columns: number, env: NodeJS.ProcessEnv, ...args: string[]) => {
    const terminal = `Object.assign(process.stdout, { isTTY: true, columns: ${columns}, hasColors: () => true })`;
    return spawnSync(
      process.execPath,
      [
        ...(columns
          ? ["--import", "data:text/javascript," + encodeURIComponent(terminal)]
          : []),
        bin,
        ...args,
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, NO_COLOR: undefined, FORCE_COLOR: "1", ...env },
        timeout: 15_000,
      },
    );
  };
  const plain = [
    "README.md:1:1  error  file.link-missing  [current]",
    "  Local link target missing.md is missing.",
    "  After:  missing.md — local target absent",
    "  Fix: Update the link or restore its target.",
    "",
    "1 confirmed | 0 review | 0 existing | 0 unchecked",
    "",
  ].join("\n");
  const piped = run(0, {}, "scan");
  expect(piped.status).toBe(1);
  expect(piped.stdout).toBe(plain);
  expect(run(80, { NO_COLOR: "", FORCE_COLOR: undefined }, "scan").stdout).toBe(
    plain,
  );
  expect(run(80, {}, "scan", "--no-color").stdout).toBe(plain);
  const machine = run(80, { NO_COLOR: undefined }, "scan", "--format", "json");
  expect(machine.status).toBe(1);
  expect(machine.stdout).toBe(stripVTControlCharacters(machine.stdout));
  expect(JSON.parse(machine.stdout)).toMatchObject({ exitCode: 1 });
  const failure = run(0, {}, "check");
  expect(failure.status).toBe(2);
  expect(failure.stdout).toBe("Analysis incomplete (exit 2).\n");
  expect(failure.stderr).toBe(
    "stale: This mode requires a Git working tree.\n",
  );

  for (const width of [42, 80]) {
    const help = run(width, { NO_COLOR: undefined }, "check", "--help");
    const stripped = stripVTControlCharacters(help.stdout);
    expect(help.status).toBe(0);
    expect(help.stdout).not.toBe(stripped);
    expect(stripped).toContain("Examples:\n  stale check --staged");
    expect(stripped.split("\n").every((line) => line.length <= width)).toBe(
      true,
    );
  }
  const styled = run(42, { NO_COLOR: undefined }, "scan");
  const stripped = stripVTControlCharacters(styled.stdout);
  expect(styled.status).toBe(1);
  expect(styled.stdout).not.toBe(stripped);
  expect(stripped).toContain("ERROR  file.link-missing · current");
  expect(stripped).toContain("Source  README.md:1:1");
  expect(stripped.split("\n").every((line) => line.length <= 42)).toBe(true);
});

describe("immutable public API checks", () => {
  test("reports an unchanged README, respects all snapshots and never runs target code", () => {
    const root = fresh();
    const base = sdk(root);
    write(
      root,
      entry,
      "import('node:fs').then(fs => fs.writeFileSync('ran.marker', 'wrong'));\nexport const replacement = 1;",
    );
    git(root, "add", "--", entry);
    write(root, entry, "export function createClient() {}");
    expect(json(root, "check").exitCode).toBe(0);
    expect(json(root, "check", "--staged")).toMatchObject({
      exitCode: 1,
      findings: [{ lifecycle: "regression" }],
    });
    git(root, "commit", "-qm", "Remove SDK export");
    const head = git(root, "rev-parse", "HEAD");
    const compare = json(
      root,
      "check",
      "--base",
      base,
      "--head",
      head,
      "--direct",
    );
    expect(compare).toMatchObject({
      exitCode: 1,
      complete: true,
      snapshots: { base: { id: base }, head: { id: head } },
      findings: [
        {
          ruleId: "api.export-removed",
          message: "createClient is no longer exported by @demo/sdk.",
          classification: "confirmed",
          lifecycle: "regression",
          claim: { span: { path: "README.md", startLine: 8, startColumn: 10 } },
          before: [{ path: entry, line: 3 }],
          after: [{ path: entry }],
        },
      ],
    });
    expect(
      json(root, "check", "--base", base, "--head", head, "--direct"),
    ).toEqual(compare);
    expect(json(root, "scan", "--ref", base).exitCode).toBe(0);
    expect(json(root, "scan", "--ref", head).exitCode).toBe(1);
    expect(readFileSync(join(root, "README.md"), "utf8")).toBe(readme);
    expect(existsSync(join(root, "ran.marker"))).toBe(false);
  });

  test("preserves an alias, exports maps, namespace semantics and incomplete graphs", () => {
    const root = fresh();
    const base = sdk(root);
    write(root, entry, "export { renamed as createClient } from './api.js';");
    write(root, packagePath + "/src/api.ts", "export function renamed() {}");
    const barrel = commit(root, "Preserve the public name through a barrel");
    expect(
      json(root, "check", "--base", base, "--head", barrel, "--direct")
        .exitCode,
    ).toBe(0);
    write(root, entry, "export * from './missing.js';");
    const brokenGraph = commit(
      root,
      "Point a star export at an unavailable module",
    );
    expect(
      json(root, "check", "--base", base, "--head", brokenGraph, "--direct"),
    ).toMatchObject({
      exitCode: 0,
      coverage: { unchecked: 1 },
      findings: [{ classification: "unchecked", lifecycle: "unknown" }],
    });
    write(
      root,
      packagePath + "/package.json",
      '{"name":"@demo/sdk","exports":{"./util":{"require":"./index.cjs","import":"./src/index.ts","default":"./alternate.js"}}}',
    );
    write(
      root,
      entry,
      "export default class SDK {}\nexport type ClientOptions = string;",
    );
    write(
      root,
      "README.md",
      "```ts\nimport SDK, { type ClientOptions } from '@demo/sdk/util';\n```\n",
    );
    expect(json(root, "scan")).toMatchObject({
      exitCode: 0,
      coverage: { claims: 2, unchecked: 0 },
    });
    write(
      root,
      "README.md",
      "```js\nimport { ClientOptions } from '@demo/sdk/util';\n```\n",
    );
    expect(json(root, "scan")).toMatchObject({
      exitCode: 1,
      findings: [{ classification: "confirmed" }],
    });
    write(root, entry, "export type * from './api.js';");
    expect(json(root, "scan")).toMatchObject({
      exitCode: 0,
      coverage: { unchecked: 1 },
    });
  });

  test("leaves generated, configured, duplicate and unsupported paths explicit", () => {
    const root = fresh();
    sdk(root);
    write(
      root,
      packagePath + "/package.json",
      '{"name":"@demo/sdk","main":"dist/index.js"}',
    );
    expect(json(root, "scan")).toMatchObject({
      exitCode: 0,
      coverage: { unchecked: 1 },
    });
    write(
      root,
      ".stale.jsonc",
      JSON.stringify({
        schemaVersion: 1,
        entrypoints: [
          { package: "@demo/sdk", subpath: ".", mode: "import", source: entry },
        ],
      }),
    );
    expect(json(root, "scan")).toMatchObject({
      exitCode: 0,
      coverage: { unchecked: 0 },
    });
    write(root, packagePath + "/tsconfig.json", '{"extends":"./missing.json"}');
    expect(json(root, "scan")).toMatchObject({
      exitCode: 0,
      coverage: { unchecked: 1 },
    });
    rmSync(join(root, packagePath, "tsconfig.json"));
    write(root, "packages/elsewhere/package.json", '{"name":"@demo/sdk"}');
    expect(json(root, "scan")).toMatchObject({
      exitCode: 0,
      coverage: { unchecked: 1 },
    });
  });
});

describe("file, script and lifecycle rules", () => {
  test("tracks deletion, repairs, links, scripts and scope through staged and worktree snapshots", () => {
    const root = fresh();
    init(root);
    write(
      root,
      "package.json",
      '{"workspaces":["packages/*"],"scripts":{"preview":"exit 90"}}',
    );
    write(
      root,
      "packages/app/package.json",
      '{"name":"app","scripts":{"preview":"exit 91"}}',
    );
    write(
      root,
      "packages/app/README.md",
      "[reference][a]\n\n[a]: ./café.md#topic\n\n`npm run preview`\n",
    );
    write(root, "packages/app/café.md", "# Example\n");
    write(
      root,
      "README.md",
      "[anchor](#here) [external](https://example.invalid)\n\n`npm run preview`\n",
    );
    const base = commit(root, "Document application");
    expect(json(root, "scan")).toMatchObject({
      exitCode: 0,
      coverage: { claims: 3, unchecked: 1 },
    });
    rmSync(join(root, "packages/app/café.md"));
    write(root, "packages/app/package.json", '{"name":"app","scripts":{}}');
    git(root, "add", "-A");
    write(root, "packages/app/README.md", "[Replacement](./new.md)\n");
    write(root, "packages/app/new.md", "# Replacement");
    expect(json(root, "check", "--staged")).toMatchObject({
      exitCode: 1,
      findings: expect.arrayContaining([
        expect.objectContaining({
          ruleId: "file.link-missing",
          lifecycle: "regression",
        }),
        expect.objectContaining({
          ruleId: "script.missing",
          lifecycle: "regression",
        }),
      ]),
    });
    expect(json(root, "check", "--root", "packages/app")).toMatchObject({
      exitCode: 0,
    });
    expect(json(root, "check", "--base", base)).toMatchObject({
      exitCode: 0,
      snapshots: { base: { id: base } },
    });
    expect(
      json(
        root,
        "scan",
        "--rule",
        "file.link-missing",
        "--rule",
        "script.missing",
      ).coverage.claims,
    ).toBe(2);
  });

  test("verifies explicit clean routes without guessing other links or trusting head-only policy", () => {
    const root = fresh();
    init(root);
    const page = "docs/use/configure.md";
    const docs = "docs/use/**";
    const route = "docs/use/plugins";
    const source = "docs/use/plugins.md";
    const policy = [{ docs, route, source }];
    write(
      root,
      ".stale.jsonc",
      JSON.stringify({ schemaVersion: 1, siteRoutes: policy }),
    );
    write(root, page, "[plugins](./plugins/?view=examples#intro)\n");
    write(root, source, "# Plugins\n");
    write(root, "docs/use/other.md", "# Not an implicit route\n");
    const base = commit(root, "Map the site route");
    expect(json(root, "scan")).toMatchObject({
      exitCode: 0,
      coverage: { rules: { "file.link-missing": { valid: 1, confirmed: 0 } } },
    });

    write(
      root,
      page,
      "[plugins](./plugins/?view=examples#intro)\n\n[other](./other)\n",
    );
    write(
      root,
      ".stale.jsonc",
      JSON.stringify({
        schemaVersion: 1,
        siteRoutes: [
          ...policy,
          { docs, route: "docs/use/other", source: "docs/use/other.md" },
        ],
      }),
    );
    const head = commit(root, "Add an unmapped link and untrusted mapping");
    expect(
      json(root, "check", "--base", base, "--head", head, "--direct"),
    ).toMatchObject({
      exitCode: 1,
      policy: { origin: "base", ignoredHeadChanges: true },
      findings: [
        {
          lifecycle: "introduced",
          classification: "confirmed",
          after: [{ path: "docs/use/other" }],
        },
      ],
    });

    rmSync(join(root, source));
    const removed = commit(root, "Remove the declared backing file");
    expect(
      json(root, "check", "--base", head, "--head", removed, "--direct"),
    ).toMatchObject({
      exitCode: 1,
      findings: [
        {
          lifecycle: "regression",
          classification: "confirmed",
          message:
            "Site route docs/use/plugins maps to missing source docs/use/plugins.md.",
          before: [
            {
              path: source,
              detail: "mapped source present for docs/use/plugins",
            },
          ],
          after: [
            {
              path: source,
              detail: "mapped source absent for docs/use/plugins",
            },
          ],
        },
      ],
    });
  });

  test("does not claim a route when overlapping mappings disagree", () => {
    const root = fresh();
    write(root, "docs/guide.md", "[plugins](plugins)\n");
    write(
      root,
      ".stale.jsonc",
      JSON.stringify({
        schemaVersion: 1,
        siteRoutes: [
          { docs: "docs/**", route: "docs/plugins", source: "docs/plugins.md" },
          {
            docs: "docs/guide.md",
            route: "docs/plugins",
            source: "docs/extensions.md",
          },
        ],
      }),
    );
    expect(json(root, "scan", "--verbose")).toMatchObject({
      exitCode: 0,
      findings: [
        {
          classification: "unchecked",
          message: "Site route mappings disagree.",
        },
      ],
    });
  });

  test("distinguishes existing, introduced, fixed, ambiguous and head-only policy changes", () => {
    const root = fresh();
    init(root);
    write(root, "README.md", "[broken](./missing.md)\n");
    const base = commit(root, "Document an already broken link");
    write(
      root,
      ".stale.jsonc",
      '{"schemaVersion":1,"rules":{"file.link-missing":"off"}}',
    );
    write(root, "README.md", "\n[broken](./missing.md)\n\n[new](./other.md)\n");
    const head = commit(root, "Add broken link and attempt a policy change");
    expect(
      json(root, "check", "--base", base, "--head", head, "--direct"),
    ).toMatchObject({
      exitCode: 1,
      policy: { origin: "base", ignoredHeadChanges: true },
      summary: { newConfirmed: 1, existing: 1 },
      findings: [{ lifecycle: "introduced" }],
    });
    expect(
      json(
        root,
        "check",
        "--base",
        base,
        "--head",
        head,
        "--direct",
        "--policy-ref",
        head,
      ),
    ).toMatchObject({ exitCode: 0 });
    write(root, "README.md", "[a](./missing.md) [b](./missing.md)\n");
    rmSync(join(root, ".stale.jsonc"));
    write(root, "override.jsonc", '{"schemaVersion":1}');
    expect(json(root, "check", "--config", "override.jsonc")).toMatchObject({
      summary: { review: 2 },
      exitCode: 0,
    });
    expect(
      json(root, "check", "--config", "override.jsonc", "--fail-on", "review")
        .exitCode,
    ).toBe(1);
    write(root, "README.md", "[broken](./missing.md)\n");
    const repair = commit(root, "Remove separate broken link");
    expect(
      json(
        root,
        "check",
        "--base",
        base,
        "--head",
        repair,
        "--direct",
        "--include-existing",
      ),
    ).toMatchObject({ exitCode: 0, findings: [{ lifecycle: "existing" }] });
    expect(
      json(
        root,
        "check",
        "--base",
        base,
        "--head",
        repair,
        "--direct",
        "--gate-existing",
      ).exitCode,
    ).toBe(1);
  });

  test("keeps generated, ambiguous cwd, optional npm and malformed manifest unchecked", () => {
    const root = fresh();
    write(
      root,
      "README.md",
      "[output](./dist/missing.js)\n\n```sh\nnpm run preview --if-present\n```\n\n```sh\ncd packages/app\nnpm run check\n```\n\n`npm run dev`\n",
    );
    write(root, "package.json", '{"scripts":"invalid"}');
    expect(json(root, "scan")).toMatchObject({
      exitCode: 0,
      coverage: { claims: 4, unchecked: 4 },
    });
  });
});

describe("snapshot boundaries and reporters", () => {
  test("reports CRLF and nested UTF-16 spans", () => {
    const root = fresh();
    sdk(root);
    const snippet =
      "- 🫐 Example\r\n\r\n  ```ts\r\n  import { missing as alias } from '@demo/sdk';\r\n  ```\r\n";
    write(root, "README.md", snippet);
    const [finding] = json(root, "scan").findings;
    expect(finding?.claim.span).toMatchObject({
      startLine: 4,
      startColumn: 12,
      startOffset: snippet.indexOf("missing"),
    });
  });

  test("reports a non-authoritative symlink and protected path without accessing them", () => {
    const root = fresh();
    const outside = fresh();
    write(outside, "README.md", "[bad](./missing.md)");
    symlinkSync(
      outside,
      join(root, "outside"),
      process.platform === "win32" ? "junction" : "dir",
    );
    write(
      root,
      "README.md",
      "[out](./outside/README.md) [secret](./.env) [up](../private.md)\n",
    );
    expect(json(root, "scan")).toMatchObject({
      exitCode: 0,
      coverage: { documents: 1, unchecked: 3 },
    });
    mkdirSync(join(root, "safe"));
    write(root, "safe/README.md", "Nothing supported\n");
    expect(json(root, "scan", "--config", "outside/README.md").exitCode).toBe(
      2,
    );
  });

  test("validates options, absent commits, intent-to-add, and shallow history", () => {
    const root = fresh();
    init(root);
    write(root, "README.md", "[link](./later.md)\n");
    const base = commit(root, "Initial docs");
    write(root, "later.md", "# staged later");
    git(root, "add", "-N", "--", "later.md");
    expect(json(root, "check", "--staged")).toMatchObject({
      exitCode: 0,
      coverage: { unchecked: 1 },
    });
    expect(
      json(root, "check", "--staged", "--base", base, "--root", "missing")
        .exitCode,
    ).toBe(2);
    expect(json(root, "check", "--head", base).diagnostics[0]?.code).toBe(
      "invalid-options",
    );
    expect(
      json(root, "check", "--base", "refs/heads/absent", "--fail-on", "none")
        .exitCode,
    ).toBe(2);
    commit(root, "Track the new document");
    const shallow = fresh();
    git(shallow, "clone", "--depth=1", pathToFileURL(root).href, ".");
    expect(
      json(shallow, "check", "--base", base, "--fail-on", "none").exitCode,
    ).toBe(2);
  });

  test("returns explicit operational failures for limits", () => {
    const root = fresh();
    write(
      root,
      ".stale.jsonc",
      '{"schemaVersion":1,"limits":{"maxFileBytes":64,"maxTotalBytes":128}}',
    );
    write(root, "README.md", "# Heading\n".repeat(20));
    expect(json(root, "scan", "--fail-on", "none")).toMatchObject({
      complete: false,
      exitCode: 2,
    });
    write(
      root,
      ".stale.jsonc",
      '{"schemaVersion":1,"limits":{"timeoutSeconds":0.05}}',
    );
    expect(json(root, "scan")).toMatchObject({
      complete: false,
      exitCode: 2,
      diagnostics: [{ code: "timeout" }],
    });
  });

  test("escapes annotation properties, terminal controls and obvious tokens", () => {
    const root = fresh();
    const filename =
      process.platform === "win32" ? "notes,%ok.md" : "notes,%ok:\u001b.md";
    write(root, filename, "[missing](./ghp_abcdefghijklmnopqrstuvwxyz.md)");
    const result = cli(root, "scan", "--format", "github");
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("file=notes%2C%25ok");
    expect(result.stdout).toContain("[redacted]");
    expect(result.stdout).not.toMatch(/\u001b|abcdefghijklmnopqrstuvwxyz/);
    expect(json(root, "scan", "--format", "json").exitCode).toBe(1);
  });

  test("recognizes repository-free discovery, zero coverage and invalid rules", () => {
    const root = fresh();
    expect(cli(root, "--help").stdout).toContain("check");
    expect(cli(root, "rules").stdout).toContain("file.link-missing");
    expect(cli(root, "explain", "api.export-removed").status).toBe(0);
    expect(cli(root, "explain", "not-a-rule").status).toBe(2);
    expect(json(root, "scan")).toMatchObject({
      exitCode: 0,
      coverage: { documents: 0, claims: 0 },
    });
    expect(json(root, "check").exitCode).toBe(2);
  });
});

test("runs the read-only CI wrapper against exact fork-style event SHAs", () => {
  const root = fresh();
  const base = sdk(root);
  write(root, entry, "export const replacement = 1;");
  write(
    root,
    ".stale.jsonc",
    '{"schemaVersion":1,"rules":{"api.export-removed":"off"}}',
  );
  const head = commit(root, "Remove the export and edit PR policy");
  const summary = join(root, "summary.txt");
  const wrapper = fileURLToPath(
    new URL("../action/check.mjs", import.meta.url),
  );
  const run = (from: string, to: string) =>
    spawnSync(process.execPath, [wrapper], {
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
      env: {
        ...process.env,
        GITHUB_ACTIONS: "true",
        GITHUB_STEP_SUMMARY: summary,
        GITHUB_WORKSPACE: root,
        STALE_BASE: from,
        STALE_HEAD: to,
      },
    });
  const flagged = run(base, head);
  expect(flagged.status).toBe(1);
  expect(flagged.stdout).toContain(
    "::error file=README.md,line=8,col=10,title=api.export-removed::",
  );
  expect(readFileSync(summary, "utf8")).toContain("1 new confirmed");
  expect(run(base, "a".repeat(40)).status).toBe(2);
  expect(run("--help", head).status).toBe(2);
});

test("uses bounded Git plumbing with odd paths, sparse entries and conflicting index stages", () => {
  const root = fresh();
  init(root);
  const weird =
    process.platform === "win32" ? "a space.txt" : "tab\tand\nnewline.txt";
  write(root, weird, "local data\n");
  write(
    root,
    "README.md",
    "[case](./SAMPLE.txt)\n\n[weird](<./" + encodeURIComponent(weird) + ">)\n",
  );
  write(root, "sample.txt", "case sensitive data\n");
  const base = commit(root, "Track ordinary and unusual paths");
  git(root, "tag", "known;literal");
  git(root, "config", "core.fsmonitor", "./unavailable-git-monitor");
  expect(json(root, "scan", "--ref", "known;literal")).toMatchObject({
    exitCode: 1,
    findings: [{ claim: { target: "./SAMPLE.txt" } }],
  });
  git(root, "config", "--unset", "core.fsmonitor");
  git(root, "update-index", "--skip-worktree", "--", "sample.txt");
  rmSync(join(root, "sample.txt"));
  write(root, "README.md", "[sparse](./sample.txt)\n");
  expect(json(root, "scan")).toMatchObject({
    exitCode: 0,
    coverage: { unchecked: 1 },
  });
  git(root, "update-index", "--no-skip-worktree", "--", "sample.txt");
  write(root, "sample.txt", "case sensitive data\n");
  git(root, "switch", "-qc", "diverged");
  write(root, "README.md", "Different branch\n");
  commit(root, "Diverge");
  git(root, "switch", "-q", "main");
  write(root, "README.md", "Main branch edit\n");
  commit(root, "Edit main");
  const conflict = spawnSync("git", ["merge", "--no-edit", "diverged"], {
    cwd: root,
    stdio: "ignore",
  });
  expect(conflict.status).toBe(1);
  expect(json(root, "check", "--staged", "--fail-on", "none").exitCode).toBe(2);
  expect(json(root, "scan", "--ref", base).exitCode).toBe(1);
});

describe("package script coverage regressions", () => {
  test("checks all four managers and reports unresolved fallback names instead of hiding them", () => {
    const root = fresh();
    write(
      root,
      "package.json",
      JSON.stringify({
        scripts: {
          lint: "exit 91",
          build: "exit 92",
          dev: "exit 93",
          test: "exit 94",
          start: "exit 95",
        },
      }),
    );
    const lines = [
      "pnpm lint",
      "yarn build",
      "bun run dev",
      "npm test",
      "npm start",
      "pnpm run deleted",
      "pnpm maybe-bin",
      "yarn run maybe-bin",
      "bun run maybe-file",
      "pnpm --filter web lint",
      "npm test && pnpm lint",
      "npm ci --ignore-scripts",
    ];
    write(
      root,
      "README.md",
      ["\x60\x60\x60sh", ...lines, "\x60\x60\x60", ""].join("\n"),
    );
    const result = json(root, "scan", "--rule", "script.missing");
    expect(result.exitCode).toBe(1);
    expect(result.coverage.rules["script.missing"]).toEqual({
      claims: 11,
      valid: 5,
      unchecked: 5,
      confirmed: 1,
    });
    expect(
      result.findings.find((item) => item.classification === "confirmed"),
    ).toMatchObject({
      claim: { script: "deleted", manager: "pnpm", span: { startLine: 7 } },
    });
    expect(cli(root, "scan").stdout).toContain(
      "Package scripts: 6 checked | 5 unchecked",
    );
  });

  test("checks the shipped quickstart and catches a removed build script at the exact line", () => {
    const root = fresh();
    init(root);
    const source = readFileSync(
      new URL("../README.md", import.meta.url),
      "utf8",
    );
    const start = source.indexOf("\x60\x60\x60sh\ngit clone ");
    const finish = source.indexOf("\n\x60\x60\x60", start + 7);
    expect(start).toBeGreaterThan(-1);
    expect(finish).toBeGreaterThan(start);
    const block = source.slice(start, finish + 4) + "\n";
    git(root, "remote", "add", "origin", "git@github.com:0xque/stale.git");
    write(root, "README.md", block);
    write(root, "package.json", '{"scripts":{"build":"exit 99"}}');
    commit(root, "Quickstart working");
    expect(
      json(root, "scan", "--rule", "script.missing").coverage.rules[
        "script.missing"
      ],
    ).toEqual({ claims: 1, unchecked: 0, valid: 1, confirmed: 0 });
    write(root, "package.json", '{"scripts":{}}');
    expect(json(root, "check", "--rule", "script.missing")).toMatchObject({
      exitCode: 1,
      findings: [
        {
          lifecycle: "regression",
          after: [{ path: "package.json" }],
          claim: {
            script: "build",
            explicitCwd: ".",
            span: { path: "README.md", startLine: 5 },
          },
        },
      ],
    });
  });

  test("checks an explicit clone destination only for the current repo", () => {
    const root = fresh();
    init(root);
    git(root, "remote", "add", "origin", "https://github.com/owner/real.git");
    write(root, "package.json", '{"scripts":{"lint":"exit 90"}}');
    write(root, "docs/package.json", '{"scripts":{}}');
    write(
      root,
      "docs/setup.md",
      [
        "\x60\x60\x60console",
        "$ git clone https://github.com/owner/real.git scratch",
        "$ cd ./scratch/",
        "an output line with yarn build",
        "$ pnpm lint",
        "$ cd somewhere-else",
        "$ npm run lint",
        "\x60\x60\x60",
        "",
      ].join("\n"),
    );
    const rule = ["scan", "--rule", "script.missing"];
    expect(json(root, ...rule).coverage.rules["script.missing"]).toEqual({
      claims: 2,
      unchecked: 1,
      valid: 1,
      confirmed: 0,
    });
    git(
      root,
      "remote",
      "set-url",
      "origin",
      "https://github.com/someone/real.git",
    );
    expect(json(root, ...rule).coverage.rules["script.missing"]).toEqual({
      claims: 2,
      unchecked: 2,
      valid: 0,
      confirmed: 0,
    });
    git(root, "remote", "remove", "origin");
    expect(json(root, ...rule).coverage.rules["script.missing"].unchecked).toBe(
      2,
    );
  });

  test("does not silently skip scripts after unsupported shell control syntax", () => {
    const root = fresh();
    write(root, "package.json", '{"scripts":{"build":"exit 90"}}');
    write(
      root,
      "README.md",
      [
        "\x60\x60\x60bash",
        "if true; then",
        "  yarn build",
        "  bun run dev",
        "fi",
        "\x60\x60\x60",
        "",
      ].join("\n"),
    );
    expect(
      json(root, "scan", "--rule", "script.missing").coverage.rules[
        "script.missing"
      ],
    ).toEqual({ claims: 2, unchecked: 2, valid: 0, confirmed: 0 });
  });
});
