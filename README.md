# Stale

A pull request renames a package script. The README still tells people to run the old command. Stale checks both revisions and links to the broken line, even when the README never changed.

[Scan a public GitHub repo or PR](https://stale-landing.vercel.app/) · [Try a release comparison](https://stale-landing.vercel.app/scan/0xque/stale?base=v0.2.0&head=v0.2.1) · [See the rules](docs/rules.md)

## Pull request checks

Save this workflow as `.github/workflows/stale.yml`. Stale handles checkout, compares the PR with its merge base and updates one report in the conversation.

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

New confirmed errors fail the check. Old findings stay out of the gate. When a changed line has a verified link repair, Stale can offer it as a GitHub suggestion. Read-only fork PRs still get annotations and a job summary. [CI setup and permissions](docs/ci.md)

## Run locally

For a private repository, run the published CLI in your checkout with Node.js 22.13 or newer. The first invocation of npx may download the package.

```sh
npx @0xque/stale scan
npx @0xque/stale check --staged
```

The Action and website use the current source. **The 0.3 CLI and extensions are source builds.** To use the new commands before the next npm release, build Stale once and point it at your repository.

```sh
git clone https://github.com/0xque/stale.git
cd stale
npm ci --ignore-scripts
npm run build
node dist/cli.js scan --root ../my-project
```

Run `node benchmark/demo.mjs --interactive` for a temporary example repository. Press `q` to return to the demo.

![Terminal showing three regressions and a clean recheck](docs/assets/check.gif)

## Work through a finding

Use `node dist/cli.js` in place of `stale` when running from source.

| Task                                 | Command                     |
| ------------------------------------ | --------------------------- |
| See which examples depend on a file  | `stale impact src/auth.ts`  |
| Inspect the evidence for one line    | `stale why README.md:42`    |
| Find the commit where the line broke | `stale bisect README.md:42` |
| Preview verified link repairs        | `stale fix --dry-run`       |
| Apply those repairs                  | `stale fix`                 |
| Recheck saved changes                | `stale watch`               |
| Compare the last release with HEAD   | `stale scan --since v1.0.0` |
| Check staged changes on commit       | `stale hook install`        |

## What counts as evidence

Stale reads Markdown and MDX alongside the files, package manifests, source declarations and schemas they reference. Its [28 rules](docs/rules.md) cover links, images, snippets, commands, local exports and calls, configuration, OpenAPI, Compose and more.

Checks run locally without a model, external link requests or execution of the scanned project's code. A missing file can be proven from a snapshot. A removed CLI command needs an earlier declaration. Dynamic examples and ambiguous matches can stay unchecked. Run `stale scan --verbose` to see what was skipped.

[CLI](docs/cli.md) · [Configuration](docs/configuration.md) · [Website](docs/web.md) · [VS Code and browser extensions](docs/extensions.md) · [Read-only MCP](docs/mcp.md) · [Benchmarks](docs/benchmarks.md) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)
