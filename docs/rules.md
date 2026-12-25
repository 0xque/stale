# What Stale checks

Run `stale rules` for the installed rule list and `stale explain RULE` for a repair hint. A current scan checks one snapshot. A comparison can also prove removals and tell existing findings from new ones. Stale leaves uncertain evidence unchecked. See [configuration](configuration.md) to adjust severity or suppress a specific reference.

## Links and snippets

| Rule                         | What establishes a problem                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `file.link-missing`          | A local Markdown destination or snippet file is absent. Reference links resolve through their definitions. Extensionless links also try Markdown, MDX and index pages.   |
| `file.image-missing`         | A relative image destination, Markdown image reference or literal HTML or MDX image source is missing.                                                                   |
| `file.case-mismatch`         | A path differs in case from exactly one indexed regular file. Paths use repository spelling even on case-insensitive systems.                                            |
| `heading.missing`            | A fragment is absent from the Markdown heading and anchor inventory. GitHub slugs, duplicate suffixes, static HTML IDs and names, and trailing custom IDs are supported. |
| `nav.page-missing`           | A literal page in Mintlify, Nextra or Fumadocs navigation has no local source. Stale reads docs.json, mint.json, _meta.json and meta.json.                               |
| `file.path-removed`          | An inline repository path such as `src/auth.ts` named a regular file in the base that is now absent.                                                                     |
| `snippet.region-missing`     | A snippet import such as `<<< @/src/example.ts#setup` names a missing region.                                                                                            |
| `snippet.line-range-invalid` | An explicitly imported snippet requests invalid lines. Stale understands numbered ranges such as `{2-5,8}` and include ranges such as `{2,5}`.                           |

Queries on links do not change the target. External URLs stay outside the scan. Root-relative links need a [site route](configuration.md#site-routes). Generated files, dynamic MDX and ambiguous mappings can leave a result unchecked. [Link repair](cli.md#fix-links) requires stronger evidence than a missing-file report.

## Packages and commands

| Rule                      | What establishes a problem                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `script.missing`          | A literal npm, pnpm, Yarn or Bun script invocation names an undeclared script in an identifiable package.                                              |
| `workspace.missing`       | A literal pnpm filter names no package in a statically declared workspace inventory.                                                                   |
| `package.install-removed` | An install example still names a unique local package that existed in the base and disappeared or changed name. External packages are never looked up. |
| `package.bin-removed`     | An example invokes a binary that the root package declared in the base and no longer declares.                                                         |
| `cli.command-removed`     | A literal Commander or yargs subcommand disappeared from the same static parser.                                                                       |
| `cli.flag-missing`        | A long flag before the argument separator disappeared from a previously known parser.                                                                  |
| `cli.default-changed`     | An explicit default such as `--timeout (default: 30)` disagrees with a unique literal declaration in a single package binary.                          |
| `node.version-mismatch`   | A documented minimum such as “Requires Node.js 18+” falls outside a valid engines.node range in the nearest package.                                   |
| `license.mismatch`        | A literal license label or license section disagrees with the nearest package's simple SPDX identifier.                                                |

Commands can appear in shell fences, console lines with a dollar prompt and inline code. Stale recognizes common script shorthands, literal npm prefixes and simple directory changes. A configured workspace scope or explicit directory takes precedence. An explicit npm run in a named package can resolve independently of a sibling package. Ambiguous root commands, optional scripts, Bun built-ins and dynamic shell syntax can remain unchecked.

Binary checks use the root package's literal bin entry. Stale can read Node util.parseArgs, Commander and yargs declarations in that entry. It never follows arbitrary wrappers or executes a parser. A flag or command removal requires a matching declaration in the comparison base. Dynamic option sets and ambiguous defaults do not establish a contradiction.

## Code and configuration

| Rule                     | What establishes a problem                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `api.export-removed`     | A static import names an unavailable public export in a resolvable local package.                                           |
| `api.signature-changed`  | A direct call to a named TypeScript import supplies too many or too few arguments for a single supported declaration.       |
| `env.variable-missing`   | A variable in an env or dotenv fence, or a literal process.env reference, is absent from a closed local environment schema. |
| `config.key-missing`     | A documented configuration key is excluded by a closed local JSON schema.                                                   |
| `schema.example-invalid` | A JSON example violates a supported constraint in the schema it explicitly references.                                      |

Static imports in JS and TS fences and MDX module declarations can resolve through local packages, exact export subpaths, source entry points, aliases and re-exports. Flat import, require and default branches are supported. Use [entrypoint mappings](configuration.md) when a package ships generated output. Unresolved imports, unsupported compiler settings, export patterns and ambiguous type-only exports can prevent a conclusion. Call checks cover direct top-level calls, optional parameters, defaults and simple rest arrays. They skip overloads and spread arguments.

Stale looks for env.schema.json, config/env.schema.json or an unambiguous strict Zod declaration in env.ts or src/env.ts that parses process.env. It never reads environment files. For inline configuration paths it looks for config.schema.json or schema/config.schema.json. The closest unambiguous schema wins.

For a JSON object example, place a repository-local path in the fence metadata, such as `json schema=../config.schema.json`, or set the object's `$schema` property. Paths resolve from the document. Stale checks primitive types, required properties, closed keys, primitive enum and const values, nested properties and items, numeric bounds, string lengths and array sizes. Remote references, regex patterns and composite schemas are outside this subset. A wrong value points to its source line. A missing required key points to the containing object.

## Services and automation

| Rule                     | What establishes a problem                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------ |
| `api.endpoint-removed`   | An explicit HTTP operation has no matching path in the nearest unambiguous OpenAPI or Swagger file.    |
| `api.method-changed`     | The path exists but its declared HTTP methods exclude the documented one.                              |
| `docker.service-missing` | A literal Docker Compose command selects a service absent from the local Compose file.                 |
| `docker.port-mismatch`   | An explicitly named service's documented localhost port conflicts with its static published TCP ports. |
| `make.target-missing`    | A make command names an absent target in a simple, literal Makefile.                                   |
| `action.input-removed`   | A workflow example sets an input missing from the referenced local Action's metadata.                  |

HTTP examples include method and path lines in HTTP fences, inline operations and simple localhost curl calls. Static server prefixes and whole path parameters are supported. Compose overrides, dynamic ports, Makefile includes and templated declarations can prevent a check. Action examples must point to the local checkout, a local subdirectory or the repository identified by the root package manifest.
