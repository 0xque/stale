# Stale for VS Code

Open a trusted local repository root. Open a Markdown or MDX file to check saved documentation, then use the Problems panel to jump to a finding. Stale runs locally using the scanner bundled in this extension. It never downloads a CLI or runs your examples.

- **Stale: Scan Documentation** checks the current workspace folder.
- **Stale: Check for Regressions** compares saved changes with Git HEAD.
- **Quick Fix** updates verified link paths on the current line. Review the edit before saving.

Stale clears findings while you edit a document and checks again on save. Disable `stale.scanOnSave` to use only the two commands. The extension respects the same repository policy as the CLI. Unsaved buffers, virtual workspaces and untrusted workspaces are excluded.
