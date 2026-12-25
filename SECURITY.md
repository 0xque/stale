# Security policy

If private vulnerability reporting is enabled, contact the maintainers through the GitHub Security tab. Include the smallest example needed to reproduce the problem. Remove credentials and private repository details from public reports.

## Local checks

Stale treats Markdown, source, configuration, Git refs and filenames as data. Analysis uses read-only Git plumbing, a snapshot-backed compiler host, protected path exclusions and a bounded subprocess. It never needs to install dependencies from the repository being analyzed, run the examples, load compiler plugins or contact a remote service.

Comparisons use the base policy unless you explicitly select another trusted source. A new inline suppression in a PR cannot silence a new regression in that PR. Explicit commands can write files. Review `stale fix --dry-run` before applying repairs. The hook installer writes only its own pre-commit hook and refuses custom hook locations and unrelated hooks.

Reports redact common token patterns. Paths, example lines, patch context and source identifiers can still contain private information. Keep reports from private projects private. The VS Code extension requires a trusted local workspace and runs a bundled scanner.

## Public scans

The [website](https://stale-landing.vercel.app/) accepts public GitHub repository and pull request URLs. It contacts GitHub without repository credentials. Never put tokens or private checkout URLs into the form.

Stale rejects redirects and extracts regular files into separate temporary directories. It skips protected paths and never follows archive links. Git archive exclusions can affect coverage. Each archive is limited to 32 MiB compressed, 96 MiB expanded and 12,000 entries. GitHub requests share a 20-second deadline. Analysis has a separate 25-second deadline.

Reports show at most 100 findings, 1,000 dependency references and 512 KiB of patches. Temporary files are removed after the request. Shared URLs include repository names and revisions. Badges for a specific commit may be cached. Use the local CLI for private projects and larger repositories.

The Chromium extension adds a link only when GitHub identifies the current repository as public. It does not initiate a scan without a click.

## GitHub Action

The Action builds its own scanner and reads PR snapshots as data. It uses a separate checkout by default. The token used to post comments stays out of the analysis worker. Forks may have read-only permissions. See [CI permissions](docs/ci.md#reporting).
