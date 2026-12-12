# CLI reference

| Command                                  | Snapshot or operation                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------- |
| `stale scan`                             | Worktree and eligible untracked files, or a bounded directory without Git |
| `stale scan --ref REF`                   | One immutable commit                                                      |
| `stale check`                            | HEAD versus the worktree and eligible untracked files                     |
| `stale check --staged`                   | HEAD versus stage-zero index blobs                                        |
| `stale check --base REF`                 | Merge base of the requested base and HEAD versus HEAD                     |
| `stale check --base A --head B --direct` | Exact requested commits                                                   |
| `stale rules`, `stale explain RULE`      | Repository-free rule information                                          |

`--head`, `--direct`, and `--policy-ref` require `--base`. `--staged` is exclusive with commit flags. Use `--root PATH` to select an analysis directory. Inside a Git repository Stale resolves that directory to the worktree root, and report paths are Git-relative.

`--format text|json|github` selects the reporter. Repeat `--rule ID` to limit analysis to selected rules. The text summary shows coverage and omits empty finding categories. `--verbose` adds before and after evidence, groups unchecked claims by reason, and reports elapsed time. `--no-color` disables colors. Colors also require a terminal and an unset `NO_COLOR` variable.

`--fail-on confirmed` gates confirmed errors, the default. `--fail-on review` gates confirmed warnings and review findings as well. `--fail-on none` preserves exit 2 for operational errors. `--include-existing` displays existing findings. `--gate-existing` includes them in the gate. Unknown lifecycle assignments are review findings, for example when an added duplicate cannot be matched to a particular previous occurrence.

Exit codes are 0 for a completed run with no gating findings, 1 for a completed run with gating findings, and 2 for an invalid invocation or incomplete required analysis. A shallow or missing commit is an operational error. Stale leaves history fetching to the caller.

## Browse findings

Run `stale scan --interactive` or `stale check --staged --interactive` from a terminal to browse findings and their evidence. Use Up/Down or `k`/`j` to select a finding, Page Up/Down to scroll its evidence, Home/End to jump to the first or last finding, `u` to show or hide unchecked claims, and `r` to reset the view. Press `q`, Esc, or Ctrl+C to close the viewer and return the report's exit code.

The viewer requires text format and a terminal for both input and output. Use `--verbose` to include unchecked findings and `--no-color` or `NO_COLOR` for monochrome output. Operational errors print in the terminal as usual.

## JSON report

[Schema version 1](report.schema.json) describes a single JSON object written to stdout. It includes requested refs, resolved snapshots, policy origin, a completeness flag, aggregate and per-rule coverage, findings, and diagnostics. Non-commit IDs describe observed inputs for that run. The schema tracks claim kind, rule, confidence, lifecycle, and UTF-16 source ranges with 1-based line/column coordinates and an exclusive end offset. Finding fingerprints stay stable for unique occurrences as lines move. Duplicate matching uses heading context when it identifies a unique occurrence. Document renames can appear as introductions in v0.1.

Coverage counts extracted claims for enabled rules, including recognized unsupported examples and unchecked claims. Some syntax is outside extraction, including unlabeled examples, raw HTML and historical sections. Skipped Markdown entries include symlinks and staged intent-to-add placeholders. An unreadable required regular Markdown file is operationally incomplete. Reports redact common token patterns and escape controls. Repository paths or symbols may still identify private project details.
