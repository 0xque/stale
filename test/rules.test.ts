import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, afterEach, expect, test } from "vitest";
import { run, type Request } from "../src/run.js";
import { ruleIds } from "../src/policy.js";
import { commit, init, write } from "./fixture.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "stale-rules-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function files(data: Record<string, string>) {
  for (const [path, text] of Object.entries(data)) write(root, path, text);
}
function scan(options: Partial<Request> = {}) {
  const report = run(
    {
      mode: "scan",
      root,
      verbose: false,
      failOn: "confirmed",
      rules: ruleIds,
      ...options,
    },
    () => {},
  );
  expect(report.diagnostics).toEqual([]);
  return report;
}
function hits(options: Partial<Request> = {}) {
  return scan(options)
    .findings.filter((f) => f.classification !== "unchecked")
    .map((f) => [f.ruleId, f.claim.span.startLine]);
}

test("images respect reference definitions, explicit case, HTML, MDX, fragments and dynamic attributes", () => {
  files({
    "README.md": [
      "![screenshot](images/gone.png?raw=1)",
      "![figure][shot]",
      "[guide](guide.md#intro)",
      '<img src="./images/absent.svg#icon">',
      "![remote](https://example.org/a.png)",
      "![inline](data:image/png;base64,YQ==)",
      "![ok](images/One.png)",
      "",
      "[shot]: images/one.png",
    ].join("\n"),
    "Guide.md": "# Intro",
    "docs/index.mdx": '<img src="missing.jpg" />\n\n<img src={dynamic} />',
    "images/One.png": "image",
  });
  expect(hits()).toEqual([
    ["file.image-missing", 1],
    ["file.case-mismatch", 2],
    ["file.case-mismatch", 3],
    ["file.image-missing", 4],
    ["file.image-missing", 1],
  ]);
});

test("path spelling follows the tracked tree across nested directories and skips ignored files", () => {
  init(root);
  files({
    ".gitignore": "Guide/private.md\n",
    "README.md":
      "[A](guide/intro.md)\n[B](GUIDE/Intro.md)\n[C](Guide/private.md)\n",
    "Guide/Intro.md": "# Welcome\n",
    "Guide/private.md": "# Local only\n",
  });
  commit(root, "Document a guide");
  const report = scan({ repairs: true });
  expect(report.coverage.unchecked).toBe(1);
  expect(report.findings).toMatchObject([
    { ruleId: "file.case-mismatch", classification: "confirmed" },
    { ruleId: "file.case-mismatch", classification: "confirmed" },
    { classification: "unchecked" },
  ]);
  expect(report.repairs?.[0]?.lines.map((edit) => edit.after)).toEqual([
    "[A](Guide/Intro.md)",
    "[B](Guide/Intro.md)",
  ]);
});

test("checks explicitly imported snippet regions and line ranges, ignoring literal examples", () => {
  files({
    "docs/page.md": [
      "<<< @/src/demo.ts#present",
      "<<< @/src/demo.ts#removed",
      "<<< @/src/demo.ts{1,3-5}",
      "<<< @/src/demo.ts{1-3}",
      "<!--@include: ../src/demo.ts{8,12}-->",
      "<<< @/src/deleted.js",
      "```md",
      "<<< @/src/demo.ts#removed",
      "```",
    ].join("\n"),
    "src/demo.ts":
      "// #region present\nexport const x = 1;\n// #endregion present\n",
  });
  expect(hits()).toEqual([
    ["snippet.region-missing", 2],
    ["snippet.line-range-invalid", 3],
    ["snippet.line-range-invalid", 5],
    ["file.link-missing", 6],
  ]);
});

test("suppression requires a reason, applies only to the next line, and cannot be introduced by a PR to bypass a regression", () => {
  init(root);
  files({ "README.md": "[guide](guide.md)\n", "guide.md": "# Here\n" });
  commit(root, "good link");
  rmSync(join(root, "guide.md"));
  files({
    "README.md": [
      "<!-- stale-ignore file.link-missing: generated at build time -->",
      "[guide](guide.md)",
      "[another](other.md)",
      "<!-- stale-ignore file.link-missing -->",
      "[last](last.md)",
    ].join("\n"),
  });
  expect(hits()).toEqual([
    ["file.link-missing", 3],
    ["file.link-missing", 5],
  ]);
  expect(scan().summary.suppressed).toBe(1);
  expect(hits({ mode: "check" })).toHaveLength(3);
});

test("checks declared minimum Node and explicit SPDX labels against the nearest manifest, skipping incidental mentions", () => {
  files({
    "package.json": JSON.stringify({
      engines: { node: ">=22.13" },
      license: "Apache-2.0",
    }),
    "README.md":
      "## Prerequisites\nNode.js 18+\n\nTested with Node 16 in 2020.\n\n## License\nMIT\n",
    "packages/a/README.md": "Requires Node >=18.0.0\n\nLicense: MIT\n",
    "packages/a/package.json": JSON.stringify({
      engines: { node: ">=18" },
      license: "MIT",
    }),
  });
  expect(hits()).toEqual([
    ["node.version-mismatch", 2],
    ["license.mismatch", 7],
  ]);
});

