# stdioshield

Zero-dependency, dual ESM/CJS runtime `stdout` firewall for Node.js MCP, LSP, and JSON-RPC 2.0 stdio servers.

Stops silent `stdout` pollution from third-party dependencies (`dotenv`, database drivers, ORMs, progress bars, or stray `console.log()` calls) before a single stray byte triggers `JSON-RPC -32700` / `Unexpected token` disconnects in Claude Desktop, Cursor, Windsurf, or Codex.

## Why stdioshield?

- **True Wire Isolation**: Captures raw `process.stdout.write` at boot and redirects `console.log`, `console.info`, `console.debug`, `console.dir`, `console.table`, `console.count`, `console.timeLog`, `console.timeEnd`, `console.group`, and `console.assert` to `stderr`.
- **Stateful Buffer & UTF-8 Framing**: Properly reassembles arbitrary `Buffer` / `Uint8Array` chunk splits and multi-byte UTF-8 boundaries without corrupting characters.
- **Strict JSON-RPC 2.0 Validation**: Only valid JSON-RPC 2.0 requests, notifications, responses, errors, and batch arrays reach the real `stdout` wire.
- **Multi-Line Auto-Compacting**: Pretty-printed multi-line JSON-RPC 2.0 payloads are automatically compacted into single-line NDJSON instead of breaking strict clients, while non-JSON banners starting with `[` or `{` (such as `[dotenv] Loaded .env`) reroute immediately without buffering.
- **LSP `Content-Length` Support**: Optional `protocol: "lsp"` and `protocol: "auto"` modes validate byte-accurate `Content-Length` framed JSON-RPC messages while rerouting stray inter-frame output.
- **Offender Stack Tracing**: Optional `traceOffenders: true` logs the exact caller file and line (including paths inside `node_modules/`) attempting to pollute `stdout`.
- **Zero Dependencies & Tiny Footprint**: `~3.4 KB` brotli (`~3.8 KB` gzip), zero runtime dependencies, Node.js `>=18.0.0`, full TypeScript definitions (`.d.ts` and `.d.cts`).

## Installation

```bash
npm install stdioshield
```

## Quick Start

### 1. Zero-Code Preload (ESM & CJS)

Protect any existing MCP or stdio server without modifying its source code:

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

### 2. Programmatic 1-Line Import

```ts
import { shieldStdio } from "stdioshield";

const guard = shieldStdio({
  mode: "reroute",
  tagRerouted: "[stdout->stderr]",
  compactMultilineJson: true,
  traceOffenders: false,
});
```

CommonJS:

```js
const { shieldStdio } = require("stdioshield");

const guard = shieldStdio({
  mode: "reroute",
  tagRerouted: "[stdout->stderr]",
});
```

## Configuration Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `mode` | `"reroute" \| "drop" \| "strict"` | `"reroute"` | Reroute stray output to `stderr`, silently drop it, or throw `StdioPollutionError`. |
| `protocol` | `"ndjson" \| "lsp" \| "auto"` | `"ndjson"` | Wire protocol framing: MCP NDJSON, LSP `Content-Length`, or auto-detect both. |
| `tagRerouted` | `string` | `"[stdout->stderr]"` | Prefix prepended to rerouted `stderr` lines. Pass `""` to disable tagging. |
| `compactMultilineJson` | `boolean` | `true` | Automatically compact pretty-printed multi-line JSON-RPC 2.0 payloads into one line. |
| `traceOffenders` | `boolean` | `false` | Include caller file and line number in rerouted output and `ViolationEvent`. |
| `patchConsole` | `boolean` | `true` | Redirect stdout-bound `console.*` methods directly to `stderr`. |
| `maxBufferBytes` | `number` | `16777216` | Maximum buffered bytes (16 MB default) before flushing an incomplete frame as a violation. |
| `onViolation` | `(event: ViolationEvent) => void` | `undefined` | Optional telemetry hook fired whenever stdout pollution is intercepted. |
| `allowRaw` | `(line: string) => boolean` | `undefined` | Optional escape hatch allowing custom non-JSON-RPC protocol lines onto `stdout`. |

## Environment Variables (`stdioshield/auto`)

| Variable | Values | Default |
| --- | --- | --- |
| `STDIOSHIELD_MODE` | `reroute`, `drop`, `strict` | `reroute` |
| `STDIOSHIELD_PROTOCOL` | `ndjson`, `lsp`, `auto` | `ndjson` |
| `STDIOSHIELD_TAG` | Any string (`""` disables tag) | `[stdout->stderr]` |
| `STDIOSHIELD_COMPACT` | `true`, `false`, `1`, `0` | `true` |
| `STDIOSHIELD_TRACE` | `true`, `false`, `1`, `0` | `false` |
| `STDIOSHIELD_PATCH_CONSOLE` | `true`, `false`, `1`, `0` | `true` |
| `STDIOSHIELD_MAX_BUFFER` | Positive integer (bytes) | `16777216` |

## Guard API

- `guard.isActive`: `boolean` indicating whether the firewall is active.
- `guard.stats()`: Returns `{ passed, rerouted, dropped, compacted, violations, active }`.
- `guard.writeProtocol(message)`: Writes a JSON-RPC object or serialized string directly to raw `stdout`, bypassing interception.
- `guard.flush()`: Flushes any pending incomplete line or multi-line buffer immediately.
- `guard.restore()`: Restores original `process.stdout.write` and `console.*` bindings and clears the active singleton.

## Helper Exports

- `getActiveShield()`: Returns the active `StdioShieldGuard` instance or `null`.
- `isJsonRpcObject(value)`: Validates a single JSON-RPC 2.0 message object.
- `isValidJsonRpc(value)`: Validates a single JSON-RPC 2.0 object or non-empty batch array.
- `optionsFromEnv(env?)`: Parses `STDIOSHIELD_*` environment variables into `ShieldOptions`.
- `StdioPollutionError`: Error class thrown in `mode: "strict"` with `.raw`, `.reason`, and `.offender`.

## License

MIT

---

<strong>A Sabtain Ali Production</strong>
