# Security policy

Stale v0.1 is a limited preview. If GitHub private vulnerability reporting is enabled for this repository, use its Security tab to contact the maintainers privately. A dedicated reporting address has not been designated.

Stale treats Markdown, source, config, Git refs, and filenames as data. It uses read-only Git plumbing, a snapshot-backed compiler host, protected path exclusions, and a cancellable analysis subprocess. It never needs target scripts, dependency installation, network access, or target compiler plugins for analysis. Policy comes from the trusted base unless you explicitly override it.

Report only the detail needed to explain the problem. Local and CI reports can expose repository-relative paths and identifiers, even with token redaction. Keep output private when scanning private work.

The optional [web scanner](https://stale-landing.vercel.app/) reads the public default branch archive from GitHub without credentials. It accepts GitHub repository URLs or owner/repo names, rejects redirects and extracts regular files into a per-request temporary directory. It skips links and protected paths. Git archive exclusions can affect coverage. The server limits archives to 32 MiB compressed, 96 MiB expanded and 12,000 entries. Downloads have 20 seconds and analysis has 25 seconds. Only the first 100 findings are displayed. Use the CLI locally for private repositories or larger snapshots.

The GitHub Action can post findings to the PR discussion. See [CI permissions](docs/ci.md#reporting).
