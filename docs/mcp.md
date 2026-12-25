# Read-only MCP server

Launch the server in the repository you want to check. For clients with an `mcpServers` configuration, use this entry.

<!-- prettier-ignore -->
```json
{
  "mcpServers": {
    "stale": { "command": "npx", "args": ["-y", "--package=@0xque/stale", "stale-mcp"] }
  }
}
```

For offline use, point the client at a trusted, already installed `stale-mcp` executable. The stdio server exposes `stale_scan`, `stale_check` and `stale_rules`. Pass `{"staged": true}` or `{"base": "origin/main"}` to `stale_check`. The structured report includes findings and the CLI exit code. The server accepts no working directory override and runs no project scripts.

Launch manually with `npx -y --package=@0xque/stale stale-mcp`. For Codex, use the equivalent TOML in your user config and start the client in the repository.

```toml
[mcp_servers.stale]
command = "npx"
args = ["-y", "--package=@0xque/stale", "stale-mcp"]
```

For Codex, Claude Code or Cursor, copy this instruction to AGENTS.md, CLAUDE.md or the project's agent rules. See the [local hook](cli.md#pre-commit-hook) for a check that runs at commit time.

```text
Before committing, run stale_check with {"staged":true} from the repository root.
If MCP is unavailable, run npx @0xque/stale check --staged.
On exit 1, inspect the new findings and correct the examples or implementation.
On exit 2, stop and report the incomplete check. Recheck after staging fixes.
Do not commit until the staged check returns 0.
```
