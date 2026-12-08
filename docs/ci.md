# CI

Run the action from an immutable, reviewed Stale commit on the `pull_request` event. Use a read-only `contents` token and disable persisted checkout credentials. A checkout of the PR merge ref with complete history should make the event's base and head commits available. The action builds its own pinned source under the action directory. It analyzes the target commits as data.

Create one workflow job with these steps:

1. Use the same pinned `actions/checkout` revision as [Stale's CI](../.github/workflows/ci.yml). Set `fetch-depth: 0` and `persist-credentials: false`.
2. Use `0xque/stale@<reviewed-full-commit-sha>` after the repository and revision are available. Pass the pull request's base and head SHA from the event as `base` and `head` inputs. For a checkout under a subdirectory, pass `path`.
3. Start with `fail-on: none` if you want advisory annotations while learning your documentation coverage. The default is `confirmed`.

The wrapper requires full commit SHAs, confines the checkout to the workspace, compares from the merge base, and reports missing commits as an error. It emits at most 50 safely escaped annotations and writes a small job summary. Fork-shaped event inputs and missing refs are covered by local wrapper tests. A hosted fork pull request remains a release verification step.
