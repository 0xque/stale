# Pull request checks

Use the [single-step workflow](../README.md#pull-request-checks) on `pull_request`. For an immutable version, replace `v1` with a reviewed full Stale commit SHA. The Action checks out full history in a separate workspace directory with credential persistence disabled. It builds Stale from the Action directory, reads the PR commits as data and uses the policy at the merge base.

## Reporting

Grant `contents: read` for checkout and `pull-requests: write` for comments. Stale uses the job's GitHub token. It posts one conversation comment for new confirmed or review findings and updates that comment on subsequent runs, including when the issues are fixed. A clean PR gets no initial comment. Each link points at the document and line in the head commit, even if only the implementation changed. Comments and annotations each show at most 50 findings. The gate counts all findings.

If GitHub denies comment access, the Action warns and preserves the annotations, job summary and scan exit code. This is common on fork and Dependabot PRs. Keep using `pull_request` with the restricted token. For annotation-only checks, set `comment: "false"` and request only `contents: read`.

## Optional inputs

| Input          | Default                   | Purpose                                                                                                                       |
| -------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `fail-on`      | `confirmed`               | Fail on new confirmed errors. Use `review` for stricter checks or `none` for advisory findings. Incomplete scans always fail. |
| `path`         | Automatic checkout on PRs | Set to an existing full-history checkout relative to the workspace, such as `.`, to skip automatic checkout.                  |
| `base`, `head` | PR base and head          | Full commit SHAs. Outside PRs, provide both and check out the commits first.                                                  |
| `comment`      | `true`                    | Update the GitHub Actions bot's report on PRs.                                                                                |
| `token`        | `github.token`            | Token used for checkout and comments. Comment updates look for the GitHub Actions bot.                                        |

When supplying your own checkout, set `fetch-depth: 0` and `persist-credentials: false`. Missing commits or an invalid path cause an analysis error.
