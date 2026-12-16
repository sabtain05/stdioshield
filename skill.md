```markdown
---
name: stdioshield
description: Diagnose and fix JSON-RPC -32700 stdout pollution crashes in Node.js MCP, LSP, and stdio servers using the zero-dependency stdioshield runtime firewall.
---

# stdioshield

Use this skill when a Node.js Model Context Protocol (MCP), Language Server Protocol (LSP), or JSON-RPC 2.0 stdio server disconnects in Claude Desktop, Cursor, Windsurf, or Codex with `JSON-RPC -32700` or `Unexpected token` parse errors.

## Install

```bash
npm install stdioshield
```

## Zero-Code Fix (Preload)

Wrap any Node.js MCP server command with `--import stdioshield/auto`:

```bash
node --import stdioshield/auto dist/server.js
```

For CommonJS entry points:

```bash
node -r stdioshield/auto dist/server.cjs
```

In `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "my-server": {
      "command": "node",
      "args": ["--import", "stdioshield/auto", "dist/server.js"],
      "env": {
        "STDIOSHIELD_TRACE": "true"
      }
    }
  }
}
```

## Programmatic Fix

Import and initialize at the top of the server entry file:

```ts
import { shieldStdio } from "stdioshield";

shieldStdio({
  mode: "reroute",
  tagRerouted: "[stdout->stderr]",
  compactMultilineJson: true,
  traceOffenders: true,
});
```

## Debugging Offenders

Set `STDIOSHIELD_TRACE=true` (or `traceOffenders: true`) to print the exact file and line inside `node_modules/` that attempted to write non-JSON-RPC output to `stdout`, then inspect `stderr` logs to silence the offending dependency permanently.

```