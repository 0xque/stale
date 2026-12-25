# Pull request checks

Start with the [single-step workflow](../README.md#pull-request-checks) on `pull_request`. No project config is required. For an immutable version, replace `v1` with a reviewed full Stale commit SHA.

Stale checks out full history in a separate workspace directory with credential persistence disabled. It builds from the Action directory, reads the two Git snapshots and uses the policy at the merge base. It never runs scripts from the project being checked.

## Reporting

Grant `contents: read` for checkout and `pull-requests: write` for comments. One conversation comment lists new confirmed and review findings, with links to the exact document lines in the head commit. It includes unchanged files. A clean PR receives no initial comment. On subsequent runs Stale updates its own comment, including when you fix the issues.

For a [verified link repair](cli.md#fix-links), Stale can also offer a GitHub suggestion. The exact source line must be an addition in the current diff and still match the analyzed text. Suggestions are grouped in one review per head commit, up to ten lines. Stale checks that the PR still points at the analyzed commit before posting. You decide which changes to apply.

Read-only tokens, common on fork and Dependabot PRs, can prevent comments or reviews. The check still produces annotations, a job summary and an exit code. Use `pull_request` with the restricted token. For annotation-only checks, set `comment: "false"` and request only `contents: read`.

Annotations and the conversation report each show up to 50 findings. The gate counts all findings. Incomplete scans fail even in advisory mode.

## Inputs

| Input          | Default               | Purpose                                                                                                           |
| -------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `fail-on`      | `confirmed`           | Fail on new confirmed errors. Use `review` to include warnings and review findings or `none` for advisory checks. |
| `comment`      | `true`                | Update the report and allow suggestions on PRs.                                                                   |
| `suggestions`  | `true`                | Set to `false` to keep the report without inline repairs.                                                         |
| `path`         | Automatic PR checkout | Select an existing full-history checkout relative to the workspace, such as `.`.                                  |
| `base`, `head` | PR base and head      | Full commit SHAs. Outside PRs, check out the commits first and supply both.                                       |
| `token`        | `github.token`        | Checkout and reporting token. Stale updates comments belonging to the GitHub Actions bot.                         |

For a custom checkout, set `fetch-depth: 0` and `persist-credentials: false`. Missing commits and invalid paths cause an analysis error.

For other CI systems, the [CLI](cli.md#json-and-sarif) can write JSON, GitHub annotations or [SARIF 2.1.0](https://docs.github.com/en/code-security/reference/code-scanning/sarif-files/sarif-support). Producing a SARIF file is separate from uploading it.
