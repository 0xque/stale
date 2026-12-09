# Security policy

Stale v0.1 is a limited preview. If GitHub private vulnerability reporting is enabled for this repository, use its Security tab to contact the maintainers privately. A dedicated reporting address has not been designated.

Stale treats Markdown, source, config, Git refs, and filenames as data. It uses read-only Git plumbing, a snapshot-backed compiler host, protected path exclusions, and a cancellable analysis subprocess. It never needs target scripts, dependency installation, network access, or target compiler plugins for analysis. Policy comes from the trusted base unless you explicitly override it.

Report only the detail needed to explain the problem. Local and CI reports can expose repository-relative paths and identifiers, even with token redaction. Keep output private when scanning private work.
