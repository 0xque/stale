# Rules

## `file.link-missing`

Checks relative Markdown links and reference-style links against a case-sensitive snapshot inventory. It recognizes files and directory prefixes. It strips fragment and query suffixes and never follows network links. Generated paths, protected locations, ambiguous encodings, symlinks, and paths outside the analysis root are unchecked. Root-relative website links and fragment-only links are outside extraction. Anchors are outside validation. For clean site routes, [configure a source mapping](configuration.md#site-routes) in trusted policy. Stale verifies that exact source file, not the behavior of a deployed URL.

## `script.missing`

Checks a literal `npm run NAME` or `npm run-script NAME` in a shell fence or unambiguous inline example. Console fences require a `$ ` prompt. A literal `--prefix` starts at the repository root. Context otherwise comes from a configured workspace or the nearest manifest. A root monorepo README needs explicit context. Dynamic syntax, compound commands, block-level directory changes, `--if-present`, and the implicit npm `env` and `restart` commands are unsupported. An implicit npm `start` with a candidate `server.js` stays unchecked.

## `api.export-removed`

Checks static ES imports in JavaScript and TypeScript fences. Stale indexes the root package and npm workspaces by exact manifest name. It supports source `main` entries, exact `exports` subpaths, and flat ordered `import` / `require` / `default` branches. A mapping can select a source entry explicitly. CommonJS, package export patterns, packages outside the local inventory, missing generated outputs, plugins, unsupported compiler configurations, unresolved graphs and external source-module dependencies leave analysis unchecked. A flat conditional entry with unknown condition keys also stays unchecked.

The compiler checks aliases, relative barrels, default ES exports, and explicit type-only exports in the supported graph. A TypeScript import without namespace evidence is unchecked when its only matching public export is type-only. This check concerns the named source API. It does not validate package tarball contents or call signatures.