test("distinguishes local package renames, removed binaries and pnpm workspace filters from external installs", () => {
  init(root);
  files({
    "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
    "package.json": JSON.stringify({ bin: { rivet: "bin.js" } }),
    "packages/util/package.json": JSON.stringify({ name: "@org/util" }),
    "README.md":
      "```sh\nnpm i @org/util\nnpm install eslint\npnpm --filter @org/util run build\nnpx rivet init\n```",
  });
  commit(root, "publish SDK");
  files({
    "packages/util/package.json": JSON.stringify({ name: "@org/library" }),
    "package.json": "{}",
  });
  expect(hits({ mode: "check" })).toEqual([
    ["package.install-removed", 2],
    ["workspace.missing", 4],
    ["package.bin-removed", 5],
  ]);
  expect(hits()).toEqual([["workspace.missing", 4]]);
  files({
    "pnpm-workspace.yaml": "packages:\n - packages/*\n - '!packages/private'\n",
  });
  expect(hits()).toEqual([]);
});

test("only static Make targets and explicitly scoped Compose services and ports are authoritative", () => {
  files({
    Makefile: "all: build\n\t@echo hello\nbuild clean:\n\t@touch build\n",
    "compose.yaml":
      "services:\n  web:\n    image: caddy\n    ports: ['8080:80']\n  db:\n    image: postgres\n",
    "README.md": [
      "`make all` and `make clean`",
      "Run `make setup`.",
      "Run `docker compose up web redis`.",
      "Open the web service at http://localhost:3000.",
      "Open http://localhost:3000 if you use a custom proxy.",
      "`docker compose up $SERVICE`",
    ].join("\n"),
  });
  expect(hits()).toEqual([
    ["make.target-missing", 2],
    ["docker.service-missing", 3],
    ["docker.port-mismatch", 4],
  ]);
  files({
    Makefile: "include generated.mk\n",
    "compose.yaml":
      "services:\n  web:\n    ports: ['${PORT}:80']\n  redis: {}\n",
  });
  expect(hits()).toEqual([]);
});

test("checks literal local action inputs and HTTP operations, skipping foreign actions and unrelated fenced content", () => {
  files({
    "action.yml":
      "name: sample\ninputs:\n  token:\n    description: API token\n",
    "openapi.yml":
      "openapi: 3.0.3\npaths:\n  /users/{id}:\n    get: {}\n  /users:\n    post: {}\n",
    "README.md": [
      "```yaml",
      "steps:",
      "  - uses: ./",
      "    with:",
      "      token: ${{ github.token }}",
      "      old: ignored",
      "  - uses: someone/foreign@v1",
      "    with:",
      "      opt: value",
      "```",
      "",
      "```http",
      "GET /users/42",
      "DELETE /users/42",
      "GET /old",
      "```",
      "",
      "`POST /users`",
      "",
      "```sh",
      "curl -X GET http://localhost:3000/users",
      "curl https://example.com/other",
      "```",
    ].join("\n"),
  });
  expect(hits()).toEqual([
    ["action.input-removed", 6],
    ["api.method-changed", 14],
    ["api.endpoint-removed", 15],
    ["api.method-changed", 21],
  ]);
});

test("matches removed static subcommands and literal defaults without treating positional arguments as commands", () => {
  init(root);
  const cli = (command: string, limit: number) =>
    "import {program} from 'commander'; program.command('" +
    command +
    " <file>').action(run); program.option('--timeout <n>', 'seconds', " +
    limit +
    ").parse();";
  files({
    "package.json": JSON.stringify({ bin: { rivet: "cli.ts" } }),
    "cli.ts": cli("init", 30),
    "README.md":
      "`rivet init docs`\n\n`rivet other`\n\n`--timeout` (default: 30)\n",
  });
  commit(root, "document command");
  files({ "cli.ts": cli("start", 60) });
  expect(hits({ mode: "check" })).toEqual([
    ["cli.command-removed", 1],
    ["cli.default-changed", 5],
  ]);
  files({
    "cli.ts":
      "import {program} from 'commander'; program.command(dynamic).parse()",
  });
  expect(hits({ mode: "check" })).toEqual([]);
});

