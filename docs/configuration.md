# Configuration

Stale reads optional `.stale.jsonc` at the repository root. A scan uses its selected snapshot. A check uses the same trusted base policy on both sides. Commit checks can select a different trusted commit with `--policy-ref REF`. `--config PATH` explicitly trusts a JSON or JSONC file from the current filesystem within the analysis boundary. Relative configuration paths start at the analysis root. Only pass this option for policy you trust.

```jsonc
{
  "schemaVersion": 1,
  "docs": {
    "include": ["**/*.md", "**/*.mdx", "**/*.json"],
    "exclude": ["**/CHANGELOG.md", "**/LICENSE.md", "**/archive/**"],
    "inline": true,
  },
  "rules": {
    "file.link-missing": "error",
    "file.image-missing": "error",
    "api.signature-changed": "warning",
    "nav.page-missing": "error",
    "heading.missing": "error",
    "file.path-removed": "error",
    "cli.flag-missing": "error",
    "script.missing": "warning",
    "api.export-removed": "error",
  },
  "entrypoints": [
    {
      "package": "@demo/sdk",
      "subpath": ".",
      "mode": "import",
      "source": "packages/sdk/src/index.ts",
    },
  ],
  "siteRoutes": [
    {
      "docs": "docs/site/**",
      "route": "docs/site/plugins",
      "source": "docs/site/plugins.md",
    },
  ],
  "workspaceScopes": [
    { "docs": "packages/sdk/docs/**", "workspace": "packages/sdk" },
    { "docs": "README.md", "workspace": "." },
  ],
  "limits": {
    "maxFileBytes": 2097152,
    "maxTotalBytes": 209715200,
    "maxFiles": 500000,
    "timeoutSeconds": 120,
  },
}
```

All settings except schema version are optional. By default Stale scans all Markdown and MDX files plus docs.json, mint.json, _meta.json and meta.json anywhere in the snapshot. Git worktrees include tracked files and untracked files allowed by Git ignore rules. Commit and index checks use tracked files. `docs.include` replaces the default selection within those file types. Both `docs.ignore` and `docs.exclude` subtract matches, including manifests. AGENTS.md and CLAUDE.md at any depth and the root .github/copilot-instructions.md bypass documentation globs within the snapshot. Rule settings still apply. `docs.inline` controls inline commands. Protected paths stay protected, including Git internals, dependency folders, credential stores, and environment files. Rule values are `error`, `warning`, and `off`. Workspace mappings that overlap and disagree leave the affected command unchecked. Duplicate entrypoint mappings are invalid.

## Site routes

A site generator might serve `plugins.md` at `plugins/`. In the example above, `[Plugins](./plugins/)` in `docs/site/guide.md` checks `docs/site/plugins.md` instead of looking for a literal `docs/site/plugins` path. `route` is the decoded, repository-relative link destination after resolving from the linking document, without a final slash, query, or fragment. It must be extensionless. The `docs` glob scopes which linking documents use the mapping, and `source` names the exact file to check in both Git snapshots.

Explicit mappings take precedence. For extensionless relative links without a literal file, Stale checks .md, .mdx, /index.md and /index.mdx. Multiple matches leave the fragment unchecked. Stale never loads a site generator or contacts the site. A missing mapped source is a source-file finding, not proof that the deployed page is down. Conflicting overlapping mappings and inaccessible or non-file sources are unchecked. As with other policy, a check uses the trusted base configuration unless you select a trusted alternative.

Limits can lower the defaults shown above. An inventory, byte, claim, graph, or worker limit can prevent completion. Stale tracks symlinks and submodules as unsupported and Git-ignored paths remain outside the worktree inventory.

## Ignore one reference

Place a standalone comment immediately above the affected line. Include a rule ID, a colon and a nonempty reason.

```md
<!-- stale-ignore file.link-missing: The release job creates this file. -->

[Generated manual](manual.md)
```

In MDX use `{/* stale-ignore file.link-missing: The release job creates this file. */}`. A directive covers only the next physical line and the named rule. A blank line breaks the association. A base comparison honors a directive only if the same reference was already suppressed for that rule in the trusted base. Adding an ignore comment in a PR cannot hide a new regression in that PR.

Suppressed findings remain in the coverage count and appear in the summary as suppressed. A suppression does not change the files or repair the underlying link.
