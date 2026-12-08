# Architecture

The CLI validates options and starts an isolated Node analysis process. The process opens the requested snapshots, resolves a trusted policy, and applies that policy independently to each snapshot. The parent enforces the analysis deadline and renders the report.

Commit and staged index providers read immutable blobs through bounded Git batches. Worktree and directory providers use a bounded file inventory, reject symlinks, and recheck observed paths and file signatures before returning a complete result. Regular source files and package manifests are analyzed as UTF-8 data.

Remark extracts positioned Markdown claims. File and manifest indexes evaluate links and npm commands. The compiler evaluates static local package imports using a virtual file map of the selected snapshot and records a separate completeness decision for each resolved public export graph. Unresolved graphs never prove an absent export.

The comparison stage retains valid evaluations for matching, groups repeated claims by document and semantic identity, and reports ambiguous lifecycle assignments for review. Report gating uses the same findings across terminal, JSON, and GitHub annotations.
