# Configuration

Stale reads optional `.stale.jsonc` at the repository root. A scan uses its selected snapshot. A check uses the same trusted base policy on both sides. Commit checks can select a different trusted commit with `--policy-ref REF`. `--config PATH` explicitly trusts a JSON or JSONC file from the current filesystem within the analysis boundary. Relative configuration paths start at the analysis root. Only pass this option for policy you trust.

```jsonc
{
  "schemaVersion": 1,
  "docs": {
    "include": ["**/*.md"],
    "exclude": ["**/CHANGELOG.md", "**/LICENSE.md", "**/archive/**"],
    "inline": true,
  },
  "rules": {
    "file.link-missing": "error",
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
  "workspaceScopes": [
    { "docs": "packages/sdk/docs/**", "workspace": "packages/sdk" },
    { "docs": "README.md", "workspace": "." },
  ],
  "limits": {
    "maxFileBytes": 2097152,
    "maxTotalBytes": 209715200,
    "maxFiles": 20000,
    "timeoutSeconds": 120,
  },
}
```

All settings except schema version are optional. The default document glob is `**/*.md`. Documentation exclusions cover common versioned, archived, generated, and dependency folders as well as changelog and license Markdown. Override the configurable document globs with simple repository-relative patterns. Protected paths stay protected, including Git internals, dependency folders, credential stores, and environment files. Rule values are `error`, `warning`, and `off`. Workspace mappings that overlap and disagree leave the affected command unchecked. Duplicate entrypoint mappings are invalid.

Limits can lower the preview defaults shown above. An inventory, byte, claim, graph, or worker limit can prevent completion. Stale tracks symlinks and submodules as unsupported and Git-ignored paths remain outside the worktree inventory. Inline suppression directives and writable baselines are outside this version.
