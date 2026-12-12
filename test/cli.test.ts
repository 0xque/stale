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
        env: {
          ...process.env,
          TERM: "xterm",
          NO_COLOR: undefined,
          FORCE_COLOR: "1",
          ...env,
        },
        timeout: 15_000,
      },
    );
  };
  const plain = [
    "1 confirmed",
    "1 document  ·  1 claim",
    "",
    "README.md:1:1",
    "ERROR  file.link-missing",
    "  Local link target missing.md is missing.",
    "  Fix  Update the link or restore its target.",
    "",
  ].join("\n");
  const piped = run(0, {}, "scan");
  expect(piped.status).toBe(1);
  expect(piped.stdout).toBe(plain);
  const mono = run(80, {}, "scan", "--no-color").stdout;
  expect(mono).toContain("╭─ stale scan ");
  expect(mono).toBe(stripVTControlCharacters(mono));
  expect(run(80, { NO_COLOR: "", FORCE_COLOR: undefined }, "scan").stdout).toBe(
    mono,
  );
  expect(run(0, {}, "scan", "--verbose").stdout).toContain(
    "After   missing.md",
  );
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
  expect(stripped).toContain("ERROR  file.link-missing");
  expect(stripped).toContain("README.md:1:1");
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
      '{"workspaces":["packages/*"],"scripts":{"root-preview":"exit 90"}}',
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
    write(root, "packages/app/café.md", "# Topic\n");
    write(
      root,
      "README.md",
      "# Here\n\n[anchor](#here) [external](https://example.invalid)\n\n`npm run preview`\n",
    );
    const base = commit(root, "Document application");
    expect(json(root, "scan")).toMatchObject({
      exitCode: 0,
      coverage: { claims: 5, unchecked: 1 },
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
    write(root, source, "# Intro\n");
    write(root, "docs/use/elsewhere.md", "# Not an implicit route\n");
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
          { docs, route: "docs/use/other", source: "docs/use/elsewhere.md" },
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

test("checks literal scripts and cloned root without executing commands", () => {
  const root = fresh();
  init(root);
  write(
    root,
    "package.json",
    JSON.stringify({
      scripts: {
        build: "exit 9",
        test: "exit 9",
        start: "exit 9",
        lint: "",
        dev: "",
      },
    }),
  );
  write(
    root,
    "README.md",
    "```sh\nnpm test\nnpm start\nyarn lint\nbun run dev\ngit clone https://example.invalid/demo.git && cd demo && pnpm build\nnpm exec tool\n```",
  );
  commit(root, "scripts");
  write(root, "package.json", "{}");
  const report = json(root, "check");
  expect(report.exitCode).toBe(1);
  expect(
    report.findings.filter((f) => f.lifecycle === "regression"),
  ).toHaveLength(5);
  const output = cli(root, "check", "--verbose").stdout;
  for (const command of [
    "pnpm build",
    "yarn lint",
    "bun run dev",
    "npm test",
    "npm start",
  ])
    expect(output).toContain(command + " refers");
  expect(output).not.toContain("npm run build");
  expect(output).toContain("restore the package script");
  expect(output).toContain("exec resolves binaries");
  write(root, "README.md", "```sh\ncd nonexistent\nnpm test\n```");
  const result = cli(root, "check", "--verbose");
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("changes directory");
});

test("tracks MDX anchors, manifests, static imports, commands and removed repo paths", () => {
  const root = fresh();
  sdk(root);
  write(
    root,
    ".stale.jsonc",
    JSON.stringify({
      schemaVersion: 1,
      siteRoutes: [
        { docs: "docs/**", route: "docs/guide", source: "docs/guide.mdx" },
      ],
    }),
  );
  write(
    root,
    "docs/index.mdx",
    `---
title: "[ignored](missing.md)"
---
import { createClient } from '@demo/sdk'

<Card href="missing.md">
[direct](./guide.mdx#café--setup-1)
[mapped](./guide/#café--setup)
</Card>

See \`src/foo.ts\`. Ordinary prose https://example.invalid
`,
  );
  write(root, "docs/guide.mdx", "# Café & Setup!\n\n# Café & Setup!");
  write(root, "src/foo.ts", "export {}");
  write(root, "docs/gone.md", "# Exists");
  write(
    root,
    "docs/docs.json",
    '{"navigation":{"tabs":[{"groups":[{"pages":["gone","guide"]}]}]}}',
  );
  write(root, "docs/mint.json", '{"navigation":[{"pages":["gone"]}]}');
  write(
    root,
    "docs/_meta.json",
    '{"gone":"Old","external":{"href":"https://example.org"}}',
  );
  write(root, "docs/meta.json", '{"pages":["gone","..."]}');
  write(root, "packages/sdk/usage.mdx", "```sh\npnpm build\n```");
  write(
    root,
    packagePath + "/package.json",
    '{"name":"@demo/sdk","exports":"./src/index.ts","scripts":{"build":"exit 9"}}',
  );
  commit(root, "site");
  expect(json(root, "scan").exitCode).toBe(0);
  write(root, "docs/guide.mdx", "# Renamed");
  rmSync(join(root, "docs/gone.md"));
  rmSync(join(root, "src/foo.ts"));
  write(root, entry, "export const replacement=1;");
  write(
    root,
    packagePath + "/package.json",
    '{"name":"@demo/sdk","exports":"./src/index.ts"}',
  );
  const result = json(root, "check");
  expect(result.exitCode).toBe(1);
  const regressions = result.findings.filter(
    (f) => f.lifecycle === "regression",
  );
  for (const [id, count] of [
    ["nav.page-missing", 4],
    ["heading.missing", 2],
    ["file.path-removed", 1],
  ] as const)
    expect(regressions.filter((f) => f.ruleId === id)).toHaveLength(count);
  expect(json(root, "check", "--rule", "file.link-missing").exitCode).toBe(0);
  expect(regressions.map((f) => f.claim.span.path).sort()).toEqual([
    "README.md",
    "docs/_meta.json",
    "docs/docs.json",
    "docs/index.mdx",
    "docs/index.mdx",
    "docs/index.mdx",
    "docs/index.mdx",
    "docs/meta.json",
    "docs/mint.json",
    "packages/sdk/usage.mdx",
  ]);
  expect(
    regressions.filter((f) => f.message.startsWith("Heading")),
  ).toHaveLength(2);
});
test("discovers nested docs, respects ignore policy and leaves old drift alone", () => {
  const root = fresh();
  init(root);
  write(root, ".gitignore", "ignored/\n");
  write(
    root,
    ".stale.jsonc",
    '{"schemaVersion":1,"docs":{"ignore":["skip/**"]}}',
  );
  for (const path of [
    "AGENTS.md",
    "CLAUDE.md",
    "content/a.mdx",
    "apps/web/docs/a.md",
    "ignored/a.md",
    "skip/a.mdx",
  ])
    write(root, path, "[old](absent.md)");
  commit(root, "existing");
  write(
    root,
    "docs/new.mdx",
    '<Card href="bad.md" file="src/missing.ts" />\n\nWords and `example/path.ts` [web](https://example.org/not.md)',
  );
  expect(json(root, "check")).toMatchObject({
    exitCode: 0,
    coverage: { documents: 5 },
    summary: { existing: 4 },
  });
});

test("instruction files keep full coverage with custom documentation filters", () => {
  const root = fresh();
  init(root);
  write(
    root,
    ".stale.jsonc",
    JSON.stringify({
      schemaVersion: 1,
      docs: { include: ["manual/**"], ignore: ["**/*.md"] },
    }),
  );
  write(
    root,
    "package.json",
    '{"name":"demo","exports":"./src/index.ts","scripts":{"build":"exit 1"}}',
  );
  write(root, "src/index.ts", "export const api=1");
  write(root, "src/old.ts", "export {}");
  write(root, "gone.md", "text");
  for (const path of [
    "AGENTS.md",
    "nested/CLAUDE.md",
    ".github/copilot-instructions.md",
  ])
    write(
      root,
      path,
      "# Run\n\n[run](#run) [gone](" +
        (path.includes("/") ? "../" : "") +
        "gone.md)\n\n`pnpm build` and `src/old.ts`\n\n```ts\nimport { api } from 'demo'\n```",
    );
  commit(root, "instructions");
  rmSync(join(root, "gone.md"));
  rmSync(join(root, "src/old.ts"));
  write(root, "package.json", '{"name":"demo","exports":"./src/index.ts"}');
  write(root, "src/index.ts", "export const other=1");
  const report = json(root, "check");
  expect(report.exitCode).toBe(1);
  expect(report.coverage.documents).toBe(3);
  expect(report.coverage.rules["heading.missing"].valid).toBe(3);
  for (const id of [
    "file.link-missing",
    "script.missing",
    "file.path-removed",
    "api.export-removed",
  ])
    expect(
      report.findings.filter(
        (f) => f.ruleId === id && f.lifecycle === "regression",
      ),
    ).toHaveLength(3);
});

test("only removed flags of declared local binaries block a check", () => {
  const root = fresh();
  init(root);
  const sources = {
    widget:
      "import {parseArgs} from 'node:util'; parseArgs({options:{'old-name':{type:'boolean'}}});",
    tool: "import { Command } from 'commander'; const program=new Command(); program.option('-o, --old-name <value>').parse();",
    demo: "const yargs=require('yargs'); yargs.option('old-name',{type:'string'}).parse()",
  };
  write(
    root,
    "package.json",
    JSON.stringify({
      bin: { widget: "./widget.ts", tool: "tool.js", demo: "demo.cjs" },
    }),
  );
  write(
    root,
    "AGENTS.md",
    "`widget --old-name`\n\n```sh\ntool --old-name x\nnpx demo --old-name=value\ngit commit --amend\nnode --test\npnpm --filter app\nnpm --version\ntool -- --old-name\n```",
  );
  function update(rename: boolean) {
    for (const [key, source] of Object.entries(sources))
      write(
        root,
        key + { widget: ".ts", tool: ".js", demo: ".cjs" }[key]!,
        rename ? source.replace("old-name", "new-name") : source,
      );
  }
  update(false);
  commit(root, "static flags");
  update(true);
  const result = json(root, "check", "--rule", "cli.flag-missing");
  expect(result.exitCode).toBe(1);
  expect(
    result.findings.map((f) => [f.ruleId, f.lifecycle, f.message]),
  ).toEqual(
    ["widget", "tool", "demo"].map((name) => [
      "cli.flag-missing",
      "regression",
      name + " no longer declares --old-name.",
    ]),
  );
  expect(json(root, "scan", "--rule", "cli.flag-missing").exitCode).toBe(0);
  write(
    root,
    "widget.ts",
    "import {parseArgs} from 'node:util'; parseArgs({options:{...generated}})",
  );
  write(
    root,
    "tool.js",
    "import {program} from 'commander'; program.option(flag).parse()",
  );
  write(root, "demo.cjs", "require('minimist')(process.argv)");
  const skipped = cli(root, "check", "--rule", "cli.flag-missing", "--verbose");
  expect(skipped.status).toBe(0);
  for (const bin of Object.keys(sources))
    expect(skipped.stdout).toContain(
      "Unsupported or dynamic CLI parser for " + bin,
    );
});

test("clean URLs resolve Markdown, MDX and indexes and still detect missing pages", () => {
  const root = fresh();
  init(root);
  for (const path of ["one.md", "two.mdx", "three/index.md", "four/index.mdx"])
    write(root, "docs/" + path, "# Guide");
  write(
    root,
    "README.md",
    ["one", "two", "three", "four"]
      .map((name) => "[" + name + "](./docs/" + name + "#guide)")
      .join("\n"),
  );
  commit(root, "valid");
  expect(json(root, "scan").exitCode).toBe(0);
  rmSync(join(root, "docs/two.mdx"));
  write(root, "docs/four/index.mdx", "# Changed");
  expect(
    json(root, "check")
      .findings.filter((f) => f.lifecycle === "regression")
      .map((f) => f.ruleId)
      .sort(),
  ).toEqual(["file.link-missing", "heading.missing"]);
});
test("custom IDs, named anchors and generated slugs coexist without indexing code samples", () => {
  const root = fresh();
  init(root);
  for (const ext of ["md", "mdx"])
    write(
      root,
      "guide." + ext,
      '### Title {#custom-id}\n\n<a id = "legacy"></a>\n\n<a name="older"></a>\n\n[one](#custom-id) [two](#legacy) [three](#older) [four](#title)\n\n```html\n<a id="gone"></a>\n```',
    );
  commit(root, "valid");
  expect(json(root, "scan").coverage.rules["heading.missing"]).toMatchObject({
    valid: 8,
    unchecked: 0,
  });
  write(root, "README.md", "[missing](guide.mdx#gone)");
  expect(json(root, "check")).toMatchObject({
    exitCode: 1,
    findings: expect.arrayContaining([
      expect.objectContaining({
        ruleId: "heading.missing",
        classification: "confirmed",
      }),
    ]),
  });
});
test("nested scripts consider root and workspace scripts unless cd selects the package", () => {
  const root = fresh();
  init(root);
  write(
    root,
    "package.json",
    '{"workspaces":["packages/*"],"scripts":{"build":"x"}}',
  );
  write(root, "packages/foo/package.json", "{}");
  write(root, "packages/bar/package.json", '{"scripts":{"lint":"x"}}');
  write(root, "packages/foo/README.md", "```sh\npnpm build\nyarn lint\n```");
  commit(root, "valid");
  expect(json(root, "scan").exitCode).toBe(0);
  write(root, "README.md", "```sh\ncd packages/foo && pnpm build\n```");
  const report = json(root, "check");
  expect(report.exitCode).toBe(1);
  expect(
    report.findings.filter((f) => f.classification === "confirmed"),
  ).toMatchObject([
    {
      ruleId: "script.missing",
      after: [{ path: "packages/foo/package.json" }],
    },
  ]);
});
test("Git snapshots above 20,000 files retain missing-link detection", () => {
  const root = fresh();
  init(root);
  write(root, "README.md", "[last](src/20001.ts)");
  git(root, "add", "README.md");
  const oid = git(root, "hash-object", "-w", "README.md");
  expect(
    spawnSync("git", ["update-index", "--index-info"], {
      cwd: root,
      input: Array.from(
        { length: 20002 },
        (_, i) => "100644 " + oid + "\tsrc/" + i + ".ts\n",
      ).join(""),
    }).status,
  ).toBe(0);
  git(root, "commit", "-qm", "large");
  expect(json(root, "scan", "--ref", "HEAD").exitCode).toBe(0);
  git(root, "update-index", "--force-remove", "src/20001.ts");
  expect(json(root, "check", "--staged")).toMatchObject({
    exitCode: 1,
    findings: [{ ruleId: "file.link-missing" }],
  });
});
