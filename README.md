# Stale

Stale checks Markdown and MDX documentation against local Git snapshots. It uses deterministic rules, with no AI, network requests, or execution of project code.

## Quickstart

After `@0xque/stale` is published to npm, run these commands from your repository with Git and Node.js 22.13 or newer.

```sh
npx @0xque/stale scan
npx @0xque/stale check
```

The first invocation of npx may download the CLI. Stale itself runs offline. Use `scan` for all current findings and `check` for changes since HEAD. Existing broken references stay out of the default gate.

## Read-only MCP server

After publication, launch the server in the repository you want to check. For clients with an `mcpServers` configuration, use this entry.

<!-- prettier-ignore -->
```json
{
  "mcpServers": {
    "stale": { "command": "npx", "args": ["-y", "--package=@0xque/stale", "stale-mcp"] }
  }
}
```

For offline use, point the client at a trusted, already installed `stale-mcp` executable. The stdio server exposes `stale_scan`, `stale_check` and `stale_rules`. Pass `{"staged": true}` or `{"base": "origin/main"}` to `stale_check`. The structured report includes findings and the CLI exit code. The server accepts no working directory override and runs no project scripts.

## Build locally before publication

Say a PR removes `createClient` from a package. The build passes, but the quickstart still tells everyone to import it. Stale compares the docs and code before and after the change, then points to the exact line that went stale. Fix the example or put the export back.

## Try it

Stale is a TypeScript CLI. Build it from the default branch with Git and Node.js 24 (or Node 22.13+):

```sh
git clone https://github.com/0xque/stale.git
cd stale
npm ci --ignore-scripts
npm run build
node benchmark/demo.mjs
```

The demo creates a temporary Git repo with that exact `createClient` break and leaves your checkout untouched. Run `node benchmark/demo.mjs --interactive` in a terminal to open the finding in the keyboard viewer. It shows the README line and the evidence from both commits. Press `q` to return to the demo.

To use Stale in your own repo, run `npm pack` here, then install the tarball from your project:

```sh
npm install -D /absolute/path/to/0xque-stale-0.1.0.tgz
npx stale check
npx stale check --staged --interactive
```

## What it checks

- A relative Markdown link points to a file that isn't there. If a site generator uses clean URLs, [map them to source files](docs/configuration.md#site-routes) rather than relying on guessed extensions.
- A heading link loses its target, including on explicitly mapped clean routes.
- A Mintlify, Nextra, or Fumadocs navigation entry points to a missing page.
- A backticked repository path still names a file removed since the base snapshot.
- A documented npm, pnpm, Yarn, or Bun command names an undeclared package script.
- A documented long flag disappears from a root package binary using static util.parseArgs, Commander or yargs declarations.
- An example imports a name that's no longer exported by a local package.

AGENTS.md, CLAUDE.md and .github/copilot-instructions.md stay in scope even with custom documentation globs.

Use `scan` when you want to see what's broken now. Use `check` when you want to see what your change broke. By default, a check only fails for new confirmed errors, so old findings don't block your PR.

```sh
npx stale scan                  # Check the current checkout
npx stale check                 # Compare your worktree with HEAD
npx stale check --staged        # Check what you're about to commit
npx stale check --base origin/main
```

For CI, `--format github` gives you annotations and `--format json` gives you a machine-readable report. Exit codes: `0` no findings that block the run, `1` a finding blocked it, `2` Stale couldn't complete the required checks.

## Where it stops

Stale parses MDX without rendering JSX. It skips dynamic routes, ambiguous directory changes, and binary lookups such as `npm exec`. Stale reads files and Git snapshots without running your code, installing your project's dependencies, or fetching refs. It can't tell if a paragraph is misleading or a function now takes different arguments. If an export can't be resolved, Stale can leave it unchecked. Run with `--verbose` to see why.

[Publishing checklist](docs/publishing.md) · [CLI reference](docs/cli.md) · [Configuration](docs/configuration.md) · [Rules](docs/rules.md) · [CI setup](docs/ci.md) · [Benchmarks](benchmark/RESULTS.md) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)
