# Preview evaluation

This is limited-alpha evidence. Synthetic cases exercise a known set of behaviors. Broader independent history, maintainer pilots, and hosted CI validation remain open.

## Synthetic corpus

The [frozen labels](cases.jsonl) cover 150 cases in ten synthetic npm workspace repositories. They include 50 contradictions and 100 cases without a proven contradiction. Of those 100, 60 have valid claims and 40 deliberately lack evidence. Repository and symbol IDs vary. Several cases repeat the same underlying scenario, so the counts do not represent 150 independent behaviors. The first two repositories form the 10-positive, 20-other candidate-tool baseline set. Labels were committed before the benchmark opened its held-out fixtures.

| Rule           | Confirmed TP | Confirmed FP |  FN | Valid TN | Unchecked |
| -------------- | -----------: | -----------: | --: | -------: | --------: |
| Relative links |           20 |            0 |   0 |       20 |        10 |
| npm scripts    |           10 |            0 |   0 |       20 |        10 |
| Public imports |           20 |            0 |   0 |       20 |        20 |
| Total          |           50 |            0 |   0 |       60 |        40 |

Both current scans and direct commit checks produced these counts. Confirmed precision was 50/50. Recall was 50/50 on the labeled positives, all of which were supported. Coverage with enough evidence for a definitive result was 110/150 (73.3%). The 40 unchecked cases are reported separately rather than counted as true negatives. These samples do not establish a production error rate.

## Historical spot-check

Two broken links and their two repaired versions come from the public [ESLint fix](https://github.com/eslint/eslint/commit/8561c2116ef89e53ebffb750066f1b00a4acdb76). Its parent README named nonexistent paths. The fix points both occurrences to the existing `configuration-files.md`. Link snapshots and exact locations are in [historical.jsonl](historical.jsonl). Stale found both broken occurrences in the parent (exit 1) and zero in the repair (exit 0), checking 30 local links in each snapshot. This measures a current historical scan on one upstream file. The commit introducing the break was outside this sample.

To reproduce, initialize a disposable Git directory. Explicitly fetch two commits of the exact [ESLint fix](https://github.com/eslint/eslint/commit/8561c2116ef89e53ebffb750066f1b00a4acdb76) with `git fetch --depth=2 https://github.com/eslint/eslint.git 8561c2116ef89e53ebffb750066f1b00a4acdb76`. No checkout is needed. Place the following in its `benchmark.jsonc` and run `stale scan --root PATH --ref SHA --config benchmark.jsonc --format json` once per manifest commit.

```json
{
  "schemaVersion": 1,
  "docs": { "include": ["docs/user-guide/configuring/README.md"] },
  "rules": { "script.missing": "off", "api.export-removed": "off" }
}
```

## Candidate tools

- [doc-lag 0.4.0 (MIT)](https://github.com/TarcisioPhilips/doc-lag/tree/v0.4.0) ran offline in diff mode with explicit base/head refs and `--no-docs-sync --rank none --format json`. The equivalent script/link stratum contained 6 positives, 8 valid negatives, and 4 uncertain cases. Both tools reported all six contradictions. doc-lag also confirmed two commands whose scripts were still declared in their own workspaces and two optional invocations. Stale cleared the two valid commands and marked the optional invocations unchecked. doc-lag also supports environment-variable drift. Its supported rule list did not include named public package export resolution, so API cases were outside its denominator.
- [Drift 0.7.5 (MIT)](https://github.com/pallaprolus/drift/tree/v0.7.5), npm package `docs-drift`, ran `--no-git --markdown 'packages/*/README.md' --quiet --format json` in current mode and returned zero issues in the two baseline repos. The tested claims name package exports without a documented function call. Drift's docs describe code-block symbol/call comparisons and Git age signals. The run did not establish an equivalent public package entry check, so it has no accuracy score here.
- [Harness (MIT)](https://github.com/sam-bretz/harness/tree/712e4efee47e16dd28337f13b0acab58a3322399) was reviewed at the linked commit. The repository describes a code-to-doc dependency graph and review signals. Its release endpoint returned no binary release during this evaluation, and it was not run.
- [Doc Detective](https://docs.doc-detective.com/) executes documented workflows. That capability is outside the static, no-target-execution benchmark.

The compiler-backed unchanged-README result supports continuing this experiment. The overlapping link and npm outcomes do not support a superiority claim.

## Reproduce

```sh
npm ci --ignore-scripts
npm run build
node benchmark/run.mjs
```

For the pinned candidate runs, install `doc-lag@0.4.0` and `docs-drift@0.7.5` with `npm install --ignore-scripts --save-exact` into a separate disposable prefix. Pass that prefix to `node benchmark/run.mjs PREFIX`. The generator uses only synthetic throwaway repositories. The output includes per-case outcomes, raw competitor reports, and timing samples. On Linux, Python's `getrusage` captures peak child RSS. Fresh processes are used on each run, with subsequent runs potentially benefiting from the OS file cache.

## Local runtime measurements

Linux x64, AMD EPYC 9V74 cloud CPU, Node.js 24.22.3, Git 2.56.1. Each repeat used a fresh process. The first run is shown separately since filesystem caches may be warmer on later runs. Nearest-rank p95 is the maximum of five measurements. Both fixtures reuse a public entry containing one source module. These are small-graph workload measurements.

| Fixture | Markdown docs | Source files | First run |   Median |      p95 |    Peak RSS |
| ------- | ------------: | -----------: | --------: | -------: | -------: | ----------: |
| Small   |           100 |        1,000 |  1,455 ms | 1,348 ms | 1,530 ms | 164,312 KiB |
| Medium  |           500 |        5,000 |  2,061 ms | 1,997 ms | 2,136 ms | 326,568 KiB |

[Raw measurements and case outcomes](results.json).
