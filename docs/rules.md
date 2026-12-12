# Rules

## `file.link-missing`

Checks relative Markdown links and reference-style links against a case-sensitive snapshot inventory. It recognizes files and directory prefixes. Queries are ignored. Extensionless relative links also try Markdown and MDX pages and directory indexes.

## `heading.missing`

Fragment-only and cross-page links use GitHub heading slugs, including duplicate suffixes. Static HTML anchors with quoted id or name attributes and trailing heading IDs such as `{#custom-id}` also count. For other clean routes, [configure a source mapping](configuration.md#site-routes). Root-relative links require a mapping. Unavailable heading inventories and dynamic identifiers can leave a fragment unchecked. Rendered JSX, generator plugins and custom slug algorithms are outside scope.

## `nav.page-missing`

Checks Mintlify navigation page arrays in `docs.json` and `mint.json`, Nextra page keys in `_meta.json` and Fumadocs `meta.json` pages. Slugs resolve relative to the manifest, including Markdown and MDX index pages. Folder entries, external links and generator directives do not establish a missing page.

## `file.path-removed`

Inline code such as `src/foo.ts` names a repository-relative file. Only a regular file in the Git base that is absent in the head can produce a removal finding. A standalone scan has no removal evidence.

## `script.missing`

Stale checks literal run commands from npm, pnpm, Yarn and Bun, npm test and start, and common script shorthands such as pnpm build and yarn lint. Use explicit run syntax for custom names. Console fences require a dollar prompt. A literal npm prefix selects a directory. A matching cd immediately after git clone selects the repository root, including in a simple chain joined by &&. A literal cd into a repository package selects its manifest. Otherwise Stale uses configured workspace scope or the nearest unambiguous package manifest. If an inferred nested package lacks a script declared at the root or in a known workspace, the command stays unchecked. Explicit directories and configured scopes remain authoritative. It leaves binary resolution, Bun built-ins, optional scripts, dynamic syntax, other directory changes and implicit npm start with server.js unchecked. Use verbose output to inspect skipped examples.

## `api.export-removed`

Checks static ES imports in JavaScript and TypeScript fences and MDX module declarations. MDX is parsed without evaluating JSX or loading components. Invalid MDX is reported as unchecked. Stale indexes the root package and npm workspaces by exact manifest name. It supports source `main` entries, exact `exports` subpaths, and flat ordered `import` / `require` / `default` branches. A mapping can select a source entry explicitly. CommonJS, package export patterns, packages outside the local inventory, missing generated outputs, plugins, unsupported compiler configurations, unresolved graphs and external source-module dependencies leave analysis unchecked. A flat conditional entry with unknown condition keys also stays unchecked.

The compiler checks aliases, relative barrels, default ES exports, and explicit type-only exports in the supported graph. A TypeScript import without namespace evidence is unchecked when its only matching public export is type-only. This check concerns the named source API. It does not validate package tarball contents or call signatures.

## `cli.flag-missing`

Stale matches literal long options before the `--` separator in shell fences and inline commands. The command must name a root package.json binary directly or through npx. A check requires a static declaration in the Git base and its absence in the same parser family at head. A scan alone cannot prove removal.

Supported forms include literal Node util.parseArgs option objects, Commander option and requiredOption strings, and yargs option calls and options objects in the bin entry itself. Stale does not load modules, follow wrappers, infer subcommand scopes or emulate runtime aliases. Missing entry files, unsupported parsers and dynamic option keys remain unchecked. Use verbose output for details.