test("follows a typed import alias through a barrel and checks direct calls, skipping spreads and optional parameters", () => {
  init(root);
  files({
    "package.json": JSON.stringify({ name: "sdk", exports: "./index.ts" }),
    "index.ts": "export {open as connect} from './api';",
    "api.ts": "export function open(host:string, port?:number) {}",
    "README.md":
      "```ts\nimport {connect as start} from 'sdk';\nstart('localhost');\nstart('host', 2);\nstart(...args);\nfunction f(start: Function) {start();}\n```",
  });
  commit(root, "working snippet");
  files({ "api.ts": "export function open(host:string, port:number) {}" });
  const report = scan({ mode: "check" });
  expect(
    report.findings.filter((f) => f.classification === "confirmed"),
  ).toMatchObject([
    {
      ruleId: "api.signature-changed",
      lifecycle: "regression",
      claim: { span: { startLine: 3 } },
      after: [{ path: "api.ts", line: 1 }],
    },
  ]);
  files({ "api.ts": "export function open(...args: unknown[]) {}" });
  expect(hits()).toEqual([]);
});

test("closed environment and configuration schemas validate names and JSON constraints without reporting example values", () => {
  files({
    "env.schema.json": JSON.stringify({
      type: "object",
      properties: { DB_URL: { type: "string" } },
      additionalProperties: false,
    }),
    "config.schema.json": JSON.stringify({
      type: "object",
      properties: {
        port: { type: "integer", minimum: 10 },
        mode: { enum: ["dev", "prod"] },
      },
      required: ["port"],
      additionalProperties: false,
    }),
    "docs/README.md": [
      "```dotenv",
      "DB_URL=keep-me-private",
      "DATABASE_URL=do-not-print",
      "```",
      "",
      "```json schema=../config.schema.json",
      "{",
      '  "port": 3000,',
      '  "gone": "hidden-value"',
      "}",
      "```",
      "",
      "```json",
      '{"$schema":"../config.schema.json","port":1}',
      "```",
      "",
      "```json schema=../config.schema.json",
      '{"mode":"prod"}',
      "```",
      "",
      "```json schema=../config.schema.json",
      '{"port":80,"mode":"wrong"}',
      "```",
      "",
      "`config.legacy` and `process.env.DB_URL`",
    ].join("\n"),
  });
  expect(hits()).toEqual([
    ["env.variable-missing", 3],
    ["config.key-missing", 9],
    ["schema.example-invalid", 14],
    ["schema.example-invalid", 18],
    ["schema.example-invalid", 22],
    ["config.key-missing", 25],
  ]);
  expect(JSON.stringify(scan())).not.toMatch(
    /keep-me-private|do-not-print|hidden-value/,
  );
  files({
    "env.schema.json": '{"properties":{"DB_URL":{}}}',
    "config.schema.json": '{"$ref":"https://example.invalid/schema.json"}',
  });
  expect(hits()).toEqual([]);
});

test("literal environment schemas can be declared in TypeScript and dynamic spreads stay unchecked", () => {
  files({
    "src/env.ts":
      "import { z } from 'zod'; export const env = z.strictObject({ DB_URL: z.string() }).parse(process.env);",
    "README.md": "Use `process.env.DATABASE_URL` to connect.\n",
  });
  expect(hits()).toEqual([["env.variable-missing", 1]]);
  files({
    "src/env.ts":
      "import { z } from 'zod'; export const env = z.strictObject({ ...opts }).parse(process.env);",
  });
  expect(hits()).toEqual([]);
});

test("pnpm settings without workspace patterns preserve root script checks", () => {
  files({
    "package.json": '{"scripts":{"build":"vite"}}',
    "pnpm-workspace.yaml": "allowBuilds:\n  esbuild: false\n",
    "README.md": "`pnpm run setup`\n",
  });
  expect(hits()).toEqual([["script.missing", 1]]);
});

test("unknown semver ranges, ambiguous option defaults and changed shell directories do not invent regressions", () => {
  files({
    "package.json": JSON.stringify({
      engines: { node: "latest" },
      bin: { tool: "tool.js" },
    }),
    "tool.js":
      "import {program} from 'commander'; program.command('run').option('--count <n>', 'count', '2'); program.command('show').option('--count <n>', 'count', '3');",
    Makefile: "start:\n\t@true\n",
    "pkg/package.json": "{}",
    "pkg/Makefile": "local:\n\t@true\n",
    "README.md":
      "Requires Node 20+\n\n--count (default: 2)\n\n```sh\ncd pkg\nmake local\n```\n",
  });
  expect(hits()).toEqual([]);
});

test("OpenAPI server base paths and method matching account for versioned endpoints", () => {
  files({
    "openapi.json": JSON.stringify({
      openapi: "3.0.2",
      servers: [{ url: "https://api.example.com/api/v1/" }],
      paths: { "/pets/{id}": { get: {} } },
    }),
    "README.md":
      "```http\nGET /api/v1/pets/2\nPOST /api/v1/pets/1\nGET /api/v1/gone\nGET /pets/1\n```",
  });
  expect(hits()).toEqual([
    ["api.method-changed", 3],
    ["api.endpoint-removed", 4],
  ]);
  files({
    "openapi.json": JSON.stringify({
      openapi: "3.0.2",
      servers: [{ url: "/{version}" }],
      paths: { "/pets": { get: {} } },
    }),
  });
  expect(hits()).toEqual([]);
});

