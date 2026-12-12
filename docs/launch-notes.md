# Launch drafts

Check current upstream files, contribution policies and open PRs before using the drafts. The links below preserve the original evidence.

## Show HN

**Show HN: Stale – Check Markdown and MDX examples against Git snapshots**

I built Stale to catch changes that leave working-looking examples behind. Run `npx @0xque/stale scan` to inspect a checkout or `npx @0xque/stale check` to see what your changes broke. The bundled stale-mcp server exposes the same checks to coding agents over stdio.

I scanned the 100 most starred public, non-archived TypeScript repositories with 0.1.0. I independently checked source discrepancies in 23 of the 100. Only 83 scans completed. The scanner reported 6,734 occurrences, and I reviewed a selected subset. The [benchmark](https://github.com/0xque/stale/blob/main/docs/benchmarks.md) explains the selection and failure modes.

Where it stops: Stale reads files locally. It cannot judge prose, render dynamic components or infer removed flags and exports from a single checkout. I’m interested in examples of documentation conventions that static checks should leave alone.

## r/typescript and r/programming

**What broke when I checked documentation in 100 TypeScript repositories**

I wrote a TypeScript CLI that extracts references from Markdown and MDX, then compares them with Git snapshots. A pull request can remove a declared flag even when the README is unchanged. Comparing the same claim against both revisions catches that regression while keeping older problems out of the gate.

The first release completed 83 of 100 scans. I verified 33 discrepancies in 23 repositories by checking source lines and targets. That’s 27.7% of completed scans, with a deliberately selected review sample. The 6,734 raw occurrences include repeated links and generator conventions.

One example of ambiguity was a nested README calling a script declared at the root. Version 0.2.0 leaves that case unchecked unless the directory is explicit. It also resolves common clean URLs and heading IDs and raises the file ceiling that stopped 13 scans. I haven’t rerun the full sample on this version.

Try `npx @0xque/stale scan --verbose` to see skipped checks. The scanner does not run project code or render pages. [Method and pinned sample](https://github.com/0xque/stale/blob/main/docs/benchmarks.md)

## Upstream PR bodies

### excalidraw/excalidraw

Fix the workflow link in the locales README. The current path climbs only to packages/, so GitHub looks for the workflow under packages/.github. The new path uses ../../../.github/workflows/locales-coverage.yml to reach the repository root.

[Original reference](https://github.com/excalidraw/excalidraw/blob/a0351b808cc3c41286da8f0f0cc5e746dc7cccca/packages/excalidraw/locales/README.md#L10)

### ant-design/ant-design

Update both the English and Chinese workflow security links in .github/CONTRIBUTING.md. The current URLs repeat the .github directory. Both links now use ./WORKFLOWS_SECURITY.md to open the adjacent guide.

[Original reference](https://github.com/ant-design/ant-design/blob/36eea5f6c8e4f8ecdbf7954affffc59b29d04bd2/.github/CONTRIBUTING.md#L9)

### angular/angular

Point the grammar registration instructions in vscode-ng-language-service/syntaxes/README.md to ../package.json. The parent manifest contains contributes.grammars. There is no package manifest in syntaxes/.

[Original reference](https://github.com/angular/angular/blob/5dd2c450a1caaaadb11ccdb9b323b3f152883375/vscode-ng-language-service/syntaxes/README.md#L19)

### upscayl/upscayl

Link the multi-GPU note directly to [issue #465](https://github.com/upscayl/upscayl/issues/465). The previous relative link resolved under docs/ when opened from Guide.md.

[Original reference](https://github.com/upscayl/upscayl/blob/a00d55fee90e0f9435d5eaa86e76700df8199af8/docs/Guide.md#L20)

### upstash/context7

Update the license badge in i18n/README.zh-TW.md to use ../LICENSE. The previous target was relative to i18n/, while the license is at the repository root.

[Original reference](https://github.com/upstash/context7/blob/bd79dd99ee929d0dacd0265d69255c8955529b11/i18n/README.zh-TW.md#L7)
