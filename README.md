# Stale

Catch broken documentation before someone else does.

Stale is a local CLI for JavaScript and TypeScript repositories. It checks relative Markdown links, literal npm script commands, and static imports from local public package entries. A check compares independent snapshots so it can catch an unchanged example that code changes made incorrect.

## A removed API in an unchanged README

A synthetic package exports `createClient` in commit A. Commit B removes the export and leaves the README alone.

```text
$ stale check --base A --head B --direct
README.md:8:10  error  api.export-removed  [regression]
  createClient is no longer exported by @demo/sdk.
  Before: packages/sdk/src/index.ts:3 — named export present
  After:  packages/sdk/src/index.ts — export absent
  Fix: Update the example or restore the public API.

1 new confirmed | 0 review | 0 existing | 0 unchecked
Exit: 1
```

## Install the preview from source

Use Node.js 22 or 24 and Git. The preview package has local tarball installation instructions and is awaiting npm publication.

```sh
npm ci --ignore-scripts
npm run build
npm pack
npm install -D /absolute/path/to/0xque-stale-0.1.0.tgz
```

Run the install command in the project where you want to use Stale. Use `node benchmark/demo.mjs` in this source tree to reproduce the demo.

```text
npx stale scan
npx stale scan --ref HEAD~1
npx stale check
npx stale check --staged
npx stale check --base origin/main
npx stale scan --format json
npx stale rules
npx stale explain api.export-removed
```

A check gates new confirmed contradictions by default. Use `--fail-on none` for an advisory run, `--verbose` for reasons behind unchecked claims, and `--include-existing` to inspect older findings. Exit 2 means required analysis could not complete. Exit 1 means the gate matched a finding. Exit 0 means the run completed without a gating finding.

Stale reads snapshots without running target code, installing target dependencies, fetching refs, or contacting a service. Its TypeScript analysis covers a conservative ES module subset. Generated entries, external packages, unsupported configurations, and unresolved export graphs can produce unchecked findings. Claims about package tarballs, documentation prose, and function signatures are outside this preview.

See the [CLI reference](docs/cli.md), [configuration](docs/configuration.md), [rules](docs/rules.md), [CI guidance](docs/ci.md), [benchmark results](benchmark/RESULTS.md), and [contributing guide](CONTRIBUTING.md). Stale is available under the [MIT License](LICENSE).
