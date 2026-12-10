# Rules

## `file.link-missing`

Checks relative Markdown links and reference-style links against a case-sensitive snapshot inventory. It recognizes files and directory prefixes. It strips fragment and query suffixes and never follows network links. Generated paths, protected locations, ambiguous encodings, symlinks, and paths outside the analysis root are unchecked. Root-relative website links and fragment-only links are outside extraction. Anchors are outside validation. For clean site routes, [configure a source mapping](configuration.md#site-routes) in trusted policy. Stale verifies that exact source file, not the behavior of a deployed URL.

## `script.missing`

Checks literal script invocations through npm, pnpm, Yarn, and Bun. For npm this includes both explicit run or run-script commands and its test, start, and stop shortcuts. Common literal pnpm and Yarn shorthands also count. If the manager can resolve an undeclared name through another route, such as a dependency binary, Stale records it as unchecked instead of claiming the command is broken. An implicit npm start with a candidate `server.js` is also unchecked.

Shell fences and configured inline examples are inspected as text. Console fences require a `$ ` prompt. A literal npm `--prefix` is relative to the repository root; other workspace context comes from trusted configuration or the nearest manifest. Within one simple fence, `git clone URL` followed by `cd NAME` can establish repository-root context only when the URL matches the checkout's local Git origin and the folder name matches the literal clone destination. No Git origin, a different repo, other directory changes, arbitrary shell syntax, and package-manager flags that may change selection are left unchecked. Stale never runs the examples or contacts the clone URL.

## `api.export-removed`

Checks static ES imports in JavaScript and TypeScript fences. Stale indexes the root package and npm workspaces by exact manifest name. It supports source `main` entries, exact `exports` subpaths, and flat ordered `import` / `require` / `default` branches. A mapping can select a source entry explicitly. CommonJS, package export patterns, packages outside the local inventory, missing generated outputs, plugins, unsupported compiler configurations, unresolved graphs and external source-module dependencies leave analysis unchecked. A flat conditional entry with unknown condition keys also stays unchecked.

The compiler checks aliases, relative barrels, default ES exports, and explicit type-only exports in the supported graph. A TypeScript import without namespace evidence is unchecked when its only matching public export is type-only. This check concerns the named source API. It does not validate package tarball contents or call signatures.
