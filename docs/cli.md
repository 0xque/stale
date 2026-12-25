# CLI reference

These commands describe the 0.3 source build. [Build the CLI](../README.md#run-locally), then replace `stale` with `node dist/cli.js` if you run it from the Stale checkout. Use `--root PATH` to select a project. Inside a Git repository, file arguments and report paths are relative to the worktree root.

## Pick a snapshot

| Command                                  | What gets checked                                                            |
| ---------------------------------------- | ---------------------------------------------------------------------------- |
| `stale scan`                             | Saved files and eligible untracked files, or a bounded directory without Git |
| `stale scan --ref REF`                   | One local Git commit                                                         |
| `stale scan --since A --ref B`           | Exact revisions A and B. B defaults to HEAD                                  |
| `stale check`                            | HEAD against the worktree                                                    |
| `stale check --staged`                   | HEAD against stage-zero index blobs, excluding unstaged edits                |
| `stale check --base A --head B`          | The merge base of A and B against B. B defaults to HEAD                      |
| `stale check --base A --head B --direct` | Exact revisions A and B                                                      |

A check before the first commit uses the selected index or worktree alone. An explicitly requested commit must exist locally. Stale never fetches history. `--head`, `--direct` and `--policy-ref` require `--base`. Use `--staged` on its own. See [configuration](configuration.md) for policy selection.

## Investigate

- `stale impact src/auth.ts` lists documentation lines that depend on a file. This includes working references, re-exported declarations and matched evidence from HEAD for removed sources.
- `stale why README.md:42` shows the rule, result, evidence paths and available fix for that line. Both commands inspect saved changes in a Git worktree. Use `--ref REF` for one committed revision or `--format json` for an array of references.
- `stale bisect README.md:42` traces the current failure from HEAD or `--ref REF`. It walks back along first parents so a repair followed by another break is attributed to the latest break. It can follow a unique reference as lines move within the file. It returns the commit, subject and historical line without checking out revisions. Use `--limit N` to change the 100-parent limit, up to 10,000. An ambiguous transition or insufficient evidence yields an error. Use `--rule ID` to narrow the search.
- `stale rules` lists the installed rules. `stale explain RULE` describes one rule and a possible repair.

## Fix links

Run `stale fix --dry-run` to inspect a unified diff, then `stale fix` to update the working files. Use `stale fix --patch > changes.patch` for a patch without status text. `--format json` reports affected files, before and after lines, and whether changes were applied.

Stale accepts a unique spelling correction or a unique move with identical file contents. It preserves URL query strings and fragments, checks linked headings and skips ambiguous moves. The default comparison is against HEAD. Use `--base REF` when the rename happened earlier. Commit comparisons require a Git checkout.

The writer checks the original documents and destinations before replacing each file. Replacements are atomic per file. If an error interrupts a multi-file repair, inspect the diff before retrying. Run `stale scan` or `stale check` again to see remaining findings. Nothing is staged or committed.

## Watch

`stale watch` scans saved files, then refreshes after changes. It keeps parsed documents and successful checks in memory. Changing a heading rechecks links to that page. Editing an unrelated module can reuse the existing import graph. File inventory, manifest and policy changes can require a wider scan. Interrupted or failed scans discard the cache.

Use `--verbose` to see reuse counts or `--format json` for one complete JSON object per line. Each report has its own exit code. Press Ctrl+C to stop.

## Pre-commit hook

`stale hook install` installs a local hook that runs the current CLI's staged check. It refuses custom hooks directories and existing hooks from other tools. Add `stale check --staged` to an existing hook yourself when needed. Use `stale hook remove` from the same installation before moving or removing that CLI.

## Reports and exit codes

`scan` and `check` support `--format text`, `json`, `github` and `sarif`. Repeat `--rule ID` to select multiple checks. Use `--verbose` for evidence, skipped claims and timing. `--no-color` or the `NO_COLOR` environment variable disables colors.

| Exit | Meaning                                      |
| ---- | -------------------------------------------- |
| 0    | Analysis finished without a blocking finding |
| 1    | Analysis finished with a blocking finding    |
| 2    | Invalid invocation or incomplete analysis    |

`--fail-on confirmed` gates new confirmed errors by default. `--fail-on review` also gates confirmed warnings and findings that need review. `--fail-on none` leaves operational errors at exit 2. Checks accept `--include-existing` to display old findings and `--gate-existing` to count them in the gate.

### Browse findings

Run `stale scan --interactive` or `stale check --staged --interactive` in a terminal. Use Up/Down or `k`/`j` to select a finding, Page Up/Down to scroll evidence, Home/End to jump, `u` to show unchecked claims and `r` to reset. Press `q`, Esc or Ctrl+C to return the report's exit code. The viewer requires text output and a terminal for input and output.

### JSON and SARIF

[Schema version 1](report.schema.json) describes each scan, check or watch report. It includes requested refs, resolved snapshots, policy origin, completeness, coverage, findings and diagnostics. Lines and columns start at 1. Source offsets start at 0, use UTF-16 code units and exclude the end position. Fingerprints follow unique claims as lines move. Repeated examples with ambiguous context can require review.

Coverage counts extracted claims for enabled rules. Unrecognized prose falls outside the count. A required regular document that cannot be read makes the run incomplete. Unsupported files such as symlinks count as skipped. A single line can contain several claims.

`stale check --format sarif > stale.sarif` writes a SARIF 2.1.0 log with rule descriptions, fingerprints and document positions. Unchecked claims stay out of SARIF results. Use `--fail-on none` when another CI step needs to collect the log before applying its own gate.
