# Local extensions

Build both archives from the [Stale checkout](../README.md#run-locally) with `npm ci --ignore-scripts` and `npm run package:extensions`. The packaging command downloads a pinned version of the VS Code packaging tool, checks the bundled scanner on a temporary fixture and writes the files to `artifacts/`. It does not publish anything.

## VS Code

Choose **Extensions → Install from VSIX** and select `stale-0.3.0.vsix`. Open a trusted local Git repository root or a standalone project folder. Open a Markdown or MDX document to start the first scan.

Stale marks affected ranges in the editor and lists them in Problems. The extension clears diagnostics for unsaved documents and refreshes them on save. Turn off `stale.scanOnSave` to run checks manually.

- **Stale: Scan Documentation** checks all saved documentation in the project.
- **Stale: Check for Regressions** compares the saved worktree with HEAD.
- **Quick Fix** offers a verified replacement when the saved source line still matches. Review the edit before saving.

The VSIX includes the scanner. It needs Git for repository checks and never downloads the CLI when a project opens. Virtual workspaces, untrusted folders and subfolders of a larger Git checkout are excluded.

## Chrome and Edge

Extract `stale-github-0.3.0.zip`. Go to the browser's extensions page, enable **Developer mode**, select **Load unpacked** and choose the folder with the manifest. Reload open GitHub pages.

**Scan docs** appears beside the repository actions when GitHub identifies the current repository as public. On a pull request it includes the PR number. The extension reads GitHub page metadata and adds a link. It makes no background requests. Clicking the link opens the [public scanner](web.md) in a new tab.

GitHub can change the repository header or its visibility metadata. If the button is unavailable, paste the URL into the scanner directly.
