# How a finding reaches the reader

The CLI, Action, public scanner and VS Code extension call the same analysis engine. Each chooses a snapshot and a reporting surface. The browser extension opens a link to the public scanner.

## Snapshots and policy

The parent starts a bounded Node process and enforces the analysis deadline. Commit and index providers read immutable blobs through Git batches. Worktree and directory providers inventory eligible paths, exclude protected entries and verify file signatures before returning a completed report.

A comparison uses the same policy for the base and head, normally from the base. A scan takes policy from its own snapshot. Limits can reduce the byte, file and time budgets. The website uses temporary directories for public GitHub archives and preserves unsupported archive links as unavailable entries without creating symlinks.

## Analysis

Remark extracts claims with UTF-16 source spans. A claim is a checkable reference, such as a Markdown destination, a script invocation or a named import. Specialized readers parse literal package data, YAML, JSON schemas and CLI declarations. The TypeScript compiler resolves exports and call signatures against a virtual file map without loading repository plugins.

Each evaluation records a result and its evidence. The comparison groups repeated claims by document and semantic identity. A unique match can follow line shifts. Heading context can distinguish repeated examples. Ambiguous transitions go to review. Reporting and gating use the same classifications.

`watch` keeps one worker alive, caching parsed documents and successful checks. The cache records dependencies, including the source files in each TypeScript graph. It discards affected entries on change and resets when the policy, package inventory or analysis context changes. Nothing is cached in the target repository.

## Repairs

Link repairs use exact destination spans. A replacement requires a unique case match or a unique removed and added file with equal Git blob contents. Fragment targets must still resolve. The resulting before and after lines feed the CLI, patch downloads, VS Code quick fixes and GitHub suggestions.

Only the explicit fix command writes documents. It verifies the plan, creates exclusive sibling files and renames them over matching originals. The Action limits suggestions to matching added lines and rechecks the PR head. The website returns a patch for local review.

## Website

Vite bundles the React and TypeScript application. The build renders the home, privacy, terms and missing-page views to HTML. React hydrates those same views in the browser. Shared scan links start an analysis after hydration. Repository content is displayed as text.

The scan endpoint resolves a public repo, comparison or PR. GitHub archives identify the resolved commit. PRs use a merge base, while explicit comparisons use the two requested snapshots. The response includes the public report, per-rule coverage, bounded dependency references and any verified patch. The badge endpoint only accepts a full commit SHA.
