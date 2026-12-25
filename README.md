# Stale

[Scan a public GitHub repository online](https://stale-landing.vercel.app/) to see broken documentation lines without installing anything. For private repositories, use the local CLI.

```sh
npx @0xque/stale scan
npx @0xque/stale check
```

Run from your Git repository with Node.js 22.13 or newer. The first invocation of npx may download the CLI. The CLI runs offline. Use `scan` for all current findings and `check` for changes since HEAD. Existing broken references stay out of the default gate.

## Pull request checks

Save this as `.github/workflows/stale.yml`. The Action checks out the PR, compares it with its merge base and updates one comment with links to the exact lines that broke, including lines outside the diff.

```yaml
name: Stale
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  docs:
    runs-on: ubuntu-latest
    steps:
      - uses: 0xque/stale@v1
```

New confirmed errors fail the check. Existing findings stay out of the gate. Read-only fork PRs still get annotations and a job summary. See [CI setup](docs/ci.md) for permissions, pinning and advisory mode.

## Read-only MCP server

Launch the server in the repository you want to check. For clients with an `mcpServers` configuration, use this entry.

<!-- prettier-ignore -->
```json
{
  "mcpServers": {
    "stale": { "command": "npx", "args": ["-y", "--package=@0xque/stale", "stale-mcp"] }
  }
}
```

For offline use, point the client at a trusted, already installed `stale-mcp` executable. The stdio server exposes `stale_scan`, `stale_check` and `stale_rules`. Pass `{"staged": true}` or `{"base": "origin/main"}` to `stale_check`. The structured report includes findings and the CLI exit code. The server accepts no working directory override and runs no project scripts.

Launch manually with `npx -y --package=@0xque/stale stale-mcp`. For Codex, use the equivalent TOML in your user config and start the client in the repository.

```toml
[mcp_servers.stale]
command = "npx"
args = ["-y", "--package=@0xque/stale", "stale-mcp"]
```

For Codex, Claude Code or Cursor, copy this instruction to AGENTS.md, CLAUDE.md or the project's agent rules. This is an instruction for the agent, not a Git hook.

```text
Before committing, run stale_check with {"staged":true} from the repository root.
If MCP is unavailable, run npx @0xque/stale check --staged.
On exit 1, inspect the new findings and correct the examples or implementation.
On exit 2, stop and report the incomplete check. Recheck after staging fixes.
Do not commit until the staged check returns 0.
```

## Try the demo

![Terminal showing three regressions and a clean recheck](docs/assets/check.gif)

Stale is a TypeScript CLI. Build it from the default branch with Git and Node.js 24 (or Node 22.13+):

```sh
git clone https://github.com/0xque/stale.git
cd stale
npm ci --ignore-scripts
npm run build
node benchmark/demo.mjs
```

The demo creates a temporary Git repo where a CLI flag, MDX heading and package script change and leaves your checkout untouched. Run `node benchmark/demo.mjs --interactive` in a terminal to open the finding in the keyboard viewer. Press `q` to return to the demo.

## What it checks

- A relative Markdown link points to a file that isn't there. Extensionless relative links also resolve Markdown and MDX pages and index files. Use [site routes](docs/configuration.md#site-routes) for custom mappings.
- A heading link loses its target, including on explicitly mapped clean routes.
- A Mintlify, Nextra, or Fumadocs navigation entry points to a missing page.
- A backticked repository path still names a file removed since the base snapshot.
- A documented npm, pnpm, Yarn, or Bun command names an undeclared package script.
- A documented long flag disappears from a root package binary using static util.parseArgs, Commander or yargs declarations.
- An example imports a name that's no longer exported by a local package.

AGENTS.md, CLAUDE.md and .github/copilot-instructions.md stay in scope even with custom documentation globs.

Use `scan` when you want to see what's broken now. Use `check` when you want to see what your change broke. By default, a check only fails for new confirmed errors, so old findings don't block your PR.

```sh
npx @0xque/stale scan                  # Check the current checkout
npx @0xque/stale check                 # Compare your worktree with HEAD
npx @0xque/stale check --staged        # Check what you're about to commit
npx @0xque/stale check --base origin/main
```

For CI, `--format github` gives you annotations and `--format json` gives you a machine-readable report. Exit codes: `0` no findings that block the run, `1` a finding blocked it, `2` Stale couldn't complete the required checks.

## Where it stops

Stale checks static references against snapshot files. It cannot establish the meaning of prose or predict dynamic JSX headings. A standalone scan cannot prove historical removal of CLI flags, exports or file paths. Use check with a base containing the original declaration. It skips dynamic routes, ambiguous directory changes, and binary lookups such as `npm exec`. Stale reads files and Git snapshots without running your code, installing your project's dependencies, or fetching refs. It can't tell if a paragraph is misleading or a function now takes different arguments. If an export can't be resolved, Stale can leave it unchecked. Run with `--verbose` to see why.

[Publishing checklist](docs/publishing.md) · [CLI reference](docs/cli.md) · [Configuration](docs/configuration.md) · [Rules](docs/rules.md) · [CI setup](docs/ci.md) · [OSS benchmark](docs/benchmarks.md) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)