test("explicit npm run within a named workspace is independent of unrelated sibling packages", () => {
  init(root);
  files({
    "package.json": '{"workspaces":["packages/*"]}',
    "packages/a/package.json": '{"name":"@scope/a","scripts":{"preview":"x"}}',
    "packages/a/README.md":
      "```sh\nnpm run preview\n```\n\n[raw file](./topic.txt#topic)",
    "packages/a/topic.txt": "data",
    "packages/b/package.json": '{"name":"@scope/b","scripts":{"preview":"y"}}',
  });
  commit(root, "initial");
  files({ "packages/a/package.json": '{"name":"@scope/a","scripts":{}}' });
  const report = scan({ mode: "check" });
  expect(report.findings).toMatchObject([
    {
      ruleId: "script.missing",
      lifecycle: "regression",
      classification: "confirmed",
    },
  ]);
  expect(report.coverage.unchecked).toBe(0);
  expect(hits()).toEqual([["script.missing", 2]]);
});

test("schema violations point at the offending value inside a multiline object or array", () => {
  files({
    "settings.json": JSON.stringify({
      type: "object",
      properties: {
        ports: { type: "array", items: { type: "integer", minimum: 1 } },
      },
    }),
    "README.md": [
      "```json schema=./settings.json",
      "{",
      '  "ports": [',
      "    8080,",
      '    "private-wrong-value"',
      "  ]",
      "}",
      "```",
    ].join("\r\n"),
  });
  expect(hits()).toEqual([["schema.example-invalid", 5]]);
  expect(JSON.stringify(scan())).not.toContain("private-wrong-value");
});

test("closed keys are reported once and ambiguous or unsupported schema keywords remain unchecked", () => {
  files({
    "settings.json": JSON.stringify({
      type: "object",
      properties: {},
      additionalProperties: false,
    }),
    "README.md":
      '```json schema=./settings.json\n{\n "old":{\n  "nested":false\n }\n}\n```',
  });
  expect(hits()).toEqual([["config.key-missing", 3]]);
  files({
    "settings.json": JSON.stringify({
      type: "object",
      properties: {},
      additionalProperties: false,
      anyOf: [{}],
    }),
  });
  expect(hits()).toEqual([]);
  files({
    "settings.json": JSON.stringify({
      type: "object",
      additionalProperties: { type: "boolean" },
    }),
  });
  expect(hits()).toEqual([["schema.example-invalid", 3]]);
});

test("watch rechecks the actual import graph, leaving unrelated examples cached", async () => {
  const { IncrementalScan } = await import("../src/incremental.js");
  const cache = new IncrementalScan();
  files({
    "package.json": JSON.stringify({ name: "lib", exports: "./public.ts" }),
    "public.ts": "export { open } from './lib';",
    "lib.ts": "export function open() {}",
    "other.ts": "export const a = 1;",
    Makefile: "test:\n\t@true",
    "README.md":
      "```ts\nimport {open} from 'lib';\nopen();\n```\n\n`make test`\n",
  });
  const next = () =>
    run(
      {
        root,
        mode: "scan",
        failOn: "confirmed",
        verbose: false,
        rules: ruleIds,
      },
      () => {},
      cache,
    );
  expect(next().summary.newConfirmed).toBe(0);
  files({ "other.ts": "export const a = 2;" });
  expect(next().incremental).toEqual({ documentsReused: 1, claimsReused: 3 });
  files({ "lib.ts": "export function open(host:string) {}" });
  const changed = next();
  expect(changed.summary.newConfirmed).toBe(1);
  expect(changed.incremental?.claimsReused).toBe(1);
  expect(changed.findings[0]?.ruleId).toBe("api.signature-changed");
  files({ "lib.ts": "export function open() {}" });
  expect(next().summary.newConfirmed).toBe(0);
});

test("fenced claims retain physical line positions with CRLF and indented code", () => {
  files({
    "package.json": '{"scripts":{}}',
    "action.yml": "name: test\ninputs: {}",
    "README.md": [
      "# Example",
      "",
      "  ```sh",
      "  # heading",
      "  npm run missing",
      "  npm run gone",
      "  ```",
      "",
      "```yaml",
      "- uses: ./",
      "  with:",
      "    missing: true",
      "    deleted: false",
      "```",
    ].join("\r\n"),
  });
  expect(hits()).toEqual([
    ["script.missing", 5],
    ["script.missing", 6],
    ["action.input-removed", 12],
    ["action.input-removed", 13],
  ]);
});
